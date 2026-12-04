# REPORT — CHAT E: App shell UI (onemark-4mr.9, 4mr.1, 4mr.3, 4mr.10)

Worktree: `.worktrees/app-shell` (branch `work/app-shell`, created from `master` at `a17adbb`).
Status: **done, ready for coordinator commit + bead close.** All four beads are claimed and green.

**Coordinator note — please read before committing:**
`9f85e64` (committed 15:51, "in progress") contains an earlier state of this work. It still
has the **stale-editor bug**: with two tabs open, the editor pane shows the wrong document
(bug F1 below). The uncommitted delta in this worktree fixes F1, F2 and F3. Please commit
the delta (`apps/web/src/workspace.ts`, `apps/web/src/styles.css`, `apps/web/src/main.ts`)
together with `REPORT-chatE-shots/`.

## 1. Files changed and why

Committed already in `9f85e64` (by the coordinator):

- `apps/web/src/shell/mode.ts` (new) — mode architecture, onemark-4mr.9: `AppMode`,
  per-mode capability flags from the ADR-0025 matrix (`MODE_CONFIGS`), the decided launch
  rule (`resolveLaunchMode`), and last-mode persistence through an injected `KV` store.
- `apps/web/src/shell/notes-shell.ts` (new) — the Notes shell, onemark-4mr.9/4mr.1/4mr.10:
  sidebar library with empty state, quick-open palette (Cmd+P) carrying the
  "Switch to Viewer mode" command, tab-session persistence through `KV`. Mounted only via
  dynamic import.
- `apps/web/src/workspace.ts` — per-tab editor model, onemark-4mr.3: one `EditorView` per
  tab (doc, selection, scroll and undo history persist per tab), shared preview pane, tab
  strip with dirty dot / close / drag-reorder / "+" button, `openInTab`, `closeTab` with a
  dirty-confirm hook, `moveTab`, `exportSession`/`restoreSession`, `reopenClosedTab`,
  `tabState`/`placeCursor`/`setTabScroll` seams. Single-document API kept on the active tab,
  so Viewer semantics and the old suite hold.
- `apps/web/src/main.ts` — one shared workspace instance serves both shells (the mode
  switch keeps document, cursor and scroll because the workspace never remounts); launch
  rule wiring; mode switcher button; drawer toggle; phone pane toggles; drag-and-drop and
  paste force Viewer per the decided launch rule; Notes shell mounted through dynamic
  import; boot resolution writes no app metadata — only explicit switches persist.
- `apps/web/index.html` — toolbar gains `#mode-button`, `#drawer-button`, two phone-only
  pane toggles.
- `apps/web/package.json` + `pnpm-lock.yaml` — `@onemark/design-tokens` dependency
  (ADR-0017 adoption: one CSS import in `main.ts`).
- `apps/web/test/shell/mode.test.ts`, `test/shell/tabs.test.ts`, `test/shell/notes-shell.test.ts`
  (new) — 10 + 12 + 10 tests, written before the code (TDD).
- `apps/web/src/styles.css` — token-based shell chrome (no hardcoded hex), responsive
  grid: desktop >=1024 three panes, tablet 768–1023 two panes with an off-canvas library
  drawer, phone <768 one pane with Source/Preview toggle and a wrapping toolbar.

Uncommitted delta (the bug-fix round, verified by the final gates):

- `apps/web/src/workspace.ts` — bug F1 fix: each editor view is wrapped in an
  `om-editor-host` div; visibility toggles the wrapper, because CodeMirror's base theme
  forces `display: flex !important` on `.cm-editor` and an inline `display: none` on the
  view itself never hides it.
- `apps/web/src/styles.css` — `.om-editor-host` rules; toolbar `[hidden]` restated (the
  button rule outranks the UA sheet and un-hid "Open folder…"); `#drawer-button` /
  `.pane-toggle` display rules made specific enough to win; toolbar wraps on phone.
- `apps/web/src/main.ts` — drawer offset measured from the real toolbar height at open
  time (a wrapped phone toolbar breaks the fixed 45 px offset).

Artifacts: `REPORT-chatE-shots/*.png` — 9 screenshots: both modes, light and dark,
1280/768/375 widths, drawer open and closed, palette open, phone Source and Preview panes.
Taken with Playwright against the built app on :4173 (no OS screen capture).

## 2. Commands run and exit status

All runs in this worktree; node/pnpm via `corepack` (global pnpm is broken on this host),
vitest/tsc/vite via absolute `node_modules/.bin` paths.

| Command | Result |
|---|---|
| `corepack pnpm install` (twice, after dep add) | exit 0 |
| `vitest run test/shell/mode.test.ts` | 10 passed |
| `vitest run test/shell/ test/workspace.test.ts` (mid) | 32 passed, then 66 passed |
| `tsc --noEmit` (final) | clean (`TSC_CLEAN`) |
| `vitest run --exclude '**/node_modules/**' --exclude 'e2e/**'` (final) | **89 passed (6 files)** |
| `vite build` (final) | exit 0 |
| `node scripts/check-bundle.mjs` (final) | **TOTAL: 0.94 MB / budget 2.00 MB — M6 gate ok** |
| Playwright screenshot pass | 9 shots written, exit 0 |
| impeccable `detect.mjs --json` on the changed UI | `[]` (no findings) |

Caveats, stated plainly:

- One flake: `workspace.test.ts > highlights fenced code` failed once in a full-suite run
  (a 20 ms wait racing Shiki's first grammar load) and passed on every rerun, including on
  the pre-change baseline in `.worktrees/rust-render`. Timing-sensitive test, not a
  regression; a retry-tolerance or longer settle would fix it.
- `cargo test` / `cargo clippy` not run: no Rust changed in this worktree.
- Playwright e2e suite not run (not in the done-line for this brief); the screenshot pass
  drove the same built app.

## 3. Beads

Ready to close (all four claimed, acceptance met):

- `onemark-4mr.9` — both shells boot from one build; Notes shell is a dynamic chunk
  (`notes-shell-*.js`), excluded from the initial payload; M6 gate green at 0.94 MB.
- `onemark-4mr.1` — layout verified at 1280 (3-pane), 768 (2-pane + drawer), 375 (1-pane +
  toggle); screenshots attached.
- `onemark-4mr.3` — per-tab state, dirty dot + confirm, reorder (API + drag), session
  export/restore, close/reopen; 12 dedicated tests.
- `onemark-4mr.10` — Viewer<->Notes switch keeps the workspace instance (doc, cursor,
  scroll); launch rule implemented as decided; palette command + per-window memory
  (persisted last mode).

New bead filed:

- `onemark-4mr.11` (P2) — Notes session can be wiped by the silent OPFS→memory storage
  fallback at boot (found while probing reloads; master-era `pickStorage` behaviour made
  visible by session restore).

Bugs found and fixed during verification (no beads needed — fixed in this delta):

- F1: stale editor with two tabs (CodeMirror `!important` base theme vs inline hiding).
- F2: drawer covered the toolbar at tablet width, so the toggle could not close it.
- F3: toolbar button rule outranked `[hidden]`, un-hiding "Open folder…" on web, and kept
  the phone-only pane toggles visible on desktop.
- F4: phone toolbar clipped buttons off-screen; now wraps, drawer offset measured.

## 4. Known gaps, risks, blast radius, rollback

Gaps (honest list):

- The sidebar is a flat document list on web: `StorageProvider` has no folder concept, so
  the tree, favourites, recents and pinned rows of the ADR-0025 matrix are not built here
  (they belong to the library-core line, chat A's `g61` beads, plus e2e `onemark-xhu.1`).
- No GFM formatting toolbar in Notes (matrix Notes-only row; separate scope).
- The Notes "Live" view row is capability-flagged but not wired here (ADR-0027 work lives
  in `onemark-76u.3`, chat B's tree).
- Command palette = quick open + one command; full palette commands come later.
- `confirmCloseDirty` in a bare browser falls back to `window.confirm` and refuses text
  loss if unavailable; a styled in-app confirm is future work.
- Viewer mode with several tabs open can only arise through the Notes switch; the Viewer
  hides the strip by design, and `openDocument` targets the active tab.

Risks / blast radius:

- `workspace.ts` is the shared core: Viewer + Notes + all suites depend on it. The
  single-document API is preserved and the 10 pre-existing workspace tests still pass.
- Bundle: Viewer entry measured at the same 0.94 MB as master; the gate guards it.
- Session/last-mode keys (`onemark.notes.session`, `onemark.mode`) live in localStorage —
  app metadata written by Notes and by explicit switches only, per the ADR-0025 metadata
  rule.

Rollback: `git checkout 9f85e64^ -- apps/web` reverts the whole shell; the delta alone
reverts with `git checkout -- apps/web/src/workspace.ts apps/web/src/styles.css apps/web/src/main.ts`.
`REPORT-chatE-shots/` is disposable evidence.

Process notes: design skills loaded per brief (impeccable context run — `init` offered but
skipped as out of brief scope; ui-ux-pro-max; design-taste-frontend, which scopes product
UI out of its landing rules — its a11y and state discipline applied). The impeccable
interview step was substituted by the brief, as this session is a dispatched subagent run.
