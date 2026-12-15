<!-- createdAt: 2026-12-15 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Mistral Vibe -->

# Plan: Exercise Engine v2 — Cronjob Gen + Vocab SRS + IELTS Band Config

## Research findings (sources: ielts.org, British Council, Cambridge IELTS 1-19, SuperMemo SM-2 docs)

### IELTS Academic Reading (max band 8.0 config)
- 3 passages, 40 questions, 60 min. Passage 1: 13-14 Q, Passage 2: 13 Q, Passage 3: 14 Q.
- Question types: Multiple Choice, True/False/Not Given, Yes/No/Not Given, Matching Information,
  Matching Headings, Matching Features, Matching Sentence Endings, Sentence Completion,
  Summary/Note/Table/Flow-chart/Diagram Completion, Short-answer.
- Band 8.0 = 35/40 correct. Band ≤8.0 means: avoid band 9-only question density (39-40/40).
- Topics (Cambridge 1-19): history, science, tech, psychology, environment, agriculture,
  culture, social science, general interest.
- Vocab complexity scales with band: band 6-7 = AWL sublists 1-3 + general high-frequency;
  band 7.5-8.0 = AWL sublists 4-6 + academic collocations + nuanced distractors.

### IELTS Listening (max band 8.0 config)
- 4 sections, 40 questions, ~30 min + 10 min transfer. Section 1-2: social context (conversation/monologue),
  Section 3-4: academic (discussion/lecture). Played once. Answers in order of audio.
- Question types: Multiple Choice, Matching, Plan/Map/Diagram Labelling, Form/Note/Table/Flow-chart/
  Summary/Sentence Completion, Short-answer.
- Transcript features: fillers ("um", "well", "you know"), false starts, repetitions, contractions,
  [3s pause] markers, narrator intro per section.
- Band 8.0 = 35-36/40 correct.

### Spaced Repetition (SM-2 / Leitner hybrid for vocab levels 1-5)
- 5 levels. Level 1 = new/failed (appears most), Level 5 = mastered (appears least).
- Points per correct answer: level N gives N points (L1=1pt, L5=5pt).
- Promotion thresholds: L1→L2 at 3pts, L2→L3 at 6pts, L3→L4 at 10pts, L4→L5 at 15pts.
- Wrong answer: -1pt, demotion if points < 0 (min L1).
- Appearance frequency in exercises: L1=40%, L2=25%, L3=15%, L4=12%, L5=8% (weighted random).

### Exercise generation cronjob
- Config in settings (min/max enforced):
  - `exercise.interval_hours`: 1-24 (default 4)
  - `exercise.batch_size`: 3-20 (default 5)
  - `exercise.level`: 1-3 (default 2) — higher level = more vocab per exercise
  - `ielts.band_target`: 5.0-8.0 in 0.5 steps (default 7.0, max 8.0)
- Cronjob: tokio interval, checks every minute if `now - last_generation >= interval_hours`.
- Only generate new batch if pending (incomplete) exercises from previous batch < batch_size.
- After 2 consecutive batches with incomplete exercises → hourly Windows toast notification.
- Generation: call Mistral API with structured prompt per exercise type + IELTS format.

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│  Frontend (src/app.js + src/data.js)                         │
│  - Settings: exercise config sliders (interval/batch/level/band)│
│  - Practice: level badges, generated batch indicator           │
│  - Vocabulary: level badge 1-5 + points per word              │
│  - IELTS: band selector (5.0-8.0)                            │
└─────────────────────────────────────────────────────────────┘
                           │ invoke()
┌─────────────────────────────────────────────────────────────┐
│  Rust backend (crates/core + src-tauri)                       │
│  - exercise_scheduler: tokio task, cronjob logic              │
│  - exercise_gen: AI prompt builder per type + band            │
│  - notification: tokio interval → tauri-plugin-notifications │
│  - vocab_progress: SM-2-like points/levels                    │
└─────────────────────────────────────────────────────────────┘
                           │
┌─────────────────────────────────────────────────────────────┐
│  Postgres (migration 0004)                                     │
│  - vocab_progress(vocab_id, level, points, ...)               │
│  - exercise_generations(id, config, exercise_ids, status)    │
│  - settings keys: exercise.*, ielts.band_target               │
│  - ielts_tests.band_score, parts[].question_type               │
└─────────────────────────────────────────────────────────────┘
```

## Phases (sequence-verifiable-units)

### Phase 1 — Immediate fixes (this session, no workers)
- [x] CSP: add `font-src 'self' data:` to tauri.conf.json (icon fix)
- [ ] DB sync: wire overview/vocabulary/reports views to load from DB via invoke(),
      fall back to localStorage demo data only when DB offline

### Phase 2 — Migration 0004 (schema)
- [ ] vocab_progress table
- [ ] exercise_generations table
- [ ] ielts_tests: add band_score, question_type columns
- [ ] Default settings rows for exercise.* and ielts.*

### Phase 3 — Rust backend
- [ ] vocab_progress commands: get_vocab_progress, record_exercise_result (updates points/level)
- [ ] exercise scheduler: start_scheduler(app_handle), tokio interval checking config
- [ ] exercise generation: gen_exercises_cmd (calls Mistral with IELTS-format prompts)
- [ ] notification: check_pending_and_notify (hourly toast if 2+ incomplete batches)
- [ ] settings commands: get/set exercise config with min/max validation
- [ ] IELTS: gen_ielts_test_cmd(skill, band_target) with structured prompts

### Phase 4 — Frontend
- [ ] Settings view: exercise config form (interval hours, batch size, level, band target)
- [ ] Practice view: level filter (1-3), generated batch info, pending count
- [ ] Vocabulary view: level badge (1-5) + points display per word
- [ ] IELTS view: band selector dropdown (5.0-8.0, step 0.5)
- [ ] Overview: pending exercises alert banner

### Phase 5 — Verify
- [ ] cargo check passes
- [ ] npx vite build passes
- [ ] npx tauri build produces exe
- [ ] Manual: settings save/load, exercise gen flow, vocab point update

## Done check
- [ ] Icons render (CSP fix verified in built exe)
- [ ] DB data loads in all views when Postgres is up
- [ ] Settings config persists to DB with min/max validation
- [ ] Cronjob generates exercises at configured interval
- [ ] Notification fires after 2 incomplete batches
- [ ] Vocab points/levels update on exercise completion
- [ ] IELTS tests generated with band-appropriate complexity
