// @vitest-environment jsdom
import { markdown } from '@codemirror/lang-markdown';
import { EditorSelection } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PAUSE, suggestions } from '../src/suggestions.js';
import { createWordModel } from '../src/word-model.js';

const model = (text: string, language = 'xx') => {
  const words = createWordModel(language);
  words.learn(text);
  return words;
};

describe('the word model', () => {
  it('ends a word with the one that the user writes most', () => {
    const words = model('launch plan. launch day. launder it.');
    expect(words.suggest('We lau')).toBe('nch');
    expect(words.suggest('Lau')).toBe('nch');
    expect(words.suggest('laund')).toBe('er');
  });

  it('lets the word before it decide', () => {
    const words = model('project meeting. project meeting. mean mean mean mean.');
    expect(words.suggest('project mea')).toBe('');
    expect(words.suggest('project me')).toBe('eting');
  });

  it('gives the next word only when it is sure', () => {
    const words = model('see you soon. see you soon. see you later.');
    expect(words.suggest('see you ')).toBe('soon');
    expect(words.suggest('unknown ')).toBe('');
    // A new sentence does not follow the last one.
    expect(words.suggest('see you. ')).toBe('');
  });

  it('knows other alphabets', () => {
    expect(model('المشروع الجديد. المشروع الكبير.').suggest('في المشر')).toBe('وع');
  });

  it('does not learn code, addresses and front matter', () => {
    const words = model('---\nsecretkey: hiddenvalue\n---\n```js\nconstvalue\n```\n`inlinecode` [text](https://addressword.example/pathword) https://otherword.example');
    for (const start of ['secre', 'hidde', 'const', 'inlin', 'addre', 'pathw', 'other']) expect(words.suggest(start)).toBe('');
    expect(words.suggest('te')).toBe('');
    expect(words.suggest('tex')).toBe('');
  });

  it('leaves short starts, capitals and one missing letter alone', () => {
    const words = model('launch launch launch launch');
    for (const text of ['l', 'LAU', 'launc', 'launch', '', ' ', '12']) expect(words.suggest(text)).toBe('');
  });

  it('answers fast with a big vocabulary', () => {
    const words = createWordModel('en');
    const letters = 'abcdefghij';
    for (let i = 0; i < 40_000; i++) words.learn([...String(i)].map((d) => letters[Number(d)]).join('') + 'word');
    const start = performance.now();
    for (let i = 0; i < 100; i++) words.suggest('some text abc');
    // One frame of the screen is 16 ms.
    expect((performance.now() - start) / 100).toBeLessThan(8);
  });
});

describe('the suggestion in the editor', () => {
  let view: EditorView;
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    view.destroy();
    vi.useRealTimers();
  });
  function start(doc: string, suggest: (before: string) => string = (before) => (before.endsWith('lau') ? 'nch' : '')): void {
    view = new EditorView({ doc, extensions: [markdown(), suggestions(suggest)], parent: document.body, selection: { anchor: doc.length } });
  }
  function type(text: string, userEvent = 'input.type'): void {
    const { head } = view.state.selection.main;
    view.dispatch({ changes: { from: head, insert: text }, selection: { anchor: head + text.length }, userEvent });
  }
  function ghost(): string | undefined {
    vi.advanceTimersByTime(PAUSE);
    return view.dom.querySelector('.om-ghost:not([hidden])')?.textContent ?? undefined;
  }
  const press = (key: string): boolean => runScopeHandlers(view, new KeyboardEvent('keydown', { key }), 'editor');

  it('shows the rest of the word, and Tab takes it', () => {
    start('la');
    type('u');
    expect(ghost()).toBe('nch');
    expect(view.state.doc.toString()).toBe('lau');
    expect(press('Tab')).toBe(true);
    expect(view.state.doc.toString()).toBe('launch');
    expect(view.state.selection.main.head).toBe(6);
    expect(ghost()).toBeUndefined();
    // Without a suggestion, Tab keeps its own meaning.
    expect(press('Tab')).toBe(false);
  });

  it('waits for a pause and stays out of the text that the browser edits', () => {
    start('la');
    type('u');
    expect(view.dom.querySelector('.om-ghost:not([hidden])')).toBeNull();
    expect(press('Tab')).toBe(false); // nobody can take what nobody sees
    expect(ghost()).toBe('nch');
    expect(view.contentDOM.querySelector('.om-ghost')).toBeNull();
    type('n');
    expect(view.dom.querySelector('.om-ghost:not([hidden])')).toBeNull();
  });

  it('goes away with Escape, a click and the next letter', () => {
    start('la');
    type('u');
    expect(ghost()).toBe('nch');
    expect(press('Escape')).toBe(true);
    expect(ghost()).toBeUndefined();
    expect(press('Escape')).toBe(false);
    view.dispatch({ changes: { from: 2, to: 3 }, userEvent: 'delete' });
    type('u');
    expect(ghost()).toBe('nch');
    view.dispatch({ selection: EditorSelection.cursor(0) });
    expect(ghost()).toBeUndefined();
  });

  it('stays quiet after a paste, before other text, in code and in a link', () => {
    start('la');
    type('u', 'input.paste');
    expect(ghost()).toBeUndefined();
    view.destroy();
    start('la');
    view.dispatch({ changes: { from: 2, insert: 'x' }, selection: { anchor: 2 } });
    type('u');
    expect(ghost()).toBeUndefined();
    for (const [doc, end] of [['`la`', 3], ['[a](la)', 6]] as const) {
      view.destroy();
      start(doc);
      view.dispatch({ selection: { anchor: end } });
      type('u');
      expect(ghost()).toBeUndefined();
    }
  });
});
