# MEMORY.md — project memory, checkpoints & related nodes

Single in-repo memory store for all agents working in this project.
File-based memory is the best match for this harness (pstack is markdown-driven;
harnesses bundle file memory at no extra cost, unlike Mem0/Zep/Letta which are
for cross-app, multi-user, temporal-graph needs).

Rules:
- Every agent session updates this file at phase changes and before ending.
- **Checkpoint at every finished part** (not just session end): append a checkpoint line here, write a dated note in `memory-bank/memories/`, register it in `memory-bank/INDEX.md`, then `memory-push.sh` and commit the updated `MEMORY.md` + `.vibe/harness/memory-security.toml`.
- Keep entries short; link to files, don't paste code.
- Checkpoints are resumable: a new session can pick up from the latest one.
- **Two-layer memory**: this file = checkpoints/project map (human-readable,
  git-committed). Mem0 MCP (`mcp_mem0_*` tools, configured in
  `.vibe/config.toml`) = semantic long-term memory (preferences, facts,
  decisions) queried with search before starting work and written after
  decisions. MEM0_API_KEY lives only in `~/.vibe/.env`.
- **Remote brain (third layer)**: `memory-bank/` syncs to a **private GitHub
  repo** (repo sketches + dated memories). Pull/push via
  `scripts/memory-pull.sh` / `scripts/memory-push.sh` (repo URL from env
  `MEMORY_BRAIN_REPO`). Integrity via SHA-256 index key in
  `.vibe/harness/memory-security.toml` — verified on pull, updated on push.

## Current state
- Harnesses (tool-scoped):
  - `.claude/pstack/` + `.claude/rules/pstack-models.md` (Claude Code / Cursor)
  - `.vibe/` + `.vibe/harness/model-routing.md` (Vibe CLI: GLM-5.4 orchestrator / Mistral Large 4 planner-tester / DeepSeek workers)
  - `.agents/` (Antigravity: `rules/project-harness.md`, `rules/model-routing.md` for Orchestrator/Neon/Carbon/Hydrogen, `skills/memory-sync/SKILL.md`)
- Memory: `MEMORY.md` (in-repo) + Mem0 MCP (`.vibe/config.toml`) + `memory-bank/` (gitignored independent repo, branch `translation-app-customize`)
- Session settings: reasoning effort per role in tool-scoped routing files; context window clamped to 250k–300k for all models
- Domain: local Windows translation & vocabulary-learning app (EN↔VI / EN-EN) — plan at `docs/plan/v1.0-translation-app-plan.md`

## Checkpoints
<!-- format: - [ ] YYYY-MM-DD HH:MM UTC — <what was done> — next step — by <agent/model> -->
- [x] 2026-12-11 17:15 UTC — Cleaned `.vibe`/`.claude` Bazi leftovers, created `.agents/` Antigravity harness, decoupled `memory-bank/` (no submodule), synced SHA-256 index, and prepared initial commits — harness ready for the new project — by Antigravity
- [x] 2026-12-14 11:07 UTC — Cloned full harness from the previous project repo into translation-app-customize, renamed repo refs, scoped domain to the translation app, wrote v1.0 plan (`docs/plan/v1.0-translation-app-plan.md`) after stack research — next: start M1 (Rust workspace + Tauri v2 + Docker Postgres + sqlx schema) — by Mistral Vibe
- [x] 2026-12-14 11:30 UTC — AI Conversation upgraded to dual-mode (Local Ollama ↔ Mistral API key, mode toggle button in UI); added testing strategy (smoke test, autobot, per-phase e2e report with screenshots) to the plan; removed all legacy project references — by Mistral Vibe
- [x] 2026-12-14 12:30 UTC — v1.0 implemented end-to-end (M1–M7): Rust workspace (app-core/capture/autobot/src-tauri Tauri v2), Postgres-in-Docker schema + seed via sqlx migrations, popup capture (Windows), translation providers (WordNet/LibreTranslate/mock), dual-mode chat (Mistral API priority ↔ Ollama) with SSE, voice STT/TTS traits + Voxtral, mission-based session lifecycle with voice-command exit + session_reviews, autobot e2e per phase, per-phase reports in docs/reports/e2e/M1..M7. Verified in rust:latest container vs real Postgres: cargo test 9/9 pass, autobot M1–M6 all GREEN (ci-verify exit 0) — next: on a Windows machine run cargo tauri build (MSIX) + capture UI screenshots — by Mistral Vibe
- [x] 2026-12-14 11:45 UTC — AI Conversation added voice mode: mic(cpal) → STT (Windows SpeechRecognizer via windows-rs / whisper.cpp / Voxtral Transcribe by mode) → ChatProvider → TTS (SpeechSynthesizer/Piper/Voxtral) → rodio; session lifecycle with AI-proposed mission, voice command "kết thúc/end session/stop" ends instantly, AI suggests end when mission achieved; every ended session persists transcript (messages) + AI-generated `session_reviews` report viewable in dashboard Reports tab — details in plan §3.2 — by Mistral Vibe
- [x] 2026-12-15 04:00 UTC — Security cleanup (removed `93b1d22` leaked screenshot from `main`, re-committed `26640ae`) + fixed duplicate tray icon / dead right-click Quit (removed `tauri.conf.json` `trayIcon`, built single `TrayIconBuilder::with_id("main")` with `.icon(...)` + `CloseRequested` hide-to-tray) + fixed all P0/P1 bugs & v1.0 gaps (`0003_v1_fixes.sql` WordNet + vocab unique index + settings, 3-tier Win32/UIA/clipboard capture, persistent main-thread hotkey, cursor positioning, full 8-tab SPA + CSS + streaming chat fix + voice mic/TTS + Reports MD/PDF export + Settings/Startup) — by Antigravity
- [x] 2026-12-15 04:10 UTC — Fixed lossless SSE token parsing (`chat.rs` `sse_byte_stream_to_tokens` + direct `complete`, resolving truncated `"ương thích"` -> `"tương thích"`) and imported full Princeton WordNet (155,287 entries via `scripts/import-wordnet.py`) with punctuation stripping, suffix lemmatization, and concurrent popup lookup — by Antigravity
- [x] 2026-12-15 01:18 UTC — Ran the multi-agent review orchestrator (8 lenses + adversarial verification; 79 findings, 77 confirmed / 2 partial) and wrote `docs/reports/review/2026-12-15/repo-review.md`; reusable workflow body at `scripts/review-orchestrator.js` — next: clear the 20 high findings (0003 dedupe data loss, popup egress in local mode, timeout-free HTTP under the chat mutex, silent hotkey death, gates that cannot fail) before calling v1.0 shippable — by DSH (deepseek-v4-1-flash-1017)
- [x] 2026-12-15 12:05 UTC — Fixed captured UI bugs (TTS `voice_tts_wav_cmd` + `overview` newest 3 words + `#exercise-config-form` `.filter(Boolean)`), removed all frontend mock/demo data (`src/data.js`, `src/app.js` wired 100% to Postgres + `vis-network` Mindmap + real Mic WAV + IELTS/Exercise players), fixed `0004` `NUMERIC(2,1)` -> `::float8` decode, added `0005_review_fixes.sql`, resolved high/medium review findings (exact voice end-command, reqwest timeouts + lock-free chat, `allow_cloud_fallback` gating, Win32 `SendMessageTimeoutW` + multi-monitor + clipboard guard + single-instance mutex), cleaned live DB test rows, and isolated `autobot` M1–M7 on ephemeral `translation_app_test` DB — by Antigravity
- [x] 2026-12-15 13:05 UTC — Restored full Lazy Learn UI design & features (`index.html`, `src/styles.css`, `src/data.js`, `src/app.js`, `crates/core/src/db.rs` `T2..CN` chart labels): `.workspace` shell, `.mindmap`/`.core`/`.topic` tree, `.grid.cols-3` `.item-card` practice cards, 2-column IELTS Reading/Listening `.choice` radio cards, `#only-starred` + `star` toggles, balanced Settings + lossless provider save, backed 100% by Postgres & Tauri IPC — verified `vite build` (0.21s), `cargo test --workspace` (12/12), `cargo build --release` (17.5 MB), `smoke-test.ps1` (`M1..M7 GREEN` on `translation_app_test`) — by Antigravity
- [x] 2026-12-16 01:58 UTC — Fixed non-subset Material Symbol icons (`M`/`D` fallback letters) with inline SVG icons in `src/data.js` + `index.html` (`panel_close`/`panel_open` sidebar toggle, `trash` delete button with `.danger-ghost` hover, and all session/IELTS/progress icons), fixed `window.confirm` async bug via direct `await confirmDialog(...)`, aligned IELTS "Band mục tiêu" `.row.align-end`, and merged `progress` into unified `vocabulary` module (`#progress` redirects to `vocabulary`) — verified `vite build` + `cargo test --workspace` (12/12) + `cargo build --release` — by Antigravity

## Related nodes (project map)
<!-- format: - <area> → <path> — <one-line purpose> -->
- Antigravity harness → `.agents/` — workspace rules (`project-harness.md`, `model-routing.md`) and `memory-sync` skill
- Claude/Cursor harness → `.claude/pstack/` & `.claude/rules/pstack-models.md` — skills, playbooks, principles, pstack overrides
- Vibe harness → `.vibe/harness/` & `.vibe/config.toml` — pstack summary, API-key routing, Mem0 MCP, memory security
- Project rules → `AGENTS.md` / `CLAUDE.md`
- Sync scripts → `scripts/memory-pull.sh` / `scripts/memory-push.sh`
- v1.0 plan → `docs/plan/v1.0-translation-app-plan.md` — architecture, stack, DB schema, milestones M1–M7 for the local translation/vocab app
- v1.0 source → `crates/app-core` + `crates/capture` + `crates/autobot` + `src-tauri` + `src/` frontend; reports → `docs/reports/e2e/M1..M7/report.md`

## Decisions log
<!-- format: - YYYY-MM-DD — decision — rationale -->
- 2026-12-08 — Model split: glm-5.4 = orchestrator/project-level, mistral-large-4-0 = hard-module planning/testing, deepseek = routine; context clamp 250k–300k — user-defined routing for API-key sessions
- 2026-12-11 — Added `.agents/` for Antigravity (Orchestrator/Neon High, Carbon, Neon, Hydrogen) and kept `memory-bank/` as a gitignored independent repo (no Git submodule) on branch `translation-app-customize` — avoids `.gitmodules` private URL leaks, avoids parent gitlink churn, and keeps `scripts/memory-*.sh` clean
- 2026-12-14 — Scoped repo to **local translation/vocab app v1.0**. Stack decision (researched): Rust + Tauri v2 (tray + dashboard + always-on-top popup), PostgreSQL-in-Docker via `sqlx` (cloud-ready schema), WordNet for EN-EN + LibreTranslate/Argos container for EN↔VI, Ollama local LLM with SSE streaming for AI chat, `uiautomation-rs`+`windows-rs`+`global-hotkey` hybrid for text capture; **no RabbitMQ/Kafka in v1.0** — in-process tokio event bus + Postgres outbox behind an `EventBus` trait, broker only for the future cloud version — rationale in `docs/plan/v1.0-translation-app-plan.md`
- 2026-12-14 — AI Conversation dual-mode: **Mistral API (La Plateforme, OpenAI-compatible `https://api.mistral.ai/v1/chat/completions`, SSE streaming, Bearer key in `.env` only)** as priority, **Ollama local** as offline fallback; UI mode toggle persisted in `settings`. Model pick: `mistral-small-latest` class (Small 4, 256K ctx, ~$0.15/$0.60 per 1M tokens) default for chat, escalate to Large 4 (1M ctx) for hard explanations. Testing: per-phase smoke test + autobot (tauri-driver/enigo/uiautomation) + e2e report with screenshots under `docs/reports/e2e/`
- 2026-12-14 — **English-only convention**: all source files, comments, docs, and commit messages in this repo are written in English (added to `AGENTS.md`, `CLAUDE.md`, `.agents/rules/project-harness.md`); the v1.0 plan was rewritten in English
- 2026-12-14 — Voice conversation requirements locked into plan §3.2: mission-based sessions (user picks difficulty at session start → AI proposes 1..N missions: easy=1, medium=2–3, hard=4–5, tracked per-mission in `session_missions`; AI suggests ending when all done); instant voice-command exit ("kết thúc"/"end session"/"stop" recognized at STT layer before hitting the chat); per-session persistence = full transcript in `messages` + AI-generated review in new `session_reviews` table (summary, strengths/weaknesses, new vocabulary, per-mission result, next suggestions), exportable from dashboard Reports tab. Voice stack: cpal capture, STT = Windows SpeechRecognizer (MSIX) | whisper.cpp | Voxtral Transcribe Realtime per mode; TTS = SpeechSynthesizer | Piper | Voxtral per mode, playback via rodio
- [x] 2026-12-16 08:45 UTC — Branch `feature/lazy-learn-ui-port` (11 commits, not yet merged): Lazy Learn UI port + CSP fixes, Exercise Engine v2 (migration 0004, cron scheduler, vocab SRS L1-L5, IELTS band ≤8.0, toast notify), UI redesign v3 (session flow: guide/timer/hints/AI-explain/results), i18n EN/VI hints, popup VI-EN auto-detect, word progress screen, review capture, custom confirm dialog — verified cargo test 12/12, autobot M1-M6 GREEN, smoke GREEN, exe 17.7 MB — next: merge branch to main + live Windows visual check — by Mistral Vibe
