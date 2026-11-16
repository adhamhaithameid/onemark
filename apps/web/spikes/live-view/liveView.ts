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
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildLiveDecorations(view.state, view.visibleRanges, scope);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.selectionSet || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) {
          this.decorations = buildLiveDecorations(u.state, u.view.visibleRanges, scope);
        }
      }
    },
    { decorations: (v) => v.decorations },
  );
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
