'use client';

import { useEffect, useState } from 'react';

/** The palettes of the app; `tokens.css` holds their colours. */
const THEMES = [
  ['github', 'GitHub'],
  ['paper', 'Paper'],
  ['forest', 'Forest'],
  ['ink', 'Ink'],
  ['contrast', 'High contrast'],
  ['catppuccin', 'Catppuccin'],
  ['dracula', 'Dracula'],
  ['everforest', 'Everforest'],
  ['gruvbox', 'Gruvbox'],
  ['nord', 'Nord'],
  ['one', 'One'],
  ['rose-pine', 'Rosé Pine'],
  ['solarized', 'Solarized'],
  ['tokyo-night', 'Tokyo Night'],
] as const;

const SIDES = ['light', 'dark'] as const;

export function ThemePicker() {
  const [theme, setTheme] = useState('github');
  const [side, setSide] = useState<'light' | 'dark'>('light');

  // The script in the head has set the side before the first paint.
  useEffect(() => setSide(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'), []);

  function wear(nextTheme: string, nextSide: 'light' | 'dark') {
    const page = document.documentElement;
    page.dataset.theme = nextSide;
    if (nextTheme === 'github') delete page.dataset.palette;
    else page.dataset.palette = nextTheme;
    setTheme(nextTheme);
    setSide(nextSide);
  }

  return (
    <div className="mt-8">
      <div role="group" aria-label="Side" className="mb-5 inline-flex rounded-lg border border-edge-strong p-1">
        {SIDES.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={side === value}
            onClick={() => wear(theme, value)}
            className="min-h-10 cursor-pointer rounded-md px-5 font-medium aria-pressed:bg-primary aria-pressed:text-on-primary"
          >
            {value === 'light' ? 'Light' : 'Dark'}
          </button>
        ))}
      </div>
      <div role="group" aria-label="Themes" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-7">
        {THEMES.map(([value, name]) => (
          <button
            key={value}
            type="button"
            aria-pressed={theme === value}
            onClick={() => wear(value, side)}
            className="cursor-pointer rounded-xl border-2 border-transparent p-1 text-left aria-pressed:border-primary"
          >
            <span
              aria-hidden
              data-theme={side}
              data-palette={value === 'github' ? undefined : value}
              className="grid gap-1.5 rounded-lg border border-edge-strong bg-bg p-3 text-ink"
            >
              <span className="text-lg font-bold leading-none">Aa</span>
              <span className="h-1 w-4/5 rounded bg-ink-muted" />
              <span className="h-1 w-3/5 rounded bg-ink-muted" />
              <span className="h-2.5 w-6 rounded-full bg-primary" />
            </span>
            <span className="block px-1 pt-1.5 text-sm">{name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
