/**
 * Spike driver (onemark-7et.1): the TypeScript render pipeline on the same
 * corpus, plus the tag-sequence comparison against the Rust spike's output.
 *
 * Measures the TS render stage the way production runs it: the AST arrives
 * from the wasm engine (the same comrak parse the shell uses), then
 * `renderToUnsafeHtml` / `sanitiseHtml` / `renderToSafeHtml` run in plain
 * TypeScript. Min-of-N rounds, matching the Rust example's methodology.
 *
 * Comparison: tag sequences only (element names in document order). Class
 * strings, attributes and text differ by design — the TS renderer adds
 * syntax-highlight spans, heading anchors and alert classes that comrak's
 * `format_html` does not emit. The tag delta quantifies how far apart the
 * two DOM *shapes* are; the report attributes the systematic causes.
 *
 * Run: node_modules/.bin/tsx packages/renderer/spikes/render-spike.driver.ts <corpus_dir> <rust_emit_dir> [rounds]
 */

import { readFileSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

import { loadNodeEngine } from '@onemark/engine/node';
import { GFM_OPTIONS } from '@onemark/engine';
import { createSanitizer, renderToUnsafeHtml, renderToSafeHtml } from '../src/index.js';
import { JSDOM } from 'jsdom';

interface Row {
  file: string;
  bytes: number;
  html_bytes: number;
  render_us: number;
  sanitise_us: number;
}

const TAG_RE = /<\/?([a-zA-Z][a-zA-Z0-9-]*)[^>]*>/g;

function tagSequence(html: string): string[] {
  const tags: string[] = [];
  for (const match of html.matchAll(TAG_RE)) tags.push(match[1] as string);
  return tags;
}

function minOf(run: () => void, rounds: number): number {
  let best = Number.MAX_VALUE;
  for (let i = 0; i <= rounds; i++) {
    // Warm-up on round 0, measured rounds after.
    const t0 = performance.now();
    run();
    const t1 = performance.now();
    if (i > 0) best = Math.min(best, (t1 - t0) * 1000);
  }
  return best;
}

async function main(): Promise<number> {
  const [corpusArg, emitArg, roundsArg] = process.argv.slice(2);
  if (!corpusArg || !emitArg) {
    console.error('usage: tsx render_spike_driver.ts <corpus_dir> <rust_emit_dir> [rounds]');
    return 2;
  }
  const rounds = Number(roundsArg ?? 3);
  const corpusDir = resolve(corpusArg);
  const emitDir = resolve(emitArg);

  const files = readdirSync(corpusDir)
    .filter((f) => f.endsWith('.md'))
    .sort();
  if (files.length === 0) {
    console.error(`no .md files in ${corpusDir}`);
    return 2;
  }

  const engine = await loadNodeEngine();
  // The TS sanitiser needs a DOM; jsdom is the Node harness for it (the
  // production window comes from the browser webview).
  const { window } = new JSDOM('');
  const sanitizer = createSanitizer(window as never);
  const rows: Row[] = [];
  let sameRaw = 0;
  let sameSafe = 0;
  let rawDeltas = 0;
  let safeDeltas = 0;
  const rawSamples: string[] = [];
  const safeSamples: string[] = [];

  for (const file of files) {
    const source = readFileSync(join(corpusDir, file), 'utf8');
    const ast = await engine.parse(source, GFM_OPTIONS);

    const render_us = minOf(() => renderToUnsafeHtml(ast), rounds);
    const dirty = renderToUnsafeHtml(ast);
    const sanitise_us = minOf(() => sanitizer.sanitize(dirty), rounds);
    minOf(() => renderToSafeHtml(ast, { window: window as never }), rounds);

    const tsHtml = renderToUnsafeHtml(ast);
    const tsSafe = renderToSafeHtml(ast, { window: window as never });
    const stem = basename(file, '.md');
    const rustRaw = readFileSync(join(emitDir, `${stem}.rust-raw.html`), 'utf8');
    const rustSafe = readFileSync(join(emitDir, `${stem}.rust.html`), 'utf8');

    const tsRawTags = tagSequence(tsHtml);
    const rustRawTags = tagSequence(rustRaw);
    const tsSafeTags = tagSequence(tsSafe);
    const rustSafeTags = tagSequence(rustSafe);
    if (tsRawTags.length === rustRawTags.length) sameRaw++;
    else {
      rawDeltas++;
      if (rawSamples.length < 5) {
        rawSamples.push(
          `${stem}: ts=${tsRawTags.length} rust=${rustRawTags.length} tags`,
        );
      }
    }
    if (tsSafeTags.length === rustSafeTags.length) sameSafe++;
    else {
      safeDeltas++;
      if (safeSamples.length < 5) {
        safeSamples.push(
          `${stem}: ts=${tsSafeTags.length} rust=${rustSafeTags.length} tags`,
        );
      }
    }

    rows.push({
      file,
      bytes: Buffer.byteLength(source),
      html_bytes: Buffer.byteLength(tsHtml),
      render_us,
      sanitise_us,
    });
    // jsdom fragments from the sanitiser are heavy on the big corpus docs.
    // Per-document scoping drops the references; `gc()` (node --expose-gc)
    // reclaims them before the next document so the heap never grows into
    // swap mid-run and every document measures under the same memory state.
    if (typeof globalThis.gc === 'function') globalThis.gc();
  }

  // Human summary + JSON detail for the report.
  const totalRender = rows.reduce((a, r) => a + r.render_us, 0);
  const totalSanitise = rows.reduce((a, r) => a + r.sanitise_us, 0);
  const totalBytes = rows.reduce((a, r) => a + r.bytes, 0);
  console.log(`docs=${rows.length} corpus_bytes=${totalBytes} rounds=${rounds}`);
  console.log(`ts_render_total_us=${Math.round(totalRender)} ts_sanitise_total_us=${Math.round(totalSanitise)}`);
  console.log(`raw_tag_equal=${sameRaw} raw_tag_diff=${rawDeltas}`);
  console.log(`safe_tag_equal=${sameSafe} safe_tag_diff=${safeDeltas}`);
  for (const s of rawSamples) console.log(`RAW ${s}`);
  for (const s of safeSamples) console.log(`SAFE ${s}`);
  console.log(JSON.stringify(rows));
  return 0;
}

process.exitCode = await main();
