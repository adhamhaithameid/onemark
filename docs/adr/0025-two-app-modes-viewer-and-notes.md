# ADR-0025 — Two app modes: Viewer and Notes

**Status:** Accepted · **Date:** 2026-11-15 · Amends PRD §3.1 and §6.2. Does not supersede ADR-0006 or ADR-0007.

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

The per-feature table lives in `docs/07-PRD-v2-two-modes.md`, section 7.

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

---
*Tracked by beads `onemark-hmz.1` (this ADR), `onemark-hmz.6` (mode matrix), `onemark-4mr.9` (mode architecture), `onemark-4mr.10` (mode switcher), `onemark-xhu.5` (Viewer guard).*
