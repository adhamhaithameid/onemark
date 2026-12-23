/**
 * Task 1.8 — GitHub emoji shortcodes, bundled (gemoji map, see
 * scripts/vendor-emoji.mjs). Replacement happens on text nodes only — never
 * inside code — and unknown shortcodes pass through verbatim, exactly like
 * GitHub's renderer.
 */

import { EMOJI } from './assets/emoji.js';

const SHORTCODE = /:([a-z0-9_+-]+):/g;

/** Emoji whose short name has these letters; names that start with them come first. */
export function findEmoji(letters: string, limit = 20): Array<{ name: string; emoji: string }> {
  const names = Object.keys(EMOJI).filter((name) => name.includes(letters));
  const rank = (name: string): number => (name === letters ? 0 : name.startsWith(letters) ? 1 : 2);
  names.sort((a, b) => rank(a) - rank(b) || a.length - b.length || (a < b ? -1 : 1));
  return names.slice(0, limit).map((name) => ({ name, emoji: EMOJI[name] as string }));
}

export function replaceEmoji(text: string): string {
  return text.replace(SHORTCODE, (whole, name: string) => EMOJI[name] ?? whole);
}
