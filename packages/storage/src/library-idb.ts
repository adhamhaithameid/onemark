import type { LibraryEntry, LibraryStoreOptions } from './library.js';
import { LibraryStoreBase, entryKey } from './library.js';
import type { IdbDatabase, IdbFactory, IdbObjectStore } from './workspace-idb.js';
import { openDatabase, request } from './workspace-idb.js';

/**
 * The web LibraryStore (onemark-g61.3): favourites, pins, and recents
 * persist in IndexedDB — app data outside localStorage, the same decision
 * and the same structural-handle discipline as the workspace store
 * (g61.2): real browser objects satisfy the interfaces, tests inject
 * `test/fake-idb.ts`, and the full contract runs outside a browser.
 * Call sites pass the real `indexedDB` global as the factory.
 *
 * One database, one object store (`entries`) keyed by the composite row id
 * `workspaceId + NUL + path` (`entryKey` in library.ts — validated paths
 * never contain NUL). The workspace store keeps its own database, so the
 * two schemas evolve independently.
 */

export const LIBRARY_DB_NAME = 'onemark-library';
export const LIBRARY_SCHEMA_VERSION = 1;
const LIBRARY_OBJECT_STORE = 'entries';

export interface LibraryIdbOptions extends LibraryStoreOptions {
  /** Database name override (tests). Default `onemark-library`. */
  name?: string;
}

export class IdbLibraryStore extends LibraryStoreBase {
  private constructor(
    private readonly db: IdbDatabase,
    options: LibraryStoreOptions,
  ) {
    super(options);
  }

  /** Opens the database, creating the object store on a fresh install. */
  static async open(factory: IdbFactory, options: LibraryIdbOptions = {}): Promise<IdbLibraryStore> {
    const db = await openDatabase(
      factory,
      options.name ?? LIBRARY_DB_NAME,
      LIBRARY_SCHEMA_VERSION,
      LIBRARY_OBJECT_STORE,
    );
    return new IdbLibraryStore(db, options);
  }

  protected override async allRows(): Promise<LibraryEntry[]> {
    return this.run('readonly', async (store) => {
      const rows = (await request(store.getAll())) as LibraryEntry[];
      return rows.map((row) => ({ ...row }));
    });
  }

  protected override async apply(keysToDelete: string[], rowsToWrite: LibraryEntry[]): Promise<void> {
    await this.run('readwrite', async (store) => {
      for (const key of keysToDelete) {
        await request(store.delete(key));
      }
      for (const row of rowsToWrite) {
        await request(store.put({ ...row, id: entryKey(row.workspaceId, row.path) }));
      }
    });
  }

  /** One transaction per operation; every request is awaited before the commit. */
  private async run<T>(mode: 'readonly' | 'readwrite', fn: (store: IdbObjectStore) => Promise<T>): Promise<T> {
    const tx = this.db.transaction(LIBRARY_OBJECT_STORE, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error instanceof Error ? tx.error : new Error('IndexedDB transaction failed'));
      tx.onabort = () => reject(tx.error instanceof Error ? tx.error : new Error('IndexedDB transaction aborted'));
    });
    let result: T;
    try {
      result = await fn(tx.objectStore(LIBRARY_OBJECT_STORE));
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
