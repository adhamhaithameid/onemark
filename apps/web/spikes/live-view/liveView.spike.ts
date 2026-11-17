// Spike onemark-76u.1 — experiment C: the decoration prototype keeps the file text intact
// and reveals/hides markers by cursor position.
import { describe, expect, it } from 'vitest';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

import { atomicRangesOf, buildLiveDecorations, liveView } from './liveView.js';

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

// onemark-76u.10 hardening: atomicRanges over hidden markers, IME safety.
describe('Live view hardening', () => {
  const DOC = '# Title\n\nplain **bold** and `code`\n';

  /** Sorted range texts of a decoration set, for assertions. */
  function rangeTexts(s: EditorState, set: { iter(): { value: unknown; from: number; to: number; next(): void } }): string[] {
    const out: string[] = [];
    const it = set.iter();
    while (it.value) {
      out.push(s.sliceDoc(it.from, it.to));
      it.next();
    }
    return out;
  }

  it('atomicRangesOf derives exactly the hidden-marker ranges from the decoration set', () => {
    const s = stateAt(DOC, DOC.length); // cursor at end: all markers hidden
    const atomic = atomicRangesOf(buildLiveDecorations(s, [{ from: 0, to: s.doc.length }]));
    const texts = rangeTexts(s, atomic);
    expect(texts).toContain('# ');
    expect(texts.filter((t) => t === '**')).toHaveLength(2);
    expect(texts.filter((t) => t === '`')).toHaveLength(2);
    // Line and mark decorations wrap visible text and must stay out.
    expect(texts).toHaveLength(5);
    expect(texts).not.toContain('bold');
  });

  it('exposes the same ranges through the EditorView.atomicRanges facet', () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const view = new EditorView({
      parent,
      doc: DOC,
      extensions: [markdown({ base: markdownLanguage }), liveView()],
    });
    view.dispatch({ selection: { anchor: DOC.length } });
    const sets = view.state.facet(EditorView.atomicRanges).map((f) => f(view));
    expect(sets).toHaveLength(1);
    expect(rangeTexts(view.state, sets[0]!)).toHaveLength(5);
    view.destroy();
  });

  it('updates decorations during an IME composition and never corrupts the document', () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const view = new EditorView({
      parent,
      doc: 'a **b** c',
      extensions: [markdown({ base: markdownLanguage }), liveView()],
    });
    // Cursor at 0: the bold element is untouched, its ** markers are hidden.
    expect(view.contentDOM.textContent).toBe('a b c');
    // Cursor inside the element: markers revealed.
    view.dispatch({ selection: { anchor: 4 } });
    expect(view.contentDOM.textContent).toBe('a **b** c');
    // Enter the composing state. jsdom has no real IME, so the spike test
    // pokes the internal flag that `view.composing` reads; the browser flows
    // in spikes/live-view/live-view.spike.spec.ts drive real compositions.
    (view as unknown as { inputState: { composing: number } }).inputState.composing = 1;
    // Composed text lands in the document. The rebuild must run while
    // composing: CodeMirror never maps plugin decorations itself, so a
    // deferred rebuild leaves stale ranges that corrupt the composition
    // redraw (found and fixed in onemark-76u.10).
    view.dispatch({ changes: { from: 0, insert: 'X' }, selection: { anchor: 1 } });
    expect(view.state.doc.toString()).toBe('Xa **b** c'); // doc exact ...
    expect(view.contentDOM.textContent).toBe('Xa b c'); // ... and set already fresh
    view.contentDOM.dispatchEvent(new CompositionEvent('compositionend'));
    expect(view.composing).toBe(false);
    // Revealing after the composition still works.
    view.dispatch({ selection: { anchor: 5 } });
    expect(view.contentDOM.textContent).toBe('Xa **b** c');
    view.destroy();
  });
});
