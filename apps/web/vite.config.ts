import { defineConfig, type Plugin } from 'vite';

/**
 * The web build's Content-Security-Policy (onemark-5bw.8, TM-001).
 *
 * GitHub Pages cannot set response headers, so the policy travels as a
 * `<meta http-equiv>` tag injected at build time. The string mirrors the
 * Tauri reference policy in src-tauri/tauri.conf.json (app.security.csp),
 * directive for directive:
 *
 * - `script-src 'self' 'wasm-unsafe-eval'` — the build emits external module
 *   scripts only (no inline script exists in dist), and the parse worker is
 *   emitted as a same-origin file, so dedicated workers are covered by the
 *   `worker-src` fallback to `script-src` without a `worker-src` directive.
 *   `wasm-unsafe-eval` allows WebAssembly compilation (the comrak engine and
 *   the Shiki oniguruma engine) without opening full `unsafe-eval`.
 * - `style-src 'self' 'unsafe-inline'` — required by four first-party
 *   consumers: the Shiki token stylesheet (main.ts injects a `<style>`
 *   element; the adapter emits `tk-*` classes, never inline style
 *   attributes), CodeMirror (StyleModule mounts `<style>` elements), KaTeX
 *   (safe.ts hydrates math whose layout needs inline style attributes) and
 *   Mermaid (rendered SVGs embed `<style>` blocks). The sanitiser strips
 *   `style` from document content, so the grant covers only our own program
 *   output, never attacker text.
 * - The remaining directives mirror the Tauri policy verbatim: no font or
 *   media sources beyond `'self'`/`'none'`, and `connect-src 'self'` keeps
 *   every fetch same-origin (the WASM bundle is the only startup fetch).
 *
 * Dev server: injected on build only (`apply: 'build'`). Vite HMR talks over
 * `ws://`, which `connect-src 'self'` would block, so dev stays CSP-free on
 * purpose. The Tauri shell serves the built dist, so it still gets the tag,
 * where it sits alongside the header policy Tauri sets from the same string.
 *
 * Caveat for shell builds on Windows and Linux: on WebView2 and WebKitGTK,
 * Tauri IPC fetches `http://ipc.localhost`. Tauri augments its own header
 * CSP but not this static meta tag, so `connect-src 'self'` can block IPC
 * there. macOS and iOS are not affected (WKWebView carries IPC through
 * postMessage). Gate this injection off for shell builds, or add
 * `http://ipc.localhost` to `connect-src`, when Windows or Linux builds start.
 */
const CSP_META =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; " +
  "img-src 'self' data: https:; media-src 'none'; connect-src 'self'; " +
  "script-src 'self' 'wasm-unsafe-eval'";

/**
 * Injects the CSP meta tag first in <head> at build time.
 *
 * The string-return form is deliberate: it emits the policy bytes verbatim.
 * The tag-object form HTML-escapes attribute values (`'self'` becomes
 * `&#39;self&#39;`), which is correct HTML but makes the built file and the
 * CI assertion diverge from the policy string. A missing <head> fails the
 * build instead of shipping a bundle without its policy.
 */
function buildTimeCspMeta(): Plugin {
  return {
    name: 'onemark:build-time-csp-meta',
    apply: 'build',
    transformIndexHtml(html) {
      if (!html.includes('<head>')) {
        throw new Error('[onemark:build-time-csp-meta] index.html has no <head>');
      }
      // First in <head>, so the policy parses before any asset fetch.
      return html.replace(
        '<head>',
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP_META}">`,
      );
    },
  };
}

export default defineConfig({
  // Single self-contained bundle; the WASM + worker assets are emitted by Vite.
  build: { target: 'es2022' },
  worker: { format: 'es' },
  // GitHub Pages serves project sites under /<repo>/. The deploy workflow sets
  // ONEMARK_BASE=/onemark/app/ so the app lives at that path while the site
  // root stays free for the marketing site (P8). Local dev keeps '/'.
  base: process.env.ONEMARK_BASE ?? '/',
  plugins: [buildTimeCspMeta()],
});
