/**
 * The provider-agnostic watch core (onemark-g61.5).
 *
 * A platform watcher (the Tauri folder provider's notify stream, task 2.6's
 * successor) delivers raw filesystem events into `push`; this core applies
 * the ignore rules, coalesces bursts (a git pull touches dozens of files in
 * a second), and delivers ONE batch per quiet period. The consumer updates
 * the tree and the open tabs from the batch once — no flicker, and tab state
 * is read once per burst, so dirty tabs never race a partially applied
 * change.
 *
 * The core owns no I/O and no platform handles: it is pure timing and
 * filtering, deterministic under fake timers, so the contract runs anywhere.
 * Providers normalize their native events to `RawWatchEvent` before `push`
 * (a rename arrives as delete + create, the same normalization the v1
 * watcher used).
 */

export interface RawWatchEvent {
  /** Slash-separated path from the provider root; no leading slash. */
  path: string;
  kind: 'file' | 'folder';
  type: 'created' | 'modified' | 'deleted';
}

export interface WatchBatch {
  /** Latest event per path, sorted by path in UTF-16 code-unit order. */
  readonly events: readonly RawWatchEvent[];
  /** Epoch ms when the batch was flushed. */
  readonly at: number;
}

/** Quiet period that must elapse before a batch is delivered. */
export const DEBOUNCE_MS = 100;
/**
 * Upper bound from the FIRST event of a window to its delivery, so a
 * continuous stream still gets consumed instead of starving forever.
 */
export const MAX_WAIT_MS = 1000;

/** Segment names that are always ignored, whatever their kind. */
const IGNORED_SEGMENTS = new Set(['.git', 'node_modules']);

/** Folders that hold no notes of the user, or notes that are deleted. */
export const isHiddenFolder = (name: string): boolean => name.startsWith('.') || IGNORED_SEGMENTS.has(name);

/**
 * The ignore rules (onemark-g61.5): `.git`, `node_modules`, and every
 * dot-directory — at any depth, with their whole subtrees. A dot-FILE at the
 * root (`.hidden.md`) is not a dot-directory and stays visible. Name matches
 * are exact and case-sensitive (POSIX rules).
 */
export function isIgnoredWatchEvent(event: RawWatchEvent): boolean {
  const segments = event.path.split('/');
  const ancestors = segments.slice(0, -1);
  for (const segment of ancestors) {
    if (IGNORED_SEGMENTS.has(segment) || segment.startsWith('.')) return true;
  }
  const last = segments[segments.length - 1];
  if (last === undefined) return false;
  if (IGNORED_SEGMENTS.has(last)) return true;
  return event.kind === 'folder' && last.startsWith('.');
}

type BatchHandler = (batch: WatchBatch) => void;

/**
 * Feeds raw events, emits coalesced batches. Pushes after `dispose` are
 * no-ops. Delivery order across batches matches arrival order of the events
 * that opened each window.
 */
export class WatchCore {
  private readonly debounceMs: number;
  private readonly maxWaitMs: number;
  private readonly handlers = new Set<BatchHandler>();
  private readonly pending = new Map<string, RawWatchEvent>();

  private debounceTimer: ReturnType<typeof setTimeout> | undefined;
  private maxWaitTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  constructor(options?: { debounceMs?: number; maxWaitMs?: number }) {
    this.debounceMs = options?.debounceMs ?? DEBOUNCE_MS;
    this.maxWaitMs = options?.maxWaitMs ?? MAX_WAIT_MS;
  }

  /** Subscribes to batches. The returned function unsubscribes. */
  onBatch(handler: BatchHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  /** Feeds one raw platform event. Ignored paths are dropped here. */
  push(event: RawWatchEvent): void {
    if (this.disposed || isIgnoredWatchEvent(event)) return;
    const firstOfWindow = !this.debounceTimer && !this.maxWaitTimer;
    this.pending.set(event.path, event); // latest wins per path
    // Reset the quiet period, but never the max wait.
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => this.flush(), this.debounceMs);
    if (firstOfWindow) {
      this.maxWaitTimer = setTimeout(() => this.flush(), this.maxWaitMs);
    }
  }

  /** Delivers the pending batch now, if one is due. */
  flush(): void {
    if (this.disposed || this.pending.size === 0) return;
    this.clearTimers();
    const events = [...this.pending.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    this.pending.clear();
    const batch: WatchBatch = { events, at: Date.now() };
    for (const handler of this.handlers) handler(batch);
  }

  /** Stops the core: pending events are dropped, no delivery afterwards. */
  dispose(): void {
    this.disposed = true;
    this.clearTimers();
    this.pending.clear();
  }

  private clearTimers(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    if (this.maxWaitTimer) clearTimeout(this.maxWaitTimer);
    this.debounceTimer = undefined;
    this.maxWaitTimer = undefined;
  }
}
