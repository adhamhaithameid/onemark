/// <reference lib='webworker' />
/**
 * Render worker (task 1.19 + perf ladder rungs 1 and 3, ADR-0019/0022/0024):
 * comrak AND the render+highlight pass never run on the UI thread.
 *
 * The worker owns the WASM engine, the Shiki adapter and the string renderer.
 * It answers two messages:
 *   `{ id, source }`                    → `{ id, ast }`      (parse only)
 *   `{ id, source, render: { theme } }` → `{ id, blocks }`   (render unsafe blocks)
 *
 * Deliberately NOT here: sanitisation. DOMPurify needs a complete DOM and
 * fails closed on shims (ADR-0022) — the main thread sanitises with its real
 * DOM through `sanitiseBlocks` + `hydrateMathInHtml`. What crosses the
 * boundary is rendered-but-unsanitised top-level blocks, exactly the strings
 * `renderToSafeHtml` sanitises internally, with the same forced safe-path
 * options.
 *
 * Rung 3: the highlighter initialises on the first render request, not at
 * worker startup — parse-only requests never pay for it — and only the
 * grammars a document actually uses load, via `ensureLanguages`, before the
 * render pass. Highlighting stays an enhancement: if a grammar fails to
 * load, the fence falls back to plain escaped code.
 */

import { loadWebEngine, GFM_OPTIONS } from '@onemark/engine';
import type { MarkdownNode } from '@onemark/engine';
import { renderToUnsafeBlocks, createSyntaxHighlighter, type SyntaxHighlighter } from '@onemark/renderer';

const engine = await loadWebEngine();

let highlighterPromise: Promise<SyntaxHighlighter> | null = null;
const getHighlighter = (): Promise<SyntaxHighlighter> =>
  (highlighterPromise ??= createSyntaxHighlighter());

/** Every fence language the document uses, so grammars load once, up front. */
function collectLanguages(node: MarkdownNode, into: Set<string>): void {
  const attrs = node.attrs as Record<string, unknown> | undefined;
  const lang = attrs?.['lang'];
  if (node.type === 'code_block' && typeof lang === 'string' && lang) into.add(lang);
  for (const child of node.children ?? []) collectLanguages(child, into);
}

self.onmessage = async (
  event: MessageEvent<{ id: number; source: string; render?: { theme: 'light' | 'dark' } }>,
): Promise<void> => {
  const { id, source, render } = event.data;
  try {
    const ast = await engine.parse(source, GFM_OPTIONS);
    if (!render) {
      self.postMessage({ id, ast });
      return;
    }
    const highlighter = await getHighlighter();
    // Highlighting is an enhancement: an unloaded or failed grammar degrades
    // that fence to plain escaped code, never to a failed render.
    const languages = new Set<string>();
    collectLanguages(ast, languages);
    await highlighter.ensureLanguages(languages).catch(() => {});
    const blocks = renderToUnsafeBlocks(ast, {
      // The exact forced options renderToSafeHtml applies before sanitising —
      // the main thread's sanitiser expects this shape.
      urlPolicy: true,
      headingAnchors: true,
      softBreakAsBr: true,
      highlighter,
      theme: render.theme,
    });
    self.postMessage({ id, blocks });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
