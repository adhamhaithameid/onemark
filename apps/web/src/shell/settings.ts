/**
 * Settings (onemark-4mr.7): theme, editor font, editor width, default mode,
 * spellcheck. Persisted per device through the KV store — app metadata, so
 * only Notes writes it (ADR-0025 metadata rule). Stored as one JSON blob;
 * every field is validated on load, and an unknown or corrupt value falls
 * back to the default rather than trusting the blob.
 */

import type { KV } from './mode.js';
import type { AppMode } from './mode.js';

export interface Settings {
  /** Theme override; 'system' follows the OS preference. */
  theme: 'system' | 'light' | 'dark';
  /** Editor + preview font family. */
  editorFont: 'system' | 'serif' | 'mono';
  /** Reading width: 'wide' fills the pane, 'comfortable' caps the measure. */
  editorWidth: 'wide' | 'comfortable';
  /** Fallback mode when no last-used mode was ever recorded. */
  defaultMode: AppMode;
  /** Browser spellcheck on the editor content. */
  spellcheck: boolean;
  /**
   * Live-view marker style (ADR-0027; Q1 answered 2026-12-18: both ship, the
   * author picks per session). 'element' = Obsidian-style — markers show for
   * the element under the cursor; 'block' = Typora-style — markers show for
   * the whole line.
   */
  liveStyle: 'element' | 'block';
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  editorFont: 'system',
  editorWidth: 'wide',
  defaultMode: 'viewer',
  spellcheck: false,
  liveStyle: 'element',
};

export const SETTINGS_KEY = 'onemark.settings';

const THEMES: ReadonlySet<string> = new Set(['system', 'light', 'dark']);
const FONTS: ReadonlySet<string> = new Set(['system', 'serif', 'mono']);
const WIDTHS: ReadonlySet<string> = new Set(['wide', 'comfortable']);
const MODES: ReadonlySet<string> = new Set(['viewer', 'notes']);
const LIVE_STYLES: ReadonlySet<string> = new Set(['element', 'block']);

export function loadSettings(kv: KV): Settings {
  const raw = kv.getItem(SETTINGS_KEY);
  if (!raw) return { ...DEFAULT_SETTINGS };
  let blob: unknown;
  try {
    blob = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
  if (typeof blob !== 'object' || blob === null) return { ...DEFAULT_SETTINGS };
  const stored = blob as Record<string, unknown>;
  return {
    theme: THEMES.has(stored['theme'] as string) ? (stored['theme'] as Settings['theme']) : DEFAULT_SETTINGS.theme,
    editorFont: FONTS.has(stored['editorFont'] as string)
      ? (stored['editorFont'] as Settings['editorFont'])
      : DEFAULT_SETTINGS.editorFont,
    editorWidth: WIDTHS.has(stored['editorWidth'] as string)
      ? (stored['editorWidth'] as Settings['editorWidth'])
      : DEFAULT_SETTINGS.editorWidth,
    defaultMode: MODES.has(stored['defaultMode'] as string)
      ? (stored['defaultMode'] as Settings['defaultMode'])
      : DEFAULT_SETTINGS.defaultMode,
    spellcheck: typeof stored['spellcheck'] === 'boolean' ? stored['spellcheck'] : DEFAULT_SETTINGS.spellcheck,
    liveStyle: LIVE_STYLES.has(stored['liveStyle'] as string)
      ? (stored['liveStyle'] as Settings['liveStyle'])
      : DEFAULT_SETTINGS.liveStyle,
  };
}

/** Merges a partial change over the CURRENT stored settings and persists. */
export function saveSettings(kv: KV, change: Partial<Settings>): Settings {
  const merged = { ...loadSettings(kv), ...change };
  kv.setItem(SETTINGS_KEY, JSON.stringify(merged));
  return merged;
}
