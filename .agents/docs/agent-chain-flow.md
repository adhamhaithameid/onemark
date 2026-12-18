# Agent chain flow

How an unattended beads ticket moves through the system — the narrative and
diagrams. The complete reference (Tick precedence, constants, failure matrix,
guardrails, file map) lives in [chain-manual.md](chain-manual.md); operating
commands in [`scripts/agent-loop/README.md`](../../scripts/agent-loop/README.md);
vocabulary in [glossary.md](glossary.md).

## The flow

```mermaid
sequenceDiagram
    participant D as driver (opencode-driver.mjs)
    participant S as slot (one epic, one worktree)
    participant G as resource gate
    participant B as beads store
    participant GH as backend issues

    D->>B: tick decision (bd ready / claim)
    D->>G: admission (light profile)
    G-->>D: ok → launch · wait → slot stays empty this tick
    D->>S: worktree on the epic branch + chain prompt
    S->>B: bd update (claim → in_progress)
    S->>G: run <profile> -- heavy command (gate + heavy slot)
    G-->>S: exec · 90 wait (full pool / busy machine) · 93 scale down
    S->>S: build the section (Figma → code → verify → commit)
    S->>B: bd close (in_progress → closed)
    S->>D: final message "handed off to ticket <id>" (or PARKED)
    note over D,B: epic with all children closed → finisher:<br>rebase epic branch on origin/main,<br>open PR, label awaiting-merge
    D->>B: tick again → next ready ticket (next free slot)
```

The driver fills every free slot each tick. The **epic is the exclusivity
unit**: a slot never takes a ticket whose epic another active slot owns, so
concurrent workers never share a branch, a router, or a ledger. Each slot
works in its own frontend worktree (`/tmp/opencode/sis-frontend-slot-<n>`,
`E2E_PORT=300<n>`).

## Runtimes

Every slot runs GLM-5.3-Flash at reasoning effort `high`. The runtime is
picked per launch:

- **opencode raw (default)** — sessions on the shared service,
  `zai-coding-plan/glm-5.3-flash`, keyed by the z.ai coding-plan credential
  in `auth.json`, scaling to any amount.
- **t3 threads (`--t3`)** — all slots as real T3 Code threads (`chain <id>`
  in the sidebar), watchable and steerable by chat. `--no-t3`/`--raw` pin
  all slots to raw opencode.

A provider wall parks the runtime's slots (`limitedUntilBy` in
`.chain-state.json`); the chain parks entirely when the runtime the
pool uses is limited. The driver checks the resource gate (light profile)
before every launch: on WAIT the slot stays empty and a re-admission tick
comes within a minute.

## Paths that branch off the happy path

- **Resource pressure**: every heavy command (verify chains, e2e, parallel
  tests) runs wrapped: `node scripts/agent-loop/resource-gate.mjs run
  <profile> -- <command...>`. The gate measures the machine, then takes one
  of `floor((RAM − reserve) / demand)` machine-wide flock slots before
  exec'ing the command. Exit 90 (WAIT): the machine is busy or the heavy
  slots for that profile are all taken — the worker does other work and runs
  the command again later, or parks. Exit 93 (SCALE): lower the command's
  concurrency to what fits. Waiting is never a verification attempt.
- **Backend escalation** (step 4 of the worker prompt): the worker files a
  GitHub issue (label `frontend request`), marks its ticket `blocked`, and
  unlinks the dependents (`bd dep remove`) so the rest of the module keeps
  moving. When the backend issues close, `resume-ticket <id>` (or the next
  tick, which the store watcher fires immediately) re-opens the ticket and
  it re-enters as ready. `CHAIN-STOP:` only when nothing is ready after the
  skip.
- **Stalled worker**: no activity for 15 min → the driver interrupts the
  worker and relaunches on the same slot — the interrupted run's session
  continues (its context carries the ticket, the code it wrote and the
  gate outputs; a short nudge re-orients it per prompt step 8), and a
  fresh full-prompt session only when the dead run produced nothing
  resumable. After 3 relaunches the driver blocks the ticket itself
  and moves on.
- **Verification failure** (3 attempts): the worker blocks its ticket with a
  failure note and skips forward like a backend escalation.
- **Epic finish**: when the epic's last child closes, the finisher rebases
  the epic branch on `origin/main`, opens the PR, labels `awaiting-merge` —
  see [chain-manual.md](chain-manual.md) for the full pipeline and the
  reopen cycle for late tickets.
