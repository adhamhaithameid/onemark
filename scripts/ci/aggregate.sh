#!/usr/bin/env bash
# Determine-result step (the sis-backend pattern): every gate always runs and
# writes build/ci/results/<name>; this aggregation fails the pipeline when any
# FAILING gate wrote anything but pass — a missing file means the gate never
# ran (an earlier step died), which is also a failure. Warning gates never
# affect the outcome.
set -u

out=build/ci
mkdir -p "$out"

# Gates that must pass. The warning gate (rust-local) is absent here.
failing_gates="unit typecheck lint unused type-coverage coverage diff-coverage crap boundaries bundle e2e"
warning_gates="rust"

failed=0
for gate in $failing_gates; do
  result_file="$out/results/$gate"
  if [ ! -f "$result_file" ] || [ "$(cat "$result_file")" != "pass" ]; then
    echo "Gate failed or missing: $gate"
    failed=1
  fi
done

if [ "$failed" = 1 ]; then
  echo FAILURE > "$out/status"
else
  echo SUCCESS > "$out/status"
fi

for gate in $warning_gates; do
  if [ -f "$out/results/$gate" ]; then
    echo "warning gate $gate: $(cat "$out/results/$gate")"
  fi
done

cat "$out/status"
[ "$failed" = 0 ]
