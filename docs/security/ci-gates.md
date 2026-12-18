# CI security gates (onemark-5bw.3)

Four gates run on every push to master, every PR, and on a weekly cron
(Sundays 03:17 UTC) so advisories that land between PRs still get caught.
Workflow: [.github/workflows/security.yml](../../.github/workflows/security.yml).
Every action is pinned to a full commit SHA — tag names are mutable, SHAs
are not.

## 1. `cargo audit` — known advisories

Checks both Cargo lockfiles against the RustSec advisory database:

- the repo workspace (`Cargo.lock` — the engine crates),
- the shell (`src-tauri/Cargo.lock` — the Tauri runtime tree).

Any unacknowledged advisory fails the build. An ignore needs a dated entry
in `deny.toml`'s `[advisories].ignore` (each carries a 6-month `expiry`, so
the gate re-flags it and forces a fresh review) and a tracking bead — an
advisory is a fidelity-and-safety change, never a chore.

Run locally:

```sh
cargo audit                                            # repo root (workspace lockfile)
cargo audit --manifest-path src-tauri/Cargo.toml       # the shell lockfile
```

Known-warnings policy: unmaintained/yanked crates that only arrive through
tauri's own tree are recorded as dated, expiring ignores in `deny.toml`
(`cargo audit` warns on them; `cargo deny` is the gate that enforces the
policy). Tracked in `onemark-k0p`.

## 2. `cargo deny` — licences, bans, sources

Policy lives in [deny.toml](../../deny.toml) at the repo root, applied to
both roots. What it enforces:

- **Advisories**: same database as `cargo audit`, under the same policy.
- **Licences**: the dependency tree may ship only the licences in the
  allowlist (MIT, Apache-2.0, BSD, ISC, Unicode, Zlib, MPL-2.0, …). A new
  licence fails the gate and forces a review before it can enter.
- **Bans**: duplicate crate versions warn until the tree settles, wildcards
  are denied.
- **Sources**: only crates.io; git dependencies are denied by default.

Run locally (note the flag position — cargo-deny 0.21 rejects
`--manifest-path` after the `check` subcommand):

```sh
cargo deny check                                  # repo root
cargo deny --manifest-path src-tauri/Cargo.toml check   # the shell
```

## 3. `cargo fuzz` — the Rust parser

Two libFuzzer targets over the engine's public surface, 60 s each in CI
(bounded on purpose — the value is in running often, not long):

| Target | Entry | Invariant |
|---|---|---|
| `parse_ast` | `onemark_engine::parse` | any byte string parses without panic; the AST JSON is always valid, parseable JSON (the shell's IPC contract) |
| `render_html` | `onemark_engine::render_to_html` | any byte string renders without panic or hang; output stays finite (`≤ 16× input + 4 KiB`) |

Hostile content is *expected* through this door: sanitisation is a
render-layer responsibility (NFR-2). The parser gate is about crashes,
hangs and size explosions.

Harnesses: [fuzz/fuzz_targets/](../../fuzz/fuzz_targets/). Seed corpus:
[fuzz/seeds/](../../fuzz/seeds/) — small real documents from
`fidelity/corpus` so the first seconds explore markdown-shaped input. Runs
write grown entries to `corpus/` (the first directory argument, gitignored);
`seeds/` stays read-only.

Run locally (nightly overrides the pinned toolchain, by design):

```sh
cd fuzz
# corpus/ is the growing corpus (gitignored); seeds/ stays read-only.
cargo +nightly fuzz run parse_ast corpus seeds -- -max_total_time=60
cargo +nightly fuzz run render_html corpus seeds -- -max_total_time=60
```

A crash produces a reproducer under `fuzz/artifacts/` (gitignored, like
`corpus/` and `target/`) — turn it into a unit test in
`crates/onemark-engine/tests/` as part of the fix.

## 4. sanitiser property fuzz — the TypeScript layer

`packages/renderer/test/sanitize.property.test.ts` runs ~1200 generated
inputs (structured markdown documents, HTML soup, byte soup) through
`renderToSafeHtml` / `sanitiseHtml` and asserts the output is **inert**:
no script/iframe/object/embed/form/style/media tags, no `on*` attributes,
no forbidden attributes, no `javascript:` / `vbscript:` / `data:text/html`
URLs — for every generated case, not just the hand-picked vectors in
`sanitize.test.ts`.

CI sets `FAST_CHECK_NUM_RUNS=4000` to push the case count 10× past the
local default while staying in minutes.

Run locally:

```sh
corepack pnpm install --frozen-lockfile
cd packages/renderer
./node_modules/.bin/vitest run test/sanitize.property.test.ts
```

A failure here is a real sanitiser bug: reduce the input with fast-check's
counterexample, write it into `sanitize.test.ts` as a unit case, fix, then
let the property suite back to green.

## What these gates do not cover

- **The shell's Rust surface** (`src-tauri` commands) is audited and
  policy-checked, but not fuzzed — the parse fuzz targets cover the engine
  crate it calls into.
- **JS dependency behaviour**: `pnpm audit` (run in the workflow via
  `pnpm audit --prod=false`) reports known advisories; behavioural
  compromise of a dep is out of scope for any static gate — that is what
  the release pinning and reproducible-build work (onemark-5bw.4) is for.
- **Long-running fuzzing**: 60 s per target per run. Deeper budgets belong
  on a scheduled job (the weekly cron runs the same bounds; raise them
  deliberately if you want an overnight run).
- **JS audit depth**: on push/PR only production dependencies block
  (`pnpm audit --prod`); the weekly cron audits the full tree including dev
  dependencies and reports without failing (artifact on failure). The dev
  tree carries ~50 known transitive advisories today — the upgrade work is
  tracked in `onemark-w7f`. Remediation so far: `next` bumped to 16.4.6
  (critical RCE, marketing build verified) and a root override pinning
  `katex` to ^0.18.2 (mermaid's nested copy; renderer suite green).
