// Mode architecture (onemark-4mr.9/4mr.10): one shared core, two shell
// compositions driven by capability flags (ADR-0025). The launch rule is
// DECIDED (2026-11-15): a file open starts Viewer; no file resumes the
// last-used mode. Persistence goes through an injected KV store so the rules
// test without a browser.

import { describe, expect, it } from 'vitest';

import {
  MODE_CONFIGS,
  MODE_SETTING_KEY,
  loadLastMode,
  otherMode,
  resolveLaunchMode,
  saveLastMode,
  type AppMode,
  type KV,
} from '../../src/shell/mode.js';

function memoryKV(): KV {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

describe('mode capability configs (ADR-0025 matrix)', () => {
  it('gives Viewer no library capabilities and no app metadata writes', () => {
    const viewer = MODE_CONFIGS['viewer'];
    expect(viewer).toEqual({
      library: false,
      tabs: false,
      quickOpen: false,
      commandPalette: false,
      liveView: false,
      autosave: false,
      writesAppMetadata: false,
    });
  });

  it('gives Notes the library capabilities and app metadata writes', () => {
    const notes = MODE_CONFIGS['notes'];
    expect(notes.library).toBe(true);
    expect(notes.tabs).toBe(true);
    expect(notes.quickOpen).toBe(true);
    expect(notes.commandPalette).toBe(true);
    expect(notes.writesAppMetadata).toBe(true);
  });

  it('has exactly the two accepted modes', () => {
    expect(Object.keys(MODE_CONFIGS).sort()).toEqual(['notes', 'viewer']);
  });
});

describe('launch rule (decided 2026-11-15)', () => {
  it('starts Viewer when a file is opened, whatever the last mode was', () => {
    expect(resolveLaunchMode({ fileOpened: true, lastMode: 'notes' })).toBe('viewer');
    expect(resolveLaunchMode({ fileOpened: true, lastMode: 'viewer' })).toBe('viewer');
    expect(resolveLaunchMode({ fileOpened: true })).toBe('viewer');
  });

  it('resumes the last-used mode on a launch with no file', () => {
    expect(resolveLaunchMode({ fileOpened: false, lastMode: 'notes' })).toBe('notes');
    expect(resolveLaunchMode({ fileOpened: false, lastMode: 'viewer' })).toBe('viewer');
  });

  it('falls back to Viewer when no mode was ever recorded', () => {
    expect(resolveLaunchMode({ fileOpened: false })).toBe('viewer');
  });
});

describe('last-mode persistence', () => {
  it('round-trips through the injected KV store', () => {
    const kv = memoryKV();
    expect(loadLastMode(kv)).toBeUndefined();
    saveLastMode(kv, 'notes');
    expect(loadLastMode(kv)).toBe('notes');
    saveLastMode(kv, 'viewer');
    expect(loadLastMode(kv)).toBe('viewer');
  });

  it('writes the documented setting key', () => {
    const kv = memoryKV();
    saveLastMode(kv, 'notes');
    expect(kv.getItem(MODE_SETTING_KEY)).toBe('notes');
  });

  it('rejects an unknown stored value instead of trusting it', () => {
    const kv = memoryKV();
    kv.setItem(MODE_SETTING_KEY, 'stealth');
    expect(loadLastMode(kv)).toBeUndefined();
  });
});

describe('mode switching', () => {
  it('pairs the two modes', () => {
    const modes: AppMode[] = ['viewer', 'notes'];
    for (const mode of modes) {
      expect(otherMode(mode)).not.toBe(mode);
      expect(modes).toContain(otherMode(mode));
    }
  });
});
