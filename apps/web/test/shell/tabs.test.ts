// @vitest-environment jsdom
/**
 * Tabs (onemark-4mr.3): the workspace holds per-tab editor state — doc,
 * selection, scroll, undo history — instead of one document. Real engine,
 * real renderer, memory storage; debounce 0 (the workspace.test.ts idiom).
 */

import { beforeAll, describe, expect, it, vi } from 'vitest';
import { loadNodeEngine } from '@onemark/engine/node';
import { type MarkdownEngine } from '@onemark/engine';
import { createSyntaxHighlighter, type SyntaxHighlighter } from '@onemark/renderer';
import { MemoryStorage, type DocumentRef } from '@onemark/storage';

import { createWorkspace, type Workspace } from '../../src/workspace.js';

let engine: MarkdownEngine;
let highlighter: SyntaxHighlighter;

beforeAll(async () => {
  engine = await loadNodeEngine();
  highlighter = await createSyntaxHighlighter();
});

async function makeWorkspace(): Promise<{ ws: Workspace; storage: MemoryStorage }> {
  document.body.replaceChildren();
  const container = document.createElement('div');
  document.body.append(container);
  const storage = new MemoryStorage();
  const ws = createWorkspace({ engine, container, storage, highlighter, debounceMs: 0 });
  return { ws, storage };
}

async function seed(storage: MemoryStorage, name: string, content: string): Promise<DocumentRef> {
  const { ref } = await storage.put({ name, content });
  return ref;
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

describe('tab model (onemark-4mr.3)', () => {
  it('opens two documents into two tabs and activates the newest', async () => {
    const { ws, storage } = await makeWorkspace();
    const a = await seed(storage, 'a.md', '# A\n');
    const b = await seed(storage, 'b.md', '# B\n');
    const tabA = await ws.openInTab(a);
    const tabB = await ws.openInTab(b);
    expect(tabA.id).not.toBe(tabB.id);
    expect(ws.tabs().map((t) => t.title)).toEqual(['a.md', 'b.md']);
    expect(ws.tabs().map((t) => t.active)).toEqual([false, true]);
    expect(ws.currentRef()?.name).toBe('b.md');
    ws.destroy();
  });

  it('keeps per-tab text, selection and scroll across switches', async () => {
    const { ws, storage } = await makeWorkspace();
    const a = await seed(storage, 'a.md', 'alpha content\n'.repeat(40));
    const b = await seed(storage, 'b.md', 'beta content\n');
    const tabA = await ws.openInTab(a);
    await ws.openInTab(b);

    // Anchor the cursor and scroll inside tab A, then leave.
    ws.placeCursor(tabA.id, 6);
    ws.setTabScroll(tabA.id, 40);

    // Switch away and back; the state must survive.
    const tabs = ws.tabs();
    ws.activateTab(tabs[0]!.id);
    expect(ws.tabState(tabA.id)).toEqual({
      text: expect.stringContaining('alpha content'),
      selectionAnchor: 6,
      scrollTop: 40,
    });
    await settle();
    expect(ws.previewHtml()).toContain('alpha');
    ws.destroy();
  });

  it('marks the edited tab dirty and clears the marker on save', async () => {
    const { ws, storage } = await makeWorkspace();
    const a = await seed(storage, 'a.md', 'one');
    const tab = await ws.openInTab(a);
    expect(ws.tabs()[0]!.dirty).toBe(false);
    ws.setDocumentText('one two');
    expect(ws.tabs()[0]!.dirty).toBe(true);
    expect(ws.isDirty()).toBe(true);
    await ws.save();
    expect(ws.tabs()[0]!.dirty).toBe(false);
    expect(tab.id).toBe(ws.tabs()[0]!.id);
    ws.destroy();
  });

  it('shows a dirty marker in the rendered tab strip', async () => {
    const { ws, storage } = await makeWorkspace();
    const a = await seed(storage, 'a.md', 'one');
    await ws.openInTab(a);
    ws.setDocumentText('one two');
    await settle();
    expect(document.querySelector('.om-tab--active .om-tab-dirty')).toBeTruthy();
    ws.destroy();
  });

  it('prompts before closing a dirty tab and keeps it on refusal', async () => {
    const { ws, storage } = await makeWorkspace();
    const a = await seed(storage, 'a.md', 'one');
    const b = await seed(storage, 'b.md', 'two');
    await ws.openInTab(a);
    await ws.openInTab(b);
    ws.setDocumentText('one edited');

    const confirmDirty = vi.fn().mockResolvedValue(false);
    const closed = await ws.closeTab(ws.tabs()[1]!.id, { confirmDirty });
    expect(closed).toBe(false);
    expect(confirmDirty).toHaveBeenCalledTimes(1);
    expect(ws.tabs().length).toBe(2);

    confirmDirty.mockResolvedValue(true);
    expect(await ws.closeTab(ws.tabs()[1]!.id, { confirmDirty })).toBe(true);
    expect(ws.tabs().map((t) => t.title)).toEqual(['a.md']);
    ws.destroy();
  });

  it('closes a clean tab without prompting and activates a neighbour', async () => {
    const { ws, storage } = await makeWorkspace();
    const a = await seed(storage, 'a.md', 'one');
    const b = await seed(storage, 'b.md', 'two');
    await ws.openInTab(a);
    await ws.openInTab(b);
    const confirmDirty = vi.fn();
    const tabB = ws.tabs()[1]!.id;
    expect(await ws.closeTab(tabB, { confirmDirty })).toBe(true);
    expect(confirmDirty).not.toHaveBeenCalled();
    expect(ws.tabs()[0]!.active).toBe(true);
    expect(ws.tabs()[0]!.title).toBe('a.md');
    ws.destroy();
  });

  it('reorders tabs with moveTab and keeps the active document', async () => {
    const { ws, storage } = await makeWorkspace();
    const a = await seed(storage, 'a.md', 'one');
    const b = await seed(storage, 'b.md', 'two');
    await ws.openInTab(a);
    await ws.openInTab(b);
    ws.moveTab(1, 0);
    expect(ws.tabs().map((t) => t.title)).toEqual(['b.md', 'a.md']);
    expect(ws.currentRef()?.name).toBe('b.md');
    ws.destroy();
  });

  it('exports and restores a session by name and path', async () => {
    const { ws, storage } = await makeWorkspace();
    const a = await seed(storage, 'a.md', 'one');
    const b = await seed(storage, 'b.md', 'two');
    await ws.openInTab(a);
    await ws.openInTab(b);
    const session = ws.exportSession();
    expect(session).toEqual([
      { name: 'a.md', path: 'a.md' },
      { name: 'b.md', path: 'b.md' },
    ]);

    document.body.replaceChildren();
    const container = document.createElement('div');
    document.body.append(container);
    const reopened = createWorkspace({ engine, container, storage, highlighter, debounceMs: 0 });
    await reopened.restoreSession(session);
    expect(reopened.tabs().map((t) => t.title)).toEqual(['a.md', 'b.md']);
    expect(reopened.currentRef()?.name).toBe('b.md');
    reopened.destroy();
    ws.destroy();
  });

  it('reopens the most recently closed tab', async () => {
    const { ws, storage } = await makeWorkspace();
    const a = await seed(storage, 'a.md', 'one');
    const b = await seed(storage, 'b.md', 'two');
    await ws.openInTab(a);
    await ws.openInTab(b);
    await ws.closeTab(ws.tabs()[1]!.id);
    const reopenedTab = await ws.reopenClosedTab();
    expect(reopenedTab?.title).toBe('b.md');
    expect(ws.tabs().map((t) => t.title)).toEqual(['a.md', 'b.md']);
    ws.destroy();
  });

  it('reuses the single clean tab for openDocument (viewer semantics)', async () => {
    const { ws, storage } = await makeWorkspace();
    const a = await seed(storage, 'a.md', 'one');
    const b = await seed(storage, 'b.md', 'two');
    await ws.openInTab(a);
    await ws.openDocument(b);
    expect(ws.tabs().length).toBe(1);
    expect(ws.tabs()[0]!.title).toBe('b.md');
    ws.destroy();
  });

  it('notifies tab-strip listeners on structural changes', async () => {
    const { ws, storage } = await makeWorkspace();
    const a = await seed(storage, 'a.md', 'one');
    const listener = vi.fn();
    const unbind = ws.onTabsChanged(listener);
    await ws.openInTab(a);
    expect(listener).toHaveBeenCalled();
    listener.mockClear();
    unbind();
    ws.setDocumentText('edited');
    expect(listener).not.toHaveBeenCalled();
    ws.destroy();
  });

  it('destroys every tab view', async () => {
    const { ws, storage } = await makeWorkspace();
    const a = await seed(storage, 'a.md', 'one');
    const b = await seed(storage, 'b.md', 'two');
    await ws.openInTab(a);
    await ws.openInTab(b);
    ws.destroy();
    expect(document.querySelector('.cm-editor')).toBeNull();
  });
});

describe('spellcheck setting (onemark-4mr.7)', () => {
  it('applies the spellcheck attribute to every tab view, present and future', async () => {
    const { ws, storage } = await makeWorkspace();
    ws.setSpellcheck(true);
    for (const el of document.querySelectorAll('.cm-content')) {
      expect(el.getAttribute('spellcheck')).toBe('true');
    }
    const a = await storage.put({ name: 's.md', content: 'x' });
    await ws.openInTab(a.ref);
    expect(document.querySelectorAll('.cm-content[spellcheck="true"]').length).toBe(
      document.querySelectorAll('.cm-content').length,
    );
    ws.setSpellcheck(false);
    expect(document.querySelector('.cm-content')?.getAttribute('spellcheck')).toBe('false');
    ws.destroy();
  });
});

describe('GFM insert seam (onemark-4mr.8 formatting bar)', () => {
  it('wraps the selection with GFM markers', async () => {
    const { ws, storage } = await makeWorkspace();
    const a = await storage.put({ name: 'g.md', content: 'hello bold world\n' });
    await ws.openInTab(a.ref);
    const tab = ws.tabs()[0]!.id;
    ws.placeCursor(tab, 6); // after "hello "
    ws.dispatchSelectionRange(tab, 4); // selects "bold"
    ws.insertGfm('bold');
    const state = ws.tabState(tab)!;
    expect(state.text).toContain('hello **bold** world');
    ws.destroy();
  });

  it('prefixes the current line for block syntax', async () => {
    const { ws, storage } = await makeWorkspace();
    const a = await storage.put({ name: 'h.md', content: 'line one\n' });
    await ws.openInTab(a.ref);
    const tab = ws.tabs()[0]!.id;
    ws.placeCursor(tab, 3);
    ws.insertGfm('list');
    expect(ws.tabState(tab)!.text).toContain('- line one');
    ws.insertGfm('heading');
    expect(ws.tabState(tab)!.text).toContain('## - line one');
    ws.destroy();
  });
});
