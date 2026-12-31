# Writing shortcuts and formatting toolbar

Bead `onemark-76u.4`. This page is the accepted record of the editor
shortcut set ("Acceptance: shortcut set documented"). `Mod` means `Cmd` on
macOS and `Ctrl` elsewhere. The toolbar buttons carry the same commands, so
every action below also works from the touch toolbar.

## Inline formatting

| Action | Shortcut | Toolbar button | Inserts |
|---|---|---|---|
| Bold | `Mod-B` | **B** | `**text**` |
| Italic | `Mod-I` | *I* | `_text_` (as GitHub does) |
| Inline code | `Mod-E` | `</>` | `` `code` `` |
| Link | `Mod-K` | Link | `[text](url)` |

Toggling on a selection that is already wrapped removes the markers. The
command keeps the text selected afterwards, so typing replaces it.

## Blocks

| Action | Shortcut | Toolbar button | Effect |
|---|---|---|---|
| Heading 1/2/3 | `Mod-Alt-1` / `Mod-Alt-2` / `Mod-Alt-3` | H1 / H2 / H3 | Prefix every selected line; the same level again removes it |
| Block quote | `Mod-Shift-.` | quote glyph | Toggle `> ` on every selected line |
| Numbered list | `Mod-Shift-7` | numbers | `1. ` on every selected line |
| Bullet list | `Mod-Shift-8` | bullets | `- ` on every selected line |
| Task item | `Mod-Shift-X` | task glyph | Plain line → `- [ ] …`; bare list item gains the box; task item → plain text |

| Heading 4/5/6 | `Mod-Alt-4` / `5` / `6` | | As above |
| Strikethrough | `Mod-Shift-U` | strike glyph | `~~text~~` |
| Code block | `Mod-Alt-C` | | Fences around the selected lines |
| Line | `Mod-Alt-S` | | `---` below this line |
| Table | `Mod-Alt-T` | table glyph | Three columns |
| Footnote | `Mod-Alt-N` | | The next number, and its text at the end of the note |
| Tick a task | `Mod-.` | | `[ ]` and `[x]`; another line becomes a task |
| Move the line | `Mod-Alt-Up` / `Mod-Alt-Down` | | Also `Alt-Up` / `Alt-Down` |
| Fold | `Mod-'` | arrow in the margin | The section or the nested list of the cursor |
| Stop editing | `Mod-Enter` | | Back to Read |

## In a table

The buttons for rows, columns, alignment, Copy as CSV and Copy as HTML show in the toolbar while the cursor is in a table. Each change writes the table with even columns.

| Action | macOS | Elsewhere |
|---|---|---|
| Next cell, and a new row after the last one | `Tab` | `Tab` |
| Previous cell | `Shift-Tab` | `Shift-Tab` |
| Row below; in an empty last row, end the table | `Enter` | `Enter` |
| Add a row below | `Ctrl-Cmd-Down` | `Alt-Shift-Down` |
| Add a column to the right | `Ctrl-Cmd-Right` | `Alt-Shift-Right` |
| Delete the row | `Ctrl-Cmd-Backspace` | `Alt-Shift-Backspace` |
| Delete the column | `Ctrl-Shift-Cmd-Backspace` | `Alt-Shift-Delete` |

## The app

| Action | Shortcut |
|---|---|
| New note | `Mod-N` |
| Quick open | `Mod-P` |
| Command palette | `Mod-Shift-P` |
| Search notes | `Mod-Shift-F` |
| Switch Read and Edit | `Mod-Shift-E` |
| Typewriter mode | `Ctrl-Cmd-T` on macOS, `Ctrl-Shift-Y` elsewhere |
| Hide or show the library | `Mod-\\` |
| Contents and links | `Mod-Shift-A` |
| Protect the note from changes | `Mod-Alt-R` |
| Bigger, smaller, normal text (apps; a browser keeps its own zoom) | `Mod-=`, `Mod--`, `Mod-0` |
| Daily note, from `Templates/Daily.md` when there is one | `Mod-Alt-Y` |
| Insert a template: `{{title}}`, `{{date}}`, `{{time}}`, `{{date:DD.MM.YYYY}}` | `Mod-Alt-U` |
| Settings | `Mod-,` |
| Follow a link or tag in the editor | `Mod-click` |

## While typing

| Type | Result |
|---|---|
| `[[` | Suggests notes to link to |
| `#` and a letter | Suggests tags |
| `:` and two letters | Suggests emoji |
| `![[Note]]`, `![[Note#Heading]]`, `![[picture.png\|300]]` | Shows the note, a section, or the picture 300 pixels wide |
| `/` on an empty line | Inserts a block, a date or the time |
| A URL pasted over selected text | Makes the text a link |


| Key | Behaviour |
|---|---|
| `Enter` in a list, task or quote item | Continues the item (`- `, `2. `, `- [ ] `, `> `); ordered lists increment |
| `Enter` on an empty item | Exits the list (clears the marker line) |
| `Tab` inside a list item | Indents the item by two spaces |
| `Shift-Tab` inside a list item | Outdents by two spaces, never past the margin |
| Drag of a bullet, number or task box (Live) | Moves the item with everything in it; further left is one level up. A finger holds first. `Escape` stops |
| `Tab` outside a list | Left to the browser, so keyboard focus can still leave the editor |

Inserts use GFM syntax only (PRD v2, Writing requirements). Headings above
level 3 have no shortcut; type `#### ` directly.

## Source

- Commands and toolbar: `apps/web/src/formatting.ts`
- Tests: `apps/web/test/formatting.test.ts`

## Views and lists

`^` is Control on macOS and `Alt` elsewhere.

| Action | Shortcut |
|---|---|
| Note; list and note; all columns | `^1` / `^2` / `^3` |
| Library; note list; both, show or hide | `^Mod-S` / `^Mod-L` (elsewhere `Ctrl-Alt-S` / `Ctrl-Alt-B`) / `Mod-\` |
| Contents; links to this note; details | `^4` / `^5` / `^6`, and the same key again closes the panel |
| All notes; Untagged; To do; Today | `Mod-Alt-1` to `Mod-Alt-4`, outside the editor |
| Pinned; Archive | `Mod-Alt-5` / `Mod-Alt-6`, outside the editor |
| The first four tags | `Mod-Alt-7` to `Mod-Alt-9`, then `Mod-Alt-0` |
| Find in the note; next; previous | `Mod-F` / `Enter` / `Shift-Enter` |
