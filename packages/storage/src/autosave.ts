/**
 * Autosave timing (onemark-76u.5; serialised for onemark-b97).
 *
 * The rule: one document has one write in flight at a time. Two atomic
 * writes for one document share one temp file and one journal entry, so an
 * older write that lands last replaces newer text while the tab shows
 * clean. Text that arrives during a write waits; the newest waiting text is
 * written when the write lands.
 *
 * Timing: `schedule` restarts a quiet period (`intervalMs`; PRD v2 says
 * 1000 ms) and the latest text is written once when it ends. `maxWaitMs`
 * bounds the wait from the first unsaved change, so typing that never pauses
 * still writes once per interval. A crash then loses at most one interval.
 *
 * A failed write goes to `onError` and `onState`; autosave never throws into
 * the editor. `saveNow` is the flush: it cancels the quiet period, waits for
 * a write in flight, and rejects when its own write fails.
 */

/** One write of the controller: 'saving' when it starts, then its result. */
export type AutosaveState = 'saving' | 'saved' | 'failed';

export interface AutosaveControllerOptions {
  /** The atomic write to perform (callers compose writeAtomic + seam). */
  write(content: string): Promise<void>;
  /** Quiet period before a scheduled save fires. Default 1000 (PRD v2). */
  intervalMs?: number;
  /**
   * Longest wait from the first unsaved change to a write, for typing that
   * never pauses. Default: none, so only the quiet period decides.
   */
  maxWaitMs?: number;
  /** Receives each failed write; without it, failures stay silent. */
  onError?: (error: unknown) => void;
  /** Reports each write: 'saving' when it starts, then 'saved' or 'failed'. */
  onState?: (state: AutosaveState) => void;
}

/** A caller that awaits one write (`saveNow`). */
type Settled = { resolve(): void; reject(error: unknown): void };

/** Text that waits for its turn, with the callers awaiting that write. */
interface Waiting {
  content: string;
  waiters: Settled[];
}

export class AutosaveController {
  private readonly write: (content: string) => Promise<void>;
  private readonly intervalMs: number;
  private readonly maxWaitMs: number | undefined;
  private readonly onError: ((error: unknown) => void) | undefined;
  private readonly onState: ((state: AutosaveState) => void) | undefined;
  private quiet: ReturnType<typeof setTimeout> | undefined;
  private maxWait: ReturnType<typeof setTimeout> | undefined;
  /** The latest text; its quiet period has not ended. */
  private latest: string | undefined;
  private waiting: Waiting | undefined;
  private writing = false;
  private disposed = false;

  constructor(options: AutosaveControllerOptions) {
    this.write = options.write;
    this.intervalMs = options.intervalMs ?? 1000;
    this.maxWaitMs = options.maxWaitMs;
    this.onError = options.onError;
    this.onState = options.onState;
    if (this.maxWaitMs !== undefined && !(this.maxWaitMs > 0)) {
      throw new RangeError('maxWaitMs must be greater than zero');
    }
  }

  /** The text changed: the quiet period starts again. */
  schedule(content: string): void {
    if (this.disposed) return;
    this.latest = content;
    if (this.quiet !== undefined) clearTimeout(this.quiet);
    this.quiet = setTimeout(() => this.due(), this.intervalMs);
    // The max wait counts from the first unsaved change, not from this one.
    if (this.maxWaitMs !== undefined && this.maxWait === undefined) {
      this.maxWait = setTimeout(() => this.due(), this.maxWaitMs);
    }
  }

  /**
   * Writes now. Cancels the quiet period, waits for a write in flight, and
   * rejects when the write of this text fails. Text that already waited for
   * its turn is replaced: the newest text is written.
   */
  saveNow(content: string): Promise<void> {
    this.latest = undefined;
    this.clearTimers();
    return new Promise<void>((resolve, reject) => {
      this.enqueue(content, [{ resolve, reject }]);
    });
  }

  /**
   * Ends the quiet period and forgets text that only waited for it. Later
   * schedules work again. A write in flight lands, and an awaited `saveNow`
   * still runs.
   */
  cancel(): void {
    this.latest = undefined;
    this.clearTimers();
    if (this.waiting && this.waiting.waiters.length === 0) this.waiting = undefined;
  }

  /** `cancel`, for good: `schedule` stays a no-op afterwards. */
  dispose(): void {
    this.disposed = true;
    this.cancel();
  }

  /** A timer ended: the latest text waits for its write. */
  private due(): void {
    this.clearTimers();
    const content = this.latest;
    this.latest = undefined;
    if (content === undefined) return;
    this.enqueue(content, []);
  }

  private enqueue(content: string, waiters: Settled[]): void {
    if (this.waiting) {
      this.waiting.content = content;
      this.waiting.waiters.push(...waiters);
    } else {
      this.waiting = { content, waiters };
    }
    this.pump();
  }

  /** Starts the waiting write when no write is in flight. */
  private pump(): void {
    if (this.writing || !this.waiting) return;
    const { content, waiters } = this.waiting;
    this.waiting = undefined;
    this.writing = true;
    void this.run(content, waiters).then(() => {
      this.writing = false;
      this.pump();
    });
  }

  /** Runs one write and settles its waiters. Never rejects. */
  private async run(content: string, waiters: Settled[]): Promise<void> {
    let failure: { error: unknown } | undefined;
    report(() => this.onState?.('saving'));
    try {
      await this.write(content);
    } catch (error) {
      failure = { error };
      report(() => this.onError?.(error));
    }
    report(() => this.onState?.(failure ? 'failed' : 'saved'));
    for (const waiter of waiters) {
      if (failure) waiter.reject(failure.error);
      else waiter.resolve();
    }
  }

  private clearTimers(): void {
    if (this.quiet !== undefined) clearTimeout(this.quiet);
    if (this.maxWait !== undefined) clearTimeout(this.maxWait);
    this.quiet = undefined;
    this.maxWait = undefined;
  }
}

/** Calls a listener. A throwing listener never stops the write chain. */
function report(listener: () => void): void {
  try {
    listener();
  } catch {
    // The listener's error is not the write's: the chain continues.
  }
}
