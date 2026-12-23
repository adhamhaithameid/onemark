/**
 * Pins and recents of the Tauri app: one JSON file in app data (ADR-0031).
 * The rules live in `LibraryStoreBase`; this class only loads and saves.
 */
import { LibraryStoreBase, entryKey, type LibraryEntry } from '@onemark/storage';

import { shellInvoke } from './shell-invoke.js';

const FILE = 'markers.json';

export class AppDataLibraryStore extends LibraryStoreBase {
  private rows: Promise<Map<string, LibraryEntry>> | undefined;

  constructor(private readonly invoke = shellInvoke()) {
    super();
  }

  private load(): Promise<Map<string, LibraryEntry>> {
    this.rows ??= this.invoke<string | null>('appdata_read', { name: FILE })
      .then((raw) => (raw ? (JSON.parse(raw) as LibraryEntry[]) : []))
      // A broken file costs the pins, never the app.
      .catch(() => [])
      .then((list) => new Map(list.map((row) => [entryKey(row.workspaceId, row.path), row])));
    return this.rows;
  }

  protected override async allRows(): Promise<LibraryEntry[]> {
    return [...(await this.load()).values()].map((row) => ({ ...row }));
  }

  protected override async apply(keysToDelete: string[], rowsToWrite: LibraryEntry[]): Promise<void> {
    const rows = await this.load();
    for (const key of keysToDelete) rows.delete(key);
    for (const row of rowsToWrite) rows.set(entryKey(row.workspaceId, row.path), { ...row });
    await this.invoke('appdata_write', { name: FILE, contents: JSON.stringify([...rows.values()]) });
  }
}
