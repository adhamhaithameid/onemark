# REPORT — chat D2 (docs + CI guard), worktree `.worktrees/rust-render`

Date: 2026-11-19. All changes left uncommitted. No git writes of any kind
(no commit, push, branch, or stash). No attribution text anywhere.
Base state: the three D2 commits from the earlier chat D wave already
landed as be87ed4 / b690176 / 160a407.

## Bead onemark-hmz.5 — finish the v2 scope rewrite

Every edit made, file by file:

- **docs/01-Brief.md** — header gains an "Amended 2026-11-19" row naming
  ADR-0025/0026/0027; a v2 amendment paragraph sits directly under the
  one-sentence pitch (Viewer keeps v1 scope + non-goals; Notes lifts "not a
  note app" for the Notes shell only, with links to the three ADRs and PRD
  v2); "Honest framing" now says the non-goals list is binding *as amended
  for Notes mode*; "Not targeted" bullet now scopes Notes deliberately (the
  author's own notes, no graph view / backlinks / tag database / PKM).
- **docs/02-PRD.md** — §3.1 "Not a note-taking app" and "Not a WYSIWYG
  editor" each carry an amendment annotation naming which ADR lifts what
  (ADR-0025 / ADR-0027) and what stays binding in both modes; the six other
  non-goals carry explicit "Unchanged" markers so nothing reads as silently
  weakened; §4 "Explicitly not targeted" bullet amended the same way.
- **docs/04-Build-Plan.md** — revised-date row; principle 3 becomes
  per-mode (Viewer answers to §5.1, Notes to PRD v2); **new M5 milestone**
  ("Notes mode — the file manager and live writing") with 8 tasks and
  verifies, its own done-line sentence, and a pointer to the viewer-mode CI
  job; "v2 candidates" renamed "Deferred candidates" with live-preview
  struck and marked *promoted into M5* (ADR-0027); progress table gains an
  M5 row stating what landed (Live view, library core via 76u/g61 beads)
  and what does not exist yet (the Notes shell).
- **README.md** — pitch line mentions the v2 Notes mode; status table gains
  an M5 row; the known-fidelity-gaps paragraph is refreshed (footnote shape
  shipped 2026-11-19, issue-link shortening works for `owner/repo#N`, the
  math boundary case documented, `#123`/`@user` still gaps);
  "What OneMark is not" rewritten per-mode with the ADR-0025/0027 links.

**grep sweep result:** `grep -rn "not a note\|note-taking\|WYSIWYG\|no
folder browsing"` over README.md, docs/*.md, HANDOFF.md leaves only:
annotated originals in PRD §3.1 (with their amendment notes), competitor
table rows ("Typora | WYSIWYG editor"), and the PRD-v2 file itself. No doc
still claims the v1-only scope without amendment. HANDOFF.md needed no edit
(it describes session state, not scope).

## Bead onemark-xhu.5 — blocking `viewer-mode` CI job

- **.github/workflows/ci.yml** — new last job `viewer-mode` ("Viewer entry
  — fidelity, XSS, bundle, E2E", ubuntu-latest). Reuses existing commands
  exactly as the other jobs run them: `pnpm install --frozen-lockfile`,
  `./scripts/build-wasm.sh`, then
  `pnpm --filter @onemark/engine test` (CommonMark 652 / GFM 22),
  `pnpm --filter @onemark/renderer test` (present layer + the 93-vector
  XSS corpus — it runs in Node, verified),
  `pnpm --filter @onemark/fidelity test`,
  `pnpm --filter @onemark/fidelity diff` (M5 ≥ 98%),
  `pnpm --filter @onemark/web build`,
  `node scripts/check-bundle.mjs` (M6),
  `pnpm --filter @onemark/web exec playwright install chromium --with-deps`
  + `pnpm --filter @onemark/web test:e2e` (the 5 flows).
  No new scripts were invented.
- **apps/web/test/viewer-mode-pin.test.ts** (new) — TDD: written first,
  red (6 of 7 pins failed), then the job was added, then green (7/7). The
  pins string-pin the job key and every gate command inside the job block,
  in the security-pins style; a renamed, thinned, or removed job fails the
  apps/web suite — the same suites the job exists to protect.

## Bead onemark-7et.4 — Notes perf budgets (ADR-0030)

- **docs/adr/0030-notes-perf-budgets.md** (new, Proposed) — records the
  four budgets: tree mount + first paint (10 000 files) < 500 ms; tab
  switch < 50 ms; cold start < 1 000 ms per platform; quick-open p95
  < 50 ms. Each row names its arbitration path per the ADR-0016 rule.
- **apps/web/test/notes-perf-floor.test.ts** (new) — the one jsdom-safe
  gate: a synthetic 10 000-file + 500-folder tree must mount *completely
  and structurally correctly* (10 500 rows, folder-first order, name/kind
  data attributes) — zero timing assertions, therefore zero flake. The
  measured median is recorded as a floor: **265.5 ms in jsdom** (median of
  3, machine under unrelated load; classified single-run). Test bug found
  during TDD (final-tree removal before assertions) — fixed, green.
- **Tab switch and cold start are deliberately NOT gated:** jsdom has no
  layout/paint/compositor, so a wall-clock gate there would be a flake
  factory or a fiction. ADR-0030 documents both as browser-arbitrated.
  Quick-open is already gated by the g61.7 index contract suite.
- **The bead stays open by design** (per the brief's instruction): its
  acceptance is "budgets recorded in an ADR and gated" — recorded here,
  gated where measurable without flake; the browser arbitration lands when
  the Notes shell exists. Progress note on the bead says exactly this.

## Commands run + real output (tails)

- `../../node_modules/.bin/vitest run test/viewer-mode-pin.test.ts` (first
  run) → `Tests  6 failed | 1 passed (7)` — the intended red.
- Same command after adding the job → `Tests  7 passed (7)`.
- Job keys sanity check (node regex over ci.yml) →
  `top-level job keys: push, pull_request, rust, web, e2e, browser-security, contract, viewer-mode`,
  `viewer-mode last job: true`.
- `../../node_modules/.bin/vitest run test/notes-perf-floor.test.ts` →
  `[floor] 10k-tree mount median: 265.5 ms (browser arbitration pending,
  ADR-0030/ADR-0016)` + `Tests  1 passed (1)`.
- apps/web full suite → `Test Files  6 passed (6)` / `Tests  69 passed
  (69)` (includes the new pin + floor tests).
- `tsc --noEmit` (apps/web) → exit 0.
- `pnpm spec` → `ok CommonMark cases: 652` / `ok GFM gated cases (M4): 22`
  / `ok XSS vectors: 93` / `Spec corpora intact.` (exit 0).
- M5 diff (as the CI job runs it) → `M5 parity: 98.11% of 53 (gate ≥ 98%)`.

## Beads

- **Ready to close (pending your review):** `onemark-hmz.5` (all four docs
  rewritten + grep sweep clean), `onemark-xhu.5` (job shipped + pin test).
- **Left open, by design:** `onemark-7et.4` — budgets recorded and the
  jsdom-safe gate shipped; browser arbitration pending the Notes shell.
  Close note is on the bead.

## Not verified / known gaps

- The `viewer-mode` job has **not run in real GitHub Actions** — no push
  was allowed. Verified locally: YAML parses as expected job keys (regex
  check), every command is copied from jobs that already run in this repo,
  and the pin test guards the text. First push will be the true test.
- The E2E flows inside the new job reuse the existing `test:e2e` script and
  were not re-run locally here (Chromium launch is flaky in this sandbox —
  known from chat C's findings); they run in CI today in the `e2e` job with
  the identical invocation.
- The tree floor harness mounts a synthetic row shape (the planned sidebar
  does not exist yet — `onemark-g61` owns the library). It pins DOM-scale
  feasibility, not the product's final number. ADR-0030 says this plainly.
- Cold start and tab switch have **no numbers at all** yet — deliberately;
  both need real platforms (ADR-0016 discipline).
- `pnpm -r test` for the whole workspace was not re-run in this session;
  only the affected package (apps/web) plus the gates the new CI job runs
  (spec, M5 diff) were re-verified.

## Blast radius / rollback

All D2 changes are documentation, one workflow block, and three new test
files. Nothing in product code changed; the renderer/engine/renderer-suite
surfaces are untouched. Rollback: `git checkout -- README.md docs/01-Brief.md
docs/02-PRD.md docs/04-Build-Plan.md .github/workflows/ci.yml` and delete
`apps/web/test/viewer-mode-pin.test.ts`,
`apps/web/test/notes-perf-floor.test.ts`, `docs/adr/0030-notes-perf-budgets.md`.
