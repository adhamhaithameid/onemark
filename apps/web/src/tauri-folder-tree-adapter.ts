/**
 * The Tauri side of the library folder: maps `TauriFolderTree` onto the
 * guarded Rust commands (`src-tauri/src/library.rs`).
 *
 * The adapter sends the open root and a relative path with every call. Rust
 * refuses a root that the user did not open, and then refuses a path that
 * leaves it, so nothing here is a security boundary.
 */
import { WatchCore } from '@onemark/storage';
import type { JournalEntry, JournalStore } from '@onemark/storage';
import type { FolderTreeAdapter, NativeTreeRow } from './tauri-folder-tree.js';
import { shellInvoke } from './shell-invoke.js';

/** One event of the fs plugin's watcher (shape-minimal view). */
export interface BridgeWatchEvent {
  /** A kind of the `notify` crate: `'any'`, or `{ create | modify | remove | access: … }`. */
  type: unknown;
  paths?: string[];
}

/** The slice of the Tauri surface this adapter touches. */
export interface TauriBridge {
  invoke<T = unknown>(command: string, args?: Record<string, unknown>): Promise<T>;
  watchImmediate(
    path: string,
    callback: (event: BridgeWatchEvent) => void,
    options?: { recursive?: boolean },
  ): Promise<() => void>;
}

/**
 * The watcher's kinds in the WatchCore vocabulary. Null for reads: on Linux
 * the index itself causes them, and a refresh for each would never end.
 */
function normaliseWatchType(type: unknown): 'created' | 'modified' | 'deleted' | null {
  const kind = typeof type === 'object' && type !== null ? type : {};
  if ('access' in kind) return null;
  if ('create' in kind) return 'created';
  if ('remove' in kind) return 'deleted';
  return 'modified';
}

/** Notes, canvases and pictures; a name without a dot can be a folder. */
const LIBRARY_FILE = /(?:^|\/)[^./]+$|\.(?:md|markdown|canvas|png|jpe?g|gif|webp|avif|svg)$/i;

export interface DesktopFolderTreeAdapter extends FolderTreeAdapter {
  verifyInRootPath(root: string, relPath: string): Promise<string>;
  listTreeNative(root: string): Promise<NativeTreeRow[]>;
  watchFile(path: string, onChange: () => void): Promise<() => void>;
  renameReplace(from: string, to: string): Promise<void>;
  /** Reports the changed paths in the folder, one call per coalesced batch. */
  watchFolder(onChange: (paths: string[]) => void): Promise<() => void>;
  /** Uses a folder that Rust has opened already (start, reopen). */
  useRoot(root: string): void;
  /** Stops the root watcher and the watch core. */
  dispose(): void;
}

type RawKind = 'file' | 'dir' | 'symlink';
/** A row as Rust writes it. */
export interface RawRow {
  name: string;
  path: string;
  kind: RawKind;
  size: number;
  modified_at_ms: number;
}
export const nativeRow = ({ modified_at_ms: modifiedAtMs, ...row }: RawRow): NativeTreeRow => ({ ...row, modifiedAtMs });

export function buildFolderTreeAdapter(bridge: TauriBridge): DesktopFolderTreeAdapter {
  let root: string | null = null;
  let watcher: (() => void) | null = null;
  let core: WatchCore | null = null;

  const requireRoot = (): string => {
    if (!root) throw new Error('no folder open — call openFolder() first');
    return root;
  };

  /** Strips the root from an absolute path; refuses anything outside it. */
  const toRel = (abs: string): string => {
    const current = requireRoot();
    if (abs === current) return '';
    const rest = abs.slice(current.length);
    // The watcher reports `\\` on Windows; the tree always uses `/`.
    if (!abs.startsWith(current) || !(current.endsWith('/') || /^[/\\]/.test(rest))) {
      throw new Error(`path is outside the open root: ${abs}`);
    }
    return rest.replace(/\\/g, '/').replace(/^\//, '');
  };

  const onPath = <T>(command: string, path: string, extra: Record<string, unknown> = {}): Promise<T> =>
    bridge.invoke<T>(command, { root: requireRoot(), relPath: toRel(path), ...extra });
  const onPair = (command: string, from: string, to: string): Promise<void> =>
    bridge.invoke(command, { root: requireRoot(), from: toRel(from), to: toRel(to) });
  const requireSame = (other: string): string => {
    if (other !== requireRoot()) throw new Error(`not the open folder: ${other}`);
    return other;
  };

  function dispose(): void {
    watcher?.();
    watcher = null;
    core?.dispose();
    core = null;
  }

  function useRoot(next: string): void {
    if (next !== root) dispose();
    root = next;
  }

  /** One recursive watcher per root: a `git pull` gives one batch. */
  async function watchCore(): Promise<WatchCore> {
    if (core) return core;
    const started = new WatchCore();
    core = started;
    const stop = await bridge.watchImmediate(
      requireRoot(),
      (event) => {
        const type = normaliseWatchType(event.type);
        if (type === null) return;
        for (const absolute of event.paths ?? []) {
          let path: string;
          try {
            path = toRel(absolute);
          } catch {
            continue; // outside the root: not ours
          }
          started.push({ path, kind: 'file', type });
        }
      },
      { recursive: true },
    );
    if (core === started) watcher = stop;
    else stop(); // the folder changed while the watcher started
    return started;
  }

  return {
    async readDirEntries(path) {
      const rows = await onPath<Array<{ name: string; kind: RawKind }>>('library_list_dir', path);
      return rows.map(({ name, kind }) => ({ name, kind }));
    },
    exists: (path) => onPath<boolean>('library_exists', path),
    async stat(path) {
      const [size, modifiedAt] = await onPath<[number, number]>('library_stat', path);
      return { size, modifiedAt };
    },
    readTextFile: (path) => onPath<string>('library_read', path),
    writeTextFile: (path, contents) => onPath<void>('library_write', path, { contents }),
    remove: (path) => onPath<void>('library_remove', path),
    createDir: (path) => onPath<void>('library_make_dir', path),
    renamePath: (from, to) => onPair('library_rename', from, to),
    renameReplace: (from, to) => onPair('library_replace', from, to),
    copyFile: (from, to) => onPair('library_copy_file', from, to),
    copyDir: (from, to) => onPair('library_copy_dir', from, to),
    trash: (path) => onPath<void>('library_trash', path),
    verifyInRootPath: async (rootArg, relPath) =>
      bridge.invoke<string>('library_verify', { root: requireSame(rootArg), relPath }),
    async listTreeNative(rootArg) {
      const rows = await bridge.invoke<RawRow[]>('library_list_tree', { root: requireSame(rootArg) });
      return rows.map(nativeRow);
    },

    async openFolder() {
      const picked = await bridge.invoke<string | null>('library_pick');
      if (!picked) return false;
      useRoot(picked);
      return true;
    },
    useRoot,
    currentRoot: () => root,
    dispose,

    async watchFile(docPath, onChange) {
      const path = toRel(docPath);
      return (await watchCore()).onBatch((batch) => {
        if (batch.events.some((e) => e.path === path || path.startsWith(`${e.path}/`))) onChange();
      });
    },
    async watchFolder(onChange) {
      // A build or a download beside the notes writes files all the time.
      return (await watchCore()).onBatch(({ events }) => {
        const paths = events.map(({ path }) => path).filter((path) => LIBRARY_FILE.test(path));
        if (paths.length > 0) onChange(paths);
      });
    },
  };
}

/**
 * The crash-recovery journal (onemark-76u.5) in app data. A corrupt journal
 * fails loudly; the boot code catches and reports it.
 */
export function createAppDataJournal(
  invoke: TauriBridge['invoke'] = shellInvoke(),
  name = 'drafts.json',
): JournalStore {
  return {
    async load(): Promise<JournalEntry[]> {
      const raw = await invoke<string | null>('appdata_read', { name });
      return raw ? (JSON.parse(raw) as JournalEntry[]) : [];
    },
    async save(entries: readonly JournalEntry[]): Promise<void> {
      await invoke('appdata_write', { name, contents: JSON.stringify(entries) });
    },
  };
}

/** The real bridge. Shell-only: the web build never loads the plugin. */
export async function createDesktopAdapter(): Promise<DesktopFolderTreeAdapter> {
  const fs = await import('@tauri-apps/plugin-fs');
  return buildFolderTreeAdapter({ invoke: shellInvoke(), watchImmediate: fs.watchImmediate });
}
