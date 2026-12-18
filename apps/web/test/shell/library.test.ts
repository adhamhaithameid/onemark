// @vitest-environment jsdom
/**
 * Library markers in the Notes shell (onemark-g61.10, ADR-0031): favourites,
 * pins, and recents are entries of the LibraryStore, keyed by (workspace id,
 * path), and the sidebar shows them. The tree reads its markers from the
 * store — the old KV favourites list is retired — and forwards every in-app
 * mutation through the store's surgery API, so markers follow renames and
 * moves. Real engine and renderer; memory providers; InMemoryLibraryStore
 * (the IndexedDB adapter is the same LibraryStoreBase, covered in storage).
 */

import { beforeAll, describe, expect, it, vi } from 'vitest';
import { loadNodeEngine } from '@onemark/engine/node';
import { type MarkdownEngine } from '@onemark/engine';
import { createSyntaxHighlighter, type SyntaxHighlighter } from '@onemark/renderer';
import { InMemoryLibraryStore, MemoryStorage, type LibraryStore } from '@onemark/storage';

import { createWorkspace, type Workspace } from '../../src/workspace.js';
import { mountNotesShell, type NotesShellHandle } from '../../src/shell/notes-shell.js';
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

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

interface Harness {
  ws: Workspace;
  storage: MemoryStorage;
  library: InMemoryLibraryStore;
  tree: MemoryTreeStorage;
  handle: NotesShellHandle;
  seedTree(name: string): Promise<void>;
}

async function makeShell(
  opts?: { recentLimit?: number },
  seed?: (tree: MemoryTreeStorage) => Promise<void>,
): Promise<Harness> {
  document.body.replaceChildren();
  const container = document.createElement('div');
  const root = document.createElement('div');
  document.body.append(root, container);
  const storage = new MemoryStorage();
  const library = new InMemoryLibraryStore(
    opts?.recentLimit === undefined ? {} : { recentLimit: opts.recentLimit },
  );
  const tree = new MemoryTreeStorage();
  if (seed) await seed(tree);
  const ws = createWorkspace({ engine, container, storage, highlighter, debounceMs: 0 });
  const handle = await mountNotesShell({
    workspace: ws,
    storage,
    root,
    kv: memoryKV(),
    engine,
    outlineDebounceMs: 0,
    library,
    tree,
    onSwitchMode: () => {},
  });
  await settle();
  return {
    ws,
    storage,
    library,
    tree,
    handle,
    seedTree: (name) => tree.createFile(name, `# ${name}\n`).then(() => undefined),
  };
}

/** The visible paths of one sidebar marker section, in display order. */
function sectionPaths(kind: 'fav' | 'recent'): string[] {
  return [...document.querySelectorAll<HTMLElement>(`.om-library-row[data-kind="${kind}"]`)].map(
    (el) => el.dataset['path'] ?? '',
  );
}

function treeFilePaths(): string[] {
  // File rows in the tree section (fav-section repeats carry --fav, folders
  // carry data-kind="folder").
  return [
    ...new Set(
      [...document.querySelectorAll<HTMLElement>('.om-tree-item:not(.om-tree-item--fav):not([data-kind="folder"])')].map(
        (el) => el.dataset['path'] ?? '',
      ),
    ),
  ];
}

function menuItem(label: string): HTMLButtonElement {
  const menu = document.querySelector('.om-tree-menu') as HTMLElement;
  return [...menu.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement;
}

function contextmenu(path: string): void {
  document
    .querySelector(`.om-tree-item[data-path="${path}"]`)!
    .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }));
}

describe('library sections in the sidebar (onemark-g61.10)', () => {
  it('shows favourites in favourited order, oldest first, and opens on click', async () => {
    const h = await makeShell(undefined, async (tree) => {
      await tree.createFile('a.md', '# a\n');
      await tree.createFile('b.md', '# b\n');
    });
    await h.library.addFavourite('root', 'b.md');
    // The store breaks equal timestamps by path; keep the times distinct.
    await new Promise((r) => setTimeout(r, 5));
    await h.library.addFavourite('root', 'a.md');
    await h.handle.refreshLibrary();
    expect(sectionPaths('fav')).toEqual(['b.md', 'a.md']);
    expect(sectionPaths('recent')).toEqual([]);

    (document.querySelector('.om-library-row[data-kind="fav"][data-path="a.md"]') as HTMLButtonElement).click();
    await settle();
    expect(h.ws.tabs().map((t) => t.title)).toContain('a.md');
    // Opening a favourite records a recent.
    expect(sectionPaths('recent')).toEqual(['a.md']);
    h.handle.destroy();
    h.ws.destroy();
  });

  it('records recents on every open, most-recently-opened first, under the cap', async () => {
    const h = await makeShell({ recentLimit: 2 });
    for (const name of ['one.md', 'two.md', 'three.md']) {
      await h.storage.put({ name, content: `# ${name}\n` });
    }
    await h.handle.refreshLibrary();
    for (const name of ['one.md', 'two.md', 'three.md']) {
      (document.querySelector(`.om-sidebar-item`) as HTMLButtonElement); // flat list exists
      const item = [...document.querySelectorAll<HTMLButtonElement>('.om-sidebar-item')].find(
        (b) => b.textContent === name,
      ) as HTMLButtonElement;
      item.click();
      await settle();
    }
    expect(sectionPaths('recent')).toEqual(['three.md', 'two.md']);
    h.handle.destroy();
    h.ws.destroy();
  });

  it('scopes markers to the workspace id', async () => {
    const h = await makeShell(undefined, async (tree) => {
      await tree.createFile('a.md', '# a\n');
    });
    await h.library.addFavourite('other-workspace', 'a.md');
    await h.handle.refreshLibrary();
    expect(sectionPaths('fav')).toEqual([]);
    h.handle.destroy();
    h.ws.destroy();
  });

  it('quick-open records a recent', async () => {
    const h = await makeShell();
    await h.storage.put({ name: 'found.md', content: '# found\n' });
    await h.handle.refreshLibrary();
    h.handle.openPalette();
    const input = document.querySelector('.om-palette-input') as HTMLInputElement;
    input.value = 'found';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    const row = [...document.querySelectorAll<HTMLButtonElement>('.om-palette-item')].find(
      (b) => b.textContent === 'found.md',
    ) as HTMLButtonElement;
    row.click();
    await settle();
    expect(sectionPaths('recent')).toEqual(['found.md']);
    h.handle.destroy();
    h.ws.destroy();
  });
});

describe('tree markers from the store (onemark-g61.10)', () => {
  it('pins a file to the top of its folder and unpins restores the order', async () => {
    const h = await makeShell(undefined, async (tree) => {
      await tree.createFile('aaa.md', 'x');
      await tree.createFile('zzz.md', 'x');
    });
    expect(treeFilePaths()).toEqual(['aaa.md', 'zzz.md']);

    contextmenu('zzz.md');
    menuItem('Pin').click();
    await settle();
    await settle();
    expect(treeFilePaths()).toEqual(['zzz.md', 'aaa.md']);

    contextmenu('zzz.md');
    menuItem('Unpin').click();
    await settle();
    await settle();
    expect(treeFilePaths()).toEqual(['aaa.md', 'zzz.md']);
    h.handle.destroy();
    h.ws.destroy();
  });

  it('rename keeps the favourite under the new path', async () => {
    const h = await makeShell(undefined, async (tree) => {
      await tree.createFile('old.md', 'x');
    });
    await h.library.addFavourite('root', 'old.md');
    await h.handle.refreshLibrary();
    expect(sectionPaths('fav')).toEqual(['old.md']);

    document.querySelector<HTMLElement>('.om-tree-item[data-path="old.md"]')!.focus();
    document
      .querySelector('.om-tree')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
    await settle();
    const input = document.querySelector('.om-tree-rename') as HTMLInputElement;
    input.value = 'new.md';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    await settle();
    expect(sectionPaths('fav')).toEqual(['new.md']);
    h.handle.destroy();
    h.ws.destroy();
  });

  it('delete drops the markers', async () => {
    const h = await makeShell(undefined, async (tree) => {
      await tree.createFile('gone.md', 'x');
    });
    await h.library.addFavourite('root', 'gone.md');
    await h.library.pin('root', 'gone.md');
    await h.handle.refreshLibrary();
    expect(sectionPaths('fav')).toEqual(['gone.md']);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);

    contextmenu('gone.md');
    menuItem('Delete').click();
    await settle();
    await settle();
    confirmSpy.mockRestore();
    expect(sectionPaths('fav')).toEqual([]);
    h.handle.destroy();
    h.ws.destroy();
  });

  it('ignores the retired KV favourites list', async () => {
    const h = await makeShell(undefined, async (tree) => {
      await tree.createFile('legacy.md', 'x');
    });
    localStorage.setItem('onemark.favourites', JSON.stringify(['legacy.md']));
    await h.handle.refreshLibrary();
    expect(sectionPaths('fav')).toEqual([]);
    expect(document.querySelectorAll('.om-tree-item--fav')).toHaveLength(0);
    localStorage.removeItem('onemark.favourites');
    h.handle.destroy();
    h.ws.destroy();
  });
});
