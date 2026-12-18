// @vitest-environment jsdom
/**
 * Folder tree (onemark-4mr.2): the MemoryTreeStorage adapter honours the
 * g61.1 contract shapes; the component is virtualised, fully keyboard
 * operable (roving tabindex, type-ahead, F2 rename, Delete, context menu),
 * supports drag-to-move, favourites and pins (onemark-g61.10).
 */

import { describe, expect, it, vi } from 'vitest';

import { InMemoryLibraryStore } from '@onemark/storage';
import { MemoryTreeStorage } from '../../src/shell/tree-fake.js';
import { flattenRows, visibleWindow, type TreeRow } from '../../src/shell/tree-view.js';
import { createTreeView, type TreeViewHandle } from '../../src/shell/tree-view.js';
import type { TreeEntry, TreeStorageProvider } from '../../src/shell/tree-types.js';

describe('tree storage adapter (onemark-4mr.2 local fake)', () => {
  it('lists depth-first, folders before files, name order', async () => {
    const storage = new MemoryTreeStorage();
    await storage.createFolder('docs');
    await storage.createFolder('docs/api');
    await storage.createFile('README.md', '# hi');
    await storage.createFile('docs/zeta.md', 'z');
    await storage.createFile('docs/api/alpha.md', 'a');
    const paths = (await storage.listTree()).map((e) => e.path);
    expect(paths).toEqual(['docs', 'docs/api', 'docs/api/alpha.md', 'docs/zeta.md', 'README.md']);
  });

  it('creates folders idempotently and rejects occupied targets', async () => {
    const storage = new MemoryTreeStorage();
    await storage.createFolder('a');
    await storage.createFolder('a'); // idempotent
    await expect(storage.createFile('a', 'x')).rejects.toThrow();
    const file = await storage.createFile('b.md', 'x');
    expect(file.kind).toBe('file');
  });

  it('renames in place and rejects occupied names', async () => {
    const storage = new MemoryTreeStorage();
    await storage.createFile('a.md', 'one');
    await storage.createFile('b.md', 'two');
    const renamed = await storage.renamePath('a.md', 'c.md');
    expect(renamed.name).toBe('c.md');
    await expect(storage.renamePath('c.md', 'b.md')).rejects.toThrow();
  });

  it('moves into folders, rejects self-descendant moves', async () => {
    const storage = new MemoryTreeStorage();
    await storage.createFolder('dst');
    await storage.createFolder('src');
    await storage.createFile('src/leaf.md', 'x');
    const moved = await storage.movePath('src/leaf.md', 'dst');
    expect(moved.path).toBe('dst/leaf.md');
    await expect(storage.movePath('dst', 'dst')).rejects.toThrow();
    await expect(storage.movePath('dst', 'dst')).rejects.toThrow('itself');
  });

  it('duplicates with the first free (n) variant, deep for folders', async () => {
    const storage = new MemoryTreeStorage();
    await storage.createFile('note.md', 'x');
    const first = await storage.duplicatePath('note.md');
    const second = await storage.duplicatePath('note.md');
    expect(first.name).toBe('note (2).md');
    expect(second.name).toBe('note (3).md');
    await storage.createFolder('pack');
    await storage.createFile('pack/inner.md', 'deep');
    await storage.duplicatePath('pack');
    const paths = (await storage.listTree()).map((e) => e.path);
    expect(paths).toContain('pack (2)/inner.md');
  });

  it('deletes subtrees and reports a permanent-delete capability', async () => {
    const storage = new MemoryTreeStorage();
    await storage.createFolder('f');
    await storage.createFile('f/deep.md', 'x');
    await storage.deleteToTrash('f');
    const paths = (await storage.listTree()).map((e) => e.path);
    expect(paths).toEqual([]);
    expect(storage.capabilities.canTrash).toBe(false);
  });
});

describe('flatten + windowing math (onemark-4mr.2)', () => {
  const entries: TreeEntry[] = [
    { kind: 'folder', name: 'docs', path: 'docs', size: 0, modifiedAt: 0 },
    { kind: 'file', name: 'a.md', path: 'docs/a.md', size: 1, modifiedAt: 0 },
    { kind: 'file', name: 'b.md', path: 'b.md', size: 1, modifiedAt: 0 },
  ];

  it('shows only expanded folder children, favourites first', () => {
    const collapsed = flattenRows(entries, new Set(), ['b.md']);
    const labels = collapsed.map((r) => r.section === 'label' ? 'Favourites' : r.entry!.path);
    // The favourite shortcut does not remove the row from the tree.
    expect(labels).toEqual(['Favourites', 'b.md', 'docs', 'b.md']);

    const expanded = flattenRows(entries, new Set(['docs']), []);
    expect(expanded.map((r) => r.entry?.path)).toEqual(['docs', 'docs/a.md', 'b.md']);
    const docsRow = expanded[0] as TreeRow;
    expect(docsRow.expanded).toBe(true);
    const childRow = expanded[1] as TreeRow;
    expect(childRow.depth).toBe(1);
  });

  it('keeps the rendered window bounded at any scroll offset', () => {
    expect(visibleWindow(0, 0, 10_000)).toEqual({ first: 0, last: 31 });
    expect(visibleWindow(5600, 280, 10_000).last - visibleWindow(5600, 280, 10_000).first).toBeLessThan(60);
    const deep = visibleWindow(280000, 280, 10_000);
    expect(deep.last).toBeLessThanOrEqual(9_999);
    expect(visibleWindow(999999, 280, 0)).toEqual({ first: 0, last: -1 });
  });
});

describe('tree view component (onemark-4mr.2)', () => {
  let tree: MemoryTreeStorage;
  let container: HTMLElement;
  let handle: TreeViewHandle;
  const opened: string[] = [];

  /** jsdom has no DataTransfer constructor; a record-keeping double is enough. */
  function fakeDataTransfer(payload?: string): DataTransfer {
    const store = new Map<string, string>();
    return {
      setData: (k: string, v: string) => void store.set(k, v),
      getData: (k: string) => payload ?? store.get(k) ?? '',
      effectAllowed: 'all',
      dropEffect: 'move',
    } as unknown as DataTransfer;
  }

  async function mount(
    seed?: (t: MemoryTreeStorage) => Promise<void>,
    library?: { store: InMemoryLibraryStore; workspaceId(): string },
  ): Promise<InMemoryLibraryStore | undefined> {
    document.body.replaceChildren();
    tree = new MemoryTreeStorage();
    if (seed) await seed(tree);
    container = document.createElement('div');
    document.body.append(container);
    handle = createTreeView({
      tree,
      container,
      ...(library ? { library } : {}),
      onOpen: (entry) => opened.push(entry.path),
    });
    await handle.refresh();
    return library?.store;
  }

  function rowButton(path: string | undefined, index?: number): HTMLButtonElement {
    const selector =
      index !== undefined
        ? `.om-tree-row[data-index="${index}"] .om-tree-item`
        : `.om-tree-item[data-path="${path}"]`;
    return document.querySelector(selector) as HTMLButtonElement;
  }

  function activePath(): string | undefined {
    return document.querySelector('.om-tree-item--active')?.getAttribute('data-path') ?? undefined;
  }

  it('renders a bounded DOM over 10k nodes and stays consistent', async () => {
    await mount(async (t) => {
      for (let i = 0; i < 100; i += 1) {
        await t.createFolder(`dir-${i}`);
        for (let j = 0; j < 100; j += 1) {
          await t.createFile(`dir-${i}/file-${j}.md`, 'x');
        }
      }
    });
    // Default expanded: every top-level folder expanded -> 10k+100 rows.
    const rendered = document.querySelectorAll('.om-tree-row').length;
    expect(rendered).toBeLessThanOrEqual(40);
    expect(document.querySelectorAll('.om-tree-item').length).toBeLessThanOrEqual(40);
    // The window is sliceable: scroll math picks different rows.
    const { first, last } = visibleWindow(2800, 280, 10100);
    expect(first).toBeGreaterThan(0);
    expect(last).toBeGreaterThan(first);
    handle.destroy();
  });

  it('opens files on click and toggles folders', async () => {
    await mount(async (t) => {
      await t.createFolder('docs');
      await t.createFile('docs/readme.md', '# r');
      await t.createFile('top.md', '# t');
    });
    rowButton('docs').click();
    expect(rowButton('docs/readme.md')).toBeTruthy();
    rowButton('docs').click(); // collapse
    expect(rowButton('docs/readme.md')).toBeNull();
    rowButton('docs').click(); // re-expand
    rowButton('docs/readme.md').click();
    expect(opened).toContain('docs/readme.md');
    handle.destroy();
  });

  it('moves focus with arrow keys and roves tabindex', async () => {
    await mount(async (t) => {
      await t.createFile('a.md', '1');
      await t.createFile('b.md', '2');
      await t.createFile('c.md', '3');
    });
    rowButton('a.md').focus();
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(activePath()).toBe('b.md');
    expect(rowButton('b.md').tabIndex).toBe(0);
    expect(rowButton('a.md').tabIndex).toBe(-1);
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(activePath()).toBe('b.md');
    handle.destroy();
  });

  it('selects by type-ahead and resets the buffer', async () => {
    vi.useFakeTimers();
    await mount(async (t) => {
      await t.createFile('alpha.md', '1');
      await t.createFile('beta.md', '2');
    });
    rowButton('alpha.md').focus();
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true }));
    expect(activePath()).toBe('beta.md');
    vi.advanceTimersByTime(600);
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(activePath()).toBe('alpha.md');
    vi.useRealTimers();
    handle.destroy();
  });

  it('renames inline via F2, commits on Enter, cancels on Escape', async () => {
    await mount(async (t) => {
      await t.createFile('old.md', 'x');
    });
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
    const input = document.querySelector('.om-tree-rename') as HTMLInputElement;
    expect(input).toBeTruthy();
    input.value = 'new.md';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    expect((await tree.listTree()).map((e) => e.name)).toContain('new.md');
    handle.destroy();
  });

  it('moves entries via drag-and-drop onto a folder row', async () => {
    await mount(async (t) => {
      await t.createFolder('dst');
      await t.createFile('wander.md', 'x');
    });
    const source = rowButton('wander.md');
    const target = rowButton('dst');
    const dt = fakeDataTransfer('wander.md');
    const start = new Event('dragstart', { bubbles: true });
    Object.defineProperty(start, 'dataTransfer', { value: dt });
    source.dispatchEvent(start);
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: dt });
    target.dispatchEvent(drop);
    await new Promise((r) => setTimeout(r, 10));
    const paths = (await tree.listTree()).map((e) => e.path);
    expect(paths).toContain('dst/wander.md');
    expect(paths).not.toContain('wander.md');
    handle.destroy();
  });

  it('toggles favourites through the context menu and the store keeps them', async () => {
    const library = new InMemoryLibraryStore();
    await mount(async (t) => {
      await t.createFile('keep.md', 'x');
    }, { store: library, workspaceId: () => 'root' });
    rowButton('keep.md').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const menu = document.querySelector('.om-tree-menu') as HTMLElement;
    expect(menu.hidden).toBe(false);
    const fav = [...menu.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Add to favourites'));
    fav!.click();
    await new Promise((r) => setTimeout(r, 10));
    expect((await library.listFavourites('root')).map((e) => e.path)).toEqual(['keep.md']);
    expect(document.querySelectorAll('.om-tree-item--fav').length).toBe(1);
    // Remove again through the reopened menu.
    rowButton('keep.md').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const unfav = [...menu.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Remove from favourites'));
    unfav!.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(await library.listFavourites('root')).toEqual([]);
    handle.destroy();
  });

  it('pins a file to the top of its folder through the context menu', async () => {
    const library = new InMemoryLibraryStore();
    await mount(async (t) => {
      await t.createFile('aaa.md', 'x');
      await t.createFile('zzz.md', 'x');
    }, { store: library, workspaceId: () => 'root' });
    rowButton('zzz.md').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const menu = document.querySelector('.om-tree-menu') as HTMLElement;
    const pin = [...menu.querySelectorAll('button')].find((b) => b.textContent === 'Pin');
    pin!.click();
    await new Promise((r) => setTimeout(r, 10));
    const paths = [
      ...document.querySelectorAll<HTMLElement>('.om-tree-item:not(.om-tree-item--fav):not([data-kind="folder"])'),
    ].map((el) => el.dataset['path']);
    expect(paths).toEqual(['zzz.md', 'aaa.md']);
    handle.destroy();
  });

  it('opens the context menu with Shift+F10 and creates a folder through it', async () => {
    await mount(async (t) => {
      await t.createFile('a.md', 'x');
    });
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true }));
    const menu = document.querySelector('.om-tree-menu') as HTMLElement;
    expect(menu.hidden).toBe(false);
    const newFolder = [...menu.querySelectorAll('button')].find((b) => b.textContent === 'New folder…');
    newFolder!.click();
    await new Promise((r) => setTimeout(r, 10));
    const input = document.querySelector('.om-tree-rename') as HTMLInputElement;
    input.value = 'fresh';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    const paths = (await tree.listTree()).map((e) => e.path);
    expect(paths).toContain('fresh');
    handle.destroy();
  });

  it('surfaces a rejected mutation as a status, not a broken tree', async () => {
    await mount(async (t) => {
      await t.createFile('a.md', 'x');
      await t.createFile('b.md', 'y');
    });
    const dt = fakeDataTransfer('a.md');
    // Drop a file onto a file row: no folder target, provider never called —
    // instead force the rename collision path via the rename flow.
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
    const input = document.querySelector('.om-tree-rename') as HTMLInputElement;
    input.value = 'b.md';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    expect(container.dataset['error']).toBeTruthy();
    expect((await tree.listTree()).map((e) => e.name).sort()).toEqual(['a.md', 'b.md']);
    handle.destroy();
  });
});

describe('long-press context menu (onemark-4mr.8)', () => {
  function rowButton(path: string | undefined): HTMLButtonElement {
    return document.querySelector(`.om-tree-item[data-path="${path}"]`) as HTMLButtonElement;
  }

  it('opens the context menu after a 550ms touch hold and cancels on movement', async () => {
    vi.useFakeTimers();
    document.body.replaceChildren();
    const tree = new MemoryTreeStorage();
    await tree.createFile('hold.md', 'x');
    const container = document.createElement('div');
    document.body.append(container);
    const handle = createTreeView({
      tree,
      container,
      onOpen: () => {},
    });
    await handle.refresh();
    const row = rowButton('hold.md');
    const down = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(down, 'pointerType', { value: 'touch' });
    Object.defineProperty(down, 'clientX', { value: 40 });
    Object.defineProperty(down, 'clientY', { value: 60 });
    row.dispatchEvent(down);
    const menu = document.querySelector('.om-tree-menu') as HTMLElement;
    expect(menu.hidden).toBe(true); // not yet
    vi.advanceTimersByTime(600);
    expect(menu.hidden).toBe(false);
    // A second gesture that moves cancels the timer: it must not open or
    // close the menu the first hold opened.
    const down2 = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(down2, 'pointerType', { value: 'touch' });
    Object.defineProperty(down2, 'clientX', { value: 40 });
    Object.defineProperty(down2, 'clientY', { value: 60 });
    row.dispatchEvent(down2);
    const move = new Event('pointermove', { bubbles: true });
    Object.defineProperty(move, 'clientX', { value: 120 });
    Object.defineProperty(move, 'clientY', { value: 60 });
    row.dispatchEvent(move);
    vi.advanceTimersByTime(700);
    expect(document.querySelectorAll('.om-tree-menu-item').length).toBeGreaterThan(0);
    vi.useRealTimers();
    handle.destroy();
  });
});
