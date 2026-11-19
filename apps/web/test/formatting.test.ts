// @vitest-environment jsdom
/**
 * onemark-76u.4 — formatting toolbar, shortcuts, list/task continuation and
 * smart indent. The commands are pure CodeMirror transactions, so every test
 * drives a real EditorView and asserts the exact document text and selection.
 * GFM syntax only (PRD v2: "the toolbar and shortcuts insert GFM syntax
 * only").
 */

import { describe, expect, it } from 'vitest';
import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

import {
  createFormattingToolbar,
  formatting,
  insertLink,
  toggleBold,
  toggleHeading,
  toggleInlineCode,
  toggleItalic,
  toggleQuote,
  toggleTask,
} from '../src/formatting.js';

function makeView(doc: string, anchor: number, head = anchor): { view: EditorView; parent: HTMLElement } {
  const parent = document.createElement('div');
  document.body.append(parent);
  const view = new EditorView({
    parent,
    doc,
    extensions: [formatting()],
  });
  view.dispatch({ selection: EditorSelection.range(anchor, head) });
  return { view, parent };
}

describe('inline wrapping (onemark-76u.4)', () => {
  it('bold wraps the selection', () => {
    const { view } = makeView('hello world', 6, 11);
    toggleBold(view);
    expect(view.state.doc.toString()).toBe('hello **world**');
    // The selection covers the wrapped text.
    expect(view.state.selection.main.from).toBe(8);
    expect(view.state.selection.main.to).toBe(13);
  });

  it('bold unwraps when the selection is already wrapped', () => {
    const { view } = makeView('hello **world**', 8, 13);
    toggleBold(view);
    expect(view.state.doc.toString()).toBe('hello world');
  });

  it('italic and inline code wrap and unwrap too', () => {
    const a = makeView('text', 0, 4);
    toggleItalic(a.view);
    expect(a.view.state.doc.toString()).toBe('*text*');
    toggleItalic(a.view);
    expect(a.view.state.doc.toString()).toBe('text');

    const b = makeView('text', 0, 4);
    toggleInlineCode(b.view);
    expect(b.view.state.doc.toString()).toBe('`text`');
    toggleInlineCode(b.view);
    expect(b.view.state.doc.toString()).toBe('text');
  });

  it('an empty selection inserts a marker pair and parks the cursor inside', () => {
    const { view } = makeView('ab', 1);
    toggleBold(view);
    expect(view.state.doc.toString()).toBe('a****b');
    expect(view.state.selection.main.from).toBe(3);
    expect(view.state.selection.main.to).toBe(3);
  });

  it('link wraps the selection as [text](url) and selects the url', () => {
    const { view } = makeView('see this', 4, 8);
    insertLink(view);
    expect(view.state.doc.toString()).toBe('see [this](url)');
    expect(view.state.selection.main.from).toBe(11);
    expect(view.state.selection.main.to).toBe(14);
  });
});

describe('line prefixes: headings, quote, task (onemark-76u.4)', () => {
  it('heading replaces any existing level on the line', () => {
    const { view } = makeView('Title', 0);
    toggleHeading(view, 2);
    expect(view.state.doc.toString()).toBe('## Title');
    toggleHeading(view, 2);
    expect(view.state.doc.toString()).toBe('Title');
  });

  it('headings apply to every selected line', () => {
    const { view } = makeView('one\ntwo\nthree', 0, 7); // selects "one\ntwo"
    toggleHeading(view, 3);
    expect(view.state.doc.toString()).toBe('### one\n### two\nthree');
  });

  it('quote toggles per line', () => {
    const { view } = makeView('plain\nquoted', 0, 12);
    toggleQuote(view);
    expect(view.state.doc.toString()).toBe('> plain\n> quoted');
    toggleQuote(view);
    expect(view.state.doc.toString()).toBe('plain\nquoted');
  });

  it('task converts a plain line and a bare list item, and toggles off', () => {
    const { view } = makeView('buy milk', 0);
    toggleTask(view);
    expect(view.state.doc.toString()).toBe('- [ ] buy milk');
    toggleTask(view);
    expect(view.state.doc.toString()).toBe('buy milk');

    const list = makeView('- plain item', 0);
    toggleTask(list.view);
    expect(list.view.state.doc.toString()).toBe('- [ ] plain item');
  });

  it('task keeps nested list indentation', () => {
    const { view } = makeView('  - deep item', 0);
    toggleTask(view);
    expect(view.state.doc.toString()).toBe('  - [ ] deep item');
  });
});

describe('list continuation on Enter (onemark-76u.4)', () => {
  function pressEnter(doc: string, at: number): { view: EditorView; handled: boolean } {
    const { view } = makeView(doc, at);
    // Simulate the key press through the keymap seam. dispatchEvent returns
    // false when CodeMirror consumed (and cancelled) the event.
    const handled = view.contentDOM.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }),
    );
    return { view, handled };
  }

  it('continues a task item', () => {
    const { view, handled } = pressEnter('- [ ] buy milk', 14);
    expect(handled).toBe(false); // consumed
    expect(view.state.doc.toString()).toBe('- [ ] buy milk\n- [ ] ');
    expect(view.state.selection.main.from).toBe(21);
  });

  it('continues a bullet item', () => {
    const { view } = pressEnter('- first', 7);
    expect(view.state.doc.toString()).toBe('- first\n- ');
  });

  it('increments an ordered list item', () => {
    const { view } = pressEnter('1. first', 8);
    expect(view.state.doc.toString()).toBe('1. first\n2. ');
  });

  it('an empty item exits the list instead of stacking markers', () => {
    const { view } = pressEnter('- [ ] ', 6);
    expect(view.state.doc.toString()).toBe('');
  });

  it('plain text keeps the default Enter', () => {
    const { view, handled } = pressEnter('plain line', 10);
    expect(handled).toBe(true); // not consumed by the list continuation
    expect(view.state.doc.toString()).toBe('plain line');
    expect(view.state.selection.main.from).toBe(10);
  });

  it('continues a quote line', () => {
    const { view, handled } = pressEnter('> said', 6);
    expect(handled).toBe(false); // consumed
    expect(view.state.doc.toString()).toBe('> said\n> ');
  });
});

describe('smart indent with Tab (onemark-76u.4)', () => {
  function pressTab(doc: string, at: number, shift = false): EditorView {
    const { view } = makeView(doc, at);
    view.contentDOM.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', shiftKey: shift, bubbles: true, cancelable: true }),
    );
    return view;
  }

  it('indents a list item under the cursor', () => {
    const view = pressTab('- item', 3);
    expect(view.state.doc.toString()).toBe('  - item');
  });

  it('outdents with Shift+Tab, two spaces per step, never past the margin', () => {
    const view = pressTab('  - item', 5, true);
    expect(view.state.doc.toString()).toBe('- item');
    const nested = pressTab('      - deep', 8, true);
    expect(nested.state.doc.toString()).toBe('    - deep');
    const atMargin = pressTab('- item', 3, true);
    expect(atMargin.state.doc.toString()).toBe('- item');
  });

  it('Tab outside a list is left to the browser (focus stays free)', () => {
    const { view } = makeView('plain text', 5);
    const handled = view.contentDOM.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true }),
    );
    expect(handled).toBe(true); // not consumed: the default (focus move) happens
    expect(view.state.doc.toString()).toBe('plain text');
  });
});

describe('the toolbar DOM (onemark-76u.4)', () => {
  it('builds real buttons with accessible labels, and clicks keep the selection', () => {
    const { view, parent } = makeView('text', 0, 4);
    const bar = createFormattingToolbar(view);
    parent.append(bar);
    const buttons = [...bar.querySelectorAll('button')];
    expect(buttons.length).toBeGreaterThanOrEqual(8);
    for (const b of buttons) {
      expect(b.getAttribute('aria-label')).toBeTruthy();
      expect(b.getAttribute('title')).toBeTruthy();
    }
    // Every button applies its command through the editor view.
    const bold = buttons.find((b) => b.dataset['action'] === 'bold')!;
    bold.click();
    expect(view.state.doc.toString()).toBe('**text**');
    // The editor selection survived the click (buttons never steal focus).
    expect(view.state.selection.main.from).toBe(2);
    expect(view.state.selection.main.to).toBe(6);
  });
});
