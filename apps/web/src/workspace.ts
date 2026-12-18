/**
 * The workspace: the tabbed document surface shared by both shells.
 *
 * Split view (task 1.15), debounced live preview, save to the recent-files
 * store (1.17), theme application (1.18), proportional scroll sync (1.16),
 * tabs (onemark-4mr.3), views (onemark-76u.2), formatting/editing/live-view
 * opt-ins (76u.4/6/7/8/11), preview virtualisation (7et.2) and the
 * frontmatter panel (76u.9). The implementation lives in `./workspace/` —
 * this entry point is the module's only public surface; tests and shells
 * import from here.
 *
 * Framework-free on purpose — CodeMirror 6 plus a few DOM calls is the whole
 * UI. Everything here runs against injected dependencies so the integration
 * suite drives it under jsdom with the real engine and renderer.
 */

import { EditorView } from '@codemirror/view';

import { applyTheme, type ThemeChoice } from './theme.js';
import { attachPreviewLinkPolicy } from './link-policy.js';
import { buildStandaloneHtml, parseFrontmatter } from './frontmatter.js';
import type { DocumentRef, StorageProvider } from '@onemark/storage';

import { createTabstrip, summaryOf } from './workspace/tabstrip.js';
import { makeEditorHost } from './workspace/editor-host.js';
import { applyView as applyViewToPanes, type ScrollBox } from './workspace/views.js';
import { createLiveWiring } from './workspace/live.js';
import { createPreviewRenderer, type PreviewRenderer } from './workspace/preview.js';
import {
  createFrontmatterController,
  frontmatterPanelAnchor,
} from './workspace/frontmatter-panel.js';
import type {
  DocumentView,
  SessionTab,
  Tab,
  TabStateSnapshot,
  TabSummary,
  Workspace,
  WorkspaceOptions,
} from './workspace/types.js';

export type {
  DocumentView,
  SessionTab,
  TabStateSnapshot,
  TabSummary,
  Workspace,
  WorkspaceOptions,
} from './workspace/types.js';
export { DOCUMENT_VIEWS } from './workspace/types.js';

const EDITOR_PANE_CLASS = 'onemark-editor-pane';
const PREVIEW_PANE_CLASS = 'onemark-preview-pane';

export function createWorkspace(options: WorkspaceOptions): Workspace {
  const { container } = options;
  const storage: StorageProvider | undefined = options.storage;
  const debounceMs = options.debounceMs ?? 150;
  const defaultView: DocumentView = options.defaultView ?? 'split';

  container.classList.add('onemark-workspace');
  const strip = createTabstrip({
    onNew: () => void workspace.newTab(),
    onActivate: (id) => workspace.activateTab(id),
    onClose: (id) => void workspace.closeTab(id, { confirmDirty: confirmCloseDirty }),
    onMove: (from, to) => workspace.moveTab(from, to),
  });
  const editorPane = document.createElement('div');
  editorPane.className = EDITOR_PANE_CLASS;
  const previewPane = document.createElement('div');
  previewPane.className = `${PREVIEW_PANE_CLASS} markdown-body`;
  const split = document.createElement('div');
  split.className = 'onemark-split';
  split.append(editorPane, previewPane);
  container.append(strip.el, split);

  // TM-002 (onemark-5bw.6): links in the preview never navigate this webview.
  // The policy is delegated from the pane itself, so it covers every render
  // and every anchor (renderer-emitted or raw HTML) without re-binding.
  const unbindLinks = attachPreviewLinkPolicy(previewPane);

  // ── Tab state (onemark-4mr.3) ─────────────────────────────────────────────
  const tabs: Tab[] = [];
  const closedStack: SessionTab[] = [];
  let activeId: string | undefined;
  let tabSeq = 0;
  const tabListeners = new Set<() => void>();
  let editorSpellcheck = false;

  // ── Parts ──────────────────────────────────────────────────────────────────
  let frontmatter: ReturnType<typeof createFrontmatterController> | undefined;
  const renderer: PreviewRenderer = createPreviewRenderer({
    engine: options.engine,
    ...(options.highlighter ? { highlighter: options.highlighter } : {}),
    ...(options.renderHtml ? { renderHtml: options.renderHtml } : {}),
    previewPane,
    ...(options.virtualiseThresholdBytes !== undefined
      ? { thresholdBytes: options.virtualiseThresholdBytes }
      : {}),
    afterRender: (source) => frontmatter?.refresh(source),
  });
  const live = createLiveWiring(options.liveScope ?? 'element');

  function tabById(id: string | undefined): Tab | undefined {
    return tabs.find((tab) => tab.id === id);
  }

  function activeTab(): Tab | undefined {
    return tabById(activeId);
  }

  function activeDoc(): string {
    return activeTab()?.view.state.doc.toString() ?? '';
  }

  function makeTab(content: string, ref: DocumentRef | undefined): Tab {
    const tab = makeEditorHost({
      seq: ++tabSeq,
      content,
      editorPane,
      previewPane,
      formatting: options.formatting === true,
      editing: options.editing === true,
      ...(options.assets ? { assets: options.assets } : {}),
      spellcheckOn: editorSpellcheck,
      markdownFactory: () => live.markdownFactory(),
      onDocChanged: (changed) => {
        notifyTabsChanged();
        scheduleRender(changed.view.state.doc.toString());
      },
      isActive: (id) => id === activeId,
    });
    tab.ref = ref;
    return tab;
  }

  function notifyTabsChanged(): void {
    strip.notify(tabs, activeId);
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

  let timer: ReturnType<typeof setTimeout> | undefined;
  let rendering: Promise<void> = Promise.resolve();
  function scheduleRender(source: string): void {
    if (timer !== undefined) clearTimeout(timer);
    if (debounceMs === 0) {
      rendering = rendering.then(() => renderer.render(source)).catch(() => {});
      return;
    }
    timer = setTimeout(() => {
      rendering = rendering.then(() => renderer.render(source)).catch(() => {});
    }, debounceMs);
  }

  function renderActivePreview(): void {
    const tab = activeTab();
    if (tab) scheduleRender(tab.view.state.doc.toString());
  }

  function setActive(tab: Tab | undefined): void {
    for (const other of tabs) other.host.style.display = 'none';
    activeId = tab?.id;
    if (tab) {
      tab.host.style.display = '';
      tab.view.focus();
      // A tab re-entered while Live is the active view re-arms its own
      // decorations (the module is already loaded by then).
      if (live.isWanted() && !tab.liveApplied) live.applyToTab(tab);
    }
  }

  /** Opening into an empty, clean, untitled tab fills it (no tab spam). */
  function reusableEmptyTab(): Tab | undefined {
    const tab = tabById(activeId) ?? tabs[0];
    if (tab && !tab.ref && !tab.dirty && tab.view.state.doc.length === 0) return tab;
    return undefined;
  }

  // ── View state (onemark-76u.2): remembered per document ───────────────────
  let view: DocumentView = defaultView;
  const viewByDoc = new Map<string, DocumentView>();
  const savedPreviewScroll: ScrollBox = { value: 0 };

  function applyViewTo(next: DocumentView): void {
    applyViewToPanes(next, { container, editorPane, previewPane }, savedPreviewScroll, (active) =>
      live.setActive(active, activeTab),
    );
  }

  /** Restores the remembered view of a tab's document (76u.2). */
  function applyViewFor(tab: Tab | undefined): void {
    view = (tab?.ref && viewByDoc.get(tab.ref.id)) ?? defaultView;
    applyViewTo(view);
  }

  // Boot with one empty untitled tab: the shipped app shows the editor
  // immediately, before any document exists.
  {
    const initial = makeTab('', undefined);
    tabs.push(initial);
    setActive(initial);
    notifyTabsChanged();
    applyViewTo(defaultView);
  }

  // Frontmatter panel (onemark-76u.9): dynamic doc access keeps it editing
  // the ACTIVE tab even after a tab switch while the panel is open.
  frontmatter = createFrontmatterController({
    editorPane,
    editing: options.editing === true,
    getDoc: activeDoc,
    applyDoc: (next) => {
      const tab = activeTab();
      if (!tab) return;
      tab.view.dispatch({
        changes: { from: 0, to: tab.view.state.doc.length, insert: next },
        selection: { anchor: frontmatterPanelAnchor(next) },
      });
    },
  });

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
        await renderer.render(content);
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
        return summaryOf(existing, activeId);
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
        await renderer.render(content);
        return summaryOf(reuse, activeId);
      }
      const tab = makeTab(content, ref);
      tabs.push(tab);
      setActive(tab);
      notifyTabsChanged();
      applyViewFor(tab);
      await renderer.render(content);
      return summaryOf(tab, activeId);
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
      await renderer.render(content);
      return summaryOf(tab, activeId);
    },

    newTab(): TabSummary {
      const tab = makeTab('', undefined);
      tabs.push(tab);
      setActive(tab);
      notifyTabsChanged();
      applyViewFor(tab);
      return summaryOf(tab, activeId);
    },

    activateTab(id: string): void {
      const tab = tabById(id);
      if (!tab || tab.id === activeId) return;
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
      if (tab.id === activeId) {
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
      return tabs.map((tab) => summaryOf(tab, activeId));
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
      if (activeDoc().length > 0) void scheduleRendered(activeDoc());
    },

    currentRef(): DocumentRef | undefined {
      return activeTab()?.ref;
    },

    isDirty(): boolean {
      return activeTab()?.dirty ?? false;
    },

    previewHtml(): string {
      return renderer.previewHtml();
    },

    view(): DocumentView {
      return view;
    },

    setView(next: DocumentView): void {
      applyViewTo(next);
      view = next;
      const tab = activeTab();
      if (tab?.ref) viewByDoc.set(tab.ref.id, next);
    },

    setLiveScope(scope): void {
      live.setScope(scope, activeTab);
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
      const frontmatterRows = parseFrontmatter(activeDoc());
      const title =
        frontmatterRows?.find((p) => p.key === 'title')?.value ??
        firstHeading?.textContent ??
        activeTab()?.ref?.name ??
        'export';
      return buildStandaloneHtml(previewPane.innerHTML, css, title);
    },

    print(): void {
      window.print();
    },

    destroy(): void {
      renderer.destroy();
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

  // setTheme re-renders through the debounce chain like a doc change.
  function scheduleRendered(source: string): Promise<void> {
    rendering = rendering.then(() => renderer.render(source)).catch(() => {});
    return rendering;
  }

  return workspace;
}
