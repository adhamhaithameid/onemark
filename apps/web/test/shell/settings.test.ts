import { describe, expect, it } from 'vitest';

import { DEFAULT_SETTINGS, SETTINGS_KEY, fontFamily, loadSettings, nextTextSize, saveSettings, type KV } from '../../src/shell/settings.js';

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
    expect(loadSettings(kv)).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark', columns: '1' });
  });

  it('merges a change over the stored settings', () => {
    const kv = store();
    saveSettings(kv, { theme: 'light' });
    saveSettings(kv, { sort: 'title' });
    expect(loadSettings(kv)).toEqual({ ...DEFAULT_SETTINGS, theme: 'light', sort: 'title' });
  });
});

describe('a font by its name', () => {
  it('is one quoted font in CSS, whatever the name holds', () => {
    expect(fontFamily('Fira Sans')).toBe('"Fira Sans", var(--om-font-ui)');
    expect(fontFamily('x"; color: red; \\')).toBe('"x; color: red;", var(--om-font-ui)');
    expect(fontFamily('  ')).toBe('var(--om-font-ui)');
  });

  it('keeps the name, and drops a value that is not text', () => {
    const kv = store();
    expect(saveSettings(kv, { font: 'custom', fontName: 'Georgia' })).toMatchObject({ font: 'custom', fontName: 'Georgia' });
    kv.setItem(SETTINGS_KEY, '{"fontName":7,"palette":"neon"}');
    expect(loadSettings(kv)).toMatchObject({ fontName: '', palette: 'github' });
  });
});

describe('the size of the text', () => {
  it('goes step by step and stops at the ends', () => {
    expect([nextTextSize('16', 1), nextTextSize('16', -1)]).toEqual(['17', '15']);
    expect([nextTextSize('26', 1), nextTextSize('13', -1)]).toEqual(['26', '13']);
  });
});
