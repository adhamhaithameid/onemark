// @vitest-environment jsdom
/**
 * The external-change rule (onemark-g61.11, MVB 2.3, PRD v2 Writing): when
 * a watched file changes on disk, re-read it and compare with the tab's
 * text. Equal means the app's own autosave wrote it — never reload, never
 * prompt. Different applies resolveConflict: a clean tab reloads, a dirty
 * tab asks and keeps its text on refusal.
 */

import { describe, expect, it, vi } from 'vitest';

import { createExternalChangeHandler, type ExternalChangeTab } from '../src/external-change.js';

const REF = { id: 'notes.md', name: 'notes.md', path: 'notes.md' };

function tab(initial: { text: string; dirty: boolean }) {
  const state = { text: initial.text, dirty: initial.dirty, reloads: 0 };
  const handle: ExternalChangeTab = {
    text: () => state.text,
    dirty: () => state.dirty,
    reload: async () => {
      state.reloads += 1;
    },
  };
  return { handle, state };
}

function harness(tabState?: ReturnType<typeof tab>) {
  const reads: string[] = [];
  const asks: string[] = [];
  let answer = true;
  const handler = createExternalChangeHandler({
    read: async (ref) => {
      reads.push(ref.path);
      return 'disk text';
    },
    tabFor: () => tabState?.handle,
    askReload: async (ref) => {
      asks.push(ref.name);
      return answer;
    },
  });
  return { handler, reads, asks, setAnswer(next: boolean): void { answer = next; } };
}

describe('the external-change rule (onemark-g61.11)', () => {
  it('ignores a change that carries the text the tab already holds', async () => {
    const t = tab({ text: 'disk text', dirty: false });
    const h = harness(t);
    await h.handler(REF);
    expect(h.reads).toEqual(['notes.md']);
    expect(t.state.reloads).toBe(0);
    expect(h.asks).toEqual([]);
  });

  it('reloads a clean tab without asking', async () => {
    const t = tab({ text: 'stale', dirty: false });
    const h = harness(t);
    await h.handler(REF);
    expect(t.state.reloads).toBe(1);
    expect(h.asks).toEqual([]);
  });

  it('asks a dirty tab; refusal keeps the text', async () => {
    const t = tab({ text: 'local edits', dirty: true });
    const h = harness(t);
    h.setAnswer(false);
    await h.handler(REF);
    expect(h.asks).toEqual(['notes.md']);
    expect(t.state.reloads).toBe(0);
  });

  it('asks a dirty tab; a yes reloads over the local edits', async () => {
    const t = tab({ text: 'local edits', dirty: true });
    const h = harness(t);
    await h.handler(REF);
    expect(h.asks).toEqual(['notes.md']);
    expect(t.state.reloads).toBe(1);
  });

  it('does nothing when no open tab holds the document', async () => {
    const h = harness(undefined);
    await h.handler(REF);
    expect(h.reads).toEqual([]);
  });
});
