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
