/// <reference lib='webworker' />
/**
 * Render worker (task 1.19 + perf ladder rungs 1 and 3, ADR-0019/0022/0024):
 * comrak AND the render+highlight pass never run on the UI thread.
 *
 * The worker owns the WASM engine, the Shiki adapter and the string renderer.
 * It answers three messages:
 *   `{ id, source }`                    → `{ id, ast }`      (parse only)
 *   `{ id, source, render: { theme } }` → `{ id, blocks }`   (render unsafe blocks)
 *   `{ id, index }`                     → `{ id, answer }`   (note index request)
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

import { loadWebEngine, loadWebNoteLibrary, GFM_OPTIONS } from '@onemark/engine';
import { renderToUnsafeBlocks, createSyntaxHighlighter, collectFenceLanguages, type SyntaxHighlighter } from '@onemark/renderer';

// Not a top-level await: messages that arrive before `onmessage` is set are
// lost. Each message waits for the engine instead, in order.
const ready = loadWebEngine().then(async (engine) => ({ engine, library: await loadWebNoteLibrary() }));

let highlighterPromise: Promise<SyntaxHighlighter> | null = null;
const getHighlighter = (): Promise<SyntaxHighlighter> =>
  (highlighterPromise ??= createSyntaxHighlighter());

self.onmessage = async (
  event: MessageEvent<{ id: number; source: string; render?: { theme: 'light' | 'dark' }; index?: string }>,
): Promise<void> => {
  const { id, source, render, index } = event.data;
  try {
    const { engine, library } = await ready;
    if (index !== undefined) {
      self.postMessage({ id, answer: library.handle(index) });
      return;
    }
    const ast = await engine.parse(source, GFM_OPTIONS);
    if (!render) {
      self.postMessage({ id, ast });
      return;
    }
    const highlighter = await getHighlighter();
    // Highlighting is an enhancement: an unloaded or failed grammar degrades
    // that fence to plain escaped code, never to a failed render.
    await highlighter.ensureLanguages(collectFenceLanguages(ast)).catch(() => {});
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
