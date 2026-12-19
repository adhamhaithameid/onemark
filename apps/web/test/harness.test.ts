// @vitest-environment jsdom
/**
 * The in-app harness module (onemark-76u.5.2): the picker override, the
 * config loader that keeps failures visible, and the two-phase scenario
 * the shell drives. All fakes; no shell, no window on screen.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  pickFolderWithHarnessOverride,
  readHarnessOrError,
  runKill9Scenario,
  type HarnessScenarioDependencies,
} from '../src/harness.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the picker override', () => {
  it('answers the harness folder without touching the dialog', async () => {
    const invoke = vi.fn(async () => ({ folder: '/tmp/harness-ws' }));
    const openDialog = vi.fn(async () => null);
    const picked = await pickFolderWithHarnessOverride(invoke, openDialog);
    expect(picked).toBe('/tmp/harness-ws');
    expect(openDialog).not.toHaveBeenCalled();
  });

  it('falls back to the dialog when the config is absent', async () => {
    const invoke = vi.fn(async () => null);
    const openDialog = vi.fn(async () => '/picked');
    expect(await pickFolderWithHarnessOverride(invoke, openDialog)).toBe('/picked');
    expect(openDialog).toHaveBeenCalledTimes(1);
  });

  it('falls back when the config command fails', async () => {
    const invoke = vi.fn(async () => {
      throw new Error('command not registered');
    });
    const openDialog = vi.fn(async () => '/picked');
    expect(await pickFolderWithHarnessOverride(invoke, openDialog)).toBe('/picked');
  });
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

describe('the scenario', () => {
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
        tabs: () => [{ id: 'tab-1' }],
        tabState: () => ({ text: seedText }),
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

  it('ready: opens, types burst A, waits past the quiet period, appends burst B, reports ready', async () => {
    const h = fakeDeps('seed text', 'ignored');
    await runKill9Scenario({ file: 'note.md', phase: 'ready' }, h.deps);
    expect(h.calls[0]).toBe('open');
    expect(h.texts[0]).toContain('harness burst A marker');
    expect(h.texts[0]).toContain('seed text');
    expect(h.sleeps[0]).toBe(2_500);
    expect(h.texts[1]).toContain('harness burst B marker');
    expect(h.texts[1]).toContain('harness burst A marker');
    expect(h.markers).toEqual([{ phase: 'ready-for-kill' }]);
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
