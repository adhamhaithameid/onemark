# Direction C — Canvas

**DRAFT — pending author pick · 2026-11-16 · onemark-hmz.4**

Open `direction-c.html` in a browser. The button in the top bar flips `data-theme` between light and dark.

## Intent

The file manager feels like stationery, not an IDE. Soft geometry, warm-tinted chrome, and accent-tinted selection. This direction follows the author's stated UX reference — Bear — for the library feel, and sizes the shell touch-first for tablet and phone.

Scene: an author keeps a personal notebook on iPad and phone in daylight. Light and warm is the default scene; the dark theme keeps incumbent values and tints only the selection.

Surface grammar: warm neutral chrome `#faf6f4` against white paper. Selection is primary-50 fill with primary-900 text. Tabs are pills; the active tab is a white pill with a hairline and a soft shadow. Pill search field, pill mode control. Radius 8/14/16/24. Touch sizes 32/36/44. Live prose stays system sans at 16/26; headings carry hierarchy by weight alone, with no hairlines; quotes become soft cards with a primary-300 spine.

## Token deltas vs `packages/design-tokens/tokens.json`

| Token | Incumbent | Direction C | Why |
|---|---|---|---|
| `theme.light.sidebar` / `tab-strip` | `#f6f8fa` | `#faf6f4` | A faint warm neutral separates chrome from paper. Not a cream page. |
| `theme.*.sidebar-hover` | new | `#f4efe9` / `#1f2630` | Warm hover fill; verified 5.35:1 and 5.23:1. |
| `theme.*.sidebar-selected` / `-text` | new | `#fdf5f3` + `#551c14` / `#2d211c` + `#f6cfc4` | Accent-tinted selection — the Bear-like move. |
| `theme.*.tab-strip`, `tab-active`, `toolbar`, `editor-canvas` | new | `#faf6f4` · `#ffffff` · `#ffffff` · `#ffffff` (light) | Pills sit on the warm strip; paper stays white. |
| `radius.sm` / `md` / `lg` / `xl` | 6 / 10 / 14 / 20px | 8 / 14 / 16 / 24px | Soft geometry; card-scale radii stay in the 12–16px band. |
| `control.sm` / `md` / `lg` | 28 / 32 / 40px | 32 / 36 / 44px | Touch-first sizing; PRD v2 targets tablet and phone. |
| `shadow.light.md` / `lg` | GitHub-family | softer, wider | Pills and sheets float gently. |
| `typography.lineHeight.relaxed` | new | 26px | Live prose at 16/26, roomier than GitHub's 24px. |

The palette itself (primary ramp, grays, semantics, syntax) is unchanged. All new text pairings pass WCAG AA at 4.5:1 or more.

## How the skills shaped it

- Impeccable, Operate mode: the brand lives in precise details — selection tint, dirty dot, active pill — never in painted walls.
- Impeccable craft floor: the warm tint stays on chrome surfaces, so the page never becomes the cream-ground-with-serif-display calibration look. Pills only on small controls; card radii stay at 12–16px. One authored motion (the view-switch lift).
- ui-ux-pro-max: 44px targets with 8px gaps in both mobile frames; hover feedback that never carries meaning alone on touch; SVG icon set, one stroke weight; visible focus; reduced-motion respected.
- The Bear teardown (PRD §1) names Bear as the file-manager reference, not a rendering reference. Canvas applies it to chrome and selection only; the document stays GitHub-familiar.

## Trade-offs

- The warm tint is the boldest palette move relative to the GitHub-family neutrals. The Viewer mode does not use this chrome, but the two shells will read as one family only if the tint stays subtle.
- The control-size bump applies everywhere, including desktop. Dense-keyboard users lose a little density versus A.
- Selection tint appears in dark as `#2d211c` + `#f6cfc4`; if the author dislikes tinted selection in dark, that block reverts independently.
- This direction does not change the dark theme's neutrals, so it composes cleanly with B's dark retune if the author wants a hybrid.

## Files

- `direction-c.html` — the prototype (self-contained, inline CSS, no build).
- `tokens-c.json` — the proposal variant. Note: the 8 new `theme.*` keys need matching `ROLE_VAR` lines in `packages/design-tokens/src/build.mjs` after the pick; `lineHeight.relaxed` passes through the existing loop.

## Finish pass, 2026-11-16

Inspection and repair round on the drafted prototype:

- Fixed a broken variable reference: list markers now read `var(--om-color-primary-300)` directly, without a name that does not exist.
- Keyboard focus now reveals the tab close button (`.tab:focus-within`).
- Phone top-bar and tablet toolbar controls moved to the 44px `control.lg` target; top bar and dock heights size from `calc()` on control and space tokens.
- `kbd` chips, row counts, and status-bar mono labels moved from ad hoc 10px/4px values to the `fontSize` and `radius` tokens.
- Contrast claims recomputed and confirmed: light hover fill 5.35:1, dark hover fill 5.23:1, both selected-text pairings well above AA.
- Prose pass: fewer em-dashes; device labels use `·` separators.

Remaining raw CSS values are layout and drawing constants and the GitHub-fidelity inline-code scale (85%). No raw hex appears outside the token blocks.
