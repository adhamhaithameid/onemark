/**
 * The Live view (ADR-0027): inline decorated editing, "writes like a doc".
 *
 * The document text is never changed. CodeMirror decorations hide the syntax
 * markers of elements the cursor is NOT in, and style the visible text. The
 * Lezer tree that `@codemirror/lang-markdown` already builds gives the exact
 * marker ranges (HeaderMark, EmphasisMark, CodeMark, LinkMark, URL, ...), so
 * no second parser ships and updates are incremental (5-9 ms per keystroke
 * at 1 MB, measured in the spike).
 *
 * comrak stays the source of truth for the Read view. A Lezer/comrak
 * disagreement can only cost a wrong style here; the agreement gate
 * (apps/web/test/live-view-agreement.test.ts, onemark-76u.12) watches it.
 *
 * Reveal scope (PRD v2 Q1 is still open; both come from this one mechanism):
 *   'element' — markers show only for the element the selection touches (Obsidian feel)
 *   'block'   — markers show for every element on the lines the selection touches (Typora feel)
 *
 * Safety rules (ADR-0027):
 *   - when unsure, leave the raw markers visible (unsure links, unknown syntax);
 *   - a frontmatter pre-pass keeps YAML out of the decorations (Lezer has no
 *     frontmatter support);
 *   - a disagreement may never change the file.
 *
 * History: prototyped and hardened in apps/web/spikes/live-view
 * (onemark-76u.1, onemark-76u.10). The hardening carried over:
 *   - `EditorView.atomicRanges` over the replace (hidden-marker) decorations:
 *     arrow keys, double-click and selection boundaries treat each hidden
 *     marker as one unit and never stop inside invisible text.
 *   - IME composition: decoration rebuilds continue during `view.composing`.
 *     CodeMirror never maps plugin decorations across changes, so a deferred
 *     rebuild corrupts the composition redraw (see the comment on `liveView`).
 *     Verified with Playwright on Chromium and WebKit (spike browser flows).
 */

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { type EditorState, type Range } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';

import { drawnBlocks, type DrawBlock } from './blocks.js';
import { dragItems } from './drag-items.js';
import { TaskWidget, TextWidget } from './extensions.js';
import { taskWidgetKeymap } from './widgets.js';

export type RevealScope = 'element' | 'block';

const HIDEABLE_MARKS = new Set([
  'EmphasisMark',
  'CodeMark',
  'StrikethroughMark',
  'LinkMark',
  'URL',
  'LinkTitle',
  'LinkLabel', // the `[ref]` part of `[text][ref]`
]);

const hide = Decoration.replace({});

/** End offset of a leading `---` frontmatter block, or 0. Lezer has no frontmatter support. */
export function frontmatterEnd(state: EditorState): number {
  const doc = state.doc;
  if (doc.lines < 2 || doc.line(1).text.trimEnd() !== '---') return 0;
  for (let n = 2; n <= doc.lines; n++) {
    const t = doc.line(n).text.trimEnd();
    if (t === '---' || t === '...') return doc.line(n).to;
  }
  return 0;
}

const normLabel = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const labelCache = new WeakMap<object, Set<string>>();
/**
 * Labels defined by `[label]: url` lines. comrak only links `[t]`/`[t][ref]`
 * when defined; Lezer does not check. `tree` is passed in by the caller (the
 * plugin passes its viewport-grade tree — a label defined further down an
 * unparsed region reads as undefined and the link stays raw, which is the
 * safe direction per ADR-0027).
 */
function definedLabels(state: EditorState, tree: ReturnType<typeof syntaxTree>): Set<string> {
  let set = labelCache.get(tree);
  if (set) return set;
  set = new Set();
  for (let c = tree.topNode.firstChild; c; c = c.nextSibling) {
    if (c.name !== 'LinkReference') continue;
    const l = c.getChild('LinkLabel');
    if (l) set.add(normLabel(state.sliceDoc(l.from + 1, l.to - 1)));
  }
  labelCache.set(tree, set);
  return set;
}

/** A Link/Image is "sure" when it has a URL, or its label is defined. Unsure ones keep their raw markers. */
function isSureLink(state: EditorState, node: { node: { getChild(n: string): unknown }; from: number; to: number }, tree: ReturnType<typeof syntaxTree>): boolean {
  if (node.node.getChild('URL')) return true;
  const m = /^!?\[((?:[^\]\\]|\\.)*)\](?:\[((?:[^\]\\]|\\.)*)\])?$/.exec(state.sliceDoc(node.from, node.to));
  return !!m && definedLabels(state, tree).has(normLabel(m[2] ? m[2] : m[1]!));
}

function selectionTouches(state: EditorState, from: number, to: number, scope: RevealScope): boolean {
  let a = from;
  let b = to;
  if (scope === 'block') {
    a = state.doc.lineAt(from).from;
    b = state.doc.lineAt(to).to;
  }
  return state.selection.ranges.some((r) => r.from <= b && r.to >= a);
}

/**
 * The atomic ranges of a decoration set: exactly the replace (hidden-marker)
 * ranges and the widget ranges (ADR-0032 task checkboxes), derived from the
 * same set — no second copy of the marker-detection logic. Line and mark
 * decorations stay out: they wrap visible text and must stay movable.
 */
export function atomicRangesOf(set: DecorationSet): DecorationSet {
  const out: Range<Decoration>[] = [];
  const it = set.iter();
  while (it.value) {
    if (it.value === hide || (it.value.spec as { widget?: unknown }).widget) {
      out.push(it.value.range(it.from, it.to));
    }
    it.next();
  }
  return Decoration.set(out, true);
}

type IterateSpec = Parameters<ReturnType<typeof syntaxTree>['iterate']>[0];
type SyntaxNodeRef = Parameters<IterateSpec['enter']>[0];

/** What a handler knows about the element it decorates. */
interface Element {
  node: SyntaxNodeRef;
  state: EditorState;
  tree: ReturnType<typeof syntaxTree>;
  scope: RevealScope;
  /** The part of the document to decorate: what is on screen. */
  range: { from: number; to: number };
  add(...decorations: Range<Decoration>[]): void;
}
type Handler = (element: Element) => void;

const mark = (className: string): Handler => ({ node, add }) => add(Decoration.mark({ class: className }).range(node.from, node.to));

/** True while the cursor is on a line of the element: its Markdown shows. */
const onCursorLine = ({ state, node }: Element): boolean => selectionTouches(state, node.from, node.to, 'block');

/** `end`, or one further when a space follows. */
const withSpace = (state: EditorState, end: number): number => (state.sliceDoc(end, end + 1) === ' ' ? end + 1 : end);

/** A class on each visible line of the element; its first and last line are known. */
function eachLine({ state, node, range, add }: Element, classOf: (first: boolean, last: boolean) => string): void {
  const first = state.doc.lineAt(node.from).number;
  const last = state.doc.lineAt(Math.max(node.from, node.to - 1)).number;
  // A table of 5,000 rows must not cost 5,000 decorations per key.
  const from = Math.max(first, state.doc.lineAt(range.from).number);
  const to = Math.min(last, state.doc.lineAt(range.to).number);
  for (let n = from; n <= to; n++) {
    add(Decoration.line({ class: classOf(n === first, n === last) }).range(state.doc.line(n).from));
  }
}

function hideMarks({ node, add }: Element, names: ReadonlySet<string>): void {
  for (let child = node.node.firstChild; child; child = child.nextSibling) {
    if (names.has(child.name) && child.to > child.from) add(hide.range(child.from, child.to));
  }
}

const heading = (level: number): Handler => (element) => {
  const { node, state, add } = element;
  add(Decoration.line({ class: `ol-h${level}` }).range(state.doc.lineAt(node.from).from));
  const marker = node.node.getChild('HeaderMark');
  if (marker && !onCursorLine(element)) add(hide.range(marker.from, withSpace(state, marker.to)));
};

/** A quote, or a GitHub alert when its first line is `> [!KIND]`. */
const blockquote: Handler = (element) => {
  const { node, state, add } = element;
  const first = state.doc.lineAt(node.from);
  const alert = /^(\s*>[ \t]?)\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/.exec(first.text);
  if (!alert) {
    eachLine(element, () => 'ol-quote');
    return;
  }
  const [whole, before, name] = alert as unknown as [string, string, string];
  const kind = name.toLowerCase();
  eachLine(element, () => `ol-alert ol-alert-${kind}`);
  if (onCursorLine(element)) return;
  // The kind stands where GitHub shows its title.
  const title = new TextWidget(name.charAt(0) + kind.slice(1), `ol-alert-title ol-alert-${kind}`);
  add(Decoration.replace({ widget: title }).range(first.from + before.length, first.from + whole.length));
};

const quoteMark: Handler = (element) => {
  const { node, state, add } = element;
  if (!onCursorLine(element)) add(hide.range(node.from, withSpace(state, node.to)));
};

/** Bullets show as bullets. A task shows only its box. */
const listMark: Handler = (element) => {
  const { node, state, add } = element;
  if (!/^[-*+]$/.test(state.sliceDoc(node.from, node.to)) || onCursorLine(element)) return;
  if (node.node.nextSibling?.name === 'Task') add(hide.range(node.from, Math.min(node.to + 1, state.doc.length)));
  else add(Decoration.replace({ widget: new TextWidget('•', 'ol-bullet') }).range(node.from, node.to));
};

/** The box is one unit: the cursor never lands inside it (ADR-0032). */
const taskMarker: Handler = ({ node, state, add }) => {
  if (node.to <= node.from) return;
  const checked = state.sliceDoc(node.from, node.to) !== '[ ]';
  add(Decoration.replace({ widget: new TaskWidget(checked, node.from), block: false }).range(node.from, node.to));
};

/** Code and tables keep every character, in the code font: columns line up. */
const codeLines = (className: string): Handler => (element) =>
  eachLine(element, (first, last) => `${className}${first ? ' ol-block-first' : ''}${last ? ' ol-block-last' : ''}`);

const MATH_MARKS = new Set(['MathMark']);
const inlineMath: Handler = (element) => {
  const { node, state, scope } = element;
  mark('ol-math')(element);
  if (!selectionTouches(state, node.from, node.to, scope)) hideMarks(element, MATH_MARKS);
};

/** Bold, italic, code, strikethrough, links and images. */
const inline = (className?: string): Handler => (element) => {
  const { node, state, scope } = element;
  if (className) mark(className)(element);
  if (!selectionTouches(state, node.from, node.to, scope)) hideMarks(element, HIDEABLE_MARKS);
};
const sureLink = (className?: string): Handler => (element) => {
  if (isSureLink(element.state, element.node, element.tree)) inline(className)(element);
};

const HANDLERS: Readonly<Record<string, Handler>> = {
  ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((level) => [`ATXHeading${level}`, heading(level)])),
  Blockquote: blockquote,
  QuoteMark: quoteMark,
  ListMark: listMark,
  TaskMarker: taskMarker,
  FencedCode: codeLines('ol-codeblock'),
  CodeBlock: codeLines('ol-codeblock'),
  Table: codeLines('ol-table'),
  Emoji: mark('ol-emoji'),
  InlineMath: inlineMath,
  FootnoteReference: mark('ol-footnote-ref'),
  FootnoteDefinition: ({ node, state, add }) =>
    add(Decoration.line({ class: 'ol-footnote' }).range(state.doc.lineAt(node.from).from)),
  StrongEmphasis: inline('ol-strong'),
  Emphasis: inline('ol-em'),
  InlineCode: inline('ol-code'),
  Strikethrough: inline('ol-strike'),
  Link: sureLink('ol-link'),
  Image: sureLink(),
};
/** The children of these are handled with them. */
const CLOSED = new Set(['FencedCode', 'CodeBlock', 'Table']);

/**
 * Pure function: decorations for the given ranges. Exported so tests and the
 * benchmark can call it without a DOM. `ranges` is the viewport in the plugin.
 */
export function buildLiveDecorations(
  state: EditorState,
  ranges: readonly { from: number; to: number }[],
  scope: RevealScope = 'element',
): DecorationSet {
  const out: Range<Decoration>[] = [];
  const add = (...decorations: Range<Decoration>[]): void => void out.push(...decorations);
  const tree = syntaxTree(state);
  const frontmatter = frontmatterEnd(state);
  if (frontmatter > 0) {
    for (let n = 1; n <= state.doc.lineAt(frontmatter).number; n++) {
      add(Decoration.line({ class: 'ol-frontmatter' }).range(state.doc.line(n).from));
    }
  }
  for (const { from: start, to } of ranges) {
    const from = Math.max(start, frontmatter);
    if (from >= to) continue;
    tree.iterate({
      from,
      to,
      enter(node) {
        HANDLERS[node.name]?.({ node, state, tree, scope, range: { from, to }, add });
        return !CLOSED.has(node.name);
      },
    });
  }
  return Decoration.set(out, true);
}

/**
 * How many Link/Image nodes the Live view would style (the sure-link rule:
 * URL present or label defined). The agreement gate (onemark-76u.12) counts
 * these against comrak's link totals: styling fewer is safe (raw markers
 * stay), styling more than comrak links would be a false positive.
 */
export function styledLinkCount(state: EditorState): number {
  // Force the full parse: a detached state's `syntaxTree` is lazy, and
  // partial-tree label lookups would count reference links as unsure (the
  // gate's recall check caught this).
  const tree = ensureSyntaxTree(state, state.doc.length, 10_000) ?? syntaxTree(state);
  let sure = 0;
  tree.iterate({
    enter(node) {
      if ((node.name === 'Link' || node.name === 'Image') && isSureLink(state, node, tree)) sure++;
    },
  });
  return sure;
}

export function liveView(scope: RevealScope = 'element', drawBlock?: DrawBlock) {
  const plugin = ViewPlugin.fromClass(
    class {
      /** `Decoration.none` until the constructor's rebuild sets real values. */
      decorations: DecorationSet = Decoration.none;
      /** The hidden-marker ranges of `decorations`; fed to atomicRanges. */
      atomic: DecorationSet = Decoration.none;
      constructor(view: EditorView) {
        this.rebuild(view);
      }
      update(u: ViewUpdate) {
        // IME safety (onemark-76u.10): the rebuild runs even while
        // `view.composing` is true. CodeMirror never maps plugin decorations
        // across changes — the plugin must track every doc change itself.
        // An earlier version postponed rebuilds during composition; that left
        // unmapped sets, and CodeMirror's composition redraw re-emitted them
        // at shifted positions. A replace decoration then crossed a line
        // break and drew half a view: `RangeError: Decorations that replace
        // line breaks may not be specified via plugins`, thrown from
        // TileUpdate.emit in @codemirror/view, followed by DOM corruption.
        // Keeping the set fresh is safe: CodeMirror's redraw reuses the
        // composition's own DOM (hasComposition) and redraws only outside it.
        // Verified on Chromium and WebKit; see the spike browser flows.
        // A change of the width moves other lines on the screen, and not always the viewport.
        if (u.docChanged || u.selectionSet || u.viewportChanged || u.geometryChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) {
          this.rebuild(u.view);
        }
      }
      rebuild(view: EditorView) {
        this.decorations = buildLiveDecorations(view.state, view.visibleRanges, scope);
        this.atomic = atomicRangesOf(this.decorations);
      }
    },
    { decorations: (v) => v.decorations },
  );
  return [
    plugin,
    ...(drawBlock ? [drawnBlocks(drawBlock)] : []),
    // Arrow keys, double-click, deletion and selection edges treat each
    // hidden marker (and each checkbox widget) as one unit. Returns the
    // plugin's own set, so the atomic ranges always match what is on screen.
    EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atomic ?? Decoration.none),
    // Mod-L toggles the task state of the cursor line (ADR-0032 keyboard
    // parity with the checkbox click); falls through outside task markers.
    taskWidgetKeymap(),
    dragItems(),
  ];
}

/** Document style of the Live view. The colours are tokens, so dark mode follows. */
export const liveViewTheme = EditorView.baseTheme({
  '.ol-frontmatter': { opacity: '0.6', fontFamily: 'ui-monospace, monospace', fontSize: '0.9em' },
  '.ol-h1': { fontSize: '2em', fontWeight: '600', lineHeight: '1.3' },
  '.ol-h2': { fontSize: '1.5em', fontWeight: '600', lineHeight: '1.3' },
  '.ol-h3': { fontSize: '1.25em', fontWeight: '600', lineHeight: '1.3' },
  '.ol-h4': { fontSize: '1em', fontWeight: '600' },
  '.ol-h5': { fontSize: '0.875em', fontWeight: '600' },
  '.ol-h6': { fontSize: '0.85em', fontWeight: '600', opacity: '0.8' },
  '.ol-strong': { fontWeight: '700' },
  '.ol-em': { fontStyle: 'italic' },
  '.ol-code': { fontFamily: 'ui-monospace, monospace', background: 'rgba(127,127,127,.15)', borderRadius: '3px' },
  '.ol-strike': { textDecoration: 'line-through' },
  '.ol-link': { color: 'var(--om-info-text)', textDecoration: 'underline' },
  // Live view extensions (onemark-76u.11).
  '.ol-emoji': { background: 'rgba(127,127,127,.12)', borderRadius: '3px', padding: '0 1px' },
  '.ol-math': { fontFamily: 'ui-monospace, monospace', fontStyle: 'italic' },
  '.ol-footnote': { fontSize: '0.9em', opacity: '0.75' },
  '.ol-footnote-ref': { fontSize: '0.8em', verticalAlign: 'super', color: 'var(--om-info-text)' },
  // Alert metrics mirror the vendored GitHub sheets (border-left: .25em solid).
  '.ol-alert': { borderLeft: '.25em solid', padding: '2px 10px', margin: '2px 0' },
  '.ol-alert-note': { borderColor: 'var(--om-info-text)' },
  '.ol-alert-tip': { borderColor: 'var(--om-success-text)' },
  '.ol-alert-important': { borderColor: 'var(--om-important-text)' },
  '.ol-alert-warning': { borderColor: 'var(--om-warning-text)' },
  '.ol-alert-caution': { borderColor: 'var(--om-danger-text)' },
  // ADR-0032: plain quote bar (alerts keep their colored ol-alert border).
  '.ol-quote': { borderLeft: '.25em solid var(--om-border-strong)', padding: '2px 10px', margin: '2px 0' },
  '.ol-alert-title': { fontWeight: '600' },
  '.ol-alert-title.ol-alert-note': { color: 'var(--om-info-text)' },
  '.ol-alert-title.ol-alert-tip': { color: 'var(--om-success-text)' },
  '.ol-alert-title.ol-alert-important': { color: 'var(--om-important-text)' },
  '.ol-alert-title.ol-alert-warning': { color: 'var(--om-warning-text)' },
  '.ol-alert-title.ol-alert-caution': { color: 'var(--om-danger-text)' },
  '.ol-bullet': { display: 'inline-block', width: '0.9em', textAlign: 'center' },
  '.ol-codeblock, .ol-table': { fontFamily: 'var(--om-font-mono)', fontSize: '0.85em', padding: '0 12px' },
  '.ol-codeblock': { background: 'var(--om-surface)' },
  '.ol-block-first': { borderRadius: '6px 6px 0 0' },
  '.ol-block-last': { borderRadius: '0 0 6px 6px' },
  '.onemark-task-box input': { verticalAlign: 'middle', margin: '0 3px 0 0', accentColor: 'var(--om-primary)' },
});
