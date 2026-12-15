// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Antigravity
//! Postgres access layer (sqlx, dynamic queries so the crate compiles without a live DB).
//! 1. run_migrations — 2. pool — 3. vocab & mindmap CRUD — 4. stats — 5. sessions/conversations — 6. settings.

use std::time::Duration;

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
        .acquire_timeout(Duration::from_secs(4))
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

// --- 3. vocab & mindmap CRUD ---

/// Upsert a vocabulary word and attach it to any selected mindmap topics in one transaction.
/// 1. Normalize headword and upsert into `vocab` on case-insensitive headword.
/// 2. Attach each topic id into `vocab_topics` idempotently.
/// 3. Commit transaction.
pub async fn add_vocab(pool: &PgPool, v: &NewVocab) -> anyhow::Result<i32> {
    // 1. Normalize headword and begin transaction.
    let hw = v.headword.trim();
    anyhow::ensure!(!hw.is_empty(), "headword cannot be empty");
    let mut tx = pool.begin().await?;

    let row: (i32,) = sqlx::query_as(
        r#"INSERT INTO vocab (headword, lemma, pos, pronunciation, definition_en, translation_vi,
                              example_en, example_vi, source)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT ((lower(headword))) DO UPDATE SET
               lemma = COALESCE(EXCLUDED.lemma, vocab.lemma),
               pos = COALESCE(EXCLUDED.pos, vocab.pos),
               pronunciation = COALESCE(EXCLUDED.pronunciation, vocab.pronunciation),
               definition_en = COALESCE(EXCLUDED.definition_en, vocab.definition_en),
               translation_vi = COALESCE(EXCLUDED.translation_vi, vocab.translation_vi),
               example_en = COALESCE(EXCLUDED.example_en, vocab.example_en),
               example_vi = COALESCE(EXCLUDED.example_vi, vocab.example_vi),
               updated_at = now()
           RETURNING id"#,
    )
    .bind(hw)
    .bind(&v.lemma)
    .bind(&v.pos)
    .bind(&v.pronunciation)
    .bind(&v.definition_en)
    .bind(&v.translation_vi)
    .bind(&v.example_en)
    .bind(&v.example_vi)
    .bind(&v.source)
    .fetch_one(&mut *tx)
    .await?;

    // 2. Attach to topics idempotently.
    for tid in &v.topic_ids {
        sqlx::query("INSERT INTO vocab_topics (vocab_id, topic_id) VALUES ($1,$2) ON CONFLICT DO NOTHING")
            .bind(row.0)
            .bind(tid)
            .execute(&mut *tx)
            .await?;
    }

    // 3. Commit.
    tx.commit().await?;
    Ok(row.0)
}

pub async fn delete_vocab(pool: &PgPool, vocab_id: i32) -> anyhow::Result<()> {
    sqlx::query("DELETE FROM vocab WHERE id = $1")
        .bind(vocab_id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn search_vocab(pool: &PgPool, q: &str, topic_id: Option<i32>) -> anyhow::Result<Vec<Vocab>> {
    let q = q.trim();
    let rows = match (topic_id, q.is_empty()) {
        (Some(tid), true) => sqlx::query_as::<_, Vocab>(
            r#"SELECT v.* FROM vocab v
               JOIN vocab_topics vt ON vt.vocab_id = v.id
               WHERE vt.topic_id = $1
               ORDER BY v.headword LIMIT 100"#,
        )
        .bind(tid)
        .fetch_all(pool)
        .await?,
        (Some(tid), false) => sqlx::query_as::<_, Vocab>(
            r#"SELECT v.* FROM vocab v
               JOIN vocab_topics vt ON vt.vocab_id = v.id
               WHERE vt.topic_id = $2
                 AND (v.headword ILIKE $1 OR v.translation_vi ILIKE $1
                      OR to_tsvector('english', coalesce(v.definition_en,'')) @@ plainto_tsquery('english', $3))
               ORDER BY v.headword LIMIT 100"#,
        )
        .bind(format!("%{q}%"))
        .bind(tid)
        .bind(q)
        .fetch_all(pool)
        .await?,
        (None, true) => sqlx::query_as::<_, Vocab>(
            "SELECT * FROM vocab ORDER BY updated_at DESC, headword LIMIT 100",
        )
        .fetch_all(pool)
        .await?,
        (None, false) => sqlx::query_as::<_, Vocab>(
            r#"SELECT * FROM vocab
               WHERE headword ILIKE $1 OR translation_vi ILIKE $1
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

pub async fn create_topic(
    pool: &PgPool,
    name: &str,
    parent_id: Option<i32>,
    icon: Option<&str>,
    color: Option<&str>,
) -> anyhow::Result<Topic> {
    let row = sqlx::query_as::<_, Topic>(
        "INSERT INTO topics (name, parent_id, icon, color) VALUES ($1, $2, $3, $4) RETURNING *",
    )
    .bind(name.trim())
    .bind(parent_id)
    .bind(icon)
    .bind(color)
    .fetch_one(pool)
    .await?;
    Ok(row)
}

pub async fn delete_topic(pool: &PgPool, id: i32) -> anyhow::Result<()> {
    sqlx::query("DELETE FROM topics WHERE id = $1")
        .bind(id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn list_topic_links(pool: &PgPool) -> anyhow::Result<Vec<TopicLink>> {
    Ok(sqlx::query_as::<_, TopicLink>("SELECT * FROM topic_links ORDER BY id").fetch_all(pool).await?)
}

pub async fn create_topic_link(
    pool: &PgPool,
    from_topic: i32,
    to_topic: i32,
    relation: &str,
) -> anyhow::Result<TopicLink> {
    anyhow::ensure!(from_topic != to_topic, "cannot link a topic to itself");
    let row = sqlx::query_as::<_, TopicLink>(
        r#"INSERT INTO topic_links (from_topic, to_topic, relation)
           VALUES ($1, $2, $3)
           ON CONFLICT (from_topic, to_topic) DO UPDATE SET relation = EXCLUDED.relation
           RETURNING *"#,
    )
    .bind(from_topic)
    .bind(to_topic)
    .bind(relation.trim())
    .fetch_one(pool)
    .await?;
    Ok(row)
}

pub async fn delete_topic_link(pool: &PgPool, id: i32) -> anyhow::Result<()> {
    sqlx::query("DELETE FROM topic_links WHERE id = $1")
        .bind(id)
        .execute(pool)
        .await?;
    Ok(())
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

    let daily_rows: Vec<(String, i64)> = sqlx::query_as(
        r#"SELECT CASE EXTRACT(ISODOW FROM d.day)::int
                    WHEN 1 THEN 'T2'
                    WHEN 2 THEN 'T3'
                    WHEN 3 THEN 'T4'
                    WHEN 4 THEN 'T5'
                    WHEN 5 THEN 'T6'
                    WHEN 6 THEN 'T7'
                    ELSE 'CN'
                  END AS lbl,
                  coalesce(sum(s.active_sec), 0)::bigint / 60 AS mins
           FROM generate_series(current_date - interval '6 days', current_date, interval '1 day') AS d(day)
           LEFT JOIN app_sessions s ON s.started_at::date = d.day::date
           GROUP BY d.day
           ORDER BY d.day"#,
    )
    .fetch_all(pool)
    .await?;

    let daily_labels_7d = daily_rows.iter().map(|(l, _)| l.clone()).collect();
    let daily_minutes_7d = daily_rows.iter().map(|(_, m)| *m).collect();

    Ok(DashboardStats {
        vocab_count,
        exercises_done,
        exercises_pending,
        total_usage_sec,
        conversations_ended,
        daily_minutes_7d,
        daily_labels_7d,
    })
}

pub async fn start_app_session(pool: &PgPool) -> anyhow::Result<i32> {
    let (id,): (i32,) = sqlx::query_as(
        "INSERT INTO app_sessions (started_at, active_sec) VALUES (now(), 0) RETURNING id",
    )
    .fetch_one(pool)
    .await?;
    Ok(id)
}

pub async fn increment_app_session_active(pool: &PgPool, session_id: i32, delta_sec: i32) -> anyhow::Result<()> {
    sqlx::query("UPDATE app_sessions SET active_sec = active_sec + $2 WHERE id = $1")
        .bind(session_id)
        .bind(delta_sec)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn finish_app_session(pool: &PgPool, session_id: i32) -> anyhow::Result<()> {
    sqlx::query("UPDATE app_sessions SET ended_at = now() WHERE id = $1")
        .bind(session_id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn update_app_session(pool: &PgPool, session_id: i32, active_sec: i32) -> anyhow::Result<()> {
    sqlx::query("UPDATE app_sessions SET ended_at = now(), active_sec = $2 WHERE id = $1")
        .bind(session_id)
        .bind(active_sec)
        .execute(pool)
        .await?;
    Ok(())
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

pub async fn add_missions_detailed(
    pool: &PgPool,
    conversation_id: i32,
    missions: &[(String, Option<String>)],
) -> anyhow::Result<()> {
    for (i, (title, desc)) in missions.iter().enumerate() {
        sqlx::query(
            "INSERT INTO session_missions (conversation_id, seq, title, description, status) VALUES ($1,$2,$3,$4,'pending') ON CONFLICT DO NOTHING",
        )
        .bind(conversation_id)
        .bind((i + 1) as i32)
        .bind(title)
        .bind(desc)
        .execute(pool)
        .await?;
    }
    Ok(())
}

pub async fn add_missions(pool: &PgPool, conversation_id: i32, titles: &[String]) -> anyhow::Result<()> {
    let pairs: Vec<(String, Option<String>)> = titles.iter().map(|t| (t.clone(), None)).collect();
    add_missions_detailed(pool, conversation_id, &pairs).await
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

pub async fn end_conversation(pool: &PgPool, conversation_id: i32, reason: &str) -> anyhow::Result<bool> {
    let res = sqlx::query(
        "UPDATE conversations SET status='ended', ended_reason=$2, ended_at=now() WHERE id=$1 AND status='active'",
    )
    .bind(conversation_id)
    .bind(reason)
    .execute(pool)
    .await?;
    Ok(res.rows_affected() > 0)
}

fn json_field_as_text(val: Option<&serde_json::Value>) -> Option<String> {
    match val {
        Some(serde_json::Value::String(s)) => Some(s.clone()),
        Some(serde_json::Value::Array(arr)) => {
            let items: Vec<String> = arr
                .iter()
                .filter_map(|v| v.as_str().map(str::to_owned))
                .collect();
            if items.is_empty() { None } else { Some(items.join("; ")) }
        }
        _ => None,
    }
}

/// Persist an AI-generated review report for a finished conversation.
/// 1. Normalize string or array fields (`strengths`, `weaknesses`, `suggested_next`).
/// 2. Insert into `session_reviews` using the conversation's difficulty.
pub async fn save_review(
    pool: &PgPool,
    conversation_id: i32,
    review: &serde_json::Value,
    provider: &str,
    model: &str,
) -> anyhow::Result<i32> {
    // 1. Normalize JSON fields into DB columns.
    let missions_result = review.get("missions_result").cloned().unwrap_or(serde_json::Value::Null);
    let summary = json_field_as_text(review.get("summary"));
    let strengths = json_field_as_text(review.get("strengths"));
    let weaknesses = json_field_as_text(review.get("weaknesses"));
    let new_vocabulary = review.get("new_vocabulary").cloned();
    let suggested_next = json_field_as_text(review.get("suggested_next"));

    // 2. Insert into `session_reviews` with contiguous $1..$9 parameters.
    let (id,): (i32,) = sqlx::query_as(
        r#"INSERT INTO session_reviews (conversation_id, difficulty, missions_result, summary, strengths, weaknesses, new_vocabulary, suggested_next, provider, model)
           SELECT $1, c.difficulty, $2, $3, $4, $5, $6, $7, $8, $9 FROM conversations c WHERE c.id = $1
           ON CONFLICT (conversation_id) DO UPDATE SET
               missions_result = EXCLUDED.missions_result,
               summary = EXCLUDED.summary,
               strengths = EXCLUDED.strengths,
               weaknesses = EXCLUDED.weaknesses,
               new_vocabulary = EXCLUDED.new_vocabulary,
               suggested_next = EXCLUDED.suggested_next,
               provider = EXCLUDED.provider,
               model = EXCLUDED.model
           RETURNING id"#,
    )
    .bind(conversation_id)
    .bind(missions_result)
    .bind(summary)
    .bind(strengths)
    .bind(weaknesses)
    .bind(new_vocabulary)
    .bind(suggested_next)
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
    // `type` is a Postgres ENUM and `band_target` is NUMERIC(2,1) — cast both explicitly.
    let rows = match topic_id {
        Some(tid) => sqlx::query_as::<_, Exercise>(
            "SELECT id, topic_id, type::text AS type, title, payload, level, generation_id, band_target::float8 AS band_target, created_at FROM exercises WHERE topic_id = $1 ORDER BY id DESC",
        )
        .bind(tid).fetch_all(pool).await?,
        None => sqlx::query_as::<_, Exercise>(
            "SELECT id, topic_id, type::text AS type, title, payload, level, generation_id, band_target::float8 AS band_target, created_at FROM exercises ORDER BY id DESC",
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
        Some(s) => sqlx::query_as::<_, IeltsTest>(
            "SELECT id, skill, title, audio_url, passage_text, parts, duration_min, band_target::float8 AS band_target FROM ielts_tests WHERE skill = $1 ORDER BY id DESC",
        )
            .bind(s).fetch_all(pool).await?,
        None => sqlx::query_as::<_, IeltsTest>(
            "SELECT id, skill, title, audio_url, passage_text, parts, duration_min, band_target::float8 AS band_target FROM ielts_tests ORDER BY id DESC",
        ).fetch_all(pool).await?,
    };
    Ok(rows)
}

pub async fn get_ielts_test(pool: &PgPool, id: i32) -> anyhow::Result<IeltsTest> {
    Ok(sqlx::query_as::<_, IeltsTest>(
        "SELECT id, skill, title, audio_url, passage_text, parts, duration_min, band_target::float8 AS band_target FROM ielts_tests WHERE id = $1",
    )
    .bind(id)
    .fetch_one(pool)
    .await?)
}

// --- 6. settings ---

pub async fn get_settings(pool: &PgPool) -> anyhow::Result<serde_json::Map<String, serde_json::Value>> {
    let rows: Vec<(String, serde_json::Value)> =
        sqlx::query_as("SELECT key, value FROM settings ORDER BY key")
            .fetch_all(pool)
            .await?;
    let mut map = serde_json::Map::new();
    for (k, v) in rows {
        map.insert(k, v);
    }
    Ok(map)
}

pub async fn set_setting(pool: &PgPool, key: &str, value: &serde_json::Value) -> anyhow::Result<()> {
    sqlx::query(
        r#"INSERT INTO settings (key, value) VALUES ($1, $2)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value"#,
    )
    .bind(key)
    .bind(value)
    .execute(pool)
    .await?;
    Ok(())
}
