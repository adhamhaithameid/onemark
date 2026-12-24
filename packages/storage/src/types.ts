/**
 * StorageProvider — one of the two interfaces that carry the architecture
 * (tech spec §4, ADR-0007).
 *
 * Scope per the OQ-5 resolution (PRD §12): a **recent-files store**. The UI
 * branches on `capabilities`, never on platform; web gets OPFS, desktop gets
 * folders, both behind this identical surface.
 */

export interface DocumentRef {
  /** Stable identifier within the provider. */
  id: string;
  name: string;
  /** Display path; not necessarily a real filesystem path (OPFS has none). */
  path: string;
  size: number;
  /** Epoch milliseconds of last write. */
  modifiedAt: number;
}

export interface StorageCapabilities {
  /** false on web — Safari has no File System Access API (ADR-0007) */
  canOpenFolder: boolean;
  canWrite: boolean;
  canWatch: boolean;
}

export interface StorageProvider {
  readonly id: 'memory' | 'opfs' | 'folder';
  readonly capabilities: StorageCapabilities;

  /** All documents, newest first. */
  list(): Promise<DocumentRef[]>;
  /** Full content of a document. Rejects for an unknown ref. */
  read(ref: DocumentRef): Promise<string>;
  /**
   * Creates or overwrites a document by name (upsert — recent-files store,
   * OQ-5). Resolves with the (possibly new) ref and the stored content.
   */
  put(input: { name: string; content: string }): Promise<{ ref: DocumentRef }>;
  remove(ref: DocumentRef): Promise<void>;
}

/**
 * One node of the provider tree (onemark-g61.1). `size` and `modifiedAt`
 * carry file data; folders report `size: 0` and `modifiedAt: 0` — the tree
 * view derives nothing from folder metadata.
 */
export interface TreeEntry {
  kind: 'file' | 'folder';
  /** Single NFC path segment. */
  name: string;
  /** Slash-separated path from the provider root; no leading or trailing slash; NFC per segment. */
  path: string;
  /** Provider-reported file size (memory counts UTF-16 units, OPFS/folder report bytes). 0 for folders. */
  size: number;
  /** Epoch milliseconds of the last write. 0 for folders. */
  modifiedAt: number;
}

/**
 * Capabilities that vary per operation (onemark-g61.1). Write-family ops
 * (create/rename/move/duplicate) hang off `canWrite`; `canTrash` is the one
 * operation with a genuinely different semantic per provider — trash-capable
 * providers (the Tauri folder provider on a computer) move to the OS trash,
 * everything else deletes permanently. For those the app keeps a trash of its
 * own in the library (`apps/web/src/trash.ts`).
 */
export interface TreeStorageCapabilities extends StorageCapabilities {
  /** `deleteToTrash` moves to the OS trash; `false` means deletes are permanent. */
  canTrash: boolean;
}

/**
 * The v2 storage surface (onemark-g61.1): a folder tree plus file operations,
 * added on top of the v1 recent-files store. Every path argument is relative
 * to the provider root and is validated segment by segment through
 * `assertSafeFileName` (onemark-g61.8) — traversal, absolute paths, and
 * backslashes cannot reach a provider.
 *
 * Implementors: memory and OPFS implement this today; the Tauri folder
 * provider joins in onemark-g61.4 and must pass the same `treeContract`.
 */
export interface TreeStorageProvider extends StorageProvider {
  readonly capabilities: TreeStorageCapabilities;

  /**
   * The whole tree in one deterministic walk: depth-first, per directory
   * folders before files, each group in UTF-16 code-unit order of `name`.
   * Empty folders appear. The root itself is not an entry.
   *
   * Hidden folders (`.git`, `.obsidian`, `.trash`) and `node_modules` are not
   * in it. With `folder`, the walk starts there and shows everything below.
   */
  listTree(folder?: string): Promise<TreeEntry[]>;

  /** Metadata for one entry. Rejects for an unknown path (the root is not an entry). */
  stat(path: string): Promise<TreeEntry>;

  /**
   * Creates a file with exact content at `path`. The parent folder must exist
   * (create it first with `createFolder`). Rejects if anything already exists
   * at `path`.
   */
  createFile(path: string, content: string): Promise<TreeEntry>;

  /**
   * Creates a folder and any missing parents (mkdir -p). Resolves with the
   * entry when the folder already exists (idempotent). Rejects if a file
   * occupies `path` or any segment along the way.
   */
  createFolder(path: string): Promise<TreeEntry>;

  /**
   * Renames the entry at `path` to `newName` (a single segment) in the same
   * parent folder. Rejects if the source is unknown or the target exists.
   */
  renamePath(path: string, newName: string): Promise<TreeEntry>;

  /**
   * Moves the entry at `from` into the existing folder `toDir`. Rejects if
   * the source is unknown, `toDir` is not a folder, a same-named entry exists
   * there, or `toDir` is the entry itself or one of its descendants.
   */
  movePath(from: string, toDir: string): Promise<TreeEntry>;

  /**
   * Copies the entry at `path` under the same parent. The copy's name is the
   * first free `name (2).ext`-style variant. Folders copy deeply. Rejects for
   * an unknown path.
   */
  duplicatePath(path: string): Promise<TreeEntry>;

  /**
   * Deletes the entry (and, for a folder, its whole subtree). Goes to the OS
   * trash when `capabilities.canTrash`, otherwise deletes permanently.
   * Rejects for an unknown path.
   */
  deleteToTrash(path: string): Promise<void>;

  /**
   * POSIX replace rename for the atomic save seam (onemark-76u.5.1,
   * ADR-0035): renames `from` over `to`, replacing an existing target,
   * without touching the OS trash. Providers that offer it keep overwrite
   * saves trash-free; the seam falls back to trash-then-rename without it.
   */
  renameReplace?(from: string, to: string): Promise<void>;
}
