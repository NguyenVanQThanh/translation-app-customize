# E2E report — Phase M1 (foundation)

<!-- createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe -->

- generated: 2026-12-14 (UTC) via `scripts/ci-verify.sh` in `rust:latest` container against real Postgres 16 (docker compose)
- duration: ~30s (compile) + e2e

| Case | Result | Detail |
|---|---|---|
| db.ping | PASS | SELECT 1 ok |
| schema.tables | PASS | _sqlx_migrations, app_sessions, conversations, events, exercise_attempts, exercises, ielts_tests, messages, session_missions, session_reviews, settings, topic_links, topics, vocab, vocab_topics |

Unit/smoke (`cargo test -p app-core`): **9 passed, 0 failed** (session state machine, voice end commands, STT/TTS stub roundtrip, chat stream, translate mock).

Deliverables: Rust workspace (`app-core`, `capture`, `autobot`, `src-tauri`), `docker-compose.yml` (postgres:16 on 127.0.0.1), sqlx migrations `0001_init` (full schema) + `0002_seed` (7 topics, 3 links, 5 vocab, 6 exercises, 2 IELTS tests), Tauri v2 skeleton (tray + dashboard + popup windows).

## Screenshots
(no images captured — this CI sandbox is headless; on a Windows desktop the autobot captures webview + full-desktop screenshots into `images/`)
