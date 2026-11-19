# Spike report: Rust-side render and sanitise (onemark-7et.1)

Date: 2026-11-19 · Machine: the author's MacBook (darwin, arm64), shared and
under heavy unrelated load for most runs. All numbers are min-of-N wall clock
on that machine; treat the absolute values as noisy and the ratios as the
signal. Evidence files: `/tmp/rust-spike.jsonl`, `/tmp/ts-spike.jsonl`
(75 of 100 documents measured on the TypeScript side; see the gap note).

## Method

One harness per side, same corpus (`fidelity/corpus`, 100 documents, 2.58 MB),
same methodology: one warm-up pass, then `rounds` measured passes, minimum
kept per stage.

- **Rust**: `cargo run --release -p onemark-engine --example render_spike --
  fidelity/corpus --emit <dir> --rounds 2`. comrak `format_html` renders the
  comrak AST in-process; ammonia 4 sanitises under a profile mirrored from
  `packages/renderer/src/sanitize.ts` (ADR-0014 closed allowlist, PRD §5.3
  media rule, TM-002 rel policy).
- **TypeScript**: `tsx packages/renderer/spikes/render-spike.driver.ts <shard>
  <rust-emit-dir> 2`. The wasm engine parses (the same comrak parse), then
  `renderToUnsafeHtml` + `sanitizer.sanitize` run in plain TypeScript; jsdom
  hosts the sanitiser, as the Node perf floor does. Tag sequences (element
  names in document order) compare the two sides' DOM shapes.
- **Symmetry note**: the driver's final sharded run measured 75 documents
  (shards 0/1/3). `ffmpeg-filters.md` (963 KB, ~34% of the corpus by bytes)
  has Rust numbers only: three TypeScript attempts died — default heap OOM at
  2 GB, then an OOM at 2.5 GB even with per-document `gc()`, then a run
  starved by machine load (8 CPU-minutes without completing). The Rust side
  handles it in 22.8 ms (parse 13.8 + render 2.3 + sanitise 6.8, min-of-2).

## Results

Stage totals over the corpus, both sides min-of-3, same day, same machine:

| Stage | Rust (comrak + ammonia), 100 docs / 2.58 MB | TypeScript (AST → HTML + DOMPurify/jsdom), 75 docs / 1.25 MB |
|---|---|---|
| parse (wasm comrak) | 78.5 ms | (same engine; not re-timed) |
| render to HTML | 15.0 ms | 465 ms |
| sanitise | 106.9 ms | 2 786 ms |
| **render + sanitise** | **121.9 ms** | **3 251 ms** |

Per megabyte, render + sanitise: Rust ≈ 47 ms/MB; TypeScript ≈ 2 601 ms/MB —
**about 55× on this machine's min-of-3**. An earlier, quieter Rust run
(min-of-4) did the whole corpus in 73.7 ms total (parse 29.4 + render 5.5 +
sanitise 38.8), which puts the sanitise-stage ratio alone at roughly 26×
against the measured TypeScript sanitise. The big doc's shape backs the
ratio: `ffmpeg-filters.md` costs Rust 22.8 ms end to end.

Sanity check against the draft ADR's numbers (30.5/5.7/39.8/76.0 ms, written
2026-11-18): today's quieter Rust run reproduces them within ~10%.

## Memory finding (TypeScript side)

The TypeScript pipeline's memory appetite is a first-class result:

- The full-corpus driver run OOM'd at Node's default 2 GB heap (~10 minutes
  in). A 2.5 GB heap with per-document `gc()` still OOM'd after 34 minutes.
- A probe over 3 small documents showed ~20 MB of heap retained per document
  pass through `renderToSafeHtml`, surviving forced GC. Isolated by stage:
  parse flat, render flat, sanitise ~1 MB per document, whole safe path
  ~18 MB per document. The retainer sits in the DOMPurify/jsdom path (jsdom
  documents created per sanitise call are not reclaimed); it is a
  measurement-harness property (production sanitises in the browser webview),
  but the benchmark floor inherits it.
- ammonia sanitises strings with no DOM at all; the Rust runs peaked at a few
  hundred MB of process RSS for the whole corpus.

The harness fix used for the recorded numbers: shard the corpus across fresh
processes (~2 min each), which also gives every document an identical memory
starting state. The driver's old "keeps the heap flat" comment was backed by
`void x;` no-op statements; the committed driver now calls `gc()` per
document when Node runs with `--expose-gc`.

## Shape parity (tag sequences, Rust vs TypeScript)

Tag sequences compare only element names in document order; class strings,
attributes and text differ by design. Over the 75 compared documents:

| Comparison | equal | different |
|---|---|---|
| raw output (before sanitisation) | 25/75 | 50/75 |
| sanitised output | 0/75 | 75/75 |

The two renderers produce systematically different HTML. The TypeScript
present layer adds, and comrak's `format_html` lacks: heading anchors, Shiki
highlight spans, GitHub alert markup, task-list checkboxes, the mermaid
pre-hydration fence shape — and, since onemark-7et.3 (2026-11-19), GitHub's
footnote markup and the shortened issue-link text. A move to Rust render is
therefore a **migration of the present layer**, gated item by item by the
ADR-0015 layers, not a drop-in swap. Footnote markup is a special case: the
renderer now deliberately diverges from comrak's own formatter to match
GitHub's golden shape (`packages/renderer/test/footnotes.test.ts` documents
this), so a Rust render path must re-implement that divergence.

## Sanitiser profile deltas (ammonia vs the TS DOMPurify profile)

The spike profile mirrors `sanitize.ts` with these deliberate deltas:

- ammonia has no DOM, so the task-list checkbox constraint (type=checkbox
  only) is expressed as a tag-attribute allowlist instead of a DOMPurify hook.
- ammonia strips unknown `data-*` attributes; DOMPurify keeps them
  (`ALLOW_DATA_ATTR: true`, required by GitHub's footnote markup). A product
  ammonia profile needs the three footnote attribute names enumerated.
- The `rel` token space (onemark-5bw.6: only noopener/noreferrer/nofollow/
  external survive, anchors only) has no ammonia equivalent in the spike;
  `link_rel` covers the pair case only.

## Threat-model note

The sanitiser is a security boundary (ADR-0022). Any Rust sanitise path must
pass the same proof the TS side carries: the 93-vector XSS corpus, the
sanitiser invariant ("unsafe render or whole-string sanitisation, never a
third thing"), and the property fuzz suite (`onemark-5bw.3`). The spike does
none of that; it measures speed and shape only.

## Conclusion

The measured speed case is strong and reproducible; the shape gap is real,
itemised, and bounded by the ADR-0015 layer gates. See ADR-0028 for the
staged decision this supports.
