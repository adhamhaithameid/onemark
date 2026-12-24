# ADR-0037: Plugins for Obsidian run in a sandbox

**Status:** Accepted · **Date:** 2026-12-24 · Amends ADR-0025, which said "no plugin host".

## Context

- The author asked for Obsidian's plugins in OneMark. On 2026-12-24 the author chose a sandbox and not full access.
- An Obsidian plugin is one JavaScript file with full access: the page, the network, and on the desktop all files of the user. Obsidian has no permissions.
- Our content policy (`apps/web/src/csp.ts`) forbids `eval` and scripts from outside. It allows WebAssembly.
- The notes are the most valuable thing that the app holds. In the desktop app, a script in the page can also call the Rust commands.

## Decision

Each plugin runs in its own QuickJS engine, compiled to WebAssembly, in its own web worker, and it talks to the app only through text messages that the page checks.

- **The box** (`plugins/sandbox.ts`) gives the code no page, no network, no storage and no Tauri bridge. It has 64 MB of memory and 5 seconds of work without a pause. After that the plugin stops, and the app goes on.
- **The API** (`plugins/obsidian-api.js`) is the module `obsidian`, written for the inside of the box. It protects nothing, because the plugin can change it.
- **The page** (`plugins/plugin-host.ts`) treats each message as hostile. It checks the form, the rights and the path.
- **Rights belong to one library.** A plugin is off until the user turns it on. The question names what the plugin can do. `read` gives names and texts of all notes, `write` changes them. New code loses the old rights.
- **The open note** goes to a plugin only with a command that the user runs.
- **A picture from the web** in a change by a plugin needs a yes from the user. Its address is the one way out that is left (TM-012).
- **Installation** is by hand: the user chooses `manifest.json` and `main.js`. The app never downloads code.

## Alternatives rejected

| Option | Why rejected |
|---|---|
| Full access, as in Obsidian | One bad plugin reads and deletes every note. It also needs `unsafe-eval`, which weakens the app for users without plugins. |
| `<iframe sandbox>` | The frame inherits our content policy, so it cannot run the code. A frame with its own policy needs `unsafe-eval` there, and a frame can load pictures and pages, which is network. |
| A worker with `eval` | Needs `unsafe-eval`. A worker has `fetch`, IndexedDB and the storage of the notes. |
| A JavaScript engine in Rust (`boa`, `rquickjs`) | The web build would carry the same thing in a bigger file. The rules stay in the page, so the engine can change later. |

## Consequences

**Good:** the content policy did not change. The same code runs on the web, the desktop and phones. A plugin that hangs stops alone.

**Bad / accepted cost:** plugins that draw their own views, change the editor itself or use the network do not work. On 2026-12-24 we started 177 published plugins: the 100 with the most downloads, and others that work on text. 76 of them loaded. The others stop with the reason on the screen. "Loaded" does not mean that every command works.
The engine adds 250 KB (gzip). It loads when the first plugin starts, but the service worker stores it for work without a network.

**Reversibility:** high. The API file and the page's checks do not know the engine. We look at this again when the author wants plugins with their own views.

---
*Never edit a decided ADR. Supersede it with a new one. The record of having been wrong is the valuable part.*
