/**
 * Library metadata (onemark-g61.3): favourites, pins, and recents for the
 * Notes library — the app-data state that is NOT a workspace in itself
 * (PRD v2 §5: "favourites and recents live in app data"; ADR-0025 mode
 * matrix rows "Favourites and pinned" and "Recents").
 *
 * The rule that shapes the model: **metadata never lives inside the user's
 * folders** — no sidecar files in a cloned repo, ever. Entries address files
 * by `workspaceId` + tree path, so nothing is written into the folder the
 * user picked.
 *
 * "Paths survive rename/move done inside the app" (the bead's acceptance):
 * after the tree provider renames, moves, or deletes an entry, the UI calls
 * `renamePath`/`movePath`/`deletePath` here, and the stored paths follow the
 * file. A folder operation rewrites the whole subtree prefix; timestamps
 * survive untouched, so list order stays stable across a rename. The tree
 * provider remains the authority on what the filesystem allows — these
 * methods record the outcome, they do not re-litigate it.
 *
 * Semantics (defined here because the PRD names the features without
 * defining them — flagged for author review in the bead notes):
 *
 * - **Favourite** — a bookmark. The Favourites list shows entries in
 *   favourite order (oldest first). Re-favouriting is a no-op that keeps the
 *   original order.
 * - **Pin** — sticks a file to the top of its folder listing in the tree.
 *   Ordered like favourites. Pin and favourite are independent markers on
 *   one entry per (workspace, path).
 * - **Recent** — files the user opened, most-recent-first, capped at
 *   `recentLimit` rows per workspace at write time, so app data stays
 *   bounded. `markOpened` leaves the value strictly greater than every other
 *   entry's, even inside one millisecond — the same rule as the workspace
 *   store's `markOpened` (g61.2 regression guard).
 *
 * An entry exists while it carries at least one marker and disappears the
 * moment the last one goes. Persistence follows the WorkspaceStore pattern:
 * an in-memory test double, an IndexedDB web adapter, a desktop store later
 * (`onemark-o26`), all behind one contract and one base implementation, so
 * the adapters cannot drift.
 */

import type { ParsedPath } from './path.js';
import { isSelfOrDescendant, joinSegments, lastSegment, parentSegments, parseTreePath } from './path.js';

/** How many recents survive per workspace when no explicit limit is set. */
export const DEFAULT_RECENT_LIMIT = 50;

export interface LibraryEntry {
  /** The workspace the file belongs to (a `Workspace.id` from g61.2). */
  readonly workspaceId: string;
  /** Slash-separated NFC path from the workspace root. */
  readonly path: string;
  /** Epoch ms of the first marker ever set on this path. */
  readonly addedAt: number;
  /** Epoch ms of the pin; absent when the file is not pinned. */
  readonly pinnedAt?: number;
  /** Epoch ms of the favourite; absent when the file is not a favourite. */
  readonly favouritedAt?: number;
  /** Epoch ms of the last `markOpened`; absent when never opened. */
  readonly lastOpenedAt?: number;
}

export interface LibraryStoreOptions {
  /** Recents cap per workspace (write-time pruning). Default 50. */
  recentLimit?: number;
}

/**
 * The persistence seam for favourites, pins, and recents (onemark-g61.3).
 * Every method resolves with fresh records — mutating a result never changes
 * stored state. Paths are validated at the seam: tree paths through
 * `parseTreePath` (NFC, no traversal), rename targets as single segments.
 */
export interface LibraryStore {
  /** Every entry for one workspace, any marker kind. */
  listEntries(workspaceId: string): Promise<LibraryEntry[]>;
  /** Favourited entries, oldest favourite first. */
  listFavourites(workspaceId: string): Promise<LibraryEntry[]>;
  /** Pinned entries, oldest pin first. */
  listPinned(workspaceId: string): Promise<LibraryEntry[]>;
  /** Opened entries, most-recently-opened first, at most `limit` rows. */
  listRecent(workspaceId: string, limit?: number): Promise<LibraryEntry[]>;
  /** The one entry for a path, or undefined. */
  get(workspaceId: string, path: string): Promise<LibraryEntry | undefined>;

  /** Idempotent: a second call keeps the original `favouritedAt`. */
  addFavourite(workspaceId: string, path: string): Promise<LibraryEntry>;
  /** Idempotent; removes the entry when no marker is left. */
  removeFavourite(workspaceId: string, path: string): Promise<void>;
  /** Idempotent: a second call keeps the original `pinnedAt`. */
  pin(workspaceId: string, path: string): Promise<LibraryEntry>;
  /** Idempotent; removes the entry when no marker is left. */
  unpin(workspaceId: string, path: string): Promise<void>;
  /**
   * Records an open for the recents list and prunes the workspace beyond the
   * cap. The new `lastOpenedAt` is strictly greater than every other entry's.
   */
  markOpened(workspaceId: string, path: string): Promise<LibraryEntry>;

  /**
   * Rewrites `oldPath` (and, for a folder rename, every path under it) after
   * an in-app rename to `newName` — a single segment. Timestamps survive.
   * A path that carries no markers is a no-op.
   */
  renamePath(workspaceId: string, oldPath: string, newName: string): Promise<void>;
  /**
   * Rewrites `fromPath` (and its subtree) after an in-app move into the
   * existing folder `toDir` (the root is `''`). Timestamps survive.
   */
  movePath(workspaceId: string, fromPath: string, toDir: string): Promise<void>;
  /** Drops the entry and everything under it after an in-app delete. */
  deletePath(workspaceId: string, path: string): Promise<void>;
}

/**
 * The one implementation of every `LibraryStore` semantic, over a tiny
 * persistence seam. Subclasses provide only row storage: `allRows()` for
 * reads, and one atomic `apply()` per write (all deletes and writes of an
 * operation land together, so a partial surgery cannot persist).
 * The memory double and the IndexedDB adapter both extend this class —
 * a behaviour that differs between adapters is a bug here, not a test change.
 */
export abstract class LibraryStoreBase implements LibraryStore {
  private readonly recentLimit: number;

  constructor(options?: LibraryStoreOptions) {
    const limit = options?.recentLimit ?? DEFAULT_RECENT_LIMIT;
    if (!Number.isInteger(limit) || limit < 0) {
      throw new Error(`recentLimit must be a non-negative integer, got ${String(options?.recentLimit)}`);
    }
    this.recentLimit = limit;
  }

  /** Every stored row, across workspaces. Fresh records out. */
  protected abstract allRows(): Promise<LibraryEntry[]>;
  /**
   * One atomic write: delete the given keys, then store the given rows.
   * Either everything lands or nothing does.
   */
  protected abstract apply(keysToDelete: string[], rowsToWrite: LibraryEntry[]): Promise<void>;

  async listEntries(workspaceId: string): Promise<LibraryEntry[]> {
    const id = assertWorkspaceId(workspaceId);
    const rows = await this.allRows();
    return rows.filter((row) => row.workspaceId === id).map(cloneEntry);
  }

  async listFavourites(workspaceId: string): Promise<LibraryEntry[]> {
    const id = assertWorkspaceId(workspaceId);
    const rows = await this.allRows();
    return rows
      .filter((row) => row.workspaceId === id && row.favouritedAt !== undefined)
      .sort(byMarkerAsc('favouritedAt'))
      .map(cloneEntry);
  }

  async listPinned(workspaceId: string): Promise<LibraryEntry[]> {
    const id = assertWorkspaceId(workspaceId);
    const rows = await this.allRows();
    return rows
      .filter((row) => row.workspaceId === id && row.pinnedAt !== undefined)
      .sort(byMarkerAsc('pinnedAt'))
      .map(cloneEntry);
  }

  async listRecent(workspaceId: string, limit?: number): Promise<LibraryEntry[]> {
    const id = assertWorkspaceId(workspaceId);
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) {
      throw new Error(`limit must be a non-negative integer, got ${String(limit)}`);
    }
    const rows = await this.allRows();
    const recents = rows
      .filter((row) => row.workspaceId === id && row.lastOpenedAt !== undefined)
      .sort(byRecentOrder);
    const cap = limit ?? recents.length;
    return recents.slice(0, cap).map(cloneEntry);
  }

  async get(workspaceId: string, path: string): Promise<LibraryEntry | undefined> {
    const key = entryKey(assertWorkspaceId(workspaceId), requireTreePath(path, 'path').normalized);
    const rows = await this.allRows();
    const row = rows.find((candidate) => candidateKey(candidate) === key);
    return row ? cloneEntry(row) : undefined;
  }

  async addFavourite(workspaceId: string, path: string): Promise<LibraryEntry> {
    const parsed = requireTreePath(path, 'path');
    return this.setMarker(assertWorkspaceId(workspaceId), parsed, 'favouritedAt');
  }

  async removeFavourite(workspaceId: string, path: string): Promise<void> {
    const parsed = requireTreePath(path, 'path');
    await this.clearMarker(assertWorkspaceId(workspaceId), parsed, 'favouritedAt');
  }

  async pin(workspaceId: string, path: string): Promise<LibraryEntry> {
    const parsed = requireTreePath(path, 'path');
    return this.setMarker(assertWorkspaceId(workspaceId), parsed, 'pinnedAt');
  }

  async unpin(workspaceId: string, path: string): Promise<void> {
    const parsed = requireTreePath(path, 'path');
    await this.clearMarker(assertWorkspaceId(workspaceId), parsed, 'pinnedAt');
  }

  async markOpened(workspaceId: string, path: string): Promise<LibraryEntry> {
    const id = assertWorkspaceId(workspaceId);
    const parsed = requireTreePath(path, 'path');
    const rows = await this.allRows();
    const existing = rows.find((row) => candidateKey(row) === entryKey(id, parsed.normalized));
    const now = Date.now();
    // Strictly ahead of every other entry in this workspace, even in the
    // same millisecond: exceed the clock AND the highest stored value. The
    // ceiling applies to new rows too — a run of same-millisecond opens must
    // stay strictly ordered (the g61.2 regression, guarded here as well).
    let ceiling = 0;
    for (const other of rows) {
      if (other.workspaceId !== id) continue;
      if ((other.lastOpenedAt ?? 0) > ceiling) ceiling = other.lastOpenedAt as number;
    }
    const lastOpenedAt = Math.max(now, ceiling + 1);
    const updated = existing
      ? withMarkers(existing, { lastOpenedAt })
      : { workspaceId: id, path: parsed.normalized, addedAt: now, lastOpenedAt };
    // Write-time pruning: the cap bounds app data, so the oldest recents
    // beyond the limit disappear here rather than hiding at read time.
    const keep = this.recentLimitFor(rows, updated);
    const prune = rows.filter(
      (row) =>
        row.workspaceId === id &&
        candidateKey(row) !== entryKey(id, parsed.normalized) &&
        row.lastOpenedAt !== undefined &&
        !keep.has(candidateKey(row)),
    );
    await this.apply(
      prune.map((row) => candidateKey(row)),
      [updated],
    );
    return cloneEntry(updated);
  }

  async renamePath(workspaceId: string, oldPath: string, newName: string): Promise<void> {
    const id = assertWorkspaceId(workspaceId);
    const from = requireTreePath(oldPath, 'old path');
    const renamed = requireTreePath(newName, 'new name');
    if (renamed.segments.length !== 1) {
      throw new Error('new name must be a single path segment (use movePath to change folders)');
    }
    if (from.normalized === renamed.normalized) return; // nothing to rewrite
    const rows = await this.allRows();
    const affected = rows.filter(
      (row) => row.workspaceId === id && isSelfOrDescendant(row.path, from.normalized),
    );
    const target = joinSegments(parentSegments(from.segments), renamed.segments[0] as string);
    await this.surgery(affected, (path) => (path === from.normalized ? target : subtreeJoin(target, path, from.normalized)));
  }

  async movePath(workspaceId: string, fromPath: string, toDir: string): Promise<void> {
    const id = assertWorkspaceId(workspaceId);
    const from = requireTreePath(fromPath, 'from path');
    if (from.segments.length === 0) throw new Error('cannot move the workspace root');
    const destination = requireTreePath(toDir, 'to dir');
    if (isSelfOrDescendant(destination.normalized, from.normalized)) {
      throw new Error(`cannot move ${from.normalized} into itself or a descendant`);
    }
    const rows = await this.allRows();
    const affected = rows.filter(
      (row) => row.workspaceId === id && isSelfOrDescendant(row.path, from.normalized),
    );
    const target = joinSegments(destination.segments, lastSegment(from.segments));
    await this.surgery(
      affected,
      (path) => (path === from.normalized ? target : subtreeJoin(target, path, from.normalized)),
    );
  }

  async deletePath(workspaceId: string, path: string): Promise<void> {
    const id = assertWorkspaceId(workspaceId);
    const parsed = requireTreePath(path, 'path');
    if (parsed.segments.length === 0) throw new Error('cannot delete the workspace root');
    const rows = await this.allRows();
    const affected = rows.filter(
      (row) => row.workspaceId === id && isSelfOrDescendant(row.path, parsed.normalized),
    );
    await this.apply(affected.map((row) => candidateKey(row)), []);
  }

  // --- internals shared by both adapters ---

  private recentLimitFor(rows: readonly LibraryEntry[], updated: LibraryEntry): Set<string> {
    const keep = new Set<string>();
    if (this.recentLimit === 0) return keep;
    const ids = rows
      .filter((row) => row.workspaceId === updated.workspaceId && row.lastOpenedAt !== undefined)
      .map((row) => ({ key: candidateKey(row), at: row.lastOpenedAt as number }))
      .concat([{ key: candidateKey(updated), at: updated.lastOpenedAt as number }]);
    ids.sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1));
    for (const row of ids.slice(0, this.recentLimit)) keep.add(row.key);
    return keep;
  }

  /** Computes the rewritten rows and lands them as one atomic apply(). */
  private async surgery(affected: LibraryEntry[], rewrite: (path: string) => string): Promise<void> {
    const deletes: string[] = [];
    const writes: LibraryEntry[] = [];
    for (const row of affected) {
      deletes.push(candidateKey(row));
      writes.push(withPath(row, rewrite(row.path)));
    }
    await this.apply(deletes, writes);
  }

  private async setMarker(
    workspaceId: string,
    parsed: ParsedPath,
    marker: 'favouritedAt' | 'pinnedAt',
  ): Promise<LibraryEntry> {
    const rows = await this.allRows();
    const key = entryKey(workspaceId, parsed.normalized);
    const existing = rows.find((row) => candidateKey(row) === key);
    if (existing?.[marker] !== undefined) return cloneEntry(existing); // idempotent
    const now = Date.now();
    const patch: MarkerPatch = marker === 'favouritedAt' ? { favouritedAt: now } : { pinnedAt: now };
    const updated = existing
      ? withMarkers(existing, patch)
      : withMarkers({ workspaceId, path: parsed.normalized, addedAt: now }, patch);
    await this.apply([], [updated]);
    return cloneEntry(updated);
  }

  private async clearMarker(
    workspaceId: string,
    parsed: ParsedPath,
    marker: 'favouritedAt' | 'pinnedAt',
  ): Promise<void> {
    const rows = await this.allRows();
    const key = entryKey(workspaceId, parsed.normalized);
    const existing = rows.find((row) => candidateKey(row) === key);
    if (!existing || existing[marker] === undefined) return; // idempotent
    const patch: MarkerPatch = marker === 'favouritedAt' ? { favouritedAt: undefined } : { pinnedAt: undefined };
    const updated = withMarkers(existing, patch);
    if (hasNoMarkers(updated)) {
      await this.apply([key], []);
    } else {
      await this.apply([], [updated]);
    }
  }
}

/**
 * Storage-row identity: workspace id + NUL + path. Validated paths never
 * contain NUL (`assertSafeFileName` refuses it), so the separator cannot
 * collide; workspace ids come from the store, not from users.
 */
export function entryKey(workspaceId: string, path: string): string {
  return `${workspaceId}\u0000${path}`;
}

function candidateKey(row: LibraryEntry): string {
  return entryKey(row.workspaceId, row.path);
}

/** Validates a workspace id at the seam: a non-empty string. */
export function assertWorkspaceId(workspaceId: string): string {
  if (typeof workspaceId !== 'string' || workspaceId === '') {
    throw new Error('workspace id must be a non-empty string');
  }
  return workspaceId;
}

/** Validates a tree path at the seam and returns its NFC form. */
function requireTreePath(input: string, what: string): ParsedPath {
  return parseTreePath(input, what);
}

/** The rewritten path for a subtree entry: `target` + the path under `oldRoot`. */
function subtreeJoin(target: string, path: string, oldRoot: string): string {
  return `${target}/${path.slice(oldRoot.length + 1)}`;
}

type MarkerPatch = {
  favouritedAt?: number | undefined;
  pinnedAt?: number | undefined;
  lastOpenedAt?: number | undefined;
};

/**
 * Marker writes: sets a timestamp, and on `undefined` removes the key —
 * stored rows never carry `marker: undefined` noise (the codebase compiles
 * with `exactOptionalPropertyTypes`).
 */
function withMarkers(row: LibraryEntry, patch: MarkerPatch): LibraryEntry {
  const next: { -readonly [K in keyof LibraryEntry]: LibraryEntry[K] } = { ...row };
  for (const [key, value] of Object.entries(patch) as Array<[keyof MarkerPatch, number | undefined]>) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  return next;
}

function withPath(row: LibraryEntry, path: string): LibraryEntry {
  return { ...row, path };
}

function hasNoMarkers(row: LibraryEntry): boolean {
  return row.pinnedAt === undefined && row.favouritedAt === undefined && row.lastOpenedAt === undefined;
}

/** Fresh records out: mutating a result must never touch the store. */
function cloneEntry(entry: LibraryEntry): LibraryEntry {
  return { ...entry };
}

/** Favourites and pins order: marker time ascending, then path (deterministic). */
function byMarkerAsc(marker: 'favouritedAt' | 'pinnedAt') {
  return (a: LibraryEntry, b: LibraryEntry): number => {
    const aAt = a[marker] as number;
    const bAt = b[marker] as number;
    if (aAt !== bAt) return aAt - bAt;
    if (a.path === b.path) return 0;
    return a.path < b.path ? -1 : 1;
  };
}

/** Recents order: last opened descending, then path (deterministic insurance). */
function byRecentOrder(a: LibraryEntry, b: LibraryEntry): number {
  const aAt = a.lastOpenedAt as number;
  const bAt = b.lastOpenedAt as number;
  if (aAt !== bAt) return bAt - aAt;
  if (a.path === b.path) return 0;
  return a.path < b.path ? -1 : 1;
}
