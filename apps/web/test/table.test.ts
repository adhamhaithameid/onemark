// @vitest-environment jsdom
/**
 * onemark-76u.6 — table editing. Insert and edit GFM tables without
 * hand-aligning pipes: every command rewrites the whole table block with
 * padded, aligned columns. Tests drive a real EditorView and assert the
 * exact document text.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorSelection } from '@codemirror/state';
import { EditorView, runScopeHandlers, type Command } from '@codemirror/view';

import {
  addTableColumn,
  addTableRow,
  alignTableColumn,
  cellsOf,
  deleteTableColumn,
  deleteTableRow,
  insertTable,
  nextTableCell,
  previousTableCell,
  tableAsCsv,
  tableRowBelow,
  tableStart,
} from '../src/table.js';
import { tableTools } from '../src/table-tools.js';
import { createLiveWiring } from '../src/workspace/live.js';

/** An editor that stays open measures itself later, and jsdom has no layout. */
const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((view) => view.destroy()));

function makeView(doc: string, anchor: number): EditorView {
  const parent = document.createElement('div');
  document.body.append(parent);
  const view = new EditorView({ parent, doc });
  views.push(view);
  view.dispatch({ selection: EditorSelection.cursor(anchor) });
  return view;
}

// '| Name | Value |' (16 incl \n offset 0-15), separator 16-31,
// '| a    | 1     |' 32-48, '| b    | 22    |' 49-64. Column widths 4 and 5.
const TABLE = ['| Name | Value |', '| ---- | ----- |', '| a    | 1     |', '| b    | 22    |'].join('\n');

describe('table structure commands (onemark-76u.6)', () => {
  it('insertTable writes an aligned 3x3 table and parks the cursor in the first body cell', () => {
    const view = makeView('', 0);
    expect(insertTable(view, 3, 3)).toBe(true);
    expect(view.state.doc.toString()).toBe(
      '| A   | B   | C   |\n| --- | --- | --- |\n|     |     |     |\n|     |     |     |',
    );
    // First body cell ends before the first row's closing pipe.
    expect(view.state.doc.line(3).to).toBeGreaterThanOrEqual(view.state.selection.main.from);
    expect(view.state.doc.line(3).from).toBeLessThan(view.state.selection.main.from);
  });

  it('addTableRow appends an aligned empty row after the cursor row', () => {
    const view = makeView(TABLE, 55); // in the last body row
    expect(addTableRow(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(TABLE + '\n|      |       |');
  });

  it('addTableColumn puts an aligned column to the right', () => {
    const view = makeView(TABLE, 10); // the Value column
    expect(addTableColumn(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(
      ['| Name | Value |     |', '| ---- | ----- | --- |', '| a    | 1     |     |', '| b    | 22    |     |'].join('\n'),
    );
  });

  it('deleteTableRow refuses the header and separator, and removes a body row', () => {
    const header = makeView(TABLE, 3);
    deleteTableRow(header);
    expect(header.state.doc.toString()).toBe(TABLE);
    const separator = makeView(TABLE, 20);
    deleteTableRow(separator);
    expect(separator.state.doc.toString()).toBe(TABLE);
    const body = makeView(TABLE, 40);
    expect(deleteTableRow(body)).toBe(true);
    expect(body.state.doc.toString()).toBe(['| Name | Value |', '| ---- | ----- |', '| b    | 22    |'].join('\n'));
  });

  it('deleteTableColumn removes the cursor column', () => {
    const view = makeView(TABLE, 10); // the Value column
    expect(deleteTableColumn(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(['| Name |', '| ---- |', '| a    |', '| b    |'].join('\n'));
  });

  it('commands outside a table report false and change nothing', () => {
    const view = makeView('plain text\n', 3);
    expect(addTableRow(view)).toBe(false);
    expect(addTableColumn(view)).toBe(false);
    expect(deleteTableRow(view)).toBe(false);
    expect(deleteTableColumn(view)).toBe(false);
    expect(view.state.doc.toString()).toBe('plain text\n');
  });

  it('knows where the table starts', () => {
    expect(tableStart(makeView(TABLE, 40).state)).toBe(0);
    expect(tableStart(makeView('text', 1).state)).toBeUndefined();
    expect(tableStart(makeView('| no dashes |\n| below |', 1).state)).toBeUndefined();
  });
});

/** Runs a command; `^` is the cursor. */
function after(marked: string, run: Command, language = false): string {
  const at = marked.indexOf('^');
  const doc = marked.replace('^', '');
  const parent = document.body.appendChild(document.createElement('div'));
  const view = new EditorView({ parent, doc, extensions: language ? [createLiveWiring('element').markdownFactory()] : [] });
  view.dispatch({ selection: { anchor: at } });
  const isDone = run(view);
  const { head } = view.state.selection.main;
  const text = view.state.doc.toString();
  view.destroy();
  return isDone ? `${text.slice(0, head)}^${text.slice(head)}` : 'no';
}

describe('a table keeps what it has', () => {
  it('alignment, escaped signs, spaces before it, and wide letters', () => {
    const from = '  | a | b\\|c^ | d |\n  |:-|:-:|--:|\n  | 1 | 2 | é |';
    expect(after(from, addTableRow)).toBe(
      '  | a   | b\\|c |   d |\n  | :-- | :--: | --: |\n  | ^    |      |     |\n  | 1   |  2   |   é |',
    );
    expect(after(from, addTableColumn)).toBe(
      '  | a   | b\\|c | ^    |   d |\n  | :-- | :--: | --- | --: |\n  | 1   |  2   |     |   é |',
    );
    expect(after(from, deleteTableColumn)).toBe('  | a   |   d^ |\n  | :-- | --: |\n  | 1   |   é |');
  });

  it('without outer signs, with short rows and with too many cells', () => {
    const from = 'a | b\n-|-\n1^\n1 | 2 | 3';
    expect(after(from, addTableRow, true)).toBe(
      '| a   | b   |     |\n| --- | --- | --- |\n| 1   |     |     |\n| ^    |     |     |\n| 1   | 2   | 3   |',
    );
  });

  it('is left alone in a quote, and in a single line', () => {
    expect(after('> | a^ |\n> | - |\n> | b |', addTableRow, true)).toBe('no');
    expect(after('| a^ |', addTableRow)).toBe('no');
  });
});

describe('alignment', () => {
  it('sets the column, changes it and removes it', () => {
    const start = '| a^ | b |\n| - | - |\n| 1 | 2 |';
    const right = after(start, alignTableColumn('right'));
    expect(right).toBe('|   a^ | b   |\n| --: | --- |\n|   1 | 2   |');
    expect(after(right, alignTableColumn('center'))).toBe('|  a^  | b   |\n| :-: | --- |\n|  1  | 2   |');
    expect(after(right, alignTableColumn('right'))).toBe('| a^   | b   |\n| --- | --- |\n| 1   | 2   |');
  });
});

describe('from cell to cell', () => {
  const T = '| a | b |\n| - | - |\n| c |   |';
  const at = (index: number): string => `${T.slice(0, index)}^${T.slice(index)}`;
  it('Tab goes on, over the dashes, and adds a row at the end', () => {
    expect(after(at(3), nextTableCell)).toBe(at(7));
    expect(after(at(7), nextTableCell)).toBe(at(23));
    expect(after(at(12), nextTableCell)).toBe(at(7)); // on the dashes
    expect(after(at(23), nextTableCell)).toBe(at(26)); // an empty cell
    expect(after(at(27), nextTableCell)).toBe('| a   | b   |\n| --- | --- |\n| c   |     |\n| ^    |     |');
    expect(after('te^xt', nextTableCell)).toBe('no');
  });
  it('Shift-Tab goes back, and leaves before the first cell', () => {
    expect(after(at(27), previousTableCell)).toBe(at(23));
    expect(after(at(23), previousTableCell)).toBe(at(7));
    expect(after(at(3), previousTableCell)).toBe('no');
  });
  it('Enter goes down, adds a row, and ends the table in an empty row', () => {
    expect(after(at(3), tableRowBelow)).toBe(at(23));
    const longer = after(at(23), tableRowBelow);
    expect(longer).toBe('| a   | b   |\n| --- | --- |\n| c   |     |\n| ^    |     |');
    expect(after(longer, tableRowBelow)).toBe('| a   | b   |\n| --- | --- |\n| c   |     |\n^');
  });
});

describe('insert', () => {
  const insert: Command = (view) => insertTable(view, 2, 1);
  it('keeps the empty line that a table needs before it', () => {
    const table = '| A   |\n| --- |\n| ^    |';
    expect(after('^', insert)).toBe(table);
    expect(after('text^', insert)).toBe(`text\n\n${table}`);
    expect(after('text\n^', insert)).toBe(`text\n\n${table}`);
    expect(after('text\n\n^', insert)).toBe(`text\n\n${table}`);
  });
});

it('copies for a spreadsheet', () => {
  const view = makeView('| a | b\\|c |\n|-|-|\n| x, y | "q" |', 3);
  expect(tableAsCsv(view.state)).toBe('a,b|c\n"x, y","""q"""');
  expect(tableAsCsv(makeView('text', 1).state)).toBeUndefined();
});

it('reads the cells of a line', () => {
  expect(cellsOf('| a | b\\|c |').map((cell) => cell.text)).toEqual(['a', 'b\\|c']);
  expect(cellsOf('a|b').map((cell) => cell.text)).toEqual(['a', 'b']);
});

describe('the bar and the keys', () => {
  const copy = vi.fn();
  const copyHtml = vi.fn();
  const open = (doc: string, anchor: number): EditorView => {
    const parent = document.body.appendChild(document.createElement('div'));
    parent.append(Object.assign(document.createElement('div'), { className: 'onemark-formatting-bar' }));
    return new EditorView({ parent, doc, selection: { anchor }, extensions: [tableTools({ copy, copyHtml })] });
  };
  const bar = (view: EditorView): HTMLElement | null => view.dom.parentElement!.querySelector('.om-table-buttons');

  it('shows in a table only, and stays while the user writes', () => {
    const view = open(`text\n\n${TABLE}`, 1);
    expect(bar(view)).toBeNull();
    view.dispatch({ selection: { anchor: 10 } });
    const shown = bar(view)!;
    expect([...shown.querySelectorAll('button')].every((button) => button.getAttribute('aria-label'))).toBe(true);
    view.dispatch({ changes: { from: 10, insert: 'x' } });
    expect(bar(view)).toBe(shown);
    view.dispatch({ selection: { anchor: 0 } });
    expect(bar(view)).toBeNull();
    view.destroy();
  });

  it('runs its commands', async () => {
    const view = open(TABLE, 40);
    await Promise.resolve(); // the toolbar comes after the editor
    const press = (label: string): void => bar(view)!.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click();
    press('Delete row');
    expect(view.state.doc.lines).toBe(3);
    press('Copy table as CSV');
    expect(copy).toHaveBeenCalledWith('Name,Value\nb,22', 'Table copied as CSV');
    press('Copy table as HTML');
    expect(copyHtml).toHaveBeenCalledWith('| Name | Value |\n| ---- | ----- |\n| b    | 22    |');
    const key = (name: string, init: KeyboardEventInit = {}): boolean =>
      runScopeHandlers(view, new KeyboardEvent('keydown', { key: name, ...init }), 'editor');
    expect(key('ArrowDown', { altKey: true, shiftKey: true })).toBe(true);
    expect(view.state.doc.lines).toBe(4);
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'text' } });
    expect(key('Tab')).toBe(false); // the focus can leave
    view.destroy();
  });
});
