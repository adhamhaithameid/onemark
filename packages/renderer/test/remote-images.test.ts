// @vitest-environment jsdom
/**
 * Remote image policy (TM-003, onemark-5bw.7).
 *
 * PRD §5.3 permits remote images as the one network use, so a hostile document
 * can ping a tracker with the reader's IP and Referer. Two controls close the
 * leak without closing the feature:
 *
 * 1. every `<img>` the renderer or sanitiser emits carries
 *    `referrerpolicy="no-referrer"` — the destination learns nothing about
 *    where the reader came from;
 * 2. `remoteImages: 'block'` drops the `src` of http/https images (alt text
 *    survives, exactly as the URL policy refuses a scheme) — the setting an
 *    untrusted-folder mode can turn on. The default stays `'allow'` until the
 *    author decides Q-C (threat model §12).
 *
 * The raw path keeps GitHub byte-exactness: no attribute appears when the URL
 * policy is off, because the specs know no `referrerpolicy`.
 */

import { describe, expect, it } from 'vitest';

import { isRemoteUrl, renderToUnsafeHtml, renderToSafeHtml, sanitiseHtml } from '../src/index.js';
import type { MarkdownNode } from '@onemark/engine';

function imageNode(url: string): MarkdownNode {
  return {
    type: 'image',
    attrs: { url },
    children: [{ type: 'text', literal: 'alt text' }],
    position: { start: { line: 1, column: 1, offset: 0 }, end: { line: 1, column: 2, offset: 1 } },
  } as unknown as MarkdownNode;
}

function doc(node: MarkdownNode): MarkdownNode {
  return { type: 'document', children: [node], position: node.position } as unknown as MarkdownNode;
}

describe('isRemoteUrl (TM-003)', () => {
  it('names http and https remote, after normalisation', () => {
    expect(isRemoteUrl('https://example.com/i.png')).toBe(true);
    expect(isRemoteUrl('HTTP://example.com/i.png')).toBe(true);
    expect(isRemoteUrl('hTtPs://example.com/i.png')).toBe(true);
    expect(isRemoteUrl(' \u0007https://example.com/i.png')).toBe(true);
  });

  it('names everything that is not http(s) not remote', () => {
    expect(isRemoteUrl('data:image/png;base64,AAAA')).toBe(false);
    expect(isRemoteUrl('images/local.png')).toBe(false);
    expect(isRemoteUrl('/rooted.png')).toBe(false);
    expect(isRemoteUrl('#fragment')).toBe(false);
    expect(isRemoteUrl('mailto:a@b.example')).toBe(false);
    expect(isRemoteUrl('javascript:alert(1)')).toBe(false);
  });
});

describe('renderer image emission (TM-003)', () => {
  it('marks emitted images referrerpolicy=no-referrer when the URL policy is on', () => {
    const html = renderToUnsafeHtml(doc(imageNode('https://example.com/i.png')));
    expect(html).toContain('<img');
    expect(html).toContain('referrerpolicy="no-referrer"');
    expect(html).toContain('src="https://example.com/i.png"');
  });

  it('emits no referrerpolicy with the URL policy off (conformance stays byte-exact)', () => {
    const html = renderToUnsafeHtml(doc(imageNode('https://example.com/i.png')), {
      urlPolicy: false,
    });
    expect(html).toContain('<img');
    expect(html).not.toContain('referrerpolicy');
  });

  it('keeps remote images by default (Q-C is still open)', () => {
    const html = renderToUnsafeHtml(doc(imageNode('https://example.com/i.png')));
    expect(html).toContain('src="https://example.com/i.png"');
  });

  it('remoteImages=block drops the src of http/https images and keeps the alt', () => {
    const html = renderToUnsafeHtml(doc(imageNode('https://example.com/i.png')), {
      remoteImages: 'block',
    });
    expect(html).toContain('<img');
    expect(html).not.toContain('src=');
    expect(html).toContain('alt="alt text"');
  });

  it('remoteImages=block keeps data: images (they are not remote)', () => {
    const url = 'data:image/png;base64,iVBORw0KGgo=';
    const html = renderToUnsafeHtml(doc(imageNode(url)), { remoteImages: 'block' });
    expect(html).toContain(`src="${url}"`);
  });

  it('remoteImages=block keeps relative and rooted images', () => {
    for (const url of ['images/local.png', '/rooted.png']) {
      const html = renderToUnsafeHtml(doc(imageNode(url)), { remoteImages: 'block' });
      expect(html).toContain(`src="${url}"`);
    }
  });

  it('the safe path passes remoteImages through and keeps no-referrer', () => {
    const html = renderToSafeHtml(doc(imageNode('https://example.com/i.png')), {
      remoteImages: 'block',
    });
    expect(html).toContain('<img');
    expect(html).not.toContain('src=');
    expect(html).toContain('alt="alt text"');
    expect(html).toContain('referrerpolicy="no-referrer"');
  });
});

describe('sanitiser image hardening (TM-003)', () => {
  it('every surviving img leaves the sanitiser with referrerpolicy=no-referrer', () => {
    const out = sanitiseHtml('<img src="https://evil.example/pixel.gif?id=1" alt="x">');
    expect(out).toContain('<img');
    expect(out).toContain('referrerpolicy="no-referrer"');
  });

  it('a document-supplied referrerpolicy cannot ride through with another value', () => {
    const out = sanitiseHtml('<img src="https://evil.example/p.gif" referrerpolicy="unsafe-url">');
    expect(out).toContain('referrerpolicy="no-referrer"');
    expect(out).not.toContain('unsafe-url');
  });
});
