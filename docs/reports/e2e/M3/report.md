# E2E report — Phase M3 (dashboard basics)

<!-- createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe -->

- generated: 2026-12-14 (UTC) via autobot `--phase M3` against real Postgres

| Case | Result | Detail |
|---|---|---|
| dashboard.stats | PASS | vocab=8 done=0 pending=6 usage_s=84 ended=2 |
| app_session.record | PASS | app_session id=3 |

Deliverables: `dashboard_stats` (vocab count, exercises done/pending, total usage time, ended conversations), `app_sessions` time tracking, dashboard tab in `src/app.js` (stats cards), Tauri IPC commands (`dashboard_stats_cmd`, `search_vocab_cmd`, `add_vocab_cmd`).

## Screenshots
(no images captured — headless CI; see `images/` on a Windows run)
