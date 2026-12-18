/**
 * The LibraryStore contract (onemark-g61.3) as a runnable suite.
 *
 * The library store is app-data persistence for the Notes metadata that is
 * NOT a workspace in itself: favourites, pins, and recents (PRD v2 §5,
 * mode matrix in ADR-0025). It lives outside the user's folders — never
 * sidecar files in the user's repo — following the WorkspaceStore pattern
 * from g61.2: in-memory test double, IndexedDB web adapter, desktop store
 * later, one shared contract, platform-blind UI.
 *
 * A fixture supplies the store and, when the backing survives a new store
 * instance, a `reopen` (the "relaunch"). Reopen-dependent tests run only
 * when `reopen` exists, exactly like `workspace-contract.ts`.
 */

import { describe, expect, it } from 'vitest';
import type { LibraryEntry, LibraryStore } from '../src/index.js';

export interface LibraryStoreFixture {
  store: LibraryStore;
  /** A fresh store over the same backing storage (the "relaunch"). */
  reopen?: () => Promise<LibraryStore>;
}

/**
 * Every fixture MUST construct its store with `recentLimit: 5`, so the
 * write-time recents cap is exercised by the contract on every adapter.
 */

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function libraryStoreContract(name: string, make: () => Promise<LibraryStoreFixture>): void {
  describe(`library store contract: ${name}`, () => {
    it('starts empty for a workspace that was never touched', async () => {
      const { store } = await make();
      expect(await store.listFavourites('ws-a')).toEqual([]);
      expect(await store.listPinned('ws-a')).toEqual([]);
      expect(await store.listRecent('ws-a')).toEqual([]);
      expect(await store.listEntries('ws-a')).toEqual([]);
    });

    // --- favourites ---

    it('adds a favourite with a timestamp and lists it', async () => {
      const { store } = await make();
      const entry = await store.addFavourite('ws-a', 'notes/idea.md');
      expect(entry.workspaceId).toBe('ws-a');
      expect(entry.path).toBe('notes/idea.md');
      expect(entry.favouritedAt).toBeGreaterThan(0);
      expect(entry.addedAt).toBeGreaterThan(0);
      expect(entry.pinnedAt).toBeUndefined();
      expect(entry.lastOpenedAt).toBeUndefined();
      const favourites = await store.listFavourites('ws-a');
      expect(favourites.map((e) => e.path)).toEqual(['notes/idea.md']);
    });

    it('treats a repeated favourite as a no-op that keeps the original order timestamp', async () => {
      const { store } = await make();
      const first = await store.addFavourite('ws-a', 'a.md');
      await sleep(5);
      await store.addFavourite('ws-a', 'b.md');
      const again = await store.addFavourite('ws-a', 'a.md');
      expect(again.favouritedAt).toBe(first.favouritedAt);
      expect((await store.listFavourites('ws-a')).map((e) => e.path)).toEqual(['a.md', 'b.md']);
      expect(await store.get('ws-a', 'a.md')).toBeDefined(); // still exactly one entry
    });

    it('removes a favourite idempotently and drops the entry when the last marker goes', async () => {
      const { store } = await make();
      await store.addFavourite('ws-a', 'a.md');
      await store.removeFavourite('ws-a', 'a.md');
      expect(await store.listFavourites('ws-a')).toEqual([]);
      expect(await store.get('ws-a', 'a.md')).toBeUndefined(); // no marker left → no entry
      await store.removeFavourite('ws-a', 'a.md'); // idempotent
      await store.removeFavourite('ws-a', 'never-seen.md'); // unknown path: fine
    });

    it('lists favourites in insertion order across interleaved adds', async () => {
      const { store } = await make();
      await store.addFavourite('ws-a', 'z.md');
      await sleep(5);
      await store.addFavourite('ws-a', 'a.md');
      await sleep(5);
      await store.addFavourite('ws-a', 'm.md');
      const order = (await store.listFavourites('ws-a')).map((e) => e.path);
      expect(order).toEqual(['z.md', 'a.md', 'm.md']);
    });

    // --- pins ---

    it('pins and unpins with the same semantics as favourites', async () => {
      const { store } = await make();
      const first = await store.pin('ws-a', 'proj/a.md');
      await sleep(5);
      await store.pin('ws-a', 'proj/b.md');
      const again = await store.pin('ws-a', 'proj/a.md');
      expect(again.pinnedAt).toBe(first.pinnedAt); // idempotent
      expect((await store.listPinned('ws-a')).map((e) => e.path)).toEqual(['proj/a.md', 'proj/b.md']);
      await store.unpin('ws-a', 'proj/a.md');
      expect((await store.listPinned('ws-a')).map((e) => e.path)).toEqual(['proj/b.md']);
      await store.unpin('ws-a', 'proj/b.md');
      expect(await store.get('ws-a', 'proj/b.md')).toBeUndefined();
      await store.unpin('ws-a', 'never-seen.md'); // idempotent
    });

    // --- markers compose on one entry ---

    it('keeps one entry per path carrying every marker independently', async () => {
      const { store } = await make();
      await store.addFavourite('ws-a', 'doc.md');
      await sleep(5);
      await store.pin('ws-a', 'doc.md');
      await sleep(5);
      await store.markOpened('ws-a', 'doc.md');
      const entry = await store.get('ws-a', 'doc.md');
      expect(entry?.favouritedAt).toBeDefined();
      expect(entry?.pinnedAt).toBeDefined();
      expect(entry?.lastOpenedAt).toBeDefined();
      // Removing one marker keeps the others and keeps the entry alive.
      await store.removeFavourite('ws-a', 'doc.md');
      const surviving = await store.get('ws-a', 'doc.md');
      expect(surviving?.favouritedAt).toBeUndefined();
      expect(surviving?.pinnedAt).toBeDefined();
      expect(surviving?.lastOpenedAt).toBeDefined();
      expect((await store.listFavourites('ws-a')).map((e) => e.path)).toEqual([]);
      expect((await store.listPinned('ws-a')).map((e) => e.path)).toEqual(['doc.md']);
    });

    it('does not leak markers into the wrong list', async () => {
      const { store } = await make();
      await store.addFavourite('ws-a', 'fav-only.md');
      await store.pin('ws-a', 'pin-only.md');
      await store.markOpened('ws-a', 'open-only.md');
      expect((await store.listFavourites('ws-a')).map((e) => e.path)).toEqual(['fav-only.md']);
      expect((await store.listPinned('ws-a')).map((e) => e.path)).toEqual(['pin-only.md']);
      expect((await store.listRecent('ws-a')).map((e) => e.path)).toEqual(['open-only.md']);
    });

    // --- recents ---

    it('lists recents most-recently-opened first', async () => {
      const { store } = await make();
      await store.markOpened('ws-a', 'old.md');
      await sleep(5);
      await store.markOpened('ws-a', 'new.md');
      await sleep(5);
      await store.markOpened('ws-a', 'old.md'); // re-open lifts it back to the top
      const order = (await store.listRecent('ws-a')).map((e) => e.path);
      expect(order).toEqual(['old.md', 'new.md']);
    });

    it('markOpened puts the entry first even in the same millisecond as a newer open', async () => {
      // Regression guard, mirroring the workspace-store same-millisecond rule:
      // opening A must exceed the highest stored lastOpenedAt, not just the
      // clock — the path tie-break must never have to rescue an open.
      const { store } = await make();
      const b = await store.markOpened('ws-a', 'b.md');
      const a = await store.markOpened('ws-a', 'a.md'); // same millisecond, later path
      expect(a.lastOpenedAt).toBeGreaterThan(b.lastOpenedAt as number);
      expect((await store.listRecent('ws-a'))[0]?.path).toBe('a.md');
    });

    it('prunes recents at write time to the configured limit per workspace', async () => {
      const { store } = await make();
      for (let i = 0; i < 6; i++) {
        await store.markOpened('ws-a', `f${i}.md`);
        await sleep(2);
      }
      await store.markOpened('ws-a', 'f0.md'); // re-open the oldest
      const all = await store.listRecent('ws-a');
      expect(all.map((e) => e.path)).toEqual(['f0.md', 'f5.md', 'f4.md', 'f3.md', 'f2.md']);
      // Pruned rows are really gone, not just hidden.
      expect(await store.get('ws-a', 'f1.md')).toBeUndefined();
    });

    it('honours a smaller read-time limit without deleting stored rows', async () => {
      const { store } = await make();
      for (let i = 0; i < 3; i++) {
        await store.markOpened('ws-a', `f${i}.md`);
        await sleep(2);
      }
      const top2 = await store.listRecent('ws-a', 2);
      expect(top2.map((e) => e.path)).toEqual(['f2.md', 'f1.md']);
      expect(await store.get('ws-a', 'f0.md')).toBeDefined(); // still stored
    });

    it('prunes only the workspace that grew beyond the cap', async () => {
      const { store } = await make();
      for (let i = 0; i < 6; i++) {
        await store.markOpened('ws-a', `f${i}.md`);
        await sleep(2);
      }
      await store.markOpened('ws-b', 'other.md');
      expect(await store.get('ws-b', 'other.md')).toBeDefined();
      expect((await store.listEntries('ws-b')).map((e) => e.path)).toEqual(['other.md']);
    });

    // --- workspace isolation ---

    it('keeps workspaces isolated: the same path is two independent entries', async () => {
      const { store } = await make();
      await store.addFavourite('ws-a', 'shared/notes.md');
      await store.addFavourite('ws-b', 'shared/notes.md');
      expect((await store.listFavourites('ws-a')).map((e) => e.workspaceId)).toEqual(['ws-a']);
      expect((await store.listFavourites('ws-b')).map((e) => e.workspaceId)).toEqual(['ws-b']);
      await store.removeFavourite('ws-a', 'shared/notes.md');
      expect((await store.listFavourites('ws-b')).map((e) => e.path)).toEqual(['shared/notes.md']);
    });

    // --- validation at the seam ---

    it('refuses hostile paths on every operation that takes one', async () => {
      const { store } = await make();
      const hostile = [
        '../escape.md',
        'a/../b.md',
        '..',
        '.',
        '/etc/hosts.md',
        'a\\b.md',
        'C:/x.md',
        'a//b.md',
        'a/',
        'bad\u0000.md',
      ];
      for (const p of hostile) {
        await expect(store.addFavourite('ws-a', p), `addFavourite ${JSON.stringify(p)}`).rejects.toThrow();
        await expect(store.pin('ws-a', p), `pin ${JSON.stringify(p)}`).rejects.toThrow();
        await expect(store.markOpened('ws-a', p), `markOpened ${JSON.stringify(p)}`).rejects.toThrow();
        await expect(store.renamePath('ws-a', p, 'x.md'), `renamePath from ${JSON.stringify(p)}`).rejects.toThrow();
        await expect(store.movePath('ws-a', p, ''), `movePath from ${JSON.stringify(p)}`).rejects.toThrow();
        await expect(store.deletePath('ws-a', p), `deletePath ${JSON.stringify(p)}`).rejects.toThrow();
      }
    });

    it('refuses a multi-segment or hostile rename target and a blank workspace id', async () => {
      const { store } = await make();
      await store.addFavourite('ws-a', 'a.md');
      await expect(store.renamePath('ws-a', 'a.md', 'sub/b.md')).rejects.toThrow();
      await expect(store.renamePath('ws-a', 'a.md', '../b.md')).rejects.toThrow();
      await expect(store.renamePath('ws-a', 'a.md', 'a\\b.md')).rejects.toThrow();
      // Rejections must not corrupt the store.
      expect((await store.get('ws-a', 'a.md'))?.path).toBe('a.md');
      await expect(store.addFavourite('', 'a.md')).rejects.toThrow();
      await expect(store.markOpened('', 'a.md')).rejects.toThrow();
      await expect(store.listFavourites('')).rejects.toThrow();
    });

    it('stores paths as Unicode NFC', async () => {
      const { store } = await make();
      const entry = await store.addFavourite('ws-a', 'cafe\u0301.md'); // NFD spelling
      expect(entry.path).toBe('caf\u00e9.md'); // NFC
      expect(await store.get('ws-a', 'caf\u00e9.md')).toBeDefined();
    });

    // --- tree surgery: paths survive in-app rename/move/delete (the bead's core rule) ---

    it('survives a rename done inside the app and keeps every timestamp', async () => {
      const { store } = await make();
      const before = await store.addFavourite('ws-a', 'old.md');
      await sleep(5);
      await store.pin('ws-a', 'old.md');
      await sleep(5);
      const opened = await store.markOpened('ws-a', 'old.md');

      await store.renamePath('ws-a', 'old.md', 'new.md');

      expect(await store.get('ws-a', 'old.md')).toBeUndefined();
      const after = await store.get('ws-a', 'new.md');
      expect(after?.favouritedAt).toBe(before.favouritedAt);
      expect(after?.addedAt).toBe(before.addedAt);
      expect(after?.lastOpenedAt).toBe(opened.lastOpenedAt);
      expect((await store.listRecent('ws-a')).map((e) => e.path)).toEqual(['new.md']);
    });

    it('rewrites the whole subtree on a folder rename', async () => {
      const { store } = await make();
      await store.addFavourite('ws-a', 'proj/readme.md');
      await store.addFavourite('ws-a', 'proj');
      await store.addFavourite('ws-a', 'proj/deep/idea.md');
      await store.markOpened('ws-a', 'proj/deep/idea.md');
      await store.addFavourite('ws-a', 'sibling.md'); // outside the subtree: untouched

      await store.renamePath('ws-a', 'proj', 'project');

      const paths = (await store.listEntries('ws-a')).map((e) => e.path).sort();
      expect(paths).toEqual(['project', 'project/deep/idea.md', 'project/readme.md', 'sibling.md']);
    });

    it('renaming a path that carries no markers is a no-op', async () => {
      const { store } = await make();
      await store.addFavourite('ws-a', 'marked.md');
      await store.renamePath('ws-a', 'unmarked.md', 'renamed.md'); // no entry → nothing to do
      expect((await store.listEntries('ws-a')).map((e) => e.path)).toEqual(['marked.md']);
    });

    it('survives a move into a folder, including subtree moves', async () => {
      const { store } = await make();
      const fav = await store.addFavourite('ws-a', 'src/a.md');
      await store.markOpened('ws-a', 'src/inner/b.md');
      await store.addFavourite('ws-a', 'dst/keep.md');

      await store.movePath('ws-a', 'src/a.md', 'dst');
      expect(await store.get('ws-a', 'src/a.md')).toBeUndefined();
      const moved = await store.get('ws-a', 'dst/a.md');
      expect(moved?.favouritedAt).toBe(fav.favouritedAt); // timestamps survive

      await store.movePath('ws-a', 'src/inner', 'dst'); // folder move keeps the basename: src/inner → dst/inner
      expect(await store.get('ws-a', 'src/inner/b.md')).toBeUndefined();
      const subtree = await store.get('ws-a', 'dst/inner/b.md');
      expect(subtree?.lastOpenedAt).toBeDefined(); // timestamps survive the subtree rewrite
      const paths = (await store.listEntries('ws-a')).map((e) => e.path).sort();
      expect(paths).toEqual(['dst/a.md', 'dst/inner/b.md', 'dst/keep.md']);
    });

    it('drops the entry and its subtree on an in-app delete', async () => {
      const { store } = await make();
      await store.addFavourite('ws-a', 'proj/a.md');
      await store.addFavourite('ws-a', 'proj/deep/b.md');
      await store.addFavourite('ws-a', 'other.md');
      await store.markOpened('ws-a', 'proj');

      await store.deletePath('ws-a', 'proj');

      const paths = (await store.listEntries('ws-a')).map((e) => e.path).sort();
      expect(paths).toEqual(['other.md']);
    });

    it('returns defensive copies: mutating a result never corrupts the store', async () => {
      const { store } = await make();
      await store.addFavourite('ws-a', 'doc.md');
      const fetched = (await store.get('ws-a', 'doc.md')) as unknown as { path: string };
      fetched.path = 'hacked.md';
      const listed = (await store.listFavourites('ws-a'))[0] as unknown as { path: string };
      listed.path = 'hacked-list.md';
      expect((await store.get('ws-a', 'doc.md'))?.path).toBe('doc.md');
      expect((await store.listFavourites('ws-a'))[0]?.path).toBe('doc.md');
    });

    // --- restore across relaunch (g61.3 acceptance) ---

    describe('restore across relaunch', () => {
      it('restores favourites, pins, and recents with ids, paths, and timestamps', async () => {
        const { store, reopen } = await make();
        if (!reopen) return; // the in-memory double cannot relaunch
        const fav = await store.addFavourite('ws-a', 'fav.md');
        await sleep(5);
        const pin = await store.pin('ws-a', 'pin.md');
        await sleep(5);
        const opened = await store.markOpened('ws-a', 'recent.md');

        const relaunched = await reopen();
        expect((await relaunched.listFavourites('ws-a')).map((e) => [e.path, e.favouritedAt])).toEqual([
          ['fav.md', fav.favouritedAt],
        ]);
        expect((await relaunched.listPinned('ws-a')).map((e) => e.pinnedAt)).toEqual([pin.pinnedAt]);
        expect((await relaunched.listRecent('ws-a')).map((e) => e.lastOpenedAt)).toEqual([opened.lastOpenedAt]);
      });

      it('keeps tree surgery after reopen', async () => {
        const { store, reopen } = await make();
        if (!reopen) return;
        await store.addFavourite('ws-a', 'proj/a.md');
        await store.addFavourite('ws-a', 'proj/b.md');
        await store.renamePath('ws-a', 'proj', 'renamed'); // folder rename rewrites the subtree
        await store.movePath('ws-a', 'renamed/a.md', '');
        await store.deletePath('ws-a', 'renamed/b.md');

        const relaunched = await reopen();
        const paths = (await relaunched.listEntries('ws-a')).map((e) => e.path).sort();
        expect(paths).toEqual(['a.md']);
      });

      it('keeps the recents cap after reopen', async () => {
        const { store, reopen } = await make();
        if (!reopen) return;
        for (let i = 0; i < 6; i++) {
          await store.markOpened('ws-a', `f${i}.md`);
          await sleep(2);
        }
        const relaunched = await reopen();
        expect((await relaunched.listRecent('ws-a')).map((e) => e.path)).toEqual([
          'f5.md',
          'f4.md',
          'f3.md',
          'f2.md',
          'f1.md',
        ]);
      });
    });

    // Type-level pin: entries expose their marker kind, for the UI to branch on.
    it('exposes marker fields the UI can branch on', async () => {
      const { store } = await make();
      const entry: LibraryEntry = await store.markOpened('ws-a', 'doc.md');
      const isFavourite = typeof entry.favouritedAt === 'number';
      const isPinned = typeof entry.pinnedAt === 'number';
      expect(isFavourite).toBe(false);
      expect(isPinned).toBe(false);
    });
  });
}
