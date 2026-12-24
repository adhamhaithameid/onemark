// @vitest-environment jsdom
import { history, undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import fc from 'fast-check';
import { expect, it } from 'vitest';

import { changedPart, replaceText } from '../src/replace-text.js';

it('finds one change that makes the new text', () => {
  const words = fc.string({ unit: fc.constantFrom('a', 'b', '\n'), maxLength: 12 });
  fc.assert(fc.property(words, words, (before, after) => {
    const part = changedPart(before, after);
    expect(part ? before.slice(0, part.from) + part.insert + before.slice(part.to) : before).toBe(after);
  }));
});

it('is one step for Undo, and keeps the selection inside the text', () => {
  const view = new EditorView({ doc: 'one two', extensions: [history()] });
  view.dispatch({ changes: { from: 7, insert: '!' }, userEvent: 'input' });
  replaceText(view, 'one\r\nTWO', [[99, 99]]);
  expect(view.state.doc.toString()).toBe('one\nTWO');
  expect(view.state.selection.main.head).toBe(7);
  undo(view);
  expect(view.state.doc.toString()).toBe('one two!');
  view.destroy();
});
