/**
 * Local mirror of the StorageProvider v2 tree contract (onemark-g61.1, kept
 * on the storage-v2 branch until it merges). Structural only — the component
 * in `tree-view.ts` programs against these shapes, and `tree-fake.ts` is the
 * in-memory adapter the component's tests and demos run on. When the real
 * package lands, these types become re-exports and nothing above changes.
 */

export interface TreeEntry {
  kind: 'file' | 'folder';
  /** Single NFC path segment. */
  name: string;
  /** Slash-separated path from the provider root; no leading/trailing slash. */
  path: string;
  /** Provider-reported size; 0 for folders. */
  size: number;
  /** Epoch milliseconds of the last write; 0 for folders. */
  modifiedAt: number;
}

export interface TreeStorageCapabilities {
  canOpenFolder: boolean;
  canWrite: boolean;
  canWatch: boolean;
  /** `deleteToTrash` moves to the OS trash; false means deletes are permanent. */
  canTrash: boolean;
}

export interface TreeStorageProvider {
  readonly capabilities: TreeStorageCapabilities;

  /** The whole tree in one deterministic walk: depth-first, folders before files. */
  listTree(): Promise<TreeEntry[]>;
  stat(path: string): Promise<TreeEntry>;
  createFile(path: string, content: string): Promise<TreeEntry>;
  /** mkdir -p; idempotent when the folder exists. */
  createFolder(path: string): Promise<TreeEntry>;
  renamePath(path: string, newName: string): Promise<TreeEntry>;
  movePath(from: string, toDir: string): Promise<TreeEntry>;
  /** Copy under the same parent as the first free `name (2).ext`-style variant. */
  duplicatePath(path: string): Promise<TreeEntry>;
  /** Trash (canTrash) or permanent delete; folders delete their subtree. */
  deleteToTrash(path: string): Promise<void>;

  /** v1 surface the tree UI still needs for opening files (flat, newest first). */
  list(): Promise<TreeEntry[]>;
  read(ref: TreeEntry): Promise<string>;
}
