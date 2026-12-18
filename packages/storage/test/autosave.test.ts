import { describe, expect, it, vi } from 'vitest';
import { AutosaveController, type AutosaveState } from '../src/index.js';

/**
 * AutosaveController (onemark-76u.5, made serial for onemark-b97): the quiet
 * period writes the latest text once; saveNow writes at once. One write runs
 * at a time per controller, because two atomic writes for one document share
 * one temp file and one journal entry — an older write that lands last would
 * replace newer text on disk while the tab shows clean. Every write here is
 * held until the test releases it, so each order is forced, never timed.
 */

/** A write double: every call starts at once and stays open until settled. */
function gatedWrite() {
  const started: string[] = [];
  const held: Array<{ release(): void; fail(error: Error): void }> = [];
  const write = (content: string): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      started.push(content);
      held.push({ release: () => void resolve(), fail: (error) => void reject(error) });
    });
  /** Lets the oldest open write land, then lets the controller continue. */
  async function settle(): Promise<void> {
    held.shift()?.release();
    await vi.advanceTimersByTimeAsync(0);
  }
  async function failOldest(error: Error): Promise<void> {
    held.shift()?.fail(error);
    await vi.advanceTimersByTimeAsync(0);
  }
  return { started, write, settle, failOldest };
}

describe('AutosaveController', () => {
  it('debounces schedules and saves the latest content once', async () => {
    vi.useFakeTimers();
    try {
      const saved: string[] = [];
      const controller = new AutosaveController({
        write: async (content) => {
          saved.push(content);
        },
        intervalMs: 1000,
      });
      controller.schedule('v1');
      controller.schedule('v2');
      controller.schedule('v3');
      await vi.advanceTimersByTimeAsync(1000);
      expect(saved).toEqual(['v3']); // trailing edge, latest wins
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not schedule after dispose', async () => {
    vi.useFakeTimers();
    try {
      const saved: string[] = [];
      const controller = new AutosaveController({
        write: async (content) => {
          saved.push(content);
        },
        intervalMs: 1000,
      });
      controller.dispose();
      controller.schedule('late');
      await vi.advanceTimersByTimeAsync(2000);
      expect(saved).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('dispose cancels a quiet period that already runs', async () => {
    vi.useFakeTimers();
    try {
      const saved: string[] = [];
      const controller = new AutosaveController({
        write: async (content) => {
          saved.push(content);
        },
        intervalMs: 1000,
      });
      controller.schedule('waiting');
      controller.dispose();
      await vi.advanceTimersByTimeAsync(2000);
      expect(saved).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('saveNow writes immediately; a failure reaches onError instead of throwing out of schedule', async () => {
    vi.useFakeTimers();
    try {
      const errors: string[] = [];
      const controller = new AutosaveController({
        write: async (content) => {
          if (content === 'boom') throw new Error('disk full');
        },
        onError: (error) => errors.push((error as Error).message),
        intervalMs: 1000,
      });
      await controller.saveNow('fine');
      controller.schedule('boom');
      await vi.advanceTimersByTimeAsync(1000);
      expect(errors).toEqual(['disk full']);
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('saveNow rejects when the caller awaits it directly', async () => {
    const controller = new AutosaveController({
      write: async () => {
        throw new Error('disk full');
      },
    });
    await expect(controller.saveNow('x')).rejects.toThrow('disk full');
    controller.dispose();
  });

  it('cancel ends the quiet period; a later schedule works again', async () => {
    vi.useFakeTimers();
    try {
      const gate = gatedWrite();
      const controller = new AutosaveController({ write: gate.write, intervalMs: 1000 });
      controller.schedule('forgotten');
      controller.cancel();
      await vi.advanceTimersByTimeAsync(2000);
      expect(gate.started).toEqual([]);
      controller.schedule('kept');
      await vi.advanceTimersByTimeAsync(1000);
      expect(gate.started).toEqual(['kept']);
      await gate.settle();
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('never runs two writes at once: text from during a write waits for it', async () => {
    vi.useFakeTimers();
    try {
      const gate = gatedWrite();
      const controller = new AutosaveController({ write: gate.write, intervalMs: 1000 });
      controller.schedule('v1');
      await vi.advanceTimersByTimeAsync(1000); // write('v1') starts and stays open
      controller.schedule('v2');
      await vi.advanceTimersByTimeAsync(1000);
      expect(gate.started).toEqual(['v1']);
      await gate.settle();
      // v2 already waited its quiet period, so it starts at once.
      expect(gate.started).toEqual(['v1', 'v2']);
      await gate.settle();
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('saveNow waits for the write in flight, so older text never lands after newer', async () => {
    vi.useFakeTimers();
    try {
      const gate = gatedWrite();
      const controller = new AutosaveController({ write: gate.write, intervalMs: 1000 });
      controller.schedule('old');
      await vi.advanceTimersByTimeAsync(1000);
      const now = controller.saveNow('new');
      await vi.advanceTimersByTimeAsync(0);
      expect(gate.started).toEqual(['old']);
      await gate.settle();
      expect(gate.started).toEqual(['old', 'new']);
      await gate.settle();
      await now;
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('saveNow cancels the quiet period: one write, not two', async () => {
    vi.useFakeTimers();
    try {
      const gate = gatedWrite();
      const controller = new AutosaveController({ write: gate.write, intervalMs: 1000 });
      controller.schedule('typed');
      const saved = controller.saveNow('typed');
      await gate.settle();
      await saved;
      await vi.advanceTimersByTimeAsync(5000);
      expect(gate.started).toEqual(['typed']);
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a failed write goes to onError, and the newer text behind it still writes', async () => {
    vi.useFakeTimers();
    try {
      const gate = gatedWrite();
      const errors: unknown[] = [];
      const controller = new AutosaveController({
        write: gate.write,
        intervalMs: 1000,
        onError: (error) => errors.push(error),
      });
      controller.schedule('bad');
      await vi.advanceTimersByTimeAsync(1000);
      controller.schedule('good');
      await vi.advanceTimersByTimeAsync(1000);
      await gate.failOldest(new Error('disk full'));
      expect(errors).toEqual([new Error('disk full')]);
      expect(gate.started).toEqual(['bad', 'good']);
      await gate.settle();
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('an awaited save that waits behind a failed write still lands', async () => {
    vi.useFakeTimers();
    try {
      const gate = gatedWrite();
      const controller = new AutosaveController({ write: gate.write, intervalMs: 1000 });
      controller.schedule('old');
      await vi.advanceTimersByTimeAsync(1000);
      const now = controller.saveNow('new');
      await gate.failOldest(new Error('disk full'));
      expect(gate.started).toEqual(['old', 'new']);
      await gate.settle();
      await expect(now).resolves.toBeUndefined();
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports saving, then saved or failed', async () => {
    vi.useFakeTimers();
    try {
      const gate = gatedWrite();
      const states: AutosaveState[] = [];
      const controller = new AutosaveController({
        write: gate.write,
        intervalMs: 1000,
        onState: (state) => states.push(state),
      });
      const saved = controller.saveNow('v1');
      expect(states).toEqual(['saving']);
      await gate.settle();
      await saved;
      expect(states).toEqual(['saving', 'saved']);

      // The rejection is expected before it happens, so nothing is unhandled.
      const failed = expect(controller.saveNow('v2')).rejects.toThrow('disk full');
      await gate.failOldest(new Error('disk full'));
      await failed;
      expect(states).toEqual(['saving', 'saved', 'saving', 'failed']);
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses a maxWaitMs that is not positive', () => {
    const options = { write: async () => {}, maxWaitMs: 0 };
    expect(() => new AutosaveController(options)).toThrow(RangeError);
  });

  it('maxWait writes although the typing never pauses for the quiet period', async () => {
    vi.useFakeTimers();
    try {
      const gate = gatedWrite();
      const controller = new AutosaveController({
        write: gate.write,
        intervalMs: 1000,
        maxWaitMs: 1000,
      });
      controller.schedule('v1');
      await vi.advanceTimersByTimeAsync(600);
      controller.schedule('v2');
      await vi.advanceTimersByTimeAsync(600); // the max wait ends at 1000 ms
      expect(gate.started).toEqual(['v2']);
      await gate.settle();

      // Typing after that write starts a new quiet period and a new max wait.
      controller.schedule('v3');
      await vi.advanceTimersByTimeAsync(600);
      controller.schedule('v4');
      await vi.advanceTimersByTimeAsync(600);
      expect(gate.started).toEqual(['v2', 'v4']);
      await gate.settle();
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
