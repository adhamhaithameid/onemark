/**
 * Formatting commands and toolbar (onemark-76u.4).
 *
 * Everything a writer reaches for — bold, italic, headings, links, code,
 * quotes, tasks, list continuation and smart indent — lives behind one
 * module. The commands are pure CodeMirror transactions (a selection plus
 * the document in, a documented change out), so the keymap, the toolbar
 * buttons and the tests drive the exact same code path. GFM syntax only
 * (PRD v2, Writing: "the toolbar and shortcuts insert GFM syntax only").
 *
 * Shortcuts (documented in docs/08-Writing-shortcuts.md):
 *   Mod-B bold · Mod-I italic · Mod-E inline code · Mod-K link
 *   Mod-Alt-1/2/3 heading level 1/2/3 · Mod-Shift-. quote · Mod-Shift-X task
 *   Enter continues a list/task/quote item; an empty item exits it
 *   Tab / Shift-Tab indents and outdents a list item (outside lists, Tab
 *   stays free for focus movement).
 */

import { EditorSelection, type Extension, type SelectionRange } from '@codemirror/state';
import { EditorView, keymap, type Command } from '@codemirror/view';

/** The list-marker grammar shared by continuation, task toggling and indent. */
const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(\[[xX ]\]\s+)?/;

/** Wrap or unwrap the selection with an inline marker pair (toggle). */
export function toggleInline(view: EditorView, marker: string): boolean {
  const { state } = view;
  const range = state.selection.main;
  const before = state.sliceDoc(Math.max(0, range.from - marker.length), range.from);
  const after = state.sliceDoc(range.to, range.to + marker.length);
  if (before === marker && after === marker) {
    // Unwrap: drop the pair around the selection, keep the text selected.
    view.dispatch(
      state.changeByRange((r) => ({
        changes: [
          { from: r.from - marker.length, to: r.from },
          { from: r.to, to: r.to + marker.length },
        ],
        range: EditorSelection.range(r.from - marker.length, r.to - marker.length),
      })),
    );
    return true;
  }
  view.dispatch(
    state.changeByRange((r) => ({
      changes: [
        { from: r.from, insert: marker },
        { from: r.to, insert: marker },
      ],
      // An empty selection parks between the pair; a real one stays on the text.
      range: EditorSelection.range(r.from + marker.length, r.to + marker.length),
    })),
  );
  return true;
}

export const toggleBold = (view: EditorView): boolean => toggleInline(view, '**');
export const toggleItalic = (view: EditorView): boolean => toggleInline(view, '*');
export const toggleInlineCode = (view: EditorView): boolean => toggleInline(view, '`');

/** Wrap the selection as `[text](url)` and select the url for typing over. */
export function insertLink(view: EditorView): boolean {
  const { state } = view;
  const range = state.selection.main;
  if (range.empty) {
    view.dispatch({
      changes: { from: range.from, insert: '[text](url)' },
      selection: EditorSelection.range(range.from + 1, range.from + 5),
    });
    return true;
  }
  const text = state.sliceDoc(range.from, range.to);
  const insert = `[${text}](url)`;
  const urlFrom = range.from + text.length + 3;
  view.dispatch({
    changes: { from: range.from, to: range.to, insert },
    selection: EditorSelection.range(urlFrom, urlFrom + 3),
  });
  return true;
}

/**
 * Replace or remove the `#` prefix of every line in the selection. An empty
 * line gains the prefix. Toggle semantics: the same level again removes it.
 */
export function toggleHeading(view: EditorView, level: 1 | 2 | 3 | 4 | 5 | 6): boolean {
  const { state } = view;
  const range = state.selection.main;
  const first = state.doc.lineAt(range.from).number;
  const last = state.doc.lineAt(range.to).number;
  const changes: { from: number; to?: number; insert?: string }[] = [];
  let delta = 0;
  const anchors: number[] = [];
  const heads: number[] = [];
  for (let n = first; n <= last; n++) {
    const line = state.doc.line(n);
    anchors.push(range.from + delta);
    heads.push(range.to + delta);
    const existing = /^(#{1,6})(\s|$)/.exec(line.text);
    if (existing && existing[1]!.length === level) {
      const to = line.from + existing[1]!.length + (existing[2] === ' ' ? 1 : 0);
      changes.push({ from: line.from, to });
      delta -= to - line.from;
    } else {
      const insert = `${'#'.repeat(level)} `;
      changes.push({ from: line.from, insert });
      delta += insert.length;
    }
  }
  view.dispatch({
    changes,
    selection: EditorSelection.range(anchors[0]!, heads.at(-1) ?? anchors[0]!),
  });
  return true;
}

/**
 * Per-line prefix toggling shared by quote and task. `detect` returns the
 * prefix length to remove, or null when the line lacks the prefix. `insert`
 * returns the insertion point (as an offset inside the line) and text for
 * lines that lack the prefix — the task box goes after the list marker, not
 * at the line start.
 */
function toggleLinePrefix(
  view: EditorView,
  detect: (text: string) => number | null,
  insert: (text: string) => { at: number; text: string },
): boolean {
  const { state } = view;
  const range = state.selection.main;
  const first = state.doc.lineAt(range.from).number;
  const last = state.doc.lineAt(range.to).number;
  const changes: { from: number; to?: number; insert?: string }[] = [];
  for (let n = first; n <= last; n++) {
    const line = state.doc.line(n);
    const removeLen = detect(line.text);
    if (removeLen !== null) changes.push({ from: line.from, to: line.from + removeLen });
    else {
      const spec = insert(line.text);
      changes.push({ from: line.from + spec.at, insert: spec.text });
    }
  }
  view.dispatch({ changes });
  return true;
}

/** Toggle a `> ` prefix on every selected line. */
export function toggleQuote(view: EditorView): boolean {
  return toggleLinePrefix(
    view,
    (t) => /^\s*>( |$)/.exec(t)?.[0].length ?? null,
    () => ({ at: 0, text: '> ' }),
  );
}

/**
 * Toggle a task item on every selected line: a plain line becomes
 * `- [ ] …`, a bare list item gains the box, a task item loses marker and
 * box (back to plain text).
 */
export function toggleTask(view: EditorView): boolean {
  return toggleLinePrefix(
    view,
    (t) => {
      const m = LIST_RE.exec(t);
      return m && m[3] ? m[0].length : null;
    },
    (t) => {
      const m = LIST_RE.exec(t);
      if (!m) return { at: 0, text: '- [ ] ' };
      // Bare list item → the box goes right after the marker.
      return { at: (m[1]?.length ?? 0) + m[2]!.length + 1, text: '[ ] ' };
    },
  );
}

/** A quote line: optional spaces, `>`, one optional space. */
const QUOTE_RE = /^(\s*>\s?)/;

/**
 * Continue a list, task or quote item on Enter; an item whose content is
 * empty exits instead of stacking markers.
 */
export const continueListItem: Command = (view) => {
  const { state } = view;
  let handled = false;
  const tr = state.changeByRange((r: SelectionRange) => {
    const line = state.doc.lineAt(r.from);
    const list = LIST_RE.exec(line.text);
    const quote = QUOTE_RE.exec(line.text);
    const marked = list ?? quote;
    if (!marked || r.from < line.from + marked[1]!.length) return { range: r }; // not a marked line: fall through
    handled = true;
    const rest = line.text.slice(marked[0].length);
    if (rest.length === 0) {
      // Only the marker: exit the list (clear the line).
      return {
        changes: { from: line.from, to: line.to, insert: '' },
        range: EditorSelection.cursor(line.from),
      };
    }
    let marker: string;
    if (list) {
      marker = list[2]!;
      const num = /^(\d+)([.)])$/.exec(marker);
      if (num) marker = `${Number(num[1]) + 1}${num[2]}`;
      if (list[3]) marker += ` ${list[3].replace(/\[[xX]\]/, '[ ]').trimEnd()}`;
    } else {
      marker = '>';
    }
    const insert = `\n${marked === list ? (list![1] ?? '') : quote![1]!.slice(0, quote![1]!.indexOf('>'))}${marker} `;
    return {
      changes: { from: r.to, insert },
      range: EditorSelection.cursor(r.to + insert.length),
    };
  });
  if (!handled) return false;
  view.dispatch(tr);
  return true;
};

/** Indent (dir 1) or outdent (dir -1) the list item at the selection. */
function indentListItem(view: EditorView, dir: 1 | -1): boolean {
  const { state } = view;
  const range = state.selection.main;
  const line = state.doc.lineAt(range.from);
  const m = LIST_RE.exec(line.text);
  if (!m) return false; // outside a list: Tab stays free for focus movement
  const indent = m[1] ?? '';
  if (dir === 1) {
    view.dispatch({ changes: { from: line.from, insert: '  ' } });
    return true;
  }
  if (indent.length === 0) return true; // already at the margin: nothing to do
  const drop = Math.min(2, indent.length);
  const onlySpaces = /^ *$/.test(indent.slice(indent.length - drop));
  if (!onlySpaces) return true;
  view.dispatch({ changes: { from: line.from, to: line.from + drop } });
  return true;
}

/** The keymap extension: shortcuts, Enter continuation and smart indent. */
export function formatting(): Extension {
  return keymap.of([
    { key: 'Mod-b', run: toggleBold },
    { key: 'Mod-i', run: toggleItalic },
    { key: 'Mod-e', run: toggleInlineCode },
    { key: 'Mod-k', run: insertLink },
    { key: 'Mod-Alt-1', run: (v) => toggleHeading(v, 1) },
    { key: 'Mod-Alt-2', run: (v) => toggleHeading(v, 2) },
    { key: 'Mod-Alt-3', run: (v) => toggleHeading(v, 3) },
    { key: 'Mod-Shift-.', run: toggleQuote },
    { key: 'Mod-Shift-x', run: toggleTask },
    { key: 'Enter', run: continueListItem },
    { key: 'Tab', run: (v) => indentListItem(v, 1) },
    { key: 'Shift-Tab', run: (v) => indentListItem(v, -1) },
  ]);
}

interface ToolbarButtonSpec {
  action: string;
  label: string;
  ariaLabel: string;
  run: Command;
}

const BUTTONS: ToolbarButtonSpec[] = [
  { action: 'bold', label: 'B', ariaLabel: 'Bold', run: toggleBold },
  { action: 'italic', label: 'I', ariaLabel: 'Italic', run: toggleItalic },
  { action: 'code', label: '</>', ariaLabel: 'Inline code', run: toggleInlineCode },
  { action: 'link', label: 'Link', ariaLabel: 'Insert link', run: insertLink },
  { action: 'h1', label: 'H1', ariaLabel: 'Heading 1', run: (v) => toggleHeading(v, 1) },
  { action: 'h2', label: 'H2', ariaLabel: 'Heading 2', run: (v) => toggleHeading(v, 2) },
  { action: 'h3', label: 'H3', ariaLabel: 'Heading 3', run: (v) => toggleHeading(v, 3) },
  { action: 'quote', label: '>', ariaLabel: 'Block quote', run: toggleQuote },
  { action: 'task', label: '[ ]', ariaLabel: 'Task list item', run: toggleTask },
];

/**
 * The formatting toolbar: real `<button>` elements (keyboard operable, touch
 * friendly), labelled for assistive tech, with the shortcut in the tooltip.
 * Commands run through the editor view, so a click never moves the writer's
 * selection — the button takes no focus at all (pointerdown is prevented).
 */
export function createFormattingToolbar(view: EditorView): HTMLElement {
  const bar = document.createElement('div');
  bar.className = 'onemark-formatting-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Formatting');
  for (const spec of BUTTONS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset['action'] = spec.action;
    b.setAttribute('aria-label', spec.ariaLabel);
    b.setAttribute('title', spec.ariaLabel);
    b.textContent = spec.label;
    // Keep the writer's selection: the button never receives focus.
    b.addEventListener('pointerdown', (e) => e.preventDefault());
    b.addEventListener('click', () => spec.run(view));
    bar.append(b);
  }
  return bar;
}
