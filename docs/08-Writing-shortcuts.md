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

## The app

| Action | Shortcut |
|---|---|
| New note | `Mod-N` |
| Quick open | `Mod-P` |
| Command palette | `Mod-Shift-P` |
| Search notes | `Mod-Shift-F` |
| Switch Read and Edit | `Mod-Shift-E` |
| Hide or show the library | `Mod-\\` |
| Settings | `Mod-,` |
| Follow a link or tag in the editor | `Mod-click` |

## While typing

| Type | Result |
|---|---|
| `[[` | Suggests notes to link to |
| `#` and a letter | Suggests tags |
| `/` on an empty line | Inserts a block |
| A URL pasted over selected text | Makes the text a link |


| Key | Behaviour |
|---|---|
| `Enter` in a list, task or quote item | Continues the item (`- `, `2. `, `- [ ] `, `> `); ordered lists increment |
| `Enter` on an empty item | Exits the list (clears the marker line) |
| `Tab` inside a list item | Indents the item by two spaces |
| `Shift-Tab` inside a list item | Outdents by two spaces, never past the margin |
| `Tab` outside a list | Left to the browser, so keyboard focus can still leave the editor |

Inserts use GFM syntax only (PRD v2, Writing requirements). Headings above
level 3 have no shortcut; type `#### ` directly.

## Source

- Commands and toolbar: `apps/web/src/formatting.ts`
- Tests: `apps/web/test/formatting.test.ts`
