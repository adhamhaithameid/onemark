/**
 * The workspace: split view (task 1.15), debounced live preview, save to the
 * recent-files store (1.17), theme application (1.18) and proportional scroll
 * sync (1.16).
 *
 * Tabs (onemark-4mr.3): each open document gets its own EditorView, so doc,
 * selection, scroll and undo history persist per tab without snapshots. The
 * preview pane is shared; switching tabs re-renders it from the active doc.
 * The workspace renders its own tab strip; the shell decides visibility from
 * the mode config (onemark-4mr.9) — Viewer hides it, Notes shows it. The
 * single-document API (openDocument/save/isDirty) stays and targets the
 * active tab, so the Viewer shell and the existing suite keep their semantics.
 *
 * Views (onemark-76u.2): Read / Source / Split / Live apply to the shared
 * panes; the choice is remembered per document and restored when that
 * document reopens. Live (ADR-0027) and its Lezer extensions (76u.11) load
 * lazily on the first switch, then apply to every tab through per-tab
 * compartments. The preview pipeline keeps the rung-2 discipline (ADR-0023):
 * unsafe blocks from the worker (or the inline renderer), sanitised per
 * straddling group, mounted whole or virtualised above the rung-4 threshold
 * (onemark-7et.2).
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

export interface TabSummary {
  id: string;
  title: string;
  dirty: boolean;
  active: boolean;
}

/** One entry of a persisted tab session (onemark-4mr.3 restore). */
export interface SessionTab {
  name: string;
  path: string;
}

export interface TabStateSnapshot {
  text: string;
  selectionAnchor: number;
  scrollTop: number;
}

export interface Workspace {
  openDocument(ref: DocumentRef): Promise<void>;
  /** Opens ref as its own tab (activating an existing tab for the same ref). */
  openInTab(ref: DocumentRef): Promise<TabSummary>;
  /**
   * Opens a content snapshot as a tab (onemark-4mr.2 tree files before the
   * storage-v2 merge): display-only ref-less tab, so save stays a no-op
   * until the tree provider owns writes (onemark-g61.4).
   */
  openSnapshot(entry: DocumentRef, content: string): Promise<TabSummary>;
  /** A fresh untitled tab (the Notes shell "+" button). */
  newTab(): TabSummary;
  activateTab(id: string): void;
  /**
   * Closes a tab. A dirty tab first asks `confirmDirty`; a refusal keeps the
   * tab and resolves false. A clean tab closes without asking.
   */
  closeTab(id: string, opts?: { confirmDirty?: () => Promise<boolean> }): Promise<boolean>;
  moveTab(from: number, to: number): void;
  tabs(): TabSummary[];
  tabState(id: string): TabStateSnapshot | undefined;
  /** Test/status seams: cursor position and scroll offset of one tab. */
  placeCursor(id: string, anchor: number): void;
  setTabScroll(id: string, scrollTop: number): void;
  /** Toggles the browser spellcheck attribute on every tab's editor content (onemark-4mr.7). */
  setSpellcheck(on: boolean): void;
  /**
   * Inserts GFM syntax around the active tab's selection — the seam the
   * touch formatting bar drives (onemark-4mr.8). Inline kinds wrap the
   * selection; block kinds prefix the current line. Test seam:
   * dispatchSelectionRange.
   */
  insertGfm(kind: 'bold' | 'italic' | 'code' | 'heading' | 'list' | 'quote'): void;
  /** Test seam: selects [anchor, anchor+length) in one tab. */
  dispatchSelectionRange(id: string, length: number): void;
  /**
   * Puts the caret on `line` (1-based) and scrolls the tab's editor so the
   * line is centred (onemark-4mr.6 outline navigation).
   */
  scrollToLine(id: string, line: number): void;
  /** Rendered h1-h6 of the shared preview pane, in document order. */
  previewHeadingElements(): HTMLElement[];
  exportSession(): SessionTab[];
  /** Reopens session entries by matching stored documents (missing are skipped). */
  restoreSession(entries: SessionTab[]): Promise<void>;
  /** Reopens the most recently closed tab, if its document still exists. */
  reopenClosedTab(): Promise<TabSummary | undefined>;
  onTabsChanged(listener: () => void): () => void;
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
  /** The active tab's CodeMirror view — the seam for toolbar wiring and editor-state tests. */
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
const TABSTRIP_CLASS = 'om-tabstrip';
const TAB_CLASS = 'om-tab';
const TAB_ACTIVE_CLASS = 'om-tab--active';
const TAB_DIRTY_CLASS = 'om-tab-dirty';
const TAB_CLOSE_CLASS = 'om-tab-close';

interface Tab {
  id: string;
  ref: DocumentRef | undefined;
  /** Display title for ref-less tabs (tree snapshots, onemark-4mr.2). */
  title?: string;
  dirty: boolean;
  view: EditorView;
  /** Wrapper that owns visibility — CodeMirror's base theme forces
      `display: flex !important` on `.cm-editor`, so the view's own inline
      style cannot hide it (found in the browser, onemark-4mr.3). */
  host: HTMLElement;
  unbindScroll: () => void;
  /** Swap point for the Live view extension (ADR-0027), filled on demand. */
  liveComp: Compartment;
  /** Swap point for the markdown parser config (Lezer extensions, 76u.11). */
  langComp: Compartment;
  /** Live decorations are currently dispatched into this tab's editor. */
  liveApplied: boolean;
  /** The Lezer alert/math/footnote/emoji extensions are in this tab's parser. */
  extApplied: boolean;
}

export function createWorkspace(options: WorkspaceOptions): Workspace {
  const { engine, container, highlighter } = options;
  const storage: StorageProvider | undefined = options.storage;
  const debounceMs = options.debounceMs ?? 150;
  const defaultView: DocumentView = options.defaultView ?? 'split';
  let liveScope: RevealScope = options.liveScope ?? 'element';

  container.classList.add('onemark-workspace');
  const tabStrip = document.createElement('nav');
  tabStrip.className = TABSTRIP_CLASS;
  tabStrip.setAttribute('aria-label', 'Open documents');
  const split = document.createElement('div');
  split.className = 'onemark-split';
  const editorPane = document.createElement('div');
  editorPane.className = EDITOR_PANE_CLASS;
  const previewPane = document.createElement('div');
  previewPane.className = `${PREVIEW_PANE_CLASS} markdown-body`;
  split.append(editorPane, previewPane);
  container.append(tabStrip, split);

  // TM-002 (onemark-5bw.6): links in the preview never navigate this webview.
  // The policy is delegated from the pane itself, so it covers every render
  // and every anchor (renderer-emitted or raw HTML) without re-binding.
  const unbindLinks = attachPreviewLinkPolicy(previewPane);

  const tabs: Tab[] = [];
  const closedStack: SessionTab[] = [];
  let activeId: string | undefined;
  let tabSeq = 0;
  const tabListeners = new Set<() => void>();
  let editorSpellcheck = false;

  // Rung 4 (onemark-7et.2): set when the preview virtualises; the DOM then
  // holds a window of blocks while previewHtml() must still serve the whole
  // document (export and the integration contract read it).
  let virtualiser: BlockVirtualiser | undefined;
  const virtualiseThreshold = options.virtualiseThresholdBytes ?? VIRTUALISE_THRESHOLD_BYTES;

  function tabById(id: string | undefined): Tab | undefined {
    return tabs.find((tab) => tab.id === id);
  }

  function activeTab(): Tab | undefined {
    return tabById(activeId);
  }

  function isActive(tab: Tab): boolean {
    return tab.id === activeId;
  }

  function summaryOf(tab: Tab): TabSummary {
    return {
      id: tab.id,
      title: tab.ref?.name ?? tab.title ?? 'Untitled',
      dirty: tab.dirty,
      active: isActive(tab),
    };
  }

  /** Re-renders the strip, then fires shell listeners. */
  function notifyTabsChanged(): void {
    const newTabButton = document.createElement('button');
    newTabButton.type = 'button';
    newTabButton.className = 'om-tab-new';
    newTabButton.textContent = '+';
    newTabButton.setAttribute('aria-label', 'New tab');
    newTabButton.addEventListener('click', () => workspace.newTab());
    tabStrip.replaceChildren(
      ...tabs.map((tab) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = tab.id === activeId ? `${TAB_CLASS} ${TAB_ACTIVE_CLASS}` : TAB_CLASS;
        el.draggable = true;
        el.dataset['tabId'] = tab.id;
        const title = document.createElement('span');
        title.className = 'om-tab-title';
        title.textContent = summaryOf(tab).title;
        const dirtyMark = document.createElement('span');
        dirtyMark.className = TAB_DIRTY_CLASS;
        dirtyMark.setAttribute('aria-label', 'Unsaved changes');
        const close = document.createElement('span');
        close.className = TAB_CLOSE_CLASS;
        close.setAttribute('aria-label', 'Close tab');
        close.textContent = '×';
        el.append(title, ...(tab.dirty ? [dirtyMark] : []), close);

        el.addEventListener('click', (e) => {
          if (e.target === close) {
            void workspace.closeTab(tab.id, { confirmDirty: confirmCloseDirty });
          } else {
            workspace.activateTab(tab.id);
          }
        });
        el.addEventListener('dragstart', (e) => {
          e.dataTransfer?.setData('text/onemark-tab', String(tabs.indexOf(tab)));
        });
        el.addEventListener('dragover', (e) => e.preventDefault());
        el.addEventListener('drop', (e) => {
          e.preventDefault();
          const raw = e.dataTransfer?.getData('text/onemark-tab');
          const from = raw === undefined ? NaN : Number(raw);
          if (!Number.isNaN(from)) workspace.moveTab(from, tabs.indexOf(tab));
        });
        return el;
      }),
      newTabButton,
    );
    for (const listener of [...tabListeners]) listener();
  }

  function confirmCloseDirty(): Promise<boolean> {
    // No shell-provided dialog (jsdom, plain embedding): refuse rather than
    // lose text. Real shells pass a styled confirm (PRD: a dirty tab asks).
    if (typeof window.confirm !== 'function') return Promise.resolve(false);
    return Promise.resolve(
      window.confirm('Close tab with unsaved changes?') === true,
    );
  }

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
    await hydrateMermaid(previewPane);
    // RTL/bidi (onemark-76u.8): app-level hydration on the rendered DOM —
    // the renderer's output stays byte-exact for the fidelity gates.
    hydrateDirection(previewPane);
    refreshFrontmatter(source);
  }

  // Frontmatter panel (onemark-76u.9): exists only while the document has a
  // closed frontmatter block; rows re-sync on outside changes, never while
  // the writer edits the panel itself. It edits the ACTIVE tab's document.
  let frontmatterPanel: { el: HTMLElement; refresh: () => void } | null = null;
  function refreshFrontmatter(source: string): void {
    const tab = activeTab();
    const has = parseFrontmatter(source) !== null;
    if (has && !frontmatterPanel && options.editing && tab) {
      frontmatterPanel = createFrontmatterPanel(
        () => tab.view.state.doc.toString(),
        (next) =>
          tab.view.dispatch({
            changes: { from: 0, to: tab.view.state.doc.length, insert: next },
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

  function renderActivePreview(): void {
    const tab = activeTab();
    if (tab) scheduleRender(tab.view.state.doc.toString());
  }

  // Proportional scroll sync (task 1.16). The AST carries exact positions for
  // a future precise mapping; v1 keeps panes aligned by scroll fraction. The
  // binding hangs off the tab's own scroller so each tab syncs independently.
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

  // Live view wiring (ADR-0027). The module — and the Lezer extensions for
  // alerts/math/footnotes/emoji (onemark-76u.11) — are dynamically imported
  // on the first switch into 'live' so the Viewer entry (default Read/Split)
  // never pays for them — the M6 bundle gate counts only eager chunks. The
  // per-tab compartments swap the extensions in and out without touching
  // editor state, so tabs created before the first Live switch pick the
  // extensions up on their own first Live activation.
  let liveWanted = false;
  let liveModule: typeof import('./live-view/liveView.js') | undefined;
  let extensionsModule: typeof import('./live-view/extensions.js') | undefined;

  /** Dispatches Live (and, once, the parser extensions) into one tab. */
  function applyLiveTo(tab: Tab | undefined): void {
    if (!tab || !liveModule) return;
    const effects = [tab.liveComp.reconfigure([...liveModule.liveView(liveScope), liveModule.liveViewTheme])];
    if (!tab.extApplied && extensionsModule) {
      tab.extApplied = true;
      effects.push(
        tab.langComp.reconfigure(
          markdown({ base: markdownLanguage, extensions: extensionsModule.liveMarkdownExtension }),
        ),
      );
    }
    tab.liveApplied = true;
    tab.view.dispatch({ effects });
  }

  function setLiveActive(active: boolean): void {
    liveWanted = active;
    if (active) {
      if (!liveModule) {
        void Promise.all([
          import('./live-view/liveView.js'),
          import('./live-view/extensions.js'),
        ]).then(([lv, ext]) => {
          liveModule = lv;
          extensionsModule = ext;
          if (!liveWanted) return;
          applyLiveTo(activeTab());
          // Tabs created before the load get the parser extensions on their
          // next Live activation; no eager dispatch per tab here.
        });
      } else {
        // Already loaded (a scope change or a re-entry): swap immediately.
        applyLiveTo(activeTab());
      }
    } else {
      const tab = activeTab();
      if (liveModule && tab?.liveApplied) {
        tab.liveApplied = false;
        tab.view.dispatch({ effects: [tab.liveComp.reconfigure([])] });
      }
    }
  }

  function makeTab(content: string, ref: DocumentRef | undefined): Tab {
    const id = `tab-${++tabSeq}`;
    const holder: { tab?: Tab } = {};
    const host = document.createElement('div');
    host.className = 'om-editor-host';
    const liveComp = new Compartment();
    const langComp = new Compartment();
    const view = new EditorView({
      parent: host,
      doc: content,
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
        langComp.of(
          extensionsModule
            ? markdown({ base: markdownLanguage, extensions: extensionsModule.liveMarkdownExtension })
            : markdown({ base: markdownLanguage }),
        ),
        // The Live view (ADR-0027) plugs in here when the view switches to
        // 'live'; empty in every other view so the code stays out of the way.
        liveComp.of([]),
        EditorView.contentAttributes.of({ spellcheck: editorSpellcheck ? 'true' : 'false' }),
        EditorView.updateListener.of((update) => {
          const tab = holder.tab;
          if (!tab || !update.docChanged) return;
          tab.dirty = true;
          // Only the visible tab drives the shared preview pane.
          if (isActive(tab)) {
            notifyTabsChanged();
            scheduleRender(update.state.doc.toString());
          }
        }),
      ],
    });
    // The formatting toolbar sits above its tab's editor (onemark-76u.4); it
    // binds this tab's view and hides with the host when the tab is inactive.
    if (options.formatting) {
      host.classList.add('has-formatting-bar');
      host.prepend(createFormattingToolbar(view));
    }
    editorPane.append(host);
    const tab: Tab = {
      id,
      ref,
      dirty: false,
      view,
      host,
      unbindScroll: () => {},
      liveComp,
      langComp,
      liveApplied: false,
      extApplied: extensionsModule !== undefined,
    };
    holder.tab = tab;
    tab.unbindScroll = bindScrollSync(view.scrollDOM, previewPane);
    // Only the active tab's editor is visible; the others keep their state.
    host.style.display = 'none';
    return tab;
  }

  function setActive(tab: Tab | undefined): void {
    for (const other of tabs) other.host.style.display = 'none';
    activeId = tab?.id;
    if (tab) {
      tab.host.style.display = '';
      tab.view.focus();
      // A tab re-entered while Live is the active view re-arms its own
      // decorations (the module is already loaded by then).
      if (liveWanted && liveModule && !tab.liveApplied) applyLiveTo(tab);
    }
  }

  /** Opening into an empty, clean, untitled tab fills it (no tab spam). */
  function reusableEmptyTab(): Tab | undefined {
    const tab = tabById(activeId) ?? tabs[0];
    if (tab && !tab.ref && !tab.dirty && tab.view.state.doc.length === 0) return tab;
    return undefined;
  }

  // View state (onemark-76u.2). The choice is remembered per document and
  // restored when that document reopens.
  let view: DocumentView = defaultView;
  const viewByDoc = new Map<string, DocumentView>();
  let savedPreviewScroll = 0;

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

  /** Restores the remembered view of a tab's document (76u.2). */
  function applyViewFor(tab: Tab | undefined): void {
    view = (tab?.ref && viewByDoc.get(tab.ref.id)) ?? defaultView;
    applyView(view);
  }

  // Boot with one empty untitled tab: the shipped app shows the editor
  // immediately, before any document exists.
  {
    const initial = makeTab('', undefined);
    tabs.push(initial);
    setActive(initial);
    notifyTabsChanged();
    applyView(defaultView);
  }

  const workspace: Workspace = {
    async openDocument(ref: DocumentRef): Promise<void> {
      if (!storage) throw new Error('no storage attached');
      const content = await storage.read(ref);
      // Viewer semantics: a plain open loads into the single tab (today's
      // replace behaviour) or fills the empty tab; with several tabs open the
      // document joins them as its own tab.
      if (tabs.length <= 1) {
        const tab = tabs[0] as Tab;
        tab.view.dispatch({
          changes: { from: 0, to: tab.view.state.doc.length, insert: content },
        });
        tab.ref = ref;
        tab.dirty = false;
        setActive(tab);
        notifyTabsChanged();
        applyViewFor(tab);
        await renderPreview(content);
        return;
      }
      await workspace.openInTab(ref);
    },

    async openInTab(ref: DocumentRef): Promise<TabSummary> {
      if (!storage) throw new Error('no storage attached');
      const existing = tabs.find((tab) => tab.ref?.id === ref.id);
      if (existing) {
        setActive(existing);
        notifyTabsChanged();
        applyViewFor(existing);
        renderActivePreview();
        return summaryOf(existing);
      }
      const content = await storage.read(ref);
      const reuse = reusableEmptyTab();
      if (reuse) {
        reuse.view.dispatch({
          changes: { from: 0, to: reuse.view.state.doc.length, insert: content },
        });
        reuse.ref = ref;
        reuse.dirty = false;
        setActive(reuse);
        notifyTabsChanged();
        applyViewFor(reuse);
        await renderPreview(content);
        return summaryOf(reuse);
      }
      const tab = makeTab(content, ref);
      tabs.push(tab);
      setActive(tab);
      notifyTabsChanged();
      applyViewFor(tab);
      await renderPreview(content);
      return summaryOf(tab);
    },

    async openSnapshot(entry: DocumentRef, content: string): Promise<TabSummary> {
      const reuse = reusableEmptyTab();
      let tab: Tab;
      if (reuse) {
        reuse.view.dispatch({
          changes: { from: 0, to: reuse.view.state.doc.length, insert: content },
        });
        reuse.title = entry.name;
        tab = reuse;
      } else {
        tab = makeTab(content, undefined);
        tab.title = entry.name;
        tabs.push(tab);
      }
      tab.ref = undefined;
      tab.dirty = false;
      setActive(tab);
      notifyTabsChanged();
      applyViewFor(tab);
      await renderPreview(content);
      return summaryOf(tab);
    },

    newTab(): TabSummary {
      const tab = makeTab('', undefined);
      tabs.push(tab);
      setActive(tab);
      notifyTabsChanged();
      applyViewFor(tab);
      return summaryOf(tab);
    },

    activateTab(id: string): void {
      const tab = tabById(id);
      if (!tab || isActive(tab)) return;
      setActive(tab);
      notifyTabsChanged();
      applyViewFor(tab);
      renderActivePreview();
    },

    async closeTab(id: string, opts?: { confirmDirty?: () => Promise<boolean> }): Promise<boolean> {
      const index = tabs.findIndex((tab) => tab.id === id);
      if (index === -1) return false;
      const tab = tabs[index] as Tab;
      if (tab.dirty && opts?.confirmDirty) {
        const confirmed = await opts.confirmDirty();
        if (!confirmed) return false;
      }
      if (tab.ref) closedStack.push({ name: tab.ref.name, path: tab.ref.path });
      tab.unbindScroll();
      tab.view.destroy();
      tab.host.remove();
      tabs.splice(index, 1);
      if (isActive(tab)) {
        activeId = undefined;
        const neighbour = tabs[index] ?? tabs[tabs.length - 1];
        setActive(neighbour);
        if (neighbour) {
          applyViewFor(neighbour);
          renderActivePreview();
        } else {
          previewPane.innerHTML = '';
        }
      }
      notifyTabsChanged();
      return true;
    },

    moveTab(from: number, to: number): void {
      if (from === to || from < 0 || from >= tabs.length || to < 0 || to >= tabs.length) return;
      const [moved] = tabs.splice(from, 1);
      tabs.splice(to, 0, moved as Tab);
      // DOM order follows tab order; visibility stays with the active tab.
      for (const tab of tabs) editorPane.append(tab.host);
      notifyTabsChanged();
    },

    tabs(): TabSummary[] {
      return tabs.map(summaryOf);
    },

    tabState(id: string): TabStateSnapshot | undefined {
      const tab = tabById(id);
      if (!tab) return undefined;
      return {
        text: tab.view.state.doc.toString(),
        selectionAnchor: tab.view.state.selection.main.anchor,
        scrollTop: tab.view.scrollDOM.scrollTop,
      };
    },

    placeCursor(id: string, anchor: number): void {
      tabById(id)?.view.dispatch({ selection: { anchor } });
    },

    setTabScroll(id: string, scrollTop: number): void {
      const tab = tabById(id);
      if (tab) tab.view.scrollDOM.scrollTop = scrollTop;
    },

    setSpellcheck(on: boolean): void {
      editorSpellcheck = on;
      for (const tab of tabs) tab.view.contentDOM.setAttribute('spellcheck', String(on));
    },

    dispatchSelectionRange(id: string, length: number): void {
      const tab = tabById(id);
      if (!tab) return;
      const anchor = tab.view.state.selection.main.anchor;
      tab.view.dispatch({ selection: { head: anchor + length, anchor } });
    },

    insertGfm(kind): void {
      const tab = activeTab();
      if (!tab) return;
      const state = tab.view.state;
      const range = state.selection.main;
      const inline: Record<string, [string, string]> = {
        bold: ['**', '**'],
        italic: ['_', '_'],
        code: ['`', '`'],
      };
      if (kind in inline) {
        const [before, after] = inline[kind]!;
        const selected = state.sliceDoc(range.from, range.to);
        tab.view.dispatch({
          changes: { from: range.from, to: range.to, insert: `${before}${selected}${after}` },
          selection: { head: range.from + before.length + selected.length + after.length, anchor: range.from + before.length },
        });
        return;
      }
      // Block kinds prefix the line under the cursor (idempotent enough for
      // v1: the bar is a shortcut, not an editor command suite).
      const line = state.doc.lineAt(range.head);
      const prefix = kind === 'heading' ? '## ' : kind === 'list' ? '- ' : '> ';
      tab.view.dispatch({
        changes: { from: line.from, to: line.from, insert: prefix },
        selection: { anchor: range.head + prefix.length },
      });
    },

    scrollToLine(id: string, line: number): void {
      const tab = tabById(id);
      if (!tab) return;
      const doc = tab.view.state.doc;
      const target = doc.line(Math.max(1, Math.min(line, doc.lines)));
      tab.view.dispatch({
        selection: { anchor: target.from },
        effects: EditorView.scrollIntoView(target.from, { y: 'center' }),
      });
    },

    previewHeadingElements(): HTMLElement[] {
      return [...previewPane.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')];
    },

    exportSession(): SessionTab[] {
      return tabs
        .filter((tab) => tab.ref)
        .map((tab) => ({ name: tab.ref?.name ?? '', path: tab.ref?.path ?? '' }));
    },

    async restoreSession(entries: SessionTab[]): Promise<void> {
      if (!storage) throw new Error('no storage attached');
      const all = await storage.list();
      let first = true;
      for (const entry of entries) {
        const ref =
          all.find((doc) => doc.path === entry.path) ?? all.find((doc) => doc.name === entry.name);
        if (!ref) continue;
        const summary = await workspace.openInTab(ref);
        if (first) {
          workspace.activateTab(summary.id);
          first = false;
        }
      }
    },

    async reopenClosedTab(): Promise<TabSummary | undefined> {
      if (!storage) throw new Error('no storage attached');
      const entry = closedStack.pop();
      if (!entry) return undefined;
      const all = await storage.list();
      const ref =
        all.find((doc) => doc.path === entry.path) ?? all.find((doc) => doc.name === entry.name);
      if (!ref) return undefined;
      return workspace.openInTab(ref);
    },

    onTabsChanged(listener: () => void): () => void {
      tabListeners.add(listener);
      return () => tabListeners.delete(listener);
    },

    setDocumentText(text: string): void {
      const tab = activeTab();
      tab?.view.dispatch({
        changes: { from: 0, to: tab.view.state.doc.length, insert: text },
      });
    },

    async save(): Promise<DocumentRef | undefined> {
      const tab = activeTab();
      if (!storage || !tab?.ref) return undefined;
      const content = tab.view.state.doc.toString();
      const { ref } = await storage.put({ name: tab.ref.name ?? tab.ref.id, content });
      tab.ref = ref;
      tab.dirty = false;
      notifyTabsChanged();
      return ref;
    },

    setTheme(choice: ThemeChoice): void {
      applyTheme(document, choice, options.prefersDark ?? false);
      // Token colours are rendered into the spans at render time, so the
      // preview must re-render for existing code blocks to switch themes.
      const tab = activeTab();
      if (tab && tab.view.state.doc.length > 0) void renderPreview(tab.view.state.doc.toString());
    },

    currentRef(): DocumentRef | undefined {
      return activeTab()?.ref;
    },

    isDirty(): boolean {
      return activeTab()?.dirty ?? false;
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
      const tab = activeTab();
      if (tab?.ref) viewByDoc.set(tab.ref.id, next);
    },

    setLiveScope(scope: RevealScope): void {
      liveScope = scope;
      // Only touch the editor when Live is actually active; a pending import
      // reads `liveScope` when it resolves, so it picks this value up too.
      const tab = activeTab();
      if (liveWanted && liveModule && tab?.liveApplied) {
        tab.view.dispatch({
          effects: [
            tab.liveComp.reconfigure([...liveModule.liveView(liveScope), liveModule.liveViewTheme]),
          ],
        });
      }
    },

    editor(): EditorView {
      const tab = activeTab();
      if (!tab) throw new Error('no active tab');
      return tab.view;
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
      const tab = activeTab();
      const frontmatter = parseFrontmatter(tab?.view.state.doc.toString() ?? '');
      const title =
        frontmatter?.find((p) => p.key === 'title')?.value ??
        firstHeading?.textContent ??
        tab?.ref?.name ??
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
      for (const tab of tabs) {
        tab.unbindScroll();
        tab.view.destroy();
        tab.host.remove();
      }
      tabs.length = 0;
      activeId = undefined;
      container.replaceChildren();
    },
  };

  return workspace;
}
