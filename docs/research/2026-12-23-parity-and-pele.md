# Parity inventory (Bear, Obsidian, GitHub) and the Pele renderer

**Date:** 2026-12-23 · **Method:** primary sources only: official docs, source repositories, npm registry, release notes. Each claim has a link. **Not verified** marks a claim that no primary source confirmed. **Measured** marks a check done on this Mac for this note.

This note adds to `bear-teardown.md`. That file has the menu inventory and the adopt/skip verdicts for Bear.

## 1. Pele

### Verdict

**Pele can replace mermaid.js technically. It must not replace it in Read view, because its layout is not the Mermaid layout.** GitHub renders with Mermaid. Pele states that node positions, spacing and edge paths differ from Mermaid ([compatibility](https://pele.run/compatibility)). GitHub-exact Read view needs mermaid.js.

- **Good use:** diagrams in the Live editor, where speed and theme colours matter more than exact layout.
- **Do not choose yet:** Mermaid 13.0.0 came out on 2026-12-16. It is also DOM-free and much smaller. Compare the two before you add a second engine.

### Facts

| Item | Value | Source |
|---|---|---|
| Announcement | kepano and Obsidian on X. A search summary gives the date 2026-10-17. The posts were not opened. | [kepano](https://x.com/kepano/status/2111472057078964652), [obsdmd](https://x.com/obsdmd/status/2111476648784830943) |
| Repository | `obsidianmd/pele` | [GitHub](https://github.com/obsidianmd/pele) |
| npm package | `pele` (no scope) | [registry](https://registry.npmjs.org/pele/latest) |
| Latest version | **1.13.0**, released 2026-10-31. The last push to the repository was on the same day. | [releases](https://github.com/obsidianmd/pele/releases) |
| Licence | MIT. One Lucide icon is under ISC. | [LICENSE](https://github.com/obsidianmd/pele/blob/main/LICENSE) |
| Dependencies | None at runtime. The package asks for Node 20 or later. | [registry](https://registry.npmjs.org/pele/latest) |
| Bundle size, published | 230 kB gzip, against 1.6 MB for Mermaid.js 12.x | [pele.run](https://pele.run) |
| Bundle size, **measured** | `dist/pele.js` 1.13.0: 729 kB raw, **273 kB gzip -9**, all diagram types | [file](https://cdn.jsdelivr.net/npm/pele@1.13.0/dist/pele.js) |
| Render time, published | 0.05–0.3 ms, against 6–82 ms for Mermaid.js | [pele.run](https://pele.run) |
| In production | Obsidian 1.15 removed Mermaid and draws all diagrams with Pele | [changelog](https://obsidian.md/changelog/2026-11-02-desktop-v1.15.0/) |

### API

Source: [API docs](https://pele.run/api).

```ts
import { render, PeleError } from 'pele';
const { svg, width, height, type, links } = render(source, { idPrefix: 'd1', images: false });
```

- `render()` is **synchronous** and returns an **SVG string**. `mount(element, text)` is also synchronous; it adds resize and zoom.
- `pele/core` with `register()` bundles only the types that you choose. `pele/lazy` has `renderAsync()` and loads each type on first use.
- **No DOM is necessary.** Without a canvas, Pele uses a built-in width table for text. **Measured:** the global build rendered four small diagrams in a bare Node 22 `vm` context with no DOM. First renders took 0.6–5 ms.
- Errors are `PeleError` with `code`: `unsupported-diagram`, `syntax`, `semantic` or `limit`, plus `line`, `column` and `snippet`.
- **Theme:** CSS variables such as `--pele-bg`, `--pele-fg`, `--pele-line`, `--pele-series-1` to `-8`. A light/dark change needs no new render ([theming](https://pele.run/theming)). Mermaid themes do not apply. `themeVariables` colours apply only to series palettes ([compatibility](https://pele.run/compatibility)).
- **Math:** `$$...$$` in labels needs a `math` resolver. Without one, the label shows the TeX source.

### Diagram support

Pele supports every diagram type built into Mermaid 12.1.0 ([list](https://pele.run/compatibility)):

flowchart, swimlane, sequence, class, state, ER, Gantt, git graph, pie, mindmap, kanban, timeline, user journey, quadrant, XY, requirement, Sankey, architecture, C4, block, agentflow, railroad, tree view, Cynefin, Wardley, event modeling, use case, Venn, Ishikawa, packet, radar, treemap, info.

| Not supported, or different | Source |
|---|---|
| ZenUML and other external Mermaid plugins | [compatibility](https://pele.run/compatibility) |
| HTML labels. Labels are SVG text with line breaks, bold and italic only. | [compatibility](https://pele.run/compatibility) |
| JavaScript `click` callbacks (ignored) | [compatibility](https://pele.run/compatibility) |
| `fa:` icons, unless the app supplies an `icons` resolver | [compatibility](https://pele.run/compatibility) |
| The `agentflow` keyword of Mermaid 12.4 | open issue [#168](https://github.com/obsidianmd/pele/issues/168) |
| Reported gaps: sequence `autonumber`, treemap leaf labels, tree view root | open issue [#147](https://github.com/obsidianmd/pele/issues/147), not reproduced here |
| Sankey with a text header row gives a syntax error | open issue [#157](https://github.com/obsidianmd/pele/issues/157), not reproduced here |

**Tauri risk.** Issue [#148](https://github.com/obsidianmd/pele/issues/148) reports that emoji in labels break in WKWebView and Safari 17.6 on macOS 14.7. **Measured:** the system JavaScriptCore on macOS 27.3 does not have the fault. Test on the oldest macOS that OneMark supports.

### Security

Source: [Pele security](https://pele.run/security).

- Pele escapes diagram text. It makes no scripts, event handlers or HTML labels from the source.
- `javascript:`, `data:` and `vbscript:` URLs are always blocked. Links allow `http`, `https`, `mailto` and `tel`.
- **Images can make network requests.** Use `images: false` to agree with the OneMark remote-image policy.
- Limits: 50,000 source characters, 4,000,000 SVG characters, 5,000 edges in flowchart and agentflow. There is no time limit; use a worker that the app can stop.
- Pele does **not** filter the output of the `icons` and `math` resolvers.
- Error messages contain diagram text. Show them with `textContent`.
- **Measured:** a label with `<img onerror>` and `<script>`, plus a `javascript:` click, gave no raw tag and no such URL in the SVG. This is one check, not an audit.
- Pele puts its colours in a `style` attribute on the root `<svg>`. A sanitiser that removes `style` removes the theme. OneMark inserts diagrams after the sanitise step today (`packages/renderer/src/mermaid.ts`), so this order still works.

### The alternative: Mermaid 13.0.0

OneMark uses mermaid 11.17.0 (`packages/renderer/package.json`). Pele compares itself with Mermaid 12.1.0. That comparison is now old.

| Item | Mermaid 13.0.0 | Source |
|---|---|---|
| Release | 2026-12-16. npm `latest` is 13.0.0. The README in the same tag still calls v12 the latest and v13 a beta. | [release](https://github.com/mermaid-js/mermaid/releases/tag/mermaid%4013.0.0), [dist-tags](https://registry.npmjs.org/-/package/mermaid/dist-tags) |
| Architecture | Rewrite with a DOM-free core. It runs in Node, workers and browsers. | [release](https://github.com/mermaid-js/mermaid/releases/tag/mermaid%4013.0.0) |
| Types | 34 first-party types, loaded on first use | [release](https://github.com/mermaid-js/mermaid/releases/tag/mermaid%4013.0.0) |
| Size limit in the repository | Core 117 kB gzip; core plus flowchart 179 kB gzip | [size-budget.json](https://github.com/mermaid-js/mermaid/blob/mermaid%4013.0.0/packages/mermaid/size-budget.json) |
| Cost of the upgrade | New default theme and layout, and no HTML labels. Math, icons and callbacks move to plugins. The SVG structure changes. | [migration guide](https://github.com/mermaid-js/mermaid/blob/mermaid%4013.0.0/v13/docs/MIGRATION.md) |

**Not verified:** the Mermaid version that github.com uses now. GitHub documents the check: put `info` in a `mermaid` fence ([docs](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/creating-diagrams)). Do this check first. Read view must use the same major version.

### Recommended fallback

1. **Read view, HTML and PDF export:** mermaid.js, at the major version that GitHub uses.
2. **Live editor, if Pele is adopted:** `render()` with `images: false`, a unique `idPrefix`, and colours from the OneMark theme.
3. **On `PeleError` with code `unsupported-diagram` or `syntax`:** load mermaid.js on demand and try again.
4. **If both fail:** show the source block and the error as text. Never show an empty space.

Two engines mean that one diagram can look different in Live and Read. If that is not acceptable, use only mermaid.js.

## 2. Bear feature inventory

Source for each row: the linked page of the Bear support library. "Pro" means a paid feature.

### Library and tags

| Feature | Behaviour | Source |
|---|---|---|
| Tags | Type `#tag` anywhere in a note, or drag notes onto a tag in the sidebar. | [tags](https://bear.app/faq/how-to-use-tags-in-bear/) |
| Multi-word tags | Close the tag with a second `#`: `#meeting notes#`. | [tags](https://bear.app/faq/how-to-use-tags-in-bear/) |
| Nested tags | A `/` makes a level. There is no level limit. | [tags](https://bear.app/faq/how-to-use-tags-in-bear/) |
| Rename a tag | The sidebar changes the tag in all notes. A rename to `a/b` nests it. | [tags](https://bear.app/faq/how-to-use-tags-in-bear/) |
| Delete a tag | Removes the tag from the notes. The notes stay. | [tags](https://bear.app/faq/how-to-use-tags-in-bear/) |
| Escape a tag | `\#text` is not a tag. | [tags](https://bear.app/faq/how-to-use-tags-in-bear/) |
| TagCons | Each tag can have an icon. Common tags get one automatically. | [TagCons](https://bear.app/faq/how-tagcons-work/) |
| Pins | A pin in a tag list applies only to that list. Only root tags can be pinned. | [pins](https://bear.app/faq/pin-notes-and-tags/) |
| Tag as workspace | One tag filters the list, sidebar, search, Archive and Trash. | [workspace](https://bear.app/faq/how-to-set-tag-as-workspace/) |
| Archive | Archived notes leave the lists and the normal search. | [archive](https://bear.app/faq/hide-notes-with-the-archive/) |
| Encrypted notes (Pro) | One password locks notes. Only titles show. | [lock](https://bear.app/faq/how-to-encrypt-lock-notes-with-bear/) |
| Separate windows | Double-click a note. The window can float on top. | [windows](https://bear.app/faq/open-bear-notes-in-separate-windows/) |

### Search

All rows: [search notes](https://bear.app/faq/how-to-search-notes-in-bear/), except the last row.

| Feature | Behaviour |
|---|---|
| Quick Open (`⌘O`) | Opens a note, a `#tag` or an `@section`. |
| Phrase, OR, exclude | `"exact words"`, `a or b`, `-word`. The minus also works on phrases, tags and `@` searches. |
| Tag scope | `#tag`, `!#tag` (no nested tags), `-#tag`, `#*/tag` (sub-tags). |
| Date | `@today`, `@yesterday`, `@ctoday`, `@last7days`, `@created7days`, `@date(>2018-09-05)`, `@cdate(2018)`. |
| Content | `@task`, `@todo`, `@done`, `@code`, `@images`, `@files`, `@attachments`, `@wikilinks`, `@backlinks`. |
| State | `@tagged`, `@untagged`, `@pinned`, `@locked`, `@readonly`, `@untitled`, `@empty`. |
| Scope | `@title` searches titles only. `@ocr` searches attachments (Pro). |
| Search in a note | `⌘F` finds. `⌥⌘F` finds and replaces. `⌘G` goes to the next result. ([source](https://bear.app/faq/how-to-search-text-inside-notes-in-bear/)) |

### Editor

| Feature | Behaviour | Source |
|---|---|---|
| Hidden Markdown | Bear hides Markdown marks until the caret enters them. | [Mermaid page](https://bear.app/faq/how-to-add-mermaid-diagrams-in-bear/) |
| Wikilinks | `[[` opens suggestions. `/` after a note lists its headings. `[[/` lists headings in this note. | [links](https://bear.app/faq/how-to-link-notes-together/) |
| Lists | Return adds the next number. Tab and Shift-Tab change the level. Items can be dragged. | [lists](https://bear.app/faq/lists-and-todos-in-bear/) |
| Fold | Headings H1–H6 and nested lists fold. `⌘'` toggles. | [fold](https://bear.app/faq/how-to-fold-sections-in-bear/) |
| Tables | A cell menu adds rows and columns. A table copies as CSV, HTML or Markdown. | [tables](https://bear.app/faq/how-to-use-tables-in-bear/) |
| Callouts | The five GitHub types. A click on the icon changes the type. Custom titles are possible. | [callouts](https://bear.app/faq/callouts/) |
| Math | `$` and `$$` with MathJax. A live preview shows during editing. | [math](https://bear.app/faq/how-to-write-math-formulas-in-bear/) |
| Mermaid | A live preview shows below the code block. The code hides when the caret leaves. | [Mermaid](https://bear.app/faq/how-to-add-mermaid-diagrams-in-bear/) |
| Emoji | `:` opens suggestions. | [emoji](https://bear.app/faq/quickly-add-emoji-to-notes/) |
| Images | A corner handle changes the size. | [attachments](https://bear.app/faq/working-with-photos-gifs-pdfs-and-other-attachments/) |
| Link previews | A link can show a title and a photo. | [previews](https://bear.app/faq/how-to-add-link-previews-to-bear-notes/) |
| Typewriter mode | The current line stays at the vertical centre. `⌃⌘T`. | [typewriter](https://bear.app/faq/typewriter-mode/) |
| Read-only | A note can be locked against edits. | [read-only](https://bear.app/faq/how-to-use-read-only-mode/) |

### Export, themes, statistics, shortcuts

| Feature | Behaviour | Source |
|---|---|---|
| Export, free | TXT, MD, TextBundle, Bear note, RTF | [export](https://bear.app/faq/export-your-notes/) |
| Export, Pro | HTML, DOCX, PDF, JPG, ePub | [export](https://bear.app/faq/export-your-notes/) |
| Export options | Many notes at one time. Wikilinks can become HTML links. Photos can go into the HTML as base64. | [export](https://bear.app/faq/export-your-notes/) |
| Themes | Three free themes. More than a dozen with Pro. | [themes](https://bear.app/faq/about-free-and-pro-themes-in-bear/) |
| Typography | Fonts for text, headers and code. Size, line height, line width, paragraph spacing and indent. | [typography](https://bear.app/faq/typography-options/) |
| Info panel | Words, characters, paragraphs, read time and last edit. Tabs for contents and backlinks. It can float. | [info panel](https://bear.app/faq/how-to-use-the-info-panel-table-of-contents-and-backlinks-in-bear/) |
| Unlinked mentions | The backlinks tab also lists plain-text uses of the note title. | [info panel](https://bear.app/faq/how-to-use-the-info-panel-table-of-contents-and-backlinks-in-bear/) |

Main Mac shortcuts ([full list](https://bear.app/faq/mac-keyboard-shortcuts/)): `⌘1`–`⌘6` heading · `⌘B` `⌘I` `⌘U` · `⇧⌘U` strikethrough · `⌘K` link · `⌘D` wikilink · `⌘L` list · `⇧⌘L` ordered list · `⌘T` todo · `⌘.` toggle todo · `⇧⌘T` quote · `⌥⌘C` code · `⌃⌘C` code block · `⌥⌘T` table · `⌥⌘↑/↓` move line · `⇧⌘7`–`⇧⌘0` insert date or time · `⌘[` `⌘]` history · `⌃1` `⌃2` `⌃3` layouts · `⇧⌘I` statistics.

## 3. Obsidian inventory

Source for each row: the linked page of Obsidian Help. The text came from its source repository, [obsidianmd/obsidian-help](https://github.com/obsidianmd/obsidian-help/tree/master/en).

### Core

| Feature | Behaviour | Source |
|---|---|---|
| Views | Reading view, and Editing view with Live Preview or Source mode. `⌘E` switches. `⌘`-click shows both views. | [views](https://help.obsidian.md/edit-and-read) |
| Internal links | `[[Note]]` or a Markdown link. A rename updates the links. A setting makes new links Markdown. | [links](https://help.obsidian.md/links) |
| Heading links | `[[Note#Heading]]`. `[[##` searches headings in the whole vault. | [links](https://help.obsidian.md/links) |
| Block references | `[[Note#^id]]`. The id goes at the end of the block as ` ^id`. Typing `^` lists the blocks. | [links](https://help.obsidian.md/links) |
| Embeds | `![[Note]]`, a heading, a block, an image, audio or a PDF page. The content stays current. | [embeds](https://help.obsidian.md/embeds) |
| Image size | `![[a.png\|640x480]]` or `![250](url)`. | [embeds](https://help.obsidian.md/embeds) |
| Aliases | Other names for a note, in front matter. Link suggestions include them. | [aliases](https://help.obsidian.md/aliases) |
| Tags | `#a/b` nests. Tags ignore case. A tag needs one character that is not a number. No spaces. | [tags](https://help.obsidian.md/tags) |
| Tag rename | Added in 1.16. | [1.16.2](https://obsidian.md/changelog/2026-12-22-desktop-v1.16.2/) |
| Properties | Typed front matter: text, list, number, checkbox, date, date and time, tags. One name has one type in the vault. No nested values. | [properties](https://help.obsidian.md/properties) |
| Dialect extras | `%%comment%%`, `==highlight==`. Markdown inside HTML does not render. GitHub has no such syntax in its docs. | [flavour](https://help.obsidian.md/obsidian-flavored-markdown) |
| Folding | Headings and indented lists fold. | [folding](https://help.obsidian.md/folding) |
| Multiple cursors | `⌥`-click adds a cursor. `⇧⌥`-drag selects a rectangle. | [cursors](https://help.obsidian.md/multiple-cursors) |

### Search operators

Source: [Search](https://help.obsidian.md/plugins/search).

| Syntax | Behaviour |
|---|---|
| `a b`, `a OR b`, `-a`, `"a b"`, `( )` | All words, one of the words, exclude, phrase, group |
| `/regex/` | JavaScript regular expression. It also works inside operators. |
| `file:` `path:` `content:` | File name, path, or content only |
| `match-case:` `ignore-case:` | Case control |
| `tag:` | Tag only. It ignores code blocks. |
| `line:` `block:` `section:` | All words must be in the same line, block or section |
| `task:` `task-todo:` `task-done:` | Text in tasks |
| `[prop]` `[prop:value]` `[prop:null]` `[prop:<5]` | Front matter search |

The Help pages disagree about nested tags. The Search page says that `tag:#work` does not match `#myjob/work`. The Tags page says that `tag:inbox` matches `#inbox/to-read`. Together: a parent matches its children, but a child name alone does not match.

### Core plugins

The [list](https://help.obsidian.md/plugins) has every core plugin. These rows matter for OneMark.

| Plugin | Behaviour | Source |
|---|---|---|
| Daily notes | Opens or creates the note for today. Default name `YYYY-MM-DD`. The format can make folders. A template is possible. | [daily notes](https://help.obsidian.md/plugins/daily-notes) |
| Templates | Inserts a file from a template folder. Variables: `{{title}}`, `{{date}}`, `{{time}}`, with formats. Front matter merges. | [templates](https://help.obsidian.md/plugins/templates) |
| Quick switcher | `⌘O`. Fuzzy match on name or alias. Enter creates a note that does not exist. | [switcher](https://help.obsidian.md/plugins/quick-switcher) |
| Slash commands | `/` runs any command, with fuzzy match. | [slash](https://help.obsidian.md/plugins/slash-commands) |
| Backlinks | Linked and unlinked mentions. | [backlinks](https://help.obsidian.md/plugins/backlinks) |
| Outline | A click goes to a heading. A drag moves the section. | [outline](https://help.obsidian.md/plugins/outline) |
| Page preview | Hover on a link to see the note. | [preview](https://help.obsidian.md/plugins/page-preview) |
| File recovery | Full snapshots, at least 5 minutes apart, kept for 7 days. | [recovery](https://help.obsidian.md/plugins/file-recovery) |
| Note composer | Merges notes or extracts a selection. Links update after a merge. | [composer](https://help.obsidian.md/plugins/note-composer) |
| Bookmarks | Files, folders, searches, headings, blocks and links. | [bookmarks](https://help.obsidian.md/plugins/bookmarks) |
| Footnotes view | Lists and edits the footnotes of the note. | [footnotes](https://help.obsidian.md/plugins/footnotes) |
| Word count | Words and characters. It supports Chinese, Japanese and Korean. | [word count](https://help.obsidian.md/plugins/word-count) |
| Workspaces | Saves and restores window layouts. | [workspaces](https://help.obsidian.md/plugins/workspaces) |

### Obsidian callouts and GitHub alerts

Sources: [Obsidian callouts](https://help.obsidian.md/callouts), [GitHub alerts](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax#alerts).

| Point | Obsidian | GitHub |
|---|---|---|
| Types | 13 types plus aliases. Custom types use CSS. | 5: NOTE, TIP, IMPORTANT, WARNING, CAUTION |
| Unknown type | Shows as `note` | Not described in the docs |
| Custom title | `> [!tip] My title` | Not described in the docs |
| Folding | `[!faq]-` and `[!faq]+` | Not described in the docs |
| Nesting | Callouts nest | "Alerts cannot be nested within other elements" |
| Meaning of a shared name | `important` = tip, `caution` = warning | Both are separate types with their own colour |

The last row matters. Read view must use the GitHub meaning.

## 4. GitHub editing surface and rendering

### Toolbar

Source: [markdown-toolbar-element, `src/index.ts`](https://github.com/github/markdown-toolbar-element/blob/main/src/index.ts), version 2.2.3. This is the open component. **Not verified:** the exact button order on github.com now.

| Button | Inserts | Detail |
|---|---|---|
| Header | `### ` style prefix | Levels 1–6 |
| Bold / italic / strikethrough | `**` / `_` / `~~` | Outer spaces stay outside the marks |
| Quote | `> ` on each line | Adds blank lines around the block |
| Code | `` ` `` | Several lines get a ```` ``` ```` fence |
| Link / image | `[text](url)` / `![text](url)` | A selected `http(s)` URL goes into the URL part. If not, `url` is selected. |
| Bulleted / numbered list | `- ` / `1. ` | A second press removes the style |
| Task list | `- [ ] ` | Adds blank lines around the block |
| Mention / reference | `@` / `#` | Adds a space before the mark when necessary |

- With no selection, inline styles apply to the word at the caret. A second press removes the marks.
- The toolbar has `role="toolbar"` and one Tab stop. Arrow keys, Home and End move the focus.

### Shortcuts

Source: [keyboard shortcuts, Comments](https://docs.github.com/en/get-started/accessibility/keyboard-shortcuts#comments). Mac keys are shown; other systems use Ctrl.

`⌘B` bold · `⌘I` italic · `⌘E` code · `⌘K` link · `⌘⇧7` ordered list · `⌘⇧8` unordered list · `⌘⇧.` quote · `⌘⇧P` Write/Preview · `⌘V` on a selection makes a link · `⌘⇧V` pastes as plain text. In the web editor, Tab and Shift-Tab change the indent of selected lines ([docs](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax#nested-lists)).

### Paste rules

Source: [paste-markdown, `src/`](https://github.com/github/paste-markdown/tree/main/src), version 1.5.4. The handlers install in this order: table, image link, link, Markdown text, HTML.

| Clipboard | Result |
|---|---|
| URL, with text selected | `[selected text](url)` |
| — but not when | nothing is selected, the selection is also a URL, or the caret is directly after `](` |
| HTML with `<table>` | A Markdown table. The first row is the header. `\|` is escaped, line breaks become spaces, and an empty cell gets a no-break space. |
| `text/uri-list` with a `.gif`, `.png`, `.jpg` or `.jpeg` URL | `![](url)` on its own line |
| `text/x-gfm` | The Markdown source, unchanged |
| Other HTML | The **plain text**, with only the links changed to `[text](url)`. Bold and headings do not convert. |
| `⌘⇧V` (also with `⌥`) | No formatting |
| Drop | Tables and image links also work with drag and drop, but not when files are present |

### Lists, suggestions and tasks

| Behaviour | Source |
|---|---|
| Return continues bullets, numbers and tasks. Shift-Return leaves the list. | [changelog 2020-12-15](https://github.blog/changelog/2020-12-15-markdown-list-syntax-now-autocompleted/) |
| `@`, `#` and `:` open suggestions. Tab or Return accepts. | [docs](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax#using-emojis) |
| The trigger key must follow a space, a line start, `(` or `[`. A space ends the match, except for multi-word keys. The component adds a space after the value. | [text-expander-element 2.9.4](https://github.com/github/text-expander-element) |
| Rendered tasks can be dragged with a handle, also between lists in the same comment. A nested list moves with its parent. A list with one item has no handle. | [docs](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/about-tasklists), [task-lists-element 2.0.5](https://github.com/github/task-lists-element/blob/main/src/task-lists-element.ts) |

### Rendering features

"Basic" is [basic syntax](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax).

| Feature | Exact behaviour | Source |
|---|---|---|
| Alerts | Five types. Not nested in other elements. | Basic |
| Footnotes | `[^1]`. They render at the bottom, wherever the text is. Not in wikis. | Basic |
| Math, inline | `$...$` or ``$`...`$``. The second form is for text that conflicts with Markdown. | [math](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/writing-mathematical-expressions) |
| Math, block | `$$...$$` or a `math` fence. GitHub uses MathJax. | [math](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/writing-mathematical-expressions) |
| Diagrams | Fences `mermaid`, `geojson`, `topojson` and `stl` (ASCII). | [diagrams](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/creating-diagrams) |
| Colour chips | `` `#0969DA` ``, `` `rgb(9, 105, 218)` ``, `` `hsl(212, 92%, 45%)` ``. **Only in issues, pull requests and discussions, not in `.md` files.** | Basic |
| Emoji | `:name:` | Basic |
| Relative links | Relative to the file. A `/` start means the repository root. Link text must be on one line. | Basic |
| Section links | Lower case, spaces to hyphens, punctuation removed. A repeated heading gets `-1`. | Basic |
| `<picture>` | Supported. `<source media="(prefers-color-scheme: dark)" srcset="...">` gives a dark image. | Basic, [quickstart](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/quickstart-for-writing-on-github) |
| `<details>` | Collapsed section. `open` shows it at the start. | [quickstart](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/quickstart-for-writing-on-github) |
| Line breaks | A single line break shows in issues, but **not** in `.md` files. | Basic |
| README size | Content after 500 KiB is cut. | [READMEs](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-readmes) |

## 5. Gap table

"—" means that the sources read here do not describe the feature. The value is a judgement, not a sourced fact. "Code" means that the OneMark source was read for this note. No row was tested in the running app.

| Feature | Bear | Obsidian | GitHub | Value | OneMark state |
|---|---|---|---|---|---|
| `<picture>` dark-mode images | — | — | Yes | **High** | Code: `packages/renderer/src/sanitize.ts` forbids `source` and `srcset`. This is a Read-view fidelity gap. |
| ``$`...`$`` math | — | — | Yes | **High** | Code: the engine sets `math_dollars` only, not the comrak option for this form. Fidelity gap. |
| Paste a URL on selected text | — | — | Yes | **High** | Code: `apps/web/src/assets.ts` has no such rule. |
| Paste replaces the selection | — | — | Yes | **High** | Code: HTML and image paste insert at the caret and do not remove the selection. Reproduce first; this is probably a bug. |
| Paste a table as Markdown | — | — | Yes | **High** | Code: HTML goes through Turndown, and `htmlToMarkdown` adds no table rule. Test it. |
| Search: phrase, OR, exclude, `tag:`, `path:`, tasks, dates | Yes | Yes | — | **High** | Today: all words only. |
| Templates with date and title | — | Yes | — | **High** | Missing |
| Rename a tag in all notes | Yes | Yes (1.16) | — | **High** | Missing. It writes to many files, so it needs a preview and undo. |
| Fold headings and lists | Yes | Yes | — | **High** | Missing |
| Snapshots of a note | — | Yes | — | **High** | Missing. It protects data. |
| Emoji suggestions after `:` | Yes | — | Yes | Med | Not seen in the code |
| Unlinked mentions | Yes | Yes | — | Med | Missing |
| Links to headings, `[[Note#Heading]]` | Yes | Yes | — | Med | Check the current state |
| Embeds, `![[Note]]` | — | Yes | — | Med | Missing. GitHub does not render it, so show it only as an extra. |
| Daily note | — | Yes | — | Med | Missing. The PRD excludes it today (`docs/02-PRD.md`). |
| Hover preview of links | — | Yes | — | Med | Missing |
| Typed front matter | — | Yes | — | Med | A panel exists. Types were not checked. |
| Drag tasks to a new position | Yes | — | Yes | Med | Tasks are clickable only. |
| Drag sections in the outline | — | Yes | — | Med | The outline is read-only. |
| Change alert type with a click | Yes | Yes | — | Med | Missing |
| `geojson`, `topojson`, `stl` fences | — | — | Yes | Med | Missing. Maps need tiles from the network. Show a clear fallback first. |
| Multiple cursors | — | Yes | — | Med | Not seen in the code |
| Back and forward history | Yes | — | — | Med | Not seen in the code |
| Tag as workspace | Yes | — | — | Med | Missing |
| Typography settings, more themes | Yes | — | — | Med | Not checked |
| Typewriter mode | Yes | — | — | Low | Missing |
| DOCX, ePub export | Yes (Pro) | — | — | Low | HTML and PDF exist. |
| Block references `^id` | — | Yes | — | Low | GitHub shows the id as text. |
| Colour chips | — | — | Issues only | Low | Do **not** add to Read view. GitHub does not show them in `.md` files. |
| Encrypted notes, OCR search | Yes (Pro) | — | — | Low | Conflicts with plain files. |

Start with the first five rows. They are small, and they correct GitHub fidelity.

## 6. Performance numbers

Only numbers from the maker of the product are listed. No maker gives the test machine or method for these numbers.

| Product | Statement | Source |
|---|---|---|
| Bear 2 | Opens *Moby Dick* in **55 ms**, and opens large notes more than five times faster than before. | [2023-07](https://blog.bear.app/2023/07/bear-2-is-here/) |
| Pele | 0.05–0.3 ms per diagram, against 6–82 ms for Mermaid.js. 230 kB against 1.6 MB gzip. | [pele.run](https://pele.run) |
| Obsidian 1.16.2 | Faster start with many links or attachments. Faster large tables, indexing and path search. **No numbers.** | [2026-12-22](https://obsidian.md/changelog/2026-12-22-desktop-v1.16.2/) |
| Obsidian 1.16.2 | Sync no longer waits about 10 seconds before it shows "Fully synced". This is a sync delay, not editor speed. | [2026-12-22](https://obsidian.md/changelog/2026-12-22-desktop-v1.16.2/) |
| GitHub | Limits only: README text is cut after 500 KiB. STL and GeoJSON files over 10 MB do not show. | [READMEs](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-readmes), [non-code files](https://docs.github.com/en/repositories/working-with-files/using-files/working-with-non-code-files) |

**Caution on the Bear number.** Bear gives two sizes for the same book and the same 55 ms: 94,000 words in July 2023, and 206,052 words in [August 2023](https://blog.bear.app/2023/08/behind-the-scenes-of-the-journey-to-bear-2/). Use the time as a target, not the size.

**A useful target for OneMark:** open a 200,000-word note in less than 100 ms. Obsidian forum posts with start times exist, but they are user reports. They are not in this table.

## Not verified

- The Mermaid version on github.com.
- The full text of the X posts about Pele.
- The current button order of the github.com toolbar.
- Pele issues #147 and #157.
- The OneMark states in section 5 come from code and the task brief, not from a test of the app.
