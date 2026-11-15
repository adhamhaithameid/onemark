// @vitest-environment jsdom
/**
 * Perf ladder rung 2 (ADR-0019/0022): the chunked sanitisation invariants.
 *
 * `renderToUnsafeBlocks` + `joinBlocks` must reproduce `renderToUnsafeHtml`
 * byte-for-byte, and the shipping `sanitiseBlocks` must produce, for every
 * corpus example, EITHER the untouched unsafe render OR the whole-string
 * sanitisation — never a third output. Two reasons a document lands on one
 * of the two:
 *
 * - Live markup that straddles a top-level block boundary (spec examples
 *   148/152/155) makes whole-string sanitisation re-nest; `sanitiseBlocks`
 *   groups straddling spans and takes the whole-string path there.
 * - Inert escaped text (tagfiltered `<script>`/`<style>`, examples
 *   170/172/176) round-trips per block unchanged. Whole-string sanitisation
 *   does NOT round-trip it — its serializer defensively re-escapes `>` in
 *   `</...` text when a real element follows in the same call — so the
 *   untouched render is the GitHub-faithful output and the required one.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

import { loadNodeEngine } from '@onemark/engine/node';
import { GFM_OPTIONS, type MarkdownEngine, type MarkdownNode } from '@onemark/engine';
import {
  renderToUnsafeHtml,
  renderToUnsafeBlocks,
  joinBlocks,
  sanitiseBlocks,
  sanitiseHtml,
} from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));

interface Case {
  markdown: string;
  example: number;
  section: string;
}

let engine: MarkdownEngine;

beforeAll(async () => {
  engine = await loadNodeEngine();
});

function loadSpec(name: string): Case[] {
  const raw = readFileSync(join(here, '../../../fidelity/spec', name), 'utf8');
  const parsed = JSON.parse(raw) as Array<{ markdown: string; example: number; section: string; extension?: string }>;
  return parsed.filter((c) => c.extension === undefined || c.extension === 'gfm');
}

function cases(): Case[] {
  return [...loadSpec('commonmark-0.31.2.json'), ...loadSpec('gfm-0.29.json')];
}

// The safe path's forced options, mirrored here — the tests compare the exact
// shipping configuration.
const RENDER_OPTIONS = {
  urlPolicy: true,
  headingAnchors: true,
  softBreakAsBr: true,
} as const;

describe('chunked render invariant (rung 2)', () => {
  // Heavy by design: ~674 corpus examples, each parsed + rendered twice.
  const TIMEOUT = 120_000;

  it('joinBlocks(blocks(x)) === renderToUnsafeHtml(x) across the corpora', { timeout: TIMEOUT }, async () => {
    let mismatches = 0;
    for (const c of cases()) {
      let ast: MarkdownNode;
      try {
        ast = await engine.parse(c.markdown, GFM_OPTIONS);
      } catch {
        continue; // pathological parse cases the corpus itself marks as errors
      }
      const whole = renderToUnsafeHtml(ast, RENDER_OPTIONS);
      const chunked = joinBlocks(renderToUnsafeBlocks(ast, RENDER_OPTIONS));
      if (whole !== chunked) {
        mismatches += 1;
        if (mismatches <= 3) {
          console.log(
            `MISMATCH example ${c.example} (${c.section})\n  markdown: ${JSON.stringify(c.markdown.slice(0, 80))}\n  whole:   ${JSON.stringify(whole.slice(0, 120))}\n  chunked: ${JSON.stringify(chunked.slice(0, 120))}`,
          );
        }
      }
    }
    expect(mismatches).toBe(0);
  });

  it('sanitiseBlocks is the unsafe render or the whole-string sanitisation, never a third thing', { timeout: TIMEOUT }, async () => {
    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM('');
    let mismatches = 0;
    for (const c of cases()) {
      let ast: MarkdownNode;
      try {
        ast = await engine.parse(c.markdown, GFM_OPTIONS);
      } catch {
        continue;
      }
      // True whole-string sanitisation: one DOMPurify call on the joined
      // document. renderToSafeHtml cannot serve as the whole-string side —
      // it composes sanitiseBlocks internally since rung 2, which would make
      // this test compare chunked against chunked.
      const unsafe = renderToUnsafeHtml(ast, RENDER_OPTIONS);
      const whole = sanitiseHtml(unsafe, { window: dom.window });
      const chunked = sanitiseBlocks(renderToUnsafeBlocks(ast, RENDER_OPTIONS), { window: dom.window });
      if (chunked !== unsafe && chunked !== whole) {
        mismatches += 1;
        if (mismatches <= 3) {
          console.log(
            `SANITISE MISMATCH example ${c.example}\n  unsafe:  ${JSON.stringify(unsafe.slice(0, 140))}\n  whole:   ${JSON.stringify(whole.slice(0, 140))}\n  chunked: ${JSON.stringify(chunked.slice(0, 140))}`,
          );
        }
      }
    }
    expect(mismatches).toBe(0);
  });
});
