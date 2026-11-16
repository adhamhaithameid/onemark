# Bear teardown — adopt / adapt / skip for OneMark

**Date:** 2026-11-15 · **Bead:** onemark-hmz.3 · **Method:** Bear (macOS) launched; menu bar enumerated through the accessibility API (View, Format, Note menus) plus one screenshot of the default window. Bear's note *content* was deliberately not read (private study notes).

**Limits of this teardown:** Bear's window was on another Space, so clicks did not land. No editor chrome, tag sidebar or settings were inspected. Everything below comes from menu names and the first screenshot. Re-do with the window in front before the design round (onemark-hmz.4).

## What the screenshot shows

- Default layout is **two panes**: note list (left) + editor (right). The tag sidebar is hidden by default.
- A note row shows **bold title, one-line excerpt, date**. Dense, calm, no icons per row.
- Top-left: note-scope title ("Notes") with a dropdown, then **New note** and **Search** buttons.
- Empty editor state is a friendly illustration plus the note count.

## Menu inventory → verdict

| Bear feature (menu) | Verdict | Why / bead |
|---|---|---|
| Show Notes and Editor / Tags, Notes and Editor / Editor Only (3 layouts) | **Adopt** | Maps to responsive shell: phone 1-pane, tablet 2-pane, desktop 3-pane. onemark-4mr.1 |
| Quick Open, Tag Quick Open | **Adopt** | Cmd+P file jump. onemark-4mr.4 |
| Back / Forward (history navigation) | **Adopt** | Cheap, high value in linked docs. Add to tabs bead onemark-4mr.3 |
| Open Link In New Window | **Adapt** | OneMark uses tabs; "open in new window" on desktop only. |
| Show Pinned | **Adopt** as Favourites | User asked for favourites. onemark-g61.3 |
| Show Today / Recents ordering | **Adopt** as Recents | User asked for recents. onemark-g61.3 |
| Show Archive, Show Trash | **Adapt** | Trash = OS trash on desktop. Archive: skip (folders do this). onemark-g61.4 |
| Show Untagged / Todo / Locked | **Skip** | Tags-as-database is a PKM feature; Locked needs a key store. Revisit after ADR-0025. |
| Notes Sorting, Tags Sorting | **Adapt** | Sort files by name / modified / created. onemark-4mr.2 |
| Preview Style | **Adopt** | Read-mode style switch (GitHub light/dark already exist). onemark-4mr.7 |
| Zoom In/Out/Actual Size | **Adopt** | Accessibility. onemark-4mr.7 |
| Toggle Table of Contents | **Adopt** | Outline panel. onemark-4mr.6 |
| Toggle Statistics / Word Count | **Adopt** | onemark-4mr.6 |
| Toggle Backlinks, Wiki Link | **Skip for now** | PRD non-goal (backlinks, wikilinks); GFM has no wikilinks. Decide in ADR-0025. |
| Toggle Styles Bar, Customize Toolbar | **Adopt** | Formatting toolbar; desktop top, mobile bottom. onemark-76u.4, onemark-4mr.8 |
| Show Attachments | **Adapt** | Images folder per document or per workspace. onemark-76u.7 |
| Format: Headers, Bold, Italic, Strikethrough, Code, List, Ordered List, Quote, Todo, Line Separator, Tables, Link, Footnotes | **Adopt** | All GFM. onemark-76u.4, onemark-76u.6 |
| Format: Underline, Highlighter | **Skip** | Not GFM. Would break GitHub fidelity. |
| Format: Callout | **Adopt** as GitHub alerts | `> [!NOTE]` etc. already render. Insert helper in onemark-76u.4 |
| Format: Current Date, Image Playground | **Skip** | Low value. |
| Format: Toggle Folding / Fold All Headers | **Adopt (later)** | Good for long docs. Follow-up after onemark-76u.3. |
| Note: Pin To Top | **Adopt** | Pinned in list. onemark-g61.3 |
| Note: Open In New Window | **Adapt** | Desktop only. |
| Note: Make Read-Only | **Adopt** | Read mode lock, prevents accidental edits. onemark-76u.2 |
| Note: Duplicate | **Adopt** | File op. onemark-g61.1 |
| Note: Merge | **Skip** | Rare; files are not Bear notes. |
| Note: Privacy (lock) | **Skip** | Needs key management; conflicts with plain-file ownership. |
| Note: Copy Link / Copy Identifier | **Adapt** | Copy relative path / `file://` link. |
| Note: Preview in Marked | **Skip** | OneMark is the previewer. |

**Scope note:** Bear is the reference for **Notes mode only**. Viewer mode (the original GitHub-exact viewer) takes none of these features. See ADR-0025 bead `onemark-hmz.1` and the mode matrix `onemark-hmz.6`.

## Where OneMark must differ from Bear

1. **Files, not a database.** Bear stores notes in its own store and organises with tags. OneMark works on real `.md` files in real folders (clone-friendly). So: folder tree is the primary organiser, favourites/recents are metadata that must never be written into the user's repo.
2. **GitHub-exact rendering** is the product. Bear-only syntax (underline, highlight, wikilinks) stays out unless ADR-0025 says otherwise.
3. **Every platform from one UI.** Bear is Apple-only; its three-layout switch becomes breakpoints.
