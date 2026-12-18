/**
 * Per-tab editing commands (onemark-4mr.6/8): cursor and scroll seams,
 * selection injection for tests, outline navigation, and the touch bar's
 * GFM insertion. Each command targets one tab by id (the active tab for
 * insertGfm). Pure operations — the entry point only forwards them.
 */

import { EditorView } from '@codemirror/view';

import type { Tab, TabStateSnapshot } from './types.js';

export function tabState(tab: Tab | undefined): TabStateSnapshot | undefined {
  if (!tab) return undefined;
  return {
    text: tab.view.state.doc.toString(),
    selectionAnchor: tab.view.state.selection.main.anchor,
    scrollTop: tab.view.scrollDOM.scrollTop,
  };
}

export function placeCursor(tab: Tab | undefined, anchor: number): void {
  tab?.view.dispatch({ selection: { anchor } });
}

export function setTabScroll(tab: Tab | undefined, scrollTop: number): void {
  if (tab) tab.view.scrollDOM.scrollTop = scrollTop;
}

export function dispatchSelectionRange(tab: Tab | undefined, length: number): void {
  if (!tab) return;
  const anchor = tab.view.state.selection.main.anchor;
  tab.view.dispatch({ selection: { head: anchor + length, anchor } });
}

/** Puts the caret on `line` (1-based) and centres it in the editor. */
export function scrollToLine(tab: Tab | undefined, line: number): void {
  if (!tab) return;
  const doc = tab.view.state.doc;
  const target = doc.line(Math.max(1, Math.min(line, doc.lines)));
  tab.view.dispatch({
    selection: { anchor: target.from },
    effects: EditorView.scrollIntoView(target.from, { y: 'center' }),
  });
}

export type GfmKind = 'bold' | 'italic' | 'code' | 'heading' | 'list' | 'quote';

/**
 * Inserts GFM syntax around the active tab's selection — the seam the touch
 * formatting bar drives (onemark-4mr.8). Inline kinds wrap the selection;
 * block kinds prefix the current line (idempotent enough for v1: the bar is
 * a shortcut, not an editor command suite).
 */
export function insertGfm(tab: Tab | undefined, kind: GfmKind): void {
  if (!tab) return;
  const state = tab.view.state;
  const range = state.selection.main;
  const inline: Record<string, [string, string]> = {
    bold: ['**', '**'],
    italic: ['_', '_'],
    code: ['`', '`'],
  };
  if (kind in inline) {
    const [before, after] = inline[kind]!;
    const selected = state.sliceDoc(range.from, range.to);
    tab.view.dispatch({
      changes: { from: range.from, to: range.to, insert: `${before}${selected}${after}` },
      selection: { head: range.from + before.length + selected.length + after.length, anchor: range.from + before.length },
    });
    return;
  }
  const line = state.doc.lineAt(range.head);
  const prefix = kind === 'heading' ? '## ' : kind === 'list' ? '- ' : '> ';
  tab.view.dispatch({
    changes: { from: line.from, to: line.from, insert: prefix },
    selection: { anchor: range.head + prefix.length },
  });
}
