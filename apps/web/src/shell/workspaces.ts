/**
 * The library's Workspaces section (PRD v2 Library must #1, onemark-mw1):
 * named folders the user added, restored at the next launch. On web a
 * workspace root is a named subdirectory of the OPFS app tree (the root
 * handle string is the directory name; ADR-0031 keeps the LIST in app
 * data, never localStorage). The desktop face reads real folders through
 * its own provider (onemark-o26) and does not use this section yet.
 *
 * Interaction contract: clicking a workspace attaches its provider to the
 * sidebar tree and marks it most-recently-opened; adding creates the OPFS
 * subdirectory and the store entry in one step; removing forgets the
 * ENTRY only — the folder and its documents stay.
 */

import { OpfsStorage, type OpfsDirectoryHandle, type TreeStorageProvider, type Workspace, type WorkspaceStore } from '@onemark/storage';

export interface WorkspacesOptions {
  store: WorkspaceStore;
  /** The OPFS app tree root; workspace folders are its named children. */
  opfsRoot: OpfsDirectoryHandle;
  /** Swaps the sidebar tree to the workspace's provider. */
  onAttach(storage: TreeStorageProvider, workspace: Workspace): void;
}

export interface WorkspacesSection {
  el: HTMLElement;
  refresh(): Promise<void>;
}

export function createWorkspacesSection(options: WorkspacesOptions): WorkspacesSection {
  const el = document.createElement('section');
  el.className = 'om-workspaces';
  el.setAttribute('aria-label', 'Workspaces');

  const head = document.createElement('div');
  head.className = 'om-workspaces-head';
  const title = document.createElement('span');
  title.className = 'om-workspaces-title';
  title.textContent = 'Workspaces';
  head.append(title);
  el.append(head);

  const list = document.createElement('ul');
  list.className = 'om-workspaces-list';
  el.append(list);

  // Adding needs no OS dialog on web: a named folder inside the app tree.
  const form = document.createElement('div');
  form.className = 'om-workspaces-add';
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.name = 'om-workspace-name';
  nameInput.placeholder = 'New workspace name';
  nameInput.setAttribute('aria-label', 'New workspace name');
  const add = document.createElement('button');
  add.type = 'button';
  add.textContent = 'Add';
  add.addEventListener('click', () => {
    void addNamed(nameInput.value);
    nameInput.value = '';
  });
  form.append(nameInput, add);
  el.append(form);

  async function addNamed(rawName: string): Promise<void> {
    const name = rawName.trim();
    if (name === '') return;
    const dir = await options.opfsRoot.getDirectoryHandle(name, { create: true });
    let workspace: Workspace;
    try {
      workspace = await options.store.add({ name, root: { provider: 'opfs', handle: name } });
    } catch {
      // A workspace for this root already exists: keep the folder, say so.
      nameInput.placeholder = `"${name}" is already a workspace`;
      return;
    }
    await refresh();
    void open(workspace);
    void dir; // the created directory is materialised on first open
  }

  async function open(workspace: Workspace): Promise<void> {
    const dir = await options.opfsRoot.getDirectoryHandle(workspace.root.handle);
    await options.store.markOpened(workspace.id);
    options.onAttach(new OpfsStorage(dir), workspace);
    void refresh();
  }

  async function refresh(): Promise<void> {
    const workspaces = await options.store.list();
    list.replaceChildren(
      ...workspaces.map((ws) => {
        const row = document.createElement('li');
        row.className = 'om-workspace-row';
        const open_ = document.createElement('button');
        open_.type = 'button';
        open_.className = 'om-workspace-open';
        open_.textContent = ws.name;
        open_.addEventListener('click', () => void open(ws));
        const forget = document.createElement('button');
        forget.type = 'button';
        forget.className = 'om-workspace-forget';
        forget.textContent = '×';
        forget.setAttribute('aria-label', `Forget workspace ${ws.name} (the folder and its documents stay)`);
        forget.addEventListener('click', () => {
          void options.store.remove(ws.id).then(() => refresh());
        });
        row.append(open_, forget);
        return row;
      }),
    );
  }

  void refresh();
  return { el, refresh };
}
