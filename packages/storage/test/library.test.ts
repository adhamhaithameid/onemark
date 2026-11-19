import { describe, expect, it } from 'vitest';
import { libraryStoreContract, type LibraryStoreFixture } from './library-contract.js';
import { FakeIdbFactory } from './fake-idb.js';
import {
  DEFAULT_RECENT_LIMIT,
  IdbLibraryStore,
  InMemoryLibraryStore,
  LIBRARY_DB_NAME,
  LIBRARY_SCHEMA_VERSION,
} from '../src/index.js';

/**
 * The in-memory double: reference semantics, no relaunch (nothing persists).
 */
libraryStoreContract('memory', async () => {
  return { store: new InMemoryLibraryStore({ recentLimit: 5 }) };
});

/**
 * The IndexedDB web adapter: same contract, plus the relaunch acceptance
 * driven by a fresh store over the surviving fake factory.
 */
libraryStoreContract('IndexedDB', async () => {
  const factory = new FakeIdbFactory();
  const make = (): Promise<IdbLibraryStore> => IdbLibraryStore.open(factory, { recentLimit: 5 });
  const fixture: LibraryStoreFixture = { store: await make(), reopen: make };
  return fixture;
});

describe('IdbLibraryStore specifics', () => {
  it('opens its own database and creates the object store on a fresh install', async () => {
    const factory = new FakeIdbFactory();
    await IdbLibraryStore.open(factory);
    expect(factory.databaseVersion(LIBRARY_DB_NAME)).toBe(LIBRARY_SCHEMA_VERSION);
    expect(factory.hasObjectStore(LIBRARY_DB_NAME, 'entries')).toBe(true);
    expect(factory.databaseVersion('onemark-workspaces')).toBe(0); // independent of the workspace store
  });

  it('propagates an open failure', async () => {
    const factory = new FakeIdbFactory();
    factory.failNextOpen();
    await expect(IdbLibraryStore.open(factory)).rejects.toThrow(/injected open failure/);
  });

  it('survives a relaunch through a fresh store over the same factory', async () => {
    const factory = new FakeIdbFactory();
    const first = await IdbLibraryStore.open(factory);
    const entry = await first.addFavourite('ws-a', 'persist.md');

    const second = await IdbLibraryStore.open(factory);
    const restored = await second.get('ws-a', 'persist.md');
    expect(restored?.favouritedAt).toBe(entry.favouritedAt);
  });
});

describe('InMemoryLibraryStore specifics', () => {
  it('defaults to the shared recent limit', () => {
    expect(DEFAULT_RECENT_LIMIT).toBe(50);
    expect(new InMemoryLibraryStore()).toBeDefined();
  });

  it('keeps recents beyond the read-time cap without pruning them', async () => {
    const store = new InMemoryLibraryStore({ recentLimit: 50 });
    for (let i = 0; i < 7; i++) {
      await store.markOpened('ws-a', `f${i}.md`);
    }
    // Default limit not reached: all seven stay stored.
    expect(await store.listRecent('ws-a')).toHaveLength(7);
    expect((await store.listRecent('ws-a', 2)).map((e) => e.path)).toEqual(['f6.md', 'f5.md']);
  });

  it('keeps same-millisecond opens strictly ordered (never ties)', async () => {
    const store = new InMemoryLibraryStore();
    await store.markOpened('ws-a', 'z.md');
    await store.markOpened('ws-a', 'a.md'); // same millisecond as the first open
    expect((await store.listRecent('ws-a')).map((e) => e.path)).toEqual(['a.md', 'z.md']);
  });
});
