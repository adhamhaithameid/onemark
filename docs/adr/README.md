# Architecture Decision Records

One file per decision. Each records **what was rejected and why** — that is the part worth keeping.

**Rules**
1. Never edit a decided ADR. Supersede it with a new one.
2. Do not relitigate a decision without reading its ADR first.
3. New decisions get the next number, always.

| # | Decision | Status |
|---|---|---|
| [0001](0001-differentiator-github-fidelity-offline.md) | Differentiator: GitHub-identical rendering, offline, everywhere | Accepted |
| [0002](0002-wrap-existing-parser-behind-interface.md) | Wrap an existing parser behind our own interface | Accepted |
| [0003](0003-comrak-single-engine.md) | `comrak` is the single shipped engine; `cmark-gfm` is a test oracle | Accepted |
| [0004](0004-tauri-v2-single-runtime.md) | Tauri v2 as the single runtime for all six platforms | Accepted |
| [0005](0005-ast-plus-html-renderer.md) | Engine emits an AST; a bundled HTML renderer consumes it | Accepted |
| [0006](0006-split-view-editor-v1.md) | Split-view editor for v1; inline live preview deferred | Accepted |
| [0007](0007-storage-platform-conditional.md) | Storage is platform-conditional: folders on desktop, OPFS on web | Accepted |
| [0008](0008-gfm-only-v1.md) | GFM only in v1; Obsidian profile deferred | Accepted |
| [0009](0009-pnpm-cargo-monorepo.md) | pnpm + cargo monorepo | Accepted |
| [0010](0010-polyform-noncommercial-license.md) | PolyForm Noncommercial 1.0.0 | Accepted |
| [0011](0011-web-ships-first.md) | Web ships first | Accepted |
| [0012](0012-latency-budget-scoped-to-real-documents.md) | Latency budget scoped to real documents, not a synthetic 5 MB file | Accepted |
| [0013](0013-wrap-a-proven-html-sanitiser.md) | Wrap a proven HTML sanitiser; do not write one | Accepted |
| [0014](0014-sanitiser-v2-profile-free-allowlist.md) | Sanitiser hardening: profile-free allowlist, URL policy on raw HTML, forced safe path | Accepted · supersedes 0013 |
| [0015](0015-present-layer-verified-by-assertions.md) | Present-layer fidelity verified by structural/style/screenshot assertions, never by eye | Accepted |
| [0016](0016-perf-budgets-arbitrated-in-browser.md) | M1a/M1b perf budgets arbitrated in a browser; Node stays a recorded floor | Accepted |
| [0017](0017-design-tokens-single-source.md) | Design tokens: one JSON source generates CSS + TS | Accepted |
| [0018](0018-opt-in-sync-adapters.md) | Opt-in sync to storage you already own; serverless adapters | Accepted |
| [0019](0019-browser-perf-arbitration-results.md) | Browser perf arbitration results; the honest ladder forward | Accepted |
| [0020](0020-tauri-v2-spike-gonogo.md) | Tauri v2 spike — GO, compile verified | Accepted |
| [0021](0021-privacy-first-aggregate-analytics.md) | Privacy-first aggregate-only analytics | Accepted |
| [0022](0022-sanitiser-needs-complete-dom.md) | Sanitiser fails closed on any DOM that cannot sanitise | Accepted |
| [0023](0023-chunked-sanitisation-rung-2.md) | Perf rung 2: chunked sanitisation with raw-HTML straddle grouping | Accepted |
| [0024](0024-shiki-lazy-grammars-rung-3.md) | Perf rung 3: lazy per-language Shiki grammars | Accepted |
| [0025](0025-two-app-modes-viewer-and-notes.md) | Two app modes: Viewer and Notes | Accepted · amends PRD §3.1, §6.2 |
| [0026](0026-rust-core-tauri-ui-confirmed.md) | Keep the Rust core with a Tauri and TypeScript UI; move work into Rust only when measured | Accepted |
| [0027](0027-live-view-lezer-decorations.md) | Build the Live view as decorations over the Lezer tree that CodeMirror already has | Accepted · amends 0006 |
| [0035](0035-autosave-write-queues-notes-only.md) | Autosave: one write queue per tab, Notes only, desktop deferred | Accepted |
| [0033](0033-native-rust-ui.md) | Native Rust UI for the desktop app | Superseded by 0036 |
| [0034](0034-notes-mcp-server.md) | Notes MCP server | Accepted |
| [0036](0036-one-interface-tauri-everywhere.md) | One interface, Tauri 2 on every platform | Accepted · supersedes 0033, part of 0025 |
| [0037](0037-plugins-run-in-a-sandbox.md) | Plugins for Obsidian run in a sandbox | Accepted · amends 0025 |
| [0038](0038-themes-are-data-and-looks-are-ours.md) | A theme is data, and a look is ours | Accepted · extends 0017 |

[Template](0000-template.md)
