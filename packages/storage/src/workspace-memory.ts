import type { Workspace, WorkspaceRoot, WorkspaceStore } from './workspace.js';
import {
  assertWorkspaceName,
  compareMostRecentFirst,
  newWorkspaceId,
  sameWorkspaceRoot,
} from './workspace.js';

/**
 * In-memory WorkspaceStore: the reference semantics for the contract suite
 * and the test double for UI work. Nothing here persists by design — a
 * "relaunch" is a new instance with an empty list, which is exactly why the
 * contract's reopen tests skip it and why the real adapters exist.
 */
export class InMemoryWorkspaceStore implements WorkspaceStore {
  private readonly byId = new Map<string, Workspace>();

  async list(): Promise<Workspace[]> {
    return [...this.byId.values()]
      .map(clone)
      .sort(compareMostRecentFirst);
  }

  async get(id: string): Promise<Workspace | undefined> {
    const ws = this.byId.get(id);
    return ws ? clone(ws) : undefined;
  }

  async add(input: { name: string; root: WorkspaceRoot }): Promise<Workspace> {
    const name = assertWorkspaceName(input.name, 'name');
    if (this.byRoot(input.root)) {
      throw new Error(`a workspace for this root already exists (${input.root.provider}, ${input.root.handle})`);
    }
    const now = Date.now();
    const ws: Workspace = {
      id: newWorkspaceId(),
      name,
      root: { ...input.root },
      addedAt: now,
      lastOpenedAt: now,
    };
    this.byId.set(ws.id, clone(ws));
    return clone(ws);
  }

  async rename(id: string, newName: string): Promise<Workspace> {
    const name = assertWorkspaceName(newName, 'new name');
    const ws = this.byId.get(id);
    if (!ws) throw new Error(`no such workspace: ${id}`);
    const updated: Workspace = { ...ws, name };
    this.byId.set(id, clone(updated));
    return clone(updated);
  }

  async markOpened(id: string): Promise<Workspace> {
    const ws = this.byId.get(id);
    if (!ws) throw new Error(`no such workspace: ${id}`);
    // Strictly ahead of every other workspace, even in the same millisecond:
    // exceed the clock AND the highest stored value.
    let ceiling = ws.lastOpenedAt;
    for (const other of this.byId.values()) {
      if (other.lastOpenedAt > ceiling) ceiling = other.lastOpenedAt;
    }
    const updated: Workspace = { ...ws, lastOpenedAt: Math.max(Date.now(), ceiling + 1) };
    this.byId.set(id, clone(updated));
    return clone(updated);
  }

  async remove(id: string): Promise<void> {
    if (!this.byId.has(id)) throw new Error(`no such workspace: ${id}`);
    this.byId.delete(id);
  }

  private byRoot(root: WorkspaceRoot): Workspace | undefined {
    for (const ws of this.byId.values()) {
      if (sameWorkspaceRoot(ws.root, root)) return ws;
    }
    return undefined;
  }
}

/** Fresh records out: mutating a result must never touch the store. */
function clone(ws: Workspace): Workspace {
  return { ...ws, root: { ...ws.root } };
}
