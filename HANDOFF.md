# OneMark — Handoff

**Read this first when picking the project back up.** Updated at the end of every working session.

| Field | Value |
|---|---|
| Last updated | 2026-12-19 |
| Phase | **Phase 2 (macOS) in progress** — 2.1 and 2.3 merged (the desktop tree, external-change reloads), the save replaces (`onemark-76u.5.1`), and the kill -9 harness passes both windows (`onemark-76u.5.2`). **Blocker: the desktop shell's webview never runs scripts (`onemark-76u.5.3`, P1)** — it gates MVB 2.2's desktop run and 2.5's author run. MVB plan: [`docs/09`](docs/09-MVB-Implementation-Plan.md) |
| Live | https://adhamhaithameid.github.io/onemark/ (v0.1.0 site + app — the dashboard layout deploys from `master` after the next merge+push) |
| Repo | https://github.com/adhamhaithameid/onemark — master carries the org CI/CD port and Phases 1.1–1.4 |

---

## Where things stand

Phase 1 shipped on web (all merges are PRs that passed the gates and
showed the report comment):

- **Org CI/CD port** (PR #9, `b364e3a`) — both workflows pass 12 of 12
  checks. Causes and fixes are in the PR body; the sanitiser run count,
  the parity rule R31, and the per-platform screenshot baselines carry
  beads. Two findings filed, not fixed: `onemark-w7f.1` (jsdom
  quadratic listeners), `onemark-3d8` (mutation gate is a warning).
- **Phase 1.1 workspaces** (PR #10, `9a72b6e`) — the persisted workspace
  list, restore at launch (`onemark-mw1`).
- **Phase 1.2 tree CRUD** (PR #11, `ab55bc1`) — create, rename, move,
  duplicate, delete over a web provider, pinned at the seam (`onemark-p8i`).
- **Phase 1.3 autosave** (PR #12, `0cf8570`) — one write queue per tab
  (`packages/storage/src/autosave.ts`), the identity rule for cleanliness,
  Notes-only wiring, the status-bar save state, two real-Chromium e2e
  flows, ADR-0035 (`onemark-b97`).
- **Phase 1.4 markers** (PR #13, `2df8983`) — favourites, pins, recents
  from the `LibraryStore`; the KV list retired (`onemark-g61.10`).
- **Desktop replace save** (PR #14, `5ab1e04`) — the desktop save
  replaces through the verified Rust `rename_path_replace`; the OS trash
  stays out of the save path; desktop autosave on (`onemark-76u.5.1`).
- **Desktop Notes tree** (PR #15) — `NotesShellHandle.mountTree`, the
  remembered folder restores at boot, marker actions hide without a
  store (`onemark-g61.9`).
- **External-change reloads** (PR #17, `04efddb`) — MVB 2.3: tree opens
  are real documents; the watch drives clean reloads and dirty prompts;
  the app's own autosave never triggers either (`onemark-g61.11`).
- **The kill -9 harness** (PR #18, `272c17f`) — MVB 2.2: real SIGKILL,
  both kill windows proven (mid-write discards; post-write recovers),
  headless at the process level (`onemark-76u.5.2`).
- **The desktop shell is broken** (`onemark-76u.5.3`, P1) — the webview
  never runs its scripts; see the bead for the evidence and next steps.
  It gates the desktop-build parts of MVB 2.2 and the 2.5 author run.

The verified scoreboard below predates this session's merges; CI is now
the arbiter (PR-only, gates + report comment before merge).

## Next actions (roadmap, not tickets)

1. **Fix the desktop shell** — `onemark-76u.5.3` (P1): the webview never runs scripts; `tauri dev` with devtools is the recorded next step. It gates MVB 2.2's desktop run and the 2.5 author run.
2. **Author decisions pending** — Q2 PWA fallback, Q3 RTL, Q4 wikilinks, Q6 metadata sync (`07-PRD` §8).
3. **`bd dolt push`** — publish the migrated beads schema (author approval needed; only one clone may migrate).
4. **Perf** — quiet-machine arbitration for rungs 2–4 (`onemark-wjc`, `onemark-7et.2`); quick-open p95 (MVB 1.5) waits on it. `onemark-7et.4.1`: three timing tests need explicit timeouts (the fixed 5 s default is the root cause).
5. **jsdom upgrade** — `onemark-w7f.1`: the quadratic listener cost; the sanitiser fuzz runs 1200 cases because of it.
6. **Phase 3+** — v0.2.0, M3, M4 spike, shoulds.

## Standing constraints

- **Commit/push discipline**: local commits are authorised autonomously; pushes wait for the author's explicit yes. `bd dolt push` counts as a push.
- **Architecture**: modular monolith; small files; deep modules — entry points only across packages (`pnpm lint:boundaries`); next free ADR number **0036**.
- **The corpus manifest is frozen** — known-gap tagging is annotation, never re-selection.
- **Toolchain**: Rust needs `PATH="$HOME/.cargo/bin:$PATH"` (PATH shadows 1.97.1 with MacPorts 1.84.0). pnpm 10.28.2 works on PATH again (corepack also fine). wasm-bindgen-cli must stay version-matched to the crate. Run vitest per package, never at the root.

## Session log

| Date | Session | Output |
|---|---|---|
| 2026-06-02 | Initial scoping | Problem framing. [Log](docs/session-logs/2026-06-02-initial-scoping.md) |
| 2026-08-16 | Architecture grilling | 11 ADRs, doc set. [Log](docs/session-logs/2026-08-16-architecture-grilling.md) |
| 2026-08-18 | M0 foundation | First code, OQ-3/4/6. [Log](docs/session-logs/2026-08-18-m0-foundation.md) |
| 2026-08-21 | Security audit | 4 defects, corpus 49→93. [Log](docs/session-logs/2026-08-21-security-audit.md) |
| 2026-08-22 | Plan completion + M1a/M1b/M1c | Render layer, gates, editor. [Logs](docs/session-logs/) |
| 2026-09-20 | **Campaign** | Backup/corpus/M5/design/deploy/sync/analytics/spike/marketing — see [log](docs/session-logs/2026-09-20-campaign.md) |
| 2026-11-15 | Repo repair + desktop first run | `.git` restored, beads DB recreated, shell launched — see [log](docs/session-logs/2026-11-15-repo-repair-desktop-run.md) |
| 2026-11-19 | Overnight v2 coordination | Five-branch merge plan, quota incidents — see [log](docs/session-logs/2026-11-19-overnight.md) |
| 2026-12-18 | **MVB plan + Phase 0** | Plan approved ([docs/09](docs/09-MVB-Implementation-Plan.md)); app-shell + renderer-gate merged, workspace split, boundaries in CI, beads repaired — see [log](docs/session-logs/2026-12-18-mvb-plan-phase-0.md) |
| 2026-12-18 | **Phase 1 + desktop replace** | CI ported and green (PR #9); Phases 1.1–1.4 on web (PRs #10–#13); the desktop save replaces (PR #14); the desktop Notes tree (PR #15) — see [log](docs/session-logs/2026-12-18-phase-1.md) |
| 2026-12-19 | **Phase 2: reloads + crash harness** | External changes drive the desktop tabs (PR #17); the kill -9 harness passes both windows headlessly (PR #18); the shell webview bug found (`onemark-76u.5.3`) — see [log](docs/session-logs/2026-12-18-phase-2.md) |
