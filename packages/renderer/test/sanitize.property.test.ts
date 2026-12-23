// @vitest-environment jsdom
/**
 * Property-based fuzzing for the sanitiser (onemark-5bw.3).
 *
 * Unlike the unit suite (hand-picked vectors), these invariants must hold for
 * ANY input fast-check can generate — structured markdown-ish documents,
 * HTML fragments, and raw byte soup. A failure here is a real sanitiser bug:
 * write the failing input to a unit test, do not weaken these invariants.
 *
 * Bounded by design: ~1200 cases total, about 12 s, so it can live in the
 * default gate. The deeper fuzzing lives in the cargo-fuzz targets (fuzz/);
 * this file covers the TS layer. CI raises the case count through
 * FAST_CHECK_NUM_RUNS; the per-test timeout scales with it.
 */

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import { renderToSafeHtml, sanitiseHtml } from '../src/index.js';
import type { MarkdownNode } from '@onemark/engine';

const INLINE = [
  '**bold**', '*em*', '`code`', '~~strike~~', '[link](https://example.com)',
  '[bad](javascript:alert(1))', '[data](data:text/html,x)', '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>', '<iframe src="https://evil.example"></iframe>',
  '![img](https://example.com/i.png)', 'text', 'plain', 'a', '1', '> q', '``', '$x$',
];

const BLOCKS = [
  '# Heading',
  '## Sub',
  '```ts\nconst x = 1;\n```',
  '```html\n<script>alert(1)</script>\n```',
  '- item\n- item2',
  '1. one\n2. two',
  '> quote',
  '| a | b |\n| - | - |\n| 1 | 2 |',
  '<div onclick="x">div</div>',
  '<form action="https://evil.example"><input></form>',
  '<a href="vbscript:x">v</a>',
  '<audio src="https://evil.example/a.mp3"></audio>',
  '<style>body{}</style>',
  '---',
  '[task] <!-- done -->',
  '<details open><summary>s</summary>body</details>',
  '<b>bold</b><i>it</i>',
  '<img src="https://example.com/ok.png" alt="ok">',
];

const markdownDoc = fc.array(fc.oneof(
  fc.constantFrom(...BLOCKS),
  fc.array(fc.constantFrom(...INLINE), { maxLength: 12 }).map((parts) => parts.join(' ')),
), { minLength: 1, maxLength: 24 }).map((lines) => lines.join('\n\n'));

const htmlSoup = fc.array(fc.oneof(
  fc.constantFrom(
    '<script>', '</script>', '<img src=x onerror=y>', 'javascript:', '<iframe',
    'srcdoc="<script>"', '<object', '<embed', 'onload=', 'style="x"', '<svg onload=y>',
    '<a href="jAvAsCrIpT:x">', '<a href=" \tjavascript:x">', '<a href="java\nscript:x">',
    '<video src=//evil.example/v.mp4>', '<picture>', '</picture>', '<source srcset="', '<source src=x srcset=a.png>', ' 2x, ', '<form action=//evil.example>', '<!--', '-->',
  ),
  fc.webSegment({ size: 'small' }),
  fc.string({ maxLength: 24 }),
), { minLength: 1, maxLength: 20 }).map((parts) => parts.join(''));

const byteSoup = fc.uint8Array({ minLength: 1, maxLength: 256 })
  .map((bytes) => Buffer.from(bytes).toString('latin1'));

/** The whole corpus of generated documents flows through this one assertion. */
function expectInert(html: string): void {
  const dom = new DOMParser().parseFromString(html, 'text/html');
  for (const tag of ['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'form', 'style', 'audio', 'video', 'base', 'meta', 'link']) {
    expect(dom.querySelectorAll(tag), `must contain no <${tag}>`).toHaveLength(0);
  }
  for (const el of Array.from(dom.querySelectorAll('*'))) {
    for (const attr of Array.from(el.attributes ?? [])) {
      expect(attr.name.toLowerCase().startsWith('on'), `no on* attribute on ${el.tagName}`).toBe(false);
      if (attr.name.toLowerCase() === 'srcset') {
        expect(el.matches('picture > source'), 'srcset only on picture > source').toBe(true);
        expect(attr.value).not.toMatch(/(^|[\s,])[\s,\0]*(javascript|vbscript|file|blob|data:(?!image\/(png|jpe?g|gif|webp|avif)))/i);
      }
      expect(['style', 'srcdoc', 'formaction', 'background', 'ping', 'download', 'target'], `no ${attr.name}`).not.toContain(attr.name.toLowerCase());
    }
    for (const urlAttr of ['href', 'src']) {
      const value = el.getAttribute(urlAttr);
      if (value != null) {
        const scheme = value.trim().toLowerCase().replace(/[\s\0]/g, '');
        expect(scheme.startsWith('javascript:'), `no javascript: in ${urlAttr}`).toBe(false);
        expect(scheme.startsWith('vbscript:'), `no vbscript: in ${urlAttr}`).toBe(false);
        expect(scheme.startsWith('data:text/html'), `no data:text/html in ${urlAttr}`).toBe(false);
      }
    }
  }
}

/** Minimal AST wrapper: one paragraph of literal text, as the engine emits. */
function para(text: string): MarkdownNode {
  return {
    type: 'paragraph',
    children: [{ type: 'text', literal: text }],
    position: { start: { line: 1, column: 1, offset: 0 }, end: { line: 1, column: 2, offset: 1 } },
  } as unknown as MarkdownNode;
}

const domAvailable = typeof DOMParser !== 'undefined';
/** CI raises the case count (FAST_CHECK_NUM_RUNS) without touching the file. */
const numRuns = Number(process.env.FAST_CHECK_NUM_RUNS ?? 400);
/** 30 s covers the default 400 cases per property; the budget scales with the count. */
// In CI, 1,200 cases took from 23 to 94 s: the machines differ by four times.
const timeoutMs = 60_000 * Math.max(1, numRuns / 400);

const TURN_EVERY = 50;
let casesSinceTurn = 0;

/**
 * Gives the event loop one real turn every TURN_EVERY cases, which keeps the
 * heap flat. jsdom frees a parsed document only in a FinalizationRegistry
 * cleanup, and V8 runs that cleanup as a task, never as a microtask.
 * fast-check gives no turn, so without this each case kept its documents:
 * the heap passed 500 MB at 4000 cases (measured 2026-12-18). The cost per
 * case still grows with the number of cases, for a different reason: see
 * the note on FAST_CHECK_NUM_RUNS in security.yml.
 */
async function turnEventLoop(): Promise<void> {
  casesSinceTurn += 1;
  if (casesSinceTurn < TURN_EVERY) return;
  casesSinceTurn = 0;
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

describe.runIf(domAvailable)('sanitiser invariants under fuzz (onemark-5bw.3)', () => {
  it('markdown-ish documents render inert', { timeout: timeoutMs }, async () => {
    const render = (doc: string): string => renderToSafeHtml(para(doc));
    await fc.assert(
      fc.asyncProperty(markdownDoc, async (doc) => {
        expectInert(render(doc));
        // Sanitising raw HTML through the same profile stays inert too.
        expectInert(sanitiseHtml(doc));
        await turnEventLoop();
      }),
      { numRuns },
    );
  });

  it('html soup sanitises inert', { timeout: timeoutMs }, async () => {
    await fc.assert(
      fc.asyncProperty(htmlSoup, async (soup) => {
        expectInert(sanitiseHtml(soup));
        await turnEventLoop();
      }),
      { numRuns },
    );
  });

  it('byte soup sanitises inert', { timeout: timeoutMs }, async () => {
    await fc.assert(
      fc.asyncProperty(byteSoup, async (soup) => {
        expectInert(sanitiseHtml(soup));
        await turnEventLoop();
      }),
      { numRuns },
    );
  });
});
