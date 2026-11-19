import type { Workspace, WorkspaceRoot, WorkspaceStore } from './workspace.js';
import {
  assertWorkspaceName,
  compareMostRecentFirst,
  newWorkspaceId,
  sameWorkspaceRoot,
} from './workspace.js';

/**
 * The web WorkspaceStore (onemark-g61.2): the workspace list persists in
 * IndexedDB — app data outside localStorage, per the bead. One database, one
 * object store keyed by the workspace id.
 *
 * The IDB surface below is the minimal structural view we use, following the
 * OPFS-handle discipline: real browser objects satisfy these interfaces, and
 * tests inject `test/fake-idb.ts`, so the full contract runs outside a
 * browser. Call sites pass the real `indexedDB` global as the factory.
 */

/**
 * Structural event-handler type. `any` (not `unknown`) is deliberate: real
 * DOM handlers take a specific event type, and the alias must accept them
 * without casts while also accepting zero-arg arrows. Nothing here reads the
 * event.
 */
export type IdbEventHandler = ((event: any) => void) | null;

export interface IdbRequest {
  result: unknown;
  error: unknown;
  onsuccess: IdbEventHandler;
  onerror: IdbEventHandler;
}

export interface IdbOpenDbRequest extends IdbRequest {
  onupgradeneeded: IdbEventHandler;
  result: IdbDatabase | undefined;
}

export interface IdbObjectStore {
  get(key: string): IdbRequest;
  getAll(): IdbRequest;
  put(value: unknown): IdbRequest;
  delete(key: string): IdbRequest;
}

export interface IdbTransaction {
  objectStore(name: string): IdbObjectStore;
  error: unknown;
  oncomplete: IdbEventHandler;
  onerror: IdbEventHandler;
  onabort: IdbEventHandler;
  /** Real IDBRequest-style abort; fakes may omit it. */
  abort?(): void;
}

export interface IdbDatabase {
  version: number;
  objectStoreNames: { contains(name: string): boolean };
  createObjectStore(name: string, options?: { keyPath?: string }): IdbObjectStore;
  transaction(name: string, mode: 'readonly' | 'readwrite'): IdbTransaction;
  close(): void;
}

export interface IdbFactory {
  open(name: string, version?: number): IdbOpenDbRequest;
}

// Compile-time proof that the browser's own indexedDB factory satisfies the
// structural interface (the tests only ever inject the fake).
type IsAssignable<A, B> = A extends B ? true : never;
type _BrowserIndexedDbFitsInterface = IsAssignable<IDBFactory, IdbFactory>;

export const WORKSPACE_DB_NAME = 'onemark-workspaces';
export const WORKSPACE_SCHEMA_VERSION = 1;
const WORKSPACE_OBJECT_STORE = 'workspaces';

/**
 * Reads and writes run one at a time through `run`, each inside its own
 * transaction. Concurrency across tabs is out of scope here (single Notes
 * window); a sync layer would add the merge discipline, not this store.
 */
export class IdbWorkspaceStore implements WorkspaceStore {
  private constructor(private readonly db: IdbDatabase) {}

  /** Opens the database, creating the object store on a fresh install. */
  static async open(factory: IdbFactory, name: string = WORKSPACE_DB_NAME): Promise<IdbWorkspaceStore> {
    return new IdbWorkspaceStore(await openDatabase(factory, name));
  }

  async list(): Promise<Workspace[]> {
    return this.run('readonly', async (store) => {
      const rows = (await request(store.getAll())) as Workspace[];
      return rows.sort(compareMostRecentFirst);
    });
  }

  async get(id: string): Promise<Workspace | undefined> {
    return this.run('readonly', async (store) => {
      return (await request(store.get(id))) as Workspace | undefined;
    });
  }

  async add(input: { name: string; root: WorkspaceRoot }): Promise<Workspace> {
    const name = assertWorkspaceName(input.name, 'name');
    return this.run('readwrite', async (store) => {
      const rows = (await request(store.getAll())) as Workspace[];
      if (rows.some((ws) => sameWorkspaceRoot(ws.root, input.root))) {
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
      await request(store.put(cloneWorkspace(ws)));
      return cloneWorkspace(ws);
    });
  }

  async rename(id: string, newName: string): Promise<Workspace> {
    const name = assertWorkspaceName(newName, 'new name');
    return this.run('readwrite', async (store) => {
      const ws = (await request(store.get(id))) as Workspace | undefined;
      if (!ws) throw new Error(`no such workspace: ${id}`);
      const updated: Workspace = { ...ws, name };
      await request(store.put(cloneWorkspace(updated)));
      return cloneWorkspace(updated);
    });
  }

  async markOpened(id: string): Promise<Workspace> {
    return this.run('readwrite', async (store) => {
      const rows = (await request(store.getAll())) as Workspace[];
      const ws = rows.find((row) => row.id === id);
      if (!ws) throw new Error(`no such workspace: ${id}`);
      // Strictly ahead of every other workspace, even in the same millisecond:
      // exceed the clock AND the highest stored value.
      let ceiling = ws.lastOpenedAt;
      for (const other of rows) {
        if (other.lastOpenedAt > ceiling) ceiling = other.lastOpenedAt;
      }
      const updated: Workspace = { ...ws, lastOpenedAt: Math.max(Date.now(), ceiling + 1) };
      await request(store.put(cloneWorkspace(updated)));
      return cloneWorkspace(updated);
    });
  }

  async remove(id: string): Promise<void> {
    return this.run('readwrite', async (store) => {
      const ws = (await request(store.get(id))) as Workspace | undefined;
      if (!ws) throw new Error(`no such workspace: ${id}`);
      await request(store.delete(id));
    });
  }

  private async run<T>(mode: 'readonly' | 'readwrite', fn: (store: IdbObjectStore) => Promise<T>): Promise<T> {
    const tx = this.db.transaction(WORKSPACE_OBJECT_STORE, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(asError(tx.error, 'IndexedDB transaction failed'));
      tx.onabort = () => reject(asError(tx.error, 'IndexedDB transaction aborted'));
    });
    let result: T;
    try {
      result = await fn(tx.objectStore(WORKSPACE_OBJECT_STORE));
    } catch (error) {
      try {
        tx.abort?.();
      } catch {
        // The transaction already finished; the original error is what matters.
      }
      await done.catch(() => undefined);
      throw error;
    }
    await done;
    return result;
  }
}

/**
 * Opens one app-data database, creating the object store on a fresh install.
 * Shared by the workspace store (g61.2) and the library store (g61.3); both
 * key rows by an `id` string. Defaults keep the workspace-store behaviour.
 */
export async function openDatabase(
  factory: IdbFactory,
  name: string,
  version: number = WORKSPACE_SCHEMA_VERSION,
  objectStore: string = WORKSPACE_OBJECT_STORE,
): Promise<IdbDatabase> {
  return new Promise<IdbDatabase>((resolve, reject) => {
    const request = factory.open(name, version);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (db && !db.objectStoreNames.contains(objectStore)) {
        db.createObjectStore(objectStore, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      if (request.result) resolve(request.result);
      else reject(new Error('indexedDB.open succeeded without a database'));
    };
    request.onerror = () => reject(asError(request.error, 'indexedDB.open failed'));
  });
}

export function request<T>(r: IdbRequest): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result as T);
    r.onerror = () => reject(asError(r.error, 'IndexedDB request failed'));
  });
}

function asError(value: unknown, fallback: string): Error {
  return value instanceof Error ? value : new Error(fallback);
}

/** Mirror real IDB, which structured-clones values on write: fresh records in and out. */
function cloneWorkspace(ws: Workspace): Workspace {
  return { ...ws, root: { ...ws.root } };
}
