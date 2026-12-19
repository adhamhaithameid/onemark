/**
 * The desktop shell adapter (onemark-g61.9): maps the `FolderTreeAdapter`
 * seam (see `tauri-folder-tree.ts`) onto the Tauri fs plugin and the four
 * Rust commands of `src-tauri/src/folder_tree.rs`.
 *
 * Two layers, following the v1 discipline (the web build never imports
 * Tauri statically):
 *
 * - `buildFolderTreeAdapter(bridge)` — the pure mapping, fully unit-tested
 *   with a fake bridge: plugin-call mapping, the Rust commands ALWAYS as
 *   root + relative paths (a path outside the open root is refused in the
 *   adapter before the shell sees it), and the WatchCore feed (g61.5) that
 *   turns one recursive root watcher into coalesced, ignore-filtered
 *   batches for the open document.
 * - `createDesktopAdapter()` — builds the real bridge from the dynamically
 *   imported plugin APIs and the `__TAURI_INTERNALS__` invoke bridge.
 *   Browser/shell-only by construction.
 *
 * The invoke bridge uses `__TAURI_INTERNALS__` rather than a static
 * `@tauri-apps/api` import — the same pattern as the `IN_TAURI` check in
 * `main.ts`, and one less dependency in the web bundle.
 */
import { WatchCore } from '@onemark/storage';
import type { JournalEntry, JournalStore } from '@onemark/storage';
import type { FolderTreeAdapter, NativeTreeRow } from './tauri-folder-tree.js';
import { FOLDER_OPEN_OPTIONS } from './folder-open-options.js';

/** One entry of the fs plugin's `readDir`. */
export interface BridgeDirEntry {
  name: string;
  isFile?: boolean;
  isDirectory?: boolean;
  isSymlink?: boolean;
}

/** One event of the fs plugin's watcher (shape-minimal view). */
export interface BridgeWatchEvent {
  /** Plugin kinds: `'any'`, `'created'`, `'modified'`, `'removed'`, or an object form. */
  type: unknown;
  paths?: string[];
}

/** The slice of the Tauri surface this adapter touches. */
export interface TauriBridge {
  pickFolder(): Promise<string | null>;
  /** The app's own Rust commands (invoke). */
  invoke<T = unknown>(command: string, args?: Record<string, unknown>): Promise<T>;
  readDir(path: string): Promise<BridgeDirEntry[]>;
  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  copyFile(from: string, to: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  stat(path: string): Promise<{ size: number | bigint; mtime?: Date | null }>;
  readTextFile(path: string): Promise<string>;
  writeTextFile(path: string, contents: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** String key-value persistence (localStorage in the real bridge). */
  kvGet(key: string): Promise<string | null>;
  kvSet(key: string, value: string): Promise<void>;
  watchImmediate(
    path: string,
    callback: (event: BridgeWatchEvent) => void,
    options?: { recursive?: boolean },
  ): Promise<() => void>;
}

/** Raw plugin watcher kinds, normalised to the WatchCore vocabulary. */
function normaliseWatchType(type: unknown): 'created' | 'modified' | 'deleted' {
  if (type === 'created') return 'created';
  if (type === 'removed') return 'deleted';
  return 'modified'; // 'modified', 'any', object forms, and anything unknown
}

export type DesktopFolderTreeAdapter = Omit<FolderTreeAdapter, 'verifyInRootPath' | 'listTreeNative' | 'watchFile'> & {
  /** Always present on the desktop adapter (optional on the seam). */
  verifyInRootPath(root: string, relPath: string): Promise<string>;
  /** Always present on the desktop adapter (optional on the seam). */
  listTreeNative(root: string): Promise<NativeTreeRow[]>;
  /** Always present on the desktop adapter (optional on the seam). */
  watchFile(path: string, onChange: () => void): Promise<() => void>;
  /** Current open root (null until openFolder/restore succeeded). */
  currentRoot(): string | null;
  /** Opens the OS folder picker; remembers the choice. */
  openFolder(): Promise<boolean>;
  /** Restores the remembered root, if any. */
  restore(): Promise<boolean>;
  /** Stops the root watcher and the watch core. */
  dispose(): void;
  /**
   * POSIX replace rename for the atomic seam (onemark-76u.5.1, ADR-0035):
   * renames `from` over `to` through the verified Rust command, replacing
   * an existing target, never touching the OS trash.
   */
  renameReplace(from: string, to: string): Promise<void>;
};

export function buildFolderTreeAdapter(bridge: TauriBridge): DesktopFolderTreeAdapter {
  const ROOT_KEY = 'onemark.folder.root';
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
    const prefix = current.endsWith('/') ? current : `${current}/`;
    if (abs !== current && !abs.startsWith(prefix)) {
      throw new Error(`path is outside the open root: ${abs}`);
    }
    return abs === current ? '' : abs.slice(prefix.length);
  };

  const invokeVerified = async <T>(command: string, relPath: string, extra: Record<string, unknown> = {}): Promise<T> =>
    bridge.invoke<T>(command, { root: requireRoot(), ...extra, relPath });

  const adapter: DesktopFolderTreeAdapter = {
    // --- v1 surface ---
    async pickFolder() {
      return bridge.pickFolder();
    },
    async readDir(path) {
      return (await bridge.readDir(path))
        .filter((entry) => !entry.isDirectory)
        .map((entry) => entry.name);
    },
    exists: (path) => bridge.exists(path),
    stat: async (path) => {
      const s = await bridge.stat(path);
      return { size: Number(s.size), modifiedAt: s.mtime ? s.mtime.getTime() : 0 };
    },
    readTextFile: (path) => bridge.readTextFile(path),
    writeTextFile: (path, contents) => bridge.writeTextFile(path, contents),
    remove: (path) => bridge.remove(path),
    kvGet: (key) => bridge.kvGet(key),
    kvSet: (key, value) => bridge.kvSet(key, value),

    // --- v2 tree surface ---
    async readDirEntries(path) {
      return (await bridge.readDir(path)).map((entry) => ({
        name: entry.name,
        kind: entry.isSymlink ? ('symlink' as const) : entry.isDirectory ? ('dir' as const) : ('file' as const),
      }));
    },
    async createDir(path) {
      await bridge.mkdir(path, { recursive: true });
    },
    async renamePath(from, to) {
      await bridge.rename(from, to);
    },
    async copyFile(from, to) {
      await bridge.copyFile(from, to);
    },
    async copyDir(from, to) {
      await bridge.invoke('copy_dir', {
        root: requireRoot(),
        from: toRel(from),
        to: toRel(to),
      });
    },
    async trash(path) {
      await invokeVerified('trash_path', toRel(path));
    },
    async renameReplace(from, to) {
      await bridge.invoke('rename_path_replace', {
        root: requireRoot(),
        from: toRel(from),
        to: toRel(to),
      });
    },
    async verifyInRootPath(rootArg, relPath) {
      // The provider passes the root it opened; the adapter refuses a
      // mismatch instead of verifying against a folder it does not know.
      if (rootArg !== requireRoot()) {
        throw new Error(`verify called with a root other than the open folder: ${rootArg}`);
      }
      return bridge.invoke<string>('verify_tree_path', { root: rootArg, relPath });
    },
    async listTreeNative(rootArg) {
      if (rootArg !== requireRoot()) {
        throw new Error(`list_tree called with a root other than the open folder: ${rootArg}`);
      }
      const rows = await bridge.invoke<Array<{ name: string; path: string; kind: string; size: number; modified_at_ms: number }>>(
        'list_tree',
        { root: rootArg },
      );
      return rows.map((row) => ({
        name: row.name,
        path: row.path,
        kind: row.kind === 'dir' ? ('dir' as const) : row.kind === 'symlink' ? ('symlink' as const) : ('file' as const),
        size: Number(row.size),
        modifiedAtMs: Number(row.modified_at_ms),
      })) satisfies NativeTreeRow[];
    },

    // --- root + watch management ---
    async restore() {
      const remembered = await bridge.kvGet(ROOT_KEY);
      if (!remembered) return false;
      if (!(await bridge.exists(remembered))) {
        await bridge.kvSet(ROOT_KEY, '');
        return false;
      }
      root = remembered;
      return true;
    },
    async openFolder() {
      const picked = await bridge.pickFolder();
      if (!picked) return false;
      root = picked;
      await bridge.kvSet(ROOT_KEY, picked);
      return true;
    },
    currentRoot: () => root,
    dispose() {
      watcher?.();
      watcher = null;
      core?.dispose();
      core = null;
    },

    async watchFile(docPath, onChange) {
      requireRoot();
      if (!core) {
        core = new WatchCore();
        // One recursive root watcher: a git pull produces one coalesced
        // batch instead of one reload per touched file (g61.5).
        watcher = await bridge.watchImmediate(
          requireRoot(),
          (event) => {
            for (const absolute of event.paths ?? []) {
              let rel: string;
              try {
                rel = toRel(absolute);
              } catch {
                continue; // outside the root: not ours
              }
              core?.push({ path: rel, kind: 'file', type: normaliseWatchType(event.type) });
            }
          },
          { recursive: true },
        );
      }
      const rel = toRel(docPath);
      const unsubscribe = core.onBatch((batch) => {
        if (batch.events.some((e) => e.path === rel || e.path.startsWith(`${rel}/`))) {
          onChange();
        }
      });
      return unsubscribe;
    },
  };
  return adapter;
}

/**
 * The crash-recovery journal store (onemark-76u.5), persisted in app data
 * through the `appdata_read`/`appdata_write` commands (onemark-o26). The
 * injectable invoke keeps it unit-testable; shell callers pass the real
 * one. A corrupt journal fails loudly (fail-honest, like the workspace
 * document) — boot code catches and reports it.
 */
export function createAppDataJournal(invoke?: TauriBridge['invoke'], name = 'drafts.json'): JournalStore {
  const inv = invoke ?? shellInvoke();
  return {
    async load(): Promise<JournalEntry[]> {
      const raw = await inv<string | null>('appdata_read', { name });
      if (raw === null || raw === undefined) return [];
      return JSON.parse(raw) as JournalEntry[];
    },
    async save(entries: readonly JournalEntry[]): Promise<void> {
      await inv('appdata_write', { name, contents: JSON.stringify(entries) });
    },
  };
}

/** The kill -9 harness's launch overrides (onemark-76u.5.2). */
export interface HarnessConfig {
  folder?: string | null;
  mode?: string | null;
  file?: string | null;
  phase?: string | null;
}

/**
 * Reads the harness config from the Rust side (a browser cannot read
 * process environment). Null outside the shell or without the variables.
 */
export async function readHarnessConfig(): Promise<HarnessConfig | null> {
  const invoke = shellInvoke();
  return (await invoke('e2e_harness_config', {})) as HarnessConfig | null;
}

/**
 * The harness's boot marker (onemark-76u.5.2): app data, read by the
 * harness to see how far the boot hooks got. Never written without them.
 */
export async function writeHarnessMarker(state: Record<string, unknown>): Promise<void> {
  const invoke = shellInvoke();
  await invoke('appdata_write', { name: 'harness-boot.json', contents: JSON.stringify(state) });
}

/** The shell's invoke bridge; shell-only by construction. */
function shellInvoke(): TauriBridge['invoke'] {
  const internals = (window as unknown as {
    __TAURI_INTERNALS__?: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
  }).__TAURI_INTERNALS__;
  if (!internals) throw new Error('not inside the Tauri shell');
  return internals.invoke.bind(internals) as TauriBridge['invoke'];
}

/**
 * The real bridge, from the dynamically imported plugin APIs. Shell-only:
 * it must never be called from the web build (the imports stay dynamic, so
 * the bundle never pulls the plugin code unless the shell path runs).
 */
export async function createDesktopAdapter(): Promise<DesktopFolderTreeAdapter> {
  const [dialog, fs] = await Promise.all([
    import('@tauri-apps/plugin-dialog'),
    import('@tauri-apps/plugin-fs'),
  ]);
  const invoke = shellInvoke();

  const bridge: TauriBridge = {
    pickFolder: async () => {
      // The kill -9 harness opens its workspace without the dialog
      // (onemark-76u.5.2); the command answers null for normal launches.
      const harness = await invoke<{ folder?: string | null } | null>('e2e_harness_config', {}).catch(() => null);
      if (typeof harness?.folder === 'string' && harness.folder !== '') return harness.folder;
      const picked = await dialog.open(FOLDER_OPEN_OPTIONS);
      return typeof picked === 'string' ? picked : null;
    },
    invoke: <T>(command: string, args?: Record<string, unknown>) => invoke(command, args) as Promise<T>,
    readDir: (path) => fs.readDir(path),
    mkdir: (path, options) => fs.mkdir(path, options),
    rename: (from, to) => fs.rename(from, to),
    copyFile: (from, to) => fs.copyFile(from, to),
    exists: (path) => fs.exists(path),
    stat: (path) => fs.stat(path),
    readTextFile: (path) => fs.readTextFile(path),
    writeTextFile: (path, contents) => fs.writeTextFile(path, contents),
    remove: (path) => fs.remove(path),
    kvGet: async (key) => localStorage.getItem(key),
    kvSet: async (key, value) => localStorage.setItem(key, value),
    watchImmediate: (path, callback, options) => fs.watchImmediate(path, callback, options),
  };
  return buildFolderTreeAdapter(bridge);
}
