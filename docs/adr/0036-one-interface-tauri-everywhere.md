# ADR-0036: One interface, Tauri 2 on every platform

**Status:** Accepted · **Date:** 2026-12-23 · Supersedes ADR-0033 and the two-shell part of ADR-0025. Amends ADR-0035: autosave is always on.

## Context

On 2026-12-23 the author gave these rules:

- Every platform uses Tauri 2: macOS, Windows, Linux, iOS and Android. The web runs the same app.
- One interface for every platform.
- The viewer works like Bear. The editor works like GitHub and Obsidian.
- The work happens in Rust.

Facts that bind the decision:

- ADR-0033 planned a second, native Rust interface (egui, iced or slint) for the desktop. That is not Tauri, and it is a second interface.
- ADR-0025 gave the app two shells, Viewer and Notes, with a mode button, four view buttons and two pane buttons. Three controls changed one thing.
- A Tauri window shows a web page. Rust has no text editor for a web page that comes near CodeMirror.

## Decision

We ship one Tauri 2 app with one interface, and we move every part that is not drawing or typing into Rust.

- **Library, notes, note.** Three columns on a wide window, two on a tablet, one on a phone. The same code draws all of them.
- **A note has two states.** Read shows GitHub's rendering. Edit has GitHub's toolbar and three editors: Live, Source and Split.
- **A file from outside the library** opens in its own window, without the library.
- **Rust owns** parsing (`onemark-engine`), the library index and search (`onemark-index`), and every file operation (`src-tauri/src/library.rs`). The web build runs the first two as WASM.
- **TypeScript owns** the page: columns, menus, CodeMirror, and the HTML renderer with its sanitiser. ADR-0028 tracks the renderer's move to Rust.
- **Extras never change GitHub's output.** Wikilinks, tags and clickable tasks are added to the page after the renderer and the sanitiser.

## Alternatives rejected

| Option | Why rejected |
|---|---|
| Native Rust interface for the desktop (ADR-0033) | Not Tauri. A second interface to build and keep equal. It cannot run on the web. |
| Interface in Rust through Leptos or Dioxus, inside Tauri | The editor would still be CodeMirror, through bindings. A rewrite of all screens for no gain that a user sees. |
| Keep the two modes | The author asked for one interface. The mode button also hid the library from the people who read in the Viewer. |

## Consequences

**Good:** one interface to design, test and translate. The index gives the same answers on every platform, because it is the same code. Search over 10,000 notes (30 MB) took 8 ms in a native release build.

**Bad / accepted cost:** the interface is not Rust. The first page load carries the shell, which the Viewer did not load before.

**Reversibility:** the Rust crates do not know the interface. A native interface could still use them.
