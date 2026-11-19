/**
 * GFM table editing (onemark-76u.6). Insert a table and edit its structure
 * — add or delete rows and columns, walk the cells with Tab — without hand-
 * aligning pipes: every command rewrites the whole table block, padding each
 * column to its widest cell (minimum three dashes in the separator).
 *
 * Scope notes: escaped pipes (`\|`) inside cells are not supported by the
 * parser (a known limit; the cell then splits at the pipe). The separator
 * row is structure, not content: deleting it is refused, and Tab skips it.
 */

import type { EditorState } from '@codemirror/state';
import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

interface TableBlock {
  /** First line of the table block. */
  fromLine: number;
  /** Last line of the table block (inclusive). */
  toLine: number;
  /** Cell contents per row, separator row included as dashes. */
  rows: string[][];
}

const isTableLine = (text: string): boolean => /^\s*\|/.test(text) && text.includes('|', text.indexOf('|') + 1);

function findTable(state: EditorState, pos: number): TableBlock | null {
  const first = state.doc.lineAt(pos);
  if (!isTableLine(first.text)) return null;
  let fromLine = first.number;
  let toLine = first.number;
  for (let n = first.number - 1; n >= 1 && isTableLine(state.doc.line(n).text); n--) fromLine = n;
  for (let n = first.number + 1; n <= state.doc.lines && isTableLine(state.doc.line(n).text); n++) toLine = n;
  const rows: string[][] = [];
  for (let n = fromLine; n <= toLine; n++) {
    const cells = state.doc.line(n).text.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    rows.push(cells);
  }
  return { fromLine, toLine, rows };
}

function renderTable(rows: string[][]): { text: string; lineCount: number } {
  const cols = Math.max(...rows.map((r) => r.length));
  const widths = Array.from({ length: cols }, (_, c) =>
    Math.max(3, ...rows.map((r) => (r[c] ?? '').length)),
  );
  const lines = rows.map((row, i) => {
    const cells = Array.from({ length: cols }, (_, c) => (row[c] ?? '').padEnd(widths[c]!));
    const text = `| ${cells.join(' | ')} |`;
    if (i === 1) {
      // The separator under the header.
      return `| ${widths.map((w) => '-'.repeat(w)).join(' | ')} |`;
    }
    return text;
  });
  return { text: lines.join('\n'), lineCount: lines.length };
}

/** Replace the table block with the rendered rows; keep the cursor row/cell. */
function writeTable(view: EditorView, table: TableBlock, rows: string[][], cursorLine: number, cursorCol: number): void {
  const { text, lineCount } = renderTable(rows);
  const from = view.state.doc.line(table.fromLine).from;
  const to = view.state.doc.line(table.toLine).to;
  view.dispatch({
    changes: { from, to, insert: text },
    // Park the cursor at the end of the same cell in the new text.
    selection: EditorSelection.cursor(
      from + text.split('\n').slice(0, cursorLine).reduce((n, l) => n + l.length + 1, 0) +
        (rows[cursorLine]?.slice(0, cursorCol + 1).reduce((n, c) => n + c.length + 3, 1) ?? 0),
    ),
  });
}

/** Column index of the cursor inside the table (by proximity on the line). */
function cursorColumn(state: EditorState, table: TableBlock, pos: number): number {
  const line = state.doc.lineAt(pos);
  const idx = line.number - table.fromLine;
  const row = table.rows[idx] ?? [];
  const offset = pos - line.from;
  let acc = 1; // after the leading '| '
  for (let c = 0; c < row.length; c++) {
    acc += (table.rows[idx]?.[c] ?? '').length + 3;
    if (offset <= acc) return c;
  }
  return Math.max(0, row.length - 1);
}

/** Insert a rows × cols table at the cursor with A/B/C… headers. */
export function insertTable(view: EditorView, rows: number, cols: number): boolean {
  const header = Array.from({ length: cols }, (_, c) => String.fromCharCode(65 + (c % 26)));
  const body = Array.from({ length: Math.max(1, rows - 1) }, () => Array.from({ length: cols }, () => ''));
  const { text } = renderTable([header, Array.from({ length: cols }, () => '---'), ...body]);
  const pos = view.state.selection.main.head;
  const atLineStart = pos === 0 || view.state.sliceDoc(pos - 1, pos) === '\n';
  view.dispatch({ changes: { from: pos, to: pos, insert: atLineStart ? text : `\n${text}` } });
  // Park the cursor in the first body cell (same convention as tableCellTab).
  const startLine = view.state.doc.sliceString(0, pos).split('\n').length;
  const bodyLine = view.state.doc.line(startLine + 2);
  view.dispatch({ selection: EditorSelection.cursor(bodyLine.to - 2) });
  return true;
}

/** Insert an empty row after the cursor row. */
export function addTableRow(view: EditorView): boolean {
  const table = findTable(view.state, view.state.selection.main.head);
  if (!table) return false;
  const line = view.state.doc.lineAt(view.state.selection.main.head).number - table.fromLine;
  const rows = table.rows.map((r) => [...r]);
  rows.splice(line + 1, 0, rows[line]!.map(() => ''));
  writeTable(view, table, rows, line + 1, 0);
  return true;
}

/** Append an empty column; the cursor moves to its header cell. */
export function addTableColumn(view: EditorView): boolean {
  const table = findTable(view.state, view.state.selection.main.head);
  if (!table) return false;
  const rows = table.rows.map((r) => [...r, '']);
  writeTable(view, table, rows, 0, rows[0]!.length - 1);
  return true;
}

/** Delete the cursor's row. The header and separator rows are protected. */
export function deleteTableRow(view: EditorView): boolean {
  const table = findTable(view.state, view.state.selection.main.head);
  if (!table) return false;
  const line = view.state.doc.lineAt(view.state.selection.main.head).number - table.fromLine;
  if (line <= 1) return false; // header (0) and separator (1) always survive
  const rows = table.rows.map((r) => [...r]);
  rows.splice(line, 1);
  writeTable(view, table, rows, Math.min(line, rows.length - 1), 0);
  return true;
}

/** Delete the cursor's column. A single-column table keeps that column. */
export function deleteTableColumn(view: EditorView): boolean {
  const table = findTable(view.state, view.state.selection.main.head);
  if (!table) return false;
  if (table.rows[0]!.length <= 1) return false;
  const col = cursorColumn(view.state, table, view.state.selection.main.head);
  const rows = table.rows.map((r) => r.filter((_, c) => c !== col));
  writeTable(view, table, rows, 0, Math.max(0, col - 1));
  return true;
}

/** True when the cursor sits on a line of a table block. */
export function inTableCell(state: EditorState): boolean {
  return findTable(state, state.selection.main.head) !== null;
}

/** Cell positions on a rendered table line, in document offsets. */
function cellRanges(state: EditorState, lineNumber: number): { from: number; to: number }[] {
  const line = state.doc.line(lineNumber);
  const text = line.text;
  const ranges: { from: number; to: number }[] = [];
  let start = text.indexOf('|') + 1;
  for (let i = start; i <= text.length; i++) {
    if (i === text.length || text[i] === '|') {
      if (i > start) ranges.push({ from: line.from + start, to: line.from + i });
      start = i + 1;
    }
  }
  return ranges;
}

/**
 * Move the cursor to the end of the next cell (Tab). The separator row is
 * skipped. Returns false when the cursor is already past the last cell, so
 * other Tab bindings (list indent) take over.
 */
export function tableCellTab(view: EditorView): boolean {
  const table = findTable(view.state, view.state.selection.main.head);
  if (!table) return false;
  const pos = view.state.selection.main.head;
  const stops: number[] = [];
  for (let n = table.fromLine; n <= table.toLine; n++) {
    if (n === table.fromLine + 1) continue; // separator is structure
    const line = view.state.doc.line(n);
    const cells = cellRanges(view.state, n);
    const last = cells.at(-1);
    stops.push(last ? Math.min(last.to, line.to - (line.text.endsWith(' |') ? 2 : 0)) : line.to);
  }
  const lastStop = stops.at(-1)!;
  if (pos >= lastStop) return false;
  const next = stops.find((s) => s > pos);
  if (next === undefined) return false;
  view.dispatch({ selection: EditorSelection.cursor(next) });
  return true;
}
