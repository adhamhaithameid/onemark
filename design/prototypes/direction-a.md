# Direction A — Ledger

**DRAFT — pending author pick · 2026-11-16 · onemark-hmz.4**

Open `direction-a.html` in a browser. The button in the top bar flips `data-theme` between light and dark.

## Intent

Chrome recedes to hairlines and neutral fills. The document owns the color. This is the incumbent token world, extended: the smallest delta of the round, and the closest to the shipped v1 shell and the GitHub-exact Viewer.

Scene: a developer at a desk in daylight reads references and writes notes in one calm, dense shell. Light is the default scene; dark ships through the existing `data-theme` contract.

Surface grammar: flat surfaces, 1px rules, radius 6/10/14, system sans and mono, 28px sidebar rows. Vermilion appears only on selection glyphs, the active-tab indicator, links, and dirty dots. Live prose stays GitHub-family: sans at 16/24, hairlines under h1 and h2.

## Token deltas vs `packages/design-tokens/tokens.json`

| Token | Incumbent | Direction A | Why |
|---|---|---|---|
| `control.lg` | 40px | 44px | 44px touch targets for the 390px mobile frame. |
| `theme.*.sidebar` | new | `#f6f8fa` / `#10151c` | Named sidebar surface; one step deeper than the editor in dark. |
| `theme.*.sidebar-hover` | new | `#eaeef2` / `#1d2530` | Row hover fill; verified 5.24:1 and 5.30:1. |
| `theme.*.sidebar-selected` / `-text` | new | `#eaeef2` + `#1f2328` / `#1a222c` + `#e6edf3` | Neutral selection fill; accent stays on the file glyph. |
| `theme.*.tab-strip`, `tab-active`, `toolbar`, `editor-canvas` | new | white / `#0d1117` | Flat chrome: one surface for strip, toolbar, and canvas. |

Everything else is unchanged. All new text pairings pass WCAG AA at 4.5:1 or more.

## How the skills shaped it

- Impeccable, Operate mode: scanability and native expectations outrank expression; the brand lives in small details. The design keeps chrome quiet and puts contrast in the document.
- Impeccable craft floor: no colored border-left above 1px on list rows (selection is a fill, not a bar); one authored motion (the view-switch fade); real states for hover, active, selected, dirty, and overflow.
- ui-ux-pro-max: hover feedback on every clickable row and tab; 44px targets with 8px gaps in the mobile frames; SVG icon set with one stroke weight; `prefers-reduced-motion` respected.
- The ui-ux-pro-max `--design-system` suggestion (cream ground, amber accent) was rejected: it matches the generic AI-calibration look, and ADR-0017 fixes the brand.

## Trade-offs

- Safest but least distinctive. If the author wants the Notes shell to feel new, A will not deliver that feeling.
- Selection is neutral; the accent reads only on glyphs. Some authors expect a louder selection.
- Dense 28px rows favor desktop. The mobile frames still meet 44px targets, but the density story is desktop-first.
- The design does not push the "writes like a document" goal as far as B or C.

## Files

- `direction-a.html` — the prototype (self-contained, inline CSS, no build).
- `tokens-a.json` — the proposal variant. Note: the 8 new `theme.*` keys need matching `ROLE_VAR` lines in `packages/design-tokens/src/build.mjs` after the pick.

## Finish pass, 2026-11-16

Inspection and repair round on the drafted prototype:

- Keyboard focus now reveals the tab close button (`.tab:focus-within`). It was invisible to keyboard users before.
- Phone top-bar and tablet toolbar controls moved to the 44px `control.lg` target. Top bar and dock heights size from `calc()` on control and space tokens.
- `kbd` chips, row counts, and status-bar mono labels moved from ad hoc 10px/4px values to the `fontSize` and `radius` tokens.
- Corrected the light hover-fill contrast claim: the computed pairing (muted text on hover fill) is 5.24:1, not 5.74:1. The dark claim, 5.30:1, verified.
- Prose pass: fewer em-dashes; device labels use `·` separators. The impeccable detector's em-dash advisory now clears.

Remaining raw CSS values are layout and drawing constants (icon box, 6px dots, container sizes) and the GitHub-fidelity inline-code scale (85%, carried from the vendored markdown CSS). No raw hex appears outside the token blocks.
