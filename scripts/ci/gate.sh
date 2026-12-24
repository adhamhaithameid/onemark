#!/usr/bin/env bash
# CI-only gate runner for onemark — the sis-backend pattern (scripts/ci/gate.sh):
# one entry per gate, independent of the development-side feedback chain.
#
# Usage (from the repository root):
#   bash scripts/ci/gate.sh <name>
#
# Gates (exit nonzero on failure; CI runs them with continue-on-error and
# aggregates the result files, so every gate always runs):
#   unit            pnpm -r test (per-package vitest; one full retry on failure,
#                   mirroring sis's flaky-retry.php)
#   typecheck       pnpm -r typecheck (tsc --noEmit everywhere)
#   type-coverage   type-coverage --at-least 80 per package tsconfig (the same
#                   tool and threshold the advisor-frontend verify chain uses)
#   coverage        per-package vitest --coverage on engine/renderer/storage/tokens;
#                   the packages' own floors assert (engine 85, renderer 93,
#                   storage 94 lines)
#   diff-coverage   >= 70 percent line coverage on lines added/modified against
#                   origin/${CHANGE_TARGET:-master} (scripts/ci/diff-coverage.mjs;
#                   < 20 executable changed lines emits ::warning:: only)
#   lint            ESLint with type information: no `any`, no lost promise,
#                   complexity limits
#   unused          knip: dead files, dead exports, wrong dependencies
#   crap            complexity against coverage, per function, at most 30
#   boundaries      pnpm lint:boundaries (dependency-cruiser entry points, no cycles)
#   bundle          builds apps/web (WASM included) and runs scripts/check-bundle.mjs
#                   (M6: initial payload <= 2 MB gzipped)
#   e2e             builds the web app and runs the Playwright flows in Chromium
# Warning gates (always exit 0, write result `warn`):
#   rust            cargo fmt/clippy/test on both Rust roots (CI keeps the
#                   dedicated `rust` job as the canonical blocking gate; this
#                   slot exists for local runs)
# Mutation tests run in their own workflow, mutation.yml.
#
# Each run writes build/ci/logs/<name>.log and build/ci/results/<name>
# (pass, fail, warn) and appends ::warning:: lines to build/ci/warnings.txt.
set -uo pipefail

name="${1:?usage: gate.sh <name>}"
out=build/ci
mkdir -p "$out/logs" "$out/results"
log="$out/logs/$name.log"
: > "$log"

run() {
  "$@" 2>&1 | tee -a "$log"
  return "${PIPESTATUS[0]}"
}

note() {
  printf '%s\n' "$*" | tee -a "$log"
}

warn() {
  printf '%s\n' "::warning::$*" | tee -a "$log" >> "$out/warnings.txt"
}

finish() {
  local kind="$1"
  printf '%s' "$kind" > "$out/results/$name"
  note "== $name: $kind =="
  if [ "$kind" = "fail" ]; then exit 1; fi
  exit 0
}

# Resolves the comparison base ref for diff-scoped gates (diff-coverage,
# mutation): merge-base target for PRs, otherwise master.
base_ref() {
  printf 'origin/%s' "${CHANGE_TARGET:-master}"
}

case "$name" in
  unit)
    run corepack pnpm -r test || rc=$?
    if [ "${rc:-0}" -ne 0 ]; then
      note "== unit: failure detected, one full retry (flaky-retry semantics) =="
      rc=0
      run corepack pnpm -r test || rc=$?
    fi
    [ "${rc:-0}" -eq 0 ] && finish pass || finish fail
    ;;

  typecheck)
    run corepack pnpm -r typecheck && finish pass || finish fail
    ;;

  type-coverage)
    rc=0
    # Every workspace project with a real tsconfig; threshold shared with the
    # advisor-frontend verify chain (80).
    for project in apps/web apps/marketing packages/engine packages/renderer packages/storage packages/design-tokens; do
      if [ ! -f "$project/tsconfig.json" ]; then continue; fi
      note "== type-coverage: $project =="
      # The marketing site has 98.6%; everything that ships in the app has 99.9%.
      min=99; [ "$project" = apps/marketing ] && min=98
      run corepack pnpm exec type-coverage --project "$project/tsconfig.json" --at-least "${TYPE_COVERAGE_MIN:-$min}" --detail || rc=1
    done
    [ "$rc" -eq 0 ] && finish pass || finish fail
    ;;

  coverage)
    rc=0
    for pkg in engine renderer storage design-tokens web; do
      note "== coverage: @onemark/$pkg (package floors assert where configured) =="
      run corepack pnpm --filter "@onemark/$pkg" run test:coverage || rc=1
    done
    if [ "$rc" -ne 0 ]; then
      # The screenshot and fuzz suites time out under coverage instrumentation
      # on a loaded machine (found 2026-12-18); one full retry, like unit.
      note "== coverage: failure detected, one full retry (flaky-retry semantics) =="
      rc=0
      for pkg in engine renderer storage design-tokens web; do
        run corepack pnpm --filter "@onemark/$pkg" run test:coverage || rc=1
      done
    fi
    [ "$rc" -eq 0 ] && finish pass || finish fail
    ;;

  diff-coverage)
    run node scripts/ci/diff-coverage.mjs --base "$(base_ref)" \
      --min "${DIFF_COVERAGE_MIN:-70}" \
      --coverage 'packages/engine/coverage/coverage-final.json' \
      --coverage 'packages/renderer/coverage/coverage-final.json' \
      --coverage 'packages/storage/coverage/coverage-final.json' \
      --coverage 'packages/design-tokens/coverage/coverage-final.json' \
      --coverage 'apps/web/coverage/coverage-final.json' \
      && finish pass || finish fail
    ;;

  boundaries)
    run corepack pnpm lint:boundaries && finish pass || finish fail
    ;;

  bundle)
    rc=0
    # Self-contained: the WASM artefacts are gitignored, so build them when
    # missing (needs the Rust toolchain on PATH).
    if [ ! -f packages/engine/wasm/web/onemark_engine.js ]; then
      PATH="$HOME/.cargo/bin:$PATH" run ./scripts/build-wasm.sh || rc=1
    fi
    if [ "$rc" -eq 0 ]; then
      run corepack pnpm --filter @onemark/web build || rc=1
    fi
    if [ "$rc" -eq 0 ]; then
      # Separate runs on purpose: piping the check through tee returned tee's
      # exit status, so an over-budget bundle could not fail this gate
      # (found 2026-12-18). `run` logs and keeps the real status.
      run node scripts/check-bundle.mjs || rc=1
    fi
    [ "$rc" -eq 0 ] && finish pass || finish fail
    ;;

  e2e)
    rc=0
    if [ ! -f packages/engine/wasm/web/onemark_engine.js ]; then
      PATH="$HOME/.cargo/bin:$PATH" run ./scripts/build-wasm.sh || rc=1
    fi
    if [ "$rc" -eq 0 ]; then
      run corepack pnpm --filter @onemark/web build || rc=1
      # The playwright webServer spawn trips the local corepack shim's version
      # check (found 2026-12-18), so this gate starts the preview server
      # itself. OM_E2E_SERVER=external makes the Playwright config reuse it:
      # in CI the config otherwise refuses a busy port (first real run).
      port="${OM_E2E_PORT:-4173}"
      if curl -s -o /dev/null "http://localhost:$port/"; then
        # The tests would run against the page of another project.
        note "e2e: port $port is in use. Set OM_E2E_PORT to a free one."
        finish fail
        exit 1
      fi
      (cd apps/web && exec ./node_modules/.bin/vite preview --port "$port" --strictPort >> "../../$log" 2>&1) &
      server=$!
      for _ in $(seq 1 30); do
        curl -sf -o /dev/null "http://localhost:$port/" && break
        sleep 1
      done
      run corepack pnpm --filter @onemark/web exec playwright install chromium --with-deps || rc=1
      if [ "$rc" -eq 0 ]; then
        OM_E2E_SERVER=external run corepack pnpm --filter @onemark/web test:e2e --project chromium || rc=1
      fi
      # Only the server of this gate: the port can belong to another project.
      kill "$server" 2>/dev/null || true
    fi
    [ "$rc" -eq 0 ] && finish pass || finish fail
    ;;

  rust)
    rc=0
    export PATH="$HOME/.cargo/bin:$PATH"
    run cargo fmt --all -- --check || rc=1
    run cargo clippy --workspace --all-targets -- -D warnings || rc=1
    run cargo test --workspace || rc=1
    run cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check || rc=1
    run cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings || rc=1
    run cargo test --manifest-path src-tauri/Cargo.toml --workspace || rc=1
    [ "$rc" -eq 0 ] && finish pass || finish fail
    ;;

  lint)
    run corepack pnpm lint && finish pass || finish fail
    ;;

  unused)
    run corepack pnpm lint:unused && finish pass || finish fail
    ;;

  crap)
    # Reads the coverage files of the coverage gate, so it runs after it.
    run corepack pnpm crap && finish pass || finish fail
    ;;

  *)
    note "unknown gate: $name"
    exit 2
    ;;
esac
