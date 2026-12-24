# Bear inventory: every action and gesture, and its state in OneMark

**Date:** 2026-12-23 · **Ticket:** onemark-g7q.11 · **Sources:** Bear's own help pages (`bear.app/faq/<page>`), read on this date. **State** comes from the OneMark code. Bear itself was not driven for this list, so animation timing and exact spacing are not in it.

**Rule:** OneMark copies behaviour and layout. It does not copy the name, the icon, the artwork, the theme files or the tag icons of Bear.

**State:** ✅ present · ◐ partly · ✗ missing · — left out, with the reason

## Navigation and gestures

| Bear | State | Note |
|---|---|---|
| Swipe a note row to pin it (left on iOS, right on macOS) | ◐ | touch only: a trackpad swipe changes the columns |
| Long press or right-click a row for its menu | ✅ | |
| Back and forward through visited notes (⌘[ ⌘], ⌥⌘← ⌥⌘→ on iOS) | ✅ | the iOS keys: ⌘[ indents in the editor |
| Two fingers from an edge: right is the previous note, down is the top of the note | ✅ | |
| Three layouts: editor; list and editor; all (^1 ^2 ^3) | ✅ | Alt+1 to Alt+3 outside macOS |
| Trackpad swipe hides and shows the columns; swipe left on iPad | ✅ | not from the edges, which have their own gestures |
| Drag left on a phone or tablet opens the info panel | ✅ | from the right edge |
| Pull down on the note opens the search in it | ✅ | |
| Arrow keys move in and between sidebar, list and editor | ✅ | not from the editor back |
| Return edits the selected note; ⌘⌫ deletes it | ✅ | |
| ⌥⌘1 to ⌥⌘0 choose a sidebar entry | ✅ | All notes, Untagged, To do, Today, Pinned, Archive and four tags; in the editor 1 to 6 make a heading |
| Quick Open | ✅ | ⌘P; Bear uses ⌘O |
| Select several notes, then pin, delete, export, move | ✅ | |
| Pin a tag; a pin that counts only inside one tag; a Pinned entry | ✅ | |
| Tag as workspace: the whole app shows one tag | ✅ | the graph still shows all notes |
| Archive | ✅ | the notes are plain files in the folder `Archive` |
| Trash inside the app, restore, empty | ✅ | in the browser and on phones; on a computer the trash of the system |

## Editor

| Bear | State | Note |
|---|---|---|
| Bold, italic, link, inline code, lists, quote, task | ✅ | GitHub's shortcuts |
| Strikethrough, code block, footnote, line, table by shortcut | ✅ | see `docs/08-Writing-shortcuts.md`; some keys differ, because GitHub's keys come first |
| Headings 1 to 6 by shortcut | ✅ | with ⌥⌘ |
| Underline, highlighter | — | GitHub does not render them |
| Fold headings and nested lists (margin arrow, ⌘') | ✅ | `how-to-fold-sections-in-bear` |
| Move a line up or down | ✅ | editor default, ⌥↑ ⌥↓; Bear uses ⌥⌘↑ |
| Drag a list item to another place | ✅ | in Live, by the bullet, number or task box; not in a quote |
| Toggle a task with ⌘. | ✅ | |
| ⌘↩ ends editing | ✅ | |
| Insert date and time (⇧⌘7 to ⇧⌘0) | ◐ | `/` menu only: GitHub uses ⇧⌘7 and ⇧⌘8 for lists |
| Typewriter mode | ✅ | |
| Tables drawn while editing; add and delete rows and columns; copy as CSV or HTML | ✅ | |
| Images drawn while editing, with sizes | ✅ | drawn when the paragraph holds only images; the corner of a single one changes its width |
| Diagrams and formulas drawn while editing | ✅ | Pele, with Mermaid for what it cannot draw; a formula inside a sentence stays text |
| Find in note, next and previous, replace | ✅ | Replace in the editor only |
| Tag and note completion | ✅ | |
| Emoji completion | ✅ | |
| Callouts, footnotes, formulas, Mermaid | ✅ | in Read |
| Link previews | — | needs a request to each site; PRD allows images only |

## Panels, view and files

| Bear | State | Note |
|---|---|---|
| Contents, statistics, linked mentions | ✅ | one panel |
| Paragraphs and last edit in the statistics | ✅ | |
| Unlinked mentions | ✅ | shown as "Named in"; also counts words inside code |
| Contents, statistics and backlinks each by shortcut | ✅ | ^4 ^5 ^6; Alt+4 to Alt+6 outside macOS |
| Zoom ⌘+ ⌘- ⌘0 | ✅ | size of the text in the app; the browser zooms the page |
| Font, size, line height, width, paragraph spacing | ✅ | three fonts, or any font of the device by its name |
| Read-only for one note | ✅ | a rename of a tag or of a linked note still changes its text |
| A note in its own window | ◐ | only for a file opened from the system |
| Themes | ✅ | five sets of colours of our own, each light and dark |
| Export Markdown, HTML, PDF | ✅ | |
| Export DOCX, JPG, EPUB | ✅ | not on phones yet; a formula in Word is its TeX text; one JPG holds about 16,000 pixels of height |
| Lock a note with a password | — | left out by the author, 2026-12-24 (onemark-g7q.6) |
| Sketch, OCR in photos, watch app, widgets, Siri | — | Apple-only services |

## Build order

1. Navigation and gestures: history, three layouts, row swipes, list keys, sidebar keys.
2. Editor: folding, the missing shortcuts, typewriter mode, dates.
3. Live editor: tables, images, diagrams (Pele).
4. Library: several notes at once, tag pins, workspace, archive.
5. Panels and typography: text size, line height, unlinked mentions, read-only.
