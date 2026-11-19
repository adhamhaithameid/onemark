// @vitest-environment jsdom
/**
 * onemark-76u.6 — the slash / block menu. Real keystrokes through the
 * workspace seam (editing: true): "/" opens, letters filter, arrows move,
 * Enter accepts, Escape closes, and a "/" mid-line does nothing.
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { EditorSelection } from '@codemirror/state';
import { loadNodeEngine } from '@onemark/engine/node';
import { type MarkdownEngine } from '@onemark/engine';
import { createSyntaxHighlighter, type SyntaxHighlighter } from '@onemark/renderer';

import { createWorkspace, type Workspace } from '../src/workspace.js';

let engine: MarkdownEngine | undefined;
let highlighter: SyntaxHighlighter;

beforeAll(async () => {
  engine = await loadNodeEngine();
  highlighter = await createSyntaxHighlighter();
});

function makeWorkspace(): Workspace {
  if (!engine) throw new Error('engine not loaded');
  document.body.replaceChildren();
  const container = document.createElement('div');
  document.body.append(container);
  return createWorkspace({ engine, container, highlighter, debounceMs: 0, editing: true });
}

function type(ws: Workspace, text: string): void {
  const view = ws.editor();
  for (const ch of text) {
    const head = view.state.selection.main.head;
    view.dispatch({ changes: { from: head, insert: ch }, selection: EditorSelection.cursor(head + 1) });
    // Key events let the menu's keydown handlers see navigation keys.
    view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true, cancelable: true }));
  }
}

function press(ws: Workspace, key: string): boolean {
  const content = ws.editor().contentDOM;
  return !content.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

function menu(): HTMLElement | null {
  return document.querySelector('.onemark-slash-menu');
}

function selectedLabel(): string | null {
  return menu()?.querySelector('button[aria-selected="true"]')?.textContent ?? null;
}

describe('slash menu (onemark-76u.6)', () => {
  it('opens on "/" at the start of a line, filters, and accepts with Enter', async () => {
    const ws = makeWorkspace();
    ws.setDocumentText('');
    type(ws, '/');
    // The menu module loads lazily on the trigger.
    for (let i = 0; i < 20 && !menu(); i++) await new Promise((r) => setTimeout(r, 10));
    expect(menu()).toBeTruthy();

    type(ws, 'ta');
    const labels = [...menu()!.querySelectorAll('button')].map((b) => b.textContent);
    // Prefix filter: Table and Task both start with "ta"; Table is selected.
    expect(labels).toEqual(['Table', 'Task']);
    expect(selectedLabel()).toBe('Table');

    press(ws, 'Enter');
    expect(ws.editor().state.doc.toString()).toContain('| A   | B   | C   |');
    expect(ws.editor().state.doc.toString()).not.toContain('/ta');
    expect(menu()).toBeFalsy();
    ws.destroy();
  }, 20_000);

  it('Arrow keys move the selection and Escape closes without inserting', async () => {
    const ws = makeWorkspace();
    ws.setDocumentText('');
    type(ws, '/');
    for (let i = 0; i < 20 && !menu(); i++) await new Promise((r) => setTimeout(r, 10));
    expect(selectedLabel()).toBe('Heading 1');
    expect(press(ws, 'ArrowDown')).toBe(true);
    expect(selectedLabel()).toBe('Heading 2');
    expect(press(ws, 'Escape')).toBe(true);
    expect(menu()).toBeFalsy();
    expect(ws.editor().state.doc.toString()).toBe('/');
    ws.destroy();
  }, 20_000);

  it('a "/" mid-line does not open the menu', async () => {
    const ws = makeWorkspace();
    ws.setDocumentText('and/or paths');
    ws.editor().dispatch({ selection: EditorSelection.cursor(12) });
    type(ws, '/');
    await new Promise((r) => setTimeout(r, 60));
    expect(menu()).toBeFalsy();
    ws.destroy();
  }, 20_000);
});
