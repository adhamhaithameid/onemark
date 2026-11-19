/**
 * Workspace model (onemark-g61.2): the Notes library's persisted state.
 *
 * A **workspace** is one folder the user added to the library — "the user
 * opens several folders as workspaces; the app restores them at the next
 * launch" (PRD v2 §5). The list lives in app data, never localStorage:
 * `WorkspaceStore` is the seam, with an in-memory test double, an IndexedDB
 * web adapter, and a desktop stub (onemark-o26) today.
 *
 * A workspace's **root** names a folder by provider plus an opaque handle
 * string; interpreting the handle is the named provider's job, not the
 * store's. On web the OPFS provider reads it as a subdirectory of the app
 * sandbox; on desktop the folder provider will read a path plus a
 * security-scoped bookmark (onemark-o26).
 *
 * This is a different concept from the v1 "workspace" object in
 * `apps/web/src/workspace.ts` (the split-pane document shell). The name
 * collision is recorded in GLOSSARY.md; renaming the v1 object is out of
 * scope here.
 */

import type { StorageProvider } from './types.js';

export type WorkspaceRootProvider = Extract<StorageProvider['id'], 'opfs' | 'folder'>;

export interface WorkspaceRoot {
  /** The provider that interprets `handle`. */
  readonly provider: WorkspaceRootProvider;
  /** Opaque to the store; the named provider defines its meaning. */
  readonly handle: string;
}

export interface Workspace {
  /** Stable across launches; assigned by the store at `add`. */
  readonly id: string;
  /** Display name, stored verbatim. Blank names are rejected at the seam. */
  readonly name: string;
  /** The folder this workspace addresses. */
  readonly root: WorkspaceRoot;
  /** Epoch ms of the `add`. */
  readonly addedAt: number;
  /**
   * Epoch ms of the last `add` or `markOpened`. The list sorts by this, so
   * `list()[0]` is the workspace a Notes launch resumes (PRD v2 §4).
   * `markOpened` leaves this value strictly greater than every other
   * workspace's, even when the clock has not ticked.
   */
  readonly lastOpenedAt: number;
}

/**
 * The persistence seam for the workspace list (onemark-g61.2). Every method
 * resolves with fresh records — mutating a result never changes stored state.
 * `list()` is most-recently-opened first; timestamps are monotonic, so two
 * mutations in one millisecond still order deterministically (ties break by
 * `addedAt`, then by id in UTF-16 code-unit order).
 */
export interface WorkspaceStore {
  /** Most-recently-opened first. */
  list(): Promise<Workspace[]>;
  get(id: string): Promise<Workspace | undefined>;
  /** Rejects on a blank name or a root that already has a workspace. */
  add(input: { name: string; root: WorkspaceRoot }): Promise<Workspace>;
  /** Changes only the name. Rejects for an unknown id or a blank name. */
  rename(id: string, newName: string): Promise<Workspace>;
  /**
   * Marks the workspace most-recently-opened: its `lastOpenedAt` ends up
   * strictly greater than every other workspace's, so it is `list()[0]`
   * immediately after. Rejects for an unknown id.
   */
  markOpened(id: string): Promise<Workspace>;
  /** Rejects for an unknown id. The root becomes addable again. */
  remove(id: string): Promise<void>;
}

/** Workspace id: a UUID when the platform has one, a random string when not. */
export function newWorkspaceId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return uuid;
  return `ws-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** The contract's total order: lastOpenedAt desc, addedAt desc, id asc. */
export function compareMostRecentFirst(a: Workspace, b: Workspace): number {
  if (a.lastOpenedAt !== b.lastOpenedAt) return b.lastOpenedAt - a.lastOpenedAt;
  if (a.addedAt !== b.addedAt) return b.addedAt - a.addedAt;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/** The one name rule both `add` and `rename` enforce at the seam. */
export function assertWorkspaceName(name: unknown, what: 'name' | 'new name'): string {
  if (typeof name !== 'string' || name.trim() === '') {
    throw new Error(`${what} must be a non-empty string`);
  }
  return name;
}

/** The one duplicate-root rule `add` enforces at the seam. */
export function sameWorkspaceRoot(a: WorkspaceRoot, b: WorkspaceRoot): boolean {
  return a.provider === b.provider && a.handle === b.handle;
}
