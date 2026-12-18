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
import { MemoryStorage, type StorageProvider } from '@onemark/storage';

import { createWorkspace, type Workspace } from '../../src/workspace.js';
import {
  mountNotesShell,
  NOTES_SESSION_KEY,
  type NotesShellHandle,
  type PaletteCommand,
} from '../../src/shell/notes-shell.js';
import type { KV } from '../../src/shell/mode.js';
import { MemoryTreeStorage } from '../../src/shell/tree-fake.js';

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

async function makeShell(
  storage: StorageProvider = new MemoryStorage(),
  kv = memoryKV(),
  opts?: {
    storageDegraded?: boolean;
    autosave?: { intervalMs: number };
    realTreeOpens?: boolean;
    onDocumentOpen?: (ref: { id: string; name: string; path: string }) => void;
    tree?: MemoryTreeStorage;
  },
) {
  document.body.replaceChildren();
  const container = document.createElement('div');
  const root = document.createElement('div');
  document.body.append(root, container);
  const ws = createWorkspace({
    engine,
    container,
    storage,
    highlighter,
    debounceMs: 0,
    ...(opts?.autosave ? { autosave: opts.autosave } : {}),
  });
  const onSwitchMode = vi.fn();
  const handle = await mountNotesShell({
    workspace: ws,
    storage,
    root,
    kv,
    onSwitchMode,
    engine,
    outlineDebounceMs: 0,
    ...(opts?.storageDegraded === undefined ? {} : { storageDegraded: opts.storageDegraded }),
    ...(opts?.realTreeOpens ? { realTreeOpens: opts.realTreeOpens } : {}),
    ...(opts?.onDocumentOpen ? { onDocumentOpen: opts.onDocumentOpen } : {}),
    ...(opts?.tree ? { tree: opts.tree } : {}),
  });
  return { ws, storage, kv, handle, onSwitchMode, root };
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

describe('notes shell (onemark-4mr.9/4mr.1)', () => {
  it('opens a tree file as a real document when the provider serves them', async () => {
    // The desktop flow (onemark-g61.11): a real open gives the tab its ref,
    // so save-back works and the entry can arm the external-change watch.
    const opened: Array<{ id: string; name: string; path: string }> = [];
    // The desktop shape: the tree provider IS the storage.
    const tree = new MemoryTreeStorage();
    await tree.createFile('real.md', '# real\n');
    const { ws, handle } = await makeShell(tree, memoryKV(), {
      realTreeOpens: true,
      tree,
      onDocumentOpen: (ref) => opened.push(ref),
    });
    await settle();
    (document.querySelector('.om-tree-item[data-path="real.md"]') as HTMLElement).click();
    await settle();
    await settle();
    const summary = ws.tabs().find((tab) => tab.title === 'real.md');
    expect(summary?.refId).toBe('real.md');
    expect(opened.map((ref) => [ref.id, ref.name, ref.path])).toEqual([['real.md', 'real.md', 'real.md']]);
    handle.destroy();
    ws.destroy();
  });

  it('opens a tree file as a display-only snapshot without the flag', async () => {
    const tree = new MemoryTreeStorage();
    await tree.createFile('view.md', '# view\n');
    const { ws, handle } = await makeShell(new MemoryStorage(), memoryKV(), { tree });
    await settle();
    (document.querySelector('.om-tree-item[data-path="view.md"]') as HTMLElement).click();
    await settle();
    await settle();
    const summary = ws.tabs().find((tab) => tab.title === 'view.md');
    expect(summary?.refId).toBeUndefined();
    handle.destroy();
    ws.destroy();
  });

  it('mounts a folder tree after the shell exists, and replaces it on a second mount', async () => {
    // The desktop flow (onemark-g61.9): the folder opens after the shell is
    // up (openFolder), so the handle must accept a tree provider later.
    const { ws, handle } = await makeShell();
    const first = new MemoryTreeStorage();
    await first.createFile('alpha.md', '# a\n');
    handle.mountTree(first);
    await settle();
    expect(document.querySelector('.om-tree-container')).toBeTruthy();
    expect((document.querySelector('.om-tree-item') as HTMLElement)?.textContent).toBe('alpha.md');

    const second = new MemoryTreeStorage();
    await second.createFile('beta.md', '# b\n');
    handle.mountTree(second);
    await settle();
    const paths = [...document.querySelectorAll<HTMLElement>('.om-tree-item')].map((el) => el.textContent);
    expect(paths).toEqual(['beta.md']);
    handle.destroy();
    ws.destroy();
  });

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

describe('storage fallback guard (onemark-4mr.11)', () => {  it('shows a visible notice when storage is degraded', async () => {
    const { handle, ws } = await makeShell(new MemoryStorage(), memoryKV(), {
      storageDegraded: true,
    });
    const notice = document.querySelector('.om-storage-notice') as HTMLElement;
    expect(notice).toBeTruthy();
    expect(notice.hidden).toBe(false);
    expect(notice.textContent).toContain('memory');
    handle.destroy();
    ws.destroy();
  });

  it('shows no notice when storage is healthy', async () => {
    const { handle, ws } = await makeShell();
    expect(document.querySelector('.om-storage-notice')).toBeNull();
    handle.destroy();
    ws.destroy();
  });

  it('refuses to overwrite the saved session while degraded', async () => {
    const kv = memoryKV();
    const saved = JSON.stringify([{ name: 'keep.md', path: 'keep.md' }]);
    kv.setItem(NOTES_SESSION_KEY, saved);
    const storage = new MemoryStorage();
    const seeded = await storage.put({ name: 'scratch.md', content: 'x' });
    const { ws, handle } = await makeShell(storage, kv, { storageDegraded: true });

    // Structural changes normally persist; degraded, they must not touch the
    // saved session (an empty fallback store would wipe it with []).
    await ws.openInTab(seeded.ref);
    await new Promise((r) => setTimeout(r, 20));
    expect(kv.getItem(NOTES_SESSION_KEY)).toBe(saved);
    handle.destroy();
    ws.destroy();
  });
});

describe('command palette (onemark-4mr.4)', () => {
  function commands(): PaletteCommand[] {
    const save = vi.fn();
    const theme = vi.fn();
    return [
      { id: 'save', label: 'Save document', run: save },
      { id: 'theme', label: 'Toggle theme', run: theme },
    ];
  }

  async function makeShellWithCommands() {
    const shell = await makeShell();
    const cmds = commands();
    // Remount with commands: cheap because mount is idempotent per root.
    shell.handle.destroy();
    const root = document.createElement('div');
    document.body.append(root);
    const handle = await mountNotesShell({
      workspace: shell.ws,
      storage: shell.storage,
      root,
      kv: shell.kv,
      onSwitchMode: shell.onSwitchMode,
      engine,
      outlineDebounceMs: 0,
      commands: cmds,
    });
    return { ...shell, handle, root, cmds };
  }

  it('opens a commands-only palette on Ctrl+Shift+P and runs a command', async () => {
    const { handle, ws, root, cmds } = await makeShellWithCommands();
    await handle.refreshLibrary();

    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, shiftKey: true, bubbles: true }),
    );
    const palette = document.querySelector('.om-palette') as HTMLElement;
    expect(palette.hidden).toBe(false);

    const labels = [...document.querySelectorAll('.om-palette-item')].map((el) => el.textContent);
    expect(labels).toContain('Save document');
    expect(labels).toContain('Toggle theme');
    // Commands mode does not list library files.
    expect(labels).not.toContain('idea.md');

    const saveRow = [...document.querySelectorAll('.om-palette-item')].find(
      (el) => el.textContent === 'Save document',
    ) as HTMLButtonElement;
    saveRow.click();
    expect(cmds[0]!.run).toHaveBeenCalledTimes(1);
    expect((document.querySelector('.om-palette') as HTMLElement).hidden).toBe(true);
    handle.destroy();
    ws.destroy();
    root.remove();
  });

  it('filters commands by label and switches modes while open', async () => {
    const { handle, ws, root } = await makeShellWithCommands();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, shiftKey: true, bubbles: true }),
    );
    const input = document.querySelector('.om-palette-input') as HTMLInputElement;
    input.value = 'theme';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const labels = [...document.querySelectorAll('.om-palette-item')].map((el) => el.textContent);
    expect(labels).toContain('Toggle theme');
    expect(labels).not.toContain('Save document');

    // Cmd+P while the commands palette is open switches to the files view
    // instead of closing it.
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'p', metaKey: true, bubbles: true }),
    );
    const after = [...document.querySelectorAll('.om-palette-item')].map((el) => el.textContent);
    expect(after.join('\n')).toContain('Switch to Viewer mode');
    expect((document.querySelector('.om-palette') as HTMLElement).hidden).toBe(false);
    handle.destroy();
    ws.destroy();
    root.remove();
  });

  it('keeps Cmd+P toggle-close behaviour when no palette is open', async () => {
    const { handle, ws, root } = await makeShellWithCommands();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'p', metaKey: true, bubbles: true }),
    );
    expect((document.querySelector('.om-palette') as HTMLElement).hidden).toBe(false);
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'p', metaKey: true, bubbles: true }),
    );
    expect((document.querySelector('.om-palette') as HTMLElement).hidden).toBe(true);
    handle.destroy();
    ws.destroy();
    root.remove();
  });});


describe('outline, word count, reading time (onemark-4mr.6)', () => {
  const DOC = ['# Alpha', '', 'intro para', '', '## Beta', '', 'more text here', ''].join('\n');

  async function makeShellWithDoc(text: string) {
    const storage = new MemoryStorage();
    const seeded = await storage.put({ name: 'doc.md', content: text });
    const shell = await makeShell(storage);
    await shell.ws.openInTab(seeded.ref);
    await settle();
    return shell;
  }

  it('lists AST headings with their level, text and line', async () => {
    const { handle, ws } = await makeShellWithDoc(DOC);
    const items = [...document.querySelectorAll('.om-outline-item')] as HTMLButtonElement[];
    expect(items.map((el) => el.textContent)).toEqual(['Alpha', 'Beta']);
    expect(items.map((el) => el.dataset['line'])).toEqual(['1', '5']);
    expect(items[0]!.classList.contains('om-outline-item--l1')).toBe(true);
    expect(items[1]!.classList.contains('om-outline-item--l2')).toBe(true);
    handle.destroy();
    ws.destroy();
  });

  it('moves the editor caret to the heading line when clicked', async () => {
    const { handle, ws } = await makeShellWithDoc(DOC);
    const items = [...document.querySelectorAll('.om-outline-item')] as HTMLButtonElement[];
    items[1]!.click();
    const active = ws.tabs().find((t) => t.active)!.id;
    expect(ws.tabState(active)!.selectionAnchor).toBe(DOC.indexOf('## Beta'));
    handle.destroy();
    ws.destroy();
  });

  it('scrolls the preview to the matching heading when clicked', async () => {
    const { handle, ws } = await makeShellWithDoc(DOC);
    const scrolled: HTMLElement[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement): void {
      scrolled.push(this);
    };
    try {
      const items = [...document.querySelectorAll('.om-outline-item')] as HTMLButtonElement[];
      items[1]!.click();
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
    const target = scrolled[0];
    expect(target?.tagName).toBe('H2');
    expect(target?.textContent).toBe('Beta');
    handle.destroy();
    ws.destroy();
  });

  it('shows word count, char count and reading time for the active tab', async () => {
    const { handle, ws } = await makeShellWithDoc('one two three\n');
    const bar = document.querySelector('.om-statusbar') as HTMLElement;
    expect(bar.textContent).toContain('3 words');
    expect(bar.textContent).toContain('14 chars');
    expect(bar.textContent).toContain('1 min read');
    handle.destroy();
    ws.destroy();
  });

  it('shows the save state of the active tab; only a failed save is spoken', async () => {
    const inner = new MemoryStorage();
    let failWrites = false;
    const storage: StorageProvider = {
      id: inner.id,
      capabilities: inner.capabilities,
      list: () => inner.list(),
      read: (ref) => inner.read(ref),
      put: (input) => (failWrites ? Promise.reject(new Error('disk full')) : inner.put(input)),
      remove: (ref) => inner.remove(ref),
    };
    const seeded = await inner.put({ name: 'doc.md', content: 'start' });
    const { handle, ws } = await makeShell(storage, memoryKV(), { autosave: { intervalMs: 30 } });
    await ws.openInTab(seeded.ref);
    const label = document.querySelector('.om-save-state') as HTMLElement;
    const announcement = document.querySelector('.om-visually-hidden[role="status"]') as HTMLElement;
    expect(label.dataset['state']).toBe('idle');

    ws.setDocumentText('first change');
    expect(label.dataset['state']).toBe('pending');
    expect(label.textContent).toBe('Unsaved changes');
    await vi.waitFor(() => expect(label.dataset['state']).toBe('saved'));
    expect(announcement.textContent).toBe('');

    failWrites = true;
    ws.setDocumentText('second change');
    await vi.waitFor(() => expect(label.dataset['state']).toBe('failed'));
    expect(label.textContent).toBe('Save failed');
    expect(announcement.textContent).toBe('Save failed. Your text is still in this tab.');

    failWrites = false;
    await ws.save();
    expect(label.dataset['state']).toBe('saved');
    expect(announcement.textContent).toBe('Saved.');
    handle.destroy();
    ws.destroy();
  });
});

describe('settings panel (onemark-4mr.7)', () => {
  async function makeShellWithSettings() {
    const shell = await makeShell();
    const onSettingsChange = vi.fn();
    shell.handle.destroy();
    const root = document.createElement('div');
    document.body.append(root);
    const handle = await mountNotesShell({
      workspace: shell.ws,
      storage: shell.storage,
      root,
      kv: shell.kv,
      onSwitchMode: shell.onSwitchMode,
      engine,
      outlineDebounceMs: 0,
      onSettingsChange,
    });
    return { ...shell, handle, root, onSettingsChange };
  }

  it('opens a panel showing the current settings', async () => {
    const { handle, ws, root } = await makeShellWithSettings();
    handle.openSettings();
    const panel = document.querySelector('.om-settings') as HTMLElement;
    expect(panel.hidden).toBe(false);
    const theme = document.querySelector('input[name="om-setting-theme"]:checked') as HTMLInputElement;
    expect(theme.value).toBe('system');
    const spell = document.querySelector('input[name="om-setting-spellcheck"]') as HTMLInputElement;
    expect(spell.checked).toBe(false);
    handle.destroy();
    ws.destroy();
    root.remove();
  });

  it('persists a change and reports it to the entry', async () => {
    const { handle, ws, root, kv, onSettingsChange } = await makeShellWithSettings();
    handle.openSettings();
    const spell = document.querySelector('input[name="om-setting-spellcheck"]') as HTMLInputElement;
    spell.checked = true;
    spell.dispatchEvent(new Event('change', { bubbles: true }));
    expect(JSON.parse(kv.getItem('onemark.settings') as string)).toMatchObject({
      spellcheck: true,
    });
    expect(onSettingsChange).toHaveBeenCalledWith({ spellcheck: true });

    const dark = document.querySelector(
      'input[name="om-setting-theme"][value="dark"]',
    ) as HTMLInputElement;
    dark.checked = true;
    dark.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onSettingsChange).toHaveBeenCalledWith({ theme: 'dark' });
    expect(JSON.parse(kv.getItem('onemark.settings') as string)).toMatchObject({
      spellcheck: true,
      theme: 'dark',
    });
    handle.destroy();
    ws.destroy();
    root.remove();
  });

  it('closes on Escape', async () => {
    const { handle, ws, root } = await makeShellWithSettings();
    handle.openSettings();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect((document.querySelector('.om-settings') as HTMLElement).hidden).toBe(true);
    handle.destroy();
    ws.destroy();
    root.remove();
  });});


describe('folder tree in the notes shell (onemark-4mr.2)', () => {
  async function makeShellWithTree() {
    const tree = new MemoryTreeStorage();
    await tree.createFolder('notes');
    await tree.createFile('notes/plan.md', '# Plan\n');
    const shell = await makeShell();
    shell.handle.destroy();
    const root = document.createElement('div');
    document.body.append(root);
    const handle = await mountNotesShell({
      workspace: shell.ws,
      storage: shell.storage,
      root,
      kv: shell.kv,
      onSwitchMode: shell.onSwitchMode,
      engine,
      outlineDebounceMs: 0,
      tree,
    });
    await new Promise((r) => setTimeout(r, 20));
    return { ...shell, handle, root, tree };
  }

  it('renders the tree instead of the flat list and opens files into tabs', async () => {
    const { handle, ws, root } = await makeShellWithTree();
    expect(document.querySelector('.om-tree')).toBeTruthy();
    expect(document.querySelector('.om-sidebar-list')?.getAttribute('hidden') !== null).toBe(true);
    // Top-level folders start collapsed: expand before opening the file.
    (document.querySelector('.om-tree-item[data-path="notes"]') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 10));
    const plan = document.querySelector('.om-tree-item[data-path="notes/plan.md"]') as HTMLButtonElement;
    expect(plan).toBeTruthy();
    plan.click();
    await new Promise((r) => setTimeout(r, 20));
    expect(ws.tabs().map((t) => t.title)).toContain('plan.md');
    handle.destroy();
    ws.destroy();
    root.remove();
  });
  it('renders a formatting bar whose buttons insert GFM syntax (onemark-4mr.8)', async () => {
    const { ws, handle, root } = await makeShellWithTree();
    const bar = document.querySelector('.om-formatbar') as HTMLElement;
    expect(bar).toBeTruthy();
    const bold = [...bar.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Bold') as HTMLButtonElement;
    expect(bold).toBeTruthy();
    const active = ws.tabs().find((t) => t.active)!.id;
    ws.setDocumentText('a word here\n');
    ws.placeCursor(active, 2);
    ws.dispatchSelectionRange(active, 4);
    bold.click();
    expect(ws.tabState(active)!.text).toContain('a **word** here');
    handle.destroy();
    ws.destroy();
    root.remove();
  });
});

