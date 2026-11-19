# ADR-0030 — Perf budgets for the Notes surfaces: tree, tabs, cold start

**Status:** Proposed · **Date:** 2026-11-19 · **Evidence:** bead onemark-7et.4;
floor harness `apps/web/test/notes-perf-floor.test.ts`; amends the ADR-0016/0019
arbitration discipline to the new Notes surfaces (PRD v2, §6).

## Context

PRD v2 adds surfaces the v1 budgets never measured: a file tree, tabs, and a
mode switch over a library of documents. Proposed budgets (PRD v2 §6,
*proposed* rank — the author has not accepted them):

| Surface | Budget | Source |
|---|---|---|
| Tree mount + first paint, 10 000-file workspace | under 500 ms | derived: a folder view must feel instant; PRD v2 proposes quick-open p95 ≤ 50 ms as the interaction budget |
| Tab switch | under 50 ms | PRD v2 §6 (*proposed*) |
| Cold start to first usable window, per platform | under 1 000 ms (web: to interactive; desktop: to window shown) | new, derived from M1a's 100 ms first-paint budget plus shell startup |
| Quick open (Cmd+P), 10 000 files | p95 under 50 ms | PRD v2 §6 (*proposed*) |

## What is measurable where

The ADR-0016 rule decides each row: Node/jsdom cannot arbitrate a wall-clock
budget, because jsdom has no layout, paint or compositor.

- **Tree render — floor-gated.** A structural harness gates in CI:
  `apps/web/test/notes-perf-floor.test.ts` mounts a synthetic 10 000-entry
  tree (10 000 files + 500 folders) and asserts complete, correct DOM —
  deterministic, zero timing assertions, therefore zero flake. The measured
  median is recorded as a floor, not a gate: **265.5 ms in jsdom on the
  author's 2026-11-19 machine** (median of 3, single-run class, machine
  under unrelated load). jsdom costs scale differently from a real browser's
  layout+paint; the budget arbitrates in-browser (ADR-0016) when the Notes
  sidebar exists (onemark-g61).
- **Tab switch — browser-arbitrated, not gated.** jsdom cannot reproduce a
  tab switch's real cost (editor re-attach, focus, CodeMirror measure pass).
  Gating a jsdom number would be a flake factory or a fiction.
- **Cold start — browser-arbitrated, not gated.** It spans the webview
  shell, asset load, WASM init and first paint. Only a real platform run
  measures it; the harness shape exists in the perf ladder scripts when the
  Notes shell exists to start.
- **Quick open — already gated.** The QuickOpenIndex contract suite
  (onemark-g61.7) gates the 50 ms index query on synthetic 10k corpora in
  CI — the index is pure TypeScript, so jsdom *can* arbitrate that seam.

## Decision

We will record these budgets in this ADR, gate the tree-render harness
structurally in CI (completion + shape, never the clock), and arbitrate the
tree, tab-switch and cold-start budgets in a real browser on a quiet machine
when the Notes shell exists — the ADR-0016 discipline, unchanged. The bead
onemark-7et.4 stays open until the browser arbitration numbers land; its
"budgets recorded in an ADR and gated" acceptance is half-satisfied by
design: recorded here, gated where measurable without flake.

## Alternatives rejected

| Option | Why rejected |
|---|---|
| Gate jsdom wall-clock numbers for all four budgets | ADR-0016 showed Node/jsdom numbers are noise-dominated and super-linear; a gate built on them fails randomly or certifies nothing. |
| Skip the ADR until the Notes UI exists | The budgets shape the library data model (index design, tree virtualisation); recording them now is cheap and keeps PRD v2 §6 honest. |
| Gate the quick-open budget only, drop the rest | PRD v2 §6 proposes four budgets; dropping three hides them. They are recorded with their arbitration path named. |

## Consequences

**Good:** every proposed budget has a named arbitration path; the one
jsdom-safe gate exists and runs in CI today; the floor number gives the
future browser run a baseline to compare against.

**Bad / accepted cost:** three of four budgets stay unverified until the
Notes shell exists on real platforms; the floor harness mounts a synthetic
row shape, not the real sidebar component, so it pins feasibility, not the
product's number; one more suite in the default gate.

**Reversibility:** high. Budgets are text; the harness is one file.

**Follow-ups:** browser arbitration run for all four rows when the Notes
sidebar lands (extends the pending quiet-machine ADR-0024 re-arbitration);
wire the harness to the real tree component then.
