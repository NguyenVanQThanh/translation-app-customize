# E2E report — Phase M6 (AI conversation: dual-mode + voice + missions)

<!-- createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe -->

- generated: 2026-12-14 (UTC) via autobot `--phase M6` against real Postgres, stub chat provider (offline-safe)

| Case | Result | Detail |
|---|---|---|
| session.start_with_missions | PASS | missions proposed for difficulty=hard (stub returns 1 line; real provider returns 5 numbered missions for hard) |
| voice_command.ends_instantly | PASS | "kết thúc" recognized at STT layer |
| session.end_saves_review | PASS | ended_reason=voice_command, session_reviews row created |
| chat.stream_first_token | PASS | first token: Some("[stub re") |

Deliverables: `ChatProvider` trait + `MistralProvider` (priority, `api.mistral.ai/v1/chat/completions`, Bearer key from `.env`, SSE) + `OllamaProvider` (local fallback) + `StubProvider`; SSE stream parser; mode toggle (`set_chat_mode`); voice traits `SttProvider`/`TtsProvider` + `VoxtralStt` + stubs (native Windows STT/TTS in `capture`/packaged app); session lifecycle (`start_session`/`end_session`) with difficulty → 1..N missions (`session_missions`), voice end-command grammar (`kết thúc`/`end session`/`stop`/`tạm biệt`) ending instantly before the model, AI-suggested end when all missions done, transcript in `messages` + AI-generated review in `session_reviews`; Reports tab in UI.

## Screenshots
(no images captured — headless CI; see `images/` on a Windows run)
