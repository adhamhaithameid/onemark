/**
 * The workspace: split view (task 1.15), debounced live preview, save to the
 * recent-files store (1.17), theme application (1.18) and proportional scroll
 * sync (1.16).
 *
 * Framework-free on purpose — CodeMirror 6 plus a few DOM calls is the whole
 * UI. Everything here runs against injected dependencies so the integration
 * suite drives it under jsdom with the real engine and renderer.
 */

import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';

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
import type { DocumentRef, StorageProvider } from '@onemark/storage';

import { applyTheme, type ThemeChoice } from './theme.js';
import { attachPreviewLinkPolicy } from './link-policy.js';
import {
  intersectionObserverAvailable,
  mountVirtualisedBlocks,
  shouldVirtualise,
  VIRTUALISE_THRESHOLD_BYTES,
  type BlockVirtualiser,
} from './block-virtualiser.js';

export interface WorkspaceOptions {
  engine: MarkdownEngine;
  container: HTMLElement;
  storage?: StorageProvider;
  highlighter?: SyntaxHighlighter;
  /**
   * Off-main-thread render seam (perf ladder rungs 1+2, ADR-0019/0022): given
   * a source and the resolved theme, return rendered-but-UNSANITISED
   * top-level blocks from the worker. The workspace sanitises the blocks
   * (chunked, linear) and hydrates math on the main thread — the sanitiser
   * demands a complete DOM and fails closed (ADR-0022). When omitted,
   * rendering happens inline (the integration tests' path).
   */
  renderHtml?: (source: string, theme: 'light' | 'dark') => Promise<string[]>;
  /** Tests pass 0 to skip debounce waits. Default 150 ms (task 1.15). */
  debounceMs?: number;
  prefersDark?: boolean;
  /**
   * Preview HTML bytes above which the pane virtualises (perf ladder rung 4,
   * onemark-7et.2). Default {@linkcode VIRTUALISE_THRESHOLD_BYTES}; tests
   * inject a small value to exercise the path without a huge document.
   */
  virtualiseThresholdBytes?: number;
}

export interface Workspace {
  openDocument(ref: DocumentRef): Promise<void>;
  setDocumentText(text: string): void;
  save(): Promise<DocumentRef | undefined>;
  setTheme(choice: ThemeChoice): void;
  currentRef(): DocumentRef | undefined;
  isDirty(): boolean;
  previewHtml(): string;
  destroy(): void;
}

const EDITOR_PANE_CLASS = 'onemark-editor-pane';
const PREVIEW_PANE_CLASS = 'onemark-preview-pane';

export function createWorkspace(options: WorkspaceOptions): Workspace {
  const { engine, container, highlighter } = options;
  const storage: StorageProvider | undefined = options.storage;
  const debounceMs = options.debounceMs ?? 150;

  container.classList.add('onemark-workspace');
  const editorPane = document.createElement('div');
  editorPane.className = EDITOR_PANE_CLASS;
  const previewPane = document.createElement('div');
  previewPane.className = `${PREVIEW_PANE_CLASS} markdown-body`;
  container.append(editorPane, previewPane);

  // TM-002 (onemark-5bw.6): links in the preview never navigate this webview.
  // The policy is delegated from the pane itself, so it covers every render
  // and every anchor (renderer-emitted or raw HTML) without re-binding.
  const unbindLinks = attachPreviewLinkPolicy(previewPane);

  let current: DocumentRef | undefined;
  let dirty = false;
  // Rung 4 (onemark-7et.2): set when the preview virtualises; the DOM then
  // holds a window of blocks while previewHtml() must still serve the whole
  // document (export and the integration contract read it).
  let virtualiser: BlockVirtualiser | undefined;
  const virtualiseThreshold = options.virtualiseThresholdBytes ?? VIRTUALISE_THRESHOLD_BYTES;

  /**
   * Sanitised mount units: straddling raw-HTML groups stay atomic (ADR-0023 —
   * sanitiseHtml per group, joined, is exactly what sanitiseBlocks does), and
   * each unit is the smallest HTML the preview can mount alone.
   */
  function sanitiseUnits(unsafeBlocks: string[]): string[] {
    return groupStraddlingBlocks(unsafeBlocks).map((group) => sanitiseHtml(joinBlocks(group)));
  }

  function mountUnits(units: string[]): void {
    const total = units.reduce((sum, unit) => sum + unit.length, 0);
    virtualiser?.destroy();
    virtualiser = undefined;
    if (shouldVirtualise(total, virtualiseThreshold) && intersectionObserverAvailable()) {
      virtualiser = mountVirtualisedBlocks(previewPane, units, {
        // Math hydrates at string level just before its unit mounts — the
        // same sanitise-then-hydrate order the whole-document path uses.
        prepare: (unit) => hydrateMathInHtml(unit),
        mounted: (slot) => {
          void hydrateMermaid(slot);
        },
      });
      return;
    }
    previewPane.innerHTML = hydrateMathInHtml(joinBlocks(units));
    void hydrateMermaid(previewPane);
  }

  async function renderPreview(source: string): Promise<void> {
    const theme = document.documentElement.dataset['theme'] === 'dark' ? 'dark' : 'light';
    if (options.renderHtml) {
      // Worker path: parse+render+highlight happened off-thread; sanitise the
      // blocks (chunked, linear) and hydrate math here, on the main thread's
      // complete DOM (fail-closed).
      mountUnits(sanitiseUnits(await options.renderHtml(source, theme)));
    } else {
      const ast: MarkdownNode = await engine.parse(source, GFM_OPTIONS);
      if (highlighter) {
        // Rung 3 loads grammars lazily; the inline path pre-loads the
        // document's fence languages exactly as the worker path does. A
        // failed load degrades that fence to plain escaped code — an
        // enhancement, never a failed render.
        await highlighter.ensureLanguages(collectFenceLanguages(ast)).catch(() => {});
      }
      // The unsafe-blocks path mirrors renderToSafeHtml's forced options; the
      // sanitise+hydrate happens in mountUnits, per block above the threshold
      // and whole-document below it.
      const unsafeBlocks = renderToUnsafeBlocks(ast, {
        ...(highlighter ? { highlighter, theme } : {}),
        urlPolicy: true,
        headingAnchors: true,
        softBreakAsBr: true,
      });
      mountUnits(sanitiseUnits(unsafeBlocks));
    }
  }

  const editorView = new EditorView({
    parent: editorPane,
    doc: '',
    extensions: [
      lineNumbers(),
      highlightActiveLine(),
      history(),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      markdown({ base: markdownLanguage }),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged) return;
        dirty = true;
        scheduleRender(update.state.doc.toString());
      }),
    ],
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  let rendering: Promise<void> = Promise.resolve();
  function scheduleRender(source: string): void {
    if (timer !== undefined) clearTimeout(timer);
    if (debounceMs === 0) {
      rendering = rendering.then(() => renderPreview(source)).catch(() => {});
      return;
    }
    timer = setTimeout(() => {
      rendering = rendering.then(() => renderPreview(source)).catch(() => {});
    }, debounceMs);
  }

  // Proportional scroll sync (task 1.16). The AST carries exact positions for
  // a future precise mapping; v1 keeps panes aligned by scroll fraction.
  function bindScrollSync(from: HTMLElement, to: HTMLElement): () => void {
    const handler = (): void => {
      const fromMax = from.scrollHeight - from.clientHeight;
      const toMax = to.scrollHeight - to.clientHeight;
      if (fromMax <= 0 || toMax <= 0) return;
      to.scrollTop = (from.scrollTop / fromMax) * toMax;
    };
    from.addEventListener('scroll', handler, { passive: true });
    return () => from.removeEventListener('scroll', handler);
  }
  const unbindScroll = bindScrollSync(editorPane, previewPane);

  const workspace: Workspace = {
    async openDocument(ref: DocumentRef): Promise<void> {
      if (!storage) throw new Error('no storage attached');
      const content = await storage.read(ref);
      editorView.dispatch({
        changes: { from: 0, to: editorView.state.doc.length, insert: content },
      });
      current = ref;
      dirty = false;
      await renderPreview(content);
    },

    setDocumentText(text: string): void {
      editorView.dispatch({
        changes: { from: 0, to: editorView.state.doc.length, insert: text },
      });
    },

    async save(): Promise<DocumentRef | undefined> {
      if (!storage || !current) return undefined;
      const content = editorView.state.doc.toString();
      const { ref } = await storage.put({ name: current.name ?? current.id, content });
      current = ref;
      dirty = false;
      return ref;
    },

    setTheme(choice: ThemeChoice): void {
      applyTheme(document, choice, options.prefersDark ?? false);
      // Token colours are rendered into the spans at render time, so the
      // preview must re-render for existing code blocks to switch themes.
      const source = editorView.state.doc.toString();
      if (source.length > 0) void renderPreview(source);
    },

    currentRef(): DocumentRef | undefined {
      return current;
    },

    isDirty(): boolean {
      return dirty;
    },

    previewHtml(): string {
      // Virtualised panes hold a window of the document, not the document;
      // the contract promises the document (export, integration tests).
      return virtualiser ? virtualiser.fullHtml : previewPane.innerHTML;
    },

    destroy(): void {
      virtualiser?.destroy();
      virtualiser = undefined;
      unbindLinks();
      unbindScroll();
      editorView.destroy();
      container.replaceChildren();
    },
  };

  return workspace;
}
