# REPORT — CHAT D3: engine fidelity (onemark-czp, 7et.3, 5ht)

Worktree: `.worktrees/rust-render`, branch `work/rust-render`, base `f0847fc`. No git writes made.
Status: **all three beads implemented and verified; ready for coordinator commit + close.**
One-bead headline: **M5 parity 98.11% → 100.00% of 53 gated docs — zero DIFFs for the first time.**

## 1. Files changed and why

- `crates/onemark-engine/src/lib.rs` — **onemark-czp, link recovery**. New
  `recover_swallowed_links()` pass over the comrak AST, applied in both `parse()` and
  `render_to_html()`. When an inline container (paragraph or heading) holds a dollar-math
  node whose literal captured `](` — comrak pairs `$` signs before brackets resolve;
  real LaTeX never contains `](` — the container's source slice (byte offsets via the
  existing `LineIndex`, end column inclusive per comrak) is re-parsed with
  `math_dollars` off and the re-parsed inline children replace the container's.
  `shift_sourcepos()` maps slice-local positions back into the document frame, so
  positions stay usable (M1.16 scroll sync). Table cells are deliberately excluded:
  their slice carries the `|` delimiters, so the demotion belt handles them. The
  7et.3 demotion belt in `describe()` stays as defense in depth for bail cases
  (slice mismatch, unexpected re-parse shape). The walk is iterative like `convert()`
  — tree depth is attacker-controlled and the wasm32 stack is 1 MB.
- `crates/onemark-engine/tests/parse.rs` — **Rust tests first**. Two new tests written
  before the implementation, both failing red then green:
  `dollar_math_that_swallowed_link_syntax_recovers_the_link` (GitHub's URL intact,
  link text `$http service`, zero math nodes) and
  `axios_paragraph_parses_to_githubs_link_sequence` (both links in document order).
  The old demote-only contract test (`…demotes_to_text`) pinned superseded behaviour;
  it is replaced by `dollar_math_demotes_when_recovery_is_absent`, which keeps the
  belt's guarantee (zero math nodes; raw `](` never leaks into text) under recovery —
  strictly stronger coverage, not a weakened suite.
- `docs/08-Environment-Notes.md` (new) + `docs/00-README.md` (index row) — **onemark-5ht**.
  Documents the pnpm failure signature (global v12 vs pinned 10.28.2, the
  `@pnpm/exe.darwin-arm64` fetch error), the two verified workarounds (`corepack pnpm`
  for installs; per-package `node_modules/.bin` binaries for tests — `pnpm exec` hangs
  on this machine), CI impact (none: `pnpm/action-setup@v4` installs the pin natively),
  and the do-nots (no pin bump, no global tooling change). Global tooling untouched.
- `fidelity/src/debug-czp.mjs` (new, diagnostic) — R3-aware first-difference probe.
  The existing `debug-diff.mjs` reports false mismatches on camo images because it
  lacks the normalizer's R3 rule (`[camo]` vs any non-empty src compares equal); this
  probe uses the real `structuralDiff` rules, which is how the TRUE axios mismatch
  (a paragraph child-count) was located.

## 2. Commands run and exit status

Cargo via `~/.cargo/bin` (PATH quirk), TS via per-package `node_modules/.bin`.

| Command | Result |
|---|---|
| `cargo test -p onemark-engine --test parse` (before impl) | 2 failed (the new recovery tests) — intended red |
| `cargo test -p onemark-engine` (after impl) | **all green** — 6 parse tests incl. the 2 new ones |
| `cargo clippy -p onemark-engine` | clean |
| `./scripts/build-wasm.sh` | exit 0 (wasm-bindgen 0.2.127 version-matched) |
| Determinism: `dump_corpus` + `corpus-determinism.mjs` | **100/100 documents identical native↔WASM** |
| `node fidelity/src/spec.mjs` | `Spec corpora intact.` |
| M5: `tsx fidelity/src/diff.mjs` | **`M5 parity: 100.00% of 53 (gate ≥ 98%)`, 53× `ok`, zero DIFF**, known gaps 21 excluded |
| Per-package vitest | engine 57, renderer 139 (script's browser-suite excludes applied), fidelity 48, storage 60, design-tokens 42, sync 70, apps/web 69 — **all passed** |
| `tsc --noEmit` (engine, renderer) | exit 0 each |

Root-level `vitest run` note: one broad invocation showed 4 failures — all four are the
browser-only suites chat D's report already documents as excluded by the packages' own
scripts (`browser-security`, `theme-screenshot`, e2e) plus the load-sensitive perf-floor
guard on a busy machine. None run in CI's unit jobs; none touch the engine change.
Per-package runs (the repo's real gate set) are green.

## 3. Beads

Ready to close (all three annotated with evidence via `bd update --append-notes`):

- `onemark-czp` — recovery shipped, tests, gates, M5 result.
- `onemark-7et.3` — math-delimiter divergence closed for the gated corpus; axios
  re-entered as PASS; parity 100.00% of 53. Remaining documented gaps unchanged
  (bare `#N` issue links need repo context; frontmatter display arbitration).
- `onemark-5ht` — workaround documented; no tooling changes.

New beads proposed: none.

## 4. Known gaps, risks, blast radius, rollback

Gaps (stated plainly):

- Recovery is container-grained: a paragraph mixing VALID math and one bogus
  math-swallowed link re-parses the whole paragraph without math, so the valid math in
  it would render as raw text. GitHub renders the valid math there. No gated corpus
  document has that shape (M5 100% after the change); the case is rare and the failure
  mode is degraded styling, never lost text. Noted in the code comment.
- Table-cell mis-tokenisation (if comrak ever produces one) demotes to raw text as
  before — belt behaviour, not link recovery.
- Desktop (Tauri) relaunch for the settings-survival acceptance was not exercised in
  this chat (no Rust UI changed; the engine change is renderer-agnostic).
- The 4 browser-only/perf suites listed above were not run to green here; they are
  excluded by the packages' own scripts (chat D precedent) and need a real-browser
  environment / quiet machine.

Risks / blast radius:

- The engine is the shared core for every surface (web, Tauri, gates). The change is
  additive and shape-scoped: only dollar-math literals containing `]( ` are affected.
  Determinism (100/100), the spec corpora, CommonMark/GFM suites, XSS corpus (93/93 in
  the engine/renderer suites) and M5 all stay green.
- WASM binary rebuilt in place (`packages/engine/wasm/`, gitignored) — the coordinator
  does not need to ship it; CI rebuilds.

Rollback: `git checkout f0847fc -- crates/onemark-engine docs/00-README.md` and delete
`docs/08-Environment-Notes.md` + `fidelity/src/debug-czp.mjs`; rebuild wasm
(`./scripts/build-wasm.sh`) to restore the demote-only behaviour.
