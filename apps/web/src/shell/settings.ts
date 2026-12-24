/**
 * Settings: one JSON value in the app data of this device. Every field is
 * checked on load, so an old or broken value falls back to its default.
 */

/** Minimal key-value store: localStorage on the web, app data in the shell. */
export interface KV {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const CHOICES = {
  theme: ['system', 'light', 'dark'],
  /** The colours; each has a light and a dark side. */
  palette: ['github', 'paper', 'forest', 'ink', 'contrast'],
  /** Font of the text in both views; `custom` takes `fontName`. */
  font: ['system', 'serif', 'mono', 'custom'],
  /** Size of the text in the note, in pixels. */
  textSize: ['13', '14', '15', '16', '17', '18', '20', '22', '26'],
  lineHeight: ['tight', 'normal', 'loose'],
  /** Space between paragraphs. */
  paragraphs: ['small', 'medium', 'large'],
  /** Width of the text column. */
  width: ['comfortable', 'wide'],
  /** The editor that Edit opens. */
  editor: ['live', 'source', 'split'],
  /** Live editor: show markers for the element (Obsidian) or the line (Typora). */
  liveStyle: ['element', 'block'],
  sort: ['modified', 'title'],
  /** Wide windows: the note; with the list; with the library too. */
  columns: ['3', '2', '1'],
} as const;

type Choices = { [K in keyof typeof CHOICES]: (typeof CHOICES)[K][number] };

export interface Settings extends Choices {
  /** A font of this device, by its name. */
  fontName: string;
  spellcheck: boolean;
  /** Keep the line of the cursor in the middle while the user writes. */
  typewriter: boolean;
  /** The panel with contents and links. */
  info: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  palette: 'github',
  font: 'system',
  fontName: '',
  textSize: '16',
  lineHeight: 'normal',
  paragraphs: 'medium',
  width: 'comfortable',
  editor: 'live',
  liveStyle: 'element',
  sort: 'modified',
  spellcheck: true,
  typewriter: false,
  columns: '3',
  info: false,
};

/** The name as CSS: always one quoted font, never more than that. */
export function fontFamily(name: string): string {
  const clean = name.replace(/["\\\p{Cc}]/gu, '').trim().slice(0, 100);
  return clean === '' ? 'var(--om-font-ui)' : `"${clean}", var(--om-font-ui)`;
}

/** One size bigger or smaller; the ends stay. */
export function nextTextSize(size: Settings['textSize'], step: 1 | -1): Settings['textSize'] {
  const sizes = CHOICES.textSize;
  return sizes[Math.max(0, Math.min(sizes.length - 1, sizes.indexOf(size) + step))] as Settings['textSize'];
}

export const SETTINGS_KEY = 'onemark.settings';

export function loadSettings(kv: KV): Settings {
  let stored: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(kv.getItem(SETTINGS_KEY) ?? '{}');
    if (typeof parsed === 'object' && parsed !== null) stored = parsed as Record<string, unknown>;
  } catch {
    // broken value: use the defaults
  }
  // Before the three layouts there was one switch for the library.
  if (stored['sidebar'] === false) stored['columns'] ??= '1';
  const valid = Object.entries(DEFAULT_SETTINGS).map(([key, fallback]) => {
    const value = stored[key];
    const choices: readonly unknown[] | undefined = CHOICES[key as keyof typeof CHOICES];
    const ok = choices ? choices.includes(value) : typeof value === typeof fallback;
    return [key, ok ? value : fallback] as const;
  });
  return Object.fromEntries(valid) as unknown as Settings;
}

/** Merges a change over the stored settings and saves the result. */
export function saveSettings(kv: KV, change: Partial<Settings>): Settings {
  const merged = { ...loadSettings(kv), ...change };
  kv.setItem(SETTINGS_KEY, JSON.stringify(merged));
  return merged;
}
