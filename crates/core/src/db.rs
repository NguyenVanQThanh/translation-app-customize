// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe
//! Postgres access layer (sqlx, dynamic queries so the crate compiles without a live DB).
//! 1. run_migrations — 2. pool — 3. vocab CRUD — 4. stats — 5. sessions/conversations.

use anyhow::Context;
use sqlx::postgres::PgPoolOptions;
use sqlx::PgPool;

use crate::models::*;

/// Build a connection pool from DATABASE_URL (or the given URL).
pub async fn connect(database_url: Option<&str>) -> anyhow::Result<PgPool> {
    let url = database_url
        .map(str::to_owned)
        .or_else(|| std::env::var("DATABASE_URL").ok())
        .context("DATABASE_URL is not set (see .env.example)")?;
    PgPoolOptions::new()
        .max_connections(5)
        .connect(&url)
        .await
        .context("failed to connect to Postgres")
}

/// Run sqlx migrations from ./migrations (path resolved from the workspace root).
pub async fn run_migrations(pool: &PgPool) -> anyhow::Result<()> {
    // Path is relative to this crate (crates/core) -> workspace-root migrations/.
    let migrator = sqlx::migrate!("../../migrations");
    migrator.run(pool).await.context("migrations failed")
}

// --- 3. vocab CRUD ---

pub async fn add_vocab(pool: &PgPool, v: &NewVocab) -> anyhow::Result<i32> {
    let row: (i32,) = sqlx::query_as(
        r#"INSERT INTO vocab (headword, lemma, pos, pronunciation, definition_en, translation_vi,
                                   example_en, example_vi, source)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT DO NOTHING RETURNING id"#,
    )
    .bind(&v.headword)
    .bind(&v.lemma)
    .bind(&v.pos)
    .bind(&v.pronunciation)
    .bind(&v.definition_en)
    .bind(&v.translation_vi)
    .bind(&v.example_en)
    .bind(&v.example_vi)
    .bind(&v.source)
    .fetch_optional(pool)
    .await?
    .context("word already exists")?;
    // Attach to topics (idempotent).
    for tid in &v.topic_ids {
        sqlx::query("INSERT INTO vocab_topics (vocab_id, topic_id) VALUES ($1,$2) ON CONFLICT DO NOTHING")
            .bind(row.0)
            .bind(tid)
            .execute(pool)
            .await?;
    }
    Ok(row.0)
}

pub async fn search_vocab(pool: &PgPool, q: &str, topic_id: Option<i32>) -> anyhow::Result<Vec<Vocab>> {
    let rows = match topic_id {
        Some(tid) => sqlx::query_as::<_, Vocab>(
            r#"SELECT v.* FROM vocab v
               JOIN vocab_topics vt ON vt.vocab_id = v.id
               WHERE vt.topic_id = $2
                 AND (v.headword ILIKE $1 OR to_tsvector('english', coalesce(v.definition_en,'')) @@ plainto_tsquery('english', $3))
               ORDER BY v.headword LIMIT 100"#,
        )
        .bind(format!("%{q}%"))
        .bind(tid)
        .bind(q)
        .fetch_all(pool)
        .await?,
        None => sqlx::query_as::<_, Vocab>(
            r#"SELECT * FROM vocab
               WHERE headword ILIKE $1
                  OR to_tsvector('english', coalesce(headword,'') || ' ' || coalesce(definition_en,'')) @@ plainto_tsquery('english', $2)
               ORDER BY headword LIMIT 100"#,
        )
        .bind(format!("%{q}%"))
        .bind(q)
        .fetch_all(pool)
        .await?,
    };
    Ok(rows)
}

pub async fn list_topics(pool: &PgPool) -> anyhow::Result<Vec<Topic>> {
    Ok(sqlx::query_as::<_, Topic>("SELECT * FROM topics ORDER BY sort_order, id").fetch_all(pool).await?)
}

pub async fn list_topic_links(pool: &PgPool) -> anyhow::Result<Vec<TopicLink>> {
    Ok(sqlx::query_as::<_, TopicLink>("SELECT * FROM topic_links ORDER BY id").fetch_all(pool).await?)
}

// --- 4. dashboard stats ---

pub async fn dashboard_stats(pool: &PgPool) -> anyhow::Result<DashboardStats> {
    let (vocab_count,): (i64,) = sqlx::query_as("SELECT count(*) FROM vocab").fetch_one(pool).await?;
    let (exercises_done,): (i64,) =
        sqlx::query_as("SELECT count(DISTINCT exercise_id) FROM exercise_attempts WHERE finished_at IS NOT NULL")
            .fetch_one(pool).await?;
    let (exercises_pending,): (i64,) = sqlx::query_as(
        "SELECT count(*) FROM exercises e WHERE NOT EXISTS (SELECT 1 FROM exercise_attempts a WHERE a.exercise_id = e.id AND a.finished_at IS NOT NULL)",
    )
    .fetch_one(pool).await?;
    let (total_usage_sec,): (i64,) =
        sqlx::query_as("SELECT coalesce(sum(active_sec),0) FROM app_sessions").fetch_one(pool).await?;
    let (conversations_ended,): (i64,) =
        sqlx::query_as("SELECT count(*) FROM conversations WHERE status = 'ended'").fetch_one(pool).await?;
    Ok(DashboardStats { vocab_count, exercises_done, exercises_pending, total_usage_sec, conversations_ended })
}

pub async fn record_app_session(pool: &PgPool, active_sec: i32) -> anyhow::Result<i32> {
    let (id,): (i32,) = sqlx::query_as(
        "INSERT INTO app_sessions (started_at, ended_at, active_sec) VALUES (now(), now(), $1) RETURNING id",
    )
    .bind(active_sec)
    .fetch_one(pool)
    .await?;
    Ok(id)
}

// --- 5. conversations / missions / reviews ---

pub async fn start_conversation(pool: &PgPool, mode: &str, difficulty: Option<&str>, provider: &str, model: &str) -> anyhow::Result<i32> {
    let (id,): (i32,) = sqlx::query_as(
        r#"INSERT INTO conversations (mode, difficulty, provider, model, status)
           VALUES ($1,$2,$3,$4,'active') RETURNING id"#,
    )
    .bind(mode)
    .bind(difficulty)
    .bind(provider)
    .bind(model)
    .fetch_one(pool)
    .await?;
    Ok(id)
}

pub async fn add_message(pool: &PgPool, conversation_id: i32, role: &str, content: &str, audio_url: Option<&str>) -> anyhow::Result<i32> {
    let (id,): (i32,) = sqlx::query_as(
        "INSERT INTO messages (conversation_id, role, content, audio_url) VALUES ($1,$2,$3,$4) RETURNING id",
    )
    .bind(conversation_id)
    .bind(role)
    .bind(content)
    .bind(audio_url)
    .fetch_one(pool)
    .await?;
    Ok(id)
}

pub async fn list_messages(pool: &PgPool, conversation_id: i32) -> anyhow::Result<Vec<Message>> {
    Ok(sqlx::query_as::<_, Message>(
        "SELECT * FROM messages WHERE conversation_id = $1 ORDER BY created_at, id",
    )
    .bind(conversation_id)
    .fetch_all(pool)
    .await?)
}

pub async fn add_missions(pool: &PgPool, conversation_id: i32, titles: &[String]) -> anyhow::Result<()> {
    for (i, t) in titles.iter().enumerate() {
        sqlx::query("INSERT INTO session_missions (conversation_id, seq, title, status) VALUES ($1,$2,$3,'pending') ON CONFLICT DO NOTHING")
            .bind(conversation_id)
            .bind((i + 1) as i32)
            .bind(t)
            .execute(pool)
            .await?;
    }
    Ok(())
}

pub async fn list_missions(pool: &PgPool, conversation_id: i32) -> anyhow::Result<Vec<SessionMission>> {
    Ok(sqlx::query_as::<_, SessionMission>(
        "SELECT * FROM session_missions WHERE conversation_id = $1 ORDER BY seq",
    )
    .bind(conversation_id)
    .fetch_all(pool)
    .await?)
}

pub async fn set_mission_status(pool: &PgPool, mission_id: i32, status: &str) -> anyhow::Result<()> {
    sqlx::query("UPDATE session_missions SET status = $2, achieved_at = CASE WHEN $2='achieved' THEN now() ELSE achieved_at END WHERE id = $1")
        .bind(mission_id)
        .bind(status)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn end_conversation(pool: &PgPool, conversation_id: i32, reason: &str) -> anyhow::Result<()> {
    sqlx::query("UPDATE conversations SET status='ended', ended_reason=$2, ended_at=now() WHERE id=$1")
        .bind(conversation_id)
        .bind(reason)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn save_review(pool: &PgPool, conversation_id: i32, review: &serde_json::Value, provider: &str, model: &str) -> anyhow::Result<i32> {
    let (id,): (i32,) = sqlx::query_as(
        r#"INSERT INTO session_reviews (conversation_id, difficulty, missions_result, summary, strengths, weaknesses, new_vocabulary, suggested_next, provider, model)
           SELECT $1, c.difficulty, $3, $4, $5, $6, $7, $8, $9, $10 FROM conversations c WHERE c.id = $1
           RETURNING id"#,
    )
    .bind(conversation_id)
    .bind(serde_json::Value::Null)
    .bind(review.get("missions_result").cloned().unwrap_or(serde_json::Value::Null))
    .bind(review.get("summary").and_then(|v| v.as_str()))
    .bind(review.get("strengths").and_then(|v| v.as_str()))
    .bind(review.get("weaknesses").and_then(|v| v.as_str()))
    .bind(review.get("new_vocabulary").cloned())
    .bind(review.get("suggested_next").and_then(|v| v.as_str()))
    .bind(provider)
    .bind(model)
    .fetch_one(pool)
    .await?;
    Ok(id)
}

pub async fn list_reviews(pool: &PgPool) -> anyhow::Result<Vec<SessionReview>> {
    Ok(sqlx::query_as::<_, SessionReview>(
        "SELECT * FROM session_reviews ORDER BY created_at DESC LIMIT 50",
    )
    .fetch_all(pool)
    .await?)
}

// --- exercises ---

pub async fn list_exercises(pool: &PgPool, topic_id: Option<i32>) -> anyhow::Result<Vec<Exercise>> {
    // `type` is a Postgres ENUM — cast to text so it decodes into String.
    let rows = match topic_id {
        Some(tid) => sqlx::query_as::<_, Exercise>(
            "SELECT id, topic_id, type::text AS type, title, payload, created_at FROM exercises WHERE topic_id = $1 ORDER BY id",
        )
        .bind(tid).fetch_all(pool).await?,
        None => sqlx::query_as::<_, Exercise>(
            "SELECT id, topic_id, type::text AS type, title, payload, created_at FROM exercises ORDER BY id",
        )
        .fetch_all(pool).await?,
    };
    Ok(rows)
}

pub async fn record_attempt(
    pool: &PgPool,
    exercise_id: i32,
    score: i32,
    max_score: i32,
    answers: serde_json::Value,
    duration_sec: i32,
) -> anyhow::Result<i32> {
    let (id,): (i32,) = sqlx::query_as(
        r#"INSERT INTO exercise_attempts (exercise_id, started_at, finished_at, score, max_score, answers, duration_sec)
           VALUES ($1, now() - make_interval(secs => $5), now(), $2, $3, $4, $5) RETURNING id"#,
    )
    .bind(exercise_id)
    .bind(score)
    .bind(max_score)
    .bind(answers)
    .bind(duration_sec)
    .fetch_one(pool)
    .await?;
    Ok(id)
}

pub async fn list_ielts_tests(pool: &PgPool, skill: Option<&str>) -> anyhow::Result<Vec<IeltsTest>> {
    let rows = match skill {
        Some(s) => sqlx::query_as::<_, IeltsTest>("SELECT * FROM ielts_tests WHERE skill = $1 ORDER BY id")
            .bind(s).fetch_all(pool).await?,
        None => sqlx::query_as::<_, IeltsTest>("SELECT * FROM ielts_tests ORDER BY id").fetch_all(pool).await?,
    };
    Ok(rows)
}
