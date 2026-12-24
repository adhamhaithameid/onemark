import { describe, expect, it } from 'vitest';

import type { KV } from '../../src/shell/settings.js';
import { createTagMarks } from '../../src/shell/tag-marks.js';

const store = (value?: string): KV => {
  const stored = new Map(value === undefined ? [] : [['onemark.tags.lib', value]]);
  return { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => void stored.set(k, v), removeItem: (k) => void stored.delete(k) };
};

describe('pinned tags and the workspace', () => {
  it('are there after a restart, for their own library', () => {
    const kv = store();
    const marks = createTagMarks(kv, 'lib');
    marks.togglePin('work');
    marks.togglePin('home');
    marks.togglePin('home');
    marks.setWorkspace('work/a');
    const again = createTagMarks(kv, 'lib');
    expect([[...again.pinned()], again.workspace()]).toEqual([['work'], 'work/a']);
    expect(createTagMarks(kv, 'other').pinned().size).toBe(0);
  });

  it('follow a rename of the tag or of the one above it, and nothing similar', () => {
    const marks = createTagMarks(store(), 'lib');
    ['work', 'workshop'].forEach((tag) => marks.togglePin(tag));
    marks.setWorkspace('work/a');
    marks.rename('work', 'job');
    expect([[...marks.pinned()], marks.workspace()]).toEqual([['job', 'workshop'], 'job/a']);
    marks.rename('job', null);
    expect([[...marks.pinned()], marks.workspace()]).toEqual([['workshop'], undefined]);
  });

  it('keep the notes that are pinned in one tag, through moves and new names', () => {
    const kv = store();
    const marks = createTagMarks(kv, 'lib');
    marks.setNotePins('work', ['a.md', 'docs/b.md', 'c.md'], true);
    marks.setNotePins('work', ['c.md'], false);
    marks.setNotePins('job', ['d.md'], true);
    marks.moveNote('docs', 'old');
    const again = createTagMarks(kv, 'lib');
    expect([...again.notesPinnedIn('work')]).toEqual(['a.md', 'old/b.md']);
    expect(again.notesPinnedIn('home').size).toBe(0);
    again.rename('work', 'job');
    expect([...again.notesPinnedIn('job')].sort()).toEqual(['a.md', 'd.md', 'old/b.md']);
    again.rename('job', null);
    expect(again.notesPinnedIn('job').size).toBe(0);
    marks.setNotePins('job', ['d.md'], false);
    expect(marks.notesPinnedIn('job').size).toBe(0);
  });

  it('survive a broken value', () => {
    for (const value of ['{', 'null', '[]', '{"pinned":"x","workspace":5}', '{"pinned":[1,"ok"],"notes":{"a":5}}', '{"notes":null}']) {
      const marks = createTagMarks(store(value), 'lib');
      expect(marks.workspace()).toBeUndefined();
      expect([...marks.pinned()]).toEqual(value.includes('ok') ? ['ok'] : []);
    }
  });
});
