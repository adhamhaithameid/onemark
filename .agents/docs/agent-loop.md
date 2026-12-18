# agent-loop

Unattended implementation of beads tickets: **one program**,
[opencode-driver.mjs](opencode-driver.mjs). It owns the beads decisions
(ready/claim/resume/epic-finish, the watchdog ladder) and the worker runs.
**Complete reference: the
[chain manual](../../docs/automation/chain-manual.md)** — decisions, constants,
failure matrix, guardrails. Vocabulary in
[glossary.md](../../docs/automation/glossary.md),
the end-to-end flow in
[docs/automation/agent-chain-flow.md](../../docs/automation/agent-chain-flow.md),
run findings in [log.md](../../docs/automation/log.md), decisions in
[ADR 0002](../../docs/automation/adr/0002-epic-branches-and-finisher-prs.md).

## Architecture

```
opencode-driver.mjs (one process; run from a normal shell)
  ├─ beads decisions: bd ready / claim / resume (bd + gh CLIs directly;
  │  state in .chain-state.json; fs.watch on .beads/ ticks the chain
  │  the moment the store changes — polling is only a fallback)
  ├─ worker pool: --workers N slots, one epic each, one frontend
  │  worktree each (/tmp/opencode/sis-frontend-slot-<n>, E2E_PORT=300<n>),
  │  epic = exclusivity unit, gate admission (light) before every launch
  └─ per-slot runtime, picked at launch
      opencode raw (default, any amount): sessions on the shared
        service, zai-coding-plan/glm-5.3-flash, keyed by the z.ai
        coding-plan credential in auth.json
      --t3: all slots as T3 Code threads — visible in the sidebar,
        steerable by chat · --no-t3/--raw: explicit raw opencode
      each run: chain-prompt.md, {{TICKET}} substituted, ends with
      "handed off to ticket <id>" / "PARKED: …" / "CHAIN-STOP: …"
```

- **Model**: every runtime runs GLM-5.3-Flash at reasoning effort `high`;
  the opencode default is `zai-coding-plan/glm-5.3-flash` (`--model`
  overrides).
- **T3 Code cockpit (--t3)**: workers appear in the T3 Code sidebar as
  threads (`chain <id>`) — open to watch, type to steer, paid coding plan
  via `zai-coding-plan/glm-5.3-flash`.
- **Worker pool**: `--workers N` runs N slots concurrently — one epic per
  slot (two workers never share a branch or ledger), one frontend worktree
  per slot (`/tmp/opencode/sis-frontend-slot-<n>`, `E2E_PORT=300<n>`),
  announced with the worktree path in every worker prompt. A slot worktree
  blocked by the main checkout sitting on the epic branch: a clean main
  checkout is moved back to `main` and the add retried; a dirty one is
  logged and the slot runs without a worktree. Runtime mix: every slot runs
  a raw opencode session (`--t3` pins all slots to T3 Code threads instead);
  a provider wall parks the runtime's slots. The driver asks the resource
  gate (`light`) before every launch: WAIT leaves the slot empty for a
  later tick. Heavy runs are wrapped:
  `node scripts/agent-loop/resource-gate.mjs run <profile> -- <command...>`
  — the gate re-checks, then a machine-wide flock pool of
  `floor((RAM − reserve) / demand)` heavy slots serializes concurrent heavy
  runs (exit 90 = full pool, do other work and retry; 93 = scale down; any
  other exit is the command's own). See chain-prompt step 1d and the
  chain manual's "Worker pool" section.
- **Resource gate**: before heavy commands (verify chains, e2e, parallel
  tests) a worker runs [resource-gate.mjs](resource-gate.mjs) — it measures
  the machine live (cores, load, available memory, swap, disk), answers once,
  and exits 0 (go), 1 (wait — the worker does other work and asks again, or
  parks), or 3 (scale the command's concurrency down to what fits). It never
  sleeps or polls. On a small machine, set `RESOURCE_GATE_MAX_DEMAND_CORES=N`
  to bound a profile's default core demand (never an explicit `--cores`,
  never mem/disk) — without it, a full-core profile can WAIT forever behind
  the box's own background load; capped verdicts say so. The driver
  announces it with a live machine line in every worker prompt; chain-prompt
  step 1d carries the policy.
- **Tracking**: while a worker runs, the driver keeps `chain-view.md` in
  the repo root updated (self-overwriting, rolling 25 events — a live
  view, not a log). Open it in the editor's file viewer to follow the
  chain. `status` gives the same as JSON; transcripts live in the
  opencode store.
- **Worker prompt**: [chain-prompt.md](chain-prompt.md) — implement the
  ticket (build-screen skill), commit to the epic branch, push, close the
  ticket, end with the handoff line. The driver prepends runner notes: it
  bans `t3_*` tools in raw sessions; finishers are
  told not to claim the next ticket (step 7c).
- **Watchdog**: no pings, no nudges. The driver watches the run's events
  (T3 thread items, or opencode session events);
  15 min of silence → kill and relaunch: the interrupted run's session
  continues when it produced one (its context carries the work; a short
  nudge re-orients it per prompt step 8), a fresh full-prompt run only
  when nothing resumable exists. After 3 relaunches the driver blocks
  the ticket itself and moves on. Provider-limit failures wait exactly
  until the SDK's `usageLimits` reset timestamp, with a
  10 min → 1 h → 6 h ladder as fallback.
- **Resume**: an `in_progress` ticket found at tick time gets a fresh
  worker that reconciles state first (prompt step 8) — the durable lease
  is the beads `in_progress` status itself.
- **Skipping a blocked ticket**: a backend escalation blocks the ticket and
  the worker unlinks its dependents (`bd dep remove`) so the rest of the
  module keeps moving. When the backend issues close, the ticket re-opens
  (`opencode-driver.mjs resume-ticket <id>` or the next tick).
  Verification-failure blocks (no backend issue URLs) stay human-only.
- **Epic finish**: workers commit to the epic's branch (`epic/<slug>` from
  the epic title; created from `origin/main`, never `main` itself). When the
  last child closes, the tick claims the epic and launches a finisher
  ([epic-finish-prompt.md](epic-finish-prompt.md)): fast-forward local
  `main`, rebase the branch on `origin/main` (conflict → epic blocked,
  human needed), push `--force-with-lease`, open the PR (body per the `pr`
  skill), label the epic `awaiting-merge`. Agents never merge and never
  close a finished epic. New work on a finished epic (a fresh ticket, even
  on a closed epic) clears `awaiting-merge` and reopens the epic at claim
  time, so the finish cycle repeats: an open PR picks the commits up, a
  merged one is followed by a fresh PR carrying only the new work.

## Operating it

```sh
node scripts/agent-loop/opencode-driver.mjs                    # run the chain
node scripts/agent-loop/opencode-driver.mjs --once             # one ticket, then exit
node scripts/agent-loop/opencode-driver.mjs --dry-run          # preview decisions
node scripts/agent-loop/opencode-driver.mjs --smoke            # plumbing self-test (one real opencode session)
node scripts/agent-loop/opencode-driver.mjs --workers N        # N slots, one epic each, per-slot worktrees (default 1)
node scripts/agent-loop/opencode-driver.mjs --t3               # all slots as T3 Code threads instead
node scripts/agent-loop/opencode-driver.mjs --no-t3            # all slots as raw opencode sessions instead
node scripts/agent-loop/opencode-driver.mjs pause              # chain switch
node scripts/agent-loop/opencode-driver.mjs resume
node scripts/agent-loop/opencode-driver.mjs stop '<reason>'    # needs manual resume
node scripts/agent-loop/opencode-driver.mjs stats              # live stats
node scripts/agent-loop/opencode-driver.mjs status             # live picture: slots, runtimes, provider walls, backend sync
node scripts/agent-loop/opencode-driver.mjs sync-backend       # one-shot backend reference sync
node scripts/agent-loop/opencode-driver.mjs resume-ticket <id> # re-open a backend-unblocked ticket
```

The chain needs the shared OpenCode service — the driver starts it on
demand (`Service.ensure()`).

- **Single instance**: the chain loop and `--smoke` hold `.chain.lock`
  (pid-guarded). A second chain start refuses while the holder lives
  (`fatal: another chain instance already holds …`, exit 4); a crashed
  driver's lock is taken over. One-shot commands never lock, so `status`,
  `pause`, … work from any shell while the chain runs.

- Run the driver from a normal shell: a shell whose `LD_LIBRARY_PATH`
  points at another app's bundled libstdc++ (agent harnesses) breaks
  system node.
- Stop needs a human: `opencode-driver.mjs resume` to continue.
- Workflow problems: append to `docs/automation/log.md` (numbered list).
