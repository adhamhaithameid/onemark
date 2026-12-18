import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEBOUNCE_MS, MAX_WAIT_MS, WatchCore, isIgnoredWatchEvent } from '../src/index.js';
import type { RawWatchEvent, WatchBatch } from '../src/index.js';

const file = (path: string, type: RawWatchEvent['type'] = 'modified'): RawWatchEvent => ({
  path,
  kind: 'file',
  type,
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ignore rules (onemark-g61.5)', () => {
  it.each<[string, RawWatchEvent['kind']]>([
    // VCS and dependency directories, at any depth, as folder or content.
    ['.git', 'folder'],
    ['.git/HEAD', 'file'],
    ['.git/objects/ab/cdef', 'file'],
    ['repo/.git/index', 'file'],
    ['node_modules', 'folder'],
    ['node_modules/pkg/index.js', 'file'],
    ['a/b/node_modules/x/y.md', 'file'],
    // Dot-directories at any depth; their descendants are ignored too.
    ['.obsidian', 'folder'],
    ['.obsidian/config.json', 'file'],
    ['notes/.cache', 'folder'],
    ['notes/.cache/tmp.txt', 'file'],
  ])('%s (%s) is ignored', (path, kind) => {
    expect(isIgnoredWatchEvent({ path, kind, type: 'modified' })).toBe(true);
  });

  it.each<[string, RawWatchEvent['kind']]>([
    ['notes/a.md', 'file'],
    ['a/b/deep.md', 'file'],
    ['notes', 'folder'],
    // A dot-FILE at the root is not a dot-directory: it stays visible.
    ['.hidden.md', 'file'],
  ])('%s (%s) is not ignored', (path, kind) => {
    expect(isIgnoredWatchEvent({ path, kind, type: 'modified' })).toBe(false);
  });

  it('matches names exactly (case-sensitive, POSIX rules)', () => {
    // '.Git' still trips the dot-directory rule; only the exact-name rules
    // (.git, node_modules) are case-sensitive.
    expect(isIgnoredWatchEvent({ path: 'notes/.Git/x', kind: 'file', type: 'modified' })).toBe(true);
    expect(isIgnoredWatchEvent({ path: 'notes/gitignore', kind: 'file', type: 'modified' })).toBe(false);
    expect(isIgnoredWatchEvent({ path: 'notes/Node_Modules/x.js', kind: 'file', type: 'modified' })).toBe(false);
  });
});

describe('WatchCore coalescing (onemark-g61.5)', () => {
  it('emits one batch after the quiet period', () => {
    const core = new WatchCore();
    const batches: unknown[] = [];
    core.onBatch((batch) => batches.push(batch));
    core.push(file('notes/a.md'));

    expect(batches).toEqual([]); // not yet: the window is open
    vi.advanceTimersByTime(DEBOUNCE_MS - 1);
    expect(batches).toEqual([]); // still inside the window
    vi.advanceTimersByTime(1);
    expect(batches).toHaveLength(1);
  });

  it('coalesces a whole burst into one batch (the git pull case)', () => {
    const core = new WatchCore();
    const seen: number[] = [];
    core.onBatch((batch) => seen.push(batch.events.length));

    // A pull writes files continuously, one event each 20 ms: 600 ms of
    // chatter, inside the max-wait window.
    const paths = Array.from({ length: 30 }, (_, i) => `repo/file-${i}.md`);
    for (const path of paths) {
      core.push(file(path, 'created'));
      vi.advanceTimersByTime(20); // chatter every 20 ms, window never quiets
    }
    expect(seen).toEqual([]); // nothing mid-burst: no flicker
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(seen).toHaveLength(1); // one batch for the whole burst
    expect(seen[0]).toBe(30);
  });

  it('keeps the latest change per path (latest wins)', () => {
    const core = new WatchCore();
    let batch: WatchBatch | undefined;
    core.onBatch((b) => (batch = b));
    core.push(file('a.md', 'created'));
    core.push(file('a.md', 'modified'));
    core.push(file('a.md', 'modified'));
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(batch?.events).toEqual([{ path: 'a.md', kind: 'file', type: 'modified' }]);
  });

  it('keeps separate entries for separate paths, in deterministic path order', () => {
    const core = new WatchCore();
    let batch: WatchBatch | undefined;
    core.onBatch((b) => (batch = b));
    core.push(file('z.md', 'created'));
    core.push(file('a.md', 'created'));
    core.push(file('m.md', 'modified'));
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(batch?.events.map((e) => e.path)).toEqual(['a.md', 'm.md', 'z.md']);
  });

  it('a create followed by a delete in one burst lands as deleted', () => {
    const core = new WatchCore();
    let batch: WatchBatch | undefined;
    core.onBatch((b) => (batch = b));
    core.push(file('a.md', 'created'));
    core.push({ path: 'a.md', kind: 'file', type: 'deleted' });
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(batch?.events).toEqual([{ path: 'a.md', kind: 'file', type: 'deleted' }]);
  });

  it('ignored events never open or extend the window', () => {
    const core = new WatchCore();
    const seen: unknown[] = [];
    core.onBatch((batch) => seen.push(batch));
    core.push(file('.git/HEAD'));
    core.push(file('node_modules/x/index.js'));
    vi.advanceTimersByTime(DEBOUNCE_MS * 10);
    expect(seen).toEqual([]);
    // A real event after the ignored chatter fires normally.
    core.push(file('notes/a.md'));
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(seen).toHaveLength(1);
  });

  it('the window resets on each event: the batch fires after the LAST event', () => {
    const core = new WatchCore();
    let batches = 0;
    core.onBatch(() => batches++);
    core.push(file('a.md'));
    vi.advanceTimersByTime(50);
    core.push(file('b.md'));
    vi.advanceTimersByTime(50);
    expect(batches).toBe(0); // 100 ms after the FIRST event, but only 50 after the second
    vi.advanceTimersByTime(50);
    expect(batches).toBe(1);
  });

  it('flushes at max wait even under continuous chatter', () => {
    const core = new WatchCore();
    let batches = 0;
    core.onBatch(() => batches++);
    for (let t = 0; t <= MAX_WAIT_MS; t += DEBOUNCE_MS - 1) {
      core.push(file(`notes/${t}.md`));
      vi.advanceTimersByTime(DEBOUNCE_MS - 1);
    }
    expect(batches).toBeGreaterThan(0); // never starves
  });

  it('delivers to every subscriber, and unsubscribing stops delivery', () => {
    const core = new WatchCore();
    let a = 0;
    let b = 0;
    const off = core.onBatch(() => a++);
    core.onBatch(() => b++);
    off();
    core.push(file('a.md'));
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(a).toBe(0);
    expect(b).toBe(1);
  });

  it('dispose drops the pending batch: no delivery afterwards', () => {
    const core = new WatchCore();
    let batches = 0;
    core.onBatch(() => batches++);
    core.push(file('a.md'));
    core.dispose();
    vi.advanceTimersByTime(DEBOUNCE_MS * 5);
    expect(batches).toBe(0);
  });

  it('carries folder events and their kinds through', () => {
    const core = new WatchCore();
    let batch: WatchBatch | undefined;
    core.onBatch((b) => (batch = b));
    core.push({ path: 'notes/new-folder', kind: 'folder', type: 'created' });
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(batch?.events).toEqual([{ path: 'notes/new-folder', kind: 'folder', type: 'created' }]);
    expect(batch?.at).toBeGreaterThan(0);
  });
});
