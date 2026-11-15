# ADR-0024: Perf ladder rung 3 — lazy per-language Shiki grammars

| Field | Value |
|---|---|
| Status | Accepted (arbitration numbers recorded with a variance caveat) |
| Date | 2026-11-15 |
| Deciders | Author (delegated to the working session; ADR-0019 scheduled the ladder) |
| Amends | ADR-0019 (ladder rung 3), ADR-0020-era bundling notes in `highlight.ts` |
| Relates to | ADR-0023 (rung 2), commit history 2026-11-15 |

## Context

Rung 1 put highlighting in the worker; rung 2 fixed the sanitiser's
super-linearity. The remaining scheduled item for rung 3: Shiki grammars.
The old adapter used the full `createHighlighter` with all eleven v1
grammars and both themes, awaited at worker top level — every message,
including parse-only ones, waited for eleven grammar compiles before the
worker could answer, and the worker chunk carried the grammars' module graph
from the first byte.

## What changed

- The adapter now builds a `createHighlighterCore` with **zero grammars**
  and both themes, plus the oniguruma engine (`shiki/wasm`), unchanged from
  the previous engine — highlighting output stays byte-identical.
- Grammars load per language from bundled chunks (`@shikijs/langs/<lang>`,
  pinned 4.4.3 to shiki's own version) through a new `ensureLanguages`
  method: parallel, deduplicated, retry-safe, alias-aware.
- The worker initialises the highlighter on the **first render request**,
  not at worker startup. Parse-only messages never pay for Shiki at all.
  Before rendering, a walk of the parsed AST collects the document's fence
  languages and pre-loads exactly those grammars; a failed grammar load
  degrades that fence to plain escaped code and never fails the render.
- The synchronous `highlight` contract is unchanged, including the
  `null`-for-unloaded behaviour that keeps the renderer's conformance
  output byte-exact.

## Verification

- Renderer suite 127/127 (new test: a bundled language degrades to plain
  escaping until `ensureLanguages`, then highlights).
- Highlight suite 6/6 in 148 ms (previously ~1.5 s under eager loading).
- E2E 5/5 · typecheck green · bundle gate **0.94 MB / 2 MB** (was 0.96 MB).

## Arbitration — recorded with a variance caveat

Two runs of the identical rung-3 build, minutes apart, on the same machine:

| Tier | Run A | Run B | Rung 2 reading (ADR-0023) |
|---|---|---|---|
| M1a (100 KB), adjusted | 315 ms | 2 470 ms | 260 ms |
| M1b (1 MB), adjusted | 8 400 ms (one sample: 38 s) | 23 073 ms | 6 230 ms |

The spread between identical builds exceeds every code effect under study.
At the time of measurement the machine carried heavy unrelated load (a
video player at 63% CPU, assistants, indexing); no thermal warnings. Two
earlier sessions' numbers — including ADR-0023's — carry the same exposure:
they are single runs against unknown background load. **The 2026-11-15
arbitration numbers are directional, not gate-grade.** A quiet-machine
re-arbitration of rungs 2+3 together is filed as follow-up work.

One protocol insight the runs exposed: the harness reloads the page before
every run, so every run is cold, and lazy loading necessarily moves grammar
and engine initialisation from page load (unmeasured) into the measured
paste-to-preview window. The harness structurally penalises lazy loading;
user-visible first-paste latency is unchanged either way, because an eager
worker that is still initialising queues the same work behind the paste.

## Decision

1. Rung 3 is **accepted**. Rationale: verified correctness across all
   gates; a strictly lighter worker before first render; parse-only
   requests unblocked from Shiki entirely; no warm-path change (same
   engine, same grammars, byte-identical tokens). The bundle gate improved.
2. Budget verdicts (M1a/M1b) remain **FAIL** and are re-arbitrated on a
   quiet machine before any budget claim is made or relaxed.
3. Ladder item 4 (preview virtualisation above ~200 KB) and item 2's
   leftover (streaming sanitisation) remain the next levers; item 3's
   off-thread half already landed with rung 1.

## Rejected alternatives

- **Keep eager loading** — costs every worker startup eleven grammar
  compiles and blocks parse-only requests on them, to make one cold-paste
  benchmark number look better.
- **Switch to the JavaScript regex engine** — removes the wasm load, but
  risks token-level divergence from the oniguruma output the fidelity
  gates were built on. Not attempted in this rung; a candidate for its own
  arbitration.
- **Ignore the variance and publish the run A numbers as a win** — the
  project's premise is verified, not claimed; a win visible only through
  noise is not a win.
