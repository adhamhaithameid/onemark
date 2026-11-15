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
3. Perf ladder rung 3 (ADR-0019 item 3) — Shiki lazy grammars.
4. Push the session's commits (author action; committed locally with approval).

## Addendum — rung 2 recorded (later the same day)

With the author's go-ahead, the session's changes were committed locally
(three commits), then perf ladder rung 2 was completed and recorded:

- The rung-2 implementation from commit `280b1b2` was verified intact, but
  its invariant test was weakened: it compared the chunked path against
  `renderToSafeHtml`, which the same commit had made chunked internally.
- Strengthening the test exposed three real divergence classes: raw-HTML
  straddles (examples 148/152/155), DOMPurify's context-dependent re-escaping
  of tagfiltered `<script>`/`<style>` text (170/172/176), and comment-only
  blocks (183/308/309). Per-block sanitisation was NOT byte-equivalent to
  whole-string sanitisation — and for tagfiltered text the per-block output
  is the GitHub-faithful one.
- Fix: `groupStraddlingBlocks` in `safe.ts` (~40 lines) — a raw-tag-stack
  scan groups straddling spans, and contentless blocks never close or start
  a group. Shipping invariant, proven across all ~674 corpus examples:
  `sanitiseBlocks` output is either the untouched unsafe render or the
  whole-string sanitisation, never a third thing.
- Verification: renderer 126/126, E2E 5/5, typecheck green, bundle gate
  0.96 MB / 2 MB.
- Arbitration (local build, slower machine): 20 KB → 107 ms adjusted;
  M1a 260 ms (FAIL); M1b 6 230 ms (FAIL, ~4.4× better than rung 1's 27.4 s).
  Rung 3 (Shiki lazy grammars) is next. Full record: [ADR-0023](../adr/0023-chunked-sanitisation-rung-2.md).

## Addendum 2 — rung 3 (later the same day)

- Shiki grammars load lazily per language: `createHighlighterCore` with zero
  grammars, per-language bundled chunks via `ensureLanguages`, worker
  initialises the highlighter on the first render request (parse-only
  messages never touch Shiki), and a pre-render AST walk pre-loads exactly
  the document's fence languages. Engine stays oniguruma; tokens stay
  byte-identical; `highlight`'s sync null-contract unchanged.
- Deps: `@shikijs/langs` + `@shikijs/themes` pinned 4.4.3 (shiki's own
  versions) added to `@onemark/renderer` for the per-language subpaths.
- Gates: renderer 127/127 (new lazy-contract test), E2E 5/5, typecheck
  green, bundle 0.94 MB / 2 MB (was 0.96).
- Arbitration honesty: two identical-build runs differed ~3× (M1a 315 ms vs
  2 470 ms; M1b 8.4 s vs 23 s, one 38 s sample) — the machine carried heavy
  unrelated load (video player at 63% CPU). All 2026-11-15 numbers,
  including rung 2's, are directional; quiet-machine re-arbitration filed.
  The harness's reload-per-run also structurally moves lazy-init cost into
  its measured window. Full record: [ADR-0024](../adr/0024-shiki-lazy-grammars-rung-3.md).
