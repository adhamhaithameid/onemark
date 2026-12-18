// @vitest-environment jsdom
/**
 * The external-change rule (onemark-g61.11, MVB 2.3, PRD v2 Writing): when
 * a watched file changes on disk, re-read it and compare with the tab's
 * text. Equal means the app's own autosave wrote it — never reload, never
 * prompt. Different applies resolveConflict: a clean tab reloads, a dirty
 * tab asks and keeps its text on refusal.
 */

import { describe, expect, it, vi } from 'vitest';

import {
  createExternalChangeHandler,
  createWorkspaceBridge,
  type ExternalChangeTab,
} from '../src/external-change.js';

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

describe('the workspace bridge (onemark-g61.11)', () => {
  function fakeWorkspace(tabs: Array<{ id: string; refId?: string; dirty: boolean; title: string }>) {
    const opened: Array<{ id: string; name: string; path: string }> = [];
    const texts = new Map(tabs.map((tab) => [tab.id, `text of ${tab.id}`]));
    const workspace = {
      tabs: () => tabs,
      tabState: (id: string) => (texts.has(id) ? { text: texts.get(id) as string } : undefined),
      openDocument: async (ref: { id: string; name: string; path: string }) => {
        opened.push(ref);
      },
    };
    return { workspace, opened };
  }

  it('finds the tab by ref id and reloads it through openDocument', async () => {
    const { workspace, opened } = fakeWorkspace([
      { id: 'tab-1', refId: 'notes.md', dirty: false, title: 'notes.md' },
    ]);
    const reads: string[] = [];
    const handler = createExternalChangeHandler(
      createWorkspaceBridge(workspace, async (path) => {
        reads.push(path);
        return 'disk text';
      }),
    );
    await handler(REF);
    expect(reads).toEqual(['notes.md']);
    expect(opened.map((ref) => [ref.id, ref.name, ref.path])).toEqual([['notes.md', 'notes.md', 'notes.md']]);
  });

  it('reports dirty from the live tab list, not a snapshot', () => {
    const tabs = [{ id: 'tab-1', refId: 'notes.md', dirty: false, title: 'notes.md' }];
    const { workspace } = fakeWorkspace(tabs);
    const bridge = createWorkspaceBridge(workspace, async () => 'disk');
    const tab = bridge.tabFor(REF) as ExternalChangeTab;
    expect(tab.dirty()).toBe(false);
    tabs[0]!.dirty = true;
    expect(tab.dirty()).toBe(true);
  });

  it('returns undefined for a document no tab holds', () => {
    const { workspace } = fakeWorkspace([{ id: 'tab-1', refId: 'other.md', dirty: false, title: 'other.md' }]);
    const bridge = createWorkspaceBridge(workspace, async () => 'disk');
    expect(bridge.tabFor(REF)).toBeUndefined();
  });

  it('names the document in the confirm prompt', async () => {
    const { workspace } = fakeWorkspace([{ id: 'tab-1', refId: 'notes.md', dirty: true, title: 'notes.md' }]);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const bridge = createWorkspaceBridge(workspace, async () => 'disk');
    await bridge.askReload(REF);
    expect(confirmSpy.mock.calls[0]![0]).toBe(
      '"notes.md" changed on disk. Reload it and lose your local changes?',
    );
    confirmSpy.mockRestore();
  });
});
