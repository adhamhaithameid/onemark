import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig, transformWithEsbuild, type Plugin } from 'vite';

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

/** Writes `sw.js` with the list of every built file and a version from their bytes. */
function serviceWorker(): Plugin {
  let out = 'dist';
  return {
    name: 'onemark:service-worker',
    apply: 'build',
    configResolved(config) {
      out = join(config.root, config.build.outDir);
    },
    async closeBundle() {
      const files = readdirSync(out, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name !== 'sw.js')
        .map((entry) => relative(out, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
        .sort();
      const hash = createHash('sha256');
      for (const file of files) hash.update(file).update(readFileSync(join(out, file)));
      const source = readFileSync(new URL('./service-worker/service-worker.ts', import.meta.url), 'utf8');
      const { code } = await transformWithEsbuild(source, 'service-worker.ts', {
        minify: true,
        define: {
          FILES: JSON.stringify(['./', ...files.filter((file) => file !== 'index.html')]),
          VERSION: JSON.stringify(hash.digest('hex').slice(0, 12)),
        },
      });
      writeFileSync(join(out, 'sw.js'), code);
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
  plugins: [buildTimeCspMeta(), serviceWorker()],
});
