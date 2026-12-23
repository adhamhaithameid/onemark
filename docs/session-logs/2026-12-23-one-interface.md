# 2026-12-23: one interface on every platform

The author asked for a review of all work and tickets, Tauri 2 on every platform, one interface, Bear's features in the viewer, and GitHub's and Obsidian's in the editor. Decision: [ADR-0036](../adr/0036-one-interface-tauri-everywhere.md). Changes: [CHANGELOG](../../CHANGELOG.md).

## State

- Worktree `~/Desktop/code/onemark-wt-shell`, branch `work/shell-webview-fix`: three older commits, plus this session **uncommitted**.
- `master` does not have the desktop fix or the data-loss fixes. The live site still has the math, colour and data-loss bugs.
- Tickets with the label `ready-to-merge` close when this merges.

## Found by review

These were in shipped code or in tickets marked as done:

| Fault | Why the checks missed it |
|---|---|
| A nested file saved over the root file with the same name | Every save test used a file at the root |
| Undo emptied a note after opening it | No test pressed undo |
| File watching was never compiled in | Fakes tested the adapter; nobody ran the real app |
| Math showed twice, code had no colours | The E2E test looked for a class name, not for a colour |
| Copy and paste did not work on macOS | The menu test read the table, not the menu |

The pattern: tests of parts passed while the app was broken. The new tests use the app as a user does and check the file or the page.

## Checked in the real macOS app

- `scripts/harness/kill9.mjs`: text survives `kill -9`.
- A change by another program shows in the open note and in the tags.
- A file from outside the library opens in its own window.

## Not checked

- Windows, Linux and Android: `platforms.yml` has not run. It needs a push.
- Touch on a real phone, VoiceOver and other screen readers.
- Speed of a 1 MB note. The budgets of ADR-0019 still fail (`onemark-7et.2`).
- Signing and stores.

## Removed

`notes-shell`, `mode`, `tree-view`, `tree-fake`, `library-section`, `workspaces`, `external-change`, `tauri-folder-storage` and their tests. ADR-0036 replaces them. Their tests went with them; the storage contract tests stay.
