import { describe, expect, it } from 'vitest';
import {
  DesktopWorkspaceStore,
  InMemoryWorkspaceStore,
  IdbWorkspaceStore,
  WORKSPACE_DB_NAME,
  WORKSPACE_SCHEMA_VERSION,
} from '../src/index.js';
import { FakeIdbFactory } from './fake-idb.js';
import { workspaceStoreContract } from './workspace-contract.js';

// The in-memory double: reference semantics, no persistence by design, so it
// has no reopen fixture.
workspaceStoreContract('in-memory double', async () => ({ store: new InMemoryWorkspaceStore() }));

// The IndexedDB adapter over the single-file fake: full contract, plus the
// relaunch fixtures.
workspaceStoreContract('IndexedDB adapter', async () => {
  const factory = new FakeIdbFactory();
  return {
    store: await IdbWorkspaceStore.open(factory),
    reopen: () => IdbWorkspaceStore.open(factory),
  };
});

describe('IdbWorkspaceStore specifics', () => {
  it('opens a fresh database at the schema version and creates the object store', async () => {
    const factory = new FakeIdbFactory();
    const store = await IdbWorkspaceStore.open(factory);
    expect(factory.databaseVersion(WORKSPACE_DB_NAME)).toBe(WORKSPACE_SCHEMA_VERSION);
    expect(factory.hasObjectStore(WORKSPACE_DB_NAME, 'workspaces')).toBe(true);
    expect((await store.list()).length).toBe(0);
  });

  it('reopening an existing database keeps the version and does not recreate the store', async () => {
    const factory = new FakeIdbFactory();
    const first = await IdbWorkspaceStore.open(factory);
    await first.add({ name: 'A', root: { provider: 'opfs', handle: 'a' } });
    const second = await IdbWorkspaceStore.open(factory);
    expect(factory.databaseVersion(WORKSPACE_DB_NAME)).toBe(WORKSPACE_SCHEMA_VERSION);
    expect((await second.list()).map((ws) => ws.name)).toEqual(['A']);
  });

  it('rejects a factory whose open fails', async () => {
    const factory = new FakeIdbFactory();
    factory.failNextOpen();
    await expect(IdbWorkspaceStore.open(factory)).rejects.toThrow();
  });
});

describe('DesktopWorkspaceStore stub (onemark-o26)', () => {
  it('every method rejects: the desktop adapter is not implemented yet', async () => {
    const store = new DesktopWorkspaceStore();
    await expect(store.list()).rejects.toThrow(/not implemented/);
    await expect(store.get('id')).rejects.toThrow(/not implemented/);
    await expect(
      store.add({ name: 'N', root: { provider: 'folder', handle: '/tmp/n' } }),
    ).rejects.toThrow(/not implemented/);
    await expect(store.rename('id', 'N')).rejects.toThrow(/not implemented/);
    await expect(store.markOpened('id')).rejects.toThrow(/not implemented/);
    await expect(store.remove('id')).rejects.toThrow(/not implemented/);
  });
});
