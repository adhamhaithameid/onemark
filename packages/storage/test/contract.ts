/**
 * The StorageProvider contract (tech spec §4) as a runnable suite.
 *
 * Every implementation — memory, OPFS, folder — must satisfy the same
 * semantics, so the UI can branch on `capabilities` and never on platform
 * (ADR-0007). New implementations get this suite for free by feeding
 * `makeStorage()`; if a behaviour differs between providers, it is a bug here,
 * not a test change.
 *
 * Scope per OQ-5 resolution: a **recent-files store**. Flat namespace, no
 * folders, upsert-by-name, newest-first listing. Nothing more.
 */

import { describe, expect, it } from 'vitest';
import type { DocumentRef, StorageProvider, TreeStorageProvider } from '../src/index.js';

export function storageContract(name: string, makeStorage: () => Promise<StorageProvider>): void {
  describe(`storage contract: ${name}`, () => {
    it('starts empty', async () => {
      const storage = await makeStorage();
      expect(await storage.list()).toEqual([]);
    });

    it('saves a document and lists it newest-first with metadata', async () => {
      const storage = await makeStorage();
      await storage.put({ name: 'readme.md', content: '# hi' });
      const refs = await storage.list();
      expect(refs).toHaveLength(1);
      const ref = refs[0];
      expect(ref?.name).toBe('readme.md');
      expect(ref?.size).toBe('# hi'.length);
      expect(ref?.modifiedAt).toBeGreaterThan(0);
      expect(ref?.id).toBeTruthy();
    });

    it('reads back byte-identical content by id', async () => {
      const storage = await makeStorage();
      const { ref } = await storage.put({ name: 'notes.md', content: 'line1\nline2\n' });
      expect(await storage.read(ref)).toBe('line1\nline2\n');
    });

    it('upserts by name: same document, new modifiedAt, one entry', async () => {
      const storage = await makeStorage();
      const first = await storage.put({ name: 'a.md', content: 'v1' });
      await new Promise((r) => setTimeout(r, 5));
      const second = await storage.put({ name: 'a.md', content: 'v2 longer' });
      expect(second.ref.id).toBe(first.ref.id);
      expect(second.ref.modifiedAt).toBeGreaterThanOrEqual(first.ref.modifiedAt);
      const refs = await storage.list();
      expect(refs).toHaveLength(1);
      expect(await storage.read(refs[0] as DocumentRef)).toBe('v2 longer');
    });

    it('lists multiple documents newest-first', async () => {
      const storage = await makeStorage();
      await storage.put({ name: 'old.md', content: 'a' });
      await new Promise((r) => setTimeout(r, 5));
      await storage.put({ name: 'new.md', content: 'b' });
      const names = (await storage.list()).map((r) => r.name);
      expect(names).toEqual(['new.md', 'old.md']);
    });

    it('removes documents', async () => {
      const storage = await makeStorage();
      const { ref } = await storage.put({ name: 'gone.md', content: 'x' });
      await storage.remove(ref);
      expect(await storage.list()).toEqual([]);
      await expect(storage.read(ref)).rejects.toThrow();
    });

    it('rejects reading an unknown id', async () => {
      const storage = await makeStorage();
      await expect(storage.read({ id: 'nope', name: 'x', path: 'x', size: 0, modifiedAt: 0 })).rejects.toThrow();
    });

    // --- Name validation at the provider boundary (onemark-g61.8, TM-005) ---
    // Names are external input: drops today, sync pulls (`parsePropfind`
    // decodes the href) next. A name that is not a single safe path segment
    // must be refused by `put` — no provider may join it into a path.

    const hostileNames: Array<[string, string]> = [
      ['traversal', '../escape.md'],
      ['nested traversal', 'notes/../escape.md'],
      ['dot-dot segment', '..'],
      ['dot segment', '.'],
      ['absolute path', '/etc/hosts.md'],
      ['backslash', 'a\\b.md'],
      ['backslash traversal', '..\\..\\escape.md'],
      ['NUL byte', 'bad\u0000.md'],
      ['drive letter', 'C:notes.md'],
      ['drive letter with backslash', 'C:\\notes.md'],
      ['reserved device name', 'CON'],
      ['reserved with extension', 'CON.md'],
      ['reserved lowercase', 'com1.md'],
      ['reserved LPT', 'LPT9.markdown'],
      ['trailing dot', 'notes.md.'],
      ['trailing space', 'notes.md '],
      ['empty', ''],
      ['too long (256 bytes)', 'a'.repeat(253) + '.md'],
    ];

    for (const [label, name] of hostileNames) {
      it(`refuses a hostile name in put(): ${label}`, async () => {
        const storage = await makeStorage();
        await expect(storage.put({ name, content: 'x' })).rejects.toThrow();
      });
    }

    it('stores names as Unicode NFC', async () => {
      const storage = await makeStorage();
      const { ref } = await storage.put({ name: 'cafe\u0301.md', content: 'x' }); // NFD
      expect(ref.name).toBe('caf\u00e9.md'); // NFC
    });

    it('still accepts ordinary edge-legal names', async () => {
      const storage = await makeStorage();
      const long = await storage.put({ name: 'a'.repeat(252) + '.md', content: 'x' }); // 255 bytes
      expect(long.ref.name).toHaveLength(255);
      const dot = await storage.put({ name: '.hidden.md', content: 'x' });
      expect(dot.ref.name).toBe('.hidden.md');
    });
  });
}

/**
 * The v2 tree surface (onemark-g61.1) as a runnable suite, same discipline as
 * `storageContract`: every tree provider — memory, OPFS, and the Tauri folder
 * provider from onemark-g61.4 — must satisfy these semantics. A behaviour
 * that differs between providers is a bug here, not a test change.
 */
export function treeContract(name: string, makeStorage: () => Promise<TreeStorageProvider>): void {
  describe(`tree contract: ${name}`, () => {
    it('lists no hidden folder, and lists one folder with everything in it', async () => {
      const storage = await makeStorage();
      await storage.createFolder('.trash/1/docs');
      await storage.createFile('.trash/1/docs/a.md', 'x');
      await storage.createFolder('node_modules');
      await storage.createFolder('docs/deep');
      await storage.createFile('docs/deep/b.md', 'y');
      const paths = async (folder?: string) => (await storage.listTree(folder)).map((e) => `${e.kind}:${e.path}`);
      expect(await paths()).toEqual(['folder:docs', 'folder:docs/deep', 'file:docs/deep/b.md']);
      expect(await paths('.trash')).toEqual(['folder:.trash/1', 'folder:.trash/1/docs', 'file:.trash/1/docs/a.md']);
      expect(await paths('docs/deep')).toEqual(['file:docs/deep/b.md']);
      await expect(storage.listTree('gone')).rejects.toThrow();
    });

    it('lists an empty tree', async () => {
      const storage = await makeStorage();
      expect(await storage.listTree()).toEqual([]);
    });

    it('creates a file in the root and stats it', async () => {
      const storage = await makeStorage();
      const entry = await storage.createFile('notes.md', '# hello');
      expect(entry.kind).toBe('file');
      expect(entry.name).toBe('notes.md');
      expect(entry.path).toBe('notes.md');
      expect(entry.size).toBeGreaterThan(0);
      expect(entry.modifiedAt).toBeGreaterThan(0);
      expect(await storage.stat('notes.md')).toEqual(entry);
    });

    it('refuses to create over an existing entry', async () => {
      const storage = await makeStorage();
      await storage.createFile('notes.md', 'v1');
      await expect(storage.createFile('notes.md', 'v2')).rejects.toThrow();
      await expect(storage.createFile('notes.md', 'v2')).rejects.toThrow(/exists/i);
    });

    it('refuses createFile when the parent folder is missing', async () => {
      const storage = await makeStorage();
      await expect(storage.createFile('deep/notes.md', 'x')).rejects.toThrow(/parent/i);
    });

    it('refuses createFile when a file occupies a parent segment', async () => {
      const storage = await makeStorage();
      await storage.createFile('a.md', 'x');
      await expect(storage.createFile('a.md/b.md', 'x')).rejects.toThrow();
    });

    it('creates folders with parents (mkdir -p), idempotently', async () => {
      const storage = await makeStorage();
      await storage.createFolder('projects/onemark/docs');
      const folder = await storage.stat('projects/onemark/docs');
      expect(folder.kind).toBe('folder');
      expect(folder.size).toBe(0);
      // Idempotent on the same path, and on an already-created parent.
      await storage.createFolder('projects/onemark/docs');
      await storage.createFolder('projects');
      const tree = await storage.listTree();
      const folderPaths = tree.filter((e) => e.kind === 'folder').map((e) => e.path);
      expect(folderPaths).toEqual(['projects', 'projects/onemark', 'projects/onemark/docs']);
    });

    it('refuses createFolder where a file occupies the path', async () => {
      const storage = await makeStorage();
      await storage.createFile('occupied.md', 'x');
      await expect(storage.createFolder('occupied.md')).rejects.toThrow();
      await expect(storage.createFolder('occupied.md/inner')).rejects.toThrow();
    });

    it('walks the tree depth-first: folders before files, code-unit order, empty folders included', async () => {
      const storage = await makeStorage();
      await storage.createFolder('Zeta');
      await storage.createFile('alpha.md', '1');
      await storage.createFile('Beta.md', '2');
      await storage.createFolder('Zeta/empty');
      await storage.createFile('Zeta/inner.md', '3');
      const walk = (await storage.listTree()).map((e) => `${e.kind}:${e.path}`);
      expect(walk).toEqual([
        'folder:Zeta',
        'folder:Zeta/empty', // empty folder appears, depth-first
        'file:Zeta/inner.md',
        'file:Beta.md', // folders (Zeta subtree) before files, per directory
        'file:alpha.md', // UTF-16 code-unit order: uppercase before lowercase
      ]);
    });

    it('normalises names to NFC everywhere (files, folders, nested)', async () => {
      const storage = await makeStorage();
      const file = await storage.createFile('caf\u00e9.md', 'x'); // NFC input
      expect(file.name).toBe('caf\u00e9.md');
      const nfd = await storage.createFile('caf\u0065\u0301.md', 'x').catch(() => null); // NFD collides
      // The NFD spelling normalises to the NFC path, so creating it again is a duplicate.
      expect(nfd).toBeNull();
      const folder = await storage.createFolder('r\u00e9sum\u00e9s'); // NFC
      expect(folder.path).toBe('r\u00e9sum\u00e9s');
    });

    it('refuses hostile paths on every tree operation', async () => {
      const storage = await makeStorage();
      const hostile = ['../escape.md', 'a/../b.md', '..', '.', '/etc/hosts.md', 'a\\b.md', 'C:/x.md', 'a//b.md', 'a/', 'bad\u0000.md'];
      for (const p of hostile) {
        await expect(storage.createFile(p, 'x'), `createFile ${JSON.stringify(p)}`).rejects.toThrow();
        await expect(storage.createFolder(p), `createFolder ${JSON.stringify(p)}`).rejects.toThrow();
        await expect(storage.stat(p), `stat ${JSON.stringify(p)}`).rejects.toThrow();
        await expect(storage.deleteToTrash(p), `delete ${JSON.stringify(p)}`).rejects.toThrow();
      }
    });

    it('renames within the parent and refuses bad targets', async () => {
      const storage = await makeStorage();
      await storage.createFile('old.md', 'content');
      const renamed = await storage.renamePath('old.md', 'new.md');
      expect(renamed.path).toBe('new.md');
      expect(await storage.read(await refFor(storage, 'new.md'))).toBe('content');
      await expect(storage.stat('old.md')).rejects.toThrow();
      // Target exists.
      await storage.createFile('taken.md', 'x');
      await expect(storage.renamePath('new.md', 'taken.md')).rejects.toThrow();
      // Multi-segment new name is not a rename — it is a move.
      await expect(storage.renamePath('new.md', 'sub/new.md')).rejects.toThrow();
      // Unknown source.
      await expect(storage.renamePath('nope.md', 'x.md')).rejects.toThrow();
    });

    it('renames a folder and keeps its subtree', async () => {
      const storage = await makeStorage();
      await storage.createFolder('proj');
      await storage.createFile('proj/a.md', 'A');
      await storage.renamePath('proj', 'project');
      const tree = (await storage.listTree()).map((e) => e.path);
      expect(tree).toEqual(['project', 'project/a.md']);
    });

    it('moves an entry into an existing folder and refuses bad moves', async () => {
      const storage = await makeStorage();
      await storage.createFolder('dst');
      await storage.createFile('f.md', 'F');
      const moved = await storage.movePath('f.md', 'dst');
      expect(moved.path).toBe('dst/f.md');
      // Target occupied: put a same-named file in dst first.
      await storage.createFile('g.md', 'G');
      await storage.createFile('dst/g.md', 'collision');
      await expect(storage.movePath('g.md', 'dst')).rejects.toThrow(/exists/i);
      // toDir must be a folder.
      await expect(storage.movePath('g.md', 'dst/f.md')).rejects.toThrow(/folder/i);
      // toDir must exist.
      await expect(storage.movePath('g.md', 'missing')).rejects.toThrow();
      // Folder into itself / descendant.
      await storage.createFolder('dst/nested');
      await expect(storage.movePath('dst', 'dst/nested')).rejects.toThrow(/descendant|itself/i);
      await expect(storage.movePath('dst', 'dst')).rejects.toThrow(/descendant|itself/i);
    });

    it('moves a folder and keeps its subtree', async () => {
      const storage = await makeStorage();
      await storage.createFolder('src');
      await storage.createFolder('dst');
      await storage.createFile('src/a.md', 'A');
      await storage.movePath('src', 'dst');
      const tree = (await storage.listTree()).map((e) => e.path);
      expect(tree).toEqual(['dst', 'dst/src', 'dst/src/a.md']);
    });

    it('duplicates a file as name (2).ext, then (3)', async () => {
      const storage = await makeStorage();
      await storage.createFile('notes.md', 'original');
      const first = await storage.duplicatePath('notes.md');
      expect(first.path).toBe('notes (2).md');
      expect(await storage.read(await refFor(storage, 'notes (2).md'))).toBe('original');
      const second = await storage.duplicatePath('notes.md');
      expect(second.path).toBe('notes (3).md');
      const third = await storage.duplicatePath('notes (2).md');
      expect(third.path).toBe('notes (2) (2).md');
      await expect(storage.duplicatePath('nope.md')).rejects.toThrow();
    });

    it('duplicates a folder deeply', async () => {
      const storage = await makeStorage();
      await storage.createFolder('proj');
      await storage.createFile('proj/a.md', 'A');
      await storage.createFolder('proj/inner');
      const copy = await storage.duplicatePath('proj');
      expect(copy.path).toBe('proj (2)');
      expect(await storage.read(await refFor(storage, 'proj (2)/a.md'))).toBe('A');
      expect((await storage.stat('proj (2)/inner')).kind).toBe('folder');
    });

    it('stats folders and rejects unknown paths and the root', async () => {
      const storage = await makeStorage();
      await storage.createFolder('f');
      const folder = await storage.stat('f');
      expect(folder.kind).toBe('folder');
      expect(folder.size).toBe(0);
      expect(folder.modifiedAt).toBe(0);
      await expect(storage.stat('')).rejects.toThrow();
      await expect(storage.stat('nope')).rejects.toThrow();
    });

    it('deletes files and subtrees; capability states whether trash exists', async () => {
      const storage = await makeStorage();
      expect(typeof storage.capabilities.canTrash).toBe('boolean');
      await storage.createFolder('proj');
      await storage.createFile('proj/a.md', 'A');
      await storage.deleteToTrash('proj');
      expect(await storage.listTree()).toEqual([]);
      const ref = await refFor(storage, 'proj/a.md').catch(() => null);
      if (ref) await expect(storage.read(ref)).rejects.toThrow();
      await expect(storage.deleteToTrash('proj')).rejects.toThrow();
    });

    it('keeps v1 and v2 surfaces in sync', async () => {
      const storage = await makeStorage();
      const { ref } = await storage.put({ name: 'legacy.md', content: 'old way' });
      expect((await storage.stat('legacy.md')).kind).toBe('file'); // visible to the tree
      expect(await storage.read(ref)).toBe('old way');
      await storage.createFile('modern.md', 'new way');
      const names = (await storage.list()).map((r) => r.name);
      expect(names).toContain('legacy.md');
      expect(names).toContain('modern.md'); // visible to the recent-files list
    });
  });
}

/** Resolves a DocumentRef for a tree path through the v1 surface. */
async function refFor(storage: TreeStorageProvider, path: string): Promise<DocumentRef> {
  const all = await storage.list();
  const found = all.find((r) => r.path === path || r.name === path);
  if (!found) throw new Error(`no ref for ${path}`);
  return found;
}
