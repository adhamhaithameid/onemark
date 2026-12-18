// Settings (onemark-4mr.7): theme, editor font, editor width, default mode,
// spellcheck — persisted per device through the injected KV store (app
// metadata, Notes-only UI). Pure module tests + the shell panel wiring.

import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  loadSettings,
  saveSettings,
  type Settings,
} from '../../src/shell/settings.js';
import type { KV } from '../../src/shell/mode.js';

function memoryKV(): KV {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

describe('settings store (onemark-4mr.7)', () => {
  it('returns defaults when nothing is stored', () => {
    expect(loadSettings(memoryKV())).toEqual(DEFAULT_SETTINGS);
  });

  it('round-trips a partial change and keeps other fields', () => {
    const kv = memoryKV();
    saveSettings(kv, { theme: 'dark' });
    expect(loadSettings(kv)).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark' });
    saveSettings(kv, { spellcheck: true });
    expect(loadSettings(kv)).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark', spellcheck: true });
  });

  it('writes the documented key', () => {
    const kv = memoryKV();
    saveSettings(kv, { defaultMode: 'notes' });
    expect(kv.getItem(SETTINGS_KEY)).toBeTruthy();
    expect(JSON.parse(kv.getItem(SETTINGS_KEY) as string)).toMatchObject({
      defaultMode: 'notes',
    });
  });

  it('rejects unknown values instead of trusting the blob', () => {
    const kv = memoryKV();
    kv.setItem(
      SETTINGS_KEY,
      JSON.stringify({ theme: 'neon', editorFont: 'wingdings', editorWidth: 42, defaultMode: 'stealth', spellcheck: 'yes' }),
    );
    expect(loadSettings(kv)).toEqual(DEFAULT_SETTINGS);
  });

  it('survives a corrupt blob', () => {
    const kv = memoryKV();
    kv.setItem(SETTINGS_KEY, 'not json at all');
    expect(loadSettings(kv)).toEqual(DEFAULT_SETTINGS);
  });

  it('round-trips the live-view marker style (Q1: Obsidian or Typora)', () => {
    const kv = memoryKV();
    expect(loadSettings(kv).liveStyle).toBe('element');
    saveSettings(kv, { liveStyle: 'block' });
    expect(loadSettings(kv)).toEqual({ ...DEFAULT_SETTINGS, liveStyle: 'block' });
    saveSettings(kv, { liveStyle: 'element' });
    expect(loadSettings(kv).liveStyle).toBe('element');
  });

  it('rejects an unknown live style instead of trusting the blob', () => {
    const kv = memoryKV();
    kv.setItem(SETTINGS_KEY, JSON.stringify({ liveStyle: 'wysiwyg' }));
    expect(loadSettings(kv)).toEqual(DEFAULT_SETTINGS);
  });
});
