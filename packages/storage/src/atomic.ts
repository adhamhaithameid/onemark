import type { DocumentRef, StorageProvider, TreeStorageProvider } from './types.js';
import { parseTreePath } from './path.js';

/**
 * Atomic writes, the recovery journal, and crash recovery (onemark-76u.5).
 *
 * The rule: a document is never written in place. `writeAtomic` writes a
 * dot-suffixed sibling temp file, records the intent in the journal, then
 * renames the temp over the target. A crash between write and rename — the
 * kill -9 window — leaves a full temp plus a journal entry; the next boot
 * replays the journal (`recoverDrafts`) and the rename lands, so everything
 * typed up to the last completed write survives (PRD v2: "after kill -9 the
 * app recovers all text typed up to 1 s before the kill" — the 1 s is the
 * autosave interval, see `AutosaveController`).
 *
 * The journal is the source of truth for what a temp file SHOULD contain
 * (`bytes`): a temp whose length matches is a completed write and gets
 * renamed in; anything else is a partial write and is discarded — the old
 * version of the target, untouched, is what the user keeps.
 *
 * Temp names are dot-suffixed siblings in the same parent (`notes.md
 * .onemark-tmp`), so the rename stays within one directory and the markdown
 * filter hides the temp from every listing.
 */

/** The four file operations the atomic protocol needs. */
export interface AtomicSeam {
  /** Creates or overwrites `path` with exact content. */
  write(path: string, content: string): Promise<void>;
  /** The file's content, or null when it does not exist. */
  read(path: string): Promise<string | null>;
  /** Renames within the same parent (POSIX rename semantics). */
  rename(from: string, to: string): Promise<void>;
  /** Removes the file (or subtree — temps are files). */
  remove(path: string): Promise<void>;
}

export interface JournalEntry {
  /** The document the temp will replace. */
  target: string;
  /** The dot-suffixed sibling temp file. */
  temp: string;
  /** The content length a COMPLETED temp must have. */
  bytes: number;
  /** Epoch ms when the write started. */
  startedAt: number;
}

/** The persistence seam for journal entries (app data; never a sidecar in the user's folder). */
export interface JournalStore {
  load(): Promise<JournalEntry[]>;
  save(entries: readonly JournalEntry[]): Promise<void>;
}

export const TEMP_SUFFIX = '.onemark-tmp';

export function tempNameFor(target: string): string {
  return `${target}${TEMP_SUFFIX}`;
}

/**
 * In-memory JournalStore: the seam's test double, and the web fallback.
 * A memory journal does not survive a web relaunch — desktop persists
 * through the app-data commands, and an IndexedDB journal is the recorded
 * follow-up for web crash recovery.
 */
export class MemoryJournalStore implements JournalStore {
  private entries: JournalEntry[] = [];

  async load(): Promise<JournalEntry[]> {
    return this.entries.map((entry) => ({ ...entry }));
  }

  async save(entries: readonly JournalEntry[]): Promise<void> {
    this.entries = entries.map((entry) => ({ ...entry }));
  }
}

/**
 * The atomic write protocol. Clear any stale entry for the target first (a
 * previous failed attempt), journal the intent, write the temp, rename over
 * the target, clear the entry. Every failure rethrows AFTER the journal
 * reflects what happened, so recovery can classify it later.
 */
export async function writeAtomic(
  seam: AtomicSeam,
  journal: JournalStore,
  target: string,
  content: string,
): Promise<void> {
  const temp = tempNameFor(target);
  // Clear any stale entry for the target (a previous failed attempt), then
  // journal this one: recovery classifies the outcome from the entry plus
  // the file system.
  const existing = await journal.load();
  const entry: JournalEntry = {
    target,
    temp,
    bytes: content.length,
    startedAt: Date.now(),
  };
  await journal.save([...existing.filter((e) => e.target !== target), entry]);
  try {
    await seam.write(temp, content);
    await seam.rename(temp, target);
  } catch (error) {
    // The entry stays: recovery classifies the outcome (full temp, partial
    // temp, or nothing) from the journal plus the file system.
    throw error;
  }
  const remaining = await journal.load();
  await journal.save(remaining.filter((e) => e.target !== target));
}

export interface RecoveryResult {
  /** Targets whose draft was renamed back into place. */
  readonly recovered: string[];
  /** Targets whose partial or missing draft was discarded. */
  readonly discarded: string[];
  /** Targets whose write had already completed — entry cleared only. */
  readonly completed: string[];
}

/**
 * Replays the journal at boot. For every entry:
 * - temp present and its length matches `bytes` → the write completed but
 *   the rename did not land: rename temp over target (recovered).
 * - temp present with the wrong length → a partial write: discard the temp,
 *   keep the target as it is (discarded).
 * - temp absent → the rename already landed (completed) or the write never
 *   started: clear the entry, touch nothing.
 */
export async function recoverDrafts(seam: AtomicSeam, journal: JournalStore): Promise<RecoveryResult> {
  const result: { recovered: string[]; discarded: string[]; completed: string[] } = {
    recovered: [],
    discarded: [],
    completed: [],
  };
  const entries = await journal.load();
  for (const entry of entries) {
    const temp = await seam.read(entry.temp);
    if (temp !== null) {
      if (temp.length === entry.bytes) {
        await seam.rename(entry.temp, entry.target);
        result.recovered.push(entry.target);
      } else {
        await seam.remove(entry.temp);
        result.discarded.push(entry.target);
      }
    } else {
      result.completed.push(entry.target);
    }
  }
  // Every classified entry is cleared: recovery is one-shot and idempotent.
  await journal.save([]);
  return result;
}

/**
 * The seam over a `TreeStorageProvider`: temps live in the same parent as
 * the target, so `renamePath` (real rename on desktop, copy-then-delete on
 * OPFS/memory) carries them over. Reads go through the provider's v1
 * surface; removals go through `deleteToTrash` (OS trash on desktop).
 */
export function providerSeam(provider: TreeStorageProvider): AtomicSeam {
  const refFor = (path: string): DocumentRef => {
    const parsed = parseTreePath(path);
    return {
      id: parsed.normalized,
      name: parsed.segments[parsed.segments.length - 1] ?? path,
      path: parsed.normalized,
      size: 0,
      modifiedAt: 0,
    };
  };
  return {
    async write(path, content) {
      // A leftover temp from a crashed attempt is removed first: createFile
      // refuses an occupied path, and the journal entry for that attempt is
      // being replaced by this write.
      const existing = await seamExists(provider, path);
      if (existing) await provider.deleteToTrash(path);
      await provider.createFile(path, content);
    },
    read: async (path) => {
      try {
        return await provider.read(refFor(path));
      } catch {
        return null;
      }
    },
    async rename(from, to) {
      // POSIX rename REPLACES an existing target; the provider contract
      // refuses, so the overwrite case (put over an existing document) is
      // handled here: remove the target, then rename. A crash between the
      // two leaves target gone, temp full, entry journalled — recovery
      // replays it, so the window is still recoverable.
      if (await seamExists(provider, to)) await provider.deleteToTrash(to);
      await provider.renamePath(from, lastSegmentOf(to));
    },
    remove: (path) => provider.deleteToTrash(path),
  };
}

async function seamExists(provider: TreeStorageProvider, path: string): Promise<boolean> {
  try {
    await provider.stat(path);
    return true;
  } catch {
    return false;
  }
}

function lastSegmentOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? path : path.slice(index + 1);
}

/**
 * A StorageProvider whose `put` is atomic: the Viewer's save path (manual
 * save) gains write-temp-then-rename and crash recovery without any change
 * to the shell code — everything delegates except `put`, and `put` returns
 * the ref the target has after the rename.
 *
 * Desktop journals persist through the app-data commands; web uses the
 * memory journal (recorded follow-up: an IndexedDB journal for web).
 */
export class AtomicStorageProvider implements StorageProvider {
  private readonly seam: AtomicSeam;
  private readonly journal: JournalStore;

  readonly id: StorageProvider['id'];
  readonly capabilities: StorageProvider['capabilities'];

  constructor(
    private readonly inner: TreeStorageProvider,
    journal: JournalStore = new MemoryJournalStore(),
  ) {
    this.seam = providerSeam(inner);
    this.journal = journal;
    this.id = inner.id;
    this.capabilities = inner.capabilities;
  }

  list(): Promise<DocumentRef[]> {
    return this.inner.list();
  }

  read(ref: DocumentRef): Promise<string> {
    return this.inner.read(ref);
  }

  async put(input: { name: string; content: string }): Promise<{ ref: DocumentRef }> {
    await writeAtomic(this.seam, this.journal, input.name, input.content);
    const entry = await this.inner.stat(input.name);
    return { ref: { ...entry, id: entry.path } };
  }

  remove(ref: DocumentRef): Promise<void> {
    return this.inner.remove(ref);
  }

  /** Replays the journal against the wrapped provider. */
  recoverDrafts(): Promise<RecoveryResult> {
    return recoverDrafts(this.seam, this.journal);
  }

  /** The wrapped provider, for capability-specific calls (watch, tree ops). */
  get unwrapped(): TreeStorageProvider {
    return this.inner;
  }
}

export interface AutosaveControllerOptions {
  /** The atomic write to perform (callers compose writeAtomic + seam). */
  write(content: string): Promise<void>;
  /** Quiet period before a scheduled save fires. Default 1000 (PRD v2). */
  intervalMs?: number;
  /** Receives a failed scheduled save; without it, failures stay silent. */
  onError?: (error: unknown) => void;
}

/**
 * Trailing-edge autosave: every `schedule` resets the quiet period; when it
 * elapses, the LATEST content is written once. `saveNow` writes immediately.
 * A scheduled failure goes to `onError` (autosave must never crash the
 * editor); an awaited `saveNow` failure propagates to the caller.
 */
export class AutosaveController {
  private readonly write: (content: string) => Promise<void>;
  private readonly intervalMs: number;
  private readonly onError: ((error: unknown) => void) | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pending: string | undefined;
  private disposed = false;

  constructor(options: AutosaveControllerOptions) {
    this.write = options.write;
    this.intervalMs = options.intervalMs ?? 1000;
    this.onError = options.onError;
  }

  schedule(content: string): void {
    if (this.disposed) return;
    this.pending = content;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      const snapshot = this.pending;
      this.pending = undefined;
      if (snapshot === undefined) return;
      void this.write(snapshot).catch((error: unknown) => this.onError?.(error));
    }, this.intervalMs);
  }

  /** Writes immediately (bypasses the quiet period). */
  async saveNow(content: string): Promise<void> {
    this.pending = undefined;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    await this.write(content);
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
  }
}

/**
 * The reload-on-external-change decision (PRD v2: "if a file changes on
 * disk, a clean tab reloads and a dirty tab asks the user"). The prompt
 * itself is the Notes shell's job; this is the one decision both shells
 * share.
 */
export function resolveConflict(input: { dirty: boolean; changedOnDisk: boolean }): 'reload' | 'prompt' | 'none' {
  if (!input.changedOnDisk) return 'none';
  return input.dirty ? 'prompt' : 'reload';
}
