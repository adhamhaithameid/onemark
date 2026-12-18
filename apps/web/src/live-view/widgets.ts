/**
 * Live view widgets (ADR-0032 / onemark-76u.13): the task checkbox is the
 * one interactive widget — the `TaskMarker` range (`[ ]`/`[x]`) is replaced
 * by a real checkbox (the widget class lives in extensions.ts), and clicking
 * it rewrites exactly the ` `/`x` character through `toggleTaskMarkerAt`
 * (a one-character transaction, undo-safe). Quote bars are plain line
 * decorations (liveView.ts); bullets and tables stay raw. The document text
 * stays byte-exact in every case.
 */

import type { Extension } from '@codemirror/state';
import { keymap } from '@codemirror/view';

/**
 * Rewrite the box character at a `TaskMarker` position: `[ ]` ↔ `[x]`.
 * `pos` is the offset of the `[`. Returns false when the text there is not
 * a task marker (the caller's decoration state and the document can drift
 * for one update — failing closed means no write, never a wrong write).
 */
export function toggleTaskMarkerAt(view: import('@codemirror/view').EditorView, pos: number): boolean {
  const box = view.state.sliceDoc(pos, pos + 3);
  if (box === '[ ]') {
    view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: 'x' } });
    return true;
  }
  if (box === '[x]' || box === '[X]') {
    view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: ' ' } });
    return true;
  }
  return false;
}

/**
 * Keymap: Mod-L toggles the task state of the line the cursor is on
 * (keyboard parity with the checkbox click). Falls through outside a task
 * marker line.
 */
export function taskWidgetKeymap(): Extension {
  return keymap.of([
    {
      key: 'Mod-l',
      run(view) {
        const head = view.state.selection.main.head;
        const line = view.state.doc.lineAt(head);
        const at = line.text.indexOf('[ ]');
        const atX = line.text.indexOf('[x]') >= 0 ? line.text.indexOf('[x]') : line.text.indexOf('[X]');
        const idx = at >= 0 ? at : atX;
        if (idx < 0) return false;
        return toggleTaskMarkerAt(view, line.from + idx);
      },
    },
  ]);
}
