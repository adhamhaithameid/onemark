// @vitest-environment jsdom
/**
 * Autosave through the workspace entry point (onemark-b97, PRD v2 Writing):
 * a changed tab that has a document writes itself, one write at a time, and
 * an older write never overwrites newer text. The storage double starts
 * every write at once and holds it until the test lands it, so each order is
 * forced, never timed. Real engine and renderer; preview debounce 0; fake
 * timers for the quiet period.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type MarkdownEngine } from '@onemark/engine';
import { loadNodeEngine } from '@onemark/engine/node';
import { createSyntaxHighlighter, type SyntaxHighlighter } from '@onemark/renderer';
import { MemoryStorage, type DocumentRef, type StorageProvider } from '@onemark/storage';

import { createWorkspace, type TabSummary, type Workspace } from '../src/workspace.js';

let engine: MarkdownEngine;
let highlighter: SyntaxHighlighter;

beforeAll(async () => {
  engine = await loadNodeEngine();
  highlighter = await createSyntaxHighlighter();
});

beforeEach(() => {
  vi.useFakeTimers();
});

/** A storage double whose puts start at once and land one at a time. */
function gatedStorage() {
  const inner = new MemoryStorage();
  const started: string[] = [];
  const open: Array<{ release(): void; fail(error: Error): void }> = [];
  const storage: StorageProvider = {
    id: inner.id,
    capabilities: inner.capabilities,
    list: () => inner.list(),
    read: (ref) => inner.read(ref),
    put: ({ name, content }) =>
      new Promise<{ ref: DocumentRef }>((resolve, reject) => {
        started.push(content);
        open.push({
          release: () => void inner.put({ name, content }).then(resolve, reject),
          fail: (error) => void reject(error),
        });
      }),
    remove: (ref) => inner.remove(ref),
  };
  /** Lets every promise step of the workspace run. */
  async function flush(): Promise<void> {
    for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(0);
  }
  /** Lands the oldest open write, then lets the workspace continue. */
  async function land(): Promise<void> {
    await flush(); // a save reads the file before it writes
    open.shift()?.release();
    await flush();
  }
  async function failOldest(error: Error): Promise<void> {
    await flush();
    open.shift()?.fail(error);
    await flush();
  }
  return { inner, started, open, storage, flush, land, failOldest };
}

type Gate = ReturnType<typeof gatedStorage>;

let ws: Workspace | undefined;

function makeWorkspace(storage?: StorageProvider, autosave?: { intervalMs: number }): Workspace {
  document.body.replaceChildren();
  const container = document.createElement('div');
  document.body.append(container);
  ws = createWorkspace({
    engine,
    container,
    ...(storage ? { storage } : {}),
    highlighter,
    debounceMs: 0,
    ...(autosave ? { autosave } : {}),
  });
  return ws;
}

/** Opens a seeded document in the workspace and resolves its ref. */
async function openSeeded(workspace: Workspace, gate: Gate, text = 'seed'): Promise<DocumentRef> {
  const { ref } = await gate.inner.put({ name: 'notes.md', content: text });
  await workspace.openDocument(ref);
  return ref;
}

function active(workspace: Workspace): TabSummary {
  return workspace.tabs().find((tab) => tab.active) as TabSummary;
}

afterEach(() => {
  ws?.destroy();
  ws = undefined;
  vi.useRealTimers();
});

describe('autosave through the workspace (onemark-b97)', () => {
  it('writes the latest text once when the quiet period ends, then the tab is clean', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    const ref = await openSeeded(workspace, gate);
    expect(active(workspace).saveState).toBe('idle');

    workspace.setDocumentText('typed once');
    workspace.setDocumentText('typed twice');
    expect(active(workspace).saveState).toBe('pending');
    await vi.advanceTimersByTimeAsync(999);
    expect(gate.started).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(gate.started).toEqual(['typed twice']);
    expect(active(workspace).saveState).toBe('saving');
    await gate.land();
    expect(await gate.inner.read(ref)).toBe('typed twice');
    expect(workspace.isDirty()).toBe(false);
    expect(active(workspace).saveState).toBe('saved');
  });

  it('text typed during a write waits for it, and the older write never marks it clean', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    const ref = await openSeeded(workspace, gate);

    workspace.setDocumentText('first');
    await vi.advanceTimersByTimeAsync(1000); // the write of 'first' starts and stays open
    expect(gate.started).toEqual(['first']);

    workspace.setDocumentText('second');
    await vi.advanceTimersByTimeAsync(1000);
    expect(gate.started).toEqual(['first']); // one write at a time
    await gate.land();
    expect(workspace.isDirty()).toBe(true); // 'second' is not on disk yet
    expect(gate.started).toEqual(['first', 'second']); // it follows at once
    await gate.land();
    expect(await gate.inner.read(ref)).toBe('second');
    expect(workspace.isDirty()).toBe(false);
  });

  it('typing that never pauses still writes once per interval', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    await openSeeded(workspace, gate);

    workspace.setDocumentText('v1');
    await vi.advanceTimersByTimeAsync(600);
    workspace.setDocumentText('v2');
    await vi.advanceTimersByTimeAsync(600);
    expect(gate.started).toEqual(['v2']);
    await gate.land();

    workspace.setDocumentText('v3');
    await vi.advanceTimersByTimeAsync(600);
    workspace.setDocumentText('v4');
    await vi.advanceTimersByTimeAsync(600);
    expect(gate.started).toEqual(['v2', 'v4']);
  });

  it('a failed write keeps the tab dirty and shows it; the next change writes again', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    const ref = await openSeeded(workspace, gate);

    workspace.setDocumentText('kept');
    await vi.advanceTimersByTimeAsync(1000);
    await gate.failOldest(new Error('disk full'));
    expect(workspace.isDirty()).toBe(true);
    expect(active(workspace).saveState).toBe('failed');
    expect(await gate.inner.read(ref)).toBe('seed');

    workspace.setDocumentText('kept, then more');
    await vi.advanceTimersByTimeAsync(1000);
    expect(gate.started).toEqual(['kept', 'kept, then more']);
    await gate.land();
    expect(await gate.inner.read(ref)).toBe('kept, then more');
    expect(workspace.isDirty()).toBe(false);
    expect(active(workspace).saveState).toBe('saved');
  });

  it('an untitled tab never writes by itself', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    workspace.setDocumentText('no document yet');
    await vi.advanceTimersByTimeAsync(5000);
    expect(gate.started).toEqual([]);
    expect(workspace.isDirty()).toBe(true);
  });

  it('loading a document into a tab schedules no write: the loaded text is already on disk', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    await openSeeded(workspace, gate);
    const second = await gate.inner.put({ name: 'second.md', content: 'second body' });
    await workspace.openDocument(second.ref);
    await vi.advanceTimersByTimeAsync(5000);
    expect(gate.started).toEqual([]);
    expect(workspace.isDirty()).toBe(false);
  });

  it('save writes now, cancels the quiet period, and writes once', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    const ref = await openSeeded(workspace, gate);

    workspace.setDocumentText('now');
    const saving = workspace.save();
    await gate.flush();
    expect(gate.started).toEqual(['now']);
    await gate.land();
    expect((await saving)?.id).toBe(ref.id);
    await vi.advanceTimersByTimeAsync(5000);
    expect(gate.started).toEqual(['now']);
    expect(workspace.isDirty()).toBe(false);
  });

  it('save waits for a write in flight, so both land oldest first', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    const ref = await openSeeded(workspace, gate);

    workspace.setDocumentText('scheduled');
    await vi.advanceTimersByTimeAsync(1000);
    workspace.setDocumentText('pressed save');
    const saving = workspace.save();
    expect(gate.started).toEqual(['scheduled']);
    await gate.land();
    expect(gate.started).toEqual(['scheduled', 'pressed save']);
    await gate.land();
    await saving;
    expect(await gate.inner.read(ref)).toBe('pressed save');
    expect(workspace.isDirty()).toBe(false);
  });

  it('flushSaves writes every changed tab now and resolves true', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    const notes = await openSeeded(workspace, gate);
    const other = await gate.inner.put({ name: 'other.md', content: 'other body' });
    await workspace.openInTab(other.ref);
    workspace.setDocumentText('other changed');
    workspace.activateTab(workspace.tabs()[0]!.id);
    workspace.setDocumentText('notes changed');

    const flushed = workspace.flushSaves();
    await gate.flush();
    expect(gate.started).toEqual(['notes changed', 'other changed']);
    await gate.land();
    await gate.land();
    await expect(flushed).resolves.toBe(true);
    expect(await gate.inner.read(notes)).toBe('notes changed');
    expect(await gate.inner.read(other.ref)).toBe('other changed');
    expect(workspace.tabs().every((tab) => !tab.dirty)).toBe(true);
  });

  it('flushSaves resolves false when a write fails, and the tab stays dirty', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    await openSeeded(workspace, gate);
    workspace.setDocumentText('must survive');

    const flushed = workspace.flushSaves();
    await gate.failOldest(new Error('disk full'));
    await expect(flushed).resolves.toBe(false);
    expect(workspace.isDirty()).toBe(true);
    expect(active(workspace).saveState).toBe('failed');
  });

  it('closing a changed tab saves it first, so it closes without a question', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    const ref = await openSeeded(workspace, gate);
    const id = workspace.tabs()[0]!.id;
    const confirmDirty = vi.fn(async () => true);

    workspace.setDocumentText('close me');
    const closing = workspace.closeTab(id, { confirmDirty });
    await gate.flush();
    expect(gate.started).toEqual(['close me']);
    await gate.land();
    await expect(closing).resolves.toBe(true);
    expect(confirmDirty).not.toHaveBeenCalled();
    expect(await gate.inner.read(ref)).toBe('close me');
  });

  it('closing a changed tab still asks when its save fails', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    await openSeeded(workspace, gate);
    const id = workspace.tabs()[0]!.id;
    const confirmDirty = vi.fn(async () => false);

    workspace.setDocumentText('unsaved text');
    const closing = workspace.closeTab(id, { confirmDirty });
    await gate.failOldest(new Error('disk full'));
    await expect(closing).resolves.toBe(false);
    expect(confirmDirty).toHaveBeenCalledTimes(1);
    expect(workspace.tabs()[0]!.dirty).toBe(true);
  });

  it('without the autosave option no tab writes by itself', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage);
    await openSeeded(workspace, gate);
    workspace.setDocumentText('viewer edit');
    await vi.advanceTimersByTimeAsync(5000);
    expect(gate.started).toEqual([]);
    expect(workspace.isDirty()).toBe(true);
  });

  it('setAutosave starts saving a changed tab that waited', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage);
    const ref = await openSeeded(workspace, gate);
    workspace.setDocumentText('edited before Notes');

    workspace.setAutosave(true);
    expect(active(workspace).saveState).toBe('pending');
    await vi.advanceTimersByTimeAsync(1000);
    expect(gate.started).toEqual(['edited before Notes']);
    await gate.land();
    expect(await gate.inner.read(ref)).toBe('edited before Notes');
  });

  it('setAutosave(false) ends the quiet period; a write in flight still lands', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    const ref = await openSeeded(workspace, gate);

    workspace.setDocumentText('a');
    await vi.advanceTimersByTimeAsync(1000);
    workspace.setDocumentText('ab');
    workspace.setAutosave(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(gate.started).toEqual(['a']);
    await gate.land();
    expect(await gate.inner.read(ref)).toBe('a');
    expect(workspace.isDirty()).toBe(true);
    expect(active(workspace).saveState).toBe('idle');
  });

  it('destroy forgets a quiet period that runs', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    await openSeeded(workspace, gate);
    workspace.setDocumentText('gone with the workspace');
    workspace.destroy();
    ws = undefined;
    await vi.advanceTimersByTimeAsync(5000);
    expect(gate.started).toEqual([]);
  });

  it('tries a failed save again, so a full disk only costs time', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    const ref = await openSeeded(workspace, gate);
    workspace.setDocumentText('must land');
    await vi.advanceTimersByTimeAsync(1000);
    await gate.failOldest(new Error('disk full'));
    expect(active(workspace).saveState).toBe('failed');
    await vi.advanceTimersByTimeAsync(6000);
    await gate.land();
    expect(await gate.inner.read(ref)).toBe('must land');
    expect(active(workspace).saveState).toBe('saved');
  });

  it('waits longer after each failure, and stops when autosave stops', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    await openSeeded(workspace, gate);
    workspace.setDocumentText('text');
    await vi.advanceTimersByTimeAsync(1000);
    await gate.failOldest(new Error('disk full'));
    await vi.advanceTimersByTimeAsync(5900); // 5 s, then the quiet second
    expect(gate.started).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(gate.started).toHaveLength(2);
    await gate.failOldest(new Error('disk full'));
    await vi.advanceTimersByTimeAsync(10_900); // twice as long
    expect(gate.started).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(200);
    expect(gate.started).toHaveLength(3);
    await gate.failOldest(new Error('disk full'));
    workspace.setAutosave(false);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(gate.started).toHaveLength(3);
  });

  it('a save by hand after a failure ends the retries', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    await openSeeded(workspace, gate);
    workspace.setDocumentText('text');
    await vi.advanceTimersByTimeAsync(1000);
    await gate.failOldest(new Error('disk full'));
    const saving = workspace.save();
    await gate.land();
    await saving;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(gate.started).toHaveLength(2);
  });

  it('a closed workspace never writes again', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    await openSeeded(workspace, gate);
    workspace.setDocumentText('text');
    await vi.advanceTimersByTimeAsync(1000);
    await gate.failOldest(new Error('disk full'));
    workspace.destroy();
    ws = undefined;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(gate.started).toHaveLength(1);
  });

  it('switching autosave off and on keeps the state of each tab honest', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    await openSeeded(workspace, gate);
    const changed = vi.fn();
    workspace.setDocumentText('text');
    expect(active(workspace).saveState).toBe('pending');
    workspace.onTabsChanged(changed);
    workspace.setAutosave(false);
    expect(active(workspace).saveState).toBe('idle');
    expect(changed).toHaveBeenCalledTimes(1);
    workspace.setAutosave(false); // no change, no report
    expect(changed).toHaveBeenCalledTimes(1);
    expect(await workspace.flushSaves()).toBe(true); // off: nothing to do
    expect(gate.started).toEqual([]);
    workspace.setAutosave(true);
    expect(active(workspace).saveState).toBe('pending');
    await vi.advanceTimersByTimeAsync(1000);
    await gate.land();
    expect(gate.started).toEqual(['text']);
  });

  it('a clean tab and a tab without a file are never written', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    await openSeeded(workspace, gate);
    workspace.newTab();
    workspace.setDocumentText('no file');
    expect(await workspace.flushSaves()).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(gate.started).toEqual([]);
    expect(await workspace.save()).toBeUndefined();
  });

  it('one failed write makes the whole flush fail', async () => {
    const gate = gatedStorage();
    const workspace = makeWorkspace(gate.storage, { intervalMs: 1000 });
    await openSeeded(workspace, gate);
    workspace.setDocumentText('one');
    const other = await gate.inner.put({ name: 'other.md', content: 'x' });
    await workspace.openInTab(other.ref);
    workspace.setDocumentText('two');
    const flushed = workspace.flushSaves();
    await gate.failOldest(new Error('disk full'));
    await gate.land();
    await expect(flushed).resolves.toBe(false);
  });
});
