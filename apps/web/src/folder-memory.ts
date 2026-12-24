/**
 * The folders that the user opened in the browser. A browser keeps the handle
 * of a folder in IndexedDB, but asks again before the page may use it; that
 * question needs a click, unless the user allowed the folder for good.
 */
type Mode = { mode: 'readwrite' };
type Permission = 'granted' | 'denied' | 'prompt';

/** The part of `FileSystemDirectoryHandle` that this needs. */
export interface FolderHandle {
  readonly name: string;
  isSameEntry(other: FolderHandle): Promise<boolean>;
  queryPermission?(mode: Mode): Promise<Permission>;
  requestPermission?(mode: Mode): Promise<Permission>;
}

export interface FolderStore<H> {
  load(): Promise<H[]>;
  save(folders: H[]): Promise<void>;
}

const MAX_FOLDERS = 5;
const MODE: Mode = { mode: 'readwrite' };

export interface FolderMemory<H> {
  /** The last opened folder first. */
  folders(): readonly H[];
  remember(folder: H): Promise<void>;
  /** The folder of the last visit, when the browser lets the page use it now. */
  reopen(): Promise<H | undefined>;
  /** Asks the user; call it from a click. */
  allow(folder: H): Promise<boolean>;
  /** The user went back to the notes of the browser. */
  leave(): Promise<void>;
}

/** `kv` knows if the last visit ended in a folder. A store that fails costs the memory only. */
export async function createFolderMemory<H extends FolderHandle>(
  store: FolderStore<H>,
  kv: { getItem(key: string): string | null; setItem(key: string, value: string): void },
): Promise<FolderMemory<H>> {
  const key = 'onemark.in-folder';
  // Chromium crashes in a private window when it reads a stored folder. This
  // mark is still there after a crash, and then the list is not read again.
  const reading = 'onemark.reading-folders';
  const hasCrashed = kv.getItem(reading) === 'yes';
  kv.setItem(reading, 'yes');
  let folders = hasCrashed ? [] : await store.load().catch((): H[] => []);
  if (hasCrashed) await store.save([]).catch(() => undefined);
  kv.setItem(reading, 'no');
  return {
    folders: () => folders,
    async remember(folder) {
      const isOther = await Promise.all(folders.map(async (other) => !(await folder.isSameEntry(other))));
      folders = [folder, ...folders.filter((_, i) => isOther[i])].slice(0, MAX_FOLDERS);
      kv.setItem(key, 'yes');
      await store.save(folders).catch(() => undefined);
    },
    async reopen() {
      const [last] = folders;
      if (!last || kv.getItem(key) !== 'yes') return undefined;
      const state = await Promise.resolve(last.queryPermission?.(MODE)).catch(() => 'denied');
      return state === 'granted' ? last : undefined;
    },
    allow: async (folder) => (await Promise.resolve(folder.requestPermission?.(MODE) ?? 'granted').catch(() => 'denied')) === 'granted',
    async leave() {
      kv.setItem(key, 'no');
    },
  };
}

/** One list in a small database of its own. */
export function createIdbFolderStore<H>(factory: IDBFactory, name = 'onemark-folders'): FolderStore<H> {
  async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(name, 1);
      request.onupgradeneeded = () => void request.result.createObjectStore('folders');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('the folders are not available'));
    });
    try {
      return await new Promise<T>((resolve, reject) => {
        const transaction = db.transaction('folders', mode);
        const request = run(transaction.objectStore('folders'));
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error('the folders were not saved'));
      });
    } finally {
      db.close();
    }
  }
  return {
    load: async () => ((await withStore('readonly', (store) => store.get('list'))) as H[] | undefined) ?? [],
    save: async (folders) => void (await withStore('readwrite', (store) => store.put(folders, 'list'))),
  };
}
