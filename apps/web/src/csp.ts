/**
 * The web build's Content-Security-Policy (onemark-5bw.8, TM-001).
 *
 * One string, two consumers: the Vite build injects it as a `<meta
 * http-equiv>` tag (GitHub Pages cannot set response headers), and the Tauri
 * shell carries the same policy from src-tauri/tauri.conf.json — the two are
 * asserted equal by test/security-pins.test.ts, so one policy cannot drift
 * from the other silently.
 *
 * - `script-src 'self' 'wasm-unsafe-eval'` — the build emits external module
 *   scripts only (no inline script exists in dist), and the parse worker is
 *   emitted as a same-origin file, so dedicated workers are covered by the
 *   `worker-src` fallback to `script-src` without a `worker-src` directive.
 *   `wasm-unsafe-eval` allows WebAssembly compilation (the comrak engine and
 *   the Shiki oniguruma engine) without opening full `unsafe-eval`.
 * - `style-src 'self' 'unsafe-inline'` — required by four first-party
 *   consumers: the Shiki token stylesheet, CodeMirror (StyleModule mounts
 *   `<style>` elements), KaTeX (inline style attributes in math layout) and
 *   Mermaid SVGs (embedded `<style>` blocks). The sanitiser strips `style`
 *   from document content, so the grant covers program output only.
 * - `img-src 'self' data: https:` — remote images remain allowed pending the
 *   author's Q-C decision (threat model §12); the renderer-level control is
 *   `remoteImages: 'block'` (onemark-5bw.7).
 * - `connect-src 'self'` keeps every fetch same-origin.
 *
 * Dev server: injected on build only (see vite.config.ts `apply: 'build'`);
 * Vite HMR talks over `ws://`, which `connect-src 'self'` would block.
 *
 * Caveat for shell builds on Windows and Linux: on WebView2 and WebKitGTK,
 * Tauri IPC fetches `http://ipc.localhost`. Tauri augments its own header CSP
 * but not this static meta tag, so `connect-src 'self'` can block IPC there.
 * macOS and iOS are not affected. Gate this injection off for shell builds,
 * or add `http://ipc.localhost` to `connect-src`, when those builds start.
 */
export const CSP_META =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; " +
  "img-src 'self' data: https:; media-src 'none'; connect-src 'self'; " +
  "script-src 'self' 'wasm-unsafe-eval'";
