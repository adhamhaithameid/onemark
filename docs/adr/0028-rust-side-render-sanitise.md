# ADR-0028 — Sanitise in Rust first; move render only item by item

**Status:** Proposed · **Date:** 2026-11-19 · **Evidence:** [spike report](../spikes/rust-render.md) (onemark-7et.1)

## Context

The shipping pipeline is: comrak parses inside Rust/wasm → AST JSON crosses
the wasm boundary → TypeScript renders HTML from the AST
(`packages/renderer/src/html.ts`) → TypeScript sanitises (DOMPurify profile,
`packages/renderer/src/sanitize.ts`). Tech spec §5 sketched a design B where
render and sanitise happen inside Rust (`render_to_html` already exists,
unsanitised). The question this ADR answers: should the pipeline move?

The bounds that matter (M1/NFR-1): a 1 MB document renders inside the
interaction budget; the JSON transport across wasm is a known cost the
transport bench already flagged.

## What the spike measured

One harness per side, same corpus (100 documents, 2.58 MB), min-of-N wall
clock, same machine, 2026-11-19 (shared machine, heavy unrelated load;
ratios are the signal). Full data and caveats in the spike report.

| Stage (render + sanitise) | Rust (comrak + ammonia) | TypeScript (AST → HTML + DOMPurify/jsdom) |
|---|---|---|
| whole corpus | 121.9 ms over 2.58 MB | 3 251 ms over 1.25 MB |
| per MB | ≈ 47 ms/MB | ≈ 2 601 ms/MB |
| sanitise alone (quieter run) | 38.8 ms / 2.58 MB | ≈ 26× slower on min-of-3 |
| biggest document (963 KB) | 22.8 ms end to end | not measurable (see below) |

Memory: the TypeScript pipeline OOM'd Node at 2 GB, and again at 2.5 GB with
per-document GC; a probe showed ~18 MB of heap retained per document pass in
the DOMPurify/jsdom path. Ammonia sanitises strings with no DOM and peaked at
a few hundred MB of RSS for the whole corpus.

Shape: tag sequences differ in 50/75 raw outputs and 75/75 sanitised outputs.
The TypeScript present layer adds heading anchors, Shiki spans, alert markup,
task-list checkboxes, the mermaid fence shape, GitHub footnote markup, and
shortened issue-link text. A move is a **migration of the present layer**,
item by item under the ADR-0015 layers — not a drop-in swap.

## Decision

**Adopt with conditions — staged, not big-bang.**

1. **Sanitise in Rust first, render stays TS.** Ammonia under the mirrored
   ADR-0014 profile sanitised the corpus at roughly 26× the TypeScript
   sanitise speed with no DOM dependency. Move the sanitise boundary first:
   `render_to_html` + ammonia replaces `sanitiseHtml` for the preview, with
   the property fuzz suite (`onemark-5bw.3`) ported to assert the ammonia
   profile, the XSS corpus re-run, and the sanitiser invariant re-proven on
   the Rust side (ADR-0022 discipline). The sanitiser profile is data — keep
   the ADR-0014 allowlist as the single reviewed source for both sides.
2. **Render moves when the present-layer parity table is closed item by
   item** — heading anchors, alert markup, task-list checkboxes, Shiki spans,
   mermaid fence shape, footnote markup, issue-link text. Each is a
   deliberate fidelity change gated by the ADR-0015 layers, not a free
   rewrite.
3. **The AST contract survives either way.** Callers above the render
   boundary keep consuming `MarkdownNode`; comrak types stay hidden
   (ADR-0002/0003). If stage 2 lands, the AST JSON still exists for the
   editor (outline, scroll-sync) even though the preview no longer needs it.

## Alternatives rejected

| Option | Why rejected |
|---|---|
| Do nothing (stay TS) | Keeps the DOM dependency and the DOMPurify bundle; concedes ~26× on the sanitise stage; the memory finding (OOM at 2.5 GB in the harness) argues the DOM dependency is also a fragility. Reasonable fallback — this ADR's stages are reversible. |
| Big-bang: Rust render + sanitise in one step | The present-layer parity table is real work; one step would blur which layer regressed what (ADR-0015 layers exist precisely to prevent this). |
| Sanitise in Rust but keep DOMPurify semantics byte-for-byte | Impossible — different engines sanitise differently at the margins; the honest path is one reviewed profile, expressed twice, fuzzed on both sides. |

## Consequences

**Good:** sanitise leaves the DOM; the profile can be fuzzed in CI without a
browser; the preview pipeline drops one wasm→JS transport of the AST;
ammonia runs in-process with comrak's arena; the sanitiser stops depending
on a live DOM, which ADR-0022 shows is also a robustness dependency.

**Bad / accepted cost:** two implementations of one sanitiser profile to
keep in review-lockstep until stage 2 lands; ammonia and DOMPurify disagree
at the margins (documented per-rule in the spike report); the TS render
layer's escape hatches (mermaid, KaTeX hydration, footnote/issue-link
markup) need Rust-side equivalents for stage 2.

**Reversibility:** high per stage. Stage 1 can revert by re-pointing the
preview at `sanitiseHtml`; stage 2 is gated by parity items so it lands as a
sequence of independent flips.
