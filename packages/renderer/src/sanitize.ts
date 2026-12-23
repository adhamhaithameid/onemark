/**
 * HTML sanitisation (NFR-2).
 *
 * Wraps DOMPurify rather than implementing a sanitiser. That is the same call
 * ADR-0002 made about the parser, applied where being wrong means a
 * vulnerability instead of a wrong pixel: hand-written sanitisers fail on
 * mutation XSS — where a browser re-parses "sanitised" output into something the
 * sanitiser never saw — and on SVG/MathML namespace confusion. DOMPurify is
 * maintained by security researchers with an adversarial test suite; this file
 * should stay a thin, auditable configuration of it.
 *
 * DOMPurify needs a DOM. In the browser that is the page's own `window`; in
 * tests it is jsdom. Nothing here reaches the network.
 */

import createDOMPurify from 'dompurify';

import { isSafeUrl } from './url-policy.js';

/**
 * Elements permitted in output: everything our renderer emits, plus the raw HTML
 * GitHub keeps.
 *
 * **This list is load-bearing and is asserted by `allowlist.test.ts`.** It was
 * previously inert — the config also passed `USE_PROFILES`, which DOMPurify
 * applies *after* `ALLOWED_TAGS` and which overwrites it wholesale. The effect
 * was that DOMPurify's much broader default HTML profile applied instead, so
 * `<audio src>`, `<video src>` and `<track src>` survived and could fetch
 * arbitrary remote URLs — a direct violation of PRD §5.3, which makes remote
 * *images* the sole permitted network use. Do not reintroduce `USE_PROFILES`.
 */
const ALLOWED_TAGS = [
  // structure
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'hr', 'br', 'div', 'section', 'span',
  // lists
  'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  // code
  'pre', 'code', 'kbd', 'samp', 'var',
  // tables
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col',
  // inline
  'a', 'em', 'strong', 'del', 'ins', 'sub', 'sup', 'b', 'i', 'u', 's', 'mark', 'small',
  'abbr', 'q', 'cite', 'time',
  // media — remote images are the sole permitted network use (PRD §5.3).
  // `audio`, `video` and `track` are deliberately absent: each fetches a remote
  // URL, and none is an image. `source` stays only inside `picture`, where it
  // is one: READMEs use it for a light and a dark version (onemark-6gy).
  'img', 'picture', 'source', 'figure', 'figcaption',
  // disclosure, which GitHub supports and READMEs use constantly
  'details', 'summary',
  // task list checkboxes; constrained to disabled checkboxes by a hook below
  'input',
];

const ALLOWED_ATTR = [
  'href', 'src', 'alt', 'title', 'align', 'class', 'id', 'lang', 'dir',
  'colspan', 'rowspan', 'width', 'height', 'start', 'reversed', 'value',
  // task list checkboxes only; `input` is otherwise removed entirely
  'type', 'checked', 'disabled',
  'aria-label', 'aria-hidden', 'aria-describedby', 'role',
  'open',
  // TM-002 (onemark-5bw.6): the renderer marks every link `noopener noreferrer`;
  // the value space is policed by the hook below, so a hostile document cannot
  // ride the name through with an arbitrary value.
  'rel',
  // `source` only; the hook below removes them from every other tag.
  'srcset', 'media', 'sizes',
];

/** What a `source` may carry. `src` is for audio and video, so it is absent. */
const SOURCE_ONLY_ATTR = ['srcset', 'media', 'sizes'];

/**
 * The only `rel` tokens the sanitiser lets an anchor keep (onemark-5bw.6).
 * Each is inert or risk-reducing: `noopener` and `noreferrer` cut the link
 * target's access back into this page, `nofollow`/`external` are crawler hints
 * with no browser behaviour. Anything else, or `rel` on any other tag, is
 * removed — the value space stays closed by construction.
 */
const SAFE_REL_TOKENS = new Set(['noopener', 'noreferrer', 'nofollow', 'external']);

/**
 * Belt to the allowlist's braces.
 *
 * An allowlist already excludes these, so this is redundant by construction —
 * which is the point. If a future edit widens `ALLOWED_TAGS` carelessly, these
 * still do not come back.
 */
const FORBID_TAGS = [
  'script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed',
  'form', 'button', 'textarea', 'select', 'option',
  'base', 'meta', 'link', 'noscript', 'template',
  'svg', 'math', 'title', 'xmp', 'plaintext',
  'audio', 'video', 'track', 'marquee', 'portal',
];

const FORBID_ATTR = [
  'srcdoc', 'formaction', 'action', 'style', 'background', 'ping',
  'download', 'target', 'tabindex', 'loading', 'is', 'name',
];

export interface DomWindow {
  document: unknown;
}

export interface Sanitizer {
  sanitize(html: string): string;
}

/** Attributes that carry a URL, and the policy context each is judged under. */
function urlAttributesOf(element: Element): [name: string, value: string][] {
  const out: [string, string][] = [];
  for (const name of ['href', 'src', 'xlink:href']) {
    const value = element.getAttribute?.(name);
    if (typeof value === 'string') out.push([name, value]);
  }
  return out;
}

/**
 * Builds a sanitiser bound to a DOM.
 *
 * `data-*` attributes are permitted because the footnote markup GitHub emits
 * depends on them (`data-footnotes`, `data-footnote-ref`, ...). They carry no
 * behaviour of their own.
 */
export function createSanitizer(window: DomWindow): Sanitizer {
  // The DOMPurify typings expect a full `Window`; the structural type above is
  // all that is actually touched, and keeps jsdom and the browser interchangeable.
  const purify = createDOMPurify(window as never);

  // `input` exists in the allowlist for one reason: GFM task-list checkboxes.
  // Anything else wearing that tag name is removed rather than left as an
  // interactive control the document never asked for.
  purify.addHook('uponSanitizeElement', (node, data) => {
    if (data.tagName !== 'input') return;
    const element = node as unknown as Element;
    const type = (element.getAttribute?.('type') ?? '').toLowerCase();
    if (type !== 'checkbox') element.parentNode?.removeChild(element);
  });

  purify.addHook('uponSanitizeElement', (node, data) => {
    const parent = node.parentNode;
    if (data.tagName === 'source' && parent?.nodeName.toLowerCase() !== 'picture') parent?.removeChild(node);
  });

  // Every image of a `srcset` must pass the policy of `img src`.
  purify.addHook('afterSanitizeAttributes', (node) => {
    const element = node as unknown as Element;
    if (typeof element.getAttribute !== 'function') return;
    if (element.tagName.toLowerCase() !== 'source') {
      for (const name of SOURCE_ONLY_ATTR) element.removeAttribute(name);
      return;
    }
    element.removeAttribute('src');
    // A URL ends at a space. A size such as `2x` reads as a relative URL.
    const parts = (element.getAttribute('srcset') ?? '').split(/\s+/).map((part) => part.replace(/^,+/, ''));
    if (!parts.every((part) => isSafeUrl(part, 'image'))) element.removeAttribute('srcset');
  });

  /**
   * Applies OneMark's URL policy to *every* URL, however it arrived.
   *
   * The renderer applies the same policy to link and image nodes it builds
   * itself, but raw HTML in the document never passes through that code. Without
   * this hook the two paths disagree: `![x](data:image/svg+xml,...)` was refused
   * while `<img src="data:image/svg+xml,...">` was permitted, because DOMPurify
   * allows `data:` on `img` by default. One policy, both paths.
   */
  purify.addHook('afterSanitizeAttributes', (node) => {
    const element = node as unknown as Element;
    if (typeof element.getAttribute !== 'function') return;

    const tag = element.tagName?.toLowerCase?.() ?? '';
    for (const [name, value] of urlAttributesOf(element)) {
      // `src` is an image source only on `img`; anywhere else it is treated
      // under the stricter link rules.
      const context = name === 'src' && tag === 'img' ? 'image' : 'link';
      if (!isSafeUrl(value, context)) element.removeAttribute(name);
    }
  });

  /**
   * `rel` survives only on an anchor, and only token by token from the closed
   * set above (onemark-5bw.6). Raw HTML in a document reaches the sanitiser
   * directly, so the renderer's own emission is not the only source: a hostile
   * `<a rel="...">` must not smuggle arbitrary values through, and no other
   * element has a rel to protect.
   */
  purify.addHook('afterSanitizeAttributes', (node) => {
    const element = node as unknown as Element;
    if (typeof element.getAttribute !== 'function') return;
    if (element.tagName?.toLowerCase?.() !== 'a') {
      if (element.hasAttribute?.('rel')) element.removeAttribute('rel');
      return;
    }
    const rel = element.getAttribute('rel') ?? '';
    const tokens = rel.toLowerCase().split(/\s+/).filter(Boolean);
    const allSafe = tokens.every((t) => SAFE_REL_TOKENS.has(t));
    if (!allSafe) element.removeAttribute('rel');
  });

  /**
   * Every surviving `<img>` leaves with `referrerpolicy="no-referrer"`
   * (TM-003, onemark-5bw.7). The renderer stamps the attribute on images it
   * emits itself, but raw HTML in the document never passes through that code —
   * a hostile `<img src="https://evil/p.gif">` would otherwise carry the
   * reader's Referer to the attacker's log. Attributes set in this hook run
   * after DOMPurify's attribute pass and are not re-checked, which is why the
   * value cannot be influenced from the document: `referrerpolicy` is not in
   * `ALLOWED_ATTR`, so any supplied value is stripped first and this hook then
   * writes the one fixed value.
   */
  purify.addHook('afterSanitizeAttributes', (node) => {
    const element = node as unknown as Element;
    if (typeof element.getAttribute !== 'function') return;
    if (element.tagName?.toLowerCase?.() === 'img') {
      element.setAttribute('referrerpolicy', 'no-referrer');
    }
  });

  return {
    sanitize(html: string): string {
      // Fail closed: DOMPurify silently returns its input when the DOM lacks
      // what it needs (linkedom reports no support) and is WORSE on hosts that
      // claim support — happy-dom passes script and encoded `javascript:`
      // residues its own parser hides from inspection (found by guard tests,
      // ADR-0022). A partial or quirky DOM must never reach the page as
      // "sanitised" output: refusing to run is the only safe behaviour.
      if (!purify.isSupported) {
        throw new Error(
          'The provided window cannot host the sanitiser (DOMPurify reports no support). ' +
            'Refusing to emit unsanitised HTML: use a complete DOM (browser, jsdom).',
        );
      }
      if ('happyDOM' in (window as unknown as Record<string, unknown>)) {
        throw new Error(
          'happy-dom is not a supported sanitiser host: its parser leaks executable ' +
            'content past DOMPurify (ADR-0022). Use a complete DOM (browser, jsdom).',
        );
      }
      const sanitized = purify.sanitize(html, {
        ALLOWED_TAGS,
        ALLOWED_ATTR,
        FORBID_TAGS,
        FORBID_ATTR,
        ALLOW_DATA_ATTR: true,
        ALLOW_ARIA_ATTR: true,
        // Keep the document's text when an element is dropped: removing a
        // `<form>` should not silently delete the paragraph inside it.
        KEEP_CONTENT: true,
        RETURN_DOM: false,
        RETURN_DOM_FRAGMENT: false,
        WHOLE_DOCUMENT: false,
        // NOTE: `USE_PROFILES` must never be set here. DOMPurify applies it after
        // ALLOWED_TAGS/ALLOWED_ATTR and replaces both, silently disabling the
        // allowlist above. `allowlist.test.ts` fails if that happens again.
      }) as unknown as string;
      // Belt and braces for the half-supported case (happy-dom reports support
      // but passes scripts): re-parse the output with the host's own parser and
      // walk the real DOM — precise, immune to escaped text that merely looks
      // like markup (corpus case: "attribute injection via link title"). The
      // walk covers the whole document, not just <body>: a host with a weak
      // fragment parser can slot residue into <head>.
      if (typeof (window as { DOMParser?: unknown }).DOMParser === 'function') {
        const parsed = new (window as unknown as { DOMParser: new () => { parseFromString(s: string, type: string): { documentElement: { querySelectorAll(s: string): ArrayLike<Element> & Iterable<Element> } } } }).DOMParser().parseFromString(sanitized, 'text/html');
        for (const element of parsed.documentElement.querySelectorAll('*')) {
          const tag = element.tagName?.toLowerCase?.() ?? '';
          if (tag === 'script' || tag === 'iframe' || tag === 'object' || tag === 'embed') {
            throw new Error('Sanitiser invariant violated: forbidden element survived DOMPurify. Refusing to emit.');
          }
          for (const attr of Array.from(element.attributes)) {
            const name = attr.name.toLowerCase();
            if (name.startsWith('on')) {
              throw new Error('Sanitiser invariant violated: inline event handler survived DOMPurify. Refusing to emit.');
            }
            if ((name === 'href' || name === 'src') && /^\s*javascript:/i.test(attr.value)) {
              throw new Error('Sanitiser invariant violated: javascript: URL survived DOMPurify. Refusing to emit.');
            }
          }
        }
      }
      return sanitized;
    },
  };
}

/** Resolves the ambient DOM, as the browser provides it. */
export function defaultWindow(): DomWindow {
  const candidate = (globalThis as { window?: DomWindow }).window;
  if (!candidate?.document) {
    throw new Error(
      'No DOM available to sanitise with. In a browser this is automatic; in Node, ' +
        'run with the jsdom environment or pass a window explicitly.',
    );
  }
  return candidate;
}
