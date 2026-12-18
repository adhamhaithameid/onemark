# 2026-12-18 — MVB plan approved, Phase 0 executed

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
