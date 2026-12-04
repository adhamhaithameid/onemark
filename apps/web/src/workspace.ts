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
 * Framework-free on purpose — CodeMirror 6 plus a few DOM calls is the whole
 * UI. Everything here runs against injected dependencies so the integration
 * suite drives it under jsdom with the real engine and renderer.
 */

import { EditorView, keymap, lineNumbers, highlightActiveLine } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';

import type { MarkdownEngine, MarkdownNode } from '@onemark/engine';
import { GFM_OPTIONS } from '@onemark/engine';
import {
  renderToSafeHtml,
  sanitiseBlocks,
  hydrateMathInHtml,
  hydrateMermaid,
  collectFenceLanguages,
  type SyntaxHighlighter,
} from '@onemark/renderer';
import type { DocumentRef, StorageProvider } from '@onemark/storage';

import { applyTheme, type ThemeChoice } from './theme.js';
import { attachPreviewLinkPolicy } from './link-policy.js';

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
}

export function createWorkspace(options: WorkspaceOptions): Workspace {
  const { engine, container, highlighter } = options;
  const storage: StorageProvider | undefined = options.storage;
  const debounceMs = options.debounceMs ?? 150;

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

  function tabById(id: string | undefined): Tab | undefined {
    return tabs.find((tab) => tab.id === id);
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

  async function renderPreview(source: string): Promise<void> {
    const theme = document.documentElement.dataset['theme'] === 'dark' ? 'dark' : 'light';
    if (options.renderHtml) {
      // Worker path: parse+render+highlight happened off-thread; sanitise the
      // blocks (chunked, linear) and hydrate math here, on the main thread's
      // complete DOM (fail-closed).
      const blocks = await options.renderHtml(source, theme);
      previewPane.innerHTML = hydrateMathInHtml(sanitiseBlocks(blocks));
    } else {
      const ast: MarkdownNode = await engine.parse(source, GFM_OPTIONS);
      if (highlighter) {
        // Rung 3 loads grammars lazily; the inline path pre-loads the
        // document's fence languages exactly as the worker path does. A
        // failed load degrades that fence to plain escaped code — an
        // enhancement, never a failed render.
        await highlighter.ensureLanguages(collectFenceLanguages(ast)).catch(() => {});
      }
      previewPane.innerHTML = renderToSafeHtml(ast, highlighter ? { highlighter, theme } : {});
    }
    await hydrateMermaid(previewPane);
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
    const tab = tabById(activeId);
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

  function makeTab(content: string, ref: DocumentRef | undefined): Tab {
    const id = `tab-${++tabSeq}`;
    const holder: { tab?: Tab } = {};
    const host = document.createElement('div');
    host.className = 'om-editor-host';
    const view = new EditorView({
      parent: host,
      doc: content,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        markdown({ base: markdownLanguage }),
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
    editorPane.append(host);
    const tab: Tab = { id, ref, dirty: false, view, host, unbindScroll: () => {} };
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
    }
  }

  /** Opening into an empty, clean, untitled tab fills it (no tab spam). */
  function reusableEmptyTab(): Tab | undefined {
    const tab = tabById(activeId) ?? tabs[0];
    if (tab && !tab.ref && !tab.dirty && tab.view.state.doc.length === 0) return tab;
    return undefined;
  }

  // Boot with one empty untitled tab: the shipped app shows the editor
  // immediately, before any document exists.
  {
    const initial = makeTab('', undefined);
    tabs.push(initial);
    setActive(initial);
    notifyTabsChanged();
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
        await renderPreview(content);
        return summaryOf(reuse);
      }
      const tab = makeTab(content, ref);
      tabs.push(tab);
      setActive(tab);
      notifyTabsChanged();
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
      await renderPreview(content);
      return summaryOf(tab);
    },

    newTab(): TabSummary {
      const tab = makeTab('', undefined);
      tabs.push(tab);
      setActive(tab);
      notifyTabsChanged();
      return summaryOf(tab);
    },

    activateTab(id: string): void {
      const tab = tabById(id);
      if (!tab || isActive(tab)) return;
      setActive(tab);
      notifyTabsChanged();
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
        if (neighbour) renderActivePreview();
        else previewPane.innerHTML = '';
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
      const tab = tabById(activeId);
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
      const tab = tabById(activeId);
      tab?.view.dispatch({
        changes: { from: 0, to: tab.view.state.doc.length, insert: text },
      });
    },

    async save(): Promise<DocumentRef | undefined> {
      const tab = tabById(activeId);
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
      const tab = tabById(activeId);
      if (tab && tab.view.state.doc.length > 0) void renderPreview(tab.view.state.doc.toString());
    },

    currentRef(): DocumentRef | undefined {
      return tabById(activeId)?.ref;
    },

    isDirty(): boolean {
      return tabById(activeId)?.dirty ?? false;
    },

    previewHtml(): string {
      return previewPane.innerHTML;
    },

    destroy(): void {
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
