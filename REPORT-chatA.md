# REPORT — CHAT A (Library core: workspace model)

Worktree: `/Users/adhamhaithameid/Desktop/code/onemark/.worktrees/storage-v2` (branch `work/storage-v2`, base 5401f42 onemark-g61.1). All changes are uncommitted. The coordinator commits. No git writes were made.

## Beads worked (in brief order)

| Bead | Scope shipped | State |
|---|---|---|
| `onemark-g61.2` | Workspace model + `WorkspaceStore` seam, in-memory test double, IndexedDB web adapter, desktop stub | Done, notes updated, **ready to close** |
| `onemark-g61.5` | Provider-agnostic watch core: ignore rules + burst coalescing | Done, notes updated, **ready to close** |
| `onemark-g61.7` | Filename quick-open index + full-text search core, pure TS | Done, notes updated, **ready to close** |

No bead was closed (brief rule 4). Each bead carries a `--notes` update with what shipped and the gate results.

## Files changed and why

All under the worktree. 1 modified file, 12 new files.

**Modified**

- `packages/storage/src/index.ts` — re-exports the three new modules. No existing export changed.

**New — workspace model (g61.2)**

- `packages/storage/src/workspace.ts` — `Workspace`, `WorkspaceRoot`, `WorkspaceStore` interface with its invariants (most-recently-opened-first list, defensive copies, blank-name and duplicate-root rejection, strictly-ahead `markOpened`), plus the shared comparator, name rule, and id generator.
- `packages/storage/src/workspace-memory.ts` — `InMemoryWorkspaceStore`, the reference semantics and the UI test double.
- `packages/storage/src/workspace-idb.ts` — `IdbWorkspaceStore` web adapter. Persistence lives in IndexedDB, outside localStorage (the g61.2 decision). IDB is typed through minimal structural interfaces in the OPFS-handle style, so the whole contract runs in Node against the fake.
- `packages/storage/src/workspace-desktop.ts` — `DesktopWorkspaceStore`, an honest stub: every method throws `not implemented (bead onemark-o26)`.
- `packages/storage/test/workspace-contract.ts` — the shared `workspaceStoreContract` suite, including the relaunch-restore acceptance tests driven by an optional `reopen()` fixture.
- `packages/storage/test/workspace.test.ts` — contract runs for the in-memory double (no reopen) and the IDB adapter (with reopen), IDB open specifics, desktop-stub pin.
- `packages/storage/test/fake-idb.ts` — a single-file IndexedDB test double: request microtasks, transaction completion one macrotask later, structured clones on read and write, upgrade flow that exposes the fresh database during `onupgradeneeded` (real IDB behavior the adapter depends on).

**New — watch core (g61.5)**

- `packages/storage/src/watch-core.ts` — `RawWatchEvent` in, `WatchBatch` out. `isIgnoredWatchEvent` drops `.git`, `node_modules`, and dot-directories at any depth with their subtrees; root dot-files stay visible; name matching is exact and case-sensitive. `WatchCore` coalesces bursts: 100 ms quiet period (reset on each event), 1 s max-wait against starvation, latest event per path wins, deterministic path order. No platform I/O — providers feed it; the Tauri wiring stays with the folder provider.
- `packages/storage/test/watch-core.test.ts` — 27 tests under fake timers, including the git-pull burst case.

**New — search core (g61.7)**

- `packages/storage/src/search.ts` — `QuickOpenIndex`: basename fuzzy match, tiers exact (0) > prefix (10+) > word-boundary (20+) > subsequence (100+ gaps); ties by shorter name, then path code-unit order. `FullTextSearch`: Unicode-letter/number tokenizer (locale-independent lowercase), inverted index, AND-first ranking (distinct tokens matched, then term frequency, then path). Both are upsert/remove safe against watch-batch races. The module doc records that the bead's Rust native/WASM index stage is deferred (follow-up `onemark-bfc`) and this TS core is the reference semantics.
- `packages/storage/test/search.test.ts` — 18 tests, including the 50 ms budget gates on 10k files / 10k documents (min of 3 runs).

**New — project docs**

- `GLOSSARY.md` (repo root) — first glossary: mode, view, workspace, workspace root, workspace store, tab, quick open, full-text search, watch batch, plus the storage and pipeline terms already fixed by ADRs. It records the name collision: "workspace" in `apps/web/src/workspace.ts` is the retired v1 meaning (split-pane shell); renaming that object is open follow-up work, not done here.

## Commands run and exit status

`pnpm` is unusable on this machine (known: global v12 cannot fetch the pinned corepack version), so all gates ran through the direct package binaries. Working directory: `packages/storage` in the worktree.

| Command | Result |
|---|---|
| `vitest run test/workspace.test.ts` (before implementation) | exit 1 — 30 failed / 30 (TDD red, g61.2) |
| `vitest run test/workspace.test.ts` (after) | exit 0 — 30 passed |
| `vitest run` (storage, full) | exit 0 — **175 passed / 175** (6 files); 16 consecutive green runs, plus 5 more after the flake fix |
| `tsc --noEmit` (storage) | exit 0 |
| `tsc --noEmit -p apps/web` | exit 0 |
| `vitest run apps/web (no e2e)` | exit 0 — **57 passed / 57**; 11 consecutive green runs |
| `tsc --noEmit -p packages/engine` | exit 0 |
| `tsc --noEmit -p packages/renderer` | exit 0 |
| `vitest run test/search.test.ts` (before implementation) | exit 1 — 18 failed / 18 (TDD red, g61.7) |
| `vitest run test/search.test.ts` (after) | exit 0 — 18 passed |
| Mutation checks (watch core, search) | exit 1 while mutated, exit 0 restored — see below |
| `cargo test` / `cargo clippy` | not run — no Rust file changed |

One first-run web vitest invocation printed "1 failed | 56 passed" with no per-test capture; the failure never reproduced across 11 later runs. I could not attribute it. Storage had one transient failure early, which I did reproduce, diagnose, and fix (below).

## Defects found and fixed (TDD evidence)

1. **g61.2 flake, real ordering defect.** The relaunch contract test failed ~2 of 10 runs. Cause: `markOpened` used the clock alone; opening a workspace in the same millisecond that another was added left a timestamp tie, and the `addedAt` tie-break kept the newer add first. Fix (both adapters): `markOpened` now exceeds the highest stored `lastOpenedAt`, not just the clock. New deterministic contract test pins the same-millisecond case. 16 consecutive green runs after the fix.
2. **g61.5 fake-IDB defect, caught by red tests.** `IdbWorkspaceStore` upgrades never saw a database: the fake set `request.result` only at success time, while real IDB exposes it during `onupgradeneeded`. Fixed in the fake; also fixed a test that passed the object-store name where the database name belongs.
3. **Mutation checks prove the suites bite.** Watch core with the ignore filter removed and debounce zeroed: exactly the 4 timing/filter tests failed. Search with the subsequence tier and the AND tier removed: exactly the 3 ranking tests failed. Both restored to pristine (diff shown) and green.

Process note: g61.5 tests were written before their implementation but the red run was skipped for that bead (implementation landed in the same pass). g61.2 and g61.7 have full red-before-green evidence, and both suites carry mutation-check evidence.

## New beads

- `onemark-o26` (P2, created by me) — desktop workspace store: app-data JSON + security-scoped bookmarks. `DesktopWorkspaceStore` throws until this lands; it must pass the same contract with a `reopen` fixture.
- `onemark-bfc` (P3, created by me) — Rust full-text index shared native/WASM, matching the TS reference semantics; build only if the TS core misses the 50 ms budget on real corpora.

## Known gaps, risks, blast radius

**Scope boundaries from the brief.** g61.5 ships the provider-agnostic core only; the acceptance "git pull updates tree + open tabs" is end-to-end and needs the Tauri folder provider wiring (g61.4 / the 2.6 successor). g61.7 ships pure TS; the Rust index stage is `onemark-bfc`. Neither gap is hidden: both are in bead notes.

**Not wired anywhere.** Nothing in `apps/web` consumes the new modules yet. The UI layer (workspace restore, watcher feed, quick-open palette) is later beads. Blast radius is therefore zero for shipped surfaces: the only modified file is `packages/storage/src/index.ts`, and the change is additive re-exports. All 57 web tests and all four typechecks stay green.

**Timing assumptions.** Default debounce (100 ms) and max-wait (1 s) are constructor-overridable but unproven against real burst shapes; the numbers came from the bead's "no flicker" requirement, not measurement. The quick-open scorer matches basenames only, not paths; that is documented and tested, and a path-match tier is a possible follow-up if quick-open feedback wants it.

**Test doubles.** `fake-idb.ts` covers only the surface `IdbWorkspaceStore` uses (open/upgrade, one store, keyPath `id`, get/getAll/put/delete). A real-browser smoke pass of `IdbWorkspaceStore` against actual IndexedDB remains worth one manual check before the web shell wires it.

**Rollback.** Everything is uncommitted. Tracked-file rollback: `git checkout -- packages/storage/src/index.ts`. The 12 new files are untracked; delete them: `GLOSSARY.md packages/storage/src/{workspace,workspace-memory,workspace-idb,workspace-desktop,watch-core,search}.ts packages/storage/test/{workspace-contract,workspace.test,fake-idb,watch-core.test,search.test}.ts` (paths relative to the worktree). Bead notes (`--notes`) and the two new beads stay; close or delete them at the coordinator's discretion.

## Suggested next commands (coordinator)

```bash
cd /Users/adhamhaithameid/Desktop/code/onemark/.worktrees/storage-v2
git status && git diff packages/storage/src/index.ts
bd show onemark-g61.2   # then bd close onemark-g61.2 onemark-g61.5 onemark-g61.7 if accepted
```
