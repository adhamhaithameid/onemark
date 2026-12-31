# Shortcuts and Siri

OneMark for macOS and iOS opens `onemark://` links. Apple's Shortcuts app can open a link, and Siri can run a shortcut by its name.

**Status:** On 2026-12-31 a built Mac app took a real `onemark://quick-note` link and saved the note. Nobody has run a shortcut with Siri yet. Native Siri actions, without a shortcut, need a signed app (`onemark-1u9.11`).

## Add a quick note with your voice

1. Open the Shortcuts app and make a new shortcut.
2. Add **Dictate Text**.
3. Add **URL Encode**. Its input is the dictated text.
4. Add **Open URLs** with this address. Put the encoded text at the end:
   `onemark://quick-note?color=yellow&text=`
5. Name the shortcut **Quick note**.
6. Say "Siri, Quick note", and then your note.

OneMark opens and saves the note at once.

## The links

| Link | What it does |
|---|---|
| `onemark://quick-note?text=Buy%20milk&color=blue` | Saves a quick note. Without `text`, it opens the board. |
| `onemark://quick-notes` | Opens the board. |
| `onemark://new` | Starts a note. |
| `onemark://daily` | Opens the note of today. |
| `onemark://open?note=Projects/Plan.md` | Shows a note of the open library. |

The colours are `yellow`, `orange`, `pink`, `purple`, `blue`, `green` and `grey`.

A link can add a note or show one. It can never change, delete or send one.

## In the web app

Add `?do=` to the address, for example `https://onemark.pages.dev/app/?do=quick-note&text=Buy%20milk`. The text waits in the field, and you save it. Any web page can make such a link, so OneMark does not save it alone.
