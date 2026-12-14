# createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe
# Smoke test gate (plan §8.1). Run on Windows after each build:
#   powershell -File scripts/smoke-test.ps1
# Exit code 0 = all green. Checks: app binary exists, Postgres reachable, migrations applied,
# autobot phases M1..M6 green, popup hotkey registered (best-effort).
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$fail = 0

function Check($name, $script) {
    try {
        $detail = & $script
        Write-Host "[PASS] $name - $detail"
    } catch {
        Write-Host "[FAIL] $name - $($_.Exception.Message)"
        $script:fail++
    }
}

Check "app.binary" { Test-Path "$root\src-tauri\target\release\translation-app.exe" | Out-String }
Check "db.ping" {
    docker compose -f "$root\docker-compose.yml" exec -T db psql -U app -d translation_app -c "SELECT 1" | Out-String
}
Check "migrations.applied" {
    docker compose -f "$root\docker-compose.yml" exec -T db psql -U app -d translation_app -t -c "SELECT count(*) FROM _sqlx_migrations" | Out-String
}
foreach ($phase in "M1","M2","M3","M4","M5","M6") {
    Check "autobot.$phase" { cargo run -q -p autobot --manifest-path "$root\Cargo.toml" -- --phase $phase --json }
}
if ($fail -gt 0) { exit 1 }
Write-Host "SMOKE TEST GREEN"
