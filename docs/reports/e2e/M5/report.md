# E2E report — Phase M5 (exercise suite)

<!-- createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe -->

- generated: 2026-12-14 (UTC) via autobot `--phase M5` against real Postgres

| Case | Result | Detail |
|---|---|---|
| exercises.list | PASS | 6 exercises |
| attempt.record | PASS | attempt id=1 |
| ielts.list | PASS | 2 ielts tests |

Deliverables: `exercises` (enum type: fill_full_word, fill_blank, translate_sentence, ai_conversation, ielts_reading, ielts_listening) + `exercise_attempts` scoring, `ielts_tests` (reading/listening, parts JSONB), exercise player + IELTS tab in `src/app.js`, seed content (self-written, format-accurate — no copyrighted material).

## Screenshots
(no images captured — headless CI; see `images/` on a Windows run)
