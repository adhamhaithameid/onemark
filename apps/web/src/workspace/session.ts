/**
 * Tab session persistence (onemark-4mr.3 restore): export the open tab list,
 * restore it by matching stored documents, and reopen recently closed tabs.
 * Matching is by path first, then by name; missing documents are skipped.
 */

import type { DocumentRef, StorageProvider } from '@onemark/storage';

import type { SessionTab, Tab, TabSummary, Workspace } from './types.js';

export function exportSession(tabs: readonly Tab[]): SessionTab[] {
  return tabs
    .filter((tab) => tab.ref)
    .map((tab) => ({ name: tab.ref?.name ?? '', path: tab.ref?.path ?? '' }));
}

function matchRef(all: readonly DocumentRef[], entry: SessionTab): DocumentRef | undefined {
  return all.find((doc) => doc.path === entry.path) ?? all.find((doc) => doc.name === entry.name);
}

export async function restoreSession(
  entries: readonly SessionTab[],
  storage: StorageProvider,
  workspace: Pick<Workspace, 'openInTab' | 'activateTab'>,
): Promise<void> {
  const all = await storage.list();
  let first = true;
  for (const entry of entries) {
    const ref = matchRef(all, entry);
    if (!ref) continue;
    const summary = await workspace.openInTab(ref);
    if (first) {
      workspace.activateTab(summary.id);
      first = false;
    }
  }
}

export async function reopenClosedTab(
  entry: SessionTab | undefined,
  storage: StorageProvider,
  workspace: Pick<Workspace, 'openInTab'>,
): Promise<TabSummary | undefined> {
  if (!entry) return undefined;
  const all = await storage.list();
  const ref = matchRef(all, entry);
  if (!ref) return undefined;
  return workspace.openInTab(ref);
}
