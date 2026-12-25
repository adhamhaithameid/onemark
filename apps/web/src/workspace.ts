/**
 * The workspace: the tabbed document surface shared by both shells.
 *
 * Split view (task 1.15), debounced live preview, save to the recent-files
 * store (1.17), theme application (1.18), proportional scroll sync (1.16),
 * tabs (onemark-4mr.3), views (onemark-76u.2), formatting/editing/live-view
 * opt-ins (76u.4/6/7/8/11), preview virtualisation (7et.2), the frontmatter
 * panel (76u.9) and autosave (onemark-b97). The implementation lives in
 * `./workspace/` — this entry point is the module's only public surface;
 * tests and shells import from here.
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
import { toFile } from './workspace/file-format.js';
import { createTabAutosave } from './workspace/autosave.js';
import { applyView as applyViewToPanes, type ScrollBox } from './workspace/views.js';
import { createPreviewPlaces, keepInEditor, placeInEditor, type Place } from './workspace/place.js';
import { createLiveWiring } from './workspace/live.js';
import { openFind } from './editing.js';
import { createPreviewRenderer, type PreviewRenderer } from './workspace/preview.js';
import {
  createFrontmatterController,
  frontmatterPanelAnchor,
} from './workspace/frontmatter-panel.js';
import {
  dispatchSelectionRange,
  insertGfm,
  placeCursor,
  scrollToLine,
  setTabScroll,
  tabState,
  type GfmKind,
} from './workspace/tab-commands.js';
import { exportSession, reopenClosedTab, restoreSession } from './workspace/session.js';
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
  SaveState,
  SessionTab,
  TabSummary,
  Workspace,
  WorkspaceOptions,
} from './workspace/types.js';

/** True for `folder` itself and for every path inside it. */
const isAtOrBelow = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(`${folder}/`);

const EDITOR_PANE_CLASS = 'onemark-editor-pane';
const PREVIEW_PANE_CLASS = 'onemark-preview-pane';

export function createWorkspace(options: WorkspaceOptions): Workspace {
  const { container } = options;
  const storage: StorageProvider | undefined = options.storage;
  const debounceMs = options.debounceMs ?? 150;
  const defaultView: DocumentView = options.defaultView ?? 'split';

  container.classList.add('onemark-workspace');
  const strip = createTabstrip({
    onNew: () => (options.onNewTab ? options.onNewTab() : void workspace.newTab()),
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
  const { confirm } = options;
  const unbindLinks = attachPreviewLinkPolicy(
    previewPane,
    confirm ? { confirm: (message) => confirm(message, 'Open') } : {},
  );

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
    ...(options.onRendered ? { onMounted: options.onRendered } : {}),
  });
  const live = createLiveWiring(options.liveScope ?? 'element', (markdown) => renderer.drawBlock(markdown));

  // Autosave (onemark-b97): one write queue per tab. A shell turns it on
  // for Notes and off for the Viewer.
  const tabAutosave = storage
    ? createTabAutosave({
        storage,
        enabled: options.autosave !== undefined,
        ...(options.autosave?.intervalMs !== undefined
          ? { intervalMs: options.autosave.intervalMs }
          : {}),
        tabs: () => tabs,
        onChange: notifyTabsChanged,
        ...(options.onConflict ? { onConflict: options.onConflict } : {}),
      })
    : undefined;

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
      ...(options.extensions ? { extensions: options.extensions } : {}),
      spellcheckOn: editorSpellcheck,
      markdownFactory: () => live.markdownFactory(),
      onDirty: (changed) => tabAutosave?.touch(changed),
      onScroll: (changed) => {
        if (view === 'split' && changed.id === activeId) previewPlaces.show(placeInEditor(changed.view));
      },
      onDocChanged: () => {
        notifyTabsChanged();
        scheduleRender();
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
    if (options.confirm) return options.confirm('Close this note without saving your changes?', 'Close');
    // No shell-provided dialog (jsdom, plain embedding): refuse rather than
    // lose text. Real shells pass a styled confirm (PRD: a dirty tab asks).
    if (typeof window.confirm !== 'function') return Promise.resolve(false);
    return Promise.resolve(
      window.confirm('Close tab with unsaved changes?') === true,
    );
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  let rendering: Promise<void> = Promise.resolve();
  /** Renders after a pause. The note is read then: it can be another one. */
  function scheduleRender(): void {
    clearTimeout(timer);
    const run = (): void => {
      rendering = rendering.then(() => renderer.render(activeDoc())).catch(() => {});
    };
    if (debounceMs === 0) run();
    else timer = setTimeout(run, debounceMs);
  }

  function renderActivePreview(): void {
    if (activeTab()) scheduleRender();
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

  /**
   * Puts loaded text into a tab. The text is on disk already: the tab is
   * clean, and its change starts no autosave quiet period.
   */
  function loadInto(tab: Tab, content: string): void {
    tab.load(content);
    tabAutosave?.forget(tab);
    if (tab.id === activeId && live.isWanted() && !tab.liveApplied) live.applyToTab(tab);
  }

  // ── View state (onemark-76u.2): remembered per document ───────────────────
  let view: DocumentView = defaultView;
  const viewByDoc = new Map<string, DocumentView>();
  const savedPreviewScroll: ScrollBox = { value: 0 };
  const previewPlaces = createPreviewPlaces(previewPane, activeDoc);

  function applyViewTo(next: DocumentView): void {
    applyViewToPanes(next, { container, editorPane, previewPane }, savedPreviewScroll, (active) =>
      live.setActive(active, activeTab),
    );
  }

  /** Room for one line of text above the bottom of a view. */
  const LINE_ROOM = 40;

  /**
   * Another view of the same note, at the same place. The cursor stays when it
   * is on the screen; from Read it goes to the text that the user looks at.
   */
  function switchView(next: DocumentView): void {
    const tab = activeTab();
    const isFromRead = view === 'read';
    let place: Place | undefined;
    let isCursorSeen = true;
    if (tab && isFromRead) {
      const line = tab.view.state.doc.lineAt(tab.view.state.selection.main.head).number;
      const y = previewPlaces.heightOf(line);
      const box = previewPane.getBoundingClientRect();
      // A page that is not on the screen says nothing about the cursor.
      // Seen is seen, also at the very bottom: else the cursor would move away.
      isCursorSeen = box.height === 0 || (y >= box.top && y < box.bottom);
      // The whole line must fit above the bottom of the next view.
      place = isCursorSeen ? { line, y: box.height === 0 ? y : Math.min(y, box.bottom - LINE_ROOM) } : previewPlaces.top();
    } else if (tab) place = placeInEditor(tab.view);
    const show = (): void => {
      if (!tab || !place || view !== next || activeId !== tab.id) return;
      if (next !== 'read') keepInEditor(tab.view, place, isFromRead && !isCursorSeen);
      if (next === 'read' || next === 'split') previewPlaces.show(place);
    };
    applyViewToPanes(next, { container, editorPane, previewPane }, savedPreviewScroll, (active) => live.setActive(active, activeTab, show));
    view = next;
    show();
  }

  /** Restores the remembered view of a tab's document (76u.2). */
  let viewedDocKey: string | undefined;
  function applyViewFor(tab: Tab | undefined): void {
    // The saved preview scroll belongs to one document's view switches; a
    // different document must not inherit the previous one's offset.
    const docKey = tab ? (tab.ref?.id ?? `tab-${tab.id}`) : undefined;
    if (docKey !== viewedDocKey) {
      viewedDocKey = docKey;
      savedPreviewScroll.value = 0;
    }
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
        if (tab.dirty) {
          // A dirty tab never loses text silently: the document opens beside
          // it as its own tab instead of replacing the typed content.
          await workspace.openInTab(ref);
          return;
        }
        loadInto(tab, content);
        tab.ref = ref;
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
        loadInto(reuse, content);
        reuse.ref = ref;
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
        loadInto(reuse, content);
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
      // The shared panes belong to the active tab: re-render the (empty)
      // document so the old tab's preview and frontmatter panel go with it.
      renderActivePreview();
      return summaryOf(tab, activeId);
    },

    relocate(from: string, to: string): void {
      for (const tab of tabs) {
        const path = tab.ref?.path;
        if (!tab.ref || path === undefined || !isAtOrBelow(path, from)) continue;
        const next = to + path.slice(from.length);
        const remembered = viewByDoc.get(tab.ref.id);
        viewByDoc.delete(tab.ref.id);
        if (remembered) viewByDoc.set(next, remembered);
        tab.ref = { ...tab.ref, id: next, path: next, name: next.split('/').pop() ?? next };
      }
      viewedDocKey = activeTab()?.ref?.id ?? viewedDocKey;
      notifyTabsChanged();
    },

    closePath(path: string): void {
      for (const tab of tabs.filter((t) => t.ref && isAtOrBelow(t.ref.path, path))) {
        // Clean first: closing must not write the file back.
        tabAutosave?.forget(tab);
        tab.dirty = false;
        void workspace.closeTab(tab.id);
      }
    },

    async syncWithDisk(keepMine): Promise<void> {
      if (!storage) return;
      for (const tab of [...tabs]) {
        const ref = tab.ref;
        if (!ref || tab.saveState === 'saving') continue;
        const disk = await storage.read(ref).catch(() => undefined);
        // A deleted file keeps its tab: the text may exist nowhere else.
        if (disk === undefined || disk === tab.diskText || !tabs.includes(tab)) continue;
        if (disk === toFile(tab.view.state.doc.toString(), tab.format)) {
          tab.diskText = disk;
          continue;
        }
        if (tab.dirty && (await keepMine(ref.name))) {
          tab.diskText = disk; // asked and answered for this version
          tabAutosave?.touch(tab);
          continue;
        }
        loadInto(tab, disk);
        if (tab.id === activeId) renderActivePreview();
        notifyTabsChanged();
      }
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
      if (tab.dirty && tab.ref && tabAutosave?.enabled()) {
        // Autosave is on: the text goes to disk first. Only a failed write
        // still asks, and the tab keeps its text when the answer is no.
        await tabAutosave.saveNow(tab).catch(() => false);
      }
      if (tab.dirty && opts?.confirmDirty) {
        const confirmed = await opts.confirmDirty();
        if (!confirmed) return false;
      }
      if (tab.ref) closedStack.push({ name: tab.ref.name, path: tab.ref.path });
      tabAutosave?.forget(tab);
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
      return tabState(tabById(id));
    },

    placeCursor(id: string, anchor: number): void {
      placeCursor(tabById(id), anchor);
    },

    setTabScroll(id: string, scrollTop: number): void {
      setTabScroll(tabById(id), scrollTop);
    },

    setSpellcheck(on: boolean): void {
      editorSpellcheck = on;
      for (const tab of tabs) tab.view.contentDOM.setAttribute('spellcheck', String(on));
    },

    dispatchSelectionRange(id: string, length: number): void {
      dispatchSelectionRange(tabById(id), length);
    },

    insertGfm(kind: GfmKind): void {
      insertGfm(activeTab(), kind);
    },

    scrollToLine(id: string, line: number): void {
      scrollToLine(tabById(id), line);
    },

    previewHeadingElements(): HTMLElement[] {
      const all = previewPane.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6');
      return [...all].filter((heading) => !heading.closest('.om-embed'));
    },

    exportSession(): SessionTab[] {
      return exportSession(tabs);
    },

    async restoreSession(entries: SessionTab[]): Promise<void> {
      if (!storage) throw new Error('no storage attached');
      await restoreSession(entries, storage, workspace);
    },

    async reopenClosedTab(): Promise<TabSummary | undefined> {
      if (!storage) throw new Error('no storage attached');
      return reopenClosedTab(closedStack.pop(), storage, workspace);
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
      if (!tabAutosave || !tab?.ref) return undefined;
      // The write queue of the tab puts this after any autosave write.
      await tabAutosave.saveNow(tab);
      notifyTabsChanged();
      return tab.ref;
    },

    setAutosave(on: boolean): void {
      tabAutosave?.setEnabled(on);
    },

    flushSaves(): Promise<boolean> {
      return tabAutosave ? tabAutosave.flushAll() : Promise.resolve(true);
    },

    setTheme(choice: ThemeChoice, palette): void {
      // The system is asked each time: it can change while the app runs.
      const prefersDark =
        options.prefersDark ?? (typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);
      const before = document.documentElement.dataset['theme'];
      // Another setting changed: the same colours need no new drawing.
      if (applyTheme(document, choice, prefersDark, palette) === before) return;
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

    findParts: () => renderer.findParts(),

    openFind(): void {
      const tab = activeTab();
      tab?.view.focus();
      tab?.view.dispatch({ effects: openFind.of(null) });
    },

    drawBlock: (markdown, mounted) => renderer.drawBlock(markdown, mounted),

    view(): DocumentView {
      return view;
    },

    setView(next: DocumentView): void {
      if (next === view) applyViewTo(next);
      else switchView(next);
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

    exportCss(): string {
      const code = document.getElementById('code-colours')?.textContent ?? '';
      try {
        const link = document.getElementById('theme-active') as HTMLLinkElement | null;
        return [...[...(link?.sheet?.cssRules ?? [])].map((r) => r.cssText), code].join('\n');
      } catch {
        return code; // no sheet: export unstyled rather than fail
      }
    },

    async exportHtml(): Promise<string> {
      const firstHeading = previewPane.querySelector('h1');
      const frontmatterRows = parseFrontmatter(activeDoc());
      const title =
        frontmatterRows?.find((p) => p.key === 'title')?.value ??
        firstHeading?.textContent ??
        activeTab()?.ref?.name ??
        'export';
      return buildStandaloneHtml(renderer.previewHtml(), workspace.exportCss(), title);
    },

    print(): void {
      window.print();
    },

    destroy(): void {
      tabAutosave?.dispose();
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
