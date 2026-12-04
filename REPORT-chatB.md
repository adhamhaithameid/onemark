# REPORT — CHAT B (Writing experience: four views and Live mode)

Worktree: `/Users/adhamhaithameid/Desktop/code/onemark/.worktrees/live-view` (branch `work/live-view`, tip `6f4ab71` onemark-76u.10). All changes are uncommitted. The coordinator commits. No git writes were made (one temporary revert of `apps/web/src/workspace.ts` to HEAD for a baseline check was restored immediately; verified by diff).

## Beads worked (in brief order)

| Bead | Scope shipped | State |
|---|---|---|
| `onemark-76u.2` | Read / Source / Split / Live per-document view state on the Workspace seam; shell view switcher | Done, notes updated, **ready to close** |
| `onemark-76u.3` | Live editing per ADR-0027: spike promoted to `src/live-view/`, lazily wired, reveal-scope setting | Done, notes updated, **ready to close** |
| `onemark-76u.4` | Formatting toolbar + shortcuts, list/task continuation, smart indent; shortcut set documented | Done, notes updated, **ready to close** |
| `onemark-76u.11` | Lezer extensions: emoji, inline math, footnotes; GitHub alerts as decoration-only | Done, notes updated, **ready to close** |
| `onemark-76u.12` | Agreement gate: Lezer vs comrak on the golden corpus, CI-blocking thresholds | Done, notes updated, **ready to close** |

No bead was closed (brief rule 4). Every bead carries a `--notes` update with what shipped and the gate results. `onemark-76u.13` was NOT decided — a per-element proposal is recorded as a bead comment (task checkboxes recommend the stock TaskList widget, quote bars recommend line decorations, bullets and tables recommend staying raw).

## Files changed and why

All under the worktree. 6 modified files, 8 new files. Nothing outside `apps/web/`, `pnpm-lock.yaml` and one docs page was touched. No Rust changed, so no cargo gates applied.

**Modified**

- `apps/web/src/workspace.ts` — the view seam: `DocumentView` (`read|source|split|live`), `setView`/`view`/`setLiveScope`/`editor()`, per-document view memory (`viewByDoc`, restored on `openDocument`), preview scroll save/restore across hidden gaps, a `liveCompartment` + `langCompartment` pair that swaps the Live extension and the extension-configured parser in and out without touching editor state, the `formatting` option, and a `defaultView` option for the future shells.
- `apps/web/src/main.ts` — view switcher wiring (buttons call `workspace.setView`, active marker synced) and `formatting: true`.
- `apps/web/index.html` — the view switcher group (four real buttons, `role=group`, `aria-label`).
- `apps/web/src/styles.css` — `.onemark-hidden` layout rule, per-view pane sizing, gutterless Live chrome, view switcher and formatting bar styles (32 px-class touch targets, visible focus, no hover-only affordances).
- `apps/web/package.json` — adds `@lezer/markdown@1.7.2` as a direct dependency (pnpm isolated mode; the package was only transitive before, so `apps/web` could not import it).
- `pnpm-lock.yaml` — from that one dependency add.

**New — Live view (`onemark-76u.3` / `76u.11`)**

- `apps/web/src/live-view/liveView.ts` — the ADR-0027 extension, promoted from `apps/web/spikes/live-view/liveView.ts` with its hardening intact: decorations over the Lezer tree, `atomicRangesOf` derived by identity from the same set, IME-safe rebuilds, frontmatter pre-pass, the sure-link rule (URL present or label defined), and `styledLinkCount` for the gate. Decoration logic extended for alerts (kind-colored lines, tag hidden off-cursor), math marks, footnote styles and emoji. The spike files stay untouched as history.
- `apps/web/src/live-view/extensions.ts` — `liveMarkdownExtension`: stock `Emoji`; inline math as an eager `$…$` scan with GitHub's delimiter rules (no whitespace beside the delimiters, no digit after the closing `$`, `$$` stays raw, `](` inside the span vetoes the pair); `FootnoteReference` inline parser (`before: "Link"`); single-line `FootnoteDefinition` leaf block. Alerts intentionally have NO parser (see "Design decisions").
- `apps/web/test/live-view.test.ts` — the 10 spike tests now gate, plus 2 workspace-wiring tests (decorations activate on entering Live, detach on leaving, text stays exact).
- `apps/web/test/live-view-extensions.test.ts` — 13 tests: per-feature styling, unsure-stays-raw cases, alert kinds, ordinary markdown intact.

**New — views (`onemark-76u.2`)**

- `apps/web/test/workspace-views.test.ts` — 7 tests: defaults, pane visibility per view, cursor preservation across switches, preview scroll preservation, per-document view memory, unknown-view rejection.

**New — formatting (`onemark-76u.4`)**

- `apps/web/src/formatting.ts` — commands as pure CodeMirror transactions (toggle inline wrap, link, per-line heading/quote/task toggles, list/task/quote Enter continuation with empty-item exit, ordered-list increment, two-space list indent/outdent), one keymap, and the toolbar builder (real `<button>`s, `aria-label` + tooltip, `pointerdown` prevented so a click never moves the writer's selection — verified by test).
- `apps/web/test/formatting.test.ts` — 20 tests driving a real `EditorView`, asserting exact document text and selection positions.
- `docs/08-Writing-shortcuts.md` — the acceptance-required shortcut record (Mod-B/I/E/K, Mod-Alt-1..3, Mod-Shift-. and Mod-Shift-X, Enter/Tab behavior), stating that inserts are GFM-only.

**New — agreement gate (`onemark-76u.12`)**

- `apps/web/test/live-view-agreement.test.ts` — the promoted spike `agreement.ts`, now gating. Compares comrak against the same parser the Live view configures (`markdownLanguage` + `liveMarkdownExtension`). Runs inside `pnpm -r test`, so drift blocks CI.

## Design decisions worth knowing

1. **Views live on the Workspace interface, not in a shell.** ADR-0025 says views are not modes and both modes offer them; the two shells do not exist yet. The workspace carries all four views per document; each future shell offers its matrix subset via `defaultView` and by wiring only its buttons. The shared shell offers all four for now.
2. **The Live module and the Lezer extensions load lazily.** Both enter through dynamic imports on the first switch into Live; compartments swap them into the editor without recreating it. The M6 bundle number proves the Viewer entry did not grow (see gates).
3. **Alerts are decoration-only.** comrak maps `alert` to `quote` in the block agreement; keeping the Lezer side a plain `Blockquote` preserves that match instead of teaching the parser a new top-level node. The `[!NOTE]` tag itself parses as a link-shaped Lezer node, but the sure-link rule refuses it (no URL, no defined label), so nothing is styled twice.
4. **Math is eager-scan, not delimiter pairing.** The first gate run caught the delimiter approach pairing `$` across unrelated spans — it wrapped prose into fake math and swallowed links (link recall fell 86% → 26%). The rewrite scans forward from the opening `$`, applies GitHub's four rules, and vetoes any span containing `](`. Only styling is at stake either way; the text is never touched.
5. **PRD v2 Q1 stays open.** `liveScope` is a setting (`element` default, `block` supported) as ADR-0027 requires; the author still picks the default after trying the demo.
6. **A bounded polish pass ran over the new UI (impeccable, craft-floor rules).** Alert metrics in the Live theme now mirror the vendored GitHub sheets (`.25em` colored left bar — the committed world earns that pattern), and the two toolbar buttons that used unicode glyphs (`“”`, `☑`) now show their actual GFM syntax (`>`, `[ ]`), so controls name their action and no glyph stands in for an icon. Everything re-verified after the pass.

## Commands run and exit status

`pnpm` runs only through `corepack` on this machine (known quirk); tests and builds ran through direct package binaries. Machine load was high (other agent streams active; load average peaked at 19), so long runs were file-redirected.

| Command | Result |
|---|---|
| `vitest run test/workspace-views.test.ts` (before implementation) | exit 1 — 7 failed / 7 (TDD red: interface absent) |
| same, after | green (7/7) |
| `vitest run test/live-view.test.ts` (before) | exit 1 — unresolved import (TDD red) |
| `vitest run test/formatting.test.ts` (before) | exit 1 — unresolved import (TDD red); after: 14 fail → fix cycle → **20/20** |
| `vitest run test/live-view-extensions.test.ts` (before) | exit 1 — unresolved import (TDD red); after: 3 fail → fix cycle → **13/13** |
| `vitest run test/live-view-agreement.test.ts` | first run red (caught the math-pairing bug, recall 26%), intermediate reds (gate bugs), final: **pass** with the numbers below |
| `vitest run test/` (apps/web, full, final state incl. the gate) | **66 passed / 68** — the only 2 failures are the pre-existing Shiki-timing tests (see "Known gaps") |
| `tsc --noEmit` (apps/web) | exit 0 |
| `corepack pnpm -r typecheck` (worktree-wide) | exit 0 (first run exit 2 found 2 real type errors in the new gate test; fixed, re-run clean) |
| `corepack pnpm --filter @onemark/web add @lezer/markdown@1.7.2` | exit 0 |
| `vite build` (apps/web) | exit 0 |
| `node scripts/check-bundle.mjs` | exit 0 — **M6 gate ok: 0.94 MB / 2.00 MB** (index 476 KB, worker 283 KB, wasm 203 KB, css 1 KB) |
| `vitest run` (worktree-wide, no e2e, no analytics-worker) | **413 passed / 419**; 6 failures, all pre-existing or environmental, none in changed code (details below) |

Gate numbers for the record (`onemark-76u.12`, measured 2026-11-19):

```
agreement: 15473/15511 comrak blocks matched (99.76%) [lezer total 19158]
inline strong 909/909, emph 468/469, code 5478/5478, strike 1/1
links+images styled 3542/4041
```

Thresholds: block agreement ≥ 99.5% (baseline 99.7%); inline over-styling forbidden, under-styling bounded by comrak's math-node count; link recall ≥ 80%; per-document false positives allowed only when comrak's own math extension explains them (it is ON in this engine — `crates/onemark-engine/tests/github.rs` — and eats links containing `$…$`, one case in the axios README; Lezer matches GitHub there).

**Attribution of the 6 worktree-wide failures**

- `apps/web/test/workspace.test.ts` × 2 (Shiki `tk-*` token classes) — superseded: root-caused and fixed in the B2 addendum below (missing master fix on this stale branch, not timing).
- `packages/renderer/test/theme-screenshot.test.ts` × 2 (theme screenshot baselines) — renderer untouched by this work; baseline rasterization differs on this machine.
- `packages/renderer/test/browser-security.test.ts` (firefox leg) — 180 s timeout under load; browser sandbox warnings in the log.
- `bench/test/perf-floor.test.ts` — ADR-0016 itself records that Node/jsdom cannot arbitrate M1a/M1b; median 488 s under load.
- (`apps/web/e2e/app.spec.ts` appeared as a file-level failure only because my ad-hoc exclude pattern missed it; CI's real `pnpm --filter @onemark/web test` excludes `e2e/` and runs those flows under Playwright.)

## Beads

**Ready to close:** `onemark-76u.2`, `onemark-76u.3`, `onemark-76u.4`, `onemark-76u.11`, `onemark-76u.12` (all open, claimed, notes updated).

**New beads filed**

- `apps/web tests: Shiki token-class tests fail locally at HEAD (timing)` (P2) — the two pre-existing failures above. Diagnosis corrected and fixed in the B2 addendum below (missing master grammar pre-warm on this stale branch); the bead's title/description retain the wrong "timing" wording — retitle if convenient.
- `Live view: validate emoji shortnames against the vendored emoji table` (P3) — the stock Emoji extension matches any `:name:` shape.
- `Live view: dark-mode palette for the document theme` (P3) — `liveViewTheme` hardcodes the light palette; alert borders need contrast checks on dark.

**Proposed, not decided:** `onemark-76u.13` proposal recorded as a bead comment (checkboxes: widget via stock TaskList; quote bars: line decoration; bullets and tables: stay raw in v2). PRD v2 Q1 (Live default scope) also stays with the author.

## Known gaps, risks, blast radius, rollback

**Gaps (honest):**

- The 76u.10 manual iPad/Android touch checklist remains PENDING (no touch device here); the toolbar and switcher are real buttons and follow the touch rules, but nobody has touched them on hardware.
- Display math (`$$…$$`), multi-line footnote bodies, tables, quote bars and list bullets render raw in Live view — deliberate, per ADR-0027 ("safe, not wrong") and 76u.13.
- The formatting toolbar shows in the shared shell today (Viewer-inclusive) because the shells do not exist yet; the matrix grants it to Notes only, and the `formatting` option is the seam to enforce that per shell.
- The Live view theme uses the light GitHub palette; dark mode is the filed P3 bead.
- The per-document view memory is in-memory only. Persisting the choice per document belongs to the Notes metadata store (mode matrix: Viewer writes none).

**Risks:**

- The Lezer/comrak agreement depends on corpus + parser versions; the gate now pins that drift, but thresholds sit just under today's numbers — a legitimate improvement that changes counts will need a threshold review (the test header says where the numbers live).
- `@lezer/markdown` moved from transitive to direct; `pnpm-lock.yaml` changed. The coordinator's merge should re-run `pnpm install --frozen-lockfile` in CI as usual.

**Blast radius:** `apps/web` only, plus the lockfile and one new docs page. No engine, renderer, storage, sync, fidelity or Rust code changed; no Viewer-gated suite (CommonMark, GFM, M5, XSS) imports the new modules, and the bundle gate confirms the entry stayed at 0.94 MB.

**Rollback:** `git checkout -- apps/web/src/workspace.ts apps/web/src/main.ts apps/web/index.html apps/web/src/styles.css apps/web/package.json pnpm-lock.yaml` and delete the new files (`apps/web/src/live-view/ apps/web/src/formatting.ts apps/web/test/live-view*.test.ts apps/web/test/formatting.test.ts apps/web/test/workspace-views.test.ts docs/08-Writing-shortcuts.md`). Deleting the new files alone returns the app to the pre-bead split view; nothing existing was removed or renamed.

---

# ADDENDUM — CHAT B2 (fix the two workspace.test.ts regressions)

Task: coordinator verification found `apps/web test/workspace.test.ts` passing 10/10 on master but failing 2 here (`onemark-2xt`, claimed). Both failures are now fixed and the whole suite is green. No test was modified.

## Root cause (diagnosing-bugs; my earlier "timing" theory was wrong)

The branch predates master's security/render batch (`95910d0`): `git diff master..HEAD` on the render path showed the branch LACKS three master pieces —

1. `collectFenceLanguages(ast)` in `packages/renderer/src/highlight.ts` (exported from `packages/renderer/src/index.ts` on master);
2. the inline-path grammar pre-warm in `apps/web/src/workspace.ts renderPreview`: `await highlighter.ensureLanguages(collectFenceLanguages(ast)).catch(() => {})` before `renderToSafeHtml`;
3. (worker path only) master's refactor of the worker's private language collector onto the shared export.

Rung 3 loads Shiki grammars lazily (ADR-0024). Without the inline-path pre-warm, the first render of a `rust` fence never loads the grammar, so the synchronous `highlight` degrades that fence to plain escaped code — `<pre><code class="language-rust">` with no `tk-*` spans, forever. That is exactly the observed assertion failure, and it explains why the failures also reproduced with my `workspace.ts` reverted to HEAD (the missing fix was in HEAD itself, not in my changes). The worker path on the branch already had its own private warm-up, which is why the app looked fine in the browser flows while the inline-path tests failed.

## Fix

Ported exactly the two missing master pieces onto the branch, verbatim in substance:

- `packages/renderer/src/highlight.ts` — added `collectFenceLanguages` (master's implementation and doc comment) with the `walk`/`MarkdownNode` import; exported from `packages/renderer/src/index.ts`.
- `apps/web/src/workspace.ts` — the inline render path now pre-warms: `await highlighter.ensureLanguages(collectFenceLanguages(ast)).catch(() => {})` before `renderToSafeHtml`, with master's comment.

The worker path was left as-is (its private `collectLanguages` already does the same pre-render; master's refactor there is cosmetic). Master's unrelated branch-only differences (link-policy, CSP, storage validator) were NOT ported — the coordinator's merge brings those.

## Verification

| Command | Result |
|---|---|
| `vitest run test/workspace.test.ts` (before) | exit 1 — 2 failed / 7 (reproduced) |
| same (after) | exit 0 — **7/7**, tests unmodified |
| `vitest run test/` (apps/web, full, excluding e2e) | exit 0 — **68 passed / 68** (all beads' 52 tests + the 2 fixed + everything else) |
| `vitest run` (packages/renderer) | 131 passed / 134; `test/highlight.test.ts` 6/6 — the 3 failures are the same environmental set recorded before this fix (theme screenshot baselines ×2, Firefox sandbox timeout; Firefox cannot launch in this sandbox per chat C's note) |
| `tsc --noEmit` (apps/web and packages/renderer) | exit 0 both |
| `vite build` + `node scripts/check-bundle.mjs` | exit 0 — **M6 gate ok: 0.94 MB / 2.00 MB** |

## Bead

`onemark-2xt`: diagnosis corrected in `--notes` (title/description still say "timing" — retitle if convenient). Ready to close with this fix.

## Remaining beads

None of my own beads have open implementation work: 76u.2/.3/.4/.11/.12 shipped in the main batch (ready to close, awaiting coordinator), and 2xt is closed-out by this addendum. Stopping here per the brief.
