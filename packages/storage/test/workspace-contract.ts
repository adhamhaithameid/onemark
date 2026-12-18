/**
 * The WorkspaceStore contract (onemark-g61.2) as a runnable suite.
 *
 * The workspace store is app-data persistence for the Notes library: the list
 * of folders the user added as workspaces. It lives outside localStorage by
 * decision (g61.2) — IndexedDB on web, an app-data file on desktop later.
 * Every adapter — the in-memory test double, the IndexedDB adapter, and the
 * desktop store when it exists — must satisfy the same semantics, so the UI
 * can hold one seam and never branch on platform (ADR-0007 style).
 *
 * A fixture supplies the store and, when the backing can survive a new store
 * instance, a `reopen` that hands back a fresh store over the same backing.
 * The reopen-dependent tests (the "relaunch restores workspaces" acceptance
 * from the bead) run only when `reopen` exists.
 */

import { describe, expect, it } from 'vitest';
import type { Workspace, WorkspaceStore } from '../src/index.js';

export interface WorkspaceStoreFixture {
  store: WorkspaceStore;
  /** A fresh store over the same backing storage (the "relaunch"). */
  reopen?: () => Promise<WorkspaceStore>;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function workspaceStoreContract(name: string, make: () => Promise<WorkspaceStoreFixture>): void {
  describe(`workspace store contract: ${name}`, () => {
    it('starts empty', async () => {
      const { store } = await make();
      expect(await store.list()).toEqual([]);
    });

    it('adds a workspace with a store-assigned id and timestamps', async () => {
      const { store } = await make();
      const ws = await store.add({ name: 'Notes', root: { provider: 'opfs', handle: 'notes-dir' } });
      expect(ws.id).toBeTruthy();
      expect(ws.name).toBe('Notes');
      expect(ws.root).toEqual({ provider: 'opfs', handle: 'notes-dir' });
      expect(ws.addedAt).toBeGreaterThan(0);
      expect(ws.lastOpenedAt).toBeGreaterThanOrEqual(ws.addedAt);
    });

    it('assigns a unique id to every workspace', async () => {
      const { store } = await make();
      const a = await store.add({ name: 'A', root: { provider: 'opfs', handle: 'a' } });
      const b = await store.add({ name: 'B', root: { provider: 'opfs', handle: 'b' } });
      expect(a.id).not.toBe(b.id);
    });

    it('gets one workspace by id and answers undefined for an unknown id', async () => {
      const { store } = await make();
      const ws = await store.add({ name: 'Notes', root: { provider: 'opfs', handle: 'notes-dir' } });
      expect((await store.get(ws.id))?.name).toBe('Notes');
      expect(await store.get('no-such-id')).toBeUndefined();
    });

    it('rejects a blank name on add and on rename', async () => {
      const { store } = await make();
      const ws = await store.add({ name: 'Notes', root: { provider: 'opfs', handle: 'notes-dir' } });
      await expect(store.add({ name: '', root: { provider: 'opfs', handle: 'x' } })).rejects.toThrow();
      await expect(store.add({ name: '   ', root: { provider: 'opfs', handle: 'y' } })).rejects.toThrow();
      await expect(store.rename(ws.id, '')).rejects.toThrow();
      await expect(store.rename(ws.id, '  ')).rejects.toThrow();
      // Rejections must not corrupt the store: the original survives.
      expect((await store.get(ws.id))?.name).toBe('Notes');
    });

    it('rejects a second workspace for the same root', async () => {
      const { store } = await make();
      await store.add({ name: 'A', root: { provider: 'opfs', handle: 'dir' } });
      await expect(store.add({ name: 'B', root: { provider: 'opfs', handle: 'dir' } })).rejects.toThrow();
      // A different provider or a different handle is a different root.
      await expect(store.add({ name: 'C', root: { provider: 'folder', handle: 'dir' } })).resolves.toBeTruthy();
      await expect(store.add({ name: 'D', root: { provider: 'opfs', handle: 'other' } })).resolves.toBeTruthy();
    });

    it('lists most-recently-opened first', async () => {
      const { store } = await make();
      const a = await store.add({ name: 'A', root: { provider: 'opfs', handle: 'a' } });
      await sleep(5);
      const b = await store.add({ name: 'B', root: { provider: 'opfs', handle: 'b' } });
      const order = (await store.list()).map((ws) => ws.id);
      expect(order).toEqual([b.id, a.id]);
    });

    it('markOpened bumps lastOpenedAt monotonically and reorders the list', async () => {
      const { store } = await make();
      const a = await store.add({ name: 'A', root: { provider: 'opfs', handle: 'a' } });
      const b = await store.add({ name: 'B', root: { provider: 'opfs', handle: 'b' } });
      const first = await store.markOpened(a.id);
      await sleep(5);
      const second = await store.markOpened(a.id);
      expect(second.lastOpenedAt).toBeGreaterThan(first.lastOpenedAt);
      const order = (await store.list()).map((ws) => ws.id);
      expect(order).toEqual([a.id, b.id]);
      await expect(store.markOpened('no-such-id')).rejects.toThrow();
    });

    it('markOpened puts the workspace first even in the same millisecond as a newer add', async () => {
      // Regression: markOpened used the clock alone, so opening A in the same
      // millisecond that B was added left a timestamp tie and B stayed first.
      const { store } = await make();
      const a = await store.add({ name: 'A', root: { provider: 'opfs', handle: 'a' } });
      const b = await store.add({ name: 'B', root: { provider: 'folder', handle: '/tmp/b' } });
      const opened = await store.markOpened(a.id);
      expect(opened.lastOpenedAt).toBeGreaterThan(b.lastOpenedAt);
      expect((await store.list())[0]?.id).toBe(a.id);
    });

    it('renames: only the name changes', async () => {
      const { store } = await make();
      const ws = await store.add({ name: 'Notes', root: { provider: 'opfs', handle: 'notes-dir' } });
      await sleep(5);
      const renamed = await store.rename(ws.id, 'Journal');
      expect(renamed.name).toBe('Journal');
      expect(renamed.id).toBe(ws.id);
      expect(renamed.root).toEqual(ws.root);
      expect(renamed.addedAt).toBe(ws.addedAt);
      expect((await store.get(ws.id))?.name).toBe('Journal');
      await expect(store.rename('no-such-id', 'X')).rejects.toThrow();
    });

    it('removes by id and rejects an unknown id', async () => {
      const { store } = await make();
      const a = await store.add({ name: 'A', root: { provider: 'opfs', handle: 'a' } });
      const b = await store.add({ name: 'B', root: { provider: 'opfs', handle: 'b' } });
      await store.remove(a.id);
      expect(await store.get(a.id)).toBeUndefined();
      expect((await store.list()).map((ws) => ws.id)).toEqual([b.id]);
      // The freed root can be added again.
      await expect(store.add({ name: 'A2', root: { provider: 'opfs', handle: 'a' } })).resolves.toBeTruthy();
      await expect(store.remove('no-such-id')).rejects.toThrow();
    });

    it('returns defensive copies: mutating a result never corrupts the store', async () => {
      const { store } = await make();
      const ws = await store.add({ name: 'Notes', root: { provider: 'opfs', handle: 'notes-dir' } });
      // A store result is readonly by type; the test writes through a cast to
      // prove the stored record cannot be reached that way.
      const fetched = (await store.get(ws.id)) as unknown as { name: string; root: { handle: string } };
      fetched.name = 'hacked';
      fetched.root.handle = 'hacked';
      const listed = (await store.list())[0] as unknown as { name: string };
      listed.name = 'hacked-list';
      const fresh = await store.get(ws.id);
      expect(fresh?.name).toBe('Notes');
      expect(fresh?.root.handle).toBe('notes-dir');
      expect((await store.list())[0]?.name).toBe('Notes');
    });

    describe('restore across relaunch (g61.2 acceptance)', () => {
      it('restores added workspaces with ids, names, roots, and recency order', async () => {
        const { store, reopen } = await make();
        if (!reopen) return; // the in-memory double cannot relaunch
        const a = await store.add({ name: 'A', root: { provider: 'opfs', handle: 'a' } });
        await sleep(5);
        const b = await store.add({ name: 'B', root: { provider: 'folder', handle: '/tmp/b' } });
        await store.markOpened(a.id);
        const before = await store.list();

        const relaunched = await reopen();
        const after = await relaunched.list();
        expect(after.map((ws) => ws.id)).toEqual(before.map((ws) => ws.id));
        expect(after.map((ws) => [ws.name, ws.root.provider, ws.root.handle])).toEqual([
          [a.name, 'opfs', 'a'],
          [b.name, 'folder', '/tmp/b'],
        ]);
        expect((await relaunched.get(a.id))?.name).toBe('A');
      });

      it('keeps removals after reopen', async () => {
        const { store, reopen } = await make();
        if (!reopen) return;
        const a = await store.add({ name: 'A', root: { provider: 'opfs', handle: 'a' } });
        await store.add({ name: 'B', root: { provider: 'opfs', handle: 'b' } });
        await store.remove(a.id);
        const relaunched = await reopen();
        expect((await relaunched.list()).map((ws) => ws.name)).toEqual(['B']);
        // The removed workspace's root stays free in the relaunched store too.
        await expect(relaunched.add({ name: 'A2', root: { provider: 'opfs', handle: 'a' } })).resolves.toBeTruthy();
      });
    });
  });
}
