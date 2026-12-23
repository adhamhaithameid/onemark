import type {
  IdbDatabase,
  IdbEventHandler,
  IdbFactory,
  IdbObjectStore,
  IdbOpenDbRequest,
  IdbRequest,
  IdbTransaction,
} from '../src/index.js';

/**
 * A single-file IndexedDB test double covering exactly the subset
 * `IdbWorkspaceStore` uses (the same discipline as the OPFS handles: real
 * browser objects satisfy the structural interface; fakes let the contract
 * run outside a browser).
 *
 * Timing mirrors real IDB where the adapter can observe it: request success
 * and error callbacks run in microtasks, and a transaction completes one
 * macrotask after its last request, so an adapter that awaits every request
 * before awaiting the transaction never sees an uncommitted write. Values are
 * structured-cloned on write and on read, like real IndexedDB.
 */

class FakeRequest implements IdbRequest {
  result: unknown = undefined;
  error: unknown = null;
  onsuccess: IdbEventHandler = null;
  onerror: IdbEventHandler = null;

  settle(result: unknown, failure: unknown = null): void {
    queueMicrotask(() => {
      if (failure !== null) {
        this.error = failure;
        this.onerror?.(null as never);
        return;
      }
      this.result = result;
      this.onsuccess?.(null as never);
    });
  }
}

class FakeObjectStore implements IdbObjectStore {
  constructor(
    private readonly data: Map<string, unknown>,
    private readonly tx: FakeTransaction,
    private readonly keyPath: string,
  ) {}

  get(key: string): IdbRequest {
    const request = new FakeRequest();
    this.tx.operationStarted();
    request.settle(structuredClone(this.data.get(key)));
    return request;
  }

  getAll(): IdbRequest {
    const request = new FakeRequest();
    this.tx.operationStarted();
    request.settle([...this.data.values()].map((value) => structuredClone(value)));
    return request;
  }

  put(value: unknown): IdbRequest {
    const key = (value as Record<string, unknown>)[this.keyPath];
    if (typeof key !== 'string' || key === '') {
      const request = new FakeRequest();
      this.tx.operationStarted();
      request.settle(undefined, new Error(`DataError: keyPath ${this.keyPath} did not yield a key`));
      return request;
    }
    this.data.set(key, structuredClone(value));
    const request = new FakeRequest();
    this.tx.operationStarted();
    request.settle(key);
    return request;
  }

  delete(key: string): IdbRequest {
    this.data.delete(key);
    const request = new FakeRequest();
    this.tx.operationStarted();
    request.settle(undefined);
    return request;
  }
}

class FakeTransaction implements IdbTransaction {
  oncomplete: IdbEventHandler = null;
  onerror: IdbEventHandler = null;
  onabort: IdbEventHandler = null;
  error: unknown = null;
  private commitScheduled = false;

  constructor(private readonly stores: Map<string, Map<string, unknown>>) {
    // Real IDB auto-commits a transaction that returns to the event loop with
    // no pending requests. Requests settle in microtasks, so an adapter that
    // issues them synchronously always wins this race; a zero-request
    // transaction commits here (the library store's no-op surgeries do this).
    setTimeout(() => {
      if (this.commitScheduled) return;
      this.commitScheduled = true;
      this.oncomplete?.(null as never);
    }, 0);
  }

  objectStore(name: string): IdbObjectStore {
    const data = this.stores.get(name);
    if (!data) throw new Error(`NotFoundError: no such object store: ${name}`);
    return new FakeObjectStore(data, this, 'id');
  }

  abort(): void {
    if (this.commitScheduled) return;
    this.commitScheduled = true;
    setTimeout(() => this.onabort?.(null as never), 0);
  }

  /** Real IDB auto-commits when control returns with no pending requests. */
  operationStarted(): void {
    if (this.commitScheduled) return;
    this.commitScheduled = true;
    setTimeout(() => this.oncomplete?.(null as never), 0);
  }
}

class FakeDatabase implements IdbDatabase {
  version: number;
  private readonly stores = new Map<string, Map<string, unknown>>();
  private closed = false;

  constructor(version: number) {
    this.version = version;
  }

  readonly objectStoreNames = {
    contains: (name: string): boolean => this.stores.has(name),
  };

  createObjectStore(name: string, options?: { keyPath?: string }): IdbObjectStore {
    if (options?.keyPath !== 'id') throw new Error(`fake supports keyPath 'id' only, got ${String(options?.keyPath)}`);
    if (this.stores.has(name)) throw new Error(`ConstraintError: store already exists: ${name}`);
    const data = new Map<string, unknown>();
    this.stores.set(name, data);
    return new FakeObjectStore(data, new FakeTransaction(this.stores), 'id');
  }

  transaction(name: string, _mode: 'readonly' | 'readwrite'): IdbTransaction {
    if (this.closed) throw new Error('InvalidStateError: database is closed');
    if (!this.stores.has(name)) throw new Error(`NotFoundError: no such object store: ${name}`);
    return new FakeTransaction(this.stores);
  }

  close(): void {
    this.closed = true;
  }
}

/** The `open` result: same timing as FakeRequest, plus the upgrade callback. */
class FakeOpenRequest extends FakeRequest implements IdbOpenDbRequest {
  onupgradeneeded: IdbEventHandler = null;
  declare result: IdbDatabase | undefined;
}

/**
 * The fake `indexedDB` global. Opens databases in microtasks; an upgrade
 * (first open, or a higher version) fires `onupgradeneeded` before
 * `onsuccess`, like real IDB.
 */
export class FakeIdbFactory implements IdbFactory {
  private readonly databases = new Map<string, FakeDatabase>();
  private failNext = false;

  /** Makes the next `open` fail, to exercise the adapter's error path. */
  failNextOpen(): void {
    this.failNext = true;
  }

  databaseVersion(name: string): number {
    return this.databases.get(name)?.version ?? 0;
  }

  hasObjectStore(database: string, store: string): boolean {
    return this.databases.get(database)?.objectStoreNames.contains(store) ?? false;
  }

  open(name: string, version = 1): IdbOpenDbRequest {
    const request = new FakeOpenRequest();
    queueMicrotask(() => {
      if (this.failNext) {
        this.failNext = false;
        request.settle(undefined, new Error('injected open failure'));
        return;
      }
      let db = this.databases.get(name);
      const needsUpgrade = !db || version > db.version;
      if (!db) {
        db = new FakeDatabase(version);
        this.databases.set(name, db);
      } else if (needsUpgrade) {
        db.version = version;
      }
      if (needsUpgrade) {
        // Real IDB exposes the (freshly created) database on the request
        // during onupgradeneeded — createObjectStore needs it.
        request.result = db;
        request.onupgradeneeded?.(null as never);
      }
      queueMicrotask(() => {
        request.result = db;
        request.onsuccess?.(null as never);
      });
    });
    return request;
  }
}
