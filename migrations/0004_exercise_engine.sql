-- createdAt: 2026-12-15 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Mistral Vibe
-- 0004_exercise_engine: exercise engine v2 schema (see docs/plan/exercise-engine-v2.md)

-- Per-vocab learning progress (points + level 1..5)
CREATE TABLE IF NOT EXISTS vocab_progress (
    vocab_id        INTEGER PRIMARY KEY REFERENCES vocab(id) ON DELETE CASCADE,
    level           INTEGER NOT NULL DEFAULT 1 CHECK (level BETWEEN 1 AND 5),
    points          INTEGER NOT NULL DEFAULT 0,
    correct_count   INTEGER NOT NULL DEFAULT 0,
    wrong_count     INTEGER NOT NULL DEFAULT 0,
    last_reviewed   TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Level promotion thresholds: L1→L2 at 3pts, L2→L3 at 6pts, L3→L4 at 10pts, L4→L5 at 15pts
-- Points per correct answer = current level (L1=1pt ... L5=5pt). Wrong = -1pt, demote if <0.

-- Tracks each cronjob-generated exercise batch
CREATE TABLE IF NOT EXISTS exercise_generations (
    id              SERIAL PRIMARY KEY,
    generated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    config_snapshot JSONB NOT NULL,           -- {interval_hours, batch_size, level, band_target}
    exercise_ids    INTEGER[] NOT NULL,      -- references exercises(id)
    total_count     INTEGER NOT NULL,
    completed_count INTEGER NOT NULL DEFAULT 0,
    status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','expired'))
);
CREATE INDEX IF NOT EXISTS idx_exercise_generations_status ON exercise_generations(status);

-- Alter existing tables for exercise engine v2
ALTER TABLE exercises ADD COLUMN IF NOT EXISTS level INTEGER NOT NULL DEFAULT 1 CHECK (level BETWEEN 1 AND 3);
ALTER TABLE exercises ADD COLUMN IF NOT EXISTS generation_id INTEGER REFERENCES exercise_generations(id) ON DELETE SET NULL;
ALTER TABLE exercises ADD COLUMN IF NOT EXISTS band_target NUMERIC(2,1);

ALTER TABLE ielts_tests ADD COLUMN IF NOT EXISTS band_target NUMERIC(2,1) DEFAULT 7.0;
ALTER TABLE ielts_tests ADD COLUMN IF NOT EXISTS generated_by TEXT DEFAULT 'manual'; -- 'manual' | 'ai_cron'
-- parts JSONB will now include question_type per question: {"question_type": "matching_headings", ...}

-- Default settings (idempotent)
INSERT INTO settings (key, value) VALUES
  ('exercise.interval_hours', '4'),
  ('exercise.batch_size', '5'),
  ('exercise.level', '2'),
  ('exercise.min_interval_hours', '1'),
  ('exercise.max_interval_hours', '24'),
  ('exercise.min_batch_size', '3'),
  ('exercise.max_batch_size', '20'),
  ('ielts.band_target', '7.0'),
  ('ielts.max_band', '8.0'),
  ('notification.pending_check_hours', '1')
ON CONFLICT (key) DO NOTHING;
