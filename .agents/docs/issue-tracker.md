# Issue tracker: Beads (`bd`)

Issues and specs for this repo live in **beads**, a Dolt database at
`.beads/` operated via the `bd` CLI. Run `bd prime` for full workflow
context. `.beads/issues.jsonl` is a passive local export, not the source
of truth.

Unlike the sibling repos, this project **does sync** the beads store
through the git remote (`refs/dolt/data`, via `bd dolt push/pull`) — the
schema migration is single-migrator: apply locally, publish with
`bd dolt push`, never let two clones migrate independently.

Rules (shared with the sis-backend/frontend-builder pattern):

- Use `bd` for ALL task tracking; no markdown TODO lists.
- An issue exists before the code does; close it with evidence appended
  (`bd update --append-notes`, `bd close --reason`).
- `bd ready` finds work; `bd show <id>` before editing; `bd update <id>
  --claim` claims atomically.
- Never run `bd` inside worktree subagents (they share the one store).
- Triage labels: see [triage-labels.md](triage-labels.md).
