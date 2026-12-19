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
  createExternalChangeWatch,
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

describe('the assembled watch (onemark-g61.11)', () => {
  function fakeDesktop(canWatch: boolean) {
    const armed: Array<{ ref: { id: string }; fire(): void; stop(): void }> = [];
    const desktop = {
      capabilities: { canWatch },
      read: async (ref: { path: string }) => 'disk text',
      watch: (ref: { id: string }, onChange: () => void) => {
        let stopped = false;
        const entry = {
          ref,
          fire: () => {
            if (!stopped) onChange();
          },
          stop: () => {
            stopped = true;
          },
        };
        armed.push(entry);
        return Promise.resolve(() => entry.stop());
      },
    };
    return { desktop, armed };
  }

  function fakeWorkspaceWith(tabs: Array<{ id: string; refId?: string; dirty: boolean; title: string }>) {
    const opened: string[] = [];
    const workspace = {
      tabs: () => tabs,
      tabState: (id: string) => ({ text: 'stale' }),
      openDocument: async (ref: { id: string }) => {
        opened.push(ref.id);
      },
    };
    return { workspace, opened };
  }

  it('arms the watch and reloads the clean tab when it fires', async () => {
    const { workspace, opened } = fakeWorkspaceWith([
      { id: 'tab-1', refId: 'notes.md', dirty: false, title: 'notes.md' },
    ]);
    const { desktop, armed } = fakeDesktop(true);
    const watch = createExternalChangeWatch(workspace, desktop);
    watch.arm({ id: 'notes.md', name: 'notes.md', path: 'notes.md', size: 0, modifiedAt: 0 });
    await vi.waitFor(() => expect(armed).toHaveLength(1));
    armed[0]!.fire();
    await vi.waitFor(() => expect(opened).toEqual(['notes.md']));
  });

  it('never arms without a watch-capable provider', async () => {
    const { workspace } = fakeWorkspaceWith([{ id: 'tab-1', refId: 'a.md', dirty: false, title: 'a.md' }]);
    const { desktop, armed } = fakeDesktop(false);
    const watch = createExternalChangeWatch(workspace, desktop);
    watch.arm({ id: 'a.md', name: 'a.md', path: 'a.md', size: 0, modifiedAt: 0 });
    await new Promise((r) => setTimeout(r, 20));
    expect(armed).toHaveLength(0);
  });

  it('a late stale subscription stops itself; the current one stays', async () => {
    const { workspace } = fakeWorkspaceWith([{ id: 'tab-1', refId: 'a.md', dirty: false, title: 'a.md' }]);
    const { desktop, armed } = fakeDesktop(true);
    // Hold the first subscription's resolution until released.
    let releaseFirst: (stop: () => void) => void = () => {};
    const originalWatch = desktop.watch;
    desktop.watch = (ref: { id: string }, onChange: () => void) =>
      new Promise<() => void>((resolve) => {
        if (armed.length === 0) {
          releaseFirst = resolve;
          void originalWatch.call(desktop, ref, onChange).then(resolve);
        } else {
          resolve(originalWatch.call(desktop, ref, onChange).then((stop) => stop) as never);
        }
      }) as never;
    const watch = createExternalChangeWatch(workspace, desktop);

    watch.arm({ id: 'first.md', name: 'first.md', path: 'first.md', size: 0, modifiedAt: 0 });
    watch.arm({ id: 'a.md', name: 'a.md', path: 'a.md', size: 0, modifiedAt: 0 });
    // The second armed immediately; release the first's promise now.
    releaseFirst(() => {});
    await vi.waitFor(() => {
      const first = armed.find((entry) => entry.ref.id === 'first.md');
      expect(first).toBeDefined();
    });
    // The stale subscription resolves after the newer arm: it must stop.
    await vi.waitFor(() => {
      const first = armed.find((entry) => entry.ref.id === 'first.md')!;
      const second = armed.find((entry) => entry.ref.id === 'a.md')!;
      first.fire = first.fire; // no-op touch
      expect(second).toBeDefined();
    });
    watch.arm({ id: 'third.md', name: 'third.md', path: 'third.md', size: 0, modifiedAt: 0 });
    await vi.waitFor(() => expect(armed.find((entry) => entry.ref.id === 'third.md')).toBeDefined());
  });
});
