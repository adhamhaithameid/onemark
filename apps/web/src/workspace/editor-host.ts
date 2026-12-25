/**
 * Editor hosts (onemark-4mr.3): one CodeMirror view per open tab, wrapped in
 * a host element that owns visibility — CodeMirror's base theme forces
 * `display: flex !important` on `.cm-editor`, so the view's own inline style
 * cannot hide it (found in the browser). The host also carries the optional
 * formatting toolbar (onemark-76u.4) so it hides with its tab.
 */

import { Compartment, EditorState, Transaction, type Extension } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import type { LanguageSupport } from '@codemirror/language';

import { createFormattingToolbar, formatting } from '../formatting.js';
import { editingExtensions } from '../editing.js';
import type { AssetSink } from '../assets.js';
import { bindScrollSync } from './scroll-sync.js';
import { formatOf, toEditor } from './file-format.js';
import type { Tab } from './types.js';

export interface EditorHostParams {
  /** Zero-padded sequence number for a stable tab id. */
  seq: number;
  content: string;
  editorPane: HTMLElement;
  /** Attach the GFM formatting toolbar and its shortcut keymap (76u.4). */
  formatting: boolean;
  /** Editing features: spellcheck, find panel, RTL/bidi, slash, tables (76u.6–8). */
  editing: boolean;
  /** Where pasted image bytes go (76u.7); without a sink image paste is inert. */
  assets?: AssetSink;
  /** More extensions from the shell. */
  extensions?: Extension;
  /** Current spellcheck preference, read at creation (onemark-4mr.7). */
  spellcheckOn: boolean;
  /**
   * The parser config for this tab. The live wiring supplies a factory so a
   * tab created after the first Live switch already carries the Lezer
   * extensions (76u.11).
   */
  markdownFactory: () => LanguageSupport;
  previewPane: HTMLElement;
  /** Drives the shared preview from the active tab (dirty marking is local). */
  /** The user or a command scrolled the text. */
  onScroll: (tab: Tab) => void;
  onDocChanged: (tab: Tab) => void;
  /** Every changed tab reports here, also a hidden one: autosave saves it (onemark-b97). */
  onDirty: (tab: Tab) => void;
  /** Whether this id is the active tab (only the active tab drives preview). */
  isActive: (id: string) => boolean;
}

/** Creates the tab object (without `ref`/`title` — the caller assigns those). */
export function makeEditorHost(params: EditorHostParams): Tab {
  const id = `tab-${params.seq}`;
  const holder: { tab?: Tab } = {};
  const host = document.createElement('div');
  host.className = 'om-editor-host';
  const liveComp = new Compartment();
  const langComp = new Compartment();
  const stateOf = (file: string): EditorState =>
    EditorState.create({
    doc: toEditor(file),
    extensions: [
      lineNumbers(),
      highlightActiveLine(),
      history(),
      // Formatting shortcuts must win over the defaults (onemark-76u.4).
      ...(params.formatting ? [formatting()] : []),
      // Editing features (76u.8): spellcheck + dir=auto always active when
      // opted in; the find panel itself loads lazily on Mod-F.
      ...(params.editing ? editingExtensions(params.assets) : []),
      ...(params.extensions ? [params.extensions] : []),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      EditorView.lineWrapping,
      // Each line follows its own text: Arabic right to left, code left to right.
      EditorView.perLineTextDirection.of(true),
      // The markdown parser sits in a compartment so the Live view can add
      // the alert/math/footnote/emoji Lezer extensions when it loads
      // (onemark-76u.11) — the base config stays extension-free for the
      // static Viewer entry.
      langComp.of(params.markdownFactory()),
      // The Live view (ADR-0027) plugs in here when the view switches to
      // 'live'; empty in every other view so the code stays out of the way.
      liveComp.of([]),
      EditorView.contentAttributes.of({ spellcheck: params.spellcheckOn ? 'true' : 'false', 'aria-label': 'Note text' }),
      EditorView.updateListener.of((update) => {
        const tab = holder.tab;
        if (!tab || !update.docChanged) return;
        // Loading a file is not an edit; the loader renders it.
        if (update.transactions.every((tr) => tr.annotation(Transaction.addToHistory) === false)) return;
        tab.dirty = true;
        params.onDirty(tab);
        // Only the visible tab drives the shared preview pane.
        if (params.isActive(tab.id)) params.onDocChanged(tab);
      }),
    ],
  });
  const view = new EditorView({ parent: host, state: stateOf(params.content) });
  // The formatting toolbar sits above its tab's editor (onemark-76u.4); it
  // binds this tab's view and hides with the host when the tab is inactive.
  if (params.formatting) {
    host.classList.add('has-formatting-bar');
    host.prepend(createFormattingToolbar(view));
  }
  params.editorPane.append(host);
  const tab: Tab = {
    id,
    ref: undefined,
    dirty: false,
    diskText: params.content,
    format: formatOf(params.content),
    saveState: 'idle',
    view,
    host,
    unbindScroll: bindScrollSync(view.scrollDOM, () => params.onScroll(tab)),
    liveComp,
    langComp,
    load(file) {
      if (view.inView) {
        // On screen: a change keeps the scroll position and the cursor.
        const { head } = view.state.selection.main;
        const text = toEditor(file);
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: text },
          selection: { anchor: Math.min(head, text.length) },
          // Loading is not an edit: undo must never return to the old text.
          annotations: Transaction.addToHistory.of(false),
        });
      } else {
        // Hidden, CodeMirror would draw every line of a changed document:
        // 36,000 for a 1 MB note. A new state draws only the first screen.
        const spellcheck = view.contentDOM.getAttribute('spellcheck');
        view.setState(stateOf(file));
        if (spellcheck !== null) view.contentDOM.setAttribute('spellcheck', spellcheck);
        tab.liveApplied = false;
        tab.extApplied = false;
      }
      tab.dirty = false;
      tab.diskText = file;
      tab.format = formatOf(file);
    },
    liveApplied: false,
    extApplied: false,
  };
  holder.tab = tab;
  // Only the active tab's editor is visible; the others keep their state.
  host.style.display = 'none';
  return tab;
}
