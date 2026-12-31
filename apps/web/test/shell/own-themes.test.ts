// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { contrast, palette } from '@onemark/design-tokens';

import { createOwnThemes, newTheme, paintTheme, readThemeFile, themeVariables, writeThemeFile } from '../../src/shell/own-themes.js';
import { loadSettings, PALETTES, saveSettings, type KV } from '../../src/shell/settings.js';

const store = (start: Record<string, string> = {}): KV => {
  const values = new Map(Object.entries(start));
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value), removeItem: (key) => void values.delete(key) };
};

describe('a theme file', () => {
  it('goes out and comes back the same', () => {
    const theme = { ...newTheme(), name: 'Sea' };
    expect(readThemeFile(writeThemeFile(theme))).toEqual(theme);
  });

  it('takes short colours, and fills a side that is missing', () => {
    const theme = readThemeFile('{"name":" Sea ","dark":{"background":"#012","text":"#FFF","accent":"#0af"}}');
    expect(theme.name).toBe('Sea');
    expect(theme.dark).toEqual({ background: '#001122', text: '#ffffff', accent: '#00aaff' });
    expect(theme.light).toEqual(newTheme().light);
  });

  it.each([
    ['not JSON', 'no'],
    ['another file', '{"name":"x"}'],
    ['a list', '[]'],
    ['no name', '{"light":{"background":"#fff","text":"#000","accent":"#00f"}}'],
    ['CSS in a colour', '{"name":"x","light":{"background":"url(https://x.example)","text":"#000","accent":"#00f"}}'],
    ['a colour that ends the rule', '{"name":"x","light":{"background":"#fff;}*{display:none","text":"#000","accent":"#00f"}}'],
    ['a side that is null', '{"name":"x","light":null}'],
  ])('refuses %s', (_what, text) => {
    expect(() => readThemeFile(text)).toThrow();
  });
});

describe('the themes of the user', () => {
  it('stay after a new start, change and go', () => {
    const kv = store();
    const themes = createOwnThemes(kv);
    const { id } = themes.save({ ...newTheme(), name: 'A' });
    themes.save({ ...newTheme(), name: 'B' }, id);
    const again = createOwnThemes(kv);
    expect(again.all().map(({ name }) => name)).toEqual(['B']);
    expect(again.of(`own:${id}`)?.name).toBe('B');
    again.remove(id);
    expect(createOwnThemes(kv).all()).toEqual([]);
  });

  it('a broken value never stops the start', () => {
    for (const value of ['{', '7', 'null', '[null]', '[{"id":"a"}]']) expect(createOwnThemes(store({ 'onemark.themes': value })).all()).toEqual([]);
  });

  it('paints an element and cleans it', () => {
    const box = document.createElement('div');
    paintTheme(box, newTheme(), 'dark');
    expect(box.style.getPropertyValue('--om-bg')).toBe('#0d1117');
    const colours = Object.fromEntries(themeVariables(newTheme(), 'dark'));
    expect(contrast(colours['--om-text']!, colours['--om-bg']!)).toBeGreaterThan(7);
    paintTheme(box, undefined, 'dark');
    expect(box.style).toHaveLength(0);
  });
});

describe('the setting for colours', () => {
  it('names each palette of the tokens', () => {
    expect(Object.keys(PALETTES).sort()).toEqual(['github', ...Object.keys(palette)].sort());
  });

  it('takes a known palette or a theme of the user, and nothing else', () => {
    const kv = store();
    for (const good of ['nord', 'own:abc-1']) expect(saveSettings(kv, { palette: good }).palette).toBe(good);
    for (const bad of ['toString', 'own:', 'own:"]{}', 'neon']) {
      saveSettings(kv, { palette: bad });
      expect(loadSettings(kv).palette).toBe('github');
    }
  });

  it('keeps the library between its limits', () => {
    const kv = store();
    for (const [width, kept] of [[10, 180], [300, 300], [9999, 420]] as const) {
      saveSettings(kv, { navWidth: width });
      expect(loadSettings(kv).navWidth).toBe(kept);
    }
  });
});
