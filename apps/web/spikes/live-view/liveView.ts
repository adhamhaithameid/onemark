/**
 * Spike onemark-76u.1 — prototype of the Live view.
 *
 * Idea: the document text is never changed. CodeMirror decorations hide the
 * syntax markers of elements the cursor is NOT in, and style the visible text.
 * The Lezer tree that `@codemirror/lang-markdown` already builds gives the
 * marker ranges (HeaderMark, EmphasisMark, CodeMark, LinkMark, URL, ...).
 *
 * Reveal scope:
 *   'element' — markers show only for the element the selection touches (Obsidian feel)
 *   'block'   — markers show for every element on the lines the selection touches (Typora feel)
 * Both use the same mechanism, so the author's Q1 choice is a one-word setting.
 *
 * Hardening (onemark-76u.10):
 *   - `EditorView.atomicRanges` over the replace (hidden-marker) decorations:
 *     arrow keys, double-click and selection boundaries treat each hidden marker
 *     as one unit and never stop inside invisible text.
 *   - IME composition: decoration rebuilds continue during `view.composing`.
 *     CodeMirror never maps plugin decorations across changes, so a deferred
 *     rebuild corrupts the composition redraw (see the comment on `liveView`).
 *     Verified with Playwright on Chromium and WebKit.
 */

import { syntaxTree } from '@codemirror/language';
import { type EditorState, type Range } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';

export type RevealScope = 'element' | 'block';

/** Elements whose marker children are hidden while the selection is elsewhere. */
const INLINE_WITH_MARKS = new Set([
  'StrongEmphasis',
  'Emphasis',
  'InlineCode',
  'Strikethrough',
  'Link',
  'Image',
]);
const HIDEABLE_MARKS = new Set([
  'EmphasisMark',
  'CodeMark',
  'StrikethroughMark',
  'LinkMark',
  'URL',
  'LinkTitle',
  'LinkLabel', // the `[ref]` part of `[text][ref]`
]);
const STYLE_CLASS: Record<string, string> = {
  StrongEmphasis: 'ol-strong',
  Emphasis: 'ol-em',
  InlineCode: 'ol-code',
  Strikethrough: 'ol-strike',
  Link: 'ol-link',
};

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
/** Labels defined by `[label]: url` lines. comrak only links `[t]`/`[t][ref]` when defined; Lezer does not check. */
function definedLabels(state: EditorState): Set<string> {
  const tree = syntaxTree(state);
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
function isSureLink(state: EditorState, node: { node: { getChild(n: string): unknown }; from: number; to: number }): boolean {
  if (node.node.getChild('URL')) return true;
  const m = /^!?\[((?:[^\]\\]|\\.)*)\](?:\[((?:[^\]\\]|\\.)*)\])?$/.exec(state.sliceDoc(node.from, node.to));
  return !!m && definedLabels(state).has(normLabel(m[2] ? m[2] : m[1]!));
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
 * ranges, derived by identity from the same set — no second copy of the
 * marker-detection logic. Line and mark decorations stay out: they wrap
 * visible text and must stay movable.
 */
export function atomicRangesOf(set: DecorationSet): DecorationSet {
  const out: Range<Decoration>[] = [];
  const it = set.iter();
  while (it.value) {
    if (it.value === hide) out.push(hide.range(it.from, it.to));
    it.next();
  }
  return Decoration.set(out, true);
}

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
  const tree = syntaxTree(state);
  const fmEnd = frontmatterEnd(state);
  if (fmEnd > 0) {
    for (let n = 1; n <= state.doc.lineAt(fmEnd).number; n++) {
      out.push(Decoration.line({ class: 'ol-frontmatter' }).range(state.doc.line(n).from));
    }
  }

  for (const { from: rawFrom, to } of ranges) {
    const from = Math.max(rawFrom, fmEnd);
    if (from >= to) continue;
    tree.iterate({
      from,
      to,
      enter(node) {
        const name = node.name;

        // Headings: style the whole line; hide `#`s (and the space after) off-cursor.
        if (/^ATXHeading[1-6]$/.test(name)) {
          out.push(Decoration.line({ class: `ol-h${name.slice(-1)}` }).range(state.doc.lineAt(node.from).from));
          if (!selectionTouches(state, node.from, node.to, 'block')) {
            const mark = node.node.getChild('HeaderMark');
            if (mark) {
              const end = state.sliceDoc(mark.to, mark.to + 1) === ' ' ? mark.to + 1 : mark.to;
              out.push(hide.range(mark.from, end));
            }
          }
          return;
        }

        if (INLINE_WITH_MARKS.has(name)) {
          if ((name === 'Link' || name === 'Image') && !isSureLink(state, node)) return;
          const cls = STYLE_CLASS[name];
          if (cls) out.push(Decoration.mark({ class: cls }).range(node.from, node.to));
          if (!selectionTouches(state, node.from, node.to, scope)) {
            for (let c = node.node.firstChild; c; c = c.nextSibling) {
              if (HIDEABLE_MARKS.has(c.name) && c.to > c.from) out.push(hide.range(c.from, c.to));
            }
          }
        }
      },
    });
  }
  return Decoration.set(out, true);
}

export function liveView(scope: RevealScope = 'element') {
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
        // Verified on Chromium and WebKit; see e2e spec live-view.spike.spec.ts.
        if (u.docChanged || u.selectionSet || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) {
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
    // Arrow keys, double-click, deletion and selection edges treat each
    // hidden marker as one unit. Returns the plugin's own set, so the
    // atomic ranges always match what is on screen.
    EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atomic ?? Decoration.none),
  ];
}

/** Minimal theme so a browser run shows the effect. */
export const liveViewTheme = EditorView.baseTheme({
  '.ol-h1': { fontSize: '2em', fontWeight: '600' },
  '.ol-h2': { fontSize: '1.5em', fontWeight: '600' },
  '.ol-h3': { fontSize: '1.25em', fontWeight: '600' },
  '.ol-strong': { fontWeight: '700' },
  '.ol-em': { fontStyle: 'italic' },
  '.ol-code': { fontFamily: 'ui-monospace, monospace', background: 'rgba(127,127,127,.15)', borderRadius: '3px' },
  '.ol-strike': { textDecoration: 'line-through' },
  '.ol-link': { color: '#0969da', textDecoration: 'underline' },
});
