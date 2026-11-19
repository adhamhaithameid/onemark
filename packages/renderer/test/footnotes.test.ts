/**
 * Footnote rendering.
 *
 * The GFM spec has no footnote examples — GitHub added them years after 0.29 —
 * so M4 cannot gate them. The footnote markup therefore targets **GitHub's
 * own shape**, derived from the M5 golden corpus (fidelity/golden/*.html),
 * which arbitrates two footnote documents directly (onemark-7et.3). This
 * supersedes the earlier byte-for-byte contract with comrak's formatter:
 * comrak's `format_html` emits the cmark-gfm shape, so footnote markup is now
 * a recorded present-layer parity item for the Rust render path (ADR-0028).
 *
 * The inert `data-footnote-*` markers GitHub carries are sanitised away and
 * treated as chrome by normalizer rule R30; the attributes compared are the
 * hrefs, ids, classes and ARIA labels asserted here.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import { loadNodeEngine } from '@onemark/engine/node';
import { GFM_OPTIONS } from '@onemark/engine';

import { renderToUnsafeHtml } from '../src/index.js';

let engine: Awaited<ReturnType<typeof loadNodeEngine>>;

/** OneMark's render path: engine → AST → our renderer. */
async function ours(markdown: string): Promise<string> {
  return renderToUnsafeHtml(await engine.parse(markdown, GFM_OPTIONS), { tagfilter: false, urlPolicy: false });
}

beforeAll(async () => {
  engine = await loadNodeEngine();
});

describe('footnotes match GitHub\'s markup', () => {
  it('a single footnote: reference, section, sr-only heading, item, backref', async () => {
    const html = await ours('text[^a]\n\n[^a]: the note\n');
    expect(html).toContain(
      '<sup><a href="#user-content-fn-a" id="user-content-fnref-a" data-footnote-ref aria-describedby="footnote-label">1</a></sup>',
    );
    expect(html).toContain('<section data-footnotes class="footnotes">');
    expect(html).toContain('<h2 id="footnote-label" class="sr-only">Footnotes</h2>');
    expect(html).toContain('<li id="user-content-fn-a">');
    expect(html).toContain(
      '<a href="#user-content-fnref-a" data-footnote-backref aria-label="Back to reference 1" class="data-footnote-backref">↩</a></p>',
    );
  });

  it('numbers references by first-reference order and orders the section the same way', async () => {
    const html = await ours('one[^b] two[^a]\n\n[^a]: second noted\n\n[^b]: first noted\n');
    expect(html).toContain('>1</a></sup>');
    expect(html).toContain('>2</a></sup>');
    expect(html.indexOf('user-content-fn-b">')).toBeLessThan(html.indexOf('user-content-fn-a">'));
    expect(html).toContain('Back to reference 1');
    expect(html).toContain('Back to reference 2');
  });

  it('places the backref inside the last paragraph, on the same line', async () => {
    const html = await ours('text[^a]\n\n[^a]: the note\n');
    expect(html).toContain('the note <a href="#user-content-fnref-a" data-footnote-backref');
    expect(html).toContain('aria-label="Back to reference 1" class="data-footnote-backref">↩</a></p>');
  });

  it('collects definitions into one trailing section regardless of source order', async () => {
    const html = await ours('[^z]: defined first\n\ntext[^z]\n');
    expect(html.indexOf('<section data-footnotes')).toBeGreaterThan(html.indexOf('<p>text'));
  });
});

describe('a known divergence, documented rather than hidden', () => {
  it('emits one backref for a footnote referenced twice, where GitHub emits two', async () => {
    const markdown = 'one[^a] and again[^a]\n\n[^a]: the note\n';
    const mine = await ours(markdown);

    const count = (html: string): number =>
      // Anchor-start form: the class *value* is also `data-footnote-backref`,
      // so a bare substring count would double-count every backref.
      (html.match(/<a [^>]*data-footnote-backref/g) ?? []).length;

    // GitHub emits one backref per reference (-2, -3 suffixed ids); the AST
    // does not carry the per-reference index yet. M5's footnote documents use
    // single references, so the corpus arbitrates everything around this.
    expect(count(mine)).toBe(1);
  });
});
