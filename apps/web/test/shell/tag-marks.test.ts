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

  it('survive a broken value', () => {
    for (const value of ['{', 'null', '[]', '{"pinned":"x","workspace":5}', '{"pinned":[1,"ok"]}']) {
      const marks = createTagMarks(store(value), 'lib');
      expect(marks.workspace()).toBeUndefined();
      expect([...marks.pinned()]).toEqual(value.includes('ok') ? ['ok'] : []);
    }
  });
});
