# 0035 — Autosave: one write queue per tab, Notes only, desktop deferred

Date: 2026-12-18 · Status: Accepted · Bead: `onemark-b97`

## Context

PRD v2 Writing (must): autosave writes a temp file, then renames it, and a
kill -9 loses at most one second of typing. The storage seam (`onemark-76u.5`)
already shipped `writeAtomic`, the journal, and an `AutosaveController` —
unwired, because the mode matrix grants autosave to Notes only. Wiring it
raised decisions the seam could not make alone.

## Decision

1. **One write queue per open tab.** A tab's `AutosaveController` runs one
   write at a time; the newest text replaces older waiting text; `saveNow`
   waits behind the write in flight. Two atomic writes for one document share
   one temp file and one journal entry, so an older write that lands last
   would replace newer text while the tab shows clean.
2. **Identity, not content, decides cleanliness.** The write holds the tab's
   text object from the change that scheduled it. A landing write marks the
   tab clean only while that object is still current. Undo back to identical
   text must not clean a tab whose queued write is older.
3. **Autosave is opt-in per shell.** `WorkspaceOptions.autosave` starts it;
   `setAutosave(false)` stops it. The entry point turns it on for Notes and
   off for the Viewer (mode matrix, ADR-0025). Closing a changed tab writes
   first and asks only when that write fails; without autosave the old
   confirm-first rule stays.
4. **The quiet period and the max wait are both 1000 ms** (PRD v2's 1 s).
   Typing that never pauses still writes once per second.
5. **The desktop shell keeps autosave off until `onemark-76u.5.1`.**
   `providerSeam.rename` clears the target through `deleteToTrash`, which is
   the verified Rust `trash_path` call on desktop. Every overwrite save moves
   the old version to the OS trash; autosave would put hundreds of copies
   there per session. The fix is a replacing rename command in Rust.

## Rejected

- **One shared queue for all tabs.** A slow or failing write on one document
  would delay every other tab's saves.
- **Content comparison instead of identity.** Equal text after undo would
  clean a tab while an older queued write is still in flight.
- **Autosave inside the storage package.** Which tabs save is shell policy
  (the mode matrix); the package owns only the write protocol and timing.

## Consequences

- The web crash story completes with `onemark-76u.14` (a persisted IndexedDB
  journal); today a web relaunch cannot replay a write that was in flight.
- The desktop kill -9 harness (MVB plan 2.2) unblocks when `onemark-76u.5.1`
  lands; then `main.ts` drops the `!IN_TAURI` condition.
