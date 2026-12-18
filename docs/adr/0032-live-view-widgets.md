# ADR-0032 — Live view widgets: task checkboxes in, quote bars in, bullets and tables stay raw

**Status:** Accepted · **Date:** 2026-11-20. Decided by the coordinator's instruction on behalf of the author (bead `onemark-76u.13`, brief chat-B4), on the evidence of the implemented Live view. Amends ADR-0027. The proposal this decision adopts was recorded as a bead comment on 2026-11-19.

## Context

ADR-0027 built the Live view as decorations over the Lezer tree and left four elements raw, pending an author decision: tables, task checkboxes, quote marks and list bullets. Widgets could improve the "writes like a doc" feel but risk editing friction; the hard rule is that every widget keeps the source text editable (ADR-0027: the document text is never changed by styling).

What the shipped Live view added to the evidence since the spike:

- Alerts already prove that line decorations (a colored left border on a `Blockquote`) are cheap, hide nothing, and cannot corrupt text (`onemark-76u.11`).
- The formatting layer (`onemark-76u.4`) owns list behavior: Enter continues list items, Tab indents them. Both commands read the raw `- `/`1. ` markers as structure. Hiding or replacing those markers would make every editing command fight the display.
- `@lezer/markdown` ships a ready-made `TaskList` extension producing `Task`/`TaskMarker` nodes; a checkbox widget over the marker range needs no new parser and no new dependency.
- The editor already guarantees `atomicRanges` over hidden-marker ranges, so a replaced marker can behave as one atomic unit for cursor and selection.
- Tables in the Lezer tree give rows and cells but no column geometry; a rendered-table widget over editable source would need its own alignment machinery, and reading a rendered table is what the Read view already does.

## Decision

Per element, for the Live view:

| Element | Decision | Mechanism |
|---|---|---|
| Task checkboxes | **Widget** | `TaskList` extension in the Lezer config; the `TaskMarker` range (`[ ]`/`[x]`) is replaced by a real checkbox `input` (`Decoration.replace` with a widget). Clicking it rewrites exactly the ` `/`x` character through a command — a one-character transaction, undo-safe. The rest of the line stays plain text. |
| Quote bars | **Line decoration** | Every `Blockquote` line gets the same border-left line decoration the alerts already use (neutral color for non-alert quotes). Nothing is hidden. |
| List bullets / markers | **Stay raw** | No decoration. The markers are load-bearing editing structure (Enter continuation, Tab indent read them). Revisit after the iPad/Android touch pass (`onemark-76u.10`). |
| Tables | **Stay raw** | No widget in v2. Reading a rendered table happens in the Read view; a widget would duplicate column alignment the Lezer tree does not provide. |

The source text stays byte-exact in every case. A widget that fails to render fails safe: the raw marker text remains in the document.

**Consequences — good:** the biggest "feels like a doc" gap (checkboxes) closes with zero new dependencies and a one-character toggle command; quotes get GitHub's visual language for free; bullets and tables keep their editing mechanics untouched.

**Consequences — bad / accepted cost:** one interactive widget type to keep IME- and touch-safe (the checkbox is not a text input, so composition is unaffected; touch needs the manual pass). The `TaskList` extension changes the Lezer tree inside list items, which the agreement gate (`onemark-76u.12`) must confirm does not move the block numbers.

**Reversibility:** high. Each row is one decoration branch; removing a row returns that element to raw text.

---
*Numbering note: 0028–0030 exist on the in-flight rust-render branch, 0028 (pending renumber to 0031) on the storage-v2 branch; 0032 is the next free number after both. Tracked by `onemark-76u.13`.*
