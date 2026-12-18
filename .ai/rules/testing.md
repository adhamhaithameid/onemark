# Testing and gates rules

Scope: every test, gate script and workflow in the repository.

- A beads issue exists before the code does; the commit message carries
  the id (`type(scope): summary — onemark-<id>`).
- Tests run per package, never at the repo root (the root-level vitest
  run sweeps in browser-only suites — a false failure).
- Behaviour is pinned at the seam: jsdom integration suites drive the
  workspace through its entry point with the real engine and renderer;
  unit tests test the pure parts. Testing past the interface means the
  module is the wrong shape.
- The gates always run and the aggregation decides: a gate that never
  ran is a failure, not a skip. New gates join `scripts/ci/gate.sh`,
  `aggregate.sh`, and the workflow's gate list together.
- Floors and budgets are gates, not suggestions: coverage floors,
  the 2 MB bundle budget, M5 parity >= 98%, quick-open p95. Relaxing one
  needs an ADR and a recorded number first.
- Flakiness gets diagnosed, not retried blind: one retry in the gate is
  the tolerance; a test that flakes twice gets a root-cause fix.
- CI is PR-only: no direct pushes to `master`; a PR must pass the gates
  (and show the report comment) before merge.
