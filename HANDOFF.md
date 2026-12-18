# OneMark — Handoff

**Read this first when picking the project back up.** Updated at the end of every working session.

| Field | Value |
|---|---|
| Last updated | 2026-12-18 |
| Phase | **Phase 0 of the MVB plan done** — `work/renderer-gate` + `work/app-shell` merged into `integration/v2`, every local gate green, the workspace module split into small files, module boundaries enforced in CI. Next: Phase 1 (Notes done-line on web) per [`docs/09-MVB-Implementation-Plan.md`](docs/09-MVB-Implementation-Plan.md) |
| Live | https://adhamhaithameid.github.io/onemark/ (site) · [/app/](https://adhamhaithameid.github.io/onemark/app/) (the v0.1.0 app — v0.2 work is local, not pushed) |
| Repo | https://github.com/adhamhaithameid/onemark — `integration/v2` is **local-ahead**; pushes wait for the author's explicit yes |

---

## Where things stand

The 2026-11 campaign's five work branches are merged. The approved MVB
plan ([`docs/09`](docs/09-MVB-Implementation-Plan.md)) sequences the rest:
Phase 1 lands the Notes done-line on web, Phase 2 lifts macOS to the same
bar, Phase 3 releases v0.2.0, then M3 ports, the mobile spike, and the
shoulds. Phase 0 completed 2026-12-18:

- **Branches merged** — `work/renderer-gate` (`c01cef1`), `work/app-shell`
  (`fa51a5b`, hand-spliced: `main.ts` keeps the storage-v2 model —
  `TauriFolderTree` + atomic saves + journal — under the app-shell's mode
  architecture; `workspace.ts` is a structural union of the tab spine and
  the views/virtualisation/live/formatting/editing subsystems).
- **Workspace module split** (`83e3684`, `72f2251`) — the 1041-line
  `workspace.ts` is now a 534-line entry point plus ten sibling modules
  under `apps/web/src/workspace/`, each under 200 lines. The author's
  standing rule: small files, easy edits and scans.
- **Deep-module boundaries** (`2f6f9bd`) — dependency-cruiser enforces
  entry-point imports across `packages/*` (`pnpm lint:boundaries`, CI
  job "Module boundary gate"); proven to bite. Shape documented in
  [`packages/README.md`](packages/README.md); `AGENTS.md` points at it.
- **Beads repaired** — the embedded Dolt store took its 8 pending schema
  migrations (v66 → v74) as the single migrator; backup at
  `/tmp/onemark-beads-backup-20261218`. `bd` works again. **Publishing the
  migrated schema (`bd dolt push`) still needs the author's approval** —
  until then, other clones must not migrate.
- **Tooling** — Floorplan plugin installed (claude CLI); graphify knowledge
  graph refresh started from the merged tree (`graphify-out/`).

## The verified scoreboard (2026-12-18, local)

| Gate | Result |
|---|---|
| Typecheck | 10/10 workspace projects clean |
| apps/web tests | **329/329** (27 files) |
| packages | renderer **155/155** · storage **349/349** · engine **57/57** · design-tokens **42/42** |
| Rust | workspace 20 tests · clippy clean · src-tauri **32 tests** |
| Bundle (M6) | **0.98 MB / 2 MB** initial payload, gated |
| E2E | **5/5** flows in real Chromium against the merged build |
| Boundaries | `pnpm lint:boundaries` clean; violation path proven (exit 1 on a deep import) |
| Fidelity / browser XSS | not re-run locally this session — CI jobs `viewer-mode` and `browser-security` cover them on push |

## Next actions (roadmap, not tickets)

1. **Phase 1 — Notes done-line on web** ([`docs/09`](docs/09-MVB-Implementation-Plan.md) §Phase 1): workspaces restore, tree CRUD, tab session, favourites/pins/recents (ADR-0031), quick-open p95, autosave temp+rename with ≤ 1 s recovery, Live-view default (Q1), mode switch, external-change reload.
2. **Author decisions pending** — Q1 Live-view default (run the demo then pick), Q2 PWA fallback, Q3 RTL, Q4 wikilinks, Q6 metadata sync (`07-PRD` §8).
3. **`bd dolt push`** — publish the migrated beads schema (author approval needed; only one clone may migrate).
4. **Perf** — quiet-machine arbitration for rungs 2–4 (`onemark-wjc`, `onemark-7et.2`); M1a/M1b budgets still fail on the recorded noisy numbers.
5. **Phase 2+** — macOS to the done-line, then v0.2.0, M3, M4 spike, shoulds.

## Standing constraints

- **Commit/push discipline**: local commits are authorised autonomously; pushes wait for the author's explicit yes. `bd dolt push` counts as a push.
- **Architecture**: modular monolith; small files; deep modules — entry points only across packages (`pnpm lint:boundaries`); next free ADR number **0033**.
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
