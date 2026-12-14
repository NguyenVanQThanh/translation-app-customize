# createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe
# Generates the per-phase e2e report (plan §8.3): runs autobot for the phase, collects
# pass/fail + timings, and gathers screenshots from docs/reports/e2e/<phase>/images
# into docs/reports/e2e/<phase>/report.md.
#   powershell -File scripts/gen-e2e-report.ps1 -Phase M2
param([Parameter(Mandatory=$true)][string]$Phase)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$dir = Join-Path $root "docs/reports/e2e/$Phase"
$imgDir = Join-Path $dir "images"
New-Item -ItemType Directory -Force -Path $imgDir | Out-Null

$sw = [System.Diagnostics.Stopwatch]::StartNew()
$json = cargo run -q -p autobot --manifest-path "$root\Cargo.toml" -- --phase $Phase --json | Out-String
$sw.Stop()
$cases = ($json | ConvertFrom-Json).cases

$lines = @("# E2E report — phase $Phase", "", "- generated: $(Get-Date -Format u)", "- duration: $($sw.Elapsed.TotalSeconds)s", "", "| Case | Result | Detail |", "|---|---|---|")
foreach ($c in $cases) {
    $mark = if ($c.ok) { "PASS" } else { "FAIL" }
    $lines += "| $($c.name) | $mark | $($c.detail -replace '\|','\|') |"
}
$lines += ""
$imgs = Get-ChildItem $imgDir -Filter *.png -ErrorAction SilentlyContinue
if ($imgs) {
    $lines += "## Screenshots"
    foreach ($i in $imgs) { $lines += "![${Phase} $($i.Name)]($($i.Name))" }
} else {
    $lines += "## Screenshots"
    $lines += "(no images captured in this environment — on a Windows desktop the autobot captures webview + full-desktop screenshots into images/)"
}
$lines | Set-Content (Join-Path $dir "report.md")
$ok = ($cases | Where-Object { -not $_.ok }).Count -eq 0
Write-Host "report written: docs/reports/e2e/$Phase/report.md ($($cases.Count) cases, $(if ($ok) {'GREEN'} else {'RED'}))"
if (-not $ok) { exit 1 }
