import type { Workspace, WorkspaceRoot, WorkspaceStore } from './workspace.js';

/**
 * Desktop WorkspaceStore stub (onemark-g61.2). Every method throws: an
 * honest "not implemented", never a silent lie. The real adapter persists the
 * workspace list as JSON in the Tauri app-data dir and stores
 * security-scoped bookmarks so folder roots survive relaunch without
 * re-prompting — tracked as bead onemark-o26. It must pass the same
 * `workspaceStoreContract` with a `reopen` fixture wired over the real file.
 */
const notImplemented = (method: string): Error =>
  new Error(`DesktopWorkspaceStore.${method} is not implemented yet (bead onemark-o26)`);

export class DesktopWorkspaceStore implements WorkspaceStore {
  async list(): Promise<Workspace[]> {
    throw notImplemented('list');
  }

  async get(_id: string): Promise<Workspace | undefined> {
    throw notImplemented('get');
  }

  async add(_input: { name: string; root: WorkspaceRoot }): Promise<Workspace> {
    throw notImplemented('add');
  }

  async rename(_id: string, _newName: string): Promise<Workspace> {
    throw notImplemented('rename');
  }

  async markOpened(_id: string): Promise<Workspace> {
    throw notImplemented('markOpened');
  }

  async remove(_id: string): Promise<void> {
    throw notImplemented('remove');
  }
}
