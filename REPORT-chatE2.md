# REPORT — CHAT E2: shell features (onemark-4mr.11, 4mr.4, 4mr.6, 4mr.7)

Worktree: `.worktrees/app-shell`, branch `work/app-shell`, base `cc833ad`. No git writes made.
Status: **all four beads implemented and verified; ready for coordinator commit + close.**

## 1. Files changed and why

New:

- `apps/web/src/shell/settings.ts` — pure settings module (onemark-4mr.7): `Settings`
  shape (theme, editorFont, editorWidth, defaultMode, spellcheck), `DEFAULT_SETTINGS`,
  `loadSettings`/`saveSettings` over the injected KV store. Every field is validated on
  load; corrupt or unknown values fall back to defaults.
- `apps/web/test/shell/settings.test.ts` — 5 store tests (TDD, written first).

Modified:

- `apps/web/src/shell/notes-shell.ts`
  - **4mr.11**: `storageDegraded` option. Degraded (memory) storage renders a visible
    warning notice in the sidebar (`.om-storage-notice`, warning tokens, `role=status`)
    and `persistSession` refuses to write — an empty fallback store can no longer wipe
    the saved tab session with `[]`.
  - **4mr.4**: the palette gained a commands mode. `PaletteCommand` type exported; the
    entry injects the toolbar actions; `Cmd/Ctrl+Shift+P` opens commands-only, `Cmd/Ctrl+P`
    stays files-only; pressing the other shortcut while open switches views; label
    filtering and keyboard navigation (arrows/Enter/Escape) work in both modes.
  - **4mr.6**: outline section in the sidebar — AST headings of the active tab (parsed
    with the SHARED engine via the new `engine` option, so outline and preview agree),
    each entry carrying level, text and source line; clicking scrolls the editor caret to
    the line and calls `scrollIntoView` on the matching preview heading. Status bar under
    the app grid: word count, char count, reading time (words/200, min 1). Outline re-parse
    is debounced (`outlineDebounceMs`, default 250 ms) and generation-guarded.
  - **4mr.7**: settings panel (`.om-settings`, role=dialog) — theme, editor font, editor
    width, default mode, spellcheck. A change persists immediately via `saveSettings` and
    is reported through `onSettingsChange` for the entry to apply. `openSettings`/`closeSettings`
    on the handle; Escape closes.
- `apps/web/src/workspace.ts` — three small seams: `scrollToLine(id, line)` (caret +
  centred scroll), `previewHeadingElements()` (rendered h1–h6 in document order),
  `setSpellcheck(on)` (attribute on every tab's content DOM, applied to future tabs too).
- `apps/web/src/main.ts` — `pickStorage` returns `{ storage, degraded }` and passes
  `storageDegraded` to the shell (4mr.11); `paletteCommands()` wires every toolbar action
  into the palette (save, toggle theme, new tab, toggle library, source/preview panes,
  open folder when the store supports it — 4mr.4); `loadSettings` applied at boot and on
  every settings change; settings button shown in Notes only; `defaultMode` feeds the
  launch rule only when no last-used mode was ever recorded (the decided launch rule is
  untouched).
- `apps/web/index.html` — `#settings-button` in the toolbar.
- `apps/web/src/styles.css` — storage notice, outline list, status bar (Notes-only grid
  row), settings panel, and the `data-editor-font` / `data-editor-width` body rules. All
  values from the ADR-0017 token sheet.
- `apps/web/test/shell/notes-shell.test.ts` (+11 tests), `test/shell/tabs.test.ts` (+1
  spellcheck test) — all written before the code (TDD).
- `REPORT-chatE2-shots/` — 3 browser screenshots (commands palette, settings panel in
  dark, post-relaunch dark).

## 2. Commands run and exit status

Node/pnpm via corepack; vitest/tsc/vite via absolute `node_modules/.bin` paths.

| Command | Result |
|---|---|
| `tsc --noEmit` (final) | clean |
| `vitest run --exclude '**/node_modules/**' --exclude 'e2e/**'` (final) | **108 passed (7 files)** |
| `vite build` | exit 0 |
| `node scripts/check-bundle.mjs` | **TOTAL: 0.94 MB / budget 2.00 MB — M6 gate ok** |
| Browser probe (`/tmp/chatE2-verify.mjs`) | outline `[{Release notes,1},{Highlights,5},{Details,10}]`; statusbar `29 words · 176 chars · 1 min read`; commands `[Switch to Viewer mode, Save document, Toggle theme, New tab, Toggle library sidebar, Show source pane, Show preview pane]`; palette Save ran clean; after settings change theme label `Theme: dark` + spellcheck attr `true`; **after relaunch: `{dataTheme:dark, spellcheck:"true", themeLabel:"Theme: dark"}` (4mr.7 acceptance); pageerrors: none** |
| Outline-click probe | editor active line became `### Deep` after clicking the outline entry |

Acceptance mapping:

- **4mr.11** (brief wording): visible fallback notice + refuse to overwrite — unit-tested
  (notice element, session blob untouched while degraded); notice styling shipped.
- **4mr.4**: "every menu action reachable by palette" — the browser probe lists exactly
  the toolbar actions plus the shell's mode switch; Save ran from the palette by keyboard.
- **4mr.6**: "click heading scrolls editor and preview" — jsdom test asserts the caret
  lands on the heading line and `scrollIntoView` is called on the matching h-level; the
  browser probe shows the active line moving to `### Deep` (preview had nothing to scroll
  in a short doc).
- **4mr.7**: "settings survive relaunch" — proven in Chromium (probe above, screenshot
  `relaunch-dark-1280.png`). Desktop (Tauri) relaunch not run here — the store is the same
  localStorage-backed KV on desktop (`kvGet`/`kvSet`), so the persistence path is identical;
  flagged as not-verified-on-desktop.

## 3. Beads

Ready to close (all four claimed):

- `onemark-4mr.11`, `onemark-4mr.4`, `onemark-4mr.6`, `onemark-4mr.7`.

New beads proposed: none. (The 4mr.11 fix supersedes the bead's candidate directions:
notice + refuse-to-overwrite; no retry logic added.)

## 4. Known gaps, risks, blast radius, rollback

Gaps:

- Desktop relaunch (Tauri) not exercised for 4mr.7; web relaunch verified in Chromium.
- The fallback notice is not screenshot-verified in a real browser (forcing an OPFS
  failure there is not deterministic); the guard and notice are covered by 3 jsdom tests.
- Settings panel is Notes-only chrome; the Viewer keeps its theme cycle button (matrix:
  Viewer settings = theme override).
- `editorFont`/`editorWidth` apply via body datasets + CSS; no live per-tab CodeMirror
  compartment reconfigure — new tabs pick the values up at creation, and existing content
  DOM follows the CSS instantly. Verified visually; not unit-tested pixel-level.
- Reading time uses the fixed 200 wpm figure; no setting for it.

Risks / blast radius:

- `workspace.ts` gained three additive methods; no existing behaviour changed (108 tests
  green, including the 10 pre-existing workspace tests).
- `main.ts` boot now reads settings before first paint of the workspace — one extra
  synchronous localStorage read, no extra bytes in the entry (settings.ts is ~2 KB).
- Bundle gate unchanged at 0.94 MB; the shell additions ride the lazy `notes-shell` chunk.

Rollback: the whole feature set is contained in the files listed above;
`git checkout cc833ad -- apps/web` reverts everything; individual beads revert by file
(settings = settings.ts + main.ts/index.html/styles.css blocks; 4mr.11 = notes-shell.ts
+ main.ts pickStorage; 4mr.6/4mr.4 = notes-shell.ts + workspace.ts seams).
