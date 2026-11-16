# ADR-0027 — Build the Live view as decorations over the Lezer tree that CodeMirror already has

**Status:** Accepted · **Date:** 2026-11-15 · Accepted by the author on 2026-11-16. Amends ADR-0006 (moves inline live preview from "v2" into Notes mode, per ADR-0025). Spike: `onemark-76u.1`.

## Context

Notes mode must feel like writing in a document (PRD v2, goal 3). ADR-0006 deferred inline live preview, because it expected a second parser to cost a lot: every dialect feature written twice.

The spike tested that expectation. Facts, all measured on 2026-11-15 on a shared, noisy machine (treat times as directional):

- **A second parser already ships.** `@codemirror/lang-markdown` builds a Lezer tree for syntax colouring. The Live view adds no new dependency.
- **Lezer gives the exact marker ranges.** It emits `HeaderMark`, `EmphasisMark`, `CodeMark`, `StrikethroughMark`, `LinkMark`, `URL`, and `LinkLabel`, in UTF-16 offsets. comrak gives only whole-node spans, in byte offsets, and the end offset is inclusive. One accented letter shifts every later offset by one. Source: `apps/web/spikes/live-view/probe.ts`.
- **Lezer agrees with comrak on structure.** Over the 100-document golden corpus, Lezer matched 99.7% of comrak's 15511 top-level blocks (same kind, same start line). Code, heading, list, paragraph, quote, table, and rule blocks matched 100%. HTML blocks matched 95.6%. Source: `agreement.ts`.
- **The gaps are known and small.**
  - Lezer does not parse YAML frontmatter (0 of 19 documents). A pre-pass of 10 lines skips it.
  - Lezer marks `[text]` and `[text][ref]` as links even when no definition exists. That happened 820 times in the corpus. The rule "hide link marks only when a URL or a defined label exists" removes those errors.
  - Bold matched 909 of 909. Strikethrough matched 1 of 1. Italic matched 469 of 470. Inline code matched 5478 of 5486. These are counts, not positions.
  - Lezer styles 3203 links under the rule. comrak counts 3701. I did not investigate the difference of 498.
- **Speed is enough.** A keystroke in a 1 MB document costs 4.6 to 8.7 ms for the incremental reparse plus the viewport decorations. Decorating a whole 108 KB document costs 4.5 to 7 ms. For comparison, a full comrak parse of 1 MB in WASM costs 480 to 566 ms, and it has no incremental mode.
- **It works in a browser.** In Chromium (Vite dev server), the demo hid markers away from the cursor, revealed `**bold**` when the cursor entered it, and kept the document text exact. Seven jsdom tests pass.

## Decision

We will build the Live view as CodeMirror decorations over the Lezer tree of `lang-markdown`. The Live view never changes the document text, and comrak stays the source of truth for the Read view.

- The reveal scope is one setting: `element` (Obsidian-like: markers show only for the element under the cursor) or `block` (Typora-like: markers show for the whole line). Both use one mechanism. The author picks the default (PRD v2, Q1).
- A disagreement between Lezer and comrak may show a wrong style in Live view. It may never change the file, and the Read view stays correct.
- When the extension is unsure, it leaves the raw markers visible.

## Alternatives rejected

| Option | Why rejected |
|---|---|
| Decorations from the comrak AST | No marker ranges, so the code must guess them. Byte offsets need a conversion on every parse. The parse is async and not incremental: 480 to 566 ms at 1 MB against 5 to 9 ms per keystroke. |
| True WYSIWYG engine (ProseMirror family) | Not prototyped. Rejected by rule: the markdown must round-trip byte for byte (ADR-0006), and a document model cannot promise that. This is analysis, not a measurement. |
| Split view only (status quo) | Fails the goal "like a document". |
| A new, custom parser for the editor | Duplicates `lang-markdown` for no gain. |

## Consequences

**Good:** no new dependency. The only new code is the extension itself, a few KB. Updates are incremental and fast. The file stays plain markdown, so copy and paste give raw markdown. Both author-preferred styles come from one mechanism. A mistake fails safe: raw markers stay visible.

**Bad / accepted cost:** this is the "implemented twice" cost from ADR-0006, now small and bounded. GitHub alerts, math, footnotes, and emoji need Lezer extensions (until then they show as raw source). The frontmatter pre-pass must stay. Lezer and comrak can drift, so a CI gate must watch the agreement number (`onemark-76u.12`).

**Not verified:** cursor movement across hidden markers (needs `EditorView.atomicRanges`), IME composition, and touch selection on iPad and Android (`onemark-76u.10`). WebKit and Safari were not tested. Tables, task checkboxes, quote bars, and list bullets stay raw until the author decides (`onemark-76u.13`).

**Reversibility:** high. The extension is one file. Removing it returns the editor to Source view.

---
*Tracked by `onemark-76u.1` (spike), `onemark-76u.3` (implementation), and follow-ups `onemark-76u.10` to `.13`. Code: `apps/web/spikes/live-view/`.*
