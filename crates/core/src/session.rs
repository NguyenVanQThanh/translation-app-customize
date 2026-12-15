// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Antigravity
//! Conversation session lifecycle (plan §3.2):
//!   1. start_session — user picks difficulty, AI proposes 1..N missions
//!   2. track missions during the chat; all achieved -> AI suggests ending
//!   3. voice command ("kết thúc"/"end session"/"stop"/"tạm biệt") ends instantly
//!   4. on end: transcript is in `messages`; an AI review is stored in `session_reviews`

use serde_json::json;

use crate::chat::{ChatMessage, ChatProvider};
use crate::db;
use crate::models::{Conversation, Difficulty, EndedReason, SessionMission};

/// Voice commands that end a session immediately, recognized at the STT layer
/// before the text ever reaches the chat model.
pub const VOICE_END_COMMANDS: [&str; 4] = ["kết thúc", "end session", "stop", "tạm biệt"];

/// Returns true if `text` (normalized, stripped of outer punctuation) exactly matches
/// an instant-end voice command.
pub fn is_voice_end_command(text: &str) -> bool {
    let t = text
        .trim()
        .trim_matches(|c: char| !c.is_alphanumeric() && !c.is_whitespace())
        .trim()
        .to_lowercase();
    VOICE_END_COMMANDS.iter().any(|c| t == *c)
}

/// Prompt template used when the session starts: the AI proposes missions
/// according to the difficulty chosen by the user.
pub fn mission_proposal_prompt(difficulty: Difficulty, topic_hint: Option<&str>) -> String {
    let n = difficulty.mission_count();
    format!(
        "You are an English conversation coach. The learner chose difficulty '{d}' and wants {n} mission(s) \
         for this session{topic}. Propose exactly {n} short role-play mission(s) (e.g. ordering food, asking for \
         directions), numbered 1..{n}, one per line, format: 'N. <title> — <one-line description>'. \
         Then greet the learner and start mission 1.",
        d = difficulty.as_str(),
        topic = topic_hint.map(|t| format!(" on topic '{t}'")).unwrap_or_default(),
    )
}

/// Fixed prompt template used at session end to generate the review report.
pub fn review_report_prompt(transcript: &str, missions: &[SessionMission]) -> String {
    let missions_desc = missions
        .iter()
        .map(|m| format!("{}. {} [{}]", m.seq, m.title, m.status))
        .collect::<Vec<_>>()
        .join("\n");
    format!(
        "You are an English teacher. Review this conversation session transcript and return STRICT JSON with keys: \
         summary, strengths, weaknesses, new_vocabulary (array of words/phrases the learner used or learned), \
         missions_result (object seq-> 'achieved'|'partial'|'not'), suggested_next.\n\
         Missions:\n{missions_desc}\n\nTranscript:\n{transcript}"
    )
}

pub struct SessionState {
    pub conversation_id: i32,
    pub difficulty: Option<Difficulty>,
}

/// Parse a difficulty string from the DB/UI into the enum.
pub fn parse_difficulty(s: Option<&str>) -> Option<Difficulty> {
    match s {
        Some("easy") => Some(Difficulty::Easy),
        Some("medium") => Some(Difficulty::Medium),
        Some("hard") => Some(Difficulty::Hard),
        _ => None,
    }
}

/// Parse numbered mission lines (`N. <title> — <description>`) from an LLM reply,
/// ignoring conversational preambles/greetings and falling back gracefully.
pub fn parse_proposed_missions(reply: &str, count: usize) -> Vec<(String, Option<String>)> {
    let mut parsed = Vec::new();
    for line in reply.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        // Match leading digits followed by `.` or `)`
        let digits_len = trimmed.bytes().take_while(|b| b.is_ascii_digit()).count();
        if digits_len == 0 {
            continue;
        }
        let after_num = &trimmed[digits_len..];
        let body = if let Some(rest) = after_num.strip_prefix('.').or_else(|| after_num.strip_prefix(')')) {
            rest.trim()
        } else {
            continue;
        };
        if body.is_empty() {
            continue;
        }
        // Split title and description on ` — `, ` - `, or `: `
        let (title, desc) = body
            .split_once(" — ")
            .or_else(|| body.split_once(" - "))
            .or_else(|| body.split_once(": "))
            .map(|(t, d)| (t.trim().to_string(), Some(d.trim().to_string())))
            .unwrap_or_else(|| (body.to_string(), None));
        parsed.push((title, desc));
        if parsed.len() >= count {
            break;
        }
    }
    if parsed.is_empty() {
        parsed.push(("Free conversation".to_string(), Some("Practice speaking naturally on the topic".to_string())));
    }
    parsed
}

/// Extract a JSON object from an LLM reply, stripping markdown code fences if present.
pub fn extract_json_object(raw: &str) -> Option<serde_json::Value> {
    let trimmed = raw.trim();
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) {
        if v.is_object() {
            return Some(v);
        }
    }
    let start = trimmed.find('{')?;
    let end = trimmed.rfind('}')?;
    if end <= start {
        return None;
    }
    serde_json::from_str::<serde_json::Value>(&trimmed[start..=end])
        .ok()
        .filter(|v| v.is_object())
}

/// Start a session: create the conversation row, ask the provider for missions,
/// persist them, and return the missions.
/// 1. Insert the conversation row in Postgres.
/// 2. Request N missions from `ChatProvider` matching chosen difficulty.
/// 3. Parse numbered mission lines and persist into `session_missions` + `messages`.
pub async fn start_session(
    pool: &sqlx::PgPool,
    provider: &dyn ChatProvider,
    mode: &str,
    difficulty: Option<Difficulty>,
    topic_hint: Option<&str>,
) -> anyhow::Result<(Conversation, Vec<SessionMission>)> {
    // 1. Create conversation row.
    let diff_str = difficulty.map(|d| d.as_str());
    let conv_id = db::start_conversation(pool, mode, diff_str, provider.name(), provider.model()).await?;

    // 2. Request missions from provider.
    let reply = if let Some(d) = difficulty {
        provider
            .complete(&[ChatMessage {
                role: "system".into(),
                content: mission_proposal_prompt(d, topic_hint),
            }])
            .await
            .unwrap_or_else(|_| "(offline) missions unavailable".into())
    } else {
        "(no difficulty chosen)".into()
    };

    // 3. Parse numbered missions and persist them along with the initial assistant message.
    let expected = difficulty.map(|d| d.mission_count()).unwrap_or(1);
    let parsed_missions = parse_proposed_missions(&reply, expected);
    db::add_missions_detailed(pool, conv_id, &parsed_missions).await?;
    db::add_message(pool, conv_id, "assistant", &reply, None).await?;
    let missions = db::list_missions(pool, conv_id).await?;
    let conv = sqlx::query_as::<_, Conversation>("SELECT * FROM conversations WHERE id = $1")
        .bind(conv_id)
        .fetch_one(pool)
        .await?;
    Ok((conv, missions))
}

/// End a session: persist ended_reason and generate + store the AI review report.
/// 1. Load full transcript and missions from Postgres.
/// 2. Call `ChatProvider` to generate structured JSON review (extracting fenced JSON if needed).
/// 3. Mark conversation ended and save `session_reviews` row.
pub async fn end_session(
    pool: &sqlx::PgPool,
    provider: &dyn ChatProvider,
    conversation_id: i32,
    reason: EndedReason,
) -> anyhow::Result<()> {
    // 1. Load transcript and missions.
    let messages = db::list_messages(pool, conversation_id).await?;
    let transcript = messages
        .iter()
        .map(|m| format!("{}: {}", m.role, m.content))
        .collect::<Vec<_>>()
        .join("\n");
    let missions = db::list_missions(pool, conversation_id).await?;

    // 2. Generate and parse structured JSON review.
    let review_json = if transcript.is_empty() {
        json!({"summary": "Empty session", "missions_result": {}})
    } else {
        let raw = provider
            .complete(&[ChatMessage { role: "system".into(), content: review_report_prompt(&transcript, &missions) }])
            .await
            .unwrap_or_else(|e| format!("{{\"error\": \"review generation failed: {e}\"}}"));
        extract_json_object(&raw).unwrap_or_else(|| json!({"summary": raw}))
    };

    // 3. Persist ended_reason atomically; skip review generation if already ended.
    let reason_str = match reason {
        EndedReason::VoiceCommand => "voice_command",
        EndedReason::AllMissionsDone => "all_missions_done",
        EndedReason::AiSuggested => "ai_suggested",
        EndedReason::Manual => "manual",
    };
    if !db::end_conversation(pool, conversation_id, reason_str).await? {
        return Ok(());
    }
    db::save_review(pool, conversation_id, &review_json, provider.name(), provider.model()).await?;
    Ok(())
}

/// Decide the end reason after the AI suggests ending: all missions achieved
/// (or skipped) -> all_missions_done, otherwise ai_suggested.
pub fn resolve_suggested_end(missions: &[SessionMission]) -> EndedReason {
    if !missions.is_empty()
        && missions.iter().all(|m| m.status == "achieved" || m.status == "skipped")
    {
        EndedReason::AllMissionsDone
    } else {
        EndedReason::AiSuggested
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn voice_end_commands_detected() {
        assert!(is_voice_end_command("kết thúc"));
        assert!(is_voice_end_command("  Kết thúc! "));
        assert!(is_voice_end_command("  End Session "));
        assert!(is_voice_end_command("stop."));
        assert!(!is_voice_end_command("stop by the shop"));
        assert!(!is_voice_end_command("where is the bus stop"));
        assert!(!is_voice_end_command("I can't stop."));
        assert!(!is_voice_end_command("hello there"));
    }

    #[test]
    fn difficulty_maps_to_mission_counts() {
        assert_eq!(Difficulty::Easy.mission_count(), 1);
        assert_eq!(Difficulty::Medium.mission_count(), 3);
        assert_eq!(Difficulty::Hard.mission_count(), 5);
    }

    #[test]
    fn suggested_end_resolves_all_done() {
        let m = |status: &str| SessionMission {
            id: 1,
            conversation_id: 1,
            seq: 1,
            title: "t".into(),
            description: None,
            status: status.into(),
            achieved_at: None,
            created_at: chrono::Utc::now(),
        };
        assert_eq!(resolve_suggested_end(&[m("achieved"), m("skipped")]), EndedReason::AllMissionsDone);
        assert_eq!(resolve_suggested_end(&[m("achieved"), m("pending")]), EndedReason::AiSuggested);
    }

    #[test]
    fn review_prompt_contains_transcript_and_missions() {
        let p = review_report_prompt("user: hi", &[]);
        assert!(p.contains("user: hi"));
        assert!(p.contains("missions_result"));
    }

    #[test]
    fn parses_numbered_missions_skipping_preamble() {
        let reply = "Sure! Here are your tasks:\n1. Greeting — Say hello\n2. Order — Pick a drink\n3. Pay - Ask for the bill\n4. Tip: Leave a tip\n5. Bye — Say goodbye\nLet's begin!";
        let parsed = parse_proposed_missions(reply, 5);
        assert_eq!(parsed.len(), 5);
        assert_eq!(parsed[0].0, "Greeting");
        assert_eq!(parsed[0].1.as_deref(), Some("Say hello"));
        assert_eq!(parsed[2].0, "Pay");
        assert_eq!(parsed[3].0, "Tip");
    }

    #[test]
    fn extracts_json_from_fenced_block() {
        let raw = "Here is the review:\n```json\n{\"summary\":\"Good\",\"strengths\":\"Fluent\"}\n```";
        let obj = extract_json_object(raw).unwrap();
        assert_eq!(obj["summary"], "Good");
        assert_eq!(obj["strengths"], "Fluent");
    }
}
