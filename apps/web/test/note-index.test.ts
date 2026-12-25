import { MemoryStorage } from '@onemark/storage';
import { describe, expect, it, vi } from 'vitest';

import { createShellNoteIndex, createWebNoteIndex, isNotePath } from '../src/note-index.js';

describe('note files', () => {
  it('are .md and .markdown, in any case, at the end of the name', () => {
    expect(['a.md', 'B.MD', 'c.markdown'].every(isNotePath)).toBe(true);
    expect(['a.mdx', 'a.md.bak', 'md', 'a.txt'].some(isNotePath)).toBe(false);
  });
});

describe('the web index', () => {
  async function make() {
    const tree = new MemoryStorage();
    await tree.createFolder('folder.md');
    await tree.createFile('a.md', 'A');
    await tree.createFile('photo.png', 'x');
    const asked: Array<Record<string, unknown>> = [];
    const index = createWebNoteIndex(tree, async (request) => {
      const parsed = JSON.parse(request) as Record<string, unknown>;
      asked.push(parsed);
      return parsed['op'] === 'sync' ? '["a.md"]' : 'null';
    });
    return { tree, asked, index };
  }

  it('sends the text of changed notes only, and no folders or images', async () => {
    const { asked, index } = await make();
    await index.refresh();
    expect(asked[0]).toEqual({ op: 'sync', listing: [['a.md', expect.any(Number)]] });
    expect(asked[1]).toEqual({ op: 'upsert', path: 'a.md', source: 'A', modifiedAt: expect.any(Number) });
    expect(asked).toHaveLength(2);
  });

  it('keeps a note in the list that it cannot read', async () => {
    const { tree, asked, index } = await make();
    vi.spyOn(tree, 'read').mockRejectedValue(new Error('not a text file'));
    await index.refresh();
    expect(asked[1]).toMatchObject({ op: 'upsert', path: 'a.md', source: '' });
  });

  it('runs one refresh at a time, and one more for a change meanwhile', async () => {
    const { asked, index } = await make();
    await Promise.all([index.refresh(), index.refresh(), index.refresh()]);
    expect(asked.filter((a) => a['op'] === 'sync')).toHaveLength(2);
    await index.refresh(); // the one before is over
    expect(asked.filter((a) => a['op'] === 'sync')).toHaveLength(3);
  });

  it('asks the protocol of the Rust index', async () => {
    const { asked, index } = await make();
    await index.query({ text: 'x' });
    await index.overview();
    await index.resolve('A', 'b.md');
    await index.backlinks('a.md');
    expect(asked).toEqual([
      { op: 'query', query: { text: 'x' } },
      { op: 'overview' },
      { op: 'resolve', target: 'A', from: 'b.md' },
      { op: 'backlinks', path: 'a.md' },
    ]);
  });
});

describe('the Tauri index', () => {
  it('lets Rust read the folder', async () => {
    const invoke = vi.fn(async (command: string) => (command === 'library_index' ? '[]' : undefined));
    const index = createShellNoteIndex(invoke as never, '/notes');
    await index.refresh();
    expect(invoke).toHaveBeenLastCalledWith('library_index_folder', { root: '/notes' });
    expect(await index.backlinks('a.md')).toEqual([]);
    expect(invoke).toHaveBeenLastCalledWith('library_index', { request: '{"op":"backlinks","path":"a.md"}' });
  });

  const row = (path: string, kind: 'file' | 'dir' = 'file') => ({ name: path.split('/').pop(), path, kind, size: 1, modified_at_ms: 1 });

  it('after the first read, looks at the named notes only', async () => {
    let some = [row('b.md')];
    const invoke = vi.fn(async (command: string) => (command === 'library_index_folder' ? [row('a.md'), row('Work', 'dir'), row('Work/c.md')] : some));
    const index = createShellNoteIndex(invoke as never, '/notes');
    // Nothing is read yet, so there is nothing to add to.
    await index.refresh(['b.md']);
    expect(invoke).toHaveBeenLastCalledWith('library_index_folder', { root: '/notes' });
    await index.refresh(['a.md', 'b.md']);
    expect(invoke).toHaveBeenLastCalledWith('library_index_files', { root: '/notes', paths: ['a.md', 'b.md'] });
    // `a.md` is gone, `b.md` is new, and the others stay.
    expect(index.entries().map((e) => e.path)).toEqual(['Work', 'Work/c.md', 'b.md']);
    // A note in a folder that nobody knows: the whole library is read again.
    some = [row('New/d.md')];
    await index.refresh(['New/d.md']);
    expect(invoke).toHaveBeenLastCalledWith('library_index_folder', { root: '/notes' });
  });

  it('joins the reads that come while one runs, and misses none', async () => {
    let release: () => void = () => undefined;
    const invoke = vi.fn((command: string) =>
      command === 'library_index_folder' ? new Promise((resolve) => (release = () => resolve([]))) : Promise.resolve([]),
    );
    const index = createShellNoteIndex(invoke as never, '/notes');
    const first = index.refresh();
    void index.refresh(['a.md']);
    void index.refresh(['b.md']);
    release();
    await first;
    expect(invoke.mock.calls.map(([command]) => command)).toEqual(['library_index_folder', 'library_index_files']);
    expect(invoke).toHaveBeenLastCalledWith('library_index_files', { root: '/notes', paths: ['a.md', 'b.md'] });
  });
});
