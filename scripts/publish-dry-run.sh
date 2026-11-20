#!/usr/bin/env bash
# Publish dry-run for the reusable engine packages (onemark-7et.5).
#
# Builds everything a real publish would build and runs both ecosystems'
# pack steps in dry-run mode. NO publish happens, NO tokens are needed or
# read: `npm pack --dry-run` and `cargo package` touch nothing remote. The
# script is the pre-flight a maintainer runs before an actual release; see
# docs/publishing.md for the release steps and the review checklist.
#
# Usage: scripts/publish-dry-run.sh
set -euo pipefail
cd "$(dirname "$0")/.."

fail() { echo "DRY-RUN FAIL: $1" >&2; exit 1; }

echo "== 1/5 cargo package --list (both crates) =="
cargo package -p onemark-engine --list --allow-dirty >/dev/null || fail "onemark-engine --list"
cargo package -p onemark-wasm --list --allow-dirty >/dev/null || fail "onemark-wasm --list"
echo "ok: both crate manifests resolve"

echo "== 2/5 cargo package --no-verify (engine) =="
cargo package -p onemark-engine --allow-dirty --no-verify
CRATE=target/package/onemark-engine-0.1.0.crate
[ -f "$CRATE" ] || fail "crate artifact missing"
tar -tzf "$CRATE" | grep -q "LICENSE.md" || fail "LICENSE.md not in crate"
echo "ok: crate builds; LICENSE.md included"

echo "== 3/5 wasm build (the npm package's payload) =="
./scripts/build-wasm.sh >/dev/null
[ -f packages/engine/wasm/nodejs/onemark_wasm_bg.wasm ] || fail "wasm artifact missing"
echo "ok: wasm artifacts built"

echo "== 4/5 npm pack --dry-run (engine) =="
(cd packages/engine && npm pack --dry-run >/dev/null) || fail "npm pack dry-run (engine)"
(cd packages/engine && npm pack --dry-run 2>&1 | grep -E "total files") || true
echo "ok: engine tarball resolves"

echo "== 5/5 npm pack --dry-run (renderer) =="
(cd packages/renderer && npm pack --dry-run >/dev/null) || fail "npm pack dry-run (renderer)"
echo "ok: renderer tarball resolves"

rm -rf target/package/tmp-crate target/package/onemark-engine-0.1.0.crate
echo
echo "DRY-RUN OK — nothing was published; no tokens were used."
echo "Review docs/publishing.md before a real release (licence + API-stability checklist)."
