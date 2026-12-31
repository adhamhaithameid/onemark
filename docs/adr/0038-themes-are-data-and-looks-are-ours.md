# ADR-0038: A theme is data, and a look is ours

**Status:** Accepted · **Date:** 2026-12-31 · Extends ADR-0017.

## Context

- The author asked for famous themes, themes that a user can change, themes from others ("theme plugins"), Liquid Glass and Material 3.
- A theme from a stranger that holds CSS can hide a button, cover text, or load an address.
- Every colour of the app must pass WCAG 2.2 AA, and a user can choose any three colours.

## Decision

A theme holds a name and three colours for each side, and nothing else. A look is a style sheet in this repository.

- `deriveColours` in `@onemark/design-tokens` makes every role from three colours. It moves a colour towards black or white until the text on it passes 4.5:1.
- The nine famous palettes come from the same function. `pnpm --filter @onemark/design-tokens palettes` writes them into `tokens.json`, so the tests of ADR-0017 check them too.
- A theme file is JSON. `own-themes.ts` takes only `#rrggbb` and `#rgb`.
- The attribute `data-look` on the page chooses the look. `looks.css` uses the roles of the theme, so each look works with each theme.
- Glass is only for what floats: the library, menus, dialogs, messages. The note stays a solid page. `prefers-reduced-transparency` and `prefers-contrast: more` turn the glass off.

## Alternatives rejected

| Option | Why rejected |
|---|---|
| Theme files with CSS, as in Obsidian | A file from a stranger could change what the user sees and presses. |
| All 14 roles in the theme file | Most people choose badly, and the text stops being readable. |
| A glass library with WebGL | It needs React and Tailwind. This app is plain DOM. |

## Consequences

**Good:** any theme file is safe, and any choice is readable. **Bad / accepted cost:** a theme cannot change fonts, spacing or the colours of code. A chosen colour can move a little. The published colours of the famous palettes moved where their contrast was too low.

**Reversibility:** high. More roles can become optional fields later.

---
*Never edit a decided ADR. Supersede it with a new one. The record of having been wrong is the valuable part.*
