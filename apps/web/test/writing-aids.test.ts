// @vitest-environment jsdom
import { foldable, foldedRanges, forceParsing } from '@codemirror/language';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { formatting } from '../src/formatting.js';
import { MENU_COMMANDS, acceleratorFor } from '../src/shell/shortcuts.js';
import { createLiveWiring } from '../src/workspace/live.js';
import {
  foldAll, insertCodeBlock, insertDate, insertFootnote, insertRule, tickTask, toggleFoldHere, unfoldAll, writingAids, writtenDate,
} from '../src/writing-aids.js';

let view: EditorView;
let typewriter = false;
const done = vi.fn();

/** `|` is the cursor; two of them are a selection. */
function editor(marked: string): EditorView {
  const [a = '', b, c = ''] = marked.split('|');
  const doc = a + (b ?? '') + c;
  const anchor = b === undefined ? 0 : a.length;
  const head = marked.split('|').length === 3 ? a.length + b!.length : anchor;
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      selection: { anchor, head },
      // The keys of the real editor, in the order of `editor-host.ts`.
      extensions: [
        history(),
        formatting(),
        writingAids({ typewriter: () => typewriter, done }),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        createLiveWiring('element').markdownFactory(),
      ],
    }),
  });
  forceParsing(view, doc.length, 5000);
  return view;
}
const text = (): string => {
  const { head } = view.state.selection.main;
  const doc = view.state.doc.toString();
  return `${doc.slice(0, head)}|${doc.slice(head)}`;
};
const folds = (): string[] => {
  const found: string[] = [];
  foldedRanges(view.state).between(0, view.state.doc.length, (from, to) => void found.push(view.state.sliceDoc(from, to)));
  return found;
};
/** The lines that can fold. */
const foldableLines = (): string[] => {
  const { state } = view;
  const lines = Array.from({ length: state.doc.lines }, (_, i) => state.doc.line(i + 1));
  return lines.filter((line) => foldable(state, line.from, line.to)).map((line) => line.text);
};

afterEach(() => {
  view.destroy();
  typewriter = false;
  vi.clearAllMocks();
});

const NOTE = `# One

two lines
of text

## Two

- a
  - b
- c

# Three
end
`;

describe('folding', () => {
  it('is for headings, nested lists and code, not for paragraphs', () => {
    editor(`${NOTE}\n\`\`\`js\nx\n\`\`\`\n\n| a |\n|-|\n| b |\n\n> q\n> r\n`);
    expect(foldableLines()).toEqual(['# One', '## Two', '- a', '# Three', '```js']);
  });

  it('folds up to the next heading of the level, and works for underlined headings', () => {
    editor(`|${NOTE}`);
    toggleFoldHere(view);
    expect(folds()).toEqual([NOTE.slice(5, NOTE.indexOf('- c') + 3)]);
    toggleFoldHere(view);
    expect(folds()).toEqual([]);
    view.destroy();
    editor('Title\n=====\n\ntext\n');
    expect(foldableLines()).toEqual(['Title']);
  });

  it('folds from inside, and the cursor stays in sight', () => {
    editor(NOTE.replace('of text', 'of |text'));
    toggleFoldHere(view);
    expect(folds()).toHaveLength(1);
    expect(text()).toContain('# One|');
    view.destroy();
    editor('no |heading\n');
    toggleFoldHere(view);
    expect(folds()).toEqual([]);
  });

  it('has an arrow that a click and a screen reader can use', () => {
    editor(NOTE);
    const arrow = (): HTMLElement => view.contentDOM.querySelector<HTMLElement>('.om-fold')!;
    expect(view.contentDOM.querySelectorAll('.om-fold')).toHaveLength(4);
    expect(arrow().getAttribute('aria-expanded')).toBe('true');
    arrow().click();
    expect(folds()).toHaveLength(1);
    expect([arrow().getAttribute('aria-label'), arrow().getAttribute('aria-expanded')]).toEqual(['Unfold', 'false']);
    arrow().click();
    expect(folds()).toEqual([]);
    foldAll(view);
    expect(folds().length).toBeGreaterThan(0);
    unfoldAll(view);
    expect(folds()).toEqual([]);
  });

  it('never changes the text', () => {
    editor(NOTE);
    foldAll(view);
    expect(view.state.doc.toString()).toBe(NOTE);
  });
});

describe('blocks', () => {
  it.each([
    ['a| b', '```|\na b\n```'],
    ['x\n|one\ntwo|\ny', 'x\n```|\none\ntwo\n```\ny'],
    ['|```\na\n```|', '````|\n```\na\n```\n````'],
    ['|', '```|\n\n```'],
  ])('puts %j in a code block', (from, to) => {
    editor(from);
    insertCodeBlock(view);
    expect(text()).toBe(to);
  });

  it.each([
    ['te|xt', 'text\n\n---\n|'],
    ['a\n\n|\nb', 'a\n\n---\n|\nb'],
  ])('puts a line after %j', (from, to) => {
    editor(from);
    insertRule(view);
    expect(text()).toBe(to);
  });

  it.each([
    ['a|', 'a[^1]\n\n[^1]: |'],
    ['a|\n', 'a[^1]\n\n[^1]: |'],
    ['a|\n\n', 'a[^1]\n\n[^1]: |'],
    ['a[^1] b|\n\n[^1]: x', 'a[^1] b[^2]\n\n[^1]: x\n[^2]: |'],
    ['a[^7] b|\n\n[^7]: x\n', 'a[^7] b[^8]\n\n[^7]: x\n[^8]: |'],
  ])('adds a footnote to %j', (from, to) => {
    editor(from);
    insertFootnote(view);
    expect(text()).toBe(to);
  });

  it.each([
    ['- [ ] a|', '- [x] a|'],
    ['- [X] a|', '- [ ] a|'],
    ['  > 1. [x] a|', '  > 1. [ ] a|'],
    ['- a [ ]|', '- [ ] a [ ]|'],
  ])('ticks %j', (from, to) => {
    editor(from);
    tickTask(view);
    expect(text()).toBe(to);
  });
});

describe('dates', () => {
  const when = new Date(2017, 6, 11, 10, 43);
  it('are in the order of the language, with the digits 0 to 9', () => {
    expect(writtenDate('date', when, 'en-GB')).toBe('11 Jul 2017');
    expect(writtenDate('dateTime', when, 'en-GB')).toBe('11 Jul 2017, 10:43');
    expect(writtenDate('short', when, 'en-GB')).toBe('11/07/2017');
    expect(writtenDate('time', when, 'en-GB')).toBe('10:43');
    expect(writtenDate('short', when, 'en-US')).toBe('07/11/2017');
    expect(writtenDate('short', when, 'ar-EG')).toMatch(/2017/);
  });

  it('go to the place of the cursor', () => {
    editor('on |then|.');
    insertDate('short')(view);
    expect(view.state.doc.toString()).toMatch(/^on [\d/.-]+\.$/);
  });
});

describe('the keys', () => {
  // jsdom is no Mac: Mod is Ctrl.
  const press = (key: string, init: KeyboardEventInit = {}): boolean =>
    runScopeHandlers(view, new KeyboardEvent('keydown', { key, ctrlKey: true, ...init }), 'editor');

  it('do not take a shortcut of the app', () => {
    // The editor sees a key first. Only the headings win, on purpose.
    const taken = MENU_COMMANDS.filter(({ id }) => {
      const parts = acceleratorFor(id, 'other').split('+');
      const name = parts.at(-1)!;
      // With Shift, a keyboard sends the big letter.
      const letter = parts.includes('Shift') ? name : name.toLowerCase();
      const key = name === '←' ? 'ArrowLeft' : name === '→' ? 'ArrowRight' : letter;
      editor('one\ntwo|\nthree');
      const event = new KeyboardEvent('keydown', {
        key, ctrlKey: parts.includes('Ctrl'), shiftKey: parts.includes('Shift'), altKey: parts.includes('Alt'),
      });
      const isTaken = runScopeHandlers(view, event, 'editor');
      view.destroy();
      return isTaken;
    }).map(({ id }) => id);
    editor('');
    const headings = ['go-all', 'go-untagged', 'go-tasks', 'go-today', 'go-pinned', 'go-archive'];
    const sameCommand = ['bold', 'italic', 'code'];
    expect(taken).toEqual([...headings, ...sameCommand]);
  });

  it('run the commands', () => {
    editor('one\n|two\nthree');
    press('ArrowUp', { altKey: true });
    expect(text()).toBe('|two\none\nthree');
    press('ArrowDown', { altKey: true });
    press('5', { altKey: true });
    expect(view.state.doc.line(2).text).toBe('##### two');
    press('.');
    press('Enter');
    expect(done).toHaveBeenCalledTimes(1);
  });
});

describe('typewriter mode', () => {
  const scrolls = (spec: Parameters<EditorView['dispatch']>[0]): boolean =>
    view.state.update(spec as never).effects.some((effect) => (effect.value as { y?: string } | null)?.y === 'center');

  it('follows the keyboard and not the pointer', () => {
    editor('a\nb\nc');
    const typed = { changes: { from: 0, insert: 'x' }, userEvent: 'input.type' };
    expect(scrolls(typed)).toBe(false); // off
    typewriter = true;
    expect(scrolls(typed)).toBe(true);
    expect(scrolls({ selection: { anchor: 2 }, userEvent: 'select' })).toBe(true);
    expect(scrolls({ selection: { anchor: 2 }, userEvent: 'select.pointer' })).toBe(false);
    expect(scrolls({ changes: { from: 0, insert: 'x' } })).toBe(false); // a file that loads
  });
});
