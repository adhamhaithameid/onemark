/**
 * The preview pipeline. The worker (or, in tests, this thread) renders the
 * note to unsafe HTML blocks. This module sanitises them, typesets the math
 * and puts them on the page: all of a small note, or the visible chunks of a
 * big one (`block-virtualiser.ts`).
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
import type { FindPart } from '../find-text.js';
import { hydrateDirection } from '../editing.js';
import { applyPictureTheme } from '../note-preview.js';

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
  onMounted?: (root: HTMLElement) => void | Promise<void>;
}

export interface PreviewRenderer {
  render(source: string): Promise<void>;
  /** A part of a note outside the pane, with the same safety and the same look. */
  drawBlock(source: string, mounted?: (root: HTMLElement) => void | Promise<void>): Promise<HTMLElement>;
  /** The whole document's HTML even when the pane virtualises a window. */
  previewHtml(): string;
  /** The note in parts, for a search. */
  findParts(): FindPart[];
  destroy(): void;
}

/** Text of the first render of a big note: a few screens. */
const LEADING_CHARS = 20_000;

/** The start of a note, cut at an empty line outside a code fence. */
export function leadingPart(source: string): string | undefined {
  for (let end = source.lastIndexOf('\n\n', LEADING_CHARS); end > 0; end = source.lastIndexOf('\n\n', end - 1)) {
    const part = source.slice(0, end + 1);
    const fences = part.match(/^ {0,3}(?:```|~~~)/gm)?.length ?? 0;
    if (fences % 2 === 0) return part;
  }
  return undefined;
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

  const currentTheme = (): 'light' | 'dark' => (document.documentElement.dataset['theme'] === 'dark' ? 'dark' : 'light');

  /** Sanitise, then typeset math: nothing else may enter the page. */
  const makeSafe = (unsafe: string): string => hydrateMathInHtml(sanitiseHtml(unsafe));

  /**
   * One block. When the browser cannot handle it (Safari gives up on 10,000
   * nested quotes) it shows as plain text, so the rest stays readable.
   */
  const blockOrText = (unsafe: string): string => {
    try {
      return makeSafe(unsafe);
    } catch (error) {
      console.warn('OneMark: a block shows as plain text', error);
      const pre = document.createElement('pre');
      pre.textContent = unsafe.replace(/<[^>]*>/g, '').trim();
      return pre.outerHTML;
    }
  };

  /** Many blocks at once, which is faster; one by one when one of them fails. */
  const chunkToHtml = (blocks: readonly string[]): string => {
    try {
      return makeSafe(joinBlocks([...blocks]));
    } catch {
      return joinBlocks(blocks.map(blockOrText));
    }
  };

  function mount(blocks: string[], theme: 'light' | 'dark'): void {
    const units = groupStraddlingBlocks(blocks).map(joinBlocks);
    const total = units.reduce((sum, unit) => sum + unit.length, 0);
    virtualiser?.destroy();
    virtualiser = undefined;
    if (shouldVirtualise(total, threshold) && intersectionObserverAvailable()) {
      virtualiser = mountVirtualisedBlocks(previewPane, units, {
        render: chunkToHtml,
        mounted: (slot) => {
          applyPictureTheme(slot, theme);
          void hydrateMermaid(slot);
          hydrateDirection(slot);
          void params.onMounted?.(slot);
        },
      });
      return;
    }
    // One unit at a time: the sanitiser's cost grows faster than its input.
    previewPane.innerHTML = joinBlocks(units.map(blockOrText));
    // Now, before the browser picks an image: a wrong pick would flash.
    applyPictureTheme(previewPane, theme);
  }

  /** The blocks, or the plain source: a note that cannot render must still open. */
  async function blocksOrSource(source: string, theme: 'light' | 'dark'): Promise<string[]> {
    try {
      return await blocksOf(source, theme);
    } catch (error) {
      console.warn('OneMark: the note shows as plain text', error);
      const pre = document.createElement('pre');
      pre.textContent = source;
      return [pre.outerHTML];
    }
  }

  async function blocksOf(source: string, theme: 'light' | 'dark'): Promise<string[]> {
    if (params.renderHtml) return params.renderHtml(source, theme);
    const ast: MarkdownNode = await engine.parse(source, GFM_OPTIONS);
    // A grammar that fails to load leaves plain code, never a failed render.
    if (highlighter) await highlighter.ensureLanguages(collectFenceLanguages(ast)).catch(() => {});
    return renderToUnsafeBlocks(ast, {
      ...(highlighter ? { highlighter, theme } : {}),
      urlPolicy: true,
      headingAnchors: true,
      softBreakAsBr: true,
    });
  }

  return {
    async render(source: string): Promise<void> {
      const current = ++turn;
      const theme = currentTheme();
      // A big note shows its start at once; the rest follows.
      const start = params.renderHtml && source.length > threshold ? leadingPart(source) : undefined;
      if (start !== undefined) {
        const blocks = await blocksOrSource(start, theme);
        if (current !== turn) return;
        mount(blocks, theme);
      }
      const blocks = await blocksOrSource(source, theme);
      if (current !== turn) return;
      const scrollTop = previewPane.scrollTop;
      mount(blocks, theme);
      if (start !== undefined) previewPane.scrollTop = scrollTop;
      if (!virtualiser) {
        await hydrateMermaid(previewPane);
        if (current !== turn) return;
        hydrateDirection(previewPane);
        void params.onMounted?.(previewPane);
      }
      params.afterRender?.(source);
    },

    async drawBlock(source, mounted = params.onMounted): Promise<HTMLElement> {
      const theme = currentTheme();
      const box = document.createElement('div');
      box.innerHTML = joinBlocks((await blocksOf(source, theme)).map(blockOrText));
      applyPictureTheme(box, theme);
      await hydrateMermaid(box);
      hydrateDirection(box);
      await mounted?.(box);
      return box;
    },

    previewHtml(): string {
      // Virtualised panes hold a window of the document, not the document;
      // the contract promises the document (export, integration tests).
      return virtualiser ? virtualiser.fullHtml() : previewPane.innerHTML;
    },

    findParts: () =>
      virtualiser?.parts() ?? [{ element: () => previewPane, inert: () => previewPane, reveal: () => previewPane }],

    destroy(): void {
      virtualiser?.destroy();
      virtualiser = undefined;
    },
  };
}
