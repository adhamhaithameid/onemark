// @vitest-environment jsdom
import { forceParsing } from '@codemirror/language';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { cellPosition } from '../src/live-view/blocks.js';
import { liveView } from '../src/live-view/liveView.js';
import { createLiveWiring } from '../src/workspace/live.js';

let view: EditorView;
/** Draws a table with one row per line of text; everything else as its text. */
const draw = vi.fn(async (markdown: string): Promise<HTMLElement> => {
  if (markdown.includes('broken')) throw new Error('no');
  const box = document.createElement('div');
  const lines = markdown.split('\n').filter((line) => line.startsWith('|') && !/^\|[-|]+$/.test(line));
  box.innerHTML = lines.length
    ? `<table>${lines.map((line) => `<tr>${line.slice(1, -1).split('|').map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</table>`
    : `<p class="drawn">${markdown.length}</p>`;
  return box;
});

function editor(doc: string, anchor = 0): void {
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      selection: { anchor },
      extensions: [createLiveWiring('element').markdownFactory(), liveView('element', draw)],
    }),
  });
  forceParsing(view, doc.length, 5000);
}
const boxes = (): string[] => [...view.dom.querySelectorAll('.om-drawn')].map((box) => box.className.split(' ')[1]!.slice(9));
const drawn = () => vi.waitFor(() => expect(view.dom.querySelector('.om-drawn > :not(pre)')).toBeTruthy());

afterEach(() => {
  view.destroy();
  draw.mockClear();
});

const TABLE = '|a|b|\n|-|-|\n|c|d|';

describe('drawn blocks', () => {
  it.each([
    ['a table', TABLE, 'table'],
    ['an image', '![A](a.png)', 'image'],
    ['two images', '![A](a.png)\n![B](<b.png> "t")'.replace('<b.png>', 'b.png'), 'image'],
    ['a diagram', '```mermaid\ngraph TD\n```', 'diagram'],
    ['a formula', '$$\nx^2\n$$', 'math'],
    ['an embed', '![[Plan#Goals]]', 'embed'],
    ['a formula in a fence', '~~~math\nx\n~~~', 'math'],
  ])('draws %s', async (_, text, kind) => {
    editor(`top\n\n${text}\n\nend\n`);
    expect(boxes()).toEqual([kind]);
    await drawn();
    expect(draw).toHaveBeenCalledWith(text);
    expect(view.state.doc.toString()).toBe(`top\n\n${text}\n\nend\n`);
  });

  it.each([
    ['text with an image', 'see ![A](a.png) here'],
    ['code', '```js\nx\n```'],
    ['a table in a quote', '> |a|\n> |-|'],
    ['a very long table', `|a|\n|-|\n${'|x|\n'.repeat(6000)}`],
    ['a price', 'from $$5 to $$6 today'],
  ])('leaves %s as text', (_, text) => {
    editor(`top\n\n${text}\n`);
    expect(boxes()).toEqual([]);
  });

  it('shows the Markdown while the cursor is in the block', async () => {
    editor(`top\n\n${TABLE}\n\nend\n`);
    await drawn();
    view.dispatch({ selection: { anchor: 8 } });
    expect(boxes()).toEqual([]);
    expect(view.contentDOM.textContent).toContain('|a|b|');
    view.dispatch({ selection: { anchor: 0 } });
    expect(boxes()).toEqual(['table']);
    await drawn();
    expect(draw).toHaveBeenCalledTimes(1); // the first drawing is used again
  });

  it('draws the new text after a change', async () => {
    editor(`top\n\n${TABLE}\n`);
    await drawn();
    const at = view.state.doc.toString().indexOf('d|');
    view.dispatch({ changes: { from: at, to: at + 1, insert: 'new' } });
    await vi.waitFor(() => expect(view.dom.querySelector('.om-drawn')?.textContent).toContain('new'));
    // A change elsewhere draws nothing.
    draw.mockClear();
    view.dispatch({ changes: { from: 0, insert: 'more ' } });
    expect(boxes()).toEqual(['table']);
    expect(draw).not.toHaveBeenCalled();
  });

  it('gives a table the link definitions of the note', async () => {
    const table = '|a|\n|-|\n|[x][ref]|';
    editor(`top\n\n${table}\n\n[ref]: https://x.dev\n`);
    await drawn();
    expect(draw).toHaveBeenCalledWith(`${table}\n\n[ref]: https://x.dev`);
  });

  it('keeps the text when the block cannot be drawn', async () => {
    editor('top\n\n```mermaid\nbroken\n```\n');
    await vi.waitFor(() => expect(draw).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(view.dom.querySelector('.om-drawn')?.textContent).toContain('broken');
  });

  it('the arrow keys go into a block and not over it', async () => {
    editor(`top\n\n${TABLE}\n\nend\n`, 4);
    const { from, to } = { from: 5, to: 5 + TABLE.length };
    // jsdom has no layout: say where the editor would go.
    const goes = vi.spyOn(view, 'moveVertically');
    const press = (key: string, target: number): void => {
      goes.mockReturnValue(EditorSelection.cursor(target));
      runScopeHandlers(view, new KeyboardEvent('keydown', { key }), 'editor');
    };
    press('ArrowDown', to + 1);
    expect(view.state.selection.main.head).toBe(from);
    expect(boxes()).toEqual([]);
    view.dispatch({ selection: { anchor: to + 1 } });
    press('ArrowUp', 4);
    expect(view.state.selection.main.head).toBe(to - '|c|d|'.length);
    // Inside the block, and away from it, the editor moves as always.
    view.dispatch({ selection: { anchor: 0 } });
    const enters = (key: string, target: number): boolean => {
      goes.mockReturnValue(EditorSelection.cursor(target));
      const before = view.state.selection.main.head;
      runScopeHandlers(view, new KeyboardEvent('keydown', { key }), 'editor');
      return view.state.selection.main.head === from && before !== from;
    };
    expect(enters('ArrowDown', 4)).toBe(false);
  });

  it('a click on a cell goes to the text of that cell', async () => {
    editor(`top\n\n${TABLE}\n`);
    await drawn();
    view.dom.querySelectorAll('td')[3]!.click();
    const { head } = view.state.selection.main;
    expect(view.state.sliceDoc(head - 1, head + 1)).toBe('d|');
    expect(boxes()).toEqual([]);
  });
});

describe('the place of a cell', () => {
  const at = (doc: string, row: number, column: number): string => {
    const state = EditorState.create({ doc });
    const position = cellPosition(state, 0, row, column);
    return `${doc.slice(state.doc.lineAt(position).from, position)}|`;
  };
  it('counts from the text, with or without the outer signs', () => {
    expect(at('| a | b |\n|--|--|\n| c | d |', 0, 0)).toBe('| a|');
    expect(at('| a | b |\n|--|--|\n| c | d |', 1, 1)).toBe('| c | d|');
    expect(at('a | b\n--|--\nc | d', 1, 0)).toBe('c|');
    expect(at('a | b\n--|--\nc | d', 1, 1)).toBe('c | d|');
  });
  it('knows an escaped sign and a short row', () => {
    expect(at('|a|b|\n|-|-|\n|x\\|y|z|', 1, 1)).toBe('|x\\|y|z|');
    expect(at('|a|b|\n|-|-|\n|x|', 1, 1)).toBe('|x||');
  });
});
