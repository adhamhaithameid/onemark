import type { Workspace, WorkspaceRoot, WorkspaceStore } from './workspace.js';
import {
  assertWorkspaceName,
  compareMostRecentFirst,
  newWorkspaceId,
  sameWorkspaceRoot,
} from './workspace.js';

/**
 * Desktop WorkspaceStore (onemark-o26): the workspace list persists as one
 * versioned JSON document in the Tauri app-data dir, through the
 * `appdata_read`/`appdata_write` commands (src-tauri). The store depends on
 * the two-method seam below, so the full `workspaceStoreContract` —
 * including the relaunch acceptance — runs against a fake backend outside a
 * browser.
 *
 * Persistence model: every operation reads the document, mutates, and writes
 * it back — one JSON file, one writer (the single Notes window), the same
 * discipline the IDB adapter states. The file is written whole, so a
 * partial write can in principle leave the previous full document or the
 * new one, never a mix inside a row.
 *
 * **Folder roots survive relaunch without re-prompting** through the stored
 * `root.handle` (the absolute folder path for `provider: 'folder'` roots).
 * The desktop builds are not App-Store-sandboxed (threat model A3), so a
 * remembered path stays readable across launches and no bookmark is needed;
 * the sandboxed-App-Store bookmark work (create/resolve
 * security-scoped bookmarks) is out of scope here and tracked on the bead —
 * this store's JSON is where the bookmark bytes will live when that lands.
 */

/** The two-method file seam the store persists through. */
export interface DesktopStoreBackend {
  /** The file's contents, or null when it does not exist. */
  readFile(name: string): Promise<string | null>;
  /** Writes the file whole. */
  writeFile(name: string, contents: string): Promise<void>;
}

export interface DesktopWorkspaceStoreOptions {
  /** File name inside app data. Default `workspaces.json`. */
  name?: string;
}

const DEFAULT_FILE_NAME = 'workspaces.json';
const DOCUMENT_VERSION = 1;

interface StoredDocument {
  version: number;
  workspaces: Workspace[];
}

export class DesktopWorkspaceStore implements WorkspaceStore {
  private readonly backend: DesktopStoreBackend;
  private readonly fileName: string;

  constructor(backend: DesktopStoreBackend, options?: DesktopWorkspaceStoreOptions) {
    this.backend = backend;
    this.fileName = options?.name ?? DEFAULT_FILE_NAME;
  }

  async list(): Promise<Workspace[]> {
    const doc = await this.read();
    return doc.workspaces.map(clone).sort(compareMostRecentFirst);
  }

  async get(id: string): Promise<Workspace | undefined> {
    const doc = await this.read();
    const ws = doc.workspaces.find((row) => row.id === id);
    return ws ? clone(ws) : undefined;
  }

  async add(input: { name: string; root: WorkspaceRoot }): Promise<Workspace> {
    const name = assertWorkspaceName(input.name, 'name');
    const doc = await this.read();
    if (doc.workspaces.some((ws) => sameWorkspaceRoot(ws.root, input.root))) {
      throw new Error(`a workspace for this root already exists (${input.root.provider}, ${input.root.handle})`);
    }
    const now = Date.now();
    const ws: Workspace = {
      id: newWorkspaceId(),
      name,
      root: { ...input.root },
      addedAt: now,
      lastOpenedAt: now,
    };
    doc.workspaces.push(clone(ws));
    await this.write(doc);
    return clone(ws);
  }

  async rename(id: string, newName: string): Promise<Workspace> {
    const name = assertWorkspaceName(newName, 'new name');
    const doc = await this.read();
    const ws = doc.workspaces.find((row) => row.id === id);
    if (!ws) throw new Error(`no such workspace: ${id}`);
    const updated: Workspace = { ...ws, name };
    doc.workspaces.splice(doc.workspaces.indexOf(ws), 1, clone(updated));
    await this.write(doc);
    return clone(updated);
  }

  async markOpened(id: string): Promise<Workspace> {
    const doc = await this.read();
    const ws = doc.workspaces.find((row) => row.id === id);
    if (!ws) throw new Error(`no such workspace: ${id}`);
    // Strictly ahead of every other workspace, even in the same millisecond:
    // exceed the clock AND the highest stored value.
    let ceiling = ws.lastOpenedAt;
    for (const other of doc.workspaces) {
      if (other.lastOpenedAt > ceiling) ceiling = other.lastOpenedAt;
    }
    const updated: Workspace = { ...ws, lastOpenedAt: Math.max(Date.now(), ceiling + 1) };
    doc.workspaces.splice(doc.workspaces.indexOf(ws), 1, clone(updated));
    await this.write(doc);
    return clone(updated);
  }

  async remove(id: string): Promise<void> {
    const doc = await this.read();
    const index = doc.workspaces.findIndex((row) => row.id === id);
    if (index === -1) throw new Error(`no such workspace: ${id}`);
    doc.workspaces.splice(index, 1);
    await this.write(doc);
  }

  // --- internals ---

  /** Reads and validates the document; a missing file is a fresh install. */
  private async read(): Promise<StoredDocument> {
    const raw = await this.backend.readFile(this.fileName);
    if (raw === null) return { version: DOCUMENT_VERSION, workspaces: [] };
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(`workspace document is corrupt (failed to parse ${this.fileName})`);
    }
    const doc = parsed as StoredDocument;
    if (doc.version !== DOCUMENT_VERSION) {
      throw new Error(`workspace document version ${String(doc.version)} is not supported (expected ${DOCUMENT_VERSION})`);
    }
    if (!Array.isArray(doc.workspaces)) {
      throw new Error(`workspace document is corrupt (workspaces is not a list)`);
    }
    return doc;
  }

  private async write(doc: StoredDocument): Promise<void> {
    await this.backend.writeFile(this.fileName, JSON.stringify(doc));
  }
}

/** Fresh records out: mutating a result must never touch the store. */
function clone(ws: Workspace): Workspace {
  return { ...ws, root: { ...ws.root } };
}
