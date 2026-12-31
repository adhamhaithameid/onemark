/**
 * Makes the full set of colours of a palette from three: the page, its text
 * and one accent. It moves a colour towards black or white until the text on
 * it is readable (WCAG 2.2 AA), so no choice of three gives an unreadable app.
 *
 * The palettes in tokens.json and the themes that a user makes both use it.
 */
export type ThemeSide = 'light' | 'dark';

/** Three colours as `#rrggbb`. */
export interface ThemeSeed {
  background: string;
  text: string;
  accent: string;
}

type Rgb = readonly [number, number, number];

const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as unknown as Rgb;
const hex = (colour: Rgb): string => `#${colour.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;

/** `part` of `b` in `a`: 0 is `a`, 1 is `b`. */
export function mix(a: string, b: string, part: number): string {
  const [from, to] = [rgb(a), rgb(b)];
  return hex(from.map((c, i) => c + ((to[i] as number) - c) * part) as unknown as Rgb);
}

export function luminance(colour: string): number {
  const [r, g, b] = rgb(colour).map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as unknown as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast of two colours, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The nearest colour on the way to `end` that passes `isFine`. */
function towards(colour: string, end: string, isFine: (next: string) => boolean): string {
  for (let step = 0; step <= 50; step++) {
    const next = mix(colour, end, step / 50);
    if (isFine(next)) return next;
  }
  return end;
}

const WHITE = '#ffffff';
const BLACK = '#000000';
/** The colours of messages, before they fit the page. */
const MESSAGES: Record<ThemeSide, Record<string, string>> = {
  light: { success: '#1a7f37', warning: '#9a6700', danger: '#cf222e', info: '#0969da', important: '#8250df' },
  dark: { success: '#4ec96a', warning: '#d29922', danger: '#f85149', info: '#4493f8', important: '#ab7df8' },
};
/** GitHub's page below code: comments need at least its contrast. */
const CODE: Record<ThemeSide, string> = { light: '#f6f8fa', dark: '#151b23' };

/** The text of messages that reads on all of these pages. */
export function messageColours(side: ThemeSide, pages: readonly string[], least = 4.6): Record<string, string> {
  const end = side === 'light' ? BLACK : WHITE;
  return Object.fromEntries(
    Object.entries(MESSAGES[side]).map(([name, colour]) => [
      `${name}-text`,
      towards(colour, end, (next) => pages.every((page) => contrast(next, page) >= least)),
    ]),
  );
}

/** Every role of a palette in tokens.json, from three colours. */
export function deriveColours(side: ThemeSide, seed: ThemeSeed): Record<string, string> {
  const isLight = side === 'light';
  const end = isLight ? BLACK : WHITE;
  // A light side with a dark page (or the other way) cannot be readable with
  // GitHub's colours for code, so the page moves to its side first.
  const background = towards(seed.background, isLight ? WHITE : BLACK, (next) =>
    isLight ? luminance(next) >= 0.6 : luminance(next) <= 0.06,
  );
  const surface = mix(background, seed.text, 0.05);
  const raised = isLight ? mix(background, WHITE, 0.6) : mix(background, seed.text, 0.09);
  const pages = [background, surface, raised];
  const readable = (colour: string, least: number): string =>
    towards(colour, end, (next) => pages.every((page) => contrast(next, page) >= least));

  const text = readable(seed.text, 7);
  const muted = readable(mix(text, background, 0.4), 5.4);
  const ink = isLight ? WHITE : mix(background, BLACK, 0.75);
  const primary = towards(seed.accent, end, (next) =>
    contrast(next, ink) >= 4.6 && pages.every((page) => contrast(next, page) >= 4.9),
  );
  return {
    background,
    surface,
    'surface-raised': raised,
    border: mix(background, text, isLight ? 0.17 : 0.16),
    'border-strong': mix(background, text, 0.34),
    text,
    'text-muted': muted,
    'text-subtle': readable(mix(text, background, 0.45), 5),
    primary,
    'primary-hover': mix(primary, end, 0.14),
    'primary-active': mix(primary, end, 0.28),
    'on-primary': ink,
    'focus-ring': primary,
    code: towards(background, isLight ? WHITE : BLACK, (next) =>
      isLight ? luminance(next) >= luminance(CODE.light) : luminance(next) <= luminance(CODE.dark),
    ),
    ...messageColours(side, pages),
  };
}

/** Where the names of the roles and the variables differ. */
const VARIABLES: Readonly<Record<string, string>> = { background: '--om-bg' };
/** The CSS variable of a role. `src/build.mjs` writes the same names. */
export const variableOf = (role: string): string => VARIABLES[role] ?? `--om-${role}`;
