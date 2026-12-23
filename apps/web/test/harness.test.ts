// @vitest-environment jsdom
/**
 * The in-app harness module (onemark-76u.5.2): the picker override, the
 * config loader that keeps failures visible, and the two-phase scenario
 * the shell drives. All fakes; no shell, no window on screen.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  readHarnessOrError,
  runHarnessBootPhase,
  runKill9Scenario,
  type HarnessScenarioDependencies,
} from '../src/harness.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the config loader', () => {
  it('keeps failures visible instead of silently hiding them', async () => {
    vi.stubGlobal('window', {}); // no __TAURI_INTERNALS__: shellInvoke throws
    const load = await readHarnessOrError(true);
    expect(load.config).toBeNull();
    expect(load.error).toContain('not inside the Tauri shell');
  });

  it('reports a non-shell caller', async () => {
    const load = await readHarnessOrError(false);
    expect(load.config).toBeNull();
    expect(load.error).toBe('not the shell');
  });
});

function fakeDeps(seedText: string, fileText: string) {
  const calls: string[] = [];
  const markers: Array<Record<string, unknown>> = [];
  const sleeps: number[] = [];
  const texts: string[] = [];
  const deps: HarnessScenarioDependencies = {
    workspace: {
      openDocument: async () => {
        calls.push('open');
      },
      setDocumentText: (text) => {
        texts.push(text);
        calls.push(`text(${text.length})`);
      },
      tabs: () => [{ id: 'tab-1', saveState: 'pending', dirty: true }],
      tabState: () => ({ text: seedText }),
      save: async () => {},
    },
    storage: {
      list: async () => [{ name: 'note.md' }],
      read: async () => fileText,
    },
    writeMarker: async (state) => {
      markers.push(state);
      calls.push(`marker:${String(state.phase)}`);
    },
    sleep: async (ms) => {
      sleeps.push(ms);
      calls.push(`sleep(${ms})`);
    },
  };
  return { deps, calls, markers, sleeps, texts };
}

describe('the scenario', () => {
  it('ready: opens, types burst A, waits past the quiet period, appends burst B, reports ready', async () => {
    const h = fakeDeps('seed text', 'ignored');
    await runKill9Scenario({ file: 'note.md', phase: 'ready' }, h.deps);
    expect(h.calls[0]).toBe('open');
    expect(h.texts[0]).toContain('harness burst A marker');
    expect(h.texts[0]).toContain('seed text');
    expect(h.sleeps[0]).toBe(2_500);
    expect(h.texts[1]).toContain('harness burst B marker');
    expect(h.texts[1]).toContain('harness burst A marker');
    expect(h.markers).toEqual([
      { phase: 'ready-for-kill', saveState: 'pending', dirty: true },
    ]);
  });

  it('assert: reports both the tab text and the file text', async () => {
    const h = fakeDeps('recovered text', 'file text');
    await runKill9Scenario({ file: 'note.md', phase: 'assert' }, h.deps);
    expect(h.markers).toEqual([
      { phase: 'result', tabText: 'recovered text', fileText: 'file text' },
    ]);
  });

  it('a missing harness file lands in the marker as an error', async () => {
    const h = fakeDeps('seed', 'file');
    h.deps.storage.list = async () => [{ name: 'other.md' }];
    await runKill9Scenario({ file: 'note.md', phase: 'ready' }, h.deps);
    expect(h.markers[0]!.phase).toBe('error');
    expect(String(h.markers[0]!.error)).toContain('not in the workspace');
  });

  it('an unknown phase is reported, not executed', async () => {
    const h = fakeDeps('seed', 'file');
    await runKill9Scenario({ file: 'note.md', phase: 'bogus' }, h.deps);
    expect(h.markers).toEqual([{ phase: 'unknown-phase', wanted: 'bogus' }]);
    expect(h.texts).toEqual([]);
  });
});

describe('the boot phase hook', () => {
  it('runs the scenario only when the harness names a file', async () => {
    const h = fakeDeps('seed', 'file');
    const run = (file: string | null) =>
      runHarnessBootPhase({
        harness: { folder: '/ws', file, phase: 'ready' },
        workspace: h.deps.workspace,
        storage: h.deps.storage,
        writeMarker: h.deps.writeMarker,
        sleep: async () => {},
      });
    await run(null);
    expect(h.markers).toEqual([]);
    await run('note.md');
    expect(h.markers).toHaveLength(1);
  });
});
