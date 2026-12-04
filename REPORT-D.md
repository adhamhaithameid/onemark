# REPORT — chat D (engine speed and fidelity), worktree `.worktrees/rust-render`

Date: 2026-11-19. All changes left uncommitted, as instructed. Nothing was
committed or pushed. No Co-Authored-By text anywhere.

## Bead onemark-7et.1 — Rust-side render + sanitise spike (finished with real numbers)

**Files and why**

- `crates/onemark-engine/examples/render_spike.rs` (pre-existing spike, ran
  as-is), `crates/onemark-engine/src/lib.rs` (made `to_comrak_options`
  `#[doc(hidden)] pub` for the example), `Cargo.toml`/`crates/onemark-engine/Cargo.toml`
  (ammonia as a dev-dependency of the spike), `crates/onemark-wasm/Cargo.toml`
  (version pin on the path dep, from the earlier session) — the measurement
  harness.
- `packages/renderer/spikes/render-spike.driver.ts` — TS-side harness. I
  replaced its `void x;` heap "cleanup" (a no-op) with a real per-document
  `gc()` hook (run with `--expose-gc`).
- `docs/spikes/rust-render.md` (new) — the spike report: methodology,
  measured numbers, memory findings, shape-parity table, sanitiser profile
  deltas.
- `docs/adr/0028-rust-side-render-sanitise.md` — rewritten as **Proposed**
  with the measured numbers; the draft's "see report" placeholders are gone.

**Measured (min-of-3, one machine, heavy load — ratios are the signal)**

- Rust (comrak + ammonia): render+sanitise **121.9 ms** over the whole
  2.58 MB corpus; a quieter earlier run: **73.7 ms** total.
- TypeScript: render 465 ms + sanitise 2 786 ms over the 1.25 MB measured
  (75 of 100 docs). Ratio ≈ **55× per MB**; sanitise alone ≈ 26×.
- Memory: the TS harness OOM'd at 2 GB, then at 2.5 GB even with forced GC;
  a probe isolated ~18 MB retained per document pass in the DOMPurify/jsdom
  path. Ammonia needs no DOM.
- Shape parity: sanitised tag sequences differ in 75/75 documents — a
  present-layer migration, itemised in the report.

**Operational findings** (filed as beads): ffmpeg-filters.md could not be
measured on the TS side (three failed attempts, documented). The shard-per-
process pattern (fresh process, identical memory start state) is what
produced clean numbers.

## Bead onemark-7et.3 — M5 known gaps (three of four closed)

**Footnotes — closed.**
- `packages/renderer/src/html.ts`: footnote reference, section, and backref
  now emit GitHub's markup (sr-only `footnote-label` heading,
  `user-content-fn` names, `aria-describedby`, `data-footnote-backref`
  class, no cmark idx attribute).
- `packages/renderer/test/footnotes.test.ts`: rewritten. The old contract
  (byte-equality with comrak's own formatter) is superseded by the M5
  golden shape; the header documents that this is now a present-layer parity
  item for ADR-0028's stage 2.
- `fidelity/src/normalize.mjs` + tests: rule **R29** (GitHub's per-document
  footnote hash suffix is chrome), named artifact + negative test.

**Issue links — closed for the `owner/repo#N` form.**
- `html.ts` link case: a bare autolinked GitHub issue/pull URL renders its
  text as `owner/repo#N` (the reference is fully determined by the URL, no
  repository context needed). Rides the `urlPolicy` gate, so conformance
  suites keep byte-exact spec output. Bare `#123` stays unlinked text —
  it needs repository context (PRD §7 gap, unchanged).
- New `packages/renderer/test/issue-links.test.ts` (6 cases).

**Math delimiters — real divergence found and bounded.**
- The axios-readme golden proved comrak pairs `$…$` **across** `](`
  and breaks the link (a stray bracket plus a bogus math node).
- `crates/onemark-engine/src/lib.rs`: a guard demotes dollar-math nodes
  whose literal swallowed link syntax back to raw text (TDD: new test
  `dollar_math_that_swallowed_link_syntax_demotes_to_text`, red → green).
  Full link recovery needs comrak-side precedence work — **new bead filed**.
- `fidelity/src/diff.mjs`: math docs compare **pre-hydration** now (GitHub's
  goldens are inert `math-renderer` wrappers; ours are inert placeholders) —
  normalizer **R30** maps the wrapper to the placeholder, named + negative
  test. axios-readme stays an honest gated DIFF (text vs link).

**Frontmatter — boundary sharpened.** The table display shipped earlier
(task 1.8); the harness exclusion reason now states the product renders the
github.com table deliberately and the API oracle cannot arbitrate it.

**Gate effect:** the gated set grew 49 → 53 documents (footnotes 2, math
re-gated, issue-link 1). M5 parity **98.11% of 53, gate ≥ 98% passes**
(`node_modules/.bin/tsx src/diff.mjs` in `fidelity/`).

## Bead onemark-7et.2 — rung 4, preview virtualisation (implemented)

- `apps/web/src/block-virtualiser.ts` (new): placeholder slots per
  sanitised unit; IntersectionObserver mounts/unmounts with a 2000 px
  lead; eager window bounded at 100 KB of HTML or 25% of units; heights
  reserved on unmount; math hydrates per unit pre-mount (string level),
  mermaid per mount.
- `apps/web/src/workspace.ts`: both render paths produce sanitised units via
  `groupStraddlingBlocks` (the ADR-0023 invariant is preserved exactly);
  above the injectable 200 000-byte threshold (and only when an observer
  exists) the pane virtualises; `previewHtml()` keeps returning the whole
  document (export contract unchanged); destroy tears the observer down.
- `packages/renderer/src/index.ts`: export `groupStraddlingBlocks`.
- `apps/web/test/preview-virtualisation.test.ts` (new, 4 tests): window
  smaller than the document, mount-on-approach, teardown, no-IO fallback.
  The threshold is injectable so tests run at kilobyte scale.
- **Bug the measurement caught:** the virtualised path now clears the pane
  per render (the whole-document path's `innerHTML` self-clears; the
  virtualised path would have accumulated stale blocks).

**Measured:** 400 KB document → **11 426 live DOM elements virtualised vs
65 967 whole** (5.8× fewer); the window stays bounded at larger sizes. M1b
stays **unverdicted**: budgets need browser arbitration (ADR-0016); this
machine cannot arbitrate — even the jsdom floor suite timed out (M1a median
38 269 ms against the 260–315 ms reference). **ADR-0029** (Proposed)
documents the achievable floor and what rung 4 does and does not remove.

## Commands run (exit status quoted)

- `cargo test -p onemark-engine` → all suites `test result: ok` (18 tests,
  incl. the new red→green guard test). `cargo clippy -p onemark-engine` →
  clean (`Finished dev profile`, no warnings).
- `./scripts/build-wasm.sh` → exit 0 (both wasm artifacts rebuilt with the
  guard; wasm-bindgen version match verified by the script).
- `tsc --noEmit` in `packages/engine`, `packages/renderer`, `apps/web` →
  exit 0 each.
- Renderer suite → `Tests 139 passed (139)`. Fidelity suite → `Tests 48
  passed (48)`. apps/web suite (package script's excludes) → `Tests 61
  passed (61)`. The browser-only suites (browser-security,
  theme-screenshot, mermaid-browser, e2e) are excluded by the packages'
  own scripts; see Known gaps.
- `pnpm spec` → `Spec corpora intact.` (exit 0). Determinism →
  `100/100 documents identical across native and WASM builds` (exit 0; ran
  with the pinned toolchain after the first attempt hit MacPorts cargo
  1.84 — the known PATH quirk).
- M5 diff → `M5 parity: 98.11% of 53 (gate ≥ 98%)` + `known gaps excluded:
  21 (frontmatter, raw-html-sanitiser-boundary, mentions)`.

## Beads

**Ready to close (pending your review):** `onemark-7et.1` (ADR-0028
Proposed + measured report), `onemark-7et.3` (three gaps closed, one
bounded + filed), `onemark-7et.2` (rung 4 implemented + ADR-0029 Proposed;
acceptance reads "M1b under 500 ms **or** ADR documents the achievable
floor" — the floor is documented).

**New beads filed:** engine math/link precedence recovery (axios DIFF);
theme-screenshot baseline re-generation after the footnote markup change;
ffmpeg-filters TS-side spike measurement.

## Known gaps, risks, blast radius, rollback

- **Gaps.** ffmpeg-filters has Rust-only spike numbers. Theme screenshot
  baselines are stale by design until re-baselined on a quiet machine with
  Chromium (bead filed; not in the default gate). Browser-side M1a/M1b
  arbitration remains pending (pre-existing, ADR-0024). The 3 browser-only
  test suites were not run (no quiet machine; excluded by the package
  scripts anyway).
- **Risks.** The footnote/issue-link markup changes are present-layer
  fidelity changes gated by tests; the comrak guard changes parse output
  only for dollar-math literals containing `](` (determinism gate proves
  native/wasm agree 100/100). The workspace render path changed shape
  (blocks everywhere) — its output below the threshold is byte-identical
  to the old path (same sanitise+hydrate composition), proven by the
  unchanged integration suite.
- **Blast radius.** `git checkout -- <files>` per bead: 7et.1 = Cargo
  manifests + `src/lib.rs` (`to_comrak_options`) + spike files + docs;
  7et.3 = `html.ts`, `footnotes.test.ts`, `url-policy.test.ts`,
  `issue-links.test.ts`, `normalize.mjs`, `normalize.test.mjs`, `diff.mjs`,
  engine guard in `lib.rs`/`tests/parse.rs` + rebuilt `packages/engine/wasm`;
  7et.2 = `block-virtualiser.ts`, `workspace.ts`, `index.ts`, its test.
  The wasm rebuild must be redone if the engine guard is reverted.
