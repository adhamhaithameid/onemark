import { defineConfig, type Plugin } from 'vite';

// The policy string lives in src/csp.ts (one source of truth): the build
// injects it as a meta tag, and test/security-pins.test.ts asserts the Tauri
// shell's policy equals it directive for directive. The header comment there
// carries the directive rationale.
import { CSP_META } from './src/csp.js';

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
