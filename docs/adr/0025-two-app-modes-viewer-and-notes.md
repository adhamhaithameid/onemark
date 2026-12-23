# ADR-0025 — Two app modes: Viewer and Notes

**Status:** Accepted, two-shell part superseded by [ADR-0036](0036-one-interface-tauri-everywhere.md) · **Date:** 2026-11-15 · Amends PRD §3.1 and §6.2. Does not supersede ADR-0006 or ADR-0007.

## Context

PRD v0.1 lists "not a note-taking app" and "not a WYSIWYG editor" as non-goals (§3.1). It limits folder browsing to desktop (§6.2, ADR-0007).

On 2026-11-15 the author asked for a second product shape: tabs, folders, favourites, recents, and writing "like a doc" on every platform. Bear is the UX reference. The author also kept the original design: a GitHub-exact viewer.

Facts that bind the decision:

- The shipped UI has one toolbar, one split pane, and one open document. Source: `apps/web/index.html`, `apps/web/src/workspace.ts`.
- Viewer v0.1.0 is live. Its initial payload is 0.94 MB against the 2 MB limit (M6). Source: `HANDOFF.md`.
- The Viewer gates are green: CommonMark 652/652, GFM 22/22, M5 100% of 49 gated documents, XSS 93/93.
- Notes features must not lower any Viewer number.

## Decision

We will ship one app with two modes, Viewer and Notes. The modes share one core (engine, renderer, `StorageProvider`, editor) and use separate shells.

**Scope per mode**

- **Viewer** keeps the v0.1 scope and every v0.1 non-goal.
- **Notes** lifts three non-goals only: "not a note-taking app", "not a WYSIWYG editor" (the Live view, decided in ADR-0027), and "no folder browsing on web".
- Every other non-goal stays in both modes: no graph view, no plugin host, no sync service, no git client, no publishing.

**Launch rule**

- A `.md` file opened by double-click, file association, or drag-and-drop starts in Viewer mode.
- A launch with no file resumes the last-used mode.
- The user can switch modes at any time. The switch keeps the open document, the cursor, and the scroll position.

**Views are not modes.** Read, Source, Split, and Live are views of one document. Both modes offer them.

The per-feature table is the appendix at the end of this ADR. PRD v2, section 7, points to it.

## Alternatives rejected

| Option | Why rejected |
|---|---|
| Notes mode only (drop Viewer) | Discards the original scope. Viewer is the smallest, fastest path and the one the gates prove. The author kept it. |
| Two separate apps | Two release pipelines and two bug surfaces. Every fidelity fix ships twice. |
| One merged UI, no modes | The Viewer gains sidebar and tab weight. The v1 done-line and the 2 MB bundle budget are at risk. |
| Viewer plus an external file manager | The app cannot offer favourites, recents, or tabs. It fails the request. |

## Consequences

**Good:** the Viewer stays small and exact. Notes work can ship without risk to it, because the shells are separate and the Notes shell loads lazily. One engine fixes fidelity once, for both modes.

**Bad / accepted cost:** two shells to test on every platform. A mode matrix to keep current. One more CI job (`onemark-xhu.5`) that guards the Viewer. Users must learn that "mode" and "view" mean different things.

**Reversibility:** high. The core is shared, so removing a shell deletes code and does not refactor it. Revisit if the Notes shell grows a feature the Viewer also needs, or if usage shows nobody uses one mode.

## Appendix: mode matrix

**DRAFT — pending author review.** Written 2026-11-16 for beads `onemark-hmz.6`. The acceptance rule is author review of this table. Nobody has reviewed it yet.

This appendix is the authority for the per-feature matrix. PRD v2, section 7, points here and keeps no copy.

### Rules that span the table

- **Launch rule (decided 2026-11-15):** a `.md` file opened by double-click, file association, or drag-and-drop starts in Viewer mode. A launch with no file resumes the last-used mode.
- **Default view:** Viewer opens Read or Split. Notes opens Live (ADR-0027).
- **Metadata rule:** Viewer writes no app metadata. Notes may write app metadata.
- **Mode switch:** the user can switch at any time. The switch keeps the open document, the cursor, and the scroll position.
- **Shared core:** one engine serves both modes, and the fidelity gates stay green in both. The Notes shell loads lazily. The Viewer entry stays at 2 MB gzipped or less (`onemark-xhu.5` guards it).

### Matrix

| Capability | Viewer | Notes |
|---|---|---|
| Default view | Read or Split | Live (ADR-0027) |
| Views: Read, Source, Split | Yes | Yes |
| View: Live | No | Yes (ADR-0027) |
| Switch mode at any time | Yes | Yes |
| Open a `.md` file: double-click, association, drag-and-drop | Yes. This launch starts Viewer. | Yes |
| Paste markdown text | Yes | Yes |
| Folder workspaces, restored at launch | No | Yes |
| Folder browsing on web | No. v0.1 non-goal (ADR-0007). | Yes. ADR-0025 lifts it. |
| Sidebar tree: create, rename, move, duplicate, delete | No | Yes. Desktop deletes go to OS trash. |
| Tabs, with dirty marker and restore | No | Yes |
| Favourites and pinned | No | Yes, in app data |
| Recents | No | Yes, in app data |
| Quick open (Cmd+P) | No | Yes. 50 ms p95 in a 10000-file workspace. |
| Command palette | No | Yes |
| Full-text search | No | Should |
| Outline panel | No | No. Not committed. The rendered TOC stays. |
| Edit the document | Yes, in Source and Split | Yes, in Source, Split, and Live |
| Undo, redo, IME, touch | Yes | Yes. IME and touch in Live are not verified (ADR-0027). |
| Formatting toolbar, GFM syntax only | No. The app toolbar has save, theme, and open-folder buttons only. | Yes |
| Manual save in place | Yes | Yes |
| Autosave and crash recovery | No | Yes. Temp file, then rename. Recovers to 1 s before a kill. |
| Reload on external file change | No | Yes. A clean tab reloads. A dirty tab asks. |
| Export rendered HTML | Yes, v0.1 web | Yes. See note 1. |
| Print or PDF | No | No. Deferred (PRD v0.1 §6.2). |
| OS file association target | Viewer. Always, per the launch rule. | No |
| App metadata store | None. Writes no app metadata. | Yes: workspaces, tabs, favourites, recents, settings. |
| Settings | Theme override | Theme, Live reveal scope, library |
| Themes: light, dark, system | Yes | Yes |
| Sanitised rendering, fail-closed (ADR-0022) | Yes | Yes |
| File access limited to user-picked paths | Yes | Yes. Traversal: rejected by the segment validator (proven, `packages/storage`). Symlink escape: not verified yet — `verifyInRoot` is unwired (bead `onemark-lq7`; see the tracker), and the fs-scope checklist awaits a manual run. |
| Web import store, OPFS | Yes on web, v0.1. Holds imported documents. | Yes. See note 2. |

### Notes for the author

1. **Export rendered HTML.** PRD v0.1 §6.1 grants it to the web Viewer. This table grants Notes the same action, because it works on the open document through the shared core. Confirm or strike.
2. **OPFS import store on web.** v0.1 stores imported documents on web and restores them across sessions (PRD v0.1, OQ-5). This table reads stored document copies as content, not as app metadata. So the metadata rule does not remove the store. Confirm this reading.
3. **Formatting toolbar.** PRD v2 §7 draft said "Split view only" for Viewer. The shipped toolbar has save, theme, and open-folder buttons only (`apps/web/index.html`). This table corrects the row: the GFM formatting toolbar is Notes-only (PRD v2 §5).

---
*Tracked by beads `onemark-hmz.1` (this ADR), `onemark-hmz.6` (mode matrix), `onemark-4mr.9` (mode architecture), `onemark-4mr.10` (mode switcher), `onemark-xhu.5` (Viewer guard).*
