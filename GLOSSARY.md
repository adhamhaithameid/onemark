# OneMark

One app, two modes (Viewer and Notes), over one shared core: a GitHub-exact
markdown engine plus a folder library. This glossary holds the words the
project means by its domain terms.

## Language

### Modes (ADR-0025)

**Viewer mode**:
The GitHub-exact reading mode. One document, no library, no app metadata.
_Avoid_: Read mode (that is a view, not a mode)

**Notes mode**:
The library mode: workspaces, tabs, favourites, recents, Live writing.
_Avoid_: Editor mode, Bear mode

**View**:
One of Read, Source, Split, Live — a way to show one document. Views are not
modes; both modes offer them.
_Avoid_: Mode (for views)

### Library (Notes mode)

**Workspace**:
One folder the user added to the Notes library. The app restores the
workspace list at launch.
_Avoid_: Vault, project, root (for the workspace itself)

**Workspace root**:
The folder reference behind a workspace: a provider plus that provider's
opaque handle.
_Avoid_: Bookmark, path (a handle is not a path)

**Workspace store**:
The app-data persistence for the workspace list. Never localStorage.
_Avoid_: Settings, prefs

**Favourite**:
A bookmark on a file in a workspace, shown in the library's Favourites
section, oldest favourite first (ADR-0028). Lives in app data, never in the
user's folder.
_Avoid_: Star, like

**Pin**:
A marker that sticks a file to the top of its folder listing in the tree.
Independent of favourite: one file can carry both.
_Avoid_: Freeze, tack

**Recent**:
A file opened at least once, listed most-recently-opened first and capped at
50 entries per workspace (ADR-0028).
_Avoid_: History

**Library store**:
The app-data persistence for favourites, pins, and recents — one entry per
(workspace id, path), following in-app renames and moves (ADR-0028).
_Avoid_: Metadata DB, sidecar (there are no sidecars)

**Tab**:
One open document in the Notes shell, with a dirty marker. Distinct from a
workspace.
_Avoid_: Session

**Quick open**:
The filename search that finds a file by typed name (Cmd+P).
_Avoid_: Fuzzy finder, palette (the palette is a different surface)

**Full-text search**:
The content search over document text, ranked whole-query matches first.
Distinct from quick open, which matches names only.
_Avoid_: Grep, find-in-files

### Storage

**StorageProvider**:
The interface that hides the platform's file store (memory, OPFS, folder)
behind one surface, so the UI branches on capabilities, never on platform.
_Avoid_: Backend, driver

**TreeEntry**:
One node of a provider's folder tree: file or folder, with path, size, and
modified time.
_Avoid_: Node, item

**Watch batch**:
One coalesced set of tree changes, delivered after a burst of file events
goes quiet. The unit a consumer applies to update the tree and the tabs.
_Avoid_: Event stream, tick

**App tree**:
The OPFS sandbox tree the app owns on every browser (`OpfsStorage`). Restored
across launches; the import/export route into and out of it is the Safari
fallback (ADR-0007, g61.6).
_Avoid_: Internal storage, cache

**Picked folder**:
A real folder the user chose through the File System Access API on Chromium
(`FsaStorage`). Browsers without the picker show import/export instead;
nothing sniffs the platform — the UI branches on features.
_Avoid_: Mounted folder, local folder

### Document pipeline

**Sanitiser**:
The fail-closed step that makes rendered HTML safe (ADR-0022, ADR-0014).
Needs a complete DOM; throws when it cannot sanitise.
_Avoid_: Cleaner, escaper

**Quick note**:
A short note on a coloured card. It is a Markdown file in the folder
`Quick Notes`, and `color:` in its front matter is the colour of the card.
_Avoid_: Sticky note, memo

**Theme**:
The colours of the app: a light and a dark side. It holds no CSS.
_Avoid_: Skin, palette (in text for users)

**Look**:
The shape of the app: OneMark, Liquid Glass or Material 3. Users see it as
"Style". Each look works with each theme.

**Golden corpus**:
The frozen set of documents the fidelity gates run against. Tagging a
known-gap is annotation; re-selecting documents is a decision.
_Avoid_: Fixtures, test data

---

## Known name collision (pending)

The v1 object assembled in `apps/web/src/workspace.ts` — the split-pane
document shell — was called "the workspace" before Notes mode existed. That
meaning is retired; "workspace" now means the library term above. Renaming
the v1 object (suggested: `documentPane`) is open follow-up work, tracked in
the g61 epic.
