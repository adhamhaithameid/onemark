import { MemoryStorage } from '@onemark/storage';
import { describe, expect, it } from 'vitest';

import { changeTag, describeEdits, repairLinks } from '../src/library-edits.js';
import type { NoteIndex } from '../src/note-index.js';

const index = (change: Partial<NoteIndex>): NoteIndex => change as NoteIndex;

describe('edits through many notes', () => {
  it('counts what changed and names what did not, and goes on after a failure', async () => {
    const storage = new MemoryStorage();
    await storage.createFile('a.md', 'a');
    await storage.createFile('b.md', 'b');
    const result = await repairLinks(
      storage,
      index({ rewriteLinks: async (source) => (source === 'a' ? null : `${source}!`) }),
      ['a.md', 'gone.md', 'b.md'].map((path) => ({ path, changes: [] })),
    );
    expect(result).toEqual({ changed: 1, failed: ['a.md', 'gone.md'] });
    const read = async (path: string) => storage.read({ ...(await storage.stat(path)), id: path });
    expect([await read('a.md'), await read('b.md')]).toEqual(['a', 'b!']);
  });

  it('asks for the notes of the tag', async () => {
    const asked: unknown[] = [];
    const result = await changeTag(
      new MemoryStorage(),
      index({ query: async (query) => (asked.push(query), []) }),
      'work',
      null,
    );
    expect(asked).toEqual([{ tag: 'work' }]);
    expect(result).toEqual({ changed: 0, failed: [] });
  });

  it('says it in plain words', () => {
    expect(describeEdits('Links updated', { changed: 0, failed: [] })).toBeUndefined();
    expect(describeEdits('Links updated', { changed: 1, failed: [] })).toBe('Links updated in 1 note');
    expect(describeEdits('Links updated', { changed: 2, failed: ['a.md', 'b.md', 'c.md', 'd.md'] })).toBe(
      'Links updated in 2 notes. Not changed: a.md, b.md, c.md, …',
    );
  });
});
