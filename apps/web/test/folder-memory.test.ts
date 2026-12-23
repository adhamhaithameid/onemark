import { describe, expect, it, vi } from 'vitest';

import { createFolderMemory, type FolderHandle, type FolderStore } from '../src/folder-memory.js';

const folder = (name: string, state: 'granted' | 'denied' | 'prompt' = 'granted', id = name) => {
  const handle: FolderHandle & { id: string } = {
    id,
    name,
    isSameEntry: async (other) => (other as { id?: string }).id === id,
    queryPermission: async () => state,
    requestPermission: vi.fn(async () => (state === 'prompt' ? 'granted' : state)),
  };
  return handle;
};
type Folder = ReturnType<typeof folder>;

function parts(saved: Folder[] = []) {
  const values = new Map<string, string>();
  const store: FolderStore<Folder> = {
    load: async () => saved,
    save: vi.fn(async (folders: Folder[]) => void (saved = folders)),
  };
  return { store, kv: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) } };
}

describe('the folders of the browser', () => {
  it('come back after a restart, the last one first, each one once', async () => {
    const { store, kv } = parts();
    const memory = await createFolderMemory(store, kv);
    for (const name of ['a', 'b', 'a', 'c']) await memory.remember(folder(name));
    // Two folders can have one name.
    await memory.remember(folder('a', 'granted', 'other'));
    const again = await createFolderMemory(store, kv);
    expect(again.folders().map(({ id }) => id)).toEqual(['other', 'c', 'a', 'b']);
    expect((await again.reopen())?.id).toBe('other');
    for (const name of ['d', 'e', 'f']) await again.remember(folder(name));
    expect(again.folders()).toHaveLength(5);
  });

  it('open at the start only with the permission, and not after the user left', async () => {
    const { store, kv } = parts();
    const memory = await createFolderMemory(store, kv);
    expect(await memory.reopen()).toBeUndefined();
    await memory.remember(folder('p', 'prompt'));
    expect(await memory.reopen()).toBeUndefined(); // a question needs a click
    await memory.remember(folder('g'));
    expect((await memory.reopen())?.name).toBe('g');
    await memory.leave();
    expect(await memory.reopen()).toBeUndefined();
    expect(memory.folders()).toHaveLength(2);
  });

  it('ask before they open again', async () => {
    const memory = await createFolderMemory(parts().store, parts().kv);
    expect(await memory.allow(folder('p', 'prompt'))).toBe(true);
    expect(await memory.allow(folder('d', 'denied'))).toBe(false);
    const { requestPermission: _, ...old } = folder('old');
    expect(await memory.allow(old as Folder)).toBe(true); // a browser without the question
    const broken = { ...folder('x'), requestPermission: () => Promise.reject(new Error('no click')) };
    expect(await memory.allow(broken as unknown as Folder)).toBe(false);
  });

  it('are not read again after a crash of the browser, and work after that', async () => {
    const { store, kv } = parts([folder('a')]);
    const load = vi.spyOn(store, 'load').mockReturnValueOnce(new Promise(() => {})); // it never comes back
    void createFolderMemory(store, kv);
    const after = await createFolderMemory(store, kv);
    expect(after.folders()).toEqual([]);
    expect(load).toHaveBeenCalledTimes(1);
    await after.remember(folder('b'));
    expect((await createFolderMemory(store, kv)).folders().map(({ name }) => name)).toEqual(['b']);
  });

  it('cost only the memory when the store fails', async () => {
    const store: FolderStore<Folder> = { load: () => Promise.reject(new Error('private')), save: () => Promise.reject(new Error('full')) };
    const memory = await createFolderMemory(store, parts().kv);
    await memory.remember(folder('a'));
    expect(memory.folders()).toHaveLength(1);
  });
});
