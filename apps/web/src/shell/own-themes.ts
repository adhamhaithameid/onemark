/**
 * Themes that the user makes or gets from another person. A theme is data:
 * a name and three colours for each side. It holds no CSS, so a file from a
 * stranger can change colours and nothing else, and every choice stays
 * readable (`deriveColours`).
 */
import { deriveColours, theme as GITHUB, variableOf, type ThemeSeed, type ThemeSide } from '@onemark/design-tokens';

import type { KV } from './settings.js';

export interface OwnTheme {
  id: string;
  name: string;
  light: ThemeSeed;
  dark: ThemeSeed;
}

const KEY = 'onemark.themes';
const SIDES = ['light', 'dark'] as const;
const PARTS = ['background', 'text', 'accent'] as const;
/** More would fill the storage of a browser; nobody chooses from so many. */
const MOST_THEMES = 100;

const plain = (side: ThemeSide): ThemeSeed => ({
  background: GITHUB[side].background,
  text: GITHUB[side].text,
  accent: GITHUB[side].primary,
});
export const newTheme = (): Omit<OwnTheme, 'id'> => ({ name: 'My theme', light: plain('light'), dark: plain('dark') });

/** `#abc` and `#AABBCC` become `#rrggbb`; anything else is undefined. */
function colour(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(text)) return `#${[...text.slice(1)].map((c) => c + c).join('')}`;
  return /^#[0-9a-f]{6}$/.test(text) ? text : undefined;
}

function side(value: unknown, name: ThemeSide): ThemeSeed {
  if (value === undefined) return plain(name);
  const parts = value as Record<string, unknown> | null;
  const found = PARTS.map((part) => {
    const good = colour(parts?.[part]);
    if (good === undefined) throw new Error(`the ${name} side needs ${part} as a colour like #1f2328`);
    return [part, good];
  });
  return Object.fromEntries(found) as unknown as ThemeSeed;
}

/** Checks a theme from outside. Throws in words for the user. */
export function readTheme(value: unknown): Omit<OwnTheme, 'id'> {
  if (typeof value !== 'object' || value === null) throw new Error('the file is not a OneMark theme');
  const { name, light, dark } = value as Record<string, unknown>;
  if (light === undefined && dark === undefined) throw new Error('the file is not a OneMark theme');
  const clean = typeof name === 'string' ? name.replace(/\p{Cc}/gu, '').trim().slice(0, 60) : '';
  if (clean === '') throw new Error('the theme has no name');
  return { name: clean, light: side(light, 'light'), dark: side(dark, 'dark') };
}

export function readThemeFile(text: string): Omit<OwnTheme, 'id'> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('the file is not a OneMark theme');
  }
  return readTheme(value);
}
export const writeThemeFile = ({ name, light, dark }: Omit<OwnTheme, 'id'>): string =>
  `${JSON.stringify({ onemarkTheme: 1, name, light, dark }, null, 2)}\n`;

export interface OwnThemes {
  all(): readonly OwnTheme[];
  /** The theme of a palette setting, `own:<id>`. */
  of(palette: string): OwnTheme | undefined;
  /** Adds a theme, or replaces the one with the id. */
  save(theme: Omit<OwnTheme, 'id'>, id?: string): OwnTheme;
  remove(id: string): void;
}

export function createOwnThemes(kv: KV): OwnThemes {
  let themes: OwnTheme[] = [];
  try {
    const saved: unknown = JSON.parse(kv.getItem(KEY) ?? '[]');
    for (const entry of Array.isArray(saved) ? saved : []) {
      const { id } = entry as { id?: unknown };
      if (typeof id === 'string' && /^[a-z0-9-]{1,60}$/.test(id)) themes.push({ id, ...readTheme(entry) });
    }
  } catch {
    // a broken value costs the themes after it, never the start
  }
  const store = (): void => kv.setItem(KEY, JSON.stringify(themes));
  return {
    all: () => themes,
    of: (palette) => themes.find(({ id }) => palette === `own:${id}`),
    save(theme, id) {
      if (id === undefined && themes.length >= MOST_THEMES) throw new Error(`there is room for ${MOST_THEMES} themes`);
      const saved = { ...theme, id: id ?? crypto.randomUUID() };
      themes = themes.some((other) => other.id === id) ? themes.map((other) => (other.id === id ? saved : other)) : [...themes, saved];
      store();
      return saved;
    },
    remove(id) {
      themes = themes.filter((other) => other.id !== id);
      store();
    },
  };
}

/** The CSS variables of one side. */
export const themeVariables = (theme: Omit<OwnTheme, 'id'>, name: ThemeSide): Array<[string, string]> =>
  Object.entries(deriveColours(name, theme[name])).map(([role, value]) => [variableOf(role), value]);

const NAMES = SIDES.flatMap((name) => themeVariables(newTheme(), name).map(([variable]) => variable));

/** Puts the colours on an element, or takes them away. */
export function paintTheme(target: HTMLElement, theme: Omit<OwnTheme, 'id'> | undefined, name: ThemeSide): void {
  if (theme) for (const [variable, value] of themeVariables(theme, name)) target.style.setProperty(variable, value);
  else for (const variable of NAMES) target.style.removeProperty(variable);
}
