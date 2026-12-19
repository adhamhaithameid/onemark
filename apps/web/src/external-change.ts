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

/** The slice of the workspace the bridge needs (tests drive a fake). */
export interface WorkspaceForWatch {
  tabs(): ReadonlyArray<{ id: string; refId?: string; dirty: boolean; title: string }>;
  tabState(id: string): { text: string } | undefined;
  openDocument(ref: DocumentRef): Promise<void>;
}

/**
 * Builds the handler's dependencies over the workspace (onemark-g61.11):
 * the tab lookup by ref id, the live dirty flag, and the reload through
 * `openDocument`, which replaces the document of a single-tab workspace and
 * activates and reloads it in a multi-tab one.
 */
export function createWorkspaceBridge(
  workspace: WorkspaceForWatch,
  readByPath: (path: string) => Promise<string>,
): ExternalChangeHandlerDependencies {
  return {
    read: (ref) => readByPath(ref.path),
    tabFor: (ref) => {
      const summary = workspace.tabs().find((tab) => tab.refId === ref.id);
      if (!summary) return undefined;
      const fullRef: DocumentRef = {
        id: ref.id,
        name: summary.title,
        path: summary.refId ?? ref.id,
        size: 0,
        modifiedAt: 0,
      };
      return {
        text: () => workspace.tabState(summary.id)?.text ?? '',
        dirty: () => workspace.tabs().some((tab) => tab.id === summary.id && tab.dirty),
        reload: () => workspace.openDocument(fullRef),
      };
    },
    askReload: (ref) =>
      Promise.resolve(
        window.confirm(`"${ref.name}" changed on disk. Reload it and lose your local changes?`),
      ),
  };
}

/** The slice of the desktop provider the watch needs (tests drive a fake). */
export interface DesktopProviderWatch {
  readonly capabilities: { canWatch: boolean };
  read(ref: DocumentRef): Promise<string>;
  watch(ref: DocumentRef, onChange: () => void): Promise<() => void>;
}

/**
 * The desktop external-change watch, assembled (onemark-g61.11): the
 * handler over the workspace bridge, plus the one-at-a-time watch arm whose
 * late-resolving subscription supersedes the previous one. `desktop` is
 * undefined on web; the arm then never arms and the handler never fires.
 */
export function createExternalChangeWatch(
  workspace: WorkspaceForWatch,
  desktop: DesktopProviderWatch | undefined,
) {
  const onChanged = createExternalChangeHandler(
    createWorkspaceBridge(workspace, (path) => {
      if (!desktop) throw new Error('no desktop provider');
      return desktop.read({
        id: path,
        name: path.split('/').pop() ?? path,
        path,
        size: 0,
        modifiedAt: 0,
      });
    }),
  );
  let unwatch: (() => void) | undefined;
  let token = 0;
  return {
    onChanged,
    /** Arms the per-document watch; the last armed document wins. */
    arm(ref: DocumentRef): void {
      const current = ++token;
      unwatch?.();
      unwatch = undefined;
      if (!desktop?.capabilities.canWatch) return;
      // The subscription resolves late: a stale one unwatches itself, the
      // current one stores its handle so the next arm can release it.
      void desktop.watch(ref, () => void onChanged(ref)).then((stop) => {
        if (current === token) unwatch = stop;
        else stop();
      });
    },
  };
}
