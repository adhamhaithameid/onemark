import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildFolderTreeAdapter,
  createAppDataJournal,
  type BridgeWatchEvent,
  type TauriBridge,
} from '../src/tauri-folder-tree-adapter.js';

/** The adapter against a recorded bridge: command names, arguments, watching. */
const ROOT = '/Users/me/notes';

function fakeBridge(answers: Record<string, unknown> = {}) {
  const calls: Array<[string, Record<string, unknown> | undefined]> = [];
  let emit: ((event: BridgeWatchEvent) => void) | undefined;
  let stopped = 0;
  const bridge: TauriBridge = {
    async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
      calls.push([command, args]);
      return answers[command] as T;
    },
    async watchImmediate(_path, callback) {
      emit = callback;
      return () => {
        stopped++;
      };
    },
  };
  return { bridge, calls, emit: (event: BridgeWatchEvent) => emit?.(event), stopped: () => stopped };
}

describe('buildFolderTreeAdapter', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('refuses every call before a folder is open', async () => {
    const { bridge, calls } = fakeBridge();
    const adapter = buildFolderTreeAdapter(bridge);
    expect(() => adapter.readTextFile(`${ROOT}/a.md`)).toThrow(/no folder open/);
    expect(calls).toEqual([]);
  });

  it('sends the root and a relative path with every file command', async () => {
    const { bridge, calls } = fakeBridge({ library_stat: [5, 1000] });
    const adapter = buildFolderTreeAdapter(bridge);
    adapter.useRoot(ROOT);
    await adapter.writeTextFile(`${ROOT}/docs/a.md`, 'text');
    expect(await adapter.stat(`${ROOT}/docs/a.md`)).toEqual({ size: 5, modifiedAt: 1000 });
    await adapter.renameReplace(`${ROOT}/a.tmp`, `${ROOT}/a.md`);
    expect(calls).toEqual([
      ['library_write', { root: ROOT, relPath: 'docs/a.md', contents: 'text' }],
      ['library_stat', { root: ROOT, relPath: 'docs/a.md' }],
      ['library_replace', { root: ROOT, from: 'a.tmp', to: 'a.md' }],
    ]);
  });

  it('refuses a path outside the root, also one with the same prefix', () => {
    const { bridge, calls } = fakeBridge();
    const adapter = buildFolderTreeAdapter(bridge);
    adapter.useRoot(ROOT);
    expect(() => adapter.readTextFile('/etc/passwd')).toThrow(/outside/);
    expect(() => adapter.readTextFile(`${ROOT}-private/a.md`)).toThrow(/outside/);
    expect(calls).toEqual([]);
  });

  it('uses the folder that the picker answers, and keeps the old one on cancel', async () => {
    const picked = buildFolderTreeAdapter(fakeBridge({ library_pick: ROOT }).bridge);
    expect(await picked.openFolder()).toBe(true);
    expect(picked.currentRoot()).toBe(ROOT);
    const cancelled = buildFolderTreeAdapter(fakeBridge({ library_pick: null }).bridge);
    cancelled.useRoot('/old');
    expect(await cancelled.openFolder()).toBe(false);
    expect(cancelled.currentRoot()).toBe('/old');
  });

  it('reports one change for a burst, and only for the watched note', async () => {
    const { bridge, emit } = fakeBridge();
    const adapter = buildFolderTreeAdapter(bridge);
    adapter.useRoot(ROOT);
    const note = vi.fn();
    const folder = vi.fn();
    await adapter.watchFile(`${ROOT}/docs/a.md`, note);
    await adapter.watchFolder(folder);
    for (let i = 0; i < 5; i++) emit({ type: { modify: { kind: 'data' } }, paths: [`${ROOT}/docs/a.md`] });
    await vi.advanceTimersByTimeAsync(2000);
    expect(note).toHaveBeenCalledTimes(1);
    expect(folder).toHaveBeenCalledTimes(1);
    emit({ type: { modify: { kind: 'data' } }, paths: [`${ROOT}/docs/b.md`] });
    await vi.advanceTimersByTimeAsync(2000);
    expect(note).toHaveBeenCalledTimes(1);
    expect(folder).toHaveBeenCalledTimes(2);
  });

  it('ignores reads, which the index causes itself', async () => {
    const { bridge, emit } = fakeBridge();
    const adapter = buildFolderTreeAdapter(bridge);
    adapter.useRoot(ROOT);
    const seen = vi.fn();
    await adapter.watchFolder(seen);
    emit({ type: { access: { kind: 'open' } }, paths: [`${ROOT}/a.md`] });
    await vi.advanceTimersByTimeAsync(2000);
    expect(seen).not.toHaveBeenCalled();
  });

  it('does not wake up for files that are no part of the library', async () => {
    const { bridge, emit } = fakeBridge();
    const adapter = buildFolderTreeAdapter(bridge);
    adapter.useRoot(ROOT);
    const seen = vi.fn();
    await adapter.watchFolder(seen);
    emit({ type: { create: { kind: 'file' } }, paths: [`${ROOT}/code/main.o`, `${ROOT}/code/app.ts`] });
    await vi.advanceTimersByTimeAsync(2000);
    expect(seen).not.toHaveBeenCalled();
    emit({ type: { create: { kind: 'folder' } }, paths: [`${ROOT}/New folder`] });
    await vi.advanceTimersByTimeAsync(2000);
    expect(seen).toHaveBeenCalledOnce();
  });

  it('reads Windows paths from the watcher', async () => {
    const { bridge, emit } = fakeBridge();
    const adapter = buildFolderTreeAdapter(bridge);
    adapter.useRoot('C:\\notes');
    const seen = vi.fn();
    await adapter.watchFile('C:\\notes/docs/a.md', seen);
    emit({ type: { modify: { kind: 'data' } }, paths: ['C:\\notes\\docs\\a.md'] });
    await vi.advanceTimersByTimeAsync(2000);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('stops the watcher when another folder opens', async () => {
    const { bridge, stopped } = fakeBridge();
    const adapter = buildFolderTreeAdapter(bridge);
    adapter.useRoot(ROOT);
    await adapter.watchFolder(() => {});
    adapter.useRoot(ROOT);
    expect(stopped()).toBe(0);
    adapter.useRoot('/other');
    expect(stopped()).toBe(1);
  });
});

describe('createAppDataJournal', () => {
  it('round-trips entries, and fails loudly on a broken file', async () => {
    let stored: string | null = null;
    const invoke = (async (command: string, args?: Record<string, unknown>) => {
      if (command === 'appdata_write') stored = String(args?.contents);
      return stored;
    }) as TauriBridge['invoke'];
    const journal = createAppDataJournal(invoke);
    expect(await journal.load()).toEqual([]);
    const entry = { target: 'a.md', temp: 'a.md.onemark-tmp', bytes: 3, startedAt: 1 };
    await journal.save([entry]);
    expect(await journal.load()).toEqual([entry]);
    stored = '{ broken';
    await expect(journal.load()).rejects.toThrow();
  });
});

describe('the command of each file operation', () => {
  const a = `${ROOT}/a.md`;
  const b = `${ROOT}/x/b.md`;
  type Adapter = ReturnType<typeof buildFolderTreeAdapter>;
  const path = { root: ROOT, relPath: 'a.md' };
  const pair = { root: ROOT, from: 'a.md', to: 'x/b.md' };
  it.each<[string, (adapter: Adapter) => Promise<unknown>, string, object]>([
    ['exists', (t) => t.exists(a), 'library_exists', path],
    ['read', (t) => t.readTextFile(a), 'library_read', path],
    ['remove', (t) => t.remove(a), 'library_remove', path],
    ['trash', (t) => t.trash(a), 'library_trash', path],
    ['create folder', (t) => t.createDir(a), 'library_make_dir', path],
    ['rename', (t) => t.renamePath(a, b), 'library_rename', pair],
    ['copy file', (t) => t.copyFile(a, b), 'library_copy_file', pair],
    ['copy folder', (t) => t.copyDir(a, b), 'library_copy_dir', pair],
    ['verify', (t) => t.verifyInRootPath(ROOT, 'a.md'), 'library_verify', path],
  ])('%s', async (_, run, command, args) => {
    const { bridge, calls } = fakeBridge({ [command]: 'answer' });
    const adapter = buildFolderTreeAdapter(bridge);
    adapter.useRoot(ROOT);
    expect(await run(adapter)).toBe('answer');
    expect(calls).toEqual([[command, args]]);
  });

  it('lists a folder and the tree, with kinds and times', async () => {
    const { bridge, calls } = fakeBridge({
      library_list_dir: [{ name: 'd', kind: 'dir', extra: 1 }],
      library_list_tree: [{ name: 'a.md', path: 'd/a.md', kind: 'file', size: 3, modified_at_ms: 9 }],
    });
    const adapter = buildFolderTreeAdapter(bridge);
    adapter.useRoot(ROOT);
    expect(await adapter.readDirEntries(ROOT)).toEqual([{ name: 'd', kind: 'dir' }]);
    expect(calls[0]).toEqual(['library_list_dir', { root: ROOT, relPath: '' }]);
    expect(await adapter.listTreeNative(ROOT)).toEqual([{ name: 'a.md', path: 'd/a.md', kind: 'file', size: 3, modifiedAtMs: 9 }]);
    expect(calls[1]).toEqual(['library_list_tree', { root: ROOT }]);
    await expect(adapter.listTreeNative('/other')).rejects.toThrow('not the open folder: /other');
  });

  it('keeps every folder of a deep path', async () => {
    const { bridge, calls } = fakeBridge();
    const adapter = buildFolderTreeAdapter(bridge);
    adapter.useRoot('/');
    await adapter.readTextFile('/a/b/c.md');
    expect(calls[0]![1]).toMatchObject({ relPath: 'a/b/c.md' });
  });
});

describe('the watcher', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('watches below the folder, and sees the parent folder of a note vanish', async () => {
    const { bridge, emit } = fakeBridge();
    const watch = vi.spyOn(bridge, 'watchImmediate');
    const adapter = buildFolderTreeAdapter(bridge);
    adapter.useRoot(ROOT);
    const seen = vi.fn();
    await adapter.watchFile(`${ROOT}/docs/a.md`, seen);
    expect(watch).toHaveBeenCalledWith(ROOT, expect.any(Function), { recursive: true });
    emit({ type: { remove: { kind: 'folder' } }, paths: [`${ROOT}/docs`] });
    await vi.advanceTimersByTimeAsync(2000);
    expect(seen).toHaveBeenCalledTimes(1);
    emit({ type: 'any' }); // no paths
    emit({ type: null, paths: ['/elsewhere/a.md'] });
    await vi.advanceTimersByTimeAsync(2000);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('stops a watcher that starts after the folder changed', async () => {
    const stop = vi.fn();
    let started = (_: () => void): void => {};
    const adapter = buildFolderTreeAdapter({
      invoke: async () => undefined as never,
      watchImmediate: () => new Promise((resolve) => (started = resolve)),
    });
    adapter.useRoot(ROOT);
    const watching = adapter.watchFolder(() => {});
    adapter.useRoot('/other');
    started(stop);
    await watching;
    expect(stop).toHaveBeenCalledTimes(1);
  });
});
