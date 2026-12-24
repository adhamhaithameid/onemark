/**
 * GFM tables in the editor: add, delete and align rows and columns, and go
 * from cell to cell. Each change writes the whole table again with even
 * columns, so nobody has to count spaces. Alignment (`:-:`) and escaped signs
 * (`\|`) stay as they are.
 */
import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import { EditorView, type Command } from '@codemirror/view';

export type Align = 'none' | 'left' | 'center' | 'right';

interface Cell {
  text: string;
  /** The end of the text, from the start of the line. */
  end: number;
}

interface Table {
  /** Number of the first line. */
  first: number;
  /** Number of the last line. */
  last: number;
  /** Spaces before the table. */
  indent: string;
  /** The header, then the body. The line with the dashes is `aligns`. */
  rows: string[][];
  aligns: Align[];
}

/** Which cell the cursor is in. On the dashes, it is in the header. */
interface Place {
  row: number;
  column: number;
}

/** The cells of one line. `\|` is text. */
export function cellsOf(line: string): Cell[] {
  const cells: Cell[] = [];
  const add = (from: number, to: number): void => {
    const raw = line.slice(from, to);
    const text = raw.trim();
    // An empty cell: the place after its first space.
    const end = text === '' ? Math.min(to, from + 1) : from + raw.trimEnd().length;
    cells.push({ text, end });
  };
  let start = /^\s*\|/.exec(line)?.[0].length ?? 0;
  for (let i = start; i < line.length; i++) {
    if (line[i] === '\\') i++;
    else if (line[i] === '|') {
      add(start, i);
      start = i + 1;
    }
  }
  if (line.slice(start).trim() !== '') add(start, line.length);
  return cells;
}

const DASHES = /^:?-+:?$/;
const alignOf = (dashes: string): Align => {
  const [left, right] = [dashes.startsWith(':'), dashes.endsWith(':')];
  return left && right ? 'center' : right ? 'right' : left ? 'left' : 'none';
};

/** The first and the last line of the table at a position. */
function tableLines(state: EditorState, position: number): { first: number; last: number } | undefined {
  for (const side of [1, -1] as const) {
    for (let node = syntaxTree(state).resolveInner(position, side); node.parent; node = node.parent) {
      if (node.name === 'Table') return { first: state.doc.lineAt(node.from).number, last: state.doc.lineAt(node.to).number };
    }
  }
  // The parser is behind, or there is none.
  const isRow = (number: number): boolean =>
    number >= 1 && number <= state.doc.lines && /^\s*\|.*\|/.test(state.doc.line(number).text);
  let first = state.doc.lineAt(position).number;
  if (!isRow(first)) return undefined;
  let last = first;
  while (isRow(first - 1)) first--;
  while (isRow(last + 1)) last++;
  return { first, last };
}

function findTable(state: EditorState, position = state.selection.main.head): (Table & Place) | undefined {
  const lines = tableLines(state, position);
  if (!lines || lines.last === lines.first) return undefined;
  const text = (number: number): string => state.doc.line(number).text;
  // In a quote or a list, the start of a line belongs to that.
  const indent = /^\s*/.exec(text(lines.first))![0];
  if (/^(?:>|[-*+]\s|\d+[.)]\s)/.test(text(lines.first).slice(indent.length))) return undefined;
  const dashes = cellsOf(text(lines.first + 1)).map((cell) => cell.text);
  if (dashes.length === 0 || !dashes.every((cell) => DASHES.test(cell))) return undefined;

  const numbers = Array.from({ length: lines.last - lines.first + 1 }, (_, i) => lines.first + i);
  const rows = numbers.filter((number) => number !== lines.first + 1).map((number) => cellsOf(text(number)).map((cell) => cell.text));
  const width = Math.max(dashes.length, ...rows.map((row) => row.length));
  const line = state.doc.lineAt(position);
  const passed = cellsOf(line.text.slice(0, position - line.from)).length;
  // After a sign the cursor is in the next cell, also when that is empty.
  const isAfterSign = /(?:^|[^\\])\|\s*$/.test(line.text.slice(0, position - line.from));
  const column = Math.min(width - 1, Math.max(0, isAfterSign ? passed : passed - 1));
  return {
    ...lines,
    indent,
    rows: rows.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? '')),
    aligns: Array.from({ length: width }, (_, i) => alignOf(dashes[i] ?? '-')),
    row: Math.max(0, line.number - lines.first - 1),
    column,
  };
}

/** The table as text, with even columns. */
function writeRows({ rows, aligns, indent }: Pick<Table, 'rows' | 'aligns' | 'indent'>): string[] {
  const length = (text: string): number => [...text].length;
  const widths = aligns.map((_, column) => Math.max(3, ...rows.map((row) => length(row[column] ?? ''))));
  const line = (cells: string[]): string => `${indent}| ${cells.join(' | ')} |`;
  const pad = (text: string, column: number): string => {
    const space = widths[column]! - length(text);
    const before = aligns[column] === 'right' ? space : aligns[column] === 'center' ? Math.floor(space / 2) : 0;
    return ' '.repeat(before) + text + ' '.repeat(space - before);
  };
  const dashes = aligns.map((align, column) => {
    const [left, right] = [align === 'left' || align === 'center', align === 'right' || align === 'center'];
    return `${left ? ':' : ''}${'-'.repeat(widths[column]! - Number(left) - Number(right))}${right ? ':' : ''}`;
  });
  const [header = [], ...body] = rows.map((row) => row.map(pad));
  return [line(header), line(dashes), ...body.map(line)];
}

/** Writes the changed table and puts the cursor at the end of a cell. */
function replaceTable(view: EditorView, table: Table, place: Place): void {
  const from = view.state.doc.line(table.first).from;
  const lines = writeRows(table);
  const index = place.row === 0 ? 0 : place.row + 1;
  const before = lines.slice(0, index).reduce((sum, line) => sum + line.length + 1, 0);
  const cell = cellsOf(lines[index] ?? '')[place.column];
  view.dispatch({
    changes: { from, to: view.state.doc.line(table.last).to, insert: lines.join('\n') },
    selection: { anchor: from + before + (cell?.end ?? 0) },
    scrollIntoView: true,
    userEvent: 'input',
  });
}

/** A command that does nothing outside a table, so its key keeps its meaning. */
const inTable =
  (run: (view: EditorView, table: Table & Place) => boolean): Command =>
  (view) => {
    const table = view.state.readOnly ? undefined : findTable(view.state);
    return table ? run(view, table) : false;
  };

const without = <T>(items: readonly T[], index: number): T[] => items.filter((_, i) => i !== index);
const withNew = <T>(items: readonly T[], index: number, item: T): T[] => [...items.slice(0, index), item, ...items.slice(index)];

/** Puts a table with this many rows and columns at the cursor. */
export function insertTable(view: EditorView, rows: number, columns: number): boolean {
  const name = (column: number): string => String.fromCharCode(65 + (column % 26));
  const cells = Array.from({ length: rows }, (_, row) =>
    Array.from({ length: columns }, (__, column) => (row === 0 ? name(column) : '')),
  );
  const lines = writeRows({ rows: cells, aligns: cells[0]!.map(() => 'none'), indent: '' });
  const { head } = view.state.selection.main;
  const line = view.state.doc.lineAt(head);
  // A table needs an empty line before it, or it is part of the paragraph.
  const isInText = line.text.slice(0, head - line.from).trim() !== '';
  const isAfterText = line.number > 1 && view.state.doc.line(line.number - 1).text.trim() !== '';
  const before = isInText ? '\n\n' : isAfterText ? '\n' : '';
  const start = head + before.length;
  view.dispatch({
    changes: { from: head, insert: before + lines.join('\n') },
    // The first cell of the body.
    selection: { anchor: start + lines[0]!.length + lines[1]!.length + 2 + (cellsOf(lines[2] ?? '')[0]?.end ?? 0) },
    userEvent: 'input',
  });
  return true;
}

export const addTableRow = inTable((view, table) => {
  const row = table.row + 1;
  replaceTable(view, { ...table, rows: withNew(table.rows, row, table.aligns.map(() => '')) }, { row, column: 0 });
  return true;
});

/** To the right of the cursor. */
export const addTableColumn = inTable((view, table) => {
  const column = table.column + 1;
  const rows = table.rows.map((row) => withNew(row, column, ''));
  replaceTable(view, { ...table, rows, aligns: withNew(table.aligns, column, 'none') }, { row: table.row, column });
  return true;
});

/** The header stays: without it there is no table. */
export const deleteTableRow = inTable((view, table) => {
  if (table.row === 0) return true;
  const rows = without(table.rows, table.row);
  replaceTable(view, { ...table, rows }, { row: Math.min(table.row, rows.length - 1), column: table.column });
  return true;
});

export const deleteTableColumn = inTable((view, table) => {
  if (table.aligns.length === 1) return true;
  const rows = table.rows.map((row) => without(row, table.column));
  const column = Math.min(table.column, table.aligns.length - 2);
  replaceTable(view, { ...table, rows, aligns: without(table.aligns, table.column) }, { row: table.row, column });
  return true;
});

/** Aligns the column of the cursor; the same alignment again removes it. */
export const alignTableColumn = (align: Align): Command =>
  inTable((view, table) => {
    const next = table.aligns[table.column] === align ? 'none' : align;
    replaceTable(view, { ...table, aligns: table.aligns.map((old, i) => (i === table.column ? next : old)) }, table);
    return true;
  });

/** Moves the cursor to the end of a cell, without a change of the text. */
function goTo(view: EditorView, table: Table, { row, column }: Place): boolean {
  const line = view.state.doc.line(table.first + (row === 0 ? 0 : row + 1));
  const cell = cellsOf(line.text)[column];
  // A short row has no such cell yet.
  if (!cell) replaceTable(view, table, { row, column });
  else view.dispatch({ selection: { anchor: line.from + cell.end }, scrollIntoView: true, userEvent: 'select' });
  return true;
}

/** Tab. After the last cell it adds a row. */
export const nextTableCell = inTable((view, table) => {
  const { row, column } = table;
  if (column < table.aligns.length - 1) return goTo(view, table, { row, column: column + 1 });
  if (row < table.rows.length - 1) return goTo(view, table, { row: row + 1, column: 0 });
  return addTableRow(view);
});

/** Shift-Tab. Before the first cell the key keeps its meaning. */
export const previousTableCell = inTable((view, table) => {
  const { row, column } = table;
  if (column > 0) return goTo(view, table, { row, column: column - 1 });
  return row > 0 && goTo(view, table, { row: row - 1, column: table.aligns.length - 1 });
});

/** Enter goes one row down. In an empty last row it ends the table, as in a list. */
export const tableRowBelow = inTable((view, table) => {
  const { row, column, rows } = table;
  if (row < rows.length - 1) return goTo(view, table, { row: row + 1, column });
  if (row > 0 && rows[row]!.every((cell) => cell === '')) {
    const line = view.state.doc.line(table.last);
    view.dispatch({ changes: { from: line.from, to: line.to }, selection: { anchor: line.from }, userEvent: 'input' });
    return true;
  }
  replaceTable(view, { ...table, rows: [...rows, table.aligns.map(() => '')] }, { row: row + 1, column });
  return true;
});

/** Where the table of the cursor starts, or undefined. */
export function tableStart(state: EditorState): number | undefined {
  const table = findTable(state);
  return table && state.doc.line(table.first).from;
}

/** The Markdown of the table of the cursor, without what is around it. */
export function tableAsMarkdown(state: EditorState): string | undefined {
  const table = findTable(state);
  return table && writeRows({ ...table, indent: '' }).join('\n');
}

/** The table of the cursor for a spreadsheet. */
export function tableAsCsv(state: EditorState): string | undefined {
  const quote = (cell: string): string => {
    const text = cell.replace(/\\\|/g, '|');
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return findTable(state)?.rows.map((row) => row.map(quote).join(',')).join('\n');
}
