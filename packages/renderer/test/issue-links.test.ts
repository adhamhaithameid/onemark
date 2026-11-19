/**
 * Issue-link policy (onemark-7et.3): a bare autolinked GitHub issue or pull
 * URL renders with its anchor text shortened to `owner/repo#N`, matching
 * github.com's file-view renderer. The reference is fully determined by the
 * URL itself, so no repository context is needed — unlike a bare `#123`,
 * which stays unlinked text (documented gap, PRD §7).
 *
 * The M5 golden corpus arbitrates one document (zustand-readme) through this
 * path; normalizer rules R17/R22 strip the hovercard chrome GitHub adds.
 *
 * Shortening rides the `urlPolicy` gate: conformance suites (policy off)
 * keep the byte-exact spec output, whose autolink text is the URL itself.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import { loadNodeEngine } from '@onemark/engine/node';
import { GFM_OPTIONS } from '@onemark/engine';

import { renderToUnsafeHtml } from '../src/index.js';

let engine: Awaited<ReturnType<typeof loadNodeEngine>>;

async function ours(markdown: string, urlPolicy: boolean): Promise<string> {
  return renderToUnsafeHtml(await engine.parse(markdown, GFM_OPTIONS), { tagfilter: false, urlPolicy });
}

beforeAll(async () => {
  engine = await loadNodeEngine();
});

describe('bare GitHub issue and pull URLs shorten to owner/repo#N', () => {
  it('an autolinked issue URL keeps its href but shortens its text', async () => {
    const html = await ours('See https://github.com/pmndrs/zustand/issues/163\n', true);
    // With the policy on, every live anchor carries rel (TM-002); the M5
    // normalizer (R7) strips it for comparison against GitHub's goldens.
    expect(html).toContain(
      '<a href="https://github.com/pmndrs/zustand/issues/163" rel="noopener noreferrer">pmndrs/zustand#163</a>',
    );
    expect(html).not.toContain('>https://github.com/pmndrs/zustand/issues/163<');
  });

  it('an autolinked pull URL shortens the same way', async () => {
    const html = await ours('See https://github.com/facebook/react/pull/29091\n', true);
    expect(html).toContain(
      '<a href="https://github.com/facebook/react/pull/29091" rel="noopener noreferrer">facebook/react#29091</a>',
    );
  });

  it('an explicit link keeps its own text', async () => {
    const html = await ours('[my notes](https://github.com/pmndrs/zustand/issues/163)\n', true);
    expect(html).toContain('>my notes</a>');
  });

  it('a non-GitHub or non-issue GitHub URL keeps the URL text', async () => {
    const plain = await ours('See https://example.com/owner/repo/issues/163\n', true);
    expect(plain).toContain('>https://example.com/owner/repo/issues/163</a>');
    const other = await ours('See https://github.com/owner/repo/wiki/page\n', true);
    expect(other).toContain('>https://github.com/owner/repo/wiki/page</a>');
  });

  it('a bare #123 stays text: it needs repository context we deliberately lack', async () => {
    const html = await ours('See #163\n', true);
    expect(html).toContain('<p>See #163</p>');
    expect(html).not.toContain('<a');
  });

  it('with the policy off (conformance), the URL text survives untouched', async () => {
    const html = await ours('See https://github.com/pmndrs/zustand/issues/163\n', false);
    expect(html).toContain('>https://github.com/pmndrs/zustand/issues/163</a>');
  });
});
