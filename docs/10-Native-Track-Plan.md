# OneMark — Native Rust Track (v3)

| Field | Value |
|---|---|
| Status | **R2 and R3 cancelled by [ADR-0036](adr/0036-one-interface-tauri-everywhere.md)** (2026-12-23); R1 and R4 continue. Was: **Proposed** — awaits the author's approval of the phase shape (the direction itself is decided: ADR-0033, ADR-0034) |
| Date | 2026-12-18 |
| Constraint | Solo author · the web MVB (Phases 0–1 of [09](09-MVB-Implementation-Plan.md)) keeps running in parallel on the TS shell |

The author directed the desktop app to become a **native Rust UI**, the
core to live in Rust behind every surface, and a **Notes MCP server** to
ship on the same core ([ADR-0033](adr/0033-native-rust-ui.md),
[ADR-0034](adr/0034-notes-mcp-server.md)). This page sequences that work.
The Tauri shell keeps shipping (M2 tasks 2.1–2.7 are done and gated) until
the native app passes the same done-line sentence.

## Principles (inherited from the Build Plan)

1. Every phase ends shippable. 2. The riskiest thing goes first. 3. The
fidelity, determinism and security gates are invariant — any new surface
passes the same corpus gates.

## R1 · Core consolidation — *one Rust core, three faces*

| # | Task | Verify |
|---|---|---|
| R1.1 | Extract `onemark-core-markdown` (comrak parse + AST contract) from `crates/onemark-engine` unchanged | determinism stays 100% |
| R1.2 | Promote ADR-0028: `onemark-core-render` — comrak + ammonia render/sanitise behind the same block pipeline the TS renderer implements | byte-parity vs the TS unsafe-blocks path on the corpus, measured (the spike recorded ~55× per MB) |
| R1.3 | `onemark-core-storage` — verified folder tree, atomic write + journal, library stores, watch coalescer, quick-open index in Rust | the TS contract suites port and pass against the Rust core |
| R1.4 | WASM faces for web: the web app's worker calls the Rust core | existing web suites green; bundle budget holds |

**Done when:** the web app's render+save path runs Rust code in the worker,
and the corpus gates never noticed.

## R2 · Native UI spike — *timeboxed go/no-go per framework*

| # | Task | Verify |
|---|---|---|
| R2.1 | Spike egui: read a 200 KB document, render the corpus subset, edit with autosave | screenshot + perf numbers recorded |
| R2.2 | Spike iced (text_editor) and slint the same way | same |
| R2.3 | Pick the framework; record the ADR amendment with the numbers | go/no-go written down (the ADR-0020 pattern) |

The honest bar: markdown **editing** with Live decorations is the hardest
widget in the project. A framework that cannot reach usable editing in the
timebox records a no-go; the next framework gets the same timebox.

## R3 · Native Notes app — *the done-line, again*

Library, tabs, favourites/recents, quick open, autosave + crash recovery,
Live view, mode rules — the M5 feature set on the chosen framework,
consuming the R1 crates natively.

**Done when the v2 done-line sentence is literally true in the native app**
(plus [09](09-MVB-Implementation-Plan.md) Phase 2's macOS checks). The
Tauri build stops being the desktop surface at that point, not before.

## R4 · Notes MCP server

`onemark-mcp` (Rust, stdio) per [ADR-0034](adr/0034-notes-mcp-server.md):
search, read, write, list — through the same R1 crates. Verify: the MCP
tool contract tests pass; a write through MCP is atomic and journaled like
an app write.

## What stays true throughout

- The web MVB ([09](09-MVB-Implementation-Plan.md) Phases 0–3) is
  unaffected and keeps shipping: the TS shell survives as the web face.
- Every decision → an ADR (next free number 0035). Beads epic
  `onemark-v3` carries the R-phase tickets.
- Pushes wait for the author's explicit yes; the approved pushes of
  2026-12-18 covered `integration/v2` and the beads schema publish.
