# OneMark — Handoff

**Read this first when picking the project back up.** Updated at the end of every working session.

| Field | Value |
|---|---|
| Last updated | 2026-12-23 |
| Phase | **One interface on every platform** ([ADR-0036](docs/adr/0036-one-interface-tauri-everywhere.md)). The work is **uncommitted** in the worktree `onemark-wt-shell`, branch `work/shell-webview-fix`. Read [the session log](docs/session-logs/2026-12-23-one-interface.md) first. |
| Live | https://adhamhaithameid.github.io/onemark/ (v0.1.0 site + app — the dashboard layout deploys from `master` after the next merge+push) |
| Repo | https://github.com/adhamhaithameid/onemark — master carries the org CI/CD port and Phases 1.1–1.4 |

---

## Where things stand

Phases 1 and 2 are merged (PRs #9 to #18, see the session logs). This session rebuilt the interface and fixed the desktop shell on top of them.

## Next actions

1. **Merge the worktree.** It fixes data loss that the live site still has. Close the tickets with the label `ready-to-merge`.
2. **Run `platforms.yml`** after the push, and fix what Windows, Linux, iOS and Android report.
3. **Feature gaps** against Bear and Obsidian: epic `onemark-g7q`.
4. **Speed of big notes:** `onemark-7et.2`, and the renderer in Rust (`onemark-geb.2`).
5. **Author decisions:** graph view, canvas and plugins (in `onemark-g7q`), remote images (`onemark-ejm`), metadata sync (Q6).
6. **`bd dolt push`**: needs the author's approval.

## Standing constraints

- **Commit/push discipline**: local commits are authorised autonomously; pushes wait for the author's explicit yes. `bd dolt push` counts as a push.
- **Architecture**: modular monolith; small files; deep modules — entry points only across packages (`pnpm lint:boundaries`); next free ADR number **0037**.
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
| 2026-12-23 | **One interface** | ADR-0036; unified shell; Rust index; the desktop app runs; four data-loss bugs fixed — see [log](docs/session-logs/2026-12-23-one-interface.md) |
