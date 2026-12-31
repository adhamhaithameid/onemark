/**
 * Writes the palettes that come from three colours into tokens.json, and the
 * message colours into every palette. Run it after a change here or in
 * derive.ts: `pnpm --filter @onemark/design-tokens palettes`.
 *
 * The three colours of each palette are the published ones of its project.
 */
import { readFileSync, writeFileSync } from 'node:fs';

import { deriveColours, messageColours, type ThemeSeed, type ThemeSide } from './derive.ts';

const seed = (background: string, text: string, accent: string): ThemeSeed => ({ background, text, accent });

export const SEEDS: Record<string, Record<ThemeSide, ThemeSeed>> = {
  solarized: { light: seed('#fdf6e3', '#586e75', '#268bd2'), dark: seed('#002b36', '#93a1a1', '#2aa198') },
  nord: { light: seed('#eceff4', '#2e3440', '#5e81ac'), dark: seed('#2e3440', '#d8dee9', '#88c0d0') },
  dracula: { light: seed('#fffbeb', '#1f1f1f', '#644ac9'), dark: seed('#282a36', '#f8f8f2', '#bd93f9') },
  gruvbox: { light: seed('#fbf1c7', '#3c3836', '#af3a03'), dark: seed('#282828', '#ebdbb2', '#fe8019') },
  catppuccin: { light: seed('#eff1f5', '#4c4f69', '#8839ef'), dark: seed('#1e1e2e', '#cdd6f4', '#cba6f7') },
  'tokyo-night': { light: seed('#e1e2e7', '#343b58', '#2e7de9'), dark: seed('#1a1b26', '#c0caf5', '#7aa2f7') },
  one: { light: seed('#fafafa', '#383a42', '#4078f2'), dark: seed('#282c34', '#abb2bf', '#61afef') },
  'rose-pine': { light: seed('#faf4ed', '#575279', '#b4637a'), dark: seed('#191724', '#e0def4', '#ebbcba') },
  everforest: { light: seed('#fdf6e3', '#5c6a72', '#8da101'), dark: seed('#2d353b', '#d3c6aa', '#a7c080') },
};

type Roles = Record<string, string>;
const file = new URL('../tokens.json', import.meta.url);
const tokens = JSON.parse(readFileSync(file, 'utf8')) as { palette: Record<string, Record<ThemeSide, Roles>> };
for (const [name, sides] of Object.entries(SEEDS)) {
  tokens.palette[name] = { light: deriveColours('light', sides.light), dark: deriveColours('dark', sides.dark) };
}
for (const [name, sides] of Object.entries(tokens.palette)) {
  for (const side of ['light', 'dark'] as const) {
    const roles = sides[side];
    const pages = ['background', 'surface', 'surface-raised'].map((role) => roles[role] as string);
    Object.assign(roles, messageColours(side, pages, name === 'contrast' ? 7 : undefined));
  }
}
// One role per line, and the small objects of the other parts on one line, as before.
const text = JSON.stringify(tokens, null, 2).replace(
  /\{\s*"bg": ("[^"]+"),\s*"border": ("[^"]+"),\s*"text": ("[^"]+")\s*\}/g,
  '{ "bg": $1, "border": $2, "text": $3 }',
);
writeFileSync(file, `${text}\n`);
