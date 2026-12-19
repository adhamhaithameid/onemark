import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildFolderTreeAdapter, createAppDataJournal, type BridgeWatchEvent, type TauriBridge } from '../src/tauri-folder-tree-adapter.js';

/**
 * The shell adapter mapping (onemark-g61.9) against a fake bridge. The real
 * bridge is built from the dynamically imported plugin APIs; everything
 * testable lives in `buildFolderTreeAdapter`: plugin-call mapping, the four
 * Rust command invocations (always root + relative), and the WatchCore feed
 * (g61.5) that turns a recursive root watcher into coalesced batches.
 */

const ROOT = '/Users/me/notes-repo';

/** In-memory bridge with recorded invoke calls. */
function fakeBridge(seed: Record<string, { kind: 'file' | 'dir' | 'symlink'; content?: string }> = {}) {
  const fs = new Map<string, { kind: string; content: string }>(
    Object.entries(seed).map(([k, v]) => [`${ROOT}/${k}`, { kind: v.kind, content: v.content ?? '' }]),
  );
  fs.set(ROOT, { kind: 'dir', content: '' });
  const invokes: Array<{ command: string; args: Record<string, unknown> }> = [];
  const appData = new Map<string, string>();
  let watchCallback: ((event: BridgeWatchEvent) => void) | undefined;
  let unwatched = 0;
  const kv = new Map<string, string>();

  const bridge: TauriBridge = {
    async pickFolder() {
      return ROOT;
    },
    async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
      invokes.push({ command, args: args ?? {} });
      if (command === 'list_tree') {
        const rows = [...fs.entries()]
          .filter(([p]) => p !== ROOT)
          .map(([p, n]) => ({
            name: p.slice(p.lastIndexOf('/') + 1),
            path: p.slice(ROOT.length + 1),
            kind: n.kind,
            size: n.kind === 'file' ? n.content.length : 0,
            modified_at_ms: 1000,
          }));
        return rows as T;
      }
      if (command === 'appdata_read') {
        return (appData.get(String(args?.name)) ?? null) as T;
      }
      if (command === 'appdata_write') {
        appData.set(String(args?.name), String(args?.contents));
        return undefined as T;
      }
      if (
        command === 'verify_tree_path' ||
        command === 'trash_path' ||
        command === 'copy_dir' ||
        command === 'rename_path_replace'
      ) {
        return undefined as T; // recorded above; the real commands are cargo-tested
      }
      throw new Error(`unexpected command in fake: ${command}`);
    },
    async readDir(path) {
      const node = fs.get(path);
      if (!node || node.kind === 'file') throw new Error(`not a folder: ${path}`);
      return [...fs.entries()]
        .filter(([p]) => p.slice(0, p.lastIndexOf('/')) === path && p !== ROOT)
        .map(([p, n]) => ({
          name: p.slice(p.lastIndexOf('/') + 1),
          isFile: n.kind !== 'dir',
          isDirectory: n.kind === 'dir',
          isSymlink: n.kind === 'symlink',
        }));
    },
    async mkdir(path, options) {
      if (!options?.recursive) throw new Error('fake expects recursive mkdir');
      const segments = path.slice(ROOT.length + 1).split('/');
      let walked = ROOT;
      for (const segment of segments) {
        walked = `${walked}/${segment}`;
        if (!fs.has(walked)) fs.set(walked, { kind: 'dir', content: '' });
      }
    },
    async rename(from, to) {
      const moved: string[] = [];
      for (const key of fs.keys()) {
        if (key === from || key.startsWith(`${from}/`)) moved.push(key);
      }
      for (const key of moved) {
        const node = fs.get(key) as { kind: string; content: string };
        fs.delete(key);
        fs.set(`${to}${key.slice(from.length)}`, node);
      }
    },
    async copyFile(from, to) {
      const node = fs.get(from);
      if (!node || node.kind === 'dir') throw new Error(`not found: ${from}`);
      fs.set(to, { kind: 'file', content: node.content });
    },
    async exists(path) {
      return fs.has(path);
    },
    async stat(path) {
      const node = fs.get(path);
      if (!node) throw new Error(`not found: ${path}`);
      return { size: node.kind === 'file' ? node.content.length : 0, mtime: new Date(1000) };
    },
    async readTextFile(path) {
      const node = fs.get(path);
      if (!node || node.kind === 'dir') throw new Error(`not found: ${path}`);
      return node.content;
    },
    async writeTextFile(path, contents) {
      if (!fs.has(path.slice(0, path.lastIndexOf('/')))) throw new Error(`parent missing: ${path}`);
      fs.set(path, { kind: 'file', content: contents });
    },
    async remove(path) {
      for (const key of [...fs.keys()]) {
        if (key === path || key.startsWith(`${path}/`)) fs.delete(key);
      }
    },
    kvGet: async (key) => kv.get(key) ?? null,
    kvSet: async (key, value) => {
      kv.set(key, value);
    },
    watchImmediate(_path, cb) {
      watchCallback = cb;
      return Promise.resolve(() => {
        unwatched += 1;
        watchCallback = undefined;
      });
    },
  };
  return {
    bridge,
    invokes,
    files: fs,
    emitWatch(event: { type: string; paths: string[] }): void {
      watchCallback?.(event);
    },
    get unwatched(): number {
      return unwatched;
    },
  };
}

describe('createAppDataJournal', () => {
  it('round-trips journal entries through the app-data commands', async () => {
    const stored = new Map<string, string>();
    const invoke = async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
      if (command === 'appdata_read') return (stored.get(String(args?.name)) ?? null) as T;
      if (command === 'appdata_write') {
        stored.set(String(args?.name), String(args?.contents));
        return undefined as T;
      }
      throw new Error(`unexpected: ${command}`);
    };
    const journal = createAppDataJournal(invoke);
    expect(await journal.load()).toEqual([]);
    const entry = { target: 'a.md', temp: 'a.md.onemark-tmp', bytes: 3, startedAt: 1 };
    await journal.save([entry]);
    expect(await journal.load()).toEqual([entry]);
    expect(stored.get('drafts.json')).toContain('"target":"a.md"');
  });

  it('fails loudly on a corrupt journal document', async () => {
    const invoke = async <T>(command: string): Promise<T> => ('{ not json' as T);
    const journal = createAppDataJournal(invoke);
    await expect(journal.load()).rejects.toThrow();
  });
});

describe('buildFolderTreeAdapter', () => {
  it('maps readDirEntries onto the plugin listing with kinds', async () => {
    const fake = fakeBridge({
      'a.md': { kind: 'file', content: 'A' },
      'proj': { kind: 'dir' },
      'link.md': { kind: 'symlink' },
    });
    const adapter = buildFolderTreeAdapter(fake.bridge);
    await adapter.openFolder();
    expect(await adapter.readDirEntries(ROOT)).toEqual([
      { name: 'a.md', kind: 'file' },
      { name: 'proj', kind: 'dir' },
      { name: 'link.md', kind: 'symlink' },
    ]);
  });

  it('maps the four Rust commands to root + relative paths', async () => {
    const fake = fakeBridge({ 'src': { kind: 'dir' } });
    const adapter = buildFolderTreeAdapter(fake.bridge);
    await adapter.openFolder();

    await adapter.verifyInRootPath(ROOT, 'a.md');
    expect(fake.invokes.at(-1)).toEqual({ command: 'verify_tree_path', args: { root: ROOT, relPath: 'a.md' } });

    await adapter.trash(`${ROOT}/gone.md`);
    expect(fake.invokes.at(-1)).toEqual({ command: 'trash_path', args: { root: ROOT, relPath: 'gone.md' } });

    await adapter.listTreeNative(ROOT);
    expect(fake.invokes.at(-1)).toEqual({ command: 'list_tree', args: { root: ROOT } });

    await adapter.copyDir(`${ROOT}/src`, `${ROOT}/src (2)`);
    expect(fake.invokes.at(-1)).toEqual({
      command: 'copy_dir',
      args: { root: ROOT, from: 'src', to: 'src (2)' },
    });

    await adapter.renameReplace(`${ROOT}/notes.md.onemark-tmp`, `${ROOT}/notes.md`);
    expect(fake.invokes.at(-1)).toEqual({
      command: 'rename_path_replace',
      args: { root: ROOT, from: 'notes.md.onemark-tmp', to: 'notes.md' },
    });
  });

  it('refuses to derive a relative path outside the open root', async () => {
    const fake = fakeBridge();
    const adapter = buildFolderTreeAdapter(fake.bridge);
    await adapter.openFolder();
    await expect(adapter.trash('/etc/hosts')).rejects.toThrow(/outside|root/i);
    await expect(adapter.copyDir('/other/src', `${ROOT}/x`)).rejects.toThrow(/outside|root/i);
    await expect(adapter.renameReplace('/etc/hosts', `${ROOT}/x`)).rejects.toThrow(/outside|root/i);
    // Only the open's own app-data write reached the shell.
    expect(fake.invokes.filter((call) => call.command !== 'appdata_write')).toHaveLength(0);
  });

  it('maps list_tree rows into native tree rows', async () => {
    const fake = fakeBridge({ 'Zeta': { kind: 'dir' }, 'Zeta/inner.md': { kind: 'file', content: '3' } });
    const adapter = buildFolderTreeAdapter(fake.bridge);
    await adapter.openFolder();
    const rows = await adapter.listTreeNative(ROOT);
    expect(rows).toEqual([
      { name: 'Zeta', path: 'Zeta', kind: 'dir', size: 0, modifiedAtMs: 1000 },
      { name: 'inner.md', path: 'Zeta/inner.md', kind: 'file', size: 1, modifiedAtMs: 1000 },
    ]);
  });

  it('maps createDir onto recursive mkdir and renamePath onto fs.rename', async () => {
    const fake = fakeBridge({ 'a.md': { kind: 'file', content: 'A' } });
    const adapter = buildFolderTreeAdapter(fake.bridge);
    await adapter.openFolder();
    await adapter.createDir(`${ROOT}/proj/deep`);
    await adapter.renamePath(`${ROOT}/a.md`, `${ROOT}/b.md`);
    const rootNames = (await adapter.readDirEntries(ROOT)).map((e) => e.name).sort();
    expect(rootNames).toEqual(['b.md', 'proj']);
    expect(await adapter.readDirEntries(`${ROOT}/proj`)).toEqual([{ name: 'deep', kind: 'dir' }]);
  });

  it('restores the remembered root and reports it', async () => {
    const fake = fakeBridge();
    const first = buildFolderTreeAdapter(fake.bridge);
    expect(await first.restore()).toBe(false); // nothing remembered yet
    await first.openFolder();
    expect(await first.restore()).toBe(true); // the write persisted

    const second = buildFolderTreeAdapter(fake.bridge);
    expect(await second.restore()).toBe(true);
    expect(second.currentRoot()).toBe(ROOT);
  });

  it('coalesces a watch burst into one batch for the open document', async () => {
    vi.useFakeTimers();
    try {
      const fake = fakeBridge();
      const adapter = buildFolderTreeAdapter(fake.bridge);
      await adapter.openFolder();
      const changes: number[] = [];
      const unwatch = await adapter.watchFile(`${ROOT}/notes.md`, () => changes.push(changes.length + 1));

      fake.emitWatch({ type: 'modified', paths: [`${ROOT}/notes.md`] });
      fake.emitWatch({ type: 'modified', paths: [`${ROOT}/notes.md`] });
      fake.emitWatch({ type: 'modified', paths: [`${ROOT}/.git/index`] }); // ignored subtree
      await vi.advanceTimersByTimeAsync(150);
      expect(changes).toEqual([1]); // one batch, one callback

      fake.emitWatch({ type: 'removed', paths: [`${ROOT}/notes.md`] });
      await vi.advanceTimersByTimeAsync(150);
      expect(changes).toEqual([1, 2]);

      unwatch();
      fake.emitWatch({ type: 'modified', paths: [`${ROOT}/notes.md`] });
      await vi.advanceTimersByTimeAsync(150);
      expect(changes).toEqual([1, 2]); // unsubscribed

      adapter.dispose();
      expect(fake.unwatched).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('fires the callback when a watched folder subtree changes', async () => {
    vi.useFakeTimers();
    try {
      const fake = fakeBridge();
      const adapter = buildFolderTreeAdapter(fake.bridge);
      await adapter.openFolder();
      let fired = 0;
      await adapter.watchFile(`${ROOT}/proj`, () => {
        fired += 1;
      });
      fake.emitWatch({ type: 'created', paths: [`${ROOT}/proj/inner/new.md`] });
      await vi.advanceTimersByTimeAsync(150);
      expect(fired).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
