# Bear, observed in the running app, and what OneMark must change

**Date:** 2026-12-25 · **Ticket:** onemark-g7q.14 · Bear 3.0.7 on macOS, dark theme, free plan.

**Method:** the running app was driven through its menus and its `bear://` links, with two test notes made for this. Its program code was not opened. No name, icon, artwork, font or theme file of Bear goes into OneMark.

**Limit:** the Mac was very busy during these measurements (load 70 to 170). The times are upper values, not benchmarks.

## 1. Size and resources

| | Bear | OneMark |
|---|---|---|
| App on disk | 174 MB | 16 MB |
| Memory, one window | 162 MB | 479 MB (130 MB shell, 349 MB web view), with a very big folder open |
| Start to window | 4.6 s | not measured |

The OneMark number is from the build before the speed fix, with the desktop folder of the author open. It is not a fair pair. Measure again with the same notes in both.

## 2. The biggest difference: Bear has one editor

- There is no Read, Edit or Split. The note is always finished **and** editable.
- "Hide Markdown" is one checkbox in Settings. It is on by default.
- Code blocks, tables, Mermaid diagrams and formulas are drawn inside the editor.
- A tag is a pill with an icon. New tags go to the bottom of the note.
- A link shows a small pencil to edit its address.
- There are no line numbers.

OneMark opens a note in Read. Edit shows Live, Source or two columns. **To decide:** Live becomes the only view of a note, and Read and Markdown source become choices in More actions.

## 3. Window and controls

| Part | Bear | OneMark |
|---|---|---|
| Note header | 3 controls: styles (BIU), info, more | path, save state, view switch, pin, info, more |
| Format bar | hidden; a small floating bar at the bottom when asked for | always shown above the text |
| Info panel | one panel, 3 icon tabs: statistics, contents, links | one long panel |
| Columns | three, two or one by ^3, ^2, ^1 | the same |

## 4. Typography (Settings, Typography)

| Setting | Bear default | OneMark |
|---|---|---|
| Text size | 19 pt, slider | 16 px, buttons |
| Line height | 1.5, slider | three choices |
| Line width | 48 em, slider | two choices |
| Paragraph spacing and indent | sliders, 0 by default | spacing only |
| Fonts | text, headings and code, each separate | one for text |

## 5. Settings

Tabs: General, Typography, Themes, App Icon, Sync. Themes are preview cards with sample text and a light or dark mark.

General has these that OneMark lacks: title of a web link filled when pasted; done tasks moved down (off by default); tags kept or removed on export; new note starts with a heading (choice); tags added at the top or bottom; lock after idle time (Pro); a system-wide key to open Bear and to make a note.

## 6. Menu actions that OneMark lacks

Copy as plain text, rich text, HTML. Paste as plain text, rich text, HTML, code. Note from selection. Duplicate. Merge. Backup and restore. Import from Evernote, Drafts, Day One, Obsidian, a Markdown folder. Highlighter in 5 colours. Underline. Move completed tasks down. Add a row above or a column before; move rows and columns. Tag quick open. Sort tags. Hide attachments. Float window on top. Lock notes with a password.

## 7. Order of work

1. One editor as the default view (section 2).
2. Quiet header and a floating format bar (section 3).
3. Typography: size, line height and width as sliders; a font for headings and for code (section 4).
4. Settings in tabs with theme cards (section 5).
5. Menu actions (section 6), then the Pro list in `onemark-g7q.14`.

Locked notes and sync wait for a decision of the author.
