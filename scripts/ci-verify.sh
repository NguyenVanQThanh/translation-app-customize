#!/usr/bin/env bash
# createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Antigravity
# CI verification: offline unit+smoke tests, workspace check, then isolated autobot M1..M7.
# Usage: bash scripts/ci-verify.sh
set -uo pipefail
cd "$(dirname "$0")/.."

rc=0
echo "=== cargo test --workspace (offline unit/smoke) ==="
if ! cargo test --workspace 2>&1; then
  rc=1
fi

echo "=== autobot isolated e2e phases (M1..M7) ==="
if ! cargo run -q -p autobot -- --phase all 2>&1; then
  rc=1
fi

echo "=== ci-verify exit=$rc ==="
exit $rc
