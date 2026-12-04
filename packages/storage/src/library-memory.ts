import type { LibraryEntry, LibraryStoreOptions } from './library.js';
import { LibraryStoreBase, entryKey } from './library.js';

/**
 * In-memory LibraryStore (onemark-g61.3): the UI test double. Nothing here
 * persists by design — a "relaunch" is a new instance with an empty store,
 * which is exactly why the contract's reopen tests skip it and why the
 * IndexedDB adapter exists.
 */
export class InMemoryLibraryStore extends LibraryStoreBase {
  private readonly rows = new Map<string, LibraryEntry>();

  constructor(options?: LibraryStoreOptions) {
    super(options);
  }

  protected override async allRows(): Promise<LibraryEntry[]> {
    return [...this.rows.values()];
  }

  protected override async apply(keysToDelete: string[], rowsToWrite: LibraryEntry[]): Promise<void> {
    // One synchronous step: the whole mutation lands or none of it does.
    for (const key of keysToDelete) this.rows.delete(key);
    for (const row of rowsToWrite) this.rows.set(entryKey(row.workspaceId, row.path), { ...row });
  }
}
