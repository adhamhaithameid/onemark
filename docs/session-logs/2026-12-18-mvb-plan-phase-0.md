# 2026-12-18 — MVB plan approved, Phase 0 executed

## Afternoon (same session, continued)

- **Org CI/CD port**: scanned sis-backend (Woodpecker + Jenkins + gate.sh),
  frontend-builder (no CI), academic-advisor pair (no CI; advisor-frontend
  has a local verify chain: no-comments → vitest → type-coverage ≥80).
  Ported the sis gate pattern: scripts/ci/gate.sh (unit, typecheck,
  type-coverage ≥80, coverage, diff-coverage ≥70 vs merge-base, boundaries,
  bundle, e2e; rust + mutation as warnings), aggregate.sh, pr-report.mjs;
  the web/e2e Actions jobs folded into one gates job. Gates verified locally
  — all pass; the sweep itself caught: apps/web had NO coverage run (added;
  diff-coverage then measured 80.38% ≥ 70) and the screenshot/fuzz suites
  need flaky-retry under coverage instrumentation. `viewer-mode` pin kept.
- **Pushes (approved)**: `integration/v2` → origin (a68f2d5..fcda291),
  `bd dolt push` (schema v74 published).
- **Q1 answered**: both Live styles ship — `liveStyle` setting
  ('element' Obsidian default, 'block' Typora) in the settings panel;
  PRD updated. Web 332/332.
- **Pages dashboard**: apps/hub/index.html is the new site root (cards:
  app /floorplan map /graphify graph /marketing under /site/); marketing
  builds under ONEMARK_BASE=/onemark/site/ (trailing-slash fix in
  next.config), app links one level up; deploy.yml stages hub, /app,
  /site, /graph, /map. floorplan fully built (245/245 files described via
  three parallel subagents, 22 modules, 4 flows, tour, 8 recent-work
  cards) and committed for Pages.
- **Architecture decision**: the author chose the **full native Rust UI**
  for desktop + a **Notes MCP server** (Rust, stdio). ADR-0033 (native UI,
  framework by timeboxed spike), ADR-0034 (MCP) written; epic
  `onemark-geb` filed; docs/10-Native-Track-Plan.md (R1–R4) is Proposed
  pending approval. Phase 1 web (TS shell) continues unchanged meanwhile.


## Plan

- Scanned the whole project: `HANDOFF.md` (stale at 11-15), `GLOSSARY.md`,
  docs 00–08, ADR 0014–0032, the session logs incl. the 2026-11-19
  overnight coordination log, branch/worktree state, beads (down).
- Author scoping answers: MVB = **web + macOS first**; "all the spaces" =
  **all planned work**; mobile enters through the **Tauri mobile spike**;
  MVB ships **unsigned**.
- Standing mandates added mid-session: **modular monolith**, **small
  files**, **pnpm**, tool set (beads, codebase index, graphify, Floorplan),
  **enhanced CI**. Recorded in `bd remember` and the session memory.
- Wrote [`docs/09-MVB-Implementation-Plan.md`](../09-MVB-Implementation-Plan.md)
  (goal, facts with sources, three approaches, phases 0–6 with verify
  gates, risks, out-of-scope). Approach A (one integration line,
  milestone-ordered) approved. Updated `04-Build-Plan.md` progress.

## Phase 0 execution

| Step | Result |
|---|---|
| 0.1 beads repair | Backup → `bd migrate schema --force` → schema v74; `bd list` works. `bd dolt push` (publish) awaits the author |
| 0.2 renderer-gate | Merged clean (`c01cef1`) |
| 0.3 app-shell | Conflicts exactly per the hazard table (`index.html`, `package.json`, `main.ts`, `styles.css`, `workspace.ts`, lockfile). Resolution: storage-v2 model (TauriFolderTree + AtomicStorageProvider + `degraded`) under the app-shell's mode architecture; union toolbar; workspace.ts = tab spine + views/virtualisation/live/formatting/editing. Merged `fa51a5b` |
| 0.4 gates | typecheck 10/10 · web 329/329 · renderer 155/155 · storage 349/349 · engine 57/57 · design-tokens 42/42 · cargo 20 + clippy · src-tauri 32 · bundle 0.98/2 MB · E2E 5/5. One real fix: the outline click called `scrollIntoView` unguarded (jsdom lacks it) — feature-guarded in `notes-shell.ts` |
| 0.5 small files | `workspace.ts` 1041 → 534-line entry + ten modules ≤ 200 lines (`83e3684`, `72f2251`). Also fixed: the frontmatter panel now binds the ACTIVE tab dynamically instead of the tab at creation |
| boundaries | dependency-cruiser installed; `.dependency-cruiser.cjs` with four rules adapted to `packages/*` (entry points = `src/` top-level files; apps free inside; contract suites exempt; no cycles). Proven: clean → deep import → exit 1 → clean. `pnpm lint:boundaries`; CI web-job gate; `packages/README.md`; `AGENTS.md` pointer (`2f6f9bd`) |
| CI | concurrency cancel-in-progress + boundary gate; pnpm caching already present on all jobs |
| tooling | Floorplan plugin installed via `claude plugin`; graphify `--update` started over the merged tree |

## Merge-resolution notes (for future merges on this line)

- Two `workspace.ts` worlds: storage-v2/live-view grew views + preview
  pipeline on a single-document core; app-shell grew the tab system. The
  union keeps app-shell's tab lifecycle and routes HEAD's per-tab features
  through per-tab compartments. `viewByDoc` (76u.2) keys on `ref.id`.
- Live view is lazy once per workspace; `extApplied`/`liveApplied` flags
  live on each tab; `markdownFactory()` gives new tabs the parser
  extensions once loaded.
- Depcruise resolution notes: unresolvable specifiers drop out of the
  graph silently; exports-map packages block deep paths; pnpm strict
  layout hides undeclared deps — probe violations from a package that
  declares the dependency.

## Open items

- Phase 1–6 per [`docs/09`](../09-MVB-Implementation-Plan.md).
- `bd dolt push` approval (schema publish; single-migrator rule).
- Q1/Q2/Q3/Q4/Q6 author decisions; quiet-machine perf arbitration
  (`onemark-wjc`, `onemark-7et.2`); prototype gallery validation.
- graphify refresh finishing in the background.
