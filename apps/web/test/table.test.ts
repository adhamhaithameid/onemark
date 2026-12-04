// @vitest-environment jsdom
/**
 * onemark-76u.6 — table editing. Insert and edit GFM tables without
 * hand-aligning pipes: every command rewrites the whole table block with
 * padded, aligned columns. Tests drive a real EditorView and assert the
 * exact document text.
 */

import { describe, expect, it } from 'vitest';
import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

import {
  addTableColumn,
  addTableRow,
  deleteTableColumn,
  deleteTableRow,
  insertTable,
  inTableCell,
  tableCellTab,
} from '../src/table.js';

function makeView(doc: string, anchor: number): EditorView {
  const parent = document.createElement('div');
  document.body.append(parent);
  const view = new EditorView({ parent, doc });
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

  it('addTableColumn appends an aligned column at the end', () => {
    const view = makeView(TABLE, 3);
    expect(addTableColumn(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(
      ['| Name | Value |     |', '| ---- | ----- | --- |', '| a    | 1     |     |', '| b    | 22    |     |'].join('\n'),
    );
  });

  it('deleteTableRow refuses the header and separator, and removes a body row', () => {
    const header = makeView(TABLE, 3);
    expect(deleteTableRow(header)).toBe(false);
    expect(header.state.doc.toString()).toBe(TABLE);
    const separator = makeView(TABLE, 20);
    expect(deleteTableRow(separator)).toBe(false);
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

  it('inTableCell is true on table lines and false outside', () => {
    expect(inTableCell(makeView(TABLE, 3).state)).toBe(true);
    expect(inTableCell(makeView(TABLE, 20).state)).toBe(true);
    expect(inTableCell(makeView('text', 1).state)).toBe(false);
  });

  it('tableCellTab walks cell to cell and leaves the table after the last cell', () => {
    const view = makeView(TABLE, 3); // header cell 1
    expect(tableCellTab(view)).toBe(true);
    // Header cell 2 spans positions 8..14 of line 1.
    expect(view.state.selection.main.from).toBeGreaterThanOrEqual(8);
    expect(view.state.selection.main.from).toBeLessThanOrEqual(14);
    // Two columns × four rows (separator excluded) = 8 cells; 7 tabs reach the last.
    for (let i = 0; i < 6; i++) tableCellTab(view);
    const lastLine = view.state.doc.line(4);
    expect(view.state.selection.main.from).toBe(lastLine.to - 2); // before ' |'
    // One more Tab falls through to other bindings.
    expect(tableCellTab(view)).toBe(false);
    expect(view.state.selection.main.from).toBe(lastLine.to - 2);
  });

  it('tableCellTab from the separator jumps to the first body cell', () => {
    const view = makeView(TABLE, 20); // the --- separator line
    expect(tableCellTab(view)).toBe(true);
    const line3 = view.state.doc.line(3); // '| a    | 1     |'
    expect(view.state.selection.main.from).toBeGreaterThanOrEqual(line3.from);
    expect(view.state.selection.main.from).toBeLessThanOrEqual(line3.to - 2);
  });
});
