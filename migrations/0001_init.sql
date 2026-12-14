-- createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe
-- 0001_init: full v1.0 schema (see docs/plan/v1.0-translation-app-plan.md §5.1)

-- Mindmap topics: adjacency list
CREATE TABLE IF NOT EXISTS topics (
    id          SERIAL PRIMARY KEY,
    name        TEXT NOT NULL,
    parent_id   INTEGER REFERENCES topics(id) ON DELETE SET NULL,
    icon        TEXT,
    color       TEXT,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_topics_parent ON topics(parent_id);

-- Cross-links between mindmap nodes
CREATE TABLE IF NOT EXISTS topic_links (
    id          SERIAL PRIMARY KEY,
    from_topic  INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    to_topic    INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    relation    TEXT NOT NULL DEFAULT 'related',
    UNIQUE (from_topic, to_topic)
);

-- Vocabulary
CREATE TABLE IF NOT EXISTS vocab (
    id              SERIAL PRIMARY KEY,
    headword        TEXT NOT NULL,
    lemma           TEXT,
    pos             TEXT,
    pronunciation   TEXT,
    audio_url       TEXT,
    definition_en   TEXT,
    translation_vi  TEXT,
    example_en      TEXT,
    example_vi      TEXT,
    source          TEXT NOT NULL DEFAULT 'manual', -- 'popup' | 'exercise' | 'manual'
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vocab_headword ON vocab(headword);
-- Full-text search for the EN-EN dictionary path (WordNet-backed rows)
CREATE INDEX IF NOT EXISTS idx_vocab_fts ON vocab USING gin(to_tsvector('english', coalesce(headword,'') || ' ' || coalesce(definition_en,'')));

CREATE TABLE IF NOT EXISTS vocab_topics (
    vocab_id    INTEGER NOT NULL REFERENCES vocab(id) ON DELETE CASCADE,
    topic_id    INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    PRIMARY KEY (vocab_id, topic_id)
);

-- Exercises & IELTS tests
CREATE TYPE exercise_type AS ENUM (
    'fill_full_word', 'fill_blank', 'translate_sentence',
    'ai_conversation', 'ielts_reading', 'ielts_listening'
);

CREATE TABLE IF NOT EXISTS exercises (
    id          SERIAL PRIMARY KEY,
    topic_id    INTEGER REFERENCES topics(id) ON DELETE SET NULL,
    type        exercise_type NOT NULL,
    title       TEXT NOT NULL,
    payload     JSONB NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS exercise_attempts (
    id              SERIAL PRIMARY KEY,
    exercise_id     INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
    started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at     TIMESTAMPTZ,
    score           INTEGER,
    max_score       INTEGER,
    answers         JSONB,
    duration_sec    INTEGER
);

CREATE TABLE IF NOT EXISTS ielts_tests (
    id              SERIAL PRIMARY KEY,
    skill           TEXT NOT NULL CHECK (skill IN ('reading','listening')),
    title           TEXT NOT NULL,
    audio_url       TEXT,
    passage_text    TEXT,
    parts           JSONB NOT NULL,
    duration_min    INTEGER NOT NULL DEFAULT 60
);

-- AI conversation (text + voice)
CREATE TABLE IF NOT EXISTS conversations (
    id              SERIAL PRIMARY KEY,
    topic_id        INTEGER REFERENCES topics(id) ON DELETE SET NULL,
    title           TEXT,
    mode            TEXT NOT NULL DEFAULT 'text' CHECK (mode IN ('text','voice')),
    difficulty      TEXT CHECK (difficulty IN ('easy','medium','hard')),
    status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended')),
    ended_reason    TEXT CHECK (ended_reason IN ('voice_command','all_missions_done','ai_suggested','manual')),
    provider        TEXT,
    model           TEXT,
    started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    ended_at        TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS messages (
    id              SERIAL PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role            TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
    content         TEXT NOT NULL,
    audio_url       TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);

-- Missions of one session (count depends on chosen difficulty)
CREATE TABLE IF NOT EXISTS session_missions (
    id              SERIAL PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    seq             INTEGER NOT NULL,
    title           TEXT NOT NULL,
    description     TEXT,
    status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','achieved','skipped')),
    achieved_at     TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (conversation_id, seq)
);

-- AI-generated review report after each session
CREATE TABLE IF NOT EXISTS session_reviews (
    id              SERIAL PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    difficulty      TEXT,
    missions_result JSONB,
    summary         TEXT,
    strengths       TEXT,
    weaknesses      TEXT,
    new_vocabulary  JSONB,
    suggested_next  TEXT,
    provider        TEXT,
    model           TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- App usage time tracking
CREATE TABLE IF NOT EXISTS app_sessions (
    id          SERIAL PRIMARY KEY,
    started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    ended_at    TIMESTAMPTZ,
    active_sec  INTEGER NOT NULL DEFAULT 0
);

-- Internal outbox/events (replaces RabbitMQ/Kafka in the local version)
CREATE TABLE IF NOT EXISTS events (
    id              SERIAL PRIMARY KEY,
    kind            TEXT NOT NULL,
    payload         JSONB NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    processed_at    TIMESTAMPTZ
);

-- Key/value settings
CREATE TABLE IF NOT EXISTS settings (
    key     TEXT PRIMARY KEY,
    value   JSONB NOT NULL
);
