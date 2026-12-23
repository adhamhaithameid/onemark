/**
 * The shipping render path: AST in, sanitised HTML out.
 *
 * `renderToUnsafeHtml` exists for the conformance suites, which must compare
 * against CommonMark and GFM reference output *before* sanitisation — the specs
 * expect raw `<script>` to survive, because they are specifying a parser, not a
 * viewer. **Application code should call this function and never that one.**
 */

import katex from 'katex';

import type { MarkdownNode } from '@onemark/engine';

import { renderToUnsafeBlocks, joinBlocks, type RenderOptions } from './html.js';
import { createSanitizer, defaultWindow, type DomWindow, type Sanitizer } from './sanitize.js';

/**
 * Options for the safe path.
 *
 * `urlPolicy` is deliberately **not** accepted. It is a security control, and an
 * option that can switch it off turns the safe path into the unsafe one at a
 * call site far from this file — the kind of misuse a type should make
 * impossible rather than merely discourage. `tagfilter` remains configurable
 * because it is a GFM conformance behaviour, not a security boundary.
 */
export interface SafeRenderOptions extends Omit<Partial<RenderOptions>, 'urlPolicy'> {
  /** DOM to sanitise against. Defaults to the ambient `window` in a browser. */
  window?: DomWindow;
}

// One sanitiser per DOM. Building it per render is pure waste, and a WeakMap
// means a discarded window does not keep its sanitiser alive.
const sanitizers = new WeakMap<object, Sanitizer>();

function sanitizerFor(window: DomWindow): Sanitizer {
  const key = window as unknown as object;
  let sanitizer = sanitizers.get(key);
  if (!sanitizer) {
    sanitizer = createSanitizer(window);
    sanitizers.set(key, sanitizer);
  }
  return sanitizer;
}

/** Inverse of the five entities `escapeHtml` produces, for placeholder payloads. */
function unescapeText(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

const MATH_PLACEHOLDER = /<span class="onemark-math( onemark-math-display)?">([\s\S]*?)<\/span>/g;

/**
 * Replaces math placeholders with KaTeX output.
 *
 * This runs **after** the sanitiser on purpose. KaTeX's correct layout needs
 * inline styles and MathML, which the allowlist rightly forbids for document
 * content; what is hydrated here is not document content but program output
 * from our own bundled KaTeX (`trust: false`, `throwOnError: false`), generated
 * from LaTeX that already passed through the sanitiser as inert text.
 */
function hydrateMath(html: string): string {
  return html.replace(MATH_PLACEHOLDER, (_match, displayClass: string | undefined, body: string) => {
    const latex = unescapeText(body);
    try {
      return katex.renderToString(latex, {
        displayMode: displayClass !== undefined,
        // MathML only: every webview draws it without a stylesheet or fonts.
        // KaTeX's HTML copy needs both; without them each formula shows twice.
        output: 'mathml',
        throwOnError: false,
        strict: false,
        trust: false,
      });
    } catch {
      // Unrenderable LaTeX degrades to the literal source, visibly.
      return `<code class="onemark-math-error">${body}</code>`;
    }
  });
}

export function renderToSafeHtml(root: MarkdownNode, options: SafeRenderOptions = {}): string {
  const { window, ...renderOptions } = options;
  // Forced, not defaulted: a caller casting past the type still gets the policy.
  // `headingAnchors` and `softBreakAsBr` are likewise viewer behaviours —
  // GitHub .md rendering — on unless explicitly off.
  const blocks = renderToUnsafeBlocks(root, {
    ...renderOptions,
    urlPolicy: true,
    headingAnchors: renderOptions.headingAnchors ?? true,
    softBreakAsBr: renderOptions.softBreakAsBr ?? true,
  });
  // Perf ladder rung 2 (ADR-0019/0022): sanitise per top-level block, with
  // straddling raw-HTML spans grouped so output stays byte-identical to
  // whole-string sanitisation (and to GitHub) — see sanitiseBlocks.
  return hydrateMath(sanitiseBlocks(blocks, window ? { window } : {}));
}

/**
 * Sanitises a rendered-HTML string against the allowlist. Exposed as its own
 * step so the render worker path can compose it: the worker renders and
 * highlights (no DOM needed), the main thread sanitises on its complete DOM
 * (ADR-0022 — the sanitiser refuses partial DOMs, fail-closed).
 */
export function sanitiseHtml(html: string, options: { window?: DomWindow } = {}): string {
  const sanitized = sanitizerFor(options.window ?? defaultWindow()).sanitize(html);
  // GitHub's pipeline strips C0 control characters (except tab/newline, which
  // are structural in HTML); they render as nothing or as replacement glyphs.
  return sanitized.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

/**
 * Chunked sanitisation: sanitises per group of consecutive blocks (linear
 * cost in document size) and reassembles with the renderer's block discipline.
 *
 * Blocks are not sanitised fully independently: CommonMark allows raw HTML to
 * open in one top-level block and close in a later one (spec examples 148,
 * 152 and 155 are exactly this shape). One DOMPurify call per block would
 * close each fragment early and move the straddled content outside — a real
 * divergence from GitHub, whose HTML parser sees the whole document. So the
 * blocks are first grouped: a group ends only where the running raw-HTML tag
 * stack is empty, and each group is sanitised as one string. Balanced
 * documents (the overwhelming majority) still sanitise one DOMPurify call per
 * block; only straddling spans pay a multi-block call.
 *
 * Byte-equivalence with whole-string sanitisation is tested across the ENTIRE
 * CommonMark and GFM corpora in test/chunked.test.ts.
 */
export function sanitiseBlocks(blocks: string[], options: { window?: DomWindow } = {}): string {
  const groups = groupStraddlingBlocks(blocks);
  return joinBlocks(groups.map((group) => sanitiseHtml(joinBlocks(group), options)));
}

const HTML_TAG = /<\/?([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/g;
const HTML_COMMENT = /<!--[\s\S]*?-->/g;
const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

/**
 * Applies one block's raw tags to the running open-tag stack. Only well-formed
 * starts and ends move the stack: void elements and self-closing tags are
 * inert, and an end tag closes the nearest matching open element, mirroring
 * how an HTML parser rescues misnesting. Comments are stripped first so a
 * literal `<div>` inside one cannot fake structure (the renderer escapes code
 * spans and fences, so text that only looks like tags never reaches here).
 */
function applyTags(stack: string[], block: string): string[] {
  const next = [...stack];
  const withoutComments = block.replace(HTML_COMMENT, '');
  for (const match of withoutComments.matchAll(HTML_TAG)) {
    const tagName = match[1];
    if (!tagName) continue;
    const name = tagName.toLowerCase();
    if (VOID_ELEMENTS.has(name) || match[0].endsWith('/>')) continue;
    if (match[0][1] === '/') {
      const open = next.lastIndexOf(name);
      if (open !== -1) next.length = open;
    } else {
      next.push(name);
    }
  }
  return next;
}

/**
 * True when a block carries no live content — only HTML comments and
 * whitespace. DOMPurify strips comments outright, and the whitespace around
 * a removed comment serialises differently depending on the parse context
 * (a whitespace text node directly after a fragment-leading comment is
 * swallowed), so such blocks must never start a group: they are pulled into
 * the previous group, or carried forward into the next one when no previous
 * group exists.
 */
function isContentless(block: string): boolean {
  return block.replace(HTML_COMMENT, '').trim().length === 0;
}

/**
 * Partitions consecutive blocks so that no group's raw HTML is left open at
 * its end: a group closes exactly where the running tag stack empties. A
 * contentless block neither closes nor starts a group: it stays open for
 * what follows, and pass two pulls a leading contentless run back into the
 * previous group. The common case is one block per group; a straddling span
 * becomes one group.
 */
export function groupStraddlingBlocks(blocks: string[]): string[][] {
  const groups: string[][] = [];
  let current: string[] = [];
  let stack: string[] = [];
  for (const block of blocks) {
    current.push(block);
    stack = applyTags(stack, block);
    if (stack.length === 0 && !isContentless(block)) {
      groups.push(current);
      current = [];
    }
  }
  if (current.length > 0) groups.push(current);

  for (let i = 1; i < groups.length; i += 1) {
    const group = groups[i];
    const previous = groups[i - 1];
    if (!group || !previous) continue;
    for (;;) {
      const head = group[0];
      if (head === undefined || !isContentless(head)) break;
      group.shift();
      previous.push(head);
    }
  }
  return groups.filter((group) => group.length > 0);
}

/**
 * Hydrates math placeholders with KaTeX output. Runs **after** sanitisation;
 * string-level, so it works on either side of the worker boundary.
 */
export function hydrateMathInHtml(html: string): string {
  return hydrateMath(html);
}
