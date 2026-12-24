/** Gives an editor a new text as one small change, which one Undo takes back. */
import { isolateHistory } from '@codemirror/commands';
import { EditorSelection } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

/** The part between what the start and the end of both texts share. */
export function changedPart(before: string, after: string): { from: number; to: number; insert: string } | undefined {
  if (before === after) return undefined;
  const shorter = Math.min(before.length, after.length);
  let from = 0;
  while (from < shorter && before[from] === after[from]) from++;
  let end = 0;
  while (end < shorter - from && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return { from, to: before.length - end, insert: after.slice(from, after.length - end) };
}

export function replaceText(view: EditorView, text: string, ranges: ReadonlyArray<readonly [number, number]>): void {
  // The editor knows one kind of line end, and it would count another as two.
  const clean = text.replace(/\r\n?/g, '\n');
  const inside = (at: number): number => Math.min(at, clean.length);
  const changes = changedPart(view.state.doc.toString(), clean);
  view.dispatch({
    ...(changes ? { changes } : {}),
    selection: EditorSelection.create(ranges.map(([anchor, head]) => EditorSelection.range(inside(anchor), inside(head)))),
    annotations: isolateHistory.of('full'),
    userEvent: 'input',
    scrollIntoView: true,
  });
}
