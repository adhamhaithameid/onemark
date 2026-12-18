# ADR-0029 — Virtualise the preview above ~200 KB: mount a window of blocks, keep the document whole

**Status:** Proposed · **Date:** 2026-11-19 · **Evidence:** measurements in
Context; bead onemark-7et.2; amends the ADR-0019 ladder (rung 4)

## Context

The preview mounts the whole sanitised document in one `innerHTML` step
(`apps/web/src/workspace.ts`). Above ~200 KB of rendered HTML the DOM grows
with the document, and layout, style and scroll costs grow with the DOM.

Measured on 2026-11-19 (jsdom, shared machine under heavy load — the DOM
element counts are structural facts; the wall-clock numbers are directional
only):

- A 400 KB synthetic document renders to 65 967 live DOM elements with the
  shipping path (Shiki-highlighted). Mounting them takes the bulk of the
  pipeline's wall time (51 s in this jsdom run; the same suite's 100 KB
  floor recorded a 38 269 ms median against a 260–315 ms reference from
  2026-11-15 — the machine cannot arbitrate budgets today, as ADR-0024
  already documented).
- With the virtualised path (this change), the same document holds **11 426
  live elements**: 399 eagerly mounted units plus unmounted placeholder
  divs. The window is bounded by an eager cap of 100 KB of HTML or a quarter
  of the units, whichever is smaller — it stays that size at 1 MB.
- A 1 MB whole-document mount OOM'd the test worker, which is itself
  evidence about the whole-path memory shape in a constrained heap.
- M1b (1 MB under 500 ms) stays **unverdicted**: budgets arbitrate in a
  real browser (ADR-0016), and no quiet machine was available in this
  session. The achievable-floor statement is: the DOM the browser must lay
  out and paint is bounded (~11 K elements), while parse, render and
  sanitise still cost what the ADR-0019 rungs measure — rung 4 removes the
  DOM-scale term, not the pipeline term.

## Decision

We will virtualise the preview above 200 000 bytes of sanitised HTML:
top-level sanitised units (straddling-HTML groups, ADR-0023) mount as a
viewport-driven window through IntersectionObserver, `previewHtml()` keeps
returning the whole document, and every environment without
IntersectionObserver mounts everything as before.

- Math hydrates per unit just before it mounts (string-level, so the
  sanitise-then-hydrate order survives); mermaid hydrates per mount.
- The threshold is injectable so tests exercise the path at kilobyte scale.
- Without an IntersectionObserver the fallback is the exact pre-rung-4
  path: virtualisation is an enhancement, never a render risk.

## Alternatives rejected

| Option | Why rejected |
|---|---|
| Streaming sanitisation first (ladder item 2's leftover) | Orthogonal: it speeds sanitise, not the DOM. Rung 4 removes the DOM-scale term; the two compose. |
| Content-visibility CSS | Untested in this codebase; it keeps the full DOM and defers paint, so memory stays document-sized. Rejected by rule: measure first (ADR-0016 discipline). |
| Raise the threshold only | Moves the cliff; does not bound the DOM. |

## Consequences

**Good:** the preview DOM is bounded at any document size (measured 5.8×
fewer live elements at 400 KB, and the bound holds at 1 MB); repeated
renders clear the pane instead of accumulating (a whole-path bug the
measurement caught); `previewHtml()` and export semantics are unchanged;
the link policy already covers dynamically mounted anchors because it is
delegated from the pane.

**Bad / accepted cost:** unmounted blocks keep a placeholder with a measured
min-height, so proportional scroll sync stays approximate at the top of an
as-yet-unmeasured document; per-mount hydration runs on the main thread;
one more code path (window vs whole) for the integration suite to cover; a
hostile IntersectionObserver environment is undefined behaviour bounded by
the fallback.

**Reversibility:** high. The threshold can be set above every document
(suspend the feature) without removing the seam.

**Follow-ups:** quiet-machine browser arbitration of M1a/M1b with rungs 1–4
together (the pending ADR-0024 follow-up); scroll-anchor behaviour across
unmounted ranges on a real WebKit webview.
