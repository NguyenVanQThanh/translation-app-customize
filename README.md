# translation-app-customize (v1.0)

<!-- createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Antigravity -->

Local Windows desktop app for **EN–EN / EN–VI translation and vocabulary learning**:
a dashboard monitor (vocab, usage time, exercises incl. IELTS-format reading/listening,
mindmap-organized topics) plus a **Unikey-style background popup** that translates or
saves any highlighted text.

Full plan: [`docs/plan/v1.0-translation-app-plan.md`](docs/plan/v1.0-translation-app-plan.md)

## Stack
Rust workspace + **Tauri v2** (tray + dashboard + always-on-top popup), **PostgreSQL 16 in
Docker** via `sqlx`, WordNet-backed EN–EN dictionary + LibreTranslate container for EN↔VI,
**Mistral API (priority) ↔ Ollama local** dual-mode AI chat with SSE streaming, voice mode
(mic → STT → chat → TTS), mission-based sessions with voice-command exit, per-session
transcript + AI review report. No RabbitMQ/Kafka locally — in-process event bus + Postgres
outbox behind an `EventBus` trait (brokers are for the future cloud version).

## Quick start (Windows)
```powershell
cp .env.example .env          # then set MISTRAL_API_KEY
docker compose up -d db       # Postgres on 127.0.0.1:5433 (migrations auto-applied)
python scripts/import-wordnet.py   # optional: load full 155k+ Princeton WordNet EN-EN entries
cargo tauri dev               # dashboard + tray; Ctrl+Shift+D = quick-translate popup; right-click tray -> Quit Translation App
```

## Testing
```powershell
cargo test                                  # unit + smoke (tests/smoke.rs, no DB needed)
cargo run -p autobot -- --phase M1 --json   # API/DB-level e2e per phase (M1..M6)
powershell -File scripts/smoke-test.ps1     # full smoke gate
powershell -File scripts/gen-e2e-report.ps1 -Phase M2   # e2e report + screenshots
```
Reports land in `docs/reports/e2e/<phase>/` (report.md + images/).

## Layout
```
├── Cargo.toml            # workspace
├── crates/core           # db, translate, chat, voice, session, events (cross-platform)
├── crates/capture        # Windows-only text selection capture (UIA/Win32/clipboard)
├── crates/autobot        # e2e driver per phase
├── src-tauri/            # Tauri v2 app (tray, dashboard window, popup window)
├── src/ + index.html + popup.html + vite.config.js   # webview frontend
├── migrations/           # sqlx migrations (full schema + seed)
├── docker-compose.yml    # postgres:16 (127.0.0.1) + libretranslate
├── scripts/              # memory sync + smoke-test + e2e report generator
├── tests/smoke.rs        # offline smoke test
└── docs/plan + docs/reports
```

## Conventions
- All repo files are in **English** (rule in `AGENTS.md` / `CLAUDE.md`).
- Never commit real `.env` values — only `.env.example` (enforced by `.gitignore` +
  tool denylists in `.vibe/config.toml`).
- Memory: `MEMORY.md` (in-repo) + `memory-bank/` (independent gitignored repo, branch
  `translation-app-customize`, synced via `scripts/memory-pull.sh` / `memory-push.sh`).
