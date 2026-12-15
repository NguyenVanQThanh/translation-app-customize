# createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Antigravity
# Smoke test gate (plan §8.1). Run on Windows after each build:
#   powershell -File scripts/smoke-test.ps1
# Exit code 0 = all green. Runs autobot M1..M7 inside isolated `translation_app_test` DB.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$fail = 0

function Check($name, $script) {
    try {
        $global:LASTEXITCODE = 0
        $detail = & $script
        if ($LASTEXITCODE -ne 0) {
            throw "exit code $LASTEXITCODE"
        }
        Write-Host "[PASS] $name - $detail"
    } catch {
        Write-Host "[FAIL] $name - $($_.Exception.Message)"
        $script:fail++
    }
}

Check "app.binary" {
    $exe = "$root\target\release\translation-app.exe"
    if (-not (Test-Path $exe)) { throw "missing $exe" }
    $exe
}
Check "db.ping" {
    $out = docker compose -f "$root\docker-compose.yml" exec -T db psql -U app -d translation_app -c "SELECT 1" | Out-String
    if ($LASTEXITCODE -ne 0) { throw "psql failed" }
    $out.Trim()
}
Check "migrations.applied" {
    $out = docker compose -f "$root\docker-compose.yml" exec -T db psql -U app -d translation_app -t -c "SELECT count(*) FROM _sqlx_migrations" | Out-String
    if ($LASTEXITCODE -ne 0 -or [int]$out.Trim() -lt 1) { throw "no migrations applied" }
    $out.Trim()
}
Check "autobot.all" {
    $out = cargo run -q -p autobot --manifest-path "$root\Cargo.toml" -- --phase all | Out-String
    if ($LASTEXITCODE -ne 0) { throw $out }
    "M1..M7 GREEN (isolated test DB)"
}

if ($fail -gt 0) { exit 1 }
Write-Host "SMOKE TEST GREEN"
