# ADR-0026 — Keep the Rust core with a Tauri and TypeScript UI; move work into Rust only when measured

**Status:** Accepted · **Date:** 2026-11-15 · Accepted by the author on 2026-11-15. Builds on ADR-0003, ADR-0004, ADR-0005.

## Context

The author asked for an app "built with Rust and implemented for every environment". Today the stack is split:

| Layer | Language | Where it runs |
|---|---|---|
| Parser (`comrak`) | Rust | Native in Tauri, WASM on web |
| Renderer, sanitiser (DOMPurify), Shiki, KaTeX, Mermaid | TypeScript | Web worker and main thread |
| UI (CodeMirror 6, shell) | TypeScript | Webview |

Facts:

- The sanitiser needs a complete DOM and fails closed without one (ADR-0022). That ties render and sanitise to a browser engine.
- Viewer speed budgets still fail: 100 KB takes 260 to 315 ms against a 100 ms target. 1 MB takes 6.2 to 8.4 s against 500 ms. The runs are single and noisy. Source: `HANDOFF.md`.
- ADR-0004 rejected a native UI per platform and Flutter. It did not evaluate a Rust-native UI toolkit.
- Rust-native UI toolkits were not measured in this repository. Any claim about their maturity is open until a spike checks it.

## Decision

We will keep `comrak` as the shared Rust core, with Tauri v2 and a TypeScript UI. We will move render and sanitise into Rust only if spike `onemark-7et.1` shows a speed gain and 100% fidelity on the golden corpus.

## Alternatives rejected

| Option | Why rejected (pending the spike) |
|---|---|
| Rust-native UI (for example a Rust GUI toolkit) | Gives up CodeMirror 6, Shiki, KaTeX, Mermaid, and the vendored GitHub CSS. Those carry the fidelity proof. Mobile maturity and text-editing quality are unmeasured. Re-open only if a toolkit passes the same gates. |
| Native UI per platform | Already rejected in ADR-0004: about 9 to 15 months solo. |
| Move everything to Rust now | The Rust render and sanitise path has no measurement yet. Fidelity could drop. ADR-0022 shows the sanitiser is a security boundary, so it needs proof first. |
| Electron or Flutter | Rejected in ADR-0004. |

## Consequences

**Good:** one proven stack. The parser stays Rust everywhere. The spike answers "faster and Rust" with numbers and not with a rewrite.

**Bad / accepted cost:** the UI stays TypeScript, so "built with Rust" means the core, not every line. The webview feel and the weak WebKitGTK webview remain.

**Reversibility:** high. The AST contract (ADR-0005) lets a Rust render path or a different UI replace one layer at a time.

**Trigger to revisit:** spike `onemark-7et.1` reports a win. Or the mobile spike `onemark-m10.2` returns no-go.

---
*Tracked by beads `onemark-hmz.2` (this ADR) and `onemark-7et.1` (Rust render and sanitise spike).*
