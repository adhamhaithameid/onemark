# OneMark PRD v2 — Viewer mode and Notes mode

| Field | Value |
|---|---|
| Status | **Draft.** Targets marked *proposed* need author approval. |
| Date | 2026-11-15 |
| Owner | Adham Haitham Eid |
| Amends | [`02-PRD.md`](02-PRD.md) §3.1 and §6.2. Every v0.1 rule that this page does not change stays in force. |
| Decisions | [ADR-0025](adr/0025-two-app-modes-viewer-and-notes.md) (accepted), [ADR-0026](adr/0026-rust-core-tauri-ui-confirmed.md) (accepted), [ADR-0027](adr/0027-live-view-lezer-decorations.md) (accepted) |
| Tickets | Beads epics `onemark-hmz`, `-g61`, `-4mr`, `-76u`, `-7et`, `-5bw`, `-m10`, `-xhu` |

## 1. Problem

The app shows one document in one split pane. Source: `apps/web/src/workspace.ts`. The author needs more:

- Manage many `.md` files: folders, tabs, favourites, recents. Source: author request, 2026-11-15.
- Write in markdown like in a document editor. Source: same.
- Keep the original GitHub-exact viewer. Source: same.
- Make rendering fast. Viewer budgets fail today: 100 KB takes 260 to 315 ms (target 100 ms). 1 MB takes 6.2 to 8.4 s (target 500 ms). Source: `HANDOFF.md`, single noisy runs.

Bear is the reference for the file-manager feel. It is not a rendering reference. Source: [`research/bear-teardown.md`](research/bear-teardown.md).

## 2. Goals

1. **Viewer mode** keeps v0.1 fidelity and meets the M1a and M1b speed budgets.
2. **Notes mode** lets a user manage a tree of `.md` files with tabs, favourites, and recents.
3. In Notes mode, a user writes like in a document and loses no text.

## 3. Non-goals

**Both modes:** graph view, plugin API, sync service, git client, publishing, tag database, Bear-only syntax (underline, highlight). Wikilinks and backlinks wait for an author decision (Q4).

**Viewer mode only:** no library, no tabs, no app metadata, no Live view.

**Notes mode only:** no sidecar files inside the user's folders. Favourites and recents live in app data.

## 4. Users and scenarios

| User | Scenario |
|---|---|
| Developer reading a README | Double-clicks `README.md`. Viewer opens it, rendered as GitHub renders it, in 100 ms or less. |
| Author keeping notes | Launches the app with no file. Notes mode resumes with the last workspace. The author presses Cmd+P, types a name, and the file opens in a new tab. |
| Reviewer on a tablet | Opens a `.md` from the Files app. Edits with the on-screen toolbar. Mobile depends on spike `onemark-m10.2`. |

## 5. Requirements

**Modes**
- Must: a `.md` opened by double-click, file association, or drag-and-drop starts in Viewer mode.
- Must: a launch with no file resumes the last-used mode.
- Must: a mode switch keeps the open document, cursor, and scroll position.
- Must: the Notes shell loads lazily. The Viewer entry stays at 2 MB gzipped or less.

**Views**
- Must: Read, Source, and Split work in both modes.
- Should: Live works in Notes mode. ADR-0027 picks the approach.

**Library (Notes)**
- Must: the user opens several folders as workspaces. The app restores them at the next launch.
- Must: the tree shows folders and `.md` files. The user creates, renames, moves, duplicates, and deletes. Desktop deletes go to the OS trash.
- Must: favourites and recents live in app data.
- Must: tabs show a dirty marker. The app restores open tabs at the next launch.
- Must: quick open finds a file in a 10000-file workspace in 50 ms or less (p95, *proposed*).
- Should: full-text search.

**Writing (Notes)**
- Must: autosave writes a temp file, then renames it.
- Must: after `kill -9` the app recovers all text typed up to 1 s before the kill (*proposed*).
- Must: if a file changes on disk, a clean tab reloads and a dirty tab asks the user.
- Must: the toolbar and shortcuts insert GFM syntax only.

**Security (both modes)**
- Must: file operations stay inside folders the user picked. The app rejects path traversal and symlink escape.
- Must: the sanitiser stays fail-closed (ADR-0022). The XSS corpus stays at 93/93.

**Fidelity (Viewer)**
- Must: CommonMark, GFM, and M5 gates stay green on the Viewer entry. CI job `viewer-mode` blocks a merge on failure (`onemark-xhu.5`).

**Platforms**
- Must: web and macOS first. Should: Windows and Linux. Mobile follows the spike result.

## 6. Success metrics

| Goal | Metric | Baseline | Target |
|---|---|---|---|
| 1 | M1a: 100 KB first paint | 260 to 315 ms | under 100 ms |
| 1 | M1b: 1 MB first paint | 6.2 to 8.4 s | under 500 ms |
| 1 | Viewer initial payload, gzipped | 0.94 MB | 2 MB or less |
| 1 | Gated suites (CommonMark, GFM, M5, XSS, E2E) | all green | all green |
| 2 | Quick open, 10000 files, p95 | none | 50 ms or less (*proposed*) |
| 2 | Tab switch | none | 50 ms or less (*proposed*) |
| 3 | Typing lost after `kill -9` | not measured | 1 s or less (*proposed*) |

## 7. Mode matrix

The authority for this matrix is [ADR-0025](adr/0025-two-app-modes-viewer-and-notes.md), appendix "Mode matrix". The appendix carries **DRAFT — pending author review** (2026-11-16). Until the author approves it, this section and the appendix stay drafts. This page keeps no copy of the table.

Corrections from the appendix work (2026-11-16, ticket `onemark-hmz.6`):

- The first-draft table that lived here moved to the appendix. This section now points to it.
- "Formatting toolbar — Split view only" was wrong. The shipped toolbar has save, theme, and open-folder buttons only (`apps/web/index.html`). The GFM formatting toolbar is Notes-only (§5).
- "Open a file or folder" split into two rows. A file-open launch always starts Viewer (launch rule, decided 2026-11-15).
- "Favourites, recents, pinned" split into "Favourites and pinned" and "Recents".
- "Quick open, command palette" split into two rows.
- The appendix adds rows the draft missed: paste input, mode switch, undo and IME, outline panel, export, print, file association, settings, themes, sanitiser, file access, OPFS store.
- Full-text search keeps its "Should" rank from §5.

## 8. Open questions

| # | Question | Owner |
|---|---|---|
| Q1 | *Answered 2026-12-18:* both styles ship as a setting — `liveStyle`: 'element' (Obsidian-style, the default) or 'block' (Typora-style), editable in the Notes settings panel, applied through `workspace.setLiveScope` ([ADR-0027](adr/0027-live-view-lezer-decorations.md) already chose the one-mechanism design). | Author |
| Q2 | Is a PWA an acceptable mobile fallback if Tauri mobile fails its spike? | Author |
| Q3 | Does the editor need right-to-left text (for example Arabic)? | Author |
| Q4 | Do wikilinks and backlinks belong in Notes mode? | Author |
| Q5 | *Answered 2026-11-15:* the author accepted ADR-0026. The Rust core and Tauri UI stay. | Author |
| Q6 | Do favourites and recents sync between devices, through the ADR-0018 adapters? | Unassigned |
