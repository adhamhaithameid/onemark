# The kill -9 harness

Proves the atomic-write recovery invariant under a real `SIGKILL`
(MVB plan 2.2, `onemark-76u.5.2`): after a kill -9 mid-write, the journal
replay either recovers the completed draft into place or discards the
partial one and keeps the old version; the document never corrupts, the
journal ends empty, and no temp survives.

## Run

```bash
node scripts/harness/kill9-process.mjs
```

## What it proves

Two scenarios, each with a real `kill -9` of the writer process:

1. **Mid-write** — burst A is durably on disk; burst B is caught with its
   temp partially written. The replay discards the partial temp and keeps
   burst A (`discarded=["note.md"]`).
2. **After the write, before the rename** — the temp is complete and the
   rename is pending. The replay renames the draft into place
   (`recovered=["note.md"]`), so the newest text survives.

The chain is the storage package's own code (`writeAtomic`, the journal,
`recoverDrafts`) over a real filesystem; the child imports the real
source with `node --experimental-transform-types`. The seam models disk
timing — chunked writes for the temp, a small rename delay — so both kill
windows are observable; the protocol itself is untouched.

## The shell harness

`kill9.mjs` drives the full desktop app through the same scenario with
`ONEMARK_E2E_*` overrides (folder, mode, file, phase; the window parks in
a screen corner). It is blocked by `onemark-76u.5.3`: the shell's webview
renders a blank page and no script runs yet. The boot hooks it needs are
already in the shell (`main.ts` harness block, `e2e_harness_config` in
`src-tauri`).
