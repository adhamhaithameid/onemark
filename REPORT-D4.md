# REPORT — chat D4 (hygiene), worktree `.worktrees/rust-render`

Date: 2026-11-20. All changes left uncommitted. No git writes (no commit,
push, branch, stash, rebase). No attribution text anywhere. Base: feb96c5.

## Bead onemark-clh — theme screenshot re-baseline (done, determinism proven)

**What the failure was.** The two committed Chromium baselines were
868 × 1686; the fixture now renders 868 × **1739** — +53 px of height from
the GitHub footnote section shipped in onemark-7et.3 (its new sr-only
`footnote-label` heading adds height; the fixture
`fixtures/reference-document.md` carries a footnote). Width matched, so the
diff was pure footnote-section growth, not layout drift.

**Determinism procedure (the bead's "only if deterministic" condition).**
Captured two *independent* baseline generations — delete baselines, let the
test auto-generate, twice — and compared SHA-256:

```
96c02f2105abfa631ade888bf328023959a41d0a  fresh-light-1.png
96c02f2105abfa631ade888bf328023959a41d0a  fresh-light-2.png   (identical)
bf56e80a5d8645ca33a8374bd7cb10694e31e45b  fresh-dark-1.png
bf56e80a5d8645ca33a8374bd7cb10694e31e45b  fresh-dark-2.png    (identical)
```

Byte-identical pairs. The second generation became the committed baselines.

**Files:** `packages/renderer/test/__screenshots__/theme/github-light.css.baseline.png`,
`.../github-dark.css.baseline.png` (modified in place).

**Verified:** `vitest run test/theme-screenshot.test.ts` → `Tests 2 passed (2)`
against the new baselines (three consecutive green runs).

**Honest caveat:** this proves *same-machine* determinism (same Chromium,
same fonts). Cross-machine pixel determinism is NOT claimed — ADR-0015
keeps this suite opt-in for exactly that reason, and the bead's
"quiet machine" condition is about the same caveat.

## Bead onemark-5mw — threat-model §1/§11 alignment (done)

`docs/security/threat-model.md`, two sentences:

- §1 (executive summary): "The **sync URL guard misses IPv4-mapped IPv6**,
  which I confirmed by running it" → "The sync URL guard **missed**
  IPv4-mapped IPv6, which I confirmed by running it; `onemark-5bw.5` plus
  the fix wave closed that gap and the NAT64 and trailing-dot bypasses
  (TM-004, updated 2026-11-18). The remaining TM-004 gap is
  resolve-then-check (no DNS check at connect time)."
- §11 (focus paths): row for `packages/sync/src/url.mjs`: "SSRF guard with a
  verified bypass." → "SSRF guard. The bypasses the review found are closed
  (`onemark-5bw.5`, 2026-11-18); resolve-then-check stays open."

Both now match the (already-correct) TM-004 row. `grep` confirms no
"verified bypass" / "misses IPv4-mapped" text remains anywhere in docs/.

## Bead onemark-72w — src-tauri in the CI Rust job (+ COM0/LPT0) (done)

**CI (`.github/workflows/ci.yml`):** three new steps in the `rust` job, all
using the same manifest-path form verified locally:

- `cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check`
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
- `cargo test --manifest-path src-tauri/Cargo.toml --workspace -- --nocapture`

**Verified locally:** fmt exit 0 · clippy exit 0 (full tauri plugin graph,
48.99 s) · tests `12 passed; 0 failed`. A comment in the workflow notes why
this works on Linux without the GTK/webkit system libs (fmt/clippy/test
don't run the GUI build scripts) and where the fallback lives if a `-sys`
build script still fails on the runner.

**COM0/LPT0 (the bead's "also consider"):** Windows 11 reserves the zero
suffixes. TDD:

- Red: two new hostile rows in `packages/storage/test/validate.test.ts`
  (`COM0.md`, `lpt0`) failed against the current list; plus two
  look-reserved-but-fine names (`COM0a.md`, `lpt0notes.md`) for the
  negative case.
- Green: `RESERVED_DEVICE_NAMES` in `packages/storage/src/validate.ts`
  gains `com0`/`lpt0`; the doc-comment table row updates to COM0-9/LPT0-9.
- `packages/storage` suite: `Tests 60 passed (60)` (was 58; +2 rows in one
  test and 2 names in another).

**Pre-existing drift the new CI step would have flagged (found + fixed).**
`cargo fmt --all --check` at the repo root failed on two files committed in
earlier waves (`crates/onemark-engine/examples/render_spike.rs`,
`crates/onemark-engine/tests/parse.rs`) — exactly the drift class the bead
exists to catch. `cargo fmt --all` applied (formatting only); one
needless-lifetime clippy error surfaced afterwards
(`fn walk<'a>(node: &'a MarkdownNode, ...)` in `parse.rs`) and was elided.
Post-fix: root `cargo fmt --all -- --check` exit 0, `cargo clippy
--workspace --all-targets -- -D warnings` exit 0, engine `cargo test` →
all 6 test binaries `ok`.

## Bead onemark-7et.5 — publish readiness (docs + metadata + dry-run only)

**Crate metadata.** `Cargo.toml` workspace block: `license-file =
"LICENSE.md"` + `readme = "README.md"` (crates.io rejects the
`LicenseRef-PolyForm-Noncommercial-1.0.0` SPDX-like expression — the
published crates must point at the file). Both crates switched to
`license-file.workspace = true`. Verified: `cargo package -p onemark-engine
--allow-dirty --no-verify` builds a 14-file / 78.7 KiB crate whose tarball
contains `onemark-engine-0.1.0/LICENSE.md` (checked with `tar -tzf`); same
for `onemark-wasm`. `cargo check -p onemark-engine -p onemark-wasm` exit 0.

**npm metadata.** `packages/engine/package.json` and
`packages/renderer/package.json`: dropped `"private": true`; added
`description`, `repository` (git+…, with monorepo `directory`),
`files` allowlists (`src` + `wasm/nodejs` + `wasm/web` + `LICENSE.md` +
`README.md` for the engine; `src` + `css` + licence for the renderer —
test fixtures excluded by construction), and `publishConfig.access:
"public"` (scoped packages would otherwise default to restricted).
`npm pack --dry-run` verified: engine **17 files / 428.6 kB** (includes
both wasm builds), renderer **15 files / 43.5 kB**.

**Dry-run script.** `scripts/publish-dry-run.sh` (new, executable): five
steps — `cargo package --list` × 2, `cargo package --no-verify` with a
LICENSE-in-tarball assertion, `./scripts/build-wasm.sh`, `npm pack
--dry-run` × 2. Publishes nothing; reads no tokens; cleans its
`target/package` artifacts. Full run output ends:

```
DRY-RUN OK — nothing was published; no tokens were used.
Review docs/publishing.md before a real release (licence + API-stability checklist).
```

(First run failed on `rustup target add wasm32-unknown-unknown` — the
pinned toolchain lacked the stdlib for the default `rustup` toolchain in
this shell; ran with `PATH="$HOME/.cargo/bin:$PATH"` and it passed. Noted
for whoever runs it.)

**Docs.** `docs/publishing.md` (new): what is prepared, the pre-publish
checklist — the **PolyForm NC licence review is blocking** before any first
publish; the API-stability pass (`#[doc(hidden)] to_comrak_options` must
not ship in a stable release); wasm size notes; gates green — and the
concrete `cargo publish` / `npm publish -w` sequence for a maintainer.

## Bead onemark-k0p — dependency ignore register (done)

`docs/security/dependency-ignores.md` (new): the readable register for the
nine dated ignores in `deny.toml` — advisory id, crate, arrival path
(`gtk3-macros` / `tauri-runtime-wry` / `zbus` portal stack), the
2026-11-19 reachability rationale (all transitives of Tauri's tree, none
reachable from untrusted input; the fix belongs upstream), the shared
expiry **2027-05-19**, and the exact on-expiry procedure: `cargo tree`
check → delete ignores + close the bead if Tauri dropped the crates;
re-verify reachability before writing *new* dated ignores if not; real
vulnerability advisories are never renewable. Renewals happen in the same
commit as the register update.

Linked from the threat model's TM-008 row.

**One structural fact for the coordinator:** `deny.toml` and
`security.yml` themselves live on branch `work/ci-gates` (commit 0d20307),
one commit ahead of this branch's merge base — they are not merged into
`work/rust-render`. The register documents that file's current content;
merge order is the coordinator's call.

## Commands run + real output (tails)

- `cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check` → exit 0
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
  → `Finished dev profile ... in 48.99s` (exit 0)
- `cargo test --manifest-path src-tauri/Cargo.toml --workspace` →
  `test result: ok. 12 passed; 0 failed` (plus an empty integration suite)
- `vitest run test/validate.test.ts` (storage) → red 1-failed →
  `Tests 6 passed (6)`; storage full suite `Tests 60 passed (60)`
- `cargo package -p onemark-engine --allow-dirty --no-verify` →
  `Packaged 14 files, 78.7KiB (24.3KiB compressed)`; `tar -tzf` shows
  `onemark-engine-0.1.0/LICENSE.md`
- `npm pack --dry-run` (engine) → `total files: 17`, `package size:
  428.6 kB`; (renderer) → `total files: 15`, `43.5 kB`
- `./scripts/publish-dry-run.sh` → `DRY-RUN OK — nothing was published; no
  tokens were used.`
- Suite sweep: storage 60/60 · engine 57/57 · renderer 139/139 (+ visual
  2/2) · apps/web 69/69 · tsc exit 0 × 4 (engine/storage/renderer/web) ·
  root cargo fmt check exit 0 · src-tauri fmt check exit 0 ·
  `cargo clippy --workspace --all-targets -- -D warnings` exit 0 ·
  engine `cargo test` 6/6 suites ok.

## Not verified / known gaps

- **The new CI steps have not run in real GitHub Actions** (no push
  allowed). Everything is verified locally with the exact commands the
  workflow runs; the Linux-runner risk (GTK/webkit `-sys` build scripts) is
  flagged in a workflow comment with the fallback stated.
- **Cross-machine screenshot determinism is not claimed** — same-machine
  byte-identity is proven (SHA-256 pairs); ADR-0015 keeps the visual suite
  opt-in. The bead's "quiet machine" is this machine, currently under
  unrelated load; the determinism result makes that acceptable for a
  re-baseline but the browser-arbitration discipline still applies to
  future *diff* failures.
- **No publish happened** (by scope): no crates.io/npm accounts, no
  tokens, no version-bump decision. `docs/publishing.md` marks the licence
  review as blocking before a first release.
- **deny.toml / security.yml are not in this branch** — they live on
  `work/ci-gates` (0d20307). The k0p register documents their content; the
  gate itself cannot run from this branch until the coordinator merges.
- The `npm pack` engine tarball carries both wasm builds (~456 KB each
  raw). Fine for dry-run; a maintainer may want per-platform packaging
  before a real publish (noted in publishing.md).

## Blast radius / rollback

Docs and metadata only, plus two baseline PNGs and formatting-only rust
changes (one lifetime elision). Nothing in the shipping render/storage
paths changed. Per-bead rollback:

- clh: `git checkout -- packages/renderer/test/__screenshots__/theme/`
- 5mw: `git checkout -- docs/security/threat-model.md`
- 72w: `git checkout -- .github/workflows/ci.yml packages/storage/`
  + `git checkout -- crates/onemark-engine/examples/render_spike.rs
  crates/onemark-engine/tests/parse.rs`
- 7et.5: `git checkout -- Cargo.toml crates/*/Cargo.toml
  packages/engine/package.json packages/renderer/package.json` + delete
  `scripts/publish-dry-run.sh docs/publishing.md`
- k0p: delete `docs/security/dependency-ignores.md` + revert the TM-008 row
