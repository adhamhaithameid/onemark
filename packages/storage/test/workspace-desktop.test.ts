import { describe, expect, it } from 'vitest';
import { workspaceStoreContract, type WorkspaceStoreFixture } from './workspace-contract.js';
import { DesktopWorkspaceStore, newWorkspaceId, type DesktopStoreBackend } from '../src/index.js';

/**
 * The desktop WorkspaceStore (onemark-o26) over a fake app-data file. The
 * real backend is the Tauri `appdata_read`/`appdata_write` commands (JSON in
 * the app-data dir); the store only needs the two-file seam, so the whole
 * contract — including the relaunch acceptance — runs outside a browser.
 */

/** In-memory stand-in for the app-data JSON file. */
function fakeBackend() {
  const files = new Map<string, string>();
  const backend: DesktopStoreBackend = {
    readFile: async (name) => files.get(name) ?? null,
    writeFile: async (name, contents) => {
      files.set(name, contents);
    },
  };
  return {
    backend,
    /** The raw JSON, for the serialization assertions. */
    raw: (name: string): string | undefined => files.get(name),
    has: (name: string): boolean => files.has(name),
  };
}

const FILE = 'workspaces.json';

workspaceStoreContract('desktop (fake app-data file)', async () => {
  const fake = fakeBackend();
  const make = (): Promise<DesktopWorkspaceStore> => Promise.resolve(new DesktopWorkspaceStore(fake.backend));
  const fixture: WorkspaceStoreFixture = { store: await make(), reopen: make };
  return fixture;
});

describe('DesktopWorkspaceStore specifics', () => {
  it('persists the workspace list as one versioned JSON document', async () => {
    const fake = fakeBackend();
    const store = new DesktopWorkspaceStore(fake.backend);
    const ws = await store.add({ name: 'Notes', root: { provider: 'folder', handle: '/tmp/n' } });
    const document = JSON.parse(fake.raw(FILE) as string) as {
      version: number;
      workspaces: Array<{ id: string; name: string; root: { provider: string; handle: string }; addedAt: number; lastOpenedAt: number }>;
    };
    expect(document.version).toBe(1);
    expect(document.workspaces).toHaveLength(1);
    const row = document.workspaces[0] as {
      id: string;
      name: string;
      root: { provider: string; handle: string };
      addedAt: number;
      lastOpenedAt: number;
    };
    expect(row.id).toBe(ws.id);
    expect(row.name).toBe('Notes');
    expect(row.root).toEqual({ provider: 'folder', handle: '/tmp/n' });
    expect(row.addedAt).toBeGreaterThan(0);
    expect(row.lastOpenedAt).toBeGreaterThan(0);
  });

  it('survives a relaunch over the same backing file, including removals', async () => {
    const fake = fakeBackend();
    const first = new DesktopWorkspaceStore(fake.backend);
    const a = await first.add({ name: 'A', root: { provider: 'folder', handle: '/a' } });
    const b = await first.add({ name: 'B', root: { provider: 'folder', handle: '/b' } });
    await first.remove(a.id);

    const second = new DesktopWorkspaceStore(fake.backend);
    expect((await second.list()).map((ws) => ws.id)).toEqual([b.id]);
    await expect(second.add({ name: 'A2', root: { provider: 'folder', handle: '/a' } })).resolves.toBeTruthy();
    expect((await second.get(b.id))?.name).toBe('B');
  });

  it('starts fresh when the file does not exist yet', async () => {
    const fake = fakeBackend();
    const store = new DesktopWorkspaceStore(fake.backend);
    expect(await store.list()).toEqual([]);
    expect(fake.has(FILE)).toBe(false); // no file written until the first mutation
  });

  it('fails loudly on a corrupted document instead of silently resetting it', async () => {
    const fake = fakeBackend();
    fake.backend.writeFile(FILE, '{ not json');
    const store = new DesktopWorkspaceStore(fake.backend);
    await expect(store.list()).rejects.toThrow(/corrupt|parse/i);
  });

  it('rejects an unknown document version instead of guessing', async () => {
    const fake = fakeBackend();
    const future = JSON.stringify({ version: 99, workspaces: [] });
    fake.backend.writeFile(FILE, future);
    const store = new DesktopWorkspaceStore(fake.backend);
    await expect(store.list()).rejects.toThrow(/version/i);
  });

  it('keeps ids unique across a relaunch even when the clock stands still', async () => {
    const fake = fakeBackend();
    const first = new DesktopWorkspaceStore(fake.backend);
    const a = await first.add({ name: 'A', root: { provider: 'folder', handle: '/a' } });
    const second = new DesktopWorkspaceStore(fake.backend);
    const b = await second.add({ name: 'B', root: { provider: 'folder', handle: '/b' } });
    expect(a.id).not.toBe(b.id);
    expect(typeof newWorkspaceId()).toBe('string');
  });
});
