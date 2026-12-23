import { describe, expect, it } from 'vitest';

import { createVisits } from '../../src/shell/visits.js';

const visited = (...paths: string[]) => {
  const visits = createVisits();
  paths.forEach((path) => visits.add(path));
  return visits;
};

describe('back and forward', () => {
  it('goes both ways and stops at the ends', () => {
    const visits = visited('a', 'b', 'c');
    expect([visits.go(-1), visits.go(-1), visits.go(-1), visits.go(1), visits.go(1), visits.go(1)]).toEqual([
      'b', 'a', undefined, 'b', 'c', undefined,
    ]);
    expect(createVisits().go(-1)).toBeUndefined();
  });

  it('a new note ends the way forward, and the same note is no new visit', () => {
    const visits = visited('a', 'b', 'c');
    visits.go(-1);
    visits.add('b');
    expect(visits.go(1)).toBe('c');
    visits.go(-1);
    visits.add('d');
    expect(visits.go(1)).toBeUndefined();
    expect(visits.go(-1)).toBe('b');
  });

  it('follows a renamed note and a renamed folder', () => {
    const visits = visited('docs/a', 'docsx/a', 'docs/b');
    visits.move('docs', 'new');
    expect([visits.go(-1), visits.go(-1)]).toEqual(['docsx/a', 'new/a']);
  });

  it('drops a deleted note, and joins the visits around it', () => {
    const visits = visited('a', 'b', 'a', 'c');
    visits.forget('b');
    expect([visits.go(-1), visits.go(-1)]).toEqual(['a', undefined]);
    const last = visited('a', 'b');
    last.forget('b');
    expect(last.go(1)).toBeUndefined();
    last.add('c');
    expect(last.go(-1)).toBe('a');
    const only = visited('a');
    only.forget('a');
    only.add('z');
    expect(only.go(-1)).toBeUndefined();
  });

  it('keeps the last 200', () => {
    const visits = visited(...Array.from({ length: 300 }, (_, i) => `n${i}`));
    let steps = 0;
    while (visits.go(-1) !== undefined) steps++;
    expect(steps).toBe(199);
  });
});
