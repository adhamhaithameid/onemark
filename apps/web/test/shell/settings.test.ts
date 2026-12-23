import { describe, expect, it } from 'vitest';

import { DEFAULT_SETTINGS, SETTINGS_KEY, loadSettings, saveSettings, type KV } from '../../src/shell/settings.js';

function store(initial?: string): KV {
  const map = new Map<string, string>(initial === undefined ? [] : [[SETTINGS_KEY, initial]]);
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

describe('settings', () => {
  it('starts with the defaults, also from a broken value', () => {
    for (const kv of [store(), store('{ broken'), store('null'), store('[]')]) {
      expect(loadSettings(kv)).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('keeps valid fields and replaces invalid ones', () => {
    const kv = store(JSON.stringify({ theme: 'dark', editor: 'vim', spellcheck: 'yes', sidebar: false, extra: 1 }));
    expect(loadSettings(kv)).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark', sidebar: false });
  });

  it('merges a change over the stored settings', () => {
    const kv = store();
    saveSettings(kv, { theme: 'light' });
    saveSettings(kv, { sort: 'title' });
    expect(loadSettings(kv)).toEqual({ ...DEFAULT_SETTINGS, theme: 'light', sort: 'title' });
  });
});
