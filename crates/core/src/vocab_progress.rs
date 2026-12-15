// createdAt: 2026-12-15 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Antigravity
//! SM-2-like spaced repetition for vocabulary (plan exercise-engine-v2 §Spaced Repetition).
//! Levels 1-5; correct answer at level N gives N points; wrong answer costs 1 point and
//! demotes one level when points drop below 0 (never below level 1).
//! 1. get_vocab_progress — 2. get_all_vocab_progress — 3. record_answer (points/level transitions).

use sqlx::PgPool;

use crate::models::VocabProgress;

/// Promotion thresholds: (current level, points needed to promote to level+1).
const PROMOTION_THRESHOLDS: [(i32, i32); 4] = [(1, 3), (2, 6), (3, 10), (4, 15)];

/// Load one word's progress; unknown words default to level 1 / 0 points.
pub async fn get_vocab_progress(pool: &PgPool, vocab_id: i32) -> anyhow::Result<VocabProgress> {
    let row = sqlx::query_as::<_, VocabProgress>(
        "SELECT vocab_id, level, points, correct_count, wrong_count FROM vocab_progress WHERE vocab_id = $1",
    )
    .bind(vocab_id)
    .fetch_optional(pool)
    .await?;
    Ok(row.unwrap_or(VocabProgress { vocab_id, level: 1, points: 0, correct_count: 0, wrong_count: 0 }))
}

/// Load (vocab_id, level, points) for every tracked word.
pub async fn get_all_vocab_progress(pool: &PgPool) -> anyhow::Result<Vec<VocabProgress>> {
    let rows = sqlx::query_as::<_, VocabProgress>(
        "SELECT vocab_id, level, points, correct_count, wrong_count \
         FROM vocab_progress ORDER BY level DESC, points DESC, vocab_id",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// Record one answer and apply the SM-2-like transitions.
/// 1. Load current progress (new words start at L1 / 0 pts).
/// 2. Correct: points += level; if the promotion threshold for the current level is
///    reached, level += 1 and points are kept.
/// 3. Wrong: points -= 1; if points < 0, demote one level (min 1) and reset points to 0.
/// 4. Upsert the row with updated counters.
pub async fn record_answer(pool: &PgPool, vocab_id: i32, correct: bool) -> anyhow::Result<VocabProgress> {
    // 1. Load current state.
    let mut p = get_vocab_progress(pool, vocab_id).await?;

    // 2./3. Apply transitions.
    if correct {
        p.correct_count += 1;
        p.points += p.level;
        if let Some(&(_, threshold)) = PROMOTION_THRESHOLDS.iter().find(|(l, _)| *l == p.level) {
            if p.points >= threshold && p.level < 5 {
                p.level += 1;
            }
        }
    } else {
        p.wrong_count += 1;
        p.points -= 1;
        if p.points < 0 {
            p.level = (p.level - 1).max(1);
            p.points = 0;
        }
    }

    // 4. Upsert.
    sqlx::query(
        r#"INSERT INTO vocab_progress (vocab_id, level, points, correct_count, wrong_count, last_reviewed, updated_at)
           VALUES ($1, $2, $3, $4, $5, now(), now())
           ON CONFLICT (vocab_id) DO UPDATE SET
               level = EXCLUDED.level,
               points = EXCLUDED.points,
               correct_count = EXCLUDED.correct_count,
               wrong_count = EXCLUDED.wrong_count,
               last_reviewed = now(),
               updated_at = now()"#,
    )
    .bind(p.vocab_id)
    .bind(p.level)
    .bind(p.points)
    .bind(p.correct_count)
    .bind(p.wrong_count)
    .execute(pool)
    .await?;
    Ok(p)
}
