/**
 * The preview pipeline. Worker path (perf rungs 1+2, ADR-0019/0022): the
 * worker returns unsafe top-level blocks; this module sanitises them per
 * straddling group (ADR-0023 — sanitiseHtml per group, joined, is exactly
 * what sanitiseBlocks does) and mounts each unit whole, or virtualised above
 * the rung-4 threshold (onemark-7et.2). Inline path (integration tests):
 * parse + renderToUnsafeBlocks with the same mounting. Math hydrates at
 * string level before a unit mounts; mermaid and RTL/bidi hydration run on
 * the mounted pane; `afterRender` re-syncs the frontmatter panel.
 */

import type { MarkdownEngine, MarkdownNode } from '@onemark/engine';
import { GFM_OPTIONS } from '@onemark/engine';
import {
  renderToUnsafeBlocks,
  sanitiseHtml,
  joinBlocks,
  groupStraddlingBlocks,
  hydrateMathInHtml,
  hydrateMermaid,
  collectFenceLanguages,
  type SyntaxHighlighter,
} from '@onemark/renderer';

import {
  intersectionObserverAvailable,
  mountVirtualisedBlocks,
  shouldVirtualise,
  VIRTUALISE_THRESHOLD_BYTES,
  type BlockVirtualiser,
} from '../block-virtualiser.js';
import { hydrateDirection } from '../editing.js';

export interface PreviewRendererParams {
  engine: MarkdownEngine;
  highlighter?: SyntaxHighlighter;
  /** Off-main-thread seam; omitted in the integration tests' inline path. */
  renderHtml?: (source: string, theme: 'light' | 'dark') => Promise<string[]>;
  previewPane: HTMLElement;
  thresholdBytes?: number;
  /** Runs after every render (frontmatter panel re-sync). */
  afterRender?: (source: string) => void;
  /** Runs on each part that mounts: the pane, or one virtualised block. */
  onMounted?: (root: HTMLElement) => void;
}

export interface PreviewRenderer {
  render(source: string): Promise<void>;
  /** The whole document's HTML even when the pane virtualises a window. */
  previewHtml(): string;
  destroy(): void;
}

export function createPreviewRenderer(params: PreviewRendererParams): PreviewRenderer {
  const { engine, highlighter, previewPane } = params;
  const threshold = params.thresholdBytes ?? VIRTUALISE_THRESHOLD_BYTES;
  // Rung 4 (onemark-7et.2): set when the preview virtualises; the DOM then
  // holds a window of blocks while previewHtml() must still serve the whole
  // document (export and the integration contract read it).
  let virtualiser: BlockVirtualiser | undefined;
  // The newest render wins: a slow old one must not cover a newer note.
  let turn = 0;

  /**
   * Sanitised mount units: straddling raw-HTML groups stay atomic, and each
   * unit is the smallest HTML the preview can mount alone.
   */
  function mountUnits(units: string[]): void {
    const total = units.reduce((sum, unit) => sum + unit.length, 0);
    virtualiser?.destroy();
    virtualiser = undefined;
    if (shouldVirtualise(total, threshold) && intersectionObserverAvailable()) {
      virtualiser = mountVirtualisedBlocks(previewPane, units, {
        // Math hydrates at string level just before its unit mounts — the
        // same sanitise-then-hydrate order the whole-document path uses.
        prepare: (unit) => hydrateMathInHtml(unit),
        mounted: (slot) => {
          void hydrateMermaid(slot);
          params.onMounted?.(slot);
        },
      });
      return;
    }
    previewPane.innerHTML = hydrateMathInHtml(joinBlocks(units));
    void hydrateMermaid(previewPane);
  }

  return {
    async render(source: string): Promise<void> {
      const current = ++turn;
      const theme = document.documentElement.dataset['theme'] === 'dark' ? 'dark' : 'light';
      if (params.renderHtml) {
        // Worker path: parse+render+highlight happened off-thread; sanitise
        // the blocks (chunked, linear) and hydrate math here, on the main
        // thread's complete DOM (fail-closed).
        const blocks = await params.renderHtml(source, theme);
        if (current !== turn) return;
        mountUnits(
          groupStraddlingBlocks(blocks).map((group) =>
            sanitiseHtml(joinBlocks(group)),
          ),
        );
      } else {
        const ast: MarkdownNode = await engine.parse(source, GFM_OPTIONS);
        if (highlighter) {
          // Rung 3 loads grammars lazily; the inline path pre-loads the
          // document's fence languages exactly as the worker path does. A
          // failed load degrades that fence to plain escaped code — an
          // enhancement, never a failed render.
          await highlighter.ensureLanguages(collectFenceLanguages(ast)).catch(() => {});
        }
        if (current !== turn) return;
        // The unsafe-blocks path mirrors renderToSafeHtml's forced options;
        // the sanitise+hydrate happens in mountUnits, per block above the
        // threshold and whole-document below it.
        const unsafeBlocks = renderToUnsafeBlocks(ast, {
          ...(highlighter ? { highlighter, theme } : {}),
          urlPolicy: true,
          headingAnchors: true,
          softBreakAsBr: true,
        });
        mountUnits(
          groupStraddlingBlocks(unsafeBlocks).map((group) => sanitiseHtml(joinBlocks(group))),
        );
      }
      await hydrateMermaid(previewPane);
      if (current !== turn) return;
      // RTL/bidi (onemark-76u.8): app-level hydration on the rendered DOM —
      // the renderer's output stays byte-exact for the fidelity gates.
      hydrateDirection(previewPane);
      if (!virtualiser) params.onMounted?.(previewPane);
      params.afterRender?.(source);
    },

    previewHtml(): string {
      // Virtualised panes hold a window of the document, not the document;
      // the contract promises the document (export, integration tests).
      return virtualiser ? virtualiser.fullHtml : previewPane.innerHTML;
    },

    destroy(): void {
      virtualiser?.destroy();
      virtualiser = undefined;
    },
  };
}
