/**
 * The workspace module's interface (types only). The entry point
 * `../workspace.ts` re-exports these; everything in this folder is private to
 * the module. Import the workspace only through the entry point.
 */

import type { Compartment, Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { MarkdownEngine } from '@onemark/engine';
import type { DocumentRef, StorageProvider } from '@onemark/storage';
import type { SyntaxHighlighter } from '@onemark/renderer';

import type { AssetSink } from '../assets.js';
import type { FindPart } from '../find-text.js';
import type { RevealScope } from '../live-view/liveView.js';
import type { ThemeChoice } from '../theme.js';
import type { FileFormat } from './file-format.js';

/**
 * The four views of one document (ADR-0025: views are not modes). Read is the
 * GitHub-exact render, Source the raw editor, Split both panes, and Live the
 * inline decorated editor (ADR-0027).
 */
export type DocumentView = 'read' | 'source' | 'split' | 'live';
export const DOCUMENT_VIEWS: readonly DocumentView[] = ['read', 'source', 'split', 'live'];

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
  /** Runs after each render, with the element that holds the new content. */
  onRendered?(root: HTMLElement): void | Promise<void>;
  /** The "+" of the tab strip. Without it, "+" opens an empty tab. */
  onNewTab?(): void;
  /** Asks a question with a named action. Default `window.confirm`. */
  confirm?(message: string, action: string): Promise<boolean>;
  /** A save found a newer file. The text stays in the tab, unsaved. */
  onConflict?(): void;
  /** More CodeMirror extensions for every editor. */
  extensions?: Extension;
  /** Tests pass 0 to skip debounce waits. Default 150 ms (task 1.15). */
  debounceMs?: number;
  prefersDark?: boolean;
  /**
   * Preview HTML bytes above which the pane virtualises (perf ladder rung 4,
   * onemark-7et.2). Default {@linkcode VIRTUALISE_THRESHOLD_BYTES}; tests
   * inject a small value to exercise the path without a huge document.
   */
  virtualiseThresholdBytes?: number;
  /**
   * Autosave (onemark-b97, PRD v2 Writing): a changed tab that has a
   * document writes itself after `intervalMs` without typing, and at the
   * latest `intervalMs` after its first change. Without this option no tab
   * writes by itself. The mode matrix grants autosave to Notes, so a shell
   * stops it for the Viewer with `setAutosave(false)`.
   */
  autosave?: AutosaveOptions;
}

export interface AutosaveOptions {
  /** Quiet period after the last change before a write starts. Default 1000 ms (PRD v2). */
  intervalMs?: number;
}

/**
 * Where the text of a tab stands against its document (onemark-b97):
 * idle (on disk, or no document to write to), pending (changed; the write
 * starts when the quiet period ends), saving, saved, failed (the last write
 * failed; the text is still in the tab).
 */
export type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'failed';

export interface TabSummary {
  id: string;
  title: string;
  dirty: boolean;
  saveState: SaveState;
  active: boolean;
  /** The document id when the tab holds a real document (the watch seam, onemark-g61.11). */
  refId?: string;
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

/** One open document: its own editor state, compartments and visibility host. */
export interface Tab {
  id: string;
  ref: DocumentRef | undefined;
  /** Display title for ref-less tabs (tree snapshots, onemark-4mr.2). */
  title?: string;
  dirty: boolean;
  /** The file as the tab last read or wrote it, byte for byte. */
  diskText: string;
  format: FileFormat;
  /** Write status of the tab's text; autosave owns it (onemark-b97). */
  saveState: SaveState;
  view: EditorView;
  /** Wrapper that owns visibility — CodeMirror's base theme forces
      `display: flex !important` on `.cm-editor`, so the view's own inline
      style cannot hide it (found in the browser, onemark-4mr.3). */
  host: HTMLElement;
  /** Shows the text of a file. The tab is clean afterwards. */
  load(file: string): void;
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
  /** The file moved: tabs of `from`, or of files below it, follow to `to`. */
  relocate(from: string, to: string): void;
  /** The file is gone: closes its tab, or the tabs of files below it. */
  closePath(path: string): void;
  /**
   * Compares each open tab with its file. A clean tab takes the new text. A
   * tab with unsaved text asks `keepMine` first. The app's own writes never
   * count as a change.
   */
  syncWithDisk(keepMine: (title: string) => Promise<boolean>): Promise<void>;
  activateTab(id: string): void;
  /**
   * Closes a tab. With autosave on, a changed tab saves its text first. A
   * tab that is still dirty asks `confirmDirty`; a refusal keeps the tab
   * and resolves false. A clean tab closes without asking.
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
  /** Writes the text of the active tab now. It waits for a write in flight. */
  save(): Promise<DocumentRef | undefined>;
  /**
   * Starts or stops autosave for every tab (the mode matrix: Notes yes,
   * Viewer no). Stopping ends the quiet periods. A write in flight lands,
   * and `save` still writes.
   */
  setAutosave(on: boolean): void;
  /**
   * Writes every changed tab that has a document now (hide, unload).
   * Does nothing while autosave is off. Resolves false when a write failed;
   * that tab keeps its text and its dirty marker.
   */
  flushSaves(): Promise<boolean>;
  /** `palette` is a name of the design tokens; without it, GitHub's colours. */
  setTheme(choice: ThemeChoice, palette?: string): void;
  currentRef(): DocumentRef | undefined;
  isDirty(): boolean;
  previewHtml(): string;
  /** The note in Read in parts, for a search. */
  findParts(): FindPart[];
  /** Opens the search panel of the editor. */
  openFind(): void;
  /** Draws Markdown as Read does, for a place outside the note. `mounted` replaces `onRendered`. */
  drawBlock(markdown: string, mounted?: (root: HTMLElement) => void | Promise<void>): Promise<HTMLElement>;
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
   * Standalone HTML (onemark-76u.9): a sanitised body plus the theme CSS, in
   * one file. Without a page it is the current preview.
   */
  exportHtml(): Promise<string>;
  /** The rules that a drawn note needs outside the app. */
  exportCss(): string;
  /** Print the preview (PDF via the browser's print dialog, print CSS). */
  print(): void;
  destroy(): void;
}
