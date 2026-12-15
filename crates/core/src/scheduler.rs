// createdAt: 2026-12-15 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Antigravity
//! Exercise scheduler cron logic and pending-batch notification check
//! (plan exercise-engine-v2 §Exercise generation cronjob). The tokio loops themselves
//! live in src-tauri; these functions are the testable core.
//! 1. tick_once — 2. refresh_generation_status — 3. pending_incomplete_generations.

use chrono::{DateTime, Utc};
use sqlx::PgPool;

use crate::chat::ChatProvider;
use crate::exercise_config;
use crate::exercise_gen;
use crate::models::ExerciseGeneration;

/// One scheduler tick: generate a new batch only when due AND the previous batch is mostly done.
/// 1. Read the exercise config (interval_hours, batch_size, level) from settings.
/// 2. Skip if `now - last_generation < interval_hours`.
/// 3. Skip if pending (unfinished) exercises from the latest generation >= batch_size.
/// 4. Otherwise generate a batch. Returns Ok(true) when a batch was generated.
pub async fn tick_once(pool: &PgPool, provider: &dyn ChatProvider) -> anyhow::Result<bool> {
    // 1. Config.
    let cfg = exercise_config::get_exercise_config(pool).await?;

    // 2. Due check against the newest generation's timestamp.
    let last: Option<DateTime<Utc>> =
        sqlx::query_scalar("SELECT max(generated_at) FROM exercise_generations").fetch_one(pool).await?;
    if let Some(ts) = last {
        if Utc::now() - ts < chrono::Duration::hours(cfg.interval_hours) {
            return Ok(false);
        }
    }

    // 3. Pending count of the latest generation (exercises without a finished attempt).
    let (pending,): (i64,) = sqlx::query_as(
        r#"SELECT count(*) FROM unnest(
               (SELECT exercise_ids FROM exercise_generations ORDER BY generated_at DESC, id DESC LIMIT 1)
           ) AS eid
           WHERE NOT EXISTS (
               SELECT 1 FROM exercise_attempts a WHERE a.exercise_id = eid AND a.finished_at IS NOT NULL
           )"#,
    )
    .fetch_one(pool)
    .await?;
    if pending >= cfg.batch_size {
        return Ok(false);
    }

    // 4. Generate the batch.
    exercise_gen::gen_exercises_batch(pool, provider, cfg.batch_size as i32, cfg.level as i32, cfg.band_target).await?;
    Ok(true)
}

/// Recompute `completed_count`/`status` for every generation from finished exercise attempts.
pub async fn refresh_generation_status(pool: &PgPool) -> anyhow::Result<()> {
    sqlx::query(
        r#"UPDATE exercise_generations g
           SET completed_count = COALESCE(x.cnt, 0),
               status = CASE WHEN COALESCE(x.cnt, 0) >= g.total_count THEN 'completed' ELSE 'pending' END
           FROM (
               SELECT g2.id AS gid, count(DISTINCT a.exercise_id)::int AS cnt
               FROM exercise_generations g2
               LEFT JOIN unnest(g2.exercise_ids) AS eid ON true
               LEFT JOIN exercise_attempts a ON a.exercise_id = eid AND a.finished_at IS NOT NULL
               GROUP BY g2.id
           ) x
           WHERE g.id = x.gid"#,
    )
    .execute(pool)
    .await?;
    Ok(())
}

/// Number of generations still pending with incomplete exercises (drives the hourly toast).
/// 1. Refresh completed_count/status from finished attempts.
/// 2. Count generations with status 'pending' and completed_count < total_count.
pub async fn pending_incomplete_generations(pool: &PgPool) -> anyhow::Result<i64> {
    // 1. Refresh.
    refresh_generation_status(pool).await?;

    // 2. Count.
    let (n,): (i64,) = sqlx::query_as(
        "SELECT count(*) FROM exercise_generations WHERE status = 'pending' AND completed_count < total_count",
    )
    .fetch_one(pool)
    .await?;
    Ok(n)
}

/// List pending generations with incomplete exercises (for the frontend banner/panel).
pub async fn list_pending_generations(pool: &PgPool) -> anyhow::Result<Vec<ExerciseGeneration>> {
    refresh_generation_status(pool).await?;
    let rows = sqlx::query_as::<_, ExerciseGeneration>(
        "SELECT id, config_snapshot, exercise_ids, status, total_count, completed_count, generated_at \
         FROM exercise_generations WHERE status = 'pending' AND completed_count < total_count \
         ORDER BY generated_at DESC",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows)
}
