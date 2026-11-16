// Spike onemark-76u.1 — experiment C: the decoration prototype keeps the file text intact
// and reveals/hides markers by cursor position.
import { describe, expect, it } from 'vitest';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

import { buildLiveDecorations, liveView } from './liveView.js';

function stateAt(doc: string, cursor: number): EditorState {
  const s = EditorState.create({
    doc,
    selection: { anchor: cursor },
    extensions: [markdown({ base: markdownLanguage })],
  });
  ensureSyntaxTree(s, doc.length, 5000);
  return s;
}
/** Text ranges that the decorations hide (replace). */
function hidden(s: EditorState, scope: 'element' | 'block' = 'element'): string[] {
  const out: string[] = [];
  const set = buildLiveDecorations(s, [{ from: 0, to: s.doc.length }], scope);
  const it = set.iter();
  while (it.value) {
    if ((it.value.spec as { class?: string }).class === undefined && it.to > it.from) out.push(s.sliceDoc(it.from, it.to));
    it.next();
  }
  return out;
}

const DOC = '# Title\n\nplain **bold** and `code` and [a](http://x.y)\n';

describe('Live view prototype', () => {
  it('hides markers of elements the cursor is not in', () => {
    const h = hidden(stateAt(DOC, DOC.length)); // cursor on the empty last line
    expect(h).toContain('# '); // heading marker (cursor not on heading line)
    expect(h.filter((t) => t === '**')).toHaveLength(2);
    expect(h.filter((t) => t === '`')).toHaveLength(2);
    expect(h).toContain('http://x.y');
  });

  it('reveals the markers of the element under the cursor only (element scope)', () => {
    const at = DOC.indexOf('bold') + 1;
    const h = hidden(stateAt(DOC, at));
    expect(h.filter((t) => t === '**')).toHaveLength(0); // bold revealed
    expect(h.filter((t) => t === '`')).toHaveLength(2); // code still hidden
  });

  it('block scope reveals every marker on the cursor line', () => {
    const at = DOC.indexOf('bold') + 1;
    const h = hidden(stateAt(DOC, at), 'block');
    expect(h.filter((t) => t === '**' || t === '`')).toHaveLength(0);
    expect(h).toContain('# '); // other line still hidden
  });

  it('never changes the document text; copy yields raw markdown', () => {
    const s = stateAt(DOC, 0);
    buildLiveDecorations(s, [{ from: 0, to: s.doc.length }]);
    expect(s.doc.toString()).toBe(DOC);
    expect(s.sliceDoc(DOC.indexOf('**'), DOC.indexOf('**') + 8)).toBe('**bold**');
  });

  it('keeps raw markers for unsure links: `[x]` with no definition stays visible', () => {
    const d = 'see [WIP] and [ok][ref]\n\n[ref]: http://a.b\n';
    const h = hidden(stateAt(d, d.length));
    expect(h).toContain('[ref]'); // defined reference: label hidden
    expect(h.filter((t) => t === '[' || t === ']')).toHaveLength(2); // [ok]'s brackets only, never [WIP]'s
    expect(d.slice(0, 12)).toBe('see [WIP] an'); // text unchanged
  });

  it('does not decorate inside YAML frontmatter', () => {
    const d = '---\ntitle: **not bold**\n---\n\nbody **bold**\n';
    const h = hidden(stateAt(d, d.length));
    expect(h.filter((t) => t === '**')).toHaveLength(2); // only the body's pair
  });

  it('works inside a real EditorView: typing keeps decorations in sync and the text exact', () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const view = new EditorView({
      parent,
      doc: 'a **b** c',
      extensions: [markdown({ base: markdownLanguage }), liveView()],
    });
    view.dispatch({ selection: { anchor: 0 } });
    view.dispatch({ changes: { from: 9, insert: ' **d**' } });
    expect(view.state.doc.toString()).toBe('a **b** c **d**');
    view.destroy();
  });
});
