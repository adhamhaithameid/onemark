/**
 * The external-change rule (onemark-g61.11, MVB 2.3; PRD v2 Writing: "if a
 * file changes on disk, a clean tab reloads and a dirty tab asks the
 * user"). The watcher (WatchCore on the desktop) calls the returned handler
 * with the changed document. The handler re-reads the file and compares it
 * with the tab's text: equal means the app's own autosave wrote it, so the
 * event must not reload or prompt. A real change resolves through
 * `resolveConflict` semantics: clean reloads, dirty asks.
 */

import type { DocumentRef } from '@onemark/storage';

/** What the handler needs to know about the one open tab for a document. */
export interface ExternalChangeTab {
  /** The tab's current editor text. */
  text(): string;
  /** Whether the tab carries unsaved changes. */
  dirty(): boolean;
  /** Loads the document from disk into the tab. */
  reload(): Promise<void>;
}

export interface ExternalChangeHandlerDependencies {
  /** The file's content on disk right now. */
  read(ref: Pick<DocumentRef, 'path'>): Promise<string>;
  /** The open tab for the document, when one exists. */
  tabFor(ref: Pick<DocumentRef, 'id'>): ExternalChangeTab | undefined;
  /** The dirty-tab prompt, naming the document; a refusal keeps the local text. */
  askReload(ref: Pick<DocumentRef, 'name' | 'path'>): Promise<boolean>;
}

export function createExternalChangeHandler(deps: ExternalChangeHandlerDependencies) {
  return async function onChanged(ref: Pick<DocumentRef, 'id' | 'path' | 'name'>): Promise<void> {
    const tab = deps.tabFor(ref);
    if (!tab) return;
    const disk = await deps.read(ref);
    // Equal text is the app's own write: no reload, no prompt.
    if (disk === tab.text()) return;
    if (!tab.dirty()) {
      await tab.reload();
      return;
    }
    if (await deps.askReload(ref)) await tab.reload();
  };
}
