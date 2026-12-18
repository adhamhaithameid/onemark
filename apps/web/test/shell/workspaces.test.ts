// @vitest-environment jsdom
// Workspaces section (PRD v2 Library must #1, onemark-mw1): named OPFS
// subfolders as workspaces, persisted in the store, attached to the sidebar
// tree on click, forgettable without touching the folder.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { InMemoryWorkspaceStore, type OpfsDirectoryHandle } from '@onemark/storage';

import { createWorkspacesSection } from '../../src/shell/workspaces.js';

/** In-memory structural stand-in for the OPFS root handle. */
function fakeRoot(): OpfsDirectoryHandle {
  const dirs = new Map<string, OpfsDirectoryHandle>();
  const make = (name: string): OpfsDirectoryHandle => ({
    async *values() {
      for (const key of dirs.keys()) {
        const child = key.startsWith('/') ? key.slice(1) : key;
        if (child.split('/').length === 1) yield { kind: 'directory' as const, name: child };
      }
    },
    getFileHandle: async () => {
      throw new Error('not needed in this fake');
    },
    getDirectoryHandle: async (child: string, options?: { create?: boolean }) => {
      const key = `${name}/${child}`;
      const existing = dirs.get(key);
      if (existing) return existing;
      if (!options?.create) throw new Error(`NotFoundError: ${key}`);
      const created = make(child);
      dirs.set(key, created);
      return created;
    },
    removeEntry: async (child: string) => {
      dirs.delete(`${name}/${child}`);
    },
  });
  const root = make('');
  return root;
}

describe('workspaces section (onemark-mw1)', () => {
  let store: InMemoryWorkspaceStore;
  let opfsRoot: OpfsDirectoryHandle;
  let attached: Array<{ label: string }>;
  let section: ReturnType<typeof createWorkspacesSection>;

  beforeEach(() => {
    store = new InMemoryWorkspaceStore();
    opfsRoot = fakeRoot();
    attached = [];
    section = createWorkspacesSection({
      store,
      opfsRoot,
      onAttach: (storage, ws) => attached.push({ label: `${storage.id}:${ws.name}` }),
    });
    document.body.append(section.el);
  });

  afterEach(() => {
    section.el.remove();
  });

  it('starts empty and renders the add form', () => {
    expect(section.el.querySelectorAll('.om-workspace-row').length).toBe(0);
    expect(section.el.querySelector<HTMLInputElement>('input[name="om-workspace-name"]')).toBeTruthy();
  });

  it('adds a named workspace: store entry, OPFS folder, and attaches it', async () => {
    const input = section.el.querySelector<HTMLInputElement>('input[name="om-workspace-name"]')!;
    input.value = '  Journal  ';
    (section.el.querySelector('button.om-workspaces-add button, .om-workspaces-add button') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));

    const all = await store.list();
    expect(all).toHaveLength(1);
    expect(all[0]!.name).toBe('Journal');
    expect(all[0]!.root).toEqual({ provider: 'opfs', handle: 'Journal' });
    expect(attached).toEqual([{ label: 'opfs:Journal' }]);
    // The row list shows it.
    expect([...section.el.querySelectorAll('.om-workspace-open')].map((b) => b.textContent)).toContain('Journal');
  });

  it('rejects a blank name without touching the store', async () => {
    const input = section.el.querySelector<HTMLInputElement>('input[name="om-workspace-name"]')!;
    input.value = '   ';
    (section.el.querySelector('.om-workspaces-add button') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    expect(await store.list()).toHaveLength(0);
    expect(attached).toEqual([]);
  });

  it('attaches an existing workspace on click and marks it opened', async () => {
    // The folder exists in the tree first (a store entry without one cannot
    // be attached — real OPFS would refuse the same way).
    await opfsRoot.getDirectoryHandle('Notes', { create: true });
    await store.add({ name: 'Notes', root: { provider: 'opfs', handle: 'Notes' } });
    await section.refresh();
    (section.el.querySelector('.om-workspace-open') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    expect(attached).toEqual([{ label: 'opfs:Notes' }]);
    const all = await store.list();
    expect(all[0]!.name).toBe('Notes');
  });

  it('forgetting removes the entry but not the OPFS folder', async () => {
    await opfsRoot.getDirectoryHandle('Scratch', { create: true });
    await store.add({ name: 'Scratch', root: { provider: 'opfs', handle: 'Scratch' } });
    await section.refresh();
    (section.el.querySelector('.om-workspace-forget') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    expect(await store.list()).toHaveLength(0);
    // The folder still resolves (create:false succeeds).
    const dir = await opfsRoot.getDirectoryHandle('Scratch');
    expect(dir).toBeTruthy();
  });
});
