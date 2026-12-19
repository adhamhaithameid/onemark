/**
 * FolderStorage v2 (onemark-g61.4): the recursive folder tree over a real
 * OS folder, superseding the flat single-folder v1 provider
 * (`tauri-folder-storage.ts`, which stays until the shell switches).
 *
 * Architecture is the v1 discipline: every OS touch goes through an injected
 * adapter, so the whole provider is unit-testable headlessly and the web
 * build never imports Tauri. The shell implements the adapter with the fs
 * plugin plus four Rust commands (see `src-tauri/src/folder_tree.rs`):
 *
 * - `verify_tree_path` — the TM-005/TM-006 canonicalise-and-verify backstop
 *   for multi-segment paths. Every write-family operation calls it through
 *   `verifyInRootPath` before touching the disk; a veto refuses the write.
 * - `trash_path` — verified delete to the OS trash (`canTrash: true`).
 * - `list_tree` — one symlink-loop-safe walk (the fast path; without it the
 *   provider walks per directory through `readDirEntries`).
 * - `copy_dir` — recursive folder copy for `duplicatePath`.
 *
 * Security rules honoured here (docs/security/threat-model.md):
 * - **TM-005 traversal**: every relative path is validated segment by
 *   segment through `parseTreePath` (NFC, no `..`, no separators, no drive
 *   letters) BEFORE it reaches the adapter, and re-verified in the shell.
 * - **TM-006 symlinks**: the walk never follows links; a link is shown as a
 *   file entry and write-family operations refuse to go through one. An
 *   out-of-root link also fails the shell verification, so trash/copy keep
 *   the root closed.
 * - **Case-insensitive filesystems**: target-existence checks go through the
 *   adapter `exists` (which the OS answers case-insensitively on APFS/NTFS),
 *   so a rename onto a case-variant sibling is refused instead of silently
 *   replacing it via POSIX rename.
 * - **Markdown filter**: file listings show `.md` only by default (v1
 *   behaviour), with the `markdownOnly: false` option to show all. Folders
 *   always show — a linked or non-markdown folder never hides the tree.
 */
import {
  assertSafeFileName,
  isSelfOrDescendant,
  lastSegment,
  parentSegments,
  parseTreePath,
  type DocumentRef,
  type TreeEntry,
  type TreeStorageCapabilities,
  type TreeStorageProvider,
} from '@onemark/storage';

/** One child of a directory, with its kind. Symlinks are reported, never followed. */
export interface DirEntry {
  name: string;
  kind: 'file' | 'dir' | 'symlink';
}

/** One row of the shell's native one-call walk (Rust `list_tree`). */
export interface NativeTreeRow {
  name: string;
  /** Slash-separated path from the root. */
  path: string;
  kind: 'file' | 'dir' | 'symlink';
  size: number;
  modifiedAtMs: number;
}

export interface FolderTreeAdapter {
  // --- v1 surface (see FolderAdapter in tauri-folder-storage.ts) ---
  pickFolder(): Promise<string | null>;
  readDir(path: string): Promise<string[]>;
  exists(path: string): Promise<boolean>;
  stat(path: string): Promise<{ size: number; modifiedAt: number }>;
  readTextFile(path: string): Promise<string>;
  writeTextFile(path: string, contents: string): Promise<void>;
  remove(path: string): Promise<void>;
  kvGet(key: string): Promise<string | null>;
  kvSet(key: string, value: string): Promise<void>;
  watchFile?(path: string, onChange: () => void): Promise<() => void>;
  /** v1 single-segment backstop (kept for the v1 provider). */
  verifyInRoot?(root: string, name: string): Promise<string>;

  // --- v2 tree surface ---
  /** Child entries with kinds; throws when `path` is missing or a file. */
  readDirEntries(path: string): Promise<DirEntry[]>;
  /**
   * Optional fast path: one symlink-loop-safe walk in the shell
   * (Rust `list_tree`). When absent, the provider walks per directory
   * through `readDirEntries`; both paths must produce identical output.
   */
  listTreeNative?(root: string): Promise<NativeTreeRow[]>;
  /** mkdir -p. Throws when a file occupies any segment. */
  createDir(path: string): Promise<void>;
  /** OS rename/move of a file or a whole folder. Throws when `to` exists. */
  renamePath(from: string, to: string): Promise<void>;
  copyFile(from: string, to: string): Promise<void>;
  /** Recursive folder copy (Rust `copy_dir`). Throws when `to` exists. */
  copyDir(from: string, to: string): Promise<void>;
  /** OS trash (Rust `trash_path`, verified). */
  trash(path: string): Promise<void>;
  /**
   * Opens (picks) the working folder and REMEMBERS it — the adapter owns
   * the root, and every adapter method guards on it (onemark-76u.5.3:
   * the provider used to set only its own root, so the real adapter
   * refused every call with "no folder open").
   */
  openFolder(): Promise<boolean>;
  /** Restores the remembered folder and reports it. */
  restore(): Promise<boolean>;
  /** The currently open folder, or null. */
  currentRoot(): string | null;
  /**
   * POSIX replace rename for the atomic seam (onemark-76u.5.1, ADR-0035):
   * renames `from` over `to` through the verified Rust command, replacing
   * an existing target, never touching the OS trash. Optional — fakes
   * without it keep the seam's trash-then-rename fallback.
   */
  renameReplace?(from: string, to: string): Promise<void>;
  /**
   * The shell verify command (Rust `verify_tree_path`): canonicalises
   * `root` + `relPath` and refuses any resolution outside the folder,
   * including through symlinks. Optional — absent in fakes without one;
   * the provider then relies on its own segment validation only.
   */
  verifyInRootPath?(root: string, relPath: string): Promise<string>;
}

/** The adapter KV key of the remembered root (the adapter owns it, 76u.5.3). */
export const ROOT_KEY = 'onemark.folder.root';
const MD_RE = /\.md$/i;

export interface TauriFolderTreeOptions {
  /** `true` (default): file listings show markdown files only. */
  markdownOnly?: boolean;
}

export class TauriFolderTree implements TreeStorageProvider {
  readonly id = 'folder' as const;

  private root: string | null = null;
  private readonly markdownOnly: boolean;

  constructor(
    private readonly adapter: FolderTreeAdapter,
    options: TauriFolderTreeOptions = {},
  ) {
    this.markdownOnly = options.markdownOnly ?? true;
  }

  get capabilities(): TreeStorageCapabilities {
    return {
      canOpenFolder: true,
      canWrite: true,
      canWatch: typeof this.adapter.watchFile === 'function',
      canTrash: true, // the adapter's trash maps to the verified Rust command
    };
  }

  /** Restores the remembered folder, if any. Call once at boot. */
  async restore(): Promise<boolean> {
    // The adapter owns the root (its methods guard on it): it restores,
    // and the provider mirrors it.
    const restored = await this.adapter.restore();
    if (!restored) return false;
    this.root = this.adapter.currentRoot();
    return true;
  }

  /** Opens the OS folder picker; remembers the choice across launches. */
  async openFolder(): Promise<boolean> {
    const opened = await this.adapter.openFolder();
    if (!opened) return false;
    this.root = this.adapter.currentRoot();
    return true;
  }

  currentRoot(): string | null {
    return this.root;
  }

  async watch(ref: DocumentRef, onChange: () => void): Promise<() => void> {
    if (!this.adapter.watchFile) throw new Error('this adapter does not support watching');
    return this.adapter.watchFile(this.abs(ref.path), onChange);
  }

  // --- v1 recent-files surface (derived view over the recursive tree) ---

  async list(): Promise<DocumentRef[]> {
    const entries = await this.listTree();
    return (await Promise.all(
      entries
        .filter((e) => e.kind === 'file')
        .map(async (e) => {
          const stat = await this.adapter.stat(this.abs(e.path));
          // Refs carry the RELATIVE tree path (contract parity with the
          // memory and OPFS providers); absolute conversion happens at the
          // adapter boundary in read/put/remove/watch.
          return { id: e.path, name: e.name, path: e.path, size: stat.size, modifiedAt: stat.modifiedAt };
        }),
    )).sort((a, b) => b.modifiedAt - a.modifiedAt);
  }

  async read(ref: DocumentRef): Promise<string> {
    return this.adapter.readTextFile(this.abs(ref.path));
  }

  async put(input: { name: string; content: string }): Promise<{ ref: DocumentRef }> {
    const name = assertSafeFileName(input.name);
    await this.verify(name);
    const abs = this.abs(name);
    await this.adapter.writeTextFile(abs, input.content);
    const stat = await this.adapter.stat(abs);
    return { ref: { id: name, name, path: name, size: stat.size, modifiedAt: stat.modifiedAt } };
  }

  async remove(ref: DocumentRef): Promise<void> {
    await this.adapter.remove(this.abs(ref.path));
  }

  // --- v2 tree surface (onemark-g61.1) ---

  async listTree(): Promise<TreeEntry[]> {
    const root = this.requireRoot();
    // Fast path: one symlink-loop-safe walk in the shell (Rust `list_tree`).
    if (this.adapter.listTreeNative) {
      return orderNativeRows(await this.adapter.listTreeNative(root), this.isFileVisible.bind(this));
    }
    const entries: TreeEntry[] = [];
    const walk = async (absDir: string, prefix: readonly string[]): Promise<void> => {
      const children = await this.adapter.readDirEntries(absDir);
      const dirs = children.filter((c) => c.kind === 'dir').sort(byName);
      const files = children
        .filter((c) => c.kind !== 'dir')
        .filter((c) => this.isFileVisible(c.name))
        .sort(byName);
      for (const dir of dirs) {
        const path = [...prefix, dir.name].join('/');
        entries.push({ kind: 'folder', name: dir.name, path, size: 0, modifiedAt: 0 });
        await walk(`${absDir}/${dir.name}`, [...prefix, dir.name]);
      }
      for (const file of files) {
        const path = [...prefix, file.name].join('/');
        const stat = await this.adapter.stat(`${absDir}/${file.name}`);
        entries.push({ kind: 'file', name: file.name, path, size: stat.size, modifiedAt: stat.modifiedAt });
      }
    };
    await walk(root, []);
    return entries;
  }

  async stat(path: string): Promise<TreeEntry> {
    const parsed = parseTreePath(path);
    if (parsed.segments.length === 0) throw new Error('the root is not an entry');
    const parentListing = await this.listingOf(parentSegments(parsed.segments));
    const name = lastSegment(parsed.segments);
    const child = parentListing.find((c) => c.name === name);
    if (!child) throw new Error(`no such entry: ${parsed.normalized}`);
    if (child.kind === 'dir') {
      return { kind: 'folder', name, path: parsed.normalized, size: 0, modifiedAt: 0 };
    }
    const stat = await this.adapter.stat(this.abs(parsed.normalized));
    return { kind: 'file', name, path: parsed.normalized, size: stat.size, modifiedAt: stat.modifiedAt };
  }

  async createFile(path: string, content: string): Promise<TreeEntry> {
    const parsed = this.requireNonRoot(path, 'createFile');
    const parent = parentSegments(parsed.segments);
    if (!(await this.isDir(parent))) {
      throw new Error(`parent folder does not exist: ${parent.join('/') || '(root)'}`);
    }
    await this.assertFree(parsed.segments);
    await this.verify(parsed.normalized);
    await this.adapter.writeTextFile(this.abs(parsed.normalized), content);
    const stat = await this.adapter.stat(this.abs(parsed.normalized));
    return { kind: 'file', name: lastSegment(parsed.segments), path: parsed.normalized, size: stat.size, modifiedAt: stat.modifiedAt };
  }

  async createFolder(path: string): Promise<TreeEntry> {
    const parsed = this.requireNonRoot(path, 'createFolder');
    await this.verify(parsed.normalized);
    await this.adapter.createDir(this.abs(parsed.normalized));
    return { kind: 'folder', name: lastSegment(parsed.segments), path: parsed.normalized, size: 0, modifiedAt: 0 };
  }

  async renamePath(path: string, newName: string): Promise<TreeEntry> {
    const parsed = parseTreePath(path);
    const renamed = parseTreePath(newName, 'new name');
    if (parsed.segments.length === 0) throw new Error('renamePath: the root is not an entry');
    if (renamed.segments.length !== 1) {
      throw new Error('new name must be a single path segment (use movePath to change folders)');
    }
    const parent = parentSegments(parsed.segments);
    const source = await this.requireEntry(parsed.segments);
    const targetSegments = [...parent, renamed.segments[0] as string];
    await this.assertFree(targetSegments);
    const targetPath = targetSegments.join('/');
    await this.verify(targetPath);
    await this.adapter.renamePath(this.abs(parsed.normalized), this.abs(targetPath));
    return await this.entryAfter(source.kind, targetSegments);
  }

  async movePath(from: string, toDir: string): Promise<TreeEntry> {    const source = parseTreePath(from);
    const destination = parseTreePath(toDir, 'to dir');
    if (source.segments.length === 0) throw new Error('movePath: the root is not an entry');
    if (isSelfOrDescendant(destination.normalized, source.normalized)) {
      throw new Error(`cannot move ${source.normalized} into itself or a descendant`);
    }
    const sourceEntry = await this.requireEntry(source.segments);
    if (destination.segments.length > 0 && !(await this.isDir(destination.segments))) {
      throw new Error(`${destination.normalized || 'the root'} is not a folder`);
    }
    const targetSegments = [...destination.segments, lastSegment(source.segments)];
    await this.assertFree(targetSegments);
    const targetPath = targetSegments.join('/');
    await this.verify(targetPath);
    await this.adapter.renamePath(this.abs(source.normalized), this.abs(targetPath));
    return await this.entryAfter(sourceEntry.kind, targetSegments);
  }

  async duplicatePath(path: string): Promise<TreeEntry> {
    const parsed = this.requireNonRoot(path, 'duplicatePath');
    const source = await this.requireEntry(parsed.segments);
    if (source.kind === 'symlink') {
      // Fail closed: copying a link either duplicates the link or reads
      // through it; the walk refuses both (TM-006).
      throw new Error(`refusing to duplicate a symlink: ${parsed.normalized}`);
    }
    const parent = parentSegments(parsed.segments);
    const siblings = (await this.listingOf(parent)).map((c) => c.name);
    const copyName = freeVariantName(lastSegment(parsed.segments), siblings);
    const targetSegments = [...parent, copyName];
    const targetPath = targetSegments.join('/');
    await this.verify(targetPath);
    if (source.kind === 'dir') {
      await this.adapter.copyDir(this.abs(parsed.normalized), this.abs(targetPath));
    } else {
      await this.adapter.copyFile(this.abs(parsed.normalized), this.abs(targetPath));
    }
    const stat = await this.adapter.stat(this.abs(targetPath));
    return { kind: source.kind === 'dir' ? 'folder' : 'file', name: copyName, path: targetPath, size: source.kind === 'dir' ? 0 : stat.size, modifiedAt: source.kind === 'dir' ? 0 : stat.modifiedAt };
  }

  async deleteToTrash(path: string): Promise<void> {
    const parsed = parseTreePath(path);
    if (parsed.segments.length === 0) throw new Error('cannot delete the root');
    if (!(await this.adapter.exists(this.abs(parsed.normalized)))) {
      throw new Error(`no such entry: ${parsed.normalized}`);
    }
    await this.verify(parsed.normalized);
    await this.adapter.trash(this.abs(parsed.normalized));
  }

  /**
   * POSIX replace rename for the atomic seam (onemark-76u.5.1, ADR-0035):
   * renames `from` over `to`, replacing an existing target. The OS trash is
   * never touched, so autosave cannot fill it. Both paths are verified
   * first; a refused path leaves the file system untouched.
   */
  async renameReplace(from: string, to: string): Promise<void> {
    const source = parseTreePath(from);
    const target = parseTreePath(to);
    await this.verify(source.normalized);
    await this.verify(target.normalized);
    const replace = this.adapter.renameReplace;
    if (!replace) throw new Error('this adapter does not support a replace rename');
    await replace.call(this.adapter, this.abs(source.normalized), this.abs(target.normalized));
  }

  // --- internals ---

  private requireRoot(): string {
    if (!this.root) throw new Error('no folder open — call openFolder() first');
    return this.root;
  }

  /** Absolute OS path for a relative tree path (the adapter's join rule). */
  private abs(relPath: string): string {
    const root = this.requireRoot();
    return root.endsWith('/') ? root + relPath : `${root}/${relPath}`;
  }

  private requireNonRoot(path: string, op: string) {
    const parsed = parseTreePath(path);
    if (parsed.segments.length === 0) throw new Error(`${op}: the root is not an entry`);
    return parsed;
  }

  /** The shell verify backstop (TM-005/TM-006). Refuses when no root. */
  private async verify(relPath: string): Promise<void> {
    const root = this.requireRoot();
    if (this.adapter.verifyInRootPath) await this.adapter.verifyInRootPath(root, relPath);
  }

  /** The children of `segments`' directory, or [] for the root's listing failure. */
  private async listingOf(segments: readonly string[]): Promise<DirEntry[]> {
    if (segments.length === 0) return this.adapter.readDirEntries(this.requireRoot());
    const abs = this.abs(segments.join('/'));
    try {
      return await this.adapter.readDirEntries(abs);
    } catch {
      throw new Error(`no such folder: ${segments.join('/')}`);
    }
  }

  /** True when `segments` resolves to an existing folder. */
  private async isDir(segments: readonly string[]): Promise<boolean> {
    if (segments.length === 0) return true; // the root
    const parentListing = await this.listingOf(parentSegments(segments));
    const child = parentListing.find((c) => c.name === lastSegment(segments));
    return child?.kind === 'dir';
  }

  /** The entry at `segments`, with its kind; refuses unknown paths. */
  private async requireEntry(segments: readonly string[]): Promise<{ kind: 'file' | 'dir' | 'symlink' }> {
    const parentListing = await this.listingOf(parentSegments(segments));
    const child = parentListing.find((c) => c.name === lastSegment(segments));
    if (!child) throw new Error(`no such entry: ${segments.join('/')}`);
    return { kind: child.kind };
  }

  /**
   * Refuses when anything occupies `segments` — through the adapter's
   * `exists`, which the OS answers case-insensitively on APFS/NTFS, so a
   * case-variant sibling is caught before POSIX rename could replace it.
   */
  private async assertFree(segments: readonly string[]): Promise<void> {
    const target = segments.join('/');
    if (await this.adapter.exists(this.abs(target))) {
      throw new Error(`an entry already exists at ${target}`);
    }
  }

  /** The markdown-only rule for FILE listings (folders always show). */
  private isFileVisible(name: string): boolean {
    return !this.markdownOnly || MD_RE.test(name);
  }

  private async entryAfter(kind: 'file' | 'dir' | 'symlink', segments: readonly string[]): Promise<TreeEntry> {
    const name = lastSegment(segments);
    const path = segments.join('/');
    if (kind === 'dir') return { kind: 'folder', name, path, size: 0, modifiedAt: 0 };
    const stat = await this.adapter.stat(this.abs(path));
    return { kind: 'file', name, path, size: stat.size, modifiedAt: stat.modifiedAt };
  }
}

/** UTF-16 code-unit order: deterministic across machines (no locale). */
const byName = (a: DirEntry, b: DirEntry): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

const byRowName = (a: NativeTreeRow, b: NativeTreeRow): number =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

/**
 * Rebuilds the contract's depth-first order from the native walk's flat rows:
 * per directory, folders first, then files, each group in code-unit order,
 * each folder immediately followed by its subtree. Non-visible files drop
 * out (the same markdown filter the per-directory walk applies).
 */
function orderNativeRows(rows: NativeTreeRow[], visible: (name: string) => boolean): TreeEntry[] {
  const byDir = new Map<string, NativeTreeRow[]>();
  for (const row of rows) {
    const dir = row.path.includes('/') ? row.path.slice(0, row.path.lastIndexOf('/')) : '';
    const bucket = byDir.get(dir);
    if (bucket) bucket.push(row);
    else byDir.set(dir, [row]);
  }
  const out: TreeEntry[] = [];
  const emit = (dir: string): void => {
    const children = byDir.get(dir) ?? [];
    const dirs = children.filter((r) => r.kind === 'dir').sort(byRowName);
    const files = children
      .filter((r) => r.kind !== 'dir' && visible(r.name))
      .sort(byRowName);
    for (const row of dirs) {
      out.push({ kind: 'folder', name: row.name, path: row.path, size: 0, modifiedAt: 0 });
      emit(row.path);
    }
    for (const row of files) {
      out.push({ kind: 'file', name: row.name, path: row.path, size: row.size, modifiedAt: row.modifiedAtMs });
    }
  };
  emit('');
  return out;
}

/** First free `base (2).ext`-style variant of `name` among the sibling names. */
function freeVariantName(name: string, siblings: readonly string[]): string {
  const taken = new Set(siblings);
  const dot = name.lastIndexOf('.');
  const hasExt = dot > 0; // dotfiles ('.hidden') have no extension to keep
  const base = hasExt ? name.slice(0, dot) : name;
  const ext = hasExt ? name.slice(dot) : '';
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})${ext}`;
    if (!taken.has(candidate)) return candidate;
  }
}
