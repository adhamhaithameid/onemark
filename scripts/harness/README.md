# The kill -9 harness

Proves the PRD v2 crash claim on the desktop build: after `kill -9`, the
app recovers all text typed up to 1 s before the kill (MVB plan 2.2,
`onemark-76u.5.2`).

## Run

```bash
pnpm --filter @onemark/web build
(cd src-tauri && cargo build)
node scripts/harness/kill9.mjs
```

## What a run does

1. Moves the app-data directories aside (`~/Library/WebKit/com.adhamhaithameid.onemark` and `~/Library/Application Support/com.adhamhaithameid.onemark`) and restores them afterwards, so the run leaves no trace in the author's app state.
2. Creates a throwaway workspace with `note.md`, launches the real app into it (`ONEMARK_E2E_FOLDER`), straight into Notes (`ONEMARK_E2E_MODE`), with `note.md` open (`ONEMARK_E2E_OPEN_FILE`).
3. Types two bursts through AppleScript: burst A lands through autosave (the 1 s quiet period), burst B is typed and `kill -9` follows inside the quiet period.
4. Relaunches, waits for the journal replay, and reads the file.
5. Prints where each burst ended up and exits 0 only when burst A survived.

Burst B's outcome is logged, not asserted: a write inside the quiet period may replay through the journal (recovered draft) or fall inside the 1 s allowance.

## Requirements

- macOS accessibility permission for the terminal that runs the harness (System Events keystrokes).
- No debug OneMark instance running; port 5173 free.
- The app is driven only through its own window: focus, keystrokes, kill.
