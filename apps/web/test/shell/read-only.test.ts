import { expect, it } from 'vitest';

import { createReadOnlyNotes } from '../../src/shell/read-only.js';
import type { KV } from '../../src/shell/settings.js';

const store = (value?: string): KV => {
  const stored = new Map(value === undefined ? [] : [['onemark.read-only.lib', value]]);
  return { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => void stored.set(k, v), removeItem: (k) => void stored.delete(k) };
};

it('follows a renamed folder and forgets a deleted one, and nothing similar', () => {
  const kv = store();
  const notes = createReadOnlyNotes(kv, 'lib');
  ['docs/a.md', 'docsx/a.md', 'b.md'].forEach((path) => notes.toggle(path));
  notes.move('docs', 'new');
  expect([notes.has('docs/a.md'), notes.has('new/a.md'), notes.has('docsx/a.md')]).toEqual([false, true, true]);
  notes.forget('new');
  notes.toggle('b.md');
  const again = createReadOnlyNotes(kv, 'lib');
  expect(['new/a.md', 'docsx/a.md', 'b.md', undefined].map((path) => again.has(path))).toEqual([false, true, false, false]);
});

it('survives a broken value', () => {
  for (const value of ['{', 'null', '{"a":1}', '[1,"a.md"]']) {
    expect(createReadOnlyNotes(store(value), 'lib').has('a.md')).toBe(value.includes('a.md'));
  }
});
