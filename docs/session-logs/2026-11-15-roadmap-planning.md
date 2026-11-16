# 2026-11-15 — Project scan and v2 roadmap

**Request (verbatim summary):** scan the project, then build a to-do list for a fast, secure, Rust-based md viewer/editor with: view/read/write/manage md files; GitHub-exact engine that is faster and available everywhere; file-manager features (tabs, folders, favourites, recents) on desktop and mobile; "like writing a doc, in md". Use Bear on this machine as a reference.

**Scope of this session:** read-only scan + beads issues + two docs. No source code changed. Nothing committed.

## What the scan found

| Area | State |
|---|---|
| Phase | v0.1.0 web shipped; M2 macOS tasks 2.1–2.7 done; desktop shell launched once |
| Engine | `comrak` (Rust) behind `crates/onemark-engine`; WASM (`onemark-wasm`) for web; native in `src-tauri` |
| Render | TS renderer (`packages/renderer`): Shiki, KaTeX, Mermaid, DOMPurify, GitHub CSS |
| Fidelity | CommonMark 652/652, GFM 22/22, golden corpus 100% of 49 gated docs, XSS 93/93 |
| Perf | **Budgets M1a (100 KB < 100 ms) and M1b (1 MB < 500 ms) still FAIL** (260–315 ms and 6.2–8.4 s, noisy). Rungs 1–3 of the ladder done |
| UI | One toolbar + split pane (CodeMirror 6). **No sidebar, tabs, tree, favourites, recents.** `apps/web/src/workspace.ts` holds a single document |
| Storage | `StorageProvider` is a flat upsert list (memory, OPFS, one-folder Tauri). No tree, rename, move |
| Mobile | Not started (M4). Tauri mobile unproven |
| Tracker | Beads had 10 issues, 1 open (`onemark-wjc` re-arbitrate perf) + 2 blocked on author actions |

## Conflicts between the new request and the existing docs

1. PRD 3.1 non-goals: "not a note-taking app", "not WYSIWYG". The new request needs file-manager and doc-style writing. **Resolved by the author (same day): the app has two modes, so the non-goals stay in force for Viewer mode and are lifted only for Notes mode.** → `onemark-hmz.1` (ADR-0025), `onemark-hmz.6` (mode matrix).
2. ADR-0006 deferred inline live preview because it costs a permanent second parser. "Like a doc" needs it. → `onemark-76u.1` (spike, ADR-0027).
3. ADR-0007: folder browsing is desktop-only (Safari has no File System Access API). Request wants it everywhere. → `onemark-g61.6` (OPFS + FSA + fallback).
4. "Built with Rust" vs today's Rust-core + TS-UI. → `onemark-hmz.2` (ADR-0026) and spike `onemark-7et.1`.
5. "Faster": the budgets still fail. → epic E first (re-arbitrate `onemark-wjc`, rung 4, Rust render spike).

## Roadmap (beads is the source of truth: `bd list`, `bd ready`)

| Epic | ID | Children |
|---|---|---|
| A Scope reset and decisions | `onemark-hmz` | ADR-0025, ADR-0026, Bear teardown (closed), design round, doc update |
| B Library / file manager core | `onemark-g61` | storage v2, workspaces, favourites/recents, Tauri folder v2, watcher, web providers, search |
| C App shell UI | `onemark-4mr` | shell, tree, tabs, quick open, menus, outline, settings, touch UX |
| D Writing experience | `onemark-76u` | live-preview spike, 4 modes, live editing, toolbar, autosave, tables, images, find/RTL, export |
| E Engine speed and fidelity | `onemark-7et` | Rust render spike, rung 4, known gaps, new perf budgets, publish libs |
| F Security and privacy | `onemark-5bw` | threat model, Tauri hardening, CI audit + fuzz, supply chain |
| G Platforms and release | `onemark-m10` | Win/Linux, mobile spike, iOS/iPadOS, Android, file associations, updater |
| H Quality and a11y | `onemark-xhu` | E2E, a11y audit, hostile fixtures, visual regression |

### Suggested order

1. **Decide:** `hmz.1`, `hmz.2`, `76u.1` (all P0). Also `5bw.1` threat model. These are cheap and everything else depends on them.
2. **Fast:** `wjc` quiet-machine perf arbitration, then `7et.1` Rust render spike. Keeps the product claim honest before the UI grows.
3. **Foundation:** `g61.1` storage v2 contract → `g61.4` Tauri folder v2 → `4mr.1` shell → `4mr.2` tree → `4mr.3` tabs.
4. **Write:** `76u.5` autosave (data-loss guard) → `76u.4` toolbar → `76u.3` live mode.
5. **Reach:** web providers, Win/Linux, mobile spike.

## Verification done

- `bd list`, `bd stats` before and after (see commands in the final report).
- Bear inspected by menu enumeration only; window on another Space blocked clicks.

## Skills requested but not run

`/ask-matt` and `/poteto-mode`: not in the installed skill list. `/impeccable` and `/ui-ux-pro-max`: attached to design bead `onemark-hmz.4` instead of run now (this session produced no UI).

## Two modes, four views (author decision, 2026-11-15)

| Term | Meaning |
|---|---|
| **Mode** (app level) | **Viewer** = original v1: GitHub-exact render, open file/folder, split-view edit, minimal chrome, old non-goals kept. **Notes** = Bear-like: library, tree, tabs, favourites, recents, docs-like writing. |
| **View** (document level) | Read / Source / Split / Live. Available inside both modes; defaults differ (Viewer: Read or Split, Notes: Live). |
| Shared core | Engine, renderer, StorageProvider, editor. Shell is composed per mode, not forked (`onemark-4mr.9`). Notes shell lazy-loads so Viewer keeps the 2 MB bundle budget. |

New beads: `hmz.6` mode matrix, `4mr.9` mode architecture, `4mr.10` mode switcher, `xhu.5` Viewer-mode regression guard.

## Open questions for the author

1. (Answered: two modes. Launch rule decided: a `.md` opened by double-click, file association or drag-drop starts in Viewer mode; launching with no file resumes the last-used mode.)
2. Keep Rust core + Tauri/TS UI (recommended), or evaluate a Rust-native UI?
3. Live-editing target: Obsidian-style inline preview (markdown stays visible, markers fade) or Typora-style hidden syntax?
4. Mobile: is a PWA fallback acceptable if Tauri mobile fails the spike?
5. Arabic/RTL needed? (bead `76u.8` assumes yes.)

## Later the same day: decisions and the Live view spike

- ADR-0025 (two modes) accepted. ADR-0026 (keep the Rust core and Tauri UI) accepted by the author.
- Spike `onemark-76u.1` run. Result: build the Live view as CodeMirror decorations over the Lezer tree that `lang-markdown` already ships. [ADR-0027](../adr/0027-live-view-lezer-decorations.md) was Proposed on 2026-11-15 and **Accepted by the author on 2026-11-16**. Code and numbers: `apps/web/spikes/live-view/`.
- Key numbers: Lezer matched 99.7% of comrak's top-level blocks over the 100-document corpus. One keystroke in a 1 MB document costs 4.6 to 8.7 ms. 7 jsdom tests pass. Chromium demo verified. WebKit, IME, and touch are not tested (`onemark-76u.10`).
- A benchmark bug was found and fixed during the spike: `syntaxTree(state)` returns an old tree until the state updates. The first run timed a partial tree (0.0 ms decorations).
- Tooling notes: `pnpm exec` hung on this machine, so scripts call `tsx` and `vitest` directly. The preview tool cannot run files in `~/Desktop` (macOS "Operation not permitted"), so the demo server ran through the shell.
- New beads: `76u.10` atomic ranges and IME, `76u.11` Lezer extensions, `76u.12` CI agreement gate, `76u.13` decision on widgets for tables and checkboxes.

## 2026-11-16: ADR-0027 accepted, commits, threat model

- ADR-0027 accepted by the author. Docs committed as `51190f7`, spike as `3d348d9`. Beads `hmz.1`, `hmz.2`, `76u.1` closed. Nothing pushed.
- Threat model written: [`docs/security/threat-model.md`](../security/threat-model.md), bead `onemark-5bw.1`. 10 threats: 2 high (TM-001 web has no CSP, TM-006 symlink scope untested), 7 medium, 1 low.
- **Verified by running code:** the sync URL guard (`packages/sync/src/url.mjs`) accepts `[::ffff:127.0.0.1]`, `[::ffff:169.254.169.254]`, `[::127.0.0.1]`, `[64:ff9b::7f00:1]` and `foo.localhost`. Sync is not wired into the app yet, so no live exposure today.
- **Verified by reading:** no `referrerpolicy` on images, no link click handler, no CSP in `apps/web/index.html`, no audit or fuzz in CI, no `permissions:` block in `ci.yml`, no dependabot or renovate.
- **Not verified:** Tauri fs scope behaviour with symlinks, `remote` IPC behaviour on external navigation, dependency advisories. No fuzzing run.
- New beads: `5bw.5` sync URL guard (P1 bug), `5bw.6` link click policy (P1), `5bw.7` remote image policy (P2), `5bw.8` web CSP (P1), `g61.8` path validation and symlink test (P1), `xhu.6` hostile-folder fixtures (P2).
- Open author questions: Q-A (trusted sources), Q-B (sync timing), Q-C (remote images default). Doc states the assumptions used.
