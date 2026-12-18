# TypeScript shell rules

Scope: `apps/web/src/**` and the workspace packages (`packages/*/src`).

- Deep modules: the public surface is the package's `src/` top-level
  files; implementation lives in subfolders and is private.
  `pnpm lint:boundaries` enforces it — no deep imports, no cycles.
- Files stay small: an entry point stays a composition root; when a file
  grows past a few hundred lines, split it along a seam (the workspace/
  split is the model).
- Framework-free UI: CodeMirror 6 plus plain DOM. No framework, no
  runtime CSS-in-JS. Styling reads the generated token sheet (ADR-0017);
  no hard-coded colours in component CSS.
- Every Tauri-only API is dynamically imported so the web build never
  pulls it; the web build never crashes on a missing `__TAURI_INTERNALS__`.
- Security invariants are code, not review notes: the sanitiser fails
  closed; links never navigate the webview (TM-002); CSP ships as a
  build-time meta tag; pasted HTML goes through turndown with
  script/style/noscript stripped.
- Naming follows `GLOSSARY.md`: modes vs views vs workspaces; the v1
  "workspace" object is retired vocabulary.
