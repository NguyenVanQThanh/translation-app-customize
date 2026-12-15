-- createdAt: 2026-12-15 | createdBy: Antigravity | updatedAt: 2026-12-15 | updatedBy: Antigravity
-- 0005_review_fixes: deduplicate session_reviews + unique constraint, add missing query indexes.

-- 1. Deduplicate session_reviews by conversation_id (keep latest id) and enforce uniqueness.
DELETE FROM session_reviews a
USING session_reviews b
WHERE a.conversation_id = b.conversation_id
  AND a.id < b.id;

CREATE UNIQUE INDEX IF NOT EXISTS idx_session_reviews_conv ON session_reviews (conversation_id);

-- 2. Add missing query indexes for vocab_topics, exercise_attempts, and wordnet_entries.
CREATE INDEX IF NOT EXISTS idx_vocab_topics_topic ON vocab_topics (topic_id);
CREATE INDEX IF NOT EXISTS idx_exercise_attempts_ex ON exercise_attempts (exercise_id);
CREATE INDEX IF NOT EXISTS idx_wordnet_lemma_lower ON wordnet_entries (lower(lemma));
