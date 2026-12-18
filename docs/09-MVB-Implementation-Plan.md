# OneMark — MVB Implementation Plan

| Field | Value |
|---|---|
| Status | **Approved.** The author approved approach A and said "go ahead" on 2026-12-18. |
| Date | 2026-12-18 |
| Owner | Adham Haitham Eid |
| Amends | [`04-Build-Plan.md`](04-Build-Plan.md) (ordering only; milestone definitions stay there) |
| Decisions | [ADR-0025](adr/0025-two-app-modes-viewer-and-notes.md) (modes), [ADR-0026](adr/0026-rust-core-tauri-ui-confirmed.md) (Rust core + Tauri), [ADR-0027](adr/0027-live-view-lezer-decorations.md) (Live view), [ADR-0030](adr/0030-notes-perf-budgets.md) (Notes budgets), [ADR-0031](adr/0031-library-metadata-lives-in-app-data.md) (library store) |
| Scope ruling | The author ruled MVB = **web + macOS first**; "all the spaces" = **all planned work**; mobile enters through the **Tauri mobile spike**; MVB ships **unsigned** builds. |

## 1. Goal

Carry every planned platform to a minimum viable build of the whole project, in a fixed order, with each phase independently shippable.

**Done condition (testable):** the v2 done-line sentence is literally true on web and on macOS — *"the author keeps a folder of notes open across launches, switches modes without losing the document, cursor or scroll position, and writes in Live view without losing a character after a crash"*; `v0.2.0` is tagged and the web deploy is live; the Windows and Linux builds launch, render, and open folders; the mobile spike decision is recorded in an ADR.

## 2. Current state (facts, with sources)

| # | Fact | Source |
|---|---|---|
| 1 | Web v0.1.0 shipped and deployed; CommonMark 652/652, GFM 22/22, M5 parity 100.00% of 53 gated docs, XSS 93/93, bundle 0.94 MB of the 2 MB budget | `HANDOFF.md` 2026-11-15; overnight log 2026-11-20 02:45 |
| 2 | `integration/v2` sits 35 commits ahead of `master`; merges landed: `work/ci-gates`, `work/rust-render`, `work/storage-v2`, `work/live-view`, `work/fixtures` | `git log --oneline master..integration/v2`, 2026-12-18 |
| 3 | Two branches are unmerged: `work/app-shell` (4 commits — mode architecture, Notes shell, palette, drawers, quick open, settings, outline) and `work/renderer-gate` (1 commit — screenshot suite joins the default gate) | `git branch --contains`, 2026-12-18 |
| 4 | Known merge hazards: `workspace.ts`, `main.ts`, `index.html`, `styles.css`, `package.json`, `pnpm-lock.yaml` overlap across app-shell, live-view, rust-render, storage-v2 | overnight log 2026-11-20 03:15 |
| 5 | Perf budgets fail: M1a 260–315 ms (target < 100 ms), M1b 6.2–8.4 s adjusted (target < 500 ms); ladder rungs 1–4 landed; rung 4 verdict (`onemark-7et.2`) needs quiet-machine browser arbitration | `HANDOFF.md`; overnight log 15:23 |
| 6 | The beads Dolt store refuses 8 pending schema migrations (v66 → v74) on the remote-backed database; `bd` commands fail | `bd prime` output, 2026-12-18 |
| 7 | `HANDOFF.md` is stale: last updated 2026-11-15, before the whole v2 integration | `HANDOFF.md` header |
| 8 | M2 tasks 2.1–2.7 done; 2.8 signing waits on the author's Apple Developer ID; the author has not yet confirmed an interactive desktop run | `04-Build-Plan.md` progress table |
| 9 | M3 (Windows + Linux) and M4 (mobile) are not started; mobile is gated on spike `onemark-m10.2` | `04-Build-Plan.md` progress table |
| 10 | Open author decisions: Q1 Live-view default, Q2 PWA fallback, Q3 RTL, Q4 wikilinks, Q6 metadata sync | `07-PRD-v2-two-modes.md` §8 |
| 11 | Tool rules: run vitest per package with absolute binaries (root-level run is a false-failure trap); cargo lives at `~/.cargo/bin` (PATH shadows 1.97.1); pnpm is broken — use corepack for installs | `docs/08-Environment-Notes.md`; session memory 2026-11 |
| 12 | ADR numbers collided across campaign branches; the renumber landed 0028–0032; the next free number is 0033 | commit `9d96628` |

## 3. Approaches

1. **A. One integration line, milestone-ordered — chosen.** All work lands on `integration/v2` in phase order (below). Cost: serialization. Risk: low; each phase ends shippable. It buys a green base under a solo author with variable bandwidth. *Approved by the author, 2026-12-18.*
2. **B. Parallel worktree waves, coordinator-led** (the 2026-11 campaign style). Cost: coordination + merge-hazard overhead. Risk: recorded quota kills, ADR collisions, uncommitted losses. Buys wall-clock speed only with parallel agent quota.
3. **C. Thin release first.** Ship v0.2.0 from the merged state without `work/app-shell`, then build Notes on `master`. Cost: ships a half-mode app and re-introduces an integration step later. Buys an early tag; not worth it — the v2 work is the point of the release.

## 4. Steps (in work order)

### Phase 0 — Integrate and repair (repo health; no features)

| # | Step | Checkable result |
|---|---|---|
| 0.1 | Back up `.beads/`, then repair the beads store: apply migrations v66 → v74 per the bd recovery doc; if the store will not open, re-clone from the git remote (`refs/dolt/data`) | `bd list --status=open` prints issues |
| 0.2 | Merge `work/renderer-gate` into `integration/v2` | merge commit; no conflicts expected |
| 0.3 | Merge `work/app-shell` into `integration/v2`; hand-splice `workspace.ts`, `main.ts`, `index.html`, `styles.css`, `package.json`; regenerate `pnpm-lock.yaml` with corepack pnpm | merge commit; typecheck clean |
| 0.4 | Run all gates: typecheck all packages; per-package vitest (absolute binaries); `cargo test` + clippy + `cargo deny`; bundle gates on both entries (Viewer ≤ 2 MB gzipped; Notes per ADR-0030); fidelity M5 ≥ 98%; XSS 93/93; corpus determinism; E2E | every gate green on `integration/v2` |
| 0.5 | Refresh `HANDOFF.md`; write the session log; file beads epics for phases 1–6 (next ADR number stays 0033) | epics exist; `bd ready` lists phase 1 |

### Phase 1 — Notes done-line on web (M5)

| # | Step | Checkable result |
|---|---|---|
| 1.1 | Workspaces: add folders as workspaces; restore the list at launch (workspace store, never localStorage) | relaunch restores workspaces |
| 1.2 | Tree CRUD: create, rename, move, duplicate, delete (confirm on web; trash on desktop in phase 2) | contract suite green |
| 1.3 | Tabs: dirty marker; restore open tabs at launch | tab suite; relaunch restores tabs |
| 1.4 | Favourites, pins, recents per ADR-0031 (one entry per (workspace, path); follows renames) | library-store suite green |
| 1.5 | Quick open ≤ 50 ms p95 at 10,000 files | CI-gated benchmark (ADR-0030) |
| 1.6 | Autosave: temp file, then rename; recovery of text typed ≤ 1 s before a simulated crash | crash-recovery harness green |
| 1.7 | Live view ships with the author's Q1 default (run the demo, then pick) | default recorded in ADR-0027 appendix or a settings note |
| 1.8 | Mode switch keeps document, cursor, scroll; launch rules (file open → Viewer) | mode-switcher suite green (`onemark-4mr`) |
| 1.9 | External change: clean tab reloads; dirty tab asks | watch-core suite green (`onemark-g61.5`) |

**Phase 1 done when the done-line sentence is literally true in real Chromium.**

### Phase 2 — macOS to the same bar (M2 close-out)

| # | Step | Checkable result |
|---|---|---|
| 2.1 | Wire the Notes shell onto `TauriFolderTree` (rest of `onemark-g61.9`) | create/rename/move/delete work in the desktop build |
| 2.2 | Autosave + recovery through Rust atomic writes; deletes go to OS trash | kill -9 harness on the desktop build |
| 2.3 | File watch drives the reload rule (clean reloads, dirty asks) | `git pull` updates an open, clean tab |
| 2.4 | Determinism web ≡ macOS on the corpus stays green | CI determinism job green |
| 2.5 | Author runs the app and confirms the done-line on macOS | author confirmation recorded in the session log |

### Phase 3 — Perf close-out and release v0.2.0

| # | Step | Checkable result |
|---|---|---|
| 3.1 | Quiet-machine arbitration for rungs 2–4; verdict `onemark-7et.2`; arbitrate ADR-0030 Notes budgets | numbers recorded with machine state noted |
| 3.2 | If budgets still fail: rung 5 (streaming sanitisation) or a documented relaxation ADR | M1a < 100 ms, M1b < 500 ms, or relaxation ADR |
| 3.3 | Release: changelog, version bumps, `integration/v2` → `master`, tag `v0.2.0`, deploy web (push needs the author's explicit yes) | release live; site + app updated |

### Phase 4 — Windows + Linux (M3)

WebView2 and WebKitGTK builds; WebKitGTK perf check (known weak point); CI matrix across all three desktops; `.msi`, `.AppImage`/`.deb` packaging. **Done when:** both launch, render, and open folders; determinism green everywhere.

### Phase 5 — Mobile spike and builds (M4)

Timeboxed spike `onemark-m10.2` → go/no-go ADR. On go: iOS build + Files app open, Android build + Storage Access Framework, touch ergonomics in CodeMirror 6, determinism across mobile targets. On no-go: record the ADR and decide the PWA fallback (Q2). **Done when:** the M4 table is satisfied, or the no-go ADR exists.

### Phase 6 — Shoulds and backlog

Full-text search on the QuickOpen index; author decisions Q3 (RTL), Q4 (wikilinks), Q6 (metadata sync); deferred candidates (Obsidian dialect profile, print/PDF, native Swift app, comrak rewrite) stay deferred until promoted; sync adapter OAuth registrations; M2 2.8 signing when the Apple Developer ID exists; prototype gallery validation.

## 5. Risks

| Risk | Early sign | Mitigation |
|---|---|---|
| The app-shell merge tangles the shared files | conflict list matches fact 4 | hand-splice per file; keep one merge commit; gates before commit |
| Screenshot suite flakes CI once default-gated | renderer fails only on screenshots in CI, passes locally | mark baselines env-tolerant; keep a re-baseline script |
| Budgets still fail after rung 4 | quiet-machine arbitration above target | rung 5 or relaxation ADR — never a silent budget edit |
| Beads migration fails | `bd` still refuses after the backup + attempt | re-clone the store from `refs/dolt/data` on the remote |
| Quota limits kill long uncommitted stretches | agent stops mid-phase | checkpoint-commit after every verified unit |
| Arbitration needs a quiet machine | identical builds differ more than 2× between runs | schedule the author-assisted quiet window (phase 3.1) |

## 6. Out of scope

- Signing and notarization (M2 2.8) — waits on the author's Apple Developer ID.
- The deferred candidates list, until promoted by an author decision.
- Q3, Q4, Q6 implementations before the author answers.
- Pushing to `origin` without the author's explicit approval; local commits are authorized.
