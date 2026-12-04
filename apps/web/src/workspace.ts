/**
 * The workspace: split view (task 1.15), debounced live preview, save to the
 * recent-files store (1.17), theme application (1.18) and proportional scroll
 * sync (1.16).
 *
 * Framework-free on purpose — CodeMirror 6 plus a few DOM calls is the whole
 * UI. Everything here runs against injected dependencies so the integration
 * suite drives it under jsdom with the real engine and renderer.
 */

import { Compartment, EditorState } from '@codemirror/state';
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
import type { RevealScope } from './live-view/liveView.js';
import { createFormattingToolbar, formatting } from './formatting.js';
import { editingExtensions, hydrateDirection } from './editing.js';
import type { AssetSink } from './assets.js';
import { buildStandaloneHtml, createFrontmatterPanel, parseFrontmatter } from './frontmatter.js';

/**
 * The four views of one document (ADR-0025: views are not modes). Read is the
 * GitHub-exact render, Source the raw editor, Split both panes, and Live the
 * inline decorated editor (ADR-0027).
 */
export type DocumentView = 'read' | 'source' | 'split' | 'live';
const DOCUMENT_VIEWS: readonly DocumentView[] = ['read', 'source', 'split', 'live'];

export interface WorkspaceOptions {
  engine: MarkdownEngine;
  container: HTMLElement;
  storage?: StorageProvider;
  highlighter?: SyntaxHighlighter;
  /** View a document with no remembered choice opens in. Default 'split'. */
  defaultView?: DocumentView;
  /**
   * Live view reveal scope (ADR-0027, PRD v2 Q1 still open — the author picks
   * the default). 'element' shows markers for the element under the cursor,
   * 'block' for the whole line. Default 'element'.
   */
  liveScope?: RevealScope;
  /**
   * Attach the GFM formatting toolbar above the editor and its shortcut
   * keymap (onemark-76u.4). The mode matrix (ADR-0025 appendix) grants it to
   * Notes; shells opt in here.
   */
  formatting?: boolean;
  /**
   * Editing features (onemark-76u.8 find/replace, spellcheck, RTL/bidi;
   * onemark-76u.6 slash menu and tables; onemark-76u.7 asset paste). The
   * heavy modules load lazily on first use — the Viewer entry never pays
   * for them. The mode matrix grants these to Notes; shells opt in here.
   */
  editing?: boolean;
  /**
   * Where pasted/dropped image bytes go (onemark-76u.7). Without a sink,
   * image paste is inert (no broken links) while HTML-to-markdown paste
   * still works.
   */
  assets?: AssetSink;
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
  /** The active view of the document. */
  view(): DocumentView;
  /**
   * Switch the view. The cursor, the editor and preview scroll positions and
   * the document text survive the switch; the choice is remembered per
   * document and restored when that document reopens.
   */
  setView(view: DocumentView): void;
  /**
   * Change the Live reveal scope (a setting per the mode matrix). Takes
   * effect immediately when the Live view is active, and is remembered for
   * the next switch into it.
   */
  setLiveScope(scope: RevealScope): void;
  /** The CodeMirror view — the seam for toolbar wiring and editor-state tests. */
  editor(): EditorView;
  /**
   * Standalone HTML of the current preview (onemark-76u.9): the sanitised
   * body plus the theme CSS, in one file. Caller downloads it.
   */
  exportHtml(): Promise<string>;
  /** Print the preview (PDF via the browser's print dialog, print CSS). */
  print(): void;
  destroy(): void;
}

const EDITOR_PANE_CLASS = 'onemark-editor-pane';
const PREVIEW_PANE_CLASS = 'onemark-preview-pane';

export function createWorkspace(options: WorkspaceOptions): Workspace {
  const { engine, container, highlighter } = options;
  const storage: StorageProvider | undefined = options.storage;
  const debounceMs = options.debounceMs ?? 150;
  const defaultView: DocumentView = options.defaultView ?? 'split';
  let liveScope: RevealScope = options.liveScope ?? 'element';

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

  /** Swap point for the Live view extension (ADR-0027), filled on demand. */
  const liveCompartment = new Compartment();
  /** Swap point for the markdown parser config (Lezer extensions, 76u.11). */
  const langCompartment = new Compartment();

  // View state (onemark-76u.2). The choice is remembered per document and
  // restored when that document reopens.
  let view: DocumentView = defaultView;
  const viewByDoc = new Map<string, DocumentView>();
  let savedPreviewScroll = 0;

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
    await hydrateMermaid(previewPane);
    // RTL/bidi (onemark-76u.8): app-level hydration on the rendered DOM —
    // the renderer's output stays byte-exact for the fidelity gates.
    hydrateDirection(previewPane);
    refreshFrontmatter(source);
  }

  // Frontmatter panel (onemark-76u.9): exists only while the document has a
  // closed frontmatter block; rows re-sync on outside changes, never while
  // the writer edits the panel itself.
  let frontmatterPanel: { el: HTMLElement; refresh: () => void } | null = null;
  function refreshFrontmatter(source: string): void {
    const has = parseFrontmatter(source) !== null;
    if (has && !frontmatterPanel && options.editing) {
      frontmatterPanel = createFrontmatterPanel(
        () => editorView.state.doc.toString(),
        (next) =>
          editorView.dispatch({
            changes: { from: 0, to: editorView.state.doc.length, insert: next },
            selection: { anchor: frontmatterPanelAnchor(next) },
          }),
      );
      editorPane.prepend(frontmatterPanel.el);
    } else if (has && frontmatterPanel) {
      frontmatterPanel.refresh();
    } else if (!has && frontmatterPanel) {
      frontmatterPanel.el.remove();
      frontmatterPanel = null;
    }
  }
  function frontmatterPanelAnchor(next: string): number {
    // Park the cursor at the end of the frontmatter block after a panel edit.
    const end = next.indexOf('\n---', 4);
    return end < 0 ? 0 : end + 1;
  }

  const editorView = new EditorView({
    parent: editorPane,
    doc: '',
    extensions: [
      lineNumbers(),
      highlightActiveLine(),
      history(),
      // Formatting shortcuts must win over the defaults (onemark-76u.4).
      ...(options.formatting ? [formatting()] : []),
      // Editing features (76u.8): spellcheck + dir=auto always active when
      // opted in; the find panel itself loads lazily on Mod-F.
      ...(options.editing ? editingExtensions(options.assets) : []),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      // The markdown parser sits in a compartment so the Live view can add
      // the alert/math/footnote/emoji Lezer extensions when it loads
      // (onemark-76u.11) — the base config stays extension-free for the
      // static Viewer entry.
      langCompartment.of(markdown({ base: markdownLanguage })),
      // The Live view (ADR-0027) plugs in here when the view switches to
      // 'live'; empty in every other view so the code stays out of the way.
      liveCompartment.of([]),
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

  // The formatting toolbar sits above the editor (onemark-76u.4); it needs
  // the view, so it is prepended here, after the view exists.
  if (options.formatting) {
    editorPane.classList.add('has-formatting-bar');
    editorPane.prepend(createFormattingToolbar(editorView));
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

  // Live view wiring (ADR-0027). The module — and the Lezer extensions for
  // alerts/math/footnotes/emoji (onemark-76u.11) — are dynamically imported
  // on the first switch into 'live' so the Viewer entry (default Read/Split)
  // never pays for them — the M6 bundle gate counts only eager chunks. The
  // compartments swap the extensions in and out without touching editor state.
  let liveWanted = false;
  let liveModule: typeof import('./live-view/liveView.js') | undefined;
  let extensionsOn = false;
  function setLiveActive(active: boolean): void {
    liveWanted = active;
    if (active) {
      if (!liveModule) {
        void Promise.all([
          import('./live-view/liveView.js'),
          import('./live-view/extensions.js'),
        ]).then(([lv, ext]) => {
          liveModule = lv;
          if (!liveWanted) return;
          const effects = [
            liveCompartment.reconfigure([...lv.liveView(liveScope), lv.liveViewTheme]),
          ];
          if (!extensionsOn) {
            extensionsOn = true;
            effects.push(
              langCompartment.reconfigure(
                markdown({ base: markdownLanguage, extensions: ext.liveMarkdownExtension }),
              ),
            );
          }
          editorView.dispatch({ effects });
        });
      } else {
        // Already loaded (a scope change or a re-entry): swap immediately.
        editorView.dispatch({
          effects: liveCompartment.reconfigure([...liveModule.liveView(liveScope), liveModule.liveViewTheme]),
        });
      }
    } else if (liveModule) {
      editorView.dispatch({ effects: liveCompartment.reconfigure([]) });
    }
  }

  /**
   * Apply a view: toggle pane visibility and carry the preview scroll across
   * the hidden gap. Panes stay in the DOM (never recreated), so the editor's
   * cursor and undo history survive every switch for free. Hiding an element
   * can reset its scroll in real browsers, so the preview position is saved
   * while visible and restored the moment it comes back.
   */
  function applyView(next: DocumentView): void {
    if (!DOCUMENT_VIEWS.includes(next)) throw new Error(`unknown view: ${next}`);
    const previewVisible = next === 'read' || next === 'split';
    if (!previewVisible) savedPreviewScroll = previewPane.scrollTop;
    editorPane.classList.toggle('onemark-hidden', next === 'read');
    previewPane.classList.toggle('onemark-hidden', next === 'source' || next === 'live');
    container.dataset['view'] = next;
    if (previewVisible) previewPane.scrollTop = savedPreviewScroll;
    setLiveActive(next === 'live');
  }

  applyView(view);

  const workspace: Workspace = {
  async openDocument(ref: DocumentRef): Promise<void> {
    if (!storage) throw new Error('no storage attached');
    const content = await storage.read(ref);
    editorView.dispatch({
      changes: { from: 0, to: editorView.state.doc.length, insert: content },
    });
    current = ref;
    dirty = false;
    view = viewByDoc.get(ref.id) ?? defaultView;
    applyView(view);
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

    view(): DocumentView {
      return view;
    },

    setView(next: DocumentView): void {
      applyView(next);
      view = next;
      if (current) viewByDoc.set(current.id, next);
    },

    setLiveScope(scope: RevealScope): void {
      liveScope = scope;
      // Only touch the editor when Live is actually active; a pending import
      // reads `liveScope` when it resolves, so it picks this value up too.
      if (liveWanted && liveModule) {
        editorView.dispatch({
          effects: liveCompartment.reconfigure([
            ...liveModule.liveView(liveScope),
            liveModule.liveViewTheme,
          ]),
        });
      }
    },

    editor(): EditorView {
      return editorView;
    },

    async exportHtml(): Promise<string> {
      let css = '';
      try {
        const link = document.getElementById('theme-active') as HTMLLinkElement | null;
        const rules = link?.sheet?.cssRules;
        if (rules) css = [...rules].map((r) => r.cssText).join('\n');
      } catch {
        // Cross-origin or unavailable sheet: export unstyled rather than fail.
      }
      const firstHeading = previewPane.querySelector('h1');
      const frontmatter = parseFrontmatter(editorView.state.doc.toString());
      const title =
        frontmatter?.find((p) => p.key === 'title')?.value ??
        firstHeading?.textContent ??
        current?.name ??
        'export';
      return buildStandaloneHtml(previewPane.innerHTML, css, title);
    },

    print(): void {
      window.print();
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
