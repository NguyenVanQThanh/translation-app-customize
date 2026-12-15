// createdAt: 2026-12-15 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Antigravity
//! AI exercise & IELTS test generation through the Mistral chat client
//! (plan exercise-engine-v2). All prompts demand STRICT JSON so the response can be
//! parsed without a live DB at compile time.
//! 1. prompt builders per exercise type — 2. gen_exercises_batch — 3. gen_ielts_test.

use anyhow::Context;
use sqlx::PgPool;
use serde_json::{json, Value};

use crate::chat::{ChatMessage, ChatProvider};
use crate::exercise_config::MAX_BAND_TARGET;
use crate::models::IeltsTest;

/// Exercise types the batch generator can emit (plan §Exercise generation cronjob).
pub const EXERCISE_TYPES: [&str; 5] =
    ["vocab_fill", "grammar_fill", "translation", "ielts_reading", "ielts_listening"];

/// Map a plan-level exercise type onto the `exercise_type` Postgres enum value.
fn db_exercise_type(t: &str) -> &'static str {
    match t {
        "vocab_fill" | "grammar_fill" => "fill_blank",
        "translation" => "translate_sentence",
        "ielts_reading" => "ielts_reading",
        "ielts_listening" => "ielts_listening",
        _ => "fill_blank",
    }
}

/// Extract a JSON value from a model reply that may be wrapped in ```json fences or prose.
/// 1. Strip markdown code fences if present.
/// 2. Slice from the first '{' or '[' to the matching last '}' or ']'.
/// 3. Parse with serde_json.
fn parse_json_reply(reply: &str) -> anyhow::Result<Value> {
    // 1. Strip markdown code fences (```json ... ```) if present.
    let trimmed = reply.trim();
    let body = if trimmed.starts_with("```") {
        let after_open = trimmed.find('\n').map(|i| &trimmed[i + 1..]).unwrap_or("");
        match after_open.rfind("```") {
            Some(i) => &after_open[..i],
            None => after_open,
        }
    } else {
        trimmed
    };

    // 2. Slice from the first '{'/'[' and parse the FIRST complete JSON value,
    //    ignoring any trailing prose/characters the model appends.
    let start = body.find(['{', '[']).context("no JSON container in model reply")?;
    let mut stream = serde_json::Deserializer::from_str(&body[start..]).into_iter::<Value>();
    stream
        .next()
        .context("model reply is not valid JSON")?.map_err(|e| anyhow::anyhow!("model reply is not valid JSON: {e}"))
}

/// Prompt for one batch of mixed exercises at the configured difficulty level.
fn batch_prompt(batch_size: i32, level: i32, vocab_sample: &str) -> String {
    format!(
        r#"You are an English learning exercise generator for a Vietnamese learner at level {level} (1=easy, 2=medium, 3=hard).
Vocabulary pool (headword = definition = Vietnamese):
{vocab_sample}

Generate exactly {batch_size} exercises as a STRICT JSON array. Each element:
{{"type": one of "vocab_fill"|"grammar_fill"|"translation"|"ielts_reading"|"ielts_listening",
 "title": short title,
 "payload": object specific to the type}}

Payload schemas:
- vocab_fill: {{"sentence": "sentence with a _____ blank", "answer": "the vocab word", "hint": "definition"}}
- grammar_fill: {{"grammar_point": "e.g. past perfect", "sentence": "... _____ ...", "answer": "...", "hint": "..."}}
- translation: {{"source_en": "English sentence", "reference_vi": "Vietnamese translation"}}
- ielts_reading: {{"passage": "short academic passage (150-250 words)", "questions": [{{"q": "...", "type": "multiple_choice", "options": ["A","B","C","D"], "answer": "A"}}]}}
- ielts_listening: {{"transcript": "short dialogue with fillers like \"um\"/\"well\"", "questions": [{{"q": "...", "answer": "..."}}]}}

Mix the types (mostly vocab_fill/grammar_fill/translation; include at most one ielts_* exercise).
Use words from the vocabulary pool for vocab_fill. Reply with the JSON array only, no markdown fences."#
    )
}

/// Fetch a random vocabulary sample (with SRS levels) to feed the generation prompt.
async fn vocab_sample(pool: &PgPool, limit: i64) -> anyhow::Result<String> {
    let rows: Vec<(String, Option<String>, Option<String>, i32)> = sqlx::query_as(
        r#"SELECT v.headword, v.definition_en, v.translation_vi, COALESCE(p.level, 1)
           FROM vocab v LEFT JOIN vocab_progress p ON p.vocab_id = v.id
           ORDER BY random() LIMIT $1"#,
    )
    .bind(limit)
    .fetch_all(pool)
    .await?;
    Ok(rows
        .iter()
        .map(|(hw, def, vi, lvl)| {
            format!(
                "- {hw} (L{lvl}) = {} = {}",
                def.as_deref().unwrap_or("-"),
                vi.as_deref().unwrap_or("-")
            )
        })
        .collect::<Vec<_>>()
        .join("\n"))
}

/// Generate one batch of exercises with the Mistral API and persist it as a generation row.
/// 1. Build the batch prompt from config + a random vocabulary sample.
/// 2. Call Mistral `complete` and parse the STRICT JSON array.
/// 3. Insert each exercise into `exercises` (enum type cast from the plan-level type).
/// 4. Insert the `exercise_generations` row (status pending) and return its id.
pub async fn gen_exercises_batch(
    pool: &PgPool,
    provider: &dyn ChatProvider,
    batch_size: i32,
    level: i32,
    band_target: f64,
) -> anyhow::Result<i32> {
    // 1. Prompt.
    let sample = vocab_sample(pool, 20).await.unwrap_or_default();
    let prompt = batch_prompt(batch_size, level, &sample);
    let messages = vec![
        ChatMessage { role: "system".into(), content: "You are a strict JSON generator. Reply with JSON only.".into() },
        ChatMessage { role: "user".into(), content: prompt },
    ];

    // 2. Call the active provider and parse.
    let reply = provider.complete(&messages).await?;
    let parsed = parse_json_reply(&reply)?;
    let items = parsed.as_array().context("model reply is not a JSON array of exercises")?;
    anyhow::ensure!(!items.is_empty(), "model returned an empty exercise batch");

    // 3. Insert exercises.
    let mut exercise_ids: Vec<i32> = Vec::new();
    for item in items.iter().take(batch_size as usize) {
        let t = item.get("type").and_then(Value::as_str).unwrap_or("vocab_fill");
        anyhow::ensure!(EXERCISE_TYPES.contains(&t), "unknown exercise type from model: {t}");
        let title = item.get("title").and_then(Value::as_str).unwrap_or("Exercise");
        let payload = item.get("payload").cloned().unwrap_or(Value::Null);
        let (eid,): (i32,) = sqlx::query_as(
            r#"INSERT INTO exercises (topic_id, type, title, payload, level, band_target)
               VALUES (NULL, $1::exercise_type, $2, $3, $4, $5::float8::numeric(2,1)) RETURNING id"#,
        )
        .bind(db_exercise_type(t))
        .bind(title)
        .bind(&payload)
        .bind(level)
        .bind(band_target)
        .fetch_one(pool)
        .await?;
        exercise_ids.push(eid);
    }

    // 4. Insert the generation row, then backfill generation_id on the exercises.
    let total = exercise_ids.len() as i32;
    let config = json!({ "batch_size": batch_size, "level": level, "band_target": band_target });
    let (gen_id,): (i32,) = sqlx::query_as(
        r#"INSERT INTO exercise_generations (config_snapshot, exercise_ids, status, total_count, completed_count)
           VALUES ($1, $2, 'pending', $3, 0) RETURNING id"#,
    )
    .bind(&config)
    .bind(&exercise_ids)
    .bind(total)
    .fetch_one(pool)
    .await?;
    sqlx::query("UPDATE exercises SET generation_id = $1 WHERE id = ANY($2)")
        .bind(gen_id)
        .bind(&exercise_ids)
        .execute(pool)
        .await?;
    Ok(gen_id)
}

/// IELTS Academic Reading prompt: 3 passages, 40 questions, all 14 question types,
/// band-appropriate vocabulary complexity, capped at band 8.0 (35/40).
fn ielts_reading_prompt(band: f64) -> String {
    format!(
        r#"You are an IELTS Academic test writer. Generate a full IELTS Reading practice test targeting band {band} (cap: band 8.0 = 35/40 correct; do not write band-9-only density).
Return a STRICT JSON object:
{{"title": "...",
  "parts": [
    {{"passage_title": "...", "passage_text": "...",
      "questions": [{{"n": 1, "type": "...", "q": "...", "options": ["..."] (when applicable), "answer": "..."}}]}}
  ]}}
Exactly 3 passages; passage 1 has 13-14 questions, passage 2 has 13, passage 3 has 14 (total 40).
Cover all 14 question types across the test: multiple_choice, true_false_not_given, yes_no_not_given,
matching_information, matching_headings, matching_features, matching_sentence_endings, sentence_completion,
summary_completion, note_completion, table_completion, flow_chart_completion, diagram_completion, short_answer.
Vocabulary complexity scales with band: band <= 7.0 use AWL sublists 1-3 + general high-frequency;
band 7.5-8.0 use AWL sublists 4-6 + academic collocations + nuanced distractors.
Topic: general interest (history, science, tech, psychology, environment, culture, social science).
Reply with the JSON object only, no markdown fences."#
    )
}

/// IELTS Listening prompt: 4 sections, natural transcript with disfluencies, 40 questions.
fn ielts_listening_prompt(band: f64) -> String {
    format!(
        r#"You are an IELTS test writer. Generate a full IELTS Listening practice test targeting band {band} (cap: band 8.0 = 35-36/40 correct).
Return a STRICT JSON object:
{{"title": "...",
  "parts": [
    {{"section": 1, "context": "social"|"academic", "transcript": "...",
      "questions": [{{"n": 1, "type": "...", "q": "...", "answer": "..."}}]}}
  ]}}
Exactly 4 sections, 10 questions each (total 40). Sections 1-2 social context (conversation/monologue),
sections 3-4 academic (discussion/lecture). Answers appear in audio order.
Transcripts must sound natural: fillers ("um", "well", "you know"), false starts, repetitions,
contractions, [pause] markers, and a narrator intro per section.
Question types: multiple_choice, matching, plan_map_diagram_labelling, form_completion, note_completion,
table_completion, flow_chart_completion, summary_completion, sentence_completion, short_answer.
Reply with the JSON object only, no markdown fences."#
    )
}

/// Generate a full IELTS test (reading or listening) and insert it into `ielts_tests`.
/// 1. Validate skill and clamp band_target to [5.0, 8.0] (0.5 steps).
/// 2. Build the structured prompt and call Mistral `complete`.
/// 3. Parse the JSON object; derive the combined passage/transcript text.
/// 4. Insert into `ielts_tests` with `parts` JSONB + band_target and return the test id.
pub async fn gen_ielts_test(
    pool: &PgPool,
    provider: &dyn ChatProvider,
    skill: &str,
    band_target: f64,
) -> anyhow::Result<IeltsTest> {
    // 1. Validate inputs.
    anyhow::ensure!(skill == "reading" || skill == "listening", "skill must be 'reading' or 'listening'");
    let band = crate::exercise_config::validate_band_target(band_target);
    anyhow::ensure!(band <= MAX_BAND_TARGET, "band_target is capped at {MAX_BAND_TARGET}");

    // 2. Prompt + model call.
    let prompt = match skill {
        "reading" => ielts_reading_prompt(band),
        _ => ielts_listening_prompt(band),
    };
    let messages = vec![
        ChatMessage { role: "system".into(), content: "You are a strict JSON generator. Reply with JSON only.".into() },
        ChatMessage { role: "user".into(), content: prompt },
    ];
    let reply = provider.complete(&messages).await?;

    // 3. Parse and derive text.
    let parsed = parse_json_reply(&reply)?;
    let title = parsed.get("title").and_then(Value::as_str).unwrap_or("IELTS practice test").to_string();
    let parts = parsed.get("parts").cloned().unwrap_or(Value::Null);
    let passage_text = match parts.as_array() {
        Some(arr) => {
            let chunks: Vec<String> = arr
                .iter()
                .filter_map(|p| {
                    p.get("passage_text")
                        .or_else(|| p.get("transcript"))
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                })
                .collect();
            if chunks.is_empty() { None } else { Some(chunks.join("\n\n")) }
        }
        None => None,
    };
    let duration_min = if skill == "reading" { 60 } else { 40 };

    // 4. Insert.
    let test = sqlx::query_as::<_, IeltsTest>(
        r#"INSERT INTO ielts_tests (skill, title, passage_text, parts, duration_min, band_target, generated_by)
           VALUES ($1, $2, $3, $4, $5, $6::float8::numeric(2,1), 'ai_cron')
           RETURNING id, skill, title, audio_url, passage_text, parts, duration_min, band_target::float8 AS band_target"#,
    )
    .bind(skill)
    .bind(&title)
    .bind(passage_text)
    .bind(&parts)
    .bind(duration_min)
    .bind(band)
    .fetch_one(pool)
    .await?;
    Ok(test)
}
