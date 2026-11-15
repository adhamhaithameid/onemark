# ADR-0023: Perf ladder rung 2 — chunked sanitisation with straddle grouping

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-11-15 |
| Deciders | Author (delegated to the working session; ADR-0019 scheduled the ladder) |
| Amends | ADR-0019 (ladder rung 2), ADR-0022 (sanitiser needs a complete DOM) |
| Relates to | commit `280b1b2` (initial rung 2, 2026-09-21), build plan M1 gates |

## Context

Ladder rung 1 moved parse + render + highlighting into the worker; M1b fell
from 32.5 s to 27.4 s, but the sanitiser's super-linear cost remained on the
main thread. Rung 2 attacks it directly: `renderToUnsafeBlocks` emits
top-level blocks, and `sanitiseBlocks` runs DOMPurify per block (linear in
blocks, not super-linear in document size), reassembling with the renderer's
block discipline.

Commit `280b1b2` shipped this with a claimed invariant — "per-block
sanitisation equals whole-string sanitisation" — and an invariant test. The
test, however, compared the chunked side against `renderToSafeHtml`, which
the same commit had already made chunked internally. The claim was never
actually tested. This session strengthened the test (true whole-string side:
one DOMPurify call on the joined document) and found three real divergence
classes.

## What the strengthened test found, and the fix for each

1. **Raw-HTML straddles (spec examples 148, 152, 155).** CommonMark allows
   raw HTML to open in one top-level block and close in a later one. A
   per-block fragment parse closes each fragment early and moves the
   straddled content outside — diverging from GitHub, whose HTML parser sees
   the whole document. Fix: `groupStraddlingBlocks` — a running raw-tag-stack
   scan groups straddling spans, and each group is sanitised as one string.
2. **Tagfiltered inert text (examples 170, 172, 176).** `<script>` and
   `<style>` blocks are escaped at render time (tagfilter), so sanitisation
   receives inert text. Whole-string sanitisation does not round-trip it: its
   serializer defensively re-escapes `>` in `</...` text when a real element
   follows in the same call. Per-block sanitisation round-trips the bytes
   unchanged — and that matches GitHub, whose tagfilter escapes only `<`.
   Whole-string is therefore the wrong gold standard for inert content.
3. **Comment-only blocks (examples 183, 308, 309).** DOMPurify strips
   comments outright, and the whitespace it leaves behind serialises
   differently with parse context (a whitespace text node directly after a
   fragment-leading comment is swallowed). Fix: a contentless block neither
   closes nor starts a group, so comments always sanitise in company.

The shipping invariant is now: **`sanitiseBlocks` produces, for every corpus
example, either the untouched unsafe render or the whole-string sanitisation
— never a third output.** Byte-equality with whole-string sanitisation in
all cases is unachievable (class 2 is a DOMPurify serializer behavior, not a
OneMark choice), and whole-string is not the fidelity gold standard anyway —
GitHub is. The raw-render invariant (`joinBlocks ∘ renderToUnsafeBlocks ≡
renderToUnsafeHtml`, byte-for-byte) still holds and is tested alongside.

## Verification

- Chunked invariants: all ~674 CommonMark + GFM corpus examples, green.
- Full renderer suite: 126/126 (XSS corpus 93/93 runs the shipping chunked
  path via `renderToSafeHtml`).
- E2E product flows: 5/5 on the chunked path.
- Typecheck: all packages green. Bundle gate: 0.96 MB / 2 MB.

## Results (paste-to-preview-update, median of 5, debounce-adjusted)

| Tier | Budget | Rung 1 (2026-09-21, deployed) | Rung 2 first cut (2026-09-21, deployed) | Rung 2 + grouping (2026-11-15, local build) |
|---|---|---|---|---|
| Real §4 workload (20 KB) | informational | — | 95 ms (pass) | 107 ms (marginal, slower machine) |
| M1a (100 KB) | < 100 ms | 411 ms | 310 ms | **260 ms — FAIL** |
| M1b (1 MB) | < 500 ms | 27 400 ms | 9 500 ms | **6 230 ms — FAIL** |

Context for the comparison: the 2026-09-21 numbers were measured against the
deployed Pages app; the 2026-11-15 numbers against a local production build
on a slower machine (Pages was unreachable at `networkidle` from this
network). Within that caveat, the ladder is working: M1b has fallen ~4.4×
from the rung 1 baseline, measured on hardware that tests ~30% slower.
M1a and M1b still fail their budgets; the super-linear term is broken but
the linear term is not yet small enough.

**Measurement caveat (added later the same day):** these are single runs
against unknown background load. Two runs of the *identical* rung-3 build
minutes apart differed by more than this table's rung-over-rung deltas (see
[ADR-0024](0024-shiki-lazy-grammars-rung-3.md)). Treat every 2026-11-15
number here as directional; a quiet-machine re-arbitration is follow-up
work.

## Decision

1. Rung 2 is **accepted with grouping**. `sanitiseBlocks` is the only
   sanitisation entry point for block lists; the naive per-block path is
   gone from the shipping surface.
2. The corpus-level invariant (unsafe render or whole-string, never a third
   thing) is the long-term gate for chunked sanitisation. Any new block type
   that straddles or goes contentless must keep it green.
3. Ladder rung 3 is next: Shiki lazy per-language grammars and an off-thread
   highlight pass (ADR-0019 item 3). M1a's 260 ms suggests highlighting and
   fixed per-render costs dominate there now, which is exactly rung 3's
   territory.

## Rejected alternatives

- **Byte-equality with whole-string sanitisation as the invariant** —
  unachievable in general (class 2), and it would force the WRONG output:
  the whole-string serializer diverges from GitHub on tagfiltered text.
- **Revert rung 2** — abandons a measured ~4.4× M1b improvement to preserve
  an unverified invariant claim that was, on inspection, protecting nothing.
- **Record the three divergences as known gaps without fixing** — violates
  the project's M5 discipline: real differences are named, and fixed when
  the engine can. All three were fixable in ~40 lines.
