# ADR-0033: Native Rust UI for the desktop app

| Field | Value |
|---|---|
| Status | **Superseded by [ADR-0036](0036-one-interface-tauri-everywhere.md)** on 2026-12-23. Was: accepted (direction) — the UI framework is decided by a timeboxed spike, then recorded here as an amendment |
| Date | 2026-12-18 |
| Decides | The desktop app becomes a native Rust UI application; the Tauri webview shell becomes a stopgap, not the destination |
| Amends | [ADR-0026](0026-rust-core-tauri-ui-confirmed.md) (Tauri UI confirmed → superseded for the desktop), [Build Plan M2](../04-Build-Plan.md) (the Tauri close-out keeps shipping until the native app reaches parity) |
| Author instruction | "Write the engine and UI and everything in Rust" (2026-12-18); the author chose "Full native Rust UI" from the recorded options |

## Context

ADR-0026 confirmed the split: Rust core, web UI in a Tauri shell. The core
is genuinely Rust already (comrak engine, WASM boundary, determinism
contract). The UI is TypeScript (CodeMirror 6 + DOM) shared by web and
desktop. The author now directs the desktop app to be a native Rust UI,
with the Tauri shell as the interim shipping surface.

## Decision

1. The desktop target becomes a **native Rust application** (UI framework
   chosen by a timeboxed spike: egui, iced, slint, gpui — the spike is
   Phase R1 of [the native track plan](../10-Native-Track-Plan.md) and its
   outcome amends this ADR).
2. The **core moves into workspace crates** shared by every surface:
   engine, render+sanitise, storage/library, watch, autosave. The web app
   consumes them through WASM; the native UI and the MCP server consume
   them natively. One core, three faces.
3. The **Tauri shell keeps shipping** (M2 2.1–2.7 are done and gated) until
   the native app satisfies the same done-line sentence. The web app keeps
   its TypeScript shell — it stays the Pages-deployed surface.
4. The fidelity, determinism and security gates are invariant: any UI must
   render through the same core and pass the same corpus gates.

## Consequences

- Two UI codebases exist during the transition (TS web shell; Rust native
  UI). The shared 4mr shell work is not discarded — it keeps serving web —
  but the desktop's UI surface is rebuilt on the chosen framework.
- The spike must answer the hard question honestly: markdown editing with
  Live decorations is the hardest widget in the project. If no framework
  reaches usable editing in the timebox, the recorded outcome is no-go for
  that framework and another is tried, exactly like the ADR-0020 pattern.
- New crates join the workspace (`onemark-core-*`, `onemark-app`,
  `onemark-mcp`); CI gates extend to them.
