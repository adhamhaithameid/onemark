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
import type { DocumentRef, StorageProvider } from '../src/index.js';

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
