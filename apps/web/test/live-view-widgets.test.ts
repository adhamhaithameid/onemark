// @vitest-environment jsdom
/**
 * onemark-76u.13 — the ADR-0032 widget decision, implemented for the Live
 * view: task checkboxes are real widgets whose click rewrites exactly the
 * ` `/`x` character; quote bars are line decorations; list bullets and
 * tables stay raw. The document text stays byte-exact throughout.
 */

import { describe, expect, it } from 'vitest';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { EditorSelection } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';
import { EditorView } from '@codemirror/view';

import { TaskWidget, liveMarkdownExtension } from '../src/live-view/extensions.js';
import { buildLiveDecorations, liveView } from '../src/live-view/liveView.js';
import { toggleTaskMarkerAt } from '../src/live-view/widgets.js';

function state(doc: string, _cursor: number) {
  const view = new EditorView({
    parent: (() => {
      const p = document.createElement('div');
      document.body.append(p);
      return p;
    })(),
    doc,
    // liveView() is what places the decorations (and so the widget DOM).
    extensions: [markdown({ base: markdownLanguage, extensions: liveMarkdownExtension }), liveView()],
  });
  // A cold first parse can take longer than CodeMirror's 20 ms.
  forceParsing(view, doc.length, 5000);
  return view;
}

/** Widget decorations in the set (ADR-0032: only task markers may have one). */
function widgets(view: EditorView): { checked: boolean; pos: number }[] {
  const set = buildLiveDecorations(view.state, [{ from: 0, to: view.state.doc.length }]);
  const out: { checked: boolean; pos: number }[] = [];
  const it = set.iter();
  while (it.value) {
    const spec = it.value.spec as { widget?: unknown };
    if (spec.widget instanceof TaskWidget) {
      out.push({ checked: spec.widget.checked, pos: it.from });
    }
    it.next();
  }
  return out;
}

/** Class names on line/mark decorations. */
function classes(view: EditorView): string[] {
  const set = buildLiveDecorations(view.state, [{ from: 0, to: view.state.doc.length }]);
  const out: string[] = [];
  const it = set.iter();
  while (it.value) {
    const cls = (it.value.spec as { class?: string }).class;
    if (cls) out.push(...cls.split(' '));
    it.next();
  }
  return out;
}

describe('task checkbox widgets (ADR-0032 / onemark-76u.13)', () => {
  it('a task line gets exactly one checkbox widget, unchecked or checked', () => {
    const doc = '- [ ] buy milk\n- [x] done thing\n';
    const view = state(doc, doc.length);
    const w = widgets(view);
    expect(w).toHaveLength(2);
    expect(w[0]).toEqual({ checked: false, pos: doc.indexOf('[ ]') });
    expect(w[1]).toEqual({ checked: true, pos: doc.indexOf('[x]') });
    view.destroy();
  });

  it('a plain bullet list gets no checkbox', () => {
    const doc = '- one\n- two\n';
    const view = state(doc, doc.length);
    expect(widgets(view)).toHaveLength(0);
    view.destroy();
  });

  it('toggleTaskMarkerAt rewrites exactly the box character', () => {
    const doc = '- [ ] buy milk\n';
    const view = state(doc, 0);
    const at = doc.indexOf('[ ]');
    expect(toggleTaskMarkerAt(view, at)).toBe(true);
    expect(view.state.doc.toString()).toBe('- [x] buy milk\n');
    // Toggle back.
    expect(toggleTaskMarkerAt(view, at)).toBe(true);
    expect(view.state.doc.toString()).toBe('- [ ] buy milk\n');
    view.destroy();
  });

  it('toggleTaskMarkerAt outside a marker reports false and changes nothing', () => {
    const doc = '- plain\n';
    const view = state(doc, 0);
    expect(toggleTaskMarkerAt(view, 0)).toBe(false);
    expect(view.state.doc.toString()).toBe('- plain\n');
    view.destroy();
  });

  it('clicking the rendered checkbox toggles the box character in the document', () => {
    const doc = '- [ ] buy milk\n';
    const view = state(doc, 0);
    view.dispatch({ selection: EditorSelection.cursor(doc.length) }); // markers away from cursor
    const input = view.dom.querySelector('.onemark-task-box input') as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.checked).toBe(false);
    input.click();
    expect(view.state.doc.toString()).toBe('- [x] buy milk\n');
    view.destroy();
  });
});

describe('quote bars and raw elements (ADR-0032 / onemark-76u.13)', () => {
  it('a plain quote gets the ol-quote bar on every quote line', () => {
    const doc = '> line one\n> line two\n';
    const view = state(doc, doc.length);
    const cls = classes(view);
    expect(cls.filter((c) => c === 'ol-quote')).toHaveLength(2);
    view.destroy();
  });

  it('an alert keeps its own classes (the alert branch wins over ol-quote)', () => {
    const doc = '> [!NOTE]\n> body\n';
    const view = state(doc, doc.length);
    const cls = classes(view);
    expect(cls).toContain('ol-alert-note');
    expect(cls).not.toContain('ol-quote');
    view.destroy();
  });

  it('bullets show as bullets, except on the line of the cursor', () => {
    const doc = '- one\n- two\n';
    const view = state(doc, doc.length - 1);
    view.dispatch({ selection: { anchor: doc.length - 1 } });
    expect(view.contentDOM.querySelectorAll('.ol-bullet')).toHaveLength(1);
    expect(view.contentDOM.querySelectorAll('.cm-line')[1]?.textContent).toBe('- two');
    expect(view.state.doc.toString()).toBe(doc);
    view.destroy();
  });

  it('a table keeps its text and gets the code font', () => {
    const doc = '| A | B |\n| - | - |\n| 1 | 2 |\n\nend';
    const view = state(doc, doc.length);
    expect(classes(view).filter((c) => c === 'ol-table')).toHaveLength(3);
    expect(view.contentDOM.querySelector('.cm-line')?.textContent).toBe('| A | B |');
    view.destroy();
  });
});
