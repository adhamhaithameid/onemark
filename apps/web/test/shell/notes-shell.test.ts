// @vitest-environment jsdom
/**
 * Notes shell (onemark-4mr.9 + 4mr.1): sidebar library, quick-open palette
 * with the mode-switch command (4mr.10), and tab-session persistence through
 * an injected KV store (app metadata — Notes only, ADR-0025).
 */

import { beforeAll, describe, expect, it, vi } from 'vitest';
import { loadNodeEngine } from '@onemark/engine/node';
import { type MarkdownEngine } from '@onemark/engine';
import { createSyntaxHighlighter, type SyntaxHighlighter } from '@onemark/renderer';
import { MemoryStorage } from '@onemark/storage';

import { createWorkspace, type Workspace } from '../../src/workspace.js';
import { mountNotesShell, NOTES_SESSION_KEY, type NotesShellHandle } from '../../src/shell/notes-shell.js';
import type { KV } from '../../src/shell/mode.js';

let engine: MarkdownEngine;
let highlighter: SyntaxHighlighter;

beforeAll(async () => {
  engine = await loadNodeEngine();
  highlighter = await createSyntaxHighlighter();
});

function memoryKV(): KV {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

async function makeShell(storage = new MemoryStorage(), kv = memoryKV()) {
  document.body.replaceChildren();
  const container = document.createElement('div');
  const root = document.createElement('div');
  document.body.append(root, container);
  const ws = createWorkspace({ engine, container, storage, highlighter, debounceMs: 0 });
  const onSwitchMode = vi.fn();
  const handle = await mountNotesShell({ workspace: ws, storage, root, kv, onSwitchMode });
  return { ws, storage, kv, handle, onSwitchMode, root };
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

describe('notes shell (onemark-4mr.9/4mr.1)', () => {
  it('lists stored documents in the sidebar and opens one into a tab', async () => {
    const { ws, storage, handle } = await makeShell();
    await storage.put({ name: 'idea.md', content: '# Idea\n' });
    await handle.refreshLibrary();
    const item = document.querySelector('.om-sidebar-item') as HTMLButtonElement;
    expect(item?.textContent).toBe('idea.md');
    item.click();
    await settle();
    expect(ws.tabs().map((t) => t.title)).toEqual(['idea.md']);
    handle.destroy();
    ws.destroy();
  });

  it('shows an empty state when the store has no documents', async () => {
    const { handle, ws } = await makeShell();
    expect(document.querySelector('.om-sidebar-empty')).toBeTruthy();
    handle.destroy();
    ws.destroy();
  });

  it('activates the existing tab instead of duplicating an open document', async () => {
    const { ws, storage, handle } = await makeShell();
    await storage.put({ name: 'idea.md', content: '# Idea\n' });
    await handle.refreshLibrary();
    const item = document.querySelector('.om-sidebar-item') as HTMLButtonElement;
    item.click();
    await settle();
    item.click();
    await settle();
    expect(ws.tabs().length).toBe(1);
    handle.destroy();
    ws.destroy();
  });

  it('renders a new-tab button in the tab strip', async () => {
    const { ws, handle } = await makeShell();
    const plus = document.querySelector('.om-tab-new') as HTMLButtonElement;
    expect(plus).toBeTruthy();
    plus.click();
    expect(ws.tabs().length).toBe(2);
    handle.destroy();
    ws.destroy();
  });
});

describe('quick-open palette (onemark-4mr.10)', () => {
  it('opens on Cmd+P, lists files, filters by query, opens on click', async () => {
    const { ws, storage, handle } = await makeShell();
    await storage.put({ name: 'alpha.md', content: 'a' });
    await storage.put({ name: 'beta.md', content: 'b' });
    await handle.refreshLibrary();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', metaKey: true, bubbles: true }));
    const palette = document.querySelector('.om-palette') as HTMLElement;
    expect(palette.hidden).toBe(false);

    const rows = [...document.querySelectorAll('.om-palette-item')].map((el) => el.textContent);
    expect(rows).toContain('alpha.md');
    expect(rows).toContain('beta.md');

    const input = document.querySelector('.om-palette-input') as HTMLInputElement;
    input.value = 'alp';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const filtered = [...document.querySelectorAll('.om-palette-item')].map((el) => el.textContent);
    expect(filtered).toContain('alpha.md');
    expect(filtered).not.toContain('beta.md');

    const alphaRow = [...document.querySelectorAll('.om-palette-item')].find(
      (el) => el.textContent === 'alpha.md',
    ) as HTMLButtonElement;
    alphaRow.click();
    await settle();
    expect(ws.tabs().map((t) => t.title)).toContain('alpha.md');
    handle.destroy();
    ws.destroy();
  });

  it('carries the Switch to Viewer mode command', async () => {
    const { handle, onSwitchMode, ws } = await makeShell();
    handle.openPalette();
    const command = [...document.querySelectorAll('.om-palette-item')].find((el) =>
      el.textContent?.includes('Viewer'),
    ) as HTMLButtonElement;
    expect(command).toBeTruthy();
    command.click();
    expect(onSwitchMode).toHaveBeenCalledTimes(1);
    handle.destroy();
    ws.destroy();
  });

  it('closes on Escape', async () => {
    const { handle, ws } = await makeShell();
    handle.openPalette();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect((document.querySelector('.om-palette') as HTMLElement).hidden).toBe(true);
    handle.destroy();
    ws.destroy();
  });
});

describe('tab session persistence (onemark-4mr.3)', () => {
  it('restores tabs from the saved session at mount', async () => {
    const storage = new MemoryStorage();
    await storage.put({ name: 'keep.md', content: '# Keep\n' });
    const kv = memoryKV();
    kv.setItem(NOTES_SESSION_KEY, JSON.stringify([{ name: 'keep.md', path: 'keep.md' }]));

    const { ws, handle } = await makeShell(storage, kv);
    await settle();
    expect(ws.tabs().map((t) => t.title)).toContain('keep.md');
    handle.destroy();
    ws.destroy();
  });

  it('persists the open-tab session on every tabs change', async () => {
    const { ws, storage, kv, handle } = await makeShell();
    await storage.put({ name: 'tracked.md', content: 'x' });
    await handle.refreshLibrary();
    const ref = (await storage.list())[0]!;
    await ws.openInTab(ref);
    const raw = kv.getItem(NOTES_SESSION_KEY);
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw as string)).toEqual([{ name: 'tracked.md', path: 'tracked.md' }]);
    handle.destroy();
    ws.destroy();
  });

  it('survives a corrupt session blob', async () => {
    const kv = memoryKV();
    kv.setItem(NOTES_SESSION_KEY, '{not json');
    const { ws, handle } = await makeShell(new MemoryStorage(), kv);
    expect(ws.tabs().length).toBeGreaterThanOrEqual(1);
    handle.destroy();
    ws.destroy();
  });
});
