/**
 * Per-tab editing commands (onemark-4mr.6/8): cursor and scroll seams,
 * selection injection for tests, outline navigation, and the format commands. Each command targets one tab by id (the active tab for
 * insertGfm). Pure operations — the entry point only forwards them.
 */

import { EditorView, type Command } from '@codemirror/view';

import {
  toggleBold,
  toggleBulletList,
  toggleHeading,
  toggleInlineCode,
  toggleItalic,
  toggleQuote,
} from '../formatting.js';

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

const FORMAT_COMMANDS: Record<GfmKind, Command> = {
  bold: toggleBold,
  italic: toggleItalic,
  code: toggleInlineCode,
  heading: (view) => toggleHeading(view, 2),
  list: toggleBulletList,
  quote: toggleQuote,
};

/** Runs the same command as the toolbar button and the shortcut. */
export function insertGfm(tab: Tab | undefined, kind: GfmKind): void {
  if (tab) FORMAT_COMMANDS[kind](tab.view);
}
