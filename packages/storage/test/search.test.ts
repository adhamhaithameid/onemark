import { describe, expect, it } from 'vitest';
import { FullTextSearch, QuickOpenIndex } from '../src/index.js';

describe('QuickOpenIndex (onemark-g61.7)', () => {
  it('answers [] on an empty index and on an empty or blank query', () => {
    const index = new QuickOpenIndex();
    expect(index.search('readme')).toEqual([]);
    index.add('notes/readme.md');
    expect(index.search('')).toEqual([]);
    expect(index.search('   ')).toEqual([]);
  });

  it('ranks: exact name, then prefix, then boundary, then subsequence', () => {
    const index = new QuickOpenIndex();
    index.add('notes/alpha.md');
    index.add('notes/alphabet.md');
    index.add('notes/my-alpha.md');
    index.add('notes/axlpha.md');
    const order = index.search('alpha').map((r) => r.path);
    // prefix (shorter name first), then the boundary hit after '-', then the
    // gappy subsequence.
    expect(order).toEqual(['notes/alpha.md', 'notes/alphabet.md', 'notes/my-alpha.md', 'notes/axlpha.md']);
  });

  it('matches case-insensitively', () => {
    const index = new QuickOpenIndex();
    index.add('notes/README.md');
    expect(index.search('readme').map((r) => r.path)).toEqual(['notes/README.md']);
    expect(index.search('READ').map((r) => r.path)).toEqual(['notes/README.md']);
  });

  it('breaks score ties by shorter name, then path in code-unit order', () => {
    const index = new QuickOpenIndex();
    index.add('b/alpha.md');
    index.add('a/alpha.md');
    index.add('a/alpha-longer-name.md');
    const order = index.search('alpha').map((r) => r.path);
    expect(order).toEqual(['a/alpha.md', 'b/alpha.md', 'a/alpha-longer-name.md']);
  });

  it('respects the limit and keeps the best-ranked results', () => {
    const index = new QuickOpenIndex();
    for (let i = 0; i < 10; i++) index.add(`notes/aa-${i}.md`);
    const results = index.search('aa', 3);
    expect(results).toHaveLength(3);
    // Equal scores: path order decides. 'aa-0.md' < 'aa-1.md' < 'aa-2.md'.
    expect(results.map((r) => r.path)).toEqual(['notes/aa-0.md', 'notes/aa-1.md', 'notes/aa-2.md']);
  });

  it('reflects adds and removes; remove of an unknown path is a no-op', () => {
    const index = new QuickOpenIndex();
    index.add('notes/a.md');
    index.remove('notes/unknown.md'); // must not throw
    index.remove('notes/a.md');
    expect(index.search('a')).toEqual([]);
    index.add('notes/a.md');
    expect(index.search('a').map((r) => r.path)).toEqual(['notes/a.md']);
  });

  it('adds are upserts: one result per path', () => {
    const index = new QuickOpenIndex();
    index.add('notes/a.md');
    index.add('notes/a.md');
    expect(index.search('a')).toHaveLength(1);
  });

  it('derives the result name from the last path segment', () => {
    const index = new QuickOpenIndex();
    index.add('deep/folder/My Note.md');
    expect(index.search('mynote')[0]).toMatchObject({ path: 'deep/folder/My Note.md', name: 'My Note.md' });
  });

  it('matches names, not path text', () => {
    const index = new QuickOpenIndex();
    index.add('fermata/notes.md');
    expect(index.search('fermata')).toEqual([]);
  });

  it('finds a file in a 10000-file workspace in under 50 ms (p95 target, min of 3 runs)', () => {
    const index = new QuickOpenIndex();
    const folders = ['notes', 'projects/onemark', 'projects/web', 'archive/2025', 'journal'];
    for (let i = 0; i < 10000; i++) {
      const folder = folders[i % folders.length] as string;
      index.add(`${folder}/document-${i}-meeting-${i % 97}.md`);
    }
    const queries = ['meeting-42', 'document', 'readme', 'journal'];
    for (const query of queries) {
      const runs: number[] = [];
      for (let run = 0; run < 3; run++) {
        const start = performance.now();
        index.search(query, 50);
        runs.push(performance.now() - start);
      }
      expect(Math.min(...runs)).toBeLessThan(50);
    }
  });
});

describe('FullTextSearch (onemark-g61.7)', () => {
  it('answers [] on an empty index and on an empty or punctuation-only query', () => {
    const fts = new FullTextSearch();
    expect(fts.search('hello')).toEqual([]);
    fts.add('a.md', 'hello world');
    expect(fts.search('')).toEqual([]);
    expect(fts.search('!!! ...')).toEqual([]);
  });

  it('ranks a single token by term frequency, then path', () => {
    const fts = new FullTextSearch();
    fts.add('b.md', 'alpha gamma');
    fts.add('c.md', 'alpha alpha alpha');
    fts.add('a.md', 'alpha alpha');
    expect(fts.search('alpha').map((r) => r.path)).toEqual(['c.md', 'a.md', 'b.md']);
  });

  it('ranks documents that contain every token above stronger single-token hits', () => {
    const fts = new FullTextSearch();
    fts.add('only-alpha.md', 'alpha alpha alpha');
    fts.add('both.md', 'alpha beta');
    expect(fts.search('alpha beta').map((r) => r.path)).toEqual(['both.md', 'only-alpha.md']);
  });

  it('tokenizes on non-letter boundaries, case-insensitively, keeping accents and digits', () => {
    const fts = new FullTextSearch();
    fts.add('a.md', 'Hello_world! Run v2; café crème.');
    expect(fts.search('HELLO WORLD').map((r) => r.path)).toEqual(['a.md']);
    expect(fts.search('v2').map((r) => r.path)).toEqual(['a.md']);
    expect(fts.search('café').map((r) => r.path)).toEqual(['a.md']);
    expect(fts.search('world v2 café').map((r) => r.path)).toEqual(['a.md']);
  });

  it('score ties break by path in code-unit order', () => {
    const fts = new FullTextSearch();
    fts.add('b.md', 'same token');
    fts.add('a.md', 'same token');
    expect(fts.search('token').map((r) => r.path)).toEqual(['a.md', 'b.md']);
  });

  it('upserts: re-adding a path replaces its content', () => {
    const fts = new FullTextSearch();
    fts.add('a.md', 'old words only');
    fts.add('a.md', 'fresh content');
    expect(fts.search('old')).toEqual([]);
    expect(fts.search('fresh').map((r) => r.path)).toEqual(['a.md']);
  });

  it('removes documents; removing an unknown path is a no-op', () => {
    const fts = new FullTextSearch();
    fts.add('a.md', 'findable text');
    fts.remove('unknown.md'); // must not throw
    fts.remove('a.md');
    expect(fts.search('findable')).toEqual([]);
  });

  it('searches a 10000-document corpus in under 50 ms (min of 3 runs)', () => {
    const fts = new FullTextSearch();
    const words = ['alpha', 'beta', 'gamma', 'delta', 'engine', 'render', 'storage', 'watch', 'notes', 'fidelity'];
    for (let i = 0; i < 10000; i++) {
      const body = Array.from({ length: 200 }, (_, w) => `${words[(i + w) % words.length]}-${w % 7}`);
      fts.add(`doc-${i}.md`, body.join(' '));
    }
    const runs: number[] = [];
    for (let run = 0; run < 3; run++) {
      const start = performance.now();
      fts.search('engine fidelity', 50);
      runs.push(performance.now() - start);
    }
    expect(Math.min(...runs)).toBeLessThan(50);
  });
});
