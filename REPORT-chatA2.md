# REPORT — CHAT A2 (Library core, round 2)

Worktree: `/Users/adhamhaithameid/Desktop/code/onemark/.worktrees/storage-v2` (branch `work/storage-v2`). All changes listed as uncommitted below were left uncommitted; no git writes were made by this session. Note: while this session ran, the coordinator committed the g61.3/g61.6 files as `70bf576` ("in progress") — the commit contents match the work described here, and the remaining uncommitted diff is exactly the g61.4 work.

## Beads worked (in brief order)

| Bead | Scope shipped | State |
|---|---|---|
| `onemark-g61.3` | Favourites/pins/recents model + storage: `LibraryStore` base implementation, in-memory double, IndexedDB adapter, shared contract suite, ADR-0028, glossary terms | Done, notes updated, **ready to close** (committed in `70bf576`) |
| `onemark-g61.6` | Web providers: shared handle-tree engine, `FsaStorage` (File System Access API), capability-driven bootstrap, Safari import/export fallback | Done, notes updated, **ready to close** (committed in `70bf576`) |
| `onemark-g61.4` | FolderStorage v2 for Tauri: recursive tree, rename/move/duplicate, OS trash; Rust commands + cargo tests; symlink and path rules from the threat model | Done, notes updated, **ready to close** — UNCOMMITTED |

No bead was closed (brief rule 4).

## Files changed and why

**g61.3 (committed in `70bf576`)** — new: `packages/storage/src/library.ts` (the model and the one shared `LibraryStoreBase` implementation), `library-memory.ts` (UI test double), `library-idb.ts` (web adapter, own `onemark-library` IndexedDB database), `test/library-contract.ts` + `test/library.test.ts` (contract runs both adapters, reopen tests for the relaunch acceptance), `docs/adr/0028-library-metadata-lives-in-app-data.md` (the bead's ADR note: app data only, no sidecars; entries keyed (workspaceId, path); marker semantics flagged for author review), GLOSSARY terms (favourite, pin, recent, library store). Modified: `workspace-idb.ts` (exported `openDatabase`/`request` for the second adapter — additive), `test/fake-idb.ts` (auto-commit of zero-request transactions — real IDB behaviour the no-op surgeries depend on), `src/index.ts` (re-exports).

**g61.6 (committed in `70bf576`)** — new: `packages/storage/src/handle-tree.ts` (the OPFS provider implementation extracted verbatim into a shared `HandleTreeStorage` engine), `fsa.ts` (`FsaStorage`, id `'folder'`, `canTrash: false` — a browser has no OS trash; `pickFsaDirectory` maps user-cancel AbortError to `undefined`), `web.ts` (`detectWebStorageFeatures` — function-identity checks, zero platform sniffing per ADR-0007 — plus `createOpfsTree`, `openFsaFolder`), `web-import-export.ts` (the Safari fallback: `importFiles` with validated names and replace-on-reimport, `exportFile`, injectable `downloadSaver`), `test/fake-handle-root.ts` (the handle fake, shared by both providers), `test/fsa.test.ts`, `test/web.test.ts`. Modified: `opfs.ts` (now a thin subclass; public surface unchanged), `test/opfs.test.ts` (uses the shared fake), `src/index.ts` (re-exports).

**g61.4 (UNCOMMITTED)** — new: `apps/web/src/tauri-folder-tree.ts` (`TauriFolderTree implements TreeStorageProvider` over an injectable `FolderTreeAdapter`; recursive tree with per-directory depth-first ordering; markdown-only file filter with the `markdownOnly: false` show-all option; folders always shown; rename/move with client-side self/descendant guard; duplicate with `name (2).ext` variants; `deleteToTrash` via the adapter's trash; refs carry RELATIVE paths with absolute conversion at the adapter boundary — contract parity with the memory/OPFS providers), `apps/web/test/tauri-folder-tree.test.ts` (56 tests: both contract suites + filter, veto, symlink, trash, restore, native-walk equivalence), `src-tauri/src/folder_tree.rs` (four commands: `verify_tree_path` — the TM-005/TM-006 canonicalise-and-verify backstop for multi-segment paths; `trash_path` — verify-then-trash; `list_tree` — one symlink-loop-safe walk that reports links without following them; `copy_dir`; 12 cargo tests incl. Unix symlink fixtures), modified `src-tauri/Cargo.toml` (+`trash = "5"`, with the reason recorded) and `Cargo.lock`, `src-tauri/src/lib.rs` (`pub mod folder_tree;` + the four commands in `invoke_handler`), `packages/storage/src/index.ts` (exported the path helpers `joinSegments`/`lastSegment`/`parentSegments`/`isSelfOrDescendant` — additive).

The v1 `TauriFolderStorage` and `main.ts` wiring are untouched; switching the shell to the new provider is filed as the follow-up bead.

## Commands run and exit status

`pnpm` is unusable on this machine (known), so all TS gates ran through the direct binaries in `packages/storage` and `apps/web`.

| Command | Result |
|---|---|
| `vitest run test/library.test.ts` (before implementation) | exit 1 — 60 failed / 60 (TDD red, g61.3) |
| `vitest run test/library.test.ts` (after) | exit 0 — 60 passed |
| `vitest run test/fsa.test.ts test/web.test.ts test/opfs.test.ts` (before FSA implementation) | exit 1 — 65 failed (TDD red, g61.6) |
| `vitest run test/fsa.test.ts test/web.test.ts test/opfs.test.ts` (after) | exit 0 — 111 passed |
| `vitest run` (storage, full, final) | exit 0 — **300 passed / 300** |
| `tsc --noEmit` (storage) | exit 0 |
| `vitest run test/tauri-folder-tree.test.ts` (after impl; red run skipped — see process note) | exit 0 — 56 passed |
| `vitest run --exclude '**/node_modules/**' --exclude 'e2e/**'` (apps/web, final) | exit 0 — **113 passed / 113** |
| `tsc --noEmit` (apps/web) | exit 0 |
| `cargo test` (src-tauri, final) | exit 0 — **24 passed / 24** (12 folder_tree + 12 existing) |
| `cargo clippy --all-targets -- -D warnings` | exit 0 |
| Mutation checks (see below) | exit 1 while mutated, exit 0 restored |

Process notes: g61.4's Rust module has no separate red run (tests and implementation landed in one pass, then iterated on real failures); its TS provider suite also landed with the implementation — the honest gap, same as chat A's g61.5 note. One first `cargo test` run failed on two compile errors (missing `Path` import, `TreeKind` move) and one test bug of mine (symlink parent dir not created); all fixed and re-run green.

## Defects found and fixed (with evidence)

1. **g61.3: same-millisecond opens could tie (the g61.2 regression, back via a new code path).** `markOpened` applied the clock-only value on the new-row branch, so two opens in one millisecond produced a timestamp tie that the path tie-break masked. Caught by the strengthened contract test (`a.lastOpenedAt` strictly greater than `b.lastOpenedAt`). Fix: the ceiling (max of clock and highest stored value) applies to new rows too.
2. **g61.3: the fake IndexedDB never committed zero-request transactions.** A no-op surgery (rename of an unmarked path) awaited a transaction completion that never fired — the fake lacked real IDB's auto-commit. Fixed in the fake; the workspace-store suite still passes unchanged.
3. **g61.4 TS: a self-inflicted destructuring bug in the test fake.** `for (const [k] of [...fs.keys()])` destructures each key *string* into its first character, so nothing ever deleted — renames copied instead of moved. Reproduced in isolation with a minimal probe (plain node reproduced it too), then fixed. The provider logic was proven correct by the same probe before the fake was blamed.
4. **g61.4 TS: markdown filter default inverted.** `!this.options.markdownOnly` treated a missing option as show-all. Fixed to `options.markdownOnly ?? true`; two filter tests now pin the default and the show-all option.
5. **g61.4 TS: refs carried absolute OS paths.** The tree contract's nested-path lookups need relative paths (the memory/OPFS providers' parity). Refs are now relative; absolute conversion happens only at the adapter boundary.
6. **Mutation checks prove the suites bite.** Library store: exact-only subtree rewrite (3 intended failures), clock-only `markOpened` (2), pruning disabled (9) — each caught and restored. Web providers: presence-based feature detection (1: the identity test). Folder tree: exists-guard removed (2: create-over-existing + NFC collision), markdown filter inverted (4) — each caught and restored.

## New beads

- `onemark-g61.9` (P1, created by me) — wire the real shell adapter onto `TauriFolderTree`: map the adapter onto `@tauri-apps/plugin-fs` + the four Rust commands, swap out the v1 provider, feed file events into the watch core. v1 `TauriFolderStorage` stays wired until this lands.

## Known gaps, risks, blast radius

**Not wired anywhere.** The new provider, library store, and web bootstrap are additive modules; `main.ts` does not import any of them. Blast radius for shipped surfaces is zero: all 113 web tests, 300 storage tests, and the e2e-excluded web build stay green. The only modified existing files are `index.ts` (additive exports), `workspace-idb.ts` (exported helpers), `opfs.ts` (behaviour-preserving extraction, proven by the unchanged contract suites), `lib.rs` (module + command registration), and the Cargo manifest/lock (one new dependency).

**Semantics await author review.** Favourite/pin/recent definitions (ADR-0028 table) and the 50-recent cap are my definitions, flagged there. Trash on macOS took ~120 s on first call in tests (the trash crate shells out to Finder automation on first run); if that shows up in the app, a native module or the `trash` CLI may be needed — one measurement, treat as directional.

**Trash edge case (fail-closed).** An out-of-root symlink cannot be deleted from the app (verification refuses it) — the user needs another tool. Documented in the provider header.

**FSA re-open across launches** needs persisted handles + `queryPermission`/`requestPermission` (documented in `fsa.ts`); it ships with the library shell, not this bead.

**Test doubles.** The folder-tree fake is Linux-like (case-sensitive). The case-insensitive-FS guard is exercised through the adapter's `exists` probe; a real APFS smoke pass is worth one manual check when the shell wires it. The Rust symlink fixtures run on Unix only; per-OS scope verification stays with the manual checklist (`docs/security/symlink-scope-checklist.md`).

**Rollback.** Uncommitted files: tracked-file rollback is `git checkout -- packages/storage/src/index.ts src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/src/lib.rs`; delete the untracked `apps/web/src/tauri-folder-tree.ts apps/web/test/tauri-folder-tree.test.ts src-tauri/src/folder_tree.rs` (paths relative to the worktree). The g61.3/g61.6 work is already in `70bf576` and reverts with a normal revert of that commit. Bead notes (`--notes`) and `onemark-g61.9` stay; close or delete them at the coordinator's discretion.

## Suggested next commands (coordinator)

```bash
cd /Users/adhamhaithameid/Desktop/code/onemark/.worktrees/storage-v2
git status && git diff packages/storage/src/index.ts src-tauri
bd show onemark-g61.4   # then bd close onemark-g61.3 onemark-g61.6 onemark-g61.4 if accepted
```
