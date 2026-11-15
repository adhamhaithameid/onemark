# Session log — 2026-11-15 — repo repair + desktop first run

## Context

The working folder had lost its `.git` directory and its beads database;
`node_modules` was absent. The remote (`github.com/adhamhaithameid/onemark`)
was intact. This session repaired the local state and executed the first
interactive desktop run (M2).

## Repair

- Cloned `origin/master` (`b37f646`) into a sibling folder, moved its `.git`
  into the workspace, then diffed: **every source file is byte-identical to
  the remote**. The only local diffs are five tool-config files rewritten by
  `bd init` (lock-file ignore patterns, `sync.remote` formatting, integration
  block version bumps) plus a new `.cursor/` folder. No author work was lost.
- Recreated the beads database (`bd init`, prefix `onemark`). The remote has
  **no `refs/dolt/*`** and no `issues.jsonl` export existed, so prior issue
  history is not recoverable — nothing open was lost (campaign issues were
  all closed).
- Installed 420 packages with the pinned `pnpm@10.28.2` via corepack.
- Rebuilt the WASM artifact for both targets (`scripts/build-wasm.sh`;
  `wasm-bindgen` CLI 0.2.127 matches the crate).

## Baseline verification (all green)

Rust workspace 9 · shell 2 · engine 57 · renderer 126 · storage 14 · sync 58 ·
design-tokens 42 · fidelity 44 · web 15 — 367 tests, 0 failures.

**Fix folded in:** the renderer XSS-corpus tests loop all 93 vectors inside
single tests with no explicit timeout and flaked against vitest's 5 s default
on this machine (they take ~1.4 s unloaded, but ballooned under concurrent
cargo builds). `sanitize.test.ts` now carries 30 s caps and the jsdom
guard test in `linkedom.test.ts` a 15 s cap.

## Desktop first run (M2)

- `cargo` is not on this machine's default PATH; every cargo/tauri command
  needs `PATH="$HOME/.cargo/bin:$PATH"` (HANDOFF warned about this).
- Ran Vite (`:5173`) plus `pnpm dlx @tauri-apps/cli@^2 dev` (no global CLI
  install). The shell binary compiled and launched
  (`target/debug/onemark-shell`).
- Verified functionally: the app's WebKit helper holds an ESTABLISHED
  hot-reload connection to the Vite server, so the webview loaded the app.
- Screenshot-based visual verification was attempted and **abandoned**: both
  captures landed on unrelated personal windows. Author visual confirmation
  is the remaining step.
- The earlier Xcode-license blocker (ADR-0020) is gone on this machine: the
  full tauri 2 stack compiled without it.

## Remaining

1. Author: look at the desktop window, confirm it renders.
2. M2 2.8 — signing/notarization (author Apple Developer ID).
3. Perf ladder rung 2 (ADR-0019/0022) — unchanged roadmap.
4. Commit the session's changes after author approval (conservative git
   profile; nothing committed or pushed).
