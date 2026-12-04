# REPORT — CHAT B3 (more writing features)

Worktree: `/Users/adhamhaithameid/Desktop/code/onemark/.worktrees/live-view` (branch `work/live-view`, tip `92aedbf`). All changes are uncommitted. The coordinator commits. No git writes were made.

## Beads worked (in brief order)

| Bead | Scope shipped | State |
|---|---|---|
| `onemark-76u.8` | Find/replace panel, spellcheck, RTL/bidi (editor + preview); IME already covered by 76u.10 | Done, notes updated, **ready to close** |
| `onemark-76u.6` | GFM table commands (insert, add/delete row/column, Tab cell-walk) + slash/block menu | Done, notes updated, **ready to close** |
| `onemark-76u.7` | Image paste/drop into an `assets/` folder, HTML-to-markdown paste | Done, notes updated, **ready to close** |

No bead was closed (brief rule 4). Every bead carries a `--notes` update with what shipped and the gate results.

## Files changed and why

Under the worktree: 5 modified files, 7 new files, plus the two new dependencies. Nothing outside `apps/web/` and `pnpm-lock.yaml` was touched. `packages/storage` was NOT touched (brief constraint) — the asset sink uses the platform OPFS API directly in `apps/web`, typed by local structural interfaces, the same pattern the storage package itself uses.

**Modified**

- `apps/web/src/workspace.ts` — the `editing` option (76u.8/.6/.7 features behind one switch, per the mode matrix's Notes-only grant) and the `assets` option (an `AssetSink` for pasted images); the preview render gains the `dir=auto` hydration call; `editingExtensions(options.assets)` is installed when opted in.
- `apps/web/src/main.ts` — opts the shared shell into `editing: true`; builds the asset sink (OPFS on web, memory fallback without OPFS, none on Tauri until the desktop shell wires folder-relative assets).
- `apps/web/src/editing.ts` — grew the slash-menu trigger ("/" as the first thing on a line lazily loads `slash.js` through a compartment) and the smart paste/drop handlers; the search panel wiring now also passes the asset sink through.
- `apps/web/test/workspace.test.ts` — two assertions updated to the new designed behavior (below), one fixed sleep replaced by `vi.waitFor`.
- `apps/web/package.json` + `pnpm-lock.yaml` — `@codemirror/search@6.5.11` and `turndown@7.2.1`.

**New — editing accessibility (76u.8)**

- `apps/web/src/editing.ts` — `writingA11y()` (content attributes `spellcheck=true`, `dir=auto`: per-line base direction from the first strong character; CM6 handles bidi cursor motion, embedded runs isolated by the browser), the find/replace panel (stock `@codemirror/search`, loaded lazily on first Mod-F through a per-workspace compartment, Escape closes), and `hydrateDirection()` for the preview (app-level DOM hydration; the renderer's output stays byte-exact for the fidelity gates).
- `apps/web/test/editing.test.ts` — 7 tests.

**New — tables and slash menu (76u.6)**

- `apps/web/src/table.ts` — whole-block-rewrite table commands, columns padded to the widest cell (min 3 dashes); header and separator rows are protected; Tab walks cells, skips the separator, and falls through after the last cell so list-indent Tab keeps working.
- `apps/web/src/slash.ts` — the block menu: StateField open/query/selection, prefix filter, arrow/Enter/Tab/Escape keys, items as real buttons (aria listbox/option), trigger-anchored positioning, lazy-loaded module.
- `apps/web/test/table.test.ts` — 9 tests. `apps/web/test/slash.test.ts` — 3 tests.

**New — asset paste (76u.7)**

- `apps/web/src/assets.ts` — `AssetSink` seam; `MemoryAssetSink` (test double + fallback), `OpfsAssetSink` (real `assets/` dir via the platform API); deterministic names `assets/<yyyymmdd>-<hhmmss>-pasted.<ext>` (unknown mime → `.bin`, never a wrong guess); `htmlToMarkdown` via turndown (script/style/noscript stripped before conversion — their text cannot leak; no network); `pasteInto` dispatcher (image needs a sink, HTML converts, plain text falls through).
- `apps/web/src/turndown.d.ts` — local declaration for the small used surface (the community `@types/turndown` did not resolve under pnpm's isolated store on this machine; the runtime contract is pinned by tests).
- `apps/web/test/assets.test.ts` — 11 tests.

## Design decisions worth knowing

1. **One `editing` switch, lazily loaded pieces.** The attributes (spellcheck/dir) apply immediately when opted in; the search module, the slash module load on first use through compartments; `turndown` only loads when HTML is actually pasted. The M6 number proves the entry grew by 6 KB of glue only.
2. **`dir=auto` is app-level hydration.** The renderer stays byte-exact (fidelity gates untouched); the workspace stamps blocks after render. This is why two pre-existing workspace tests changed: one asserted exact HTML that now legitimately carries `dir="auto"` (assertion updated to the new intended output, not weakened), and one used a fixed 20 ms sleep that raced under parallel load — replaced by `vi.waitFor` polling (the deterministic pattern bead `2xt`'s follow-up already asked for).
3. **Images without a sink are inert.** No broken relative links ever enter the document; HTML paste works without a sink.
4. **The desktop asset sink is deliberately absent.** Tauri should write `assets/` next to the opened folder file; that needs the folder adapter's binary-write surface and ships with the desktop shell. The web OPFS sink is real and used.
5. **jsdom platform quirk handled in tests:** `navigator.platform` is empty there, so CM resolves Mod-f as Meta-f; the tests dispatch the platform-correct modifier. Real macs match `Mod-f` with Cmd as expected.

## Commands run and exit status

`pnpm` only via `corepack`; binaries called by absolute path (the shell's CWD reset twice mid-command — tsc help output both times; re-run with explicit `cd`).

| Command | Result |
|---|---|
| `vitest run test/editing.test.ts` (before implementation) | exit 1 — unresolved import (TDD red) |
| `vitest run test/table.test.ts` (before) | exit 1 — unresolved import (TDD red) |
| `vitest run test/slash.test.ts` (before) | exit 1 — unresolved import (TDD red) |
| `vitest run test/assets.test.ts` (before) | exit 1 — unresolved import (TDD red) |
| each after fix cycles | editing **7/7**, table **9/9**, slash **3/3**, assets **11/11** |
| `corepack pnpm --filter @onemark/web add @codemirror/search@6.5.11 turndown@7.2.1` | exit 0 |
| `tsc --noEmit` (apps/web) | exit 0 (first pass found 10 real type errors across the new modules; all fixed) |
| `vitest run test/` (apps/web, excluding e2e) | **98 passed / 98** — four consecutive green runs after the `vi.waitFor` fix |
| `vite build` + `node scripts/check-bundle.mjs` | exit 0 — **M6 gate ok: 0.95 MB / 2.00 MB** (entry 482 KB, +6 KB glue; search and turndown stayed lazy) |
| `grep -rn "DEBUG-b3" src test` | no matches (all instrumentation removed) |

## Beads

**Ready to close:** `onemark-76u.8`, `onemark-76u.6`, `onemark-76u.7` (all claimed, notes updated).

**New beads filed:** none. `onemark-2xt` (from B2) remains open with the corrected diagnosis; its retitle suggestion stands.

## Known gaps, risks, blast radius, rollback

**Not verified (honest):**

- The 76u.7 acceptance "pasted image renders in Read mode and in GitHub after push" needs a real browser (OPFS `img` src resolution) and the desktop folder flow respectively. The unit chain is proven (bytes → sink → relative link in the doc); the visual end-to-end is not.
- The paste/drop event handlers are wired but only the pure `pasteInto` dispatcher is test-covered; jsdom cannot carry image `DataTransfer` items. Event-level verification is tsc + manual.
- No real-browser IME/RTL manual pass in this session (the 76u.10 iPad/Android checklist remains PENDING; the same touch pass covers the slash menu and toolbar).
- Escaped pipes (`\|`) inside table cells split at the pipe (documented limit; the Lezer parser has the same boundary).

**Risks:** the slash menu renders on every update tick while open (DOM rebuild per keystroke) — fine at menu size, revisit if items grow. `turndown` is a new runtime dependency (lazy chunk only). The `dir="auto"` hydration touches every preview render — one attribute set per block, measured cheap in jsdom; perf-arbitration numbers are not re-run (single-machine noise; not this session's gate).

**Blast radius:** `apps/web` + lockfile only. `packages/storage`, the engine, the renderer and all fidelity/security gates untouched (renderer output byte-exactness is asserted by the existing suites, still green). Viewer entry +6 KB, budget 2 MB.

**Rollback:** `git checkout -- apps/web/src/workspace.ts apps/web/src/main.ts apps/web/src/editing.ts apps/web/test/workspace.test.ts apps/web/package.json pnpm-lock.yaml` and delete `apps/web/src/table.ts apps/web/src/slash.ts apps/web/src/assets.ts apps/web/src/turndown.d.ts apps/web/test/{editing,table,slash,assets}.test.ts`. The `editing`/`assets` options default off, so a partial rollback of only `workspace.ts`/`main.ts` also restores pre-B3 behavior.
