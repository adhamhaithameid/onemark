// @vitest-environment jsdom
/**
 * Tree CRUD over a web provider (onemark-p8i, PRD v2 Library must #2): the
 * sidebar tree drives the real OpfsStorage through its menu and keys —
 * create, rename, move, duplicate, delete — and each mutation lands in the
 * provider with its content. OpfsStorage and FsaStorage share one handle
 * engine, so what holds here holds for a picked folder too.
 *
 * Browser handles cannot rename or move: the engine copies, then deletes.
 * These cases pin that the copy keeps the content. Web has no OS trash
 * (`canTrash` is false), so Delete asks with the permanent wording, and a
 * cancelled dialog leaves the tree as it was.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { OpfsStorage, type OpfsDirectoryHandle } from '@onemark/storage';

import { createTreeView, type TreeViewHandle } from '../../src/shell/tree-view.js';
import type { KV } from '../../src/shell/mode.js';
import { makeFakeOpfsRoot, readFakeFile } from './fake-opfs-root.js';

function memoryKV(): KV {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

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

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 30));

describe('tree CRUD over a web provider (onemark-p8i)', () => {
  let root: OpfsDirectoryHandle;
  let tree: OpfsStorage;
  let container: HTMLElement;
  let handle: TreeViewHandle;

  async function mount(): Promise<void> {
    document.body.replaceChildren();
    root = makeFakeOpfsRoot();
    tree = new OpfsStorage(root);
    container = document.createElement('div');
    document.body.append(container);
    handle = createTreeView({ tree, kv: memoryKV(), container, onOpen: () => {} });
    await handle.refresh();
  }

  function rowButton(path: string): HTMLButtonElement {
    return document.querySelector(`.om-tree-item[data-path="${path}"]`) as HTMLButtonElement;
  }

  function menuItem(label: string): HTMLButtonElement {
    const menu = document.querySelector('.om-tree-menu') as HTMLElement;
    return [...menu.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement;
  }

  function commitInlineInput(value: string): void {
    const input = document.querySelector('.om-tree-rename') as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  }

  afterEach(() => {
    handle?.destroy();
    vi.restoreAllMocks();
  });

  it('declares the web capabilities: write, no trash, no watch', async () => {
    await mount();
    expect(tree.capabilities).toEqual({ canOpenFolder: false, canWrite: true, canWatch: false, canTrash: false });
  });

  it('creates a folder through the menu, then a file inside it', async () => {
    await mount();
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true }));
    menuItem('New folder…').click();
    await settle();
    commitInlineInput('docs');
    await settle();
    await settle();

    rowButton('docs').dispatchEvent(contextmenuEvent());
    menuItem('New file…').click();
    await settle();
    commitInlineInput('note.md');
    await settle();
    await settle();

    const paths = (await tree.listTree()).map((entry) => entry.path);
    expect(paths).toEqual(['docs', 'docs/note.md']);
    expect(rowButton('docs/note.md')).toBeTruthy();
  });

  it('renames through F2 and keeps the content: a web rename copies, then deletes', async () => {
    await mount();
    await tree.createFile('old.md', 'keep me');
    await handle.refresh();

    rowButton('old.md').focus();
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
    await settle();
    commitInlineInput('new.md');
    await settle();
    await settle();

    const paths = (await tree.listTree()).map((entry) => entry.path);
    expect(paths).toEqual(['new.md']);
    expect(await readFakeFile(root, 'new.md')).toBe('keep me');
    await expect(root.getFileHandle('old.md')).rejects.toThrow();
  });

  it('moves by drag-and-drop onto a folder and keeps the content', async () => {
    await mount();
    await tree.createFolder('dst');
    await tree.createFile('wander.md', 'travel text');
    await handle.refresh();

    const data = fakeDataTransfer('wander.md');
    const start = new Event('dragstart', { bubbles: true });
    Object.defineProperty(start, 'dataTransfer', { value: data });
    rowButton('wander.md').dispatchEvent(start);
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: data });
    rowButton('dst').dispatchEvent(drop);
    await settle();
    await settle();

    const paths = (await tree.listTree()).map((entry) => entry.path);
    expect(paths).toEqual(['dst', 'dst/wander.md']);
    expect(await readFakeFile(root, 'dst/wander.md')).toBe('travel text');
  });

  it('duplicates through the menu with the first free (n) name, content included', async () => {
    await mount();
    await tree.createFile('note.md', 'twice');
    await handle.refresh();

    rowButton('note.md').dispatchEvent(contextmenuEvent());
    menuItem('Duplicate').click();
    await settle();
    await settle();

    const paths = (await tree.listTree()).map((entry) => entry.path);
    expect(paths).toEqual(['note (2).md', 'note.md']);
    expect(await readFakeFile(root, 'note (2).md')).toBe('twice');
    expect(await readFakeFile(root, 'note.md')).toBe('twice');
  });

  it('asks with the permanent wording; cancel keeps the entry, confirm removes the subtree', async () => {
    await mount();
    await tree.createFolder('pack');
    await tree.createFile('pack/inner.md', 'deep');
    await handle.refresh();

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    rowButton('pack').dispatchEvent(contextmenuEvent());
    menuItem('Delete').click();
    await settle();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0]![0]).toBe('Delete "pack" permanently?');
    expect((await tree.listTree()).map((entry) => entry.path)).toEqual(['pack', 'pack/inner.md']);
    expect(rowButton('pack')).toBeTruthy();

    confirm.mockReturnValue(true);
    rowButton('pack').dispatchEvent(contextmenuEvent());
    menuItem('Delete').click();
    await settle();
    await settle();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(await tree.listTree()).toEqual([]);
    await expect(root.getDirectoryHandle('pack')).rejects.toThrow();
  });
});

/** jsdom builds no contextmenu event with coordinates; this one has them. */
function contextmenuEvent(): MouseEvent {
  return new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 });
}
