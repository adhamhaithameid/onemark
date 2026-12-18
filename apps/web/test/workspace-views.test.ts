// @vitest-environment jsdom
/**
 * onemark-76u.2 — the four document views: Read / Source / Split / Live.
 *
 * Views are not modes (ADR-0025): one workspace, four renderings of one
 * document. The acceptance rule from the bead: switching keeps the cursor and
 * scroll position, and the choice is remembered per document.
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { EditorSelection } from '@codemirror/state';
import { loadNodeEngine } from '@onemark/engine/node';
import { type MarkdownEngine } from '@onemark/engine';
import { createSyntaxHighlighter, type SyntaxHighlighter } from '@onemark/renderer';
import { MemoryStorage, type DocumentRef } from '@onemark/storage';

import { createWorkspace, type DocumentView, type Workspace } from '../src/workspace.js';

let engine: MarkdownEngine;
let highlighter: SyntaxHighlighter;

beforeAll(async () => {
  engine = await loadNodeEngine();
  highlighter = await createSyntaxHighlighter();
});

function makeWorkspace(options?: { defaultView?: DocumentView; storage?: MemoryStorage }): Workspace {
  document.body.replaceChildren();
  const container = document.createElement('div');
  document.body.append(container);
  return createWorkspace({
    engine,
    container,
    highlighter,
    debounceMs: 0,
    ...(options?.defaultView ? { defaultView: options.defaultView } : {}),
    ...(options?.storage ? { storage: options.storage } : {}),
  });
}

function editorPane(): HTMLElement {
  return document.querySelector('.onemark-editor-pane') as HTMLElement;
}
function previewPane(): HTMLElement {
  return document.querySelector('.onemark-preview-pane') as HTMLElement;
}

describe('view switching (onemark-76u.2)', () => {
  it('defaults to Split with both panes', () => {
    const container = document.createElement('div');
    document.body.replaceChildren(container);
    const ws = createWorkspace({ engine, container, highlighter, debounceMs: 0 });
    expect(ws.view()).toBe('split');
    expect(container.dataset['view']).toBe('split');
    ws.destroy();
  });

  it('honours the configured default view', () => {
    const ws = makeWorkspace({ defaultView: 'read' });
    expect(ws.view()).toBe('read');
    ws.destroy();
  });

  it('each view shows exactly its panes', () => {
    const ws = makeWorkspace();
    for (const [view, editor, preview] of [
      ['read', false, true],
      ['source', true, false],
      ['split', true, true],
      ['live', true, false],
    ] as const) {
      ws.setView(view);
      expect(ws.view()).toBe(view);
      expect(editorPane().classList.contains('onemark-hidden')).toBe(!editor);
      expect(previewPane().classList.contains('onemark-hidden')).toBe(!preview);
    }
    ws.destroy();
  });

  it('keeps the cursor across view switches', () => {
    const ws = makeWorkspace();
    ws.setDocumentText('# T\n\nsome **bold** text\n');
    ws.setView('source');
    const editor = ws.editor();
    editor.dispatch({ selection: EditorSelection.cursor(10) });
    const before = editor.state.selection.main;
    ws.setView('read');
    ws.setView('split');
    ws.setView('live');
    ws.setView('source');
    const after = editor.state.selection.main;
    expect(after.from).toBe(before.from);
    expect(after.to).toBe(before.to);
    ws.destroy();
  });

  it('keeps the preview scroll position across view switches', () => {
    const ws = makeWorkspace();
    ws.setDocumentText('# Long\n\n' + 'paragraph\n\n'.repeat(40));
    previewPane().scrollTop = 333;
    ws.setView('source'); // preview leaves the layout
    ws.setView('read'); // preview returns
    expect(previewPane().scrollTop).toBe(333);
    ws.destroy();
  });

  it('rejects an unknown view name', () => {
    const ws = makeWorkspace();
    expect(() => ws.setView('grid' as DocumentView)).toThrow(/unknown view/i);
    ws.destroy();
  });
});

describe('per-document view memory (onemark-76u.2)', () => {
  it('restores the remembered view when a document reopens', async () => {
    const storage = new MemoryStorage();
    const a: DocumentRef = (await storage.put({ name: 'a.md', content: '# A\n' })).ref;
    const b: DocumentRef = (await storage.put({ name: 'b.md', content: '# B\n' })).ref;
    const ws = makeWorkspace({ defaultView: 'split', storage });
    await ws.openDocument(a);
    ws.setView('read');
    await ws.openDocument(b);
    expect(ws.view()).toBe('split'); // fresh document: the default
    await ws.openDocument(a);
    expect(ws.view()).toBe('read'); // a.md remembers
    ws.destroy();
  });
});
