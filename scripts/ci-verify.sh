#!/usr/bin/env bash
# createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe
# CI verification: unit+smoke tests (offline) then autobot e2e phases M1..M6 against
# a real Postgres (set DATABASE_URL; in docker use host.docker.internal).
# Usage: bash scripts/ci-verify.sh
set -uo pipefail
cd "$(dirname "$0")/.."

echo "=== cargo test -p app-core (offline unit/smoke) ==="
cargo test -p app-core 2>&1 | tail -40

echo "=== autobot e2e phases ==="
rc=0
for p in M1 M2 M3 M4 M5 M6; do
  echo "--- phase $p ---"
  if ! cargo run -q -p autobot -- --phase "$p" 2>&1; then rc=1; fi
done
echo "=== ci-verify exit=$rc ==="
exit $rc
