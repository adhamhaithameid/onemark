# ADR-0028 — Library metadata lives in app data, keyed by workspace id plus path

**Status:** Accepted (implementation-shipped; marker semantics await author review) · **Date:** 2026-11-19 · Implements the metadata rule of ADR-0025 for bead `onemark-g61.3`.

## Context

Notes mode carries three per-file markers: favourites, pins, and recents (PRD v2 §5; the ADR-0025 mode matrix rows "Favourites and pinned" and "Recents"). PRD v2 already fixes the storage location: "favourites and recents live in app data", and its non-goals forbid sidecar files inside the user's folders.

Two facts bind the design:

- The user opens untrusted folders (cloned repos, downloads — threat model assumption A1). Files written into those folders could pollute a repo or leak state to whoever receives it.
- The app renames, moves, and deletes files inside a workspace (onemark-g61.1 tree contract). A marker keyed by a raw path would dangle after the first rename.

## Decision

1. **Markers persist in app data only.** The `LibraryStore` (onemark-g61.3) keeps one entry per (workspace id, tree path). IndexedDB on web (`onemark-library` database, separate from the workspace store's), the in-memory double for tests, a desktop app-data store later (`onemark-o26`). No file, dot-file, or sidecar is ever written into the user's folder.
2. **Entries follow in-app file operations.** `renamePath`, `movePath`, and `deletePath` rewrite the stored paths — a folder operation rewrites its whole subtree — and keep every timestamp, so list order survives a rename. The tree provider stays the authority on what the filesystem allows; the store records the outcome. External changes (outside the app) are handled by the watch layer, not here.
3. **One entry, many markers.** Pin, favourite, and last-opened are independent fields of one entry. The entry exists while any marker is set.
4. **Recents are capped at write time** (50 per workspace by default), so app data stays bounded.

### Marker semantics (awaiting author review)

The PRD names the features without defining them. These definitions shipped with g61.3 and are the words used in `GLOSSARY.md`:

| Marker | Meaning | List order |
|---|---|---|
| Favourite | A bookmark; shown in the library's Favourites section | Favourited order, oldest first |
| Pin | Sticks the file to the top of its folder listing in the tree | Pinned order, oldest first |
| Recent | Opened at least once; the recents list | Most-recently-opened first |

Changing a definition is a rename plus a test change, not a schema change.

## Alternatives rejected

| Option | Why rejected |
|---|---|
| Sidecar files (`.onemark.json` in each folder) | Violates the PRD non-goal; pollutes cloned repos; a hostile folder could forge or delete the user's own metadata (threat model A1). |
| Markers keyed by raw path only (no workspace id) | Two workspaces can hold the same relative path; a marker in one would light up the other. |
| Markers keyed by file content hash | Content changes on every edit; the key would dangle without a rename/move story at all. |
| Read-time recents cap (store everything, slice on read) | App data grows without bound; the write-time cap matches what the user can still see. |

## Consequences

**Good:** user folders stay byte-identical to what the user picked. Renames and moves inside the app keep favourites, pins, and recents intact. One shared `LibraryStoreBase` implementation means the two adapters cannot drift; the contract suite runs both.

**Bad / accepted cost:** markers reference paths, and an **external** rename (git pull, another editor) still dangles them until the watch layer maps the change through the same surgery API. Deleted-file markers vanish by `deletePath` only from in-app deletes; a file deleted externally leaves a stale entry until the watch layer prunes it.

**Reversibility:** high. The store is one module pair behind a seam; changing the keying or the persistence layer re-implements two small adapters.

---
*Tracked by beads `onemark-g61.3` (this ADR's implementation), `onemark-o26` (desktop store).*
