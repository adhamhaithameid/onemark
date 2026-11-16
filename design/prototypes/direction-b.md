# Direction B — Ember

**DRAFT — pending author pick · 2026-11-16 · onemark-hmz.4**

Open `direction-b.html` in a browser. The page starts in dark. The button in the top bar flips `data-theme` to light; light keeps incumbent values unchanged.

## Intent

A night canvas with one raised sheet. The editor is the only lit surface; chrome whispers. This direction pushes the PRD goal "writes like a document" the hardest: Live prose sets in the platform reading serif at 17/29, and the composition gives the document real elevation.

Scene: a writer at night in a dark room. Dark is the default scene. The light theme stays at incumbent values for daylight work.

Surface grammar: three elevation steps — canvas `#0a0e13`, chrome strip `#12171e`, document sheet `#1a2029`. Ghost tabs on the canvas lift onto the chrome step and carry a 2px ember underline. Code wells sink back to the canvas. Quote bars carry primary-300. Radius 8/12/16. Pill-shaped mode control. Soft wide shadows, no glow. The one authored motion is the view-switch crossfade with a small blur.

## Token deltas vs `packages/design-tokens/tokens.json`

| Token | Incumbent | Direction B | Why |
|---|---|---|---|
| `theme.dark.background` | `#0d1117` | `#0a0e13` | Deeper canvas; the sheet reads as the light source. |
| `theme.dark.surface` / `surface-raised` | `#161b22` / `#1f2630` | `#12171e` / `#1a2029` | The three-step elevation ramp. |
| `theme.dark.border` / `border-strong` | `#30363d` / `#444c56` | `#262e38` / `#3a434e` | Hairlines calm down one step. |
| `theme.dark.text` / `text-muted` / `text-subtle` | `#e6edf3` / `#9198a1` / `#7d8590` | `#e9eef4` / `#98a2ac` / `#8b95a0` | Text brightens against the deeper canvas; all pairs verified 4.5:1 or more. |
| `theme.*.sidebar`, `sidebar-hover`, `sidebar-selected`(±`-text`) | new | `#0a0e13` · `#141a21` · `#1d2631` + `#e9eef4` (dark) | Sidebar sits at canvas level; selection lifts one step. |
| `theme.*.tab-strip`, `tab-active`, `toolbar`, `editor-canvas` | new | `#0a0e13` · `#1a2029` · `#12171e` · `#1a2029` (dark) | Ghost tabs; toolbar strip; sheet on raised. |
| `typography.fontFamily.reading` | new | `ui-serif, "New York", Charter, …` | Live prose reads like a document. |
| `typography.fontSize.reading` / `lineHeight.reading` | new | 17px / 29px | A reading step between `md` and `lg` at 1.7. |
| `radius.sm` / `md` / `lg` | 6 / 10 / 14px | 8 / 12 / 16px | Softer geometry; surfaces read as sheets. |
| `shadow.dark.*` | GitHub-family | softer, wider | Elevation from soft depth, not hard edges. |
| `control.lg` | 40px | 44px | 44px touch targets for the mobile frames. |

The light theme block is byte-identical to the incumbent except for the new shell keys. All new dark text pairings pass WCAG AA; syntax colors were re-verified against the deeper code well.

## How the skills shaped it

- Impeccable, Operate mode with a Read-mode document: the writing surface gets the reading treatment (serif, 17/29, 68ch measure), while chrome stays quiet and consistent.
- Impeccable craft floor: light and dark come from one stated scene, not a category default. No glowing edges on dark; depth comes from soft shadows. One authored motion, exponential ease-out.
- ui-ux-pro-max: touch targets at 44px in the phone dock; SVG icons with one stroke weight; visible keyboard focus; reduced-motion respected.
- Typography note: the platform `ui-serif` stack (New York on Apple, Charter fallbacks) avoids self-hosting and avoids the tired display-serif list.

## Trade-offs

- Two reading voices: Live sets in serif, the Read view stays GitHub sans. That contrast is deliberate (Read stays GitHub-exact per ADR-0015), but the author may find it jarring.
- Dark-first scene. If the author works in daylight, the default will fight the room unless the theme follows the system.
- The dark retune is the largest color delta of the round; the token test suite must re-assert the dark pairings after the pick.
- The new `reading` typography keys pass through the existing generator loops automatically; the 8 new `theme.*` keys need `ROLE_VAR` lines in `build.mjs` after the pick.

## Files

- `direction-b.html` — the prototype (self-contained, inline CSS, no build).
- `tokens-b.json` — the proposal variant.

## Finish pass, 2026-11-16

Inspection and repair round on the drafted prototype:

- Keyboard focus now reveals the tab close button (`.tab:focus-within`).
- Phone top-bar and tablet toolbar controls moved to the 44px `control.lg` target; the pill dock keeps its 44px buttons.
- `kbd` chips, row counts, and status-bar mono labels moved from ad hoc 10px/4px values to the `fontSize` and `radius` tokens.
- All contrast claims recomputed and confirmed: text on sheet 14.04:1, muted on canvas 7.46:1, subtle on canvas 6.36:1, selected text 13.10:1.
- Prose pass: fewer em-dashes; device labels use `·` separators.

Remaining raw CSS values are layout and drawing constants, plus the 82% inline-code scale on the 17px reading size (a deliberate reading-scale constant). No raw hex appears outside the token blocks.
