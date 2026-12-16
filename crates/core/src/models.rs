// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-16 | updatedBy: Mistral Vibe
//! Data models shared across crates. Field names mirror the DB schema (migrations/0001_init.sql).

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct Topic {
    pub id: i32,
    pub name: String,
    pub parent_id: Option<i32>,
    pub icon: Option<String>,
    pub color: Option<String>,
    pub sort_order: i32,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct TopicLink {
    pub id: i32,
    pub from_topic: i32,
    pub to_topic: i32,
    pub relation: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct Vocab {
    pub id: i32,
    pub headword: String,
    pub lemma: Option<String>,
    pub pos: Option<String>,
    pub pronunciation: Option<String>,
    pub audio_url: Option<String>,
    pub definition_en: Option<String>,
    pub translation_vi: Option<String>,
    pub example_en: Option<String>,
    pub example_vi: Option<String>,
    pub source: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

fn default_vocab_source() -> String {
    "manual".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewVocab {
    pub headword: String,
    pub lemma: Option<String>,
    pub pos: Option<String>,
    pub pronunciation: Option<String>,
    pub definition_en: Option<String>,
    pub translation_vi: Option<String>,
    pub example_en: Option<String>,
    pub example_vi: Option<String>,
    #[serde(default = "default_vocab_source")]
    pub source: String,
    #[serde(default, alias = "topicIds")]
    pub topic_ids: Vec<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct WordnetEntry {
    pub id: i32,
    pub headword: String,
    pub lemma: String,
    pub pos: String,
    pub pronunciation: Option<String>,
    pub definition_en: String,
    pub synonyms: Option<String>,
    pub antonyms: Option<String>,
    pub example_en: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PopupPayload {
    pub source_text: String,
    pub en_en: Option<String>,
    pub en_vi: Option<String>,
    pub vi_en: Option<String>,
    pub detected_lang: Option<String>,
    pub pronunciation: Option<String>,
    pub pos: Option<String>,
    pub example_en: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[sqlx(type_name = "exercise_type", rename_all = "snake_case")]
pub enum ExerciseType {
    FillFullWord,
    FillBlank,
    TranslateSentence,
    AiConversation,
    IeltsReading,
    IeltsListening,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct Exercise {
    pub id: i32,
    pub topic_id: Option<i32>,
    pub r#type: String,
    pub title: String,
    pub payload: serde_json::Value,
    pub level: i32,
    pub generation_id: Option<i32>,
    pub band_target: Option<f64>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct ExerciseAttempt {
    pub id: i32,
    pub exercise_id: i32,
    pub started_at: DateTime<Utc>,
    pub finished_at: Option<DateTime<Utc>>,
    pub score: Option<i32>,
    pub max_score: Option<i32>,
    pub answers: Option<serde_json::Value>,
    pub duration_sec: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct IeltsTest {
    pub id: i32,
    pub skill: String,
    pub title: String,
    pub audio_url: Option<String>,
    pub passage_text: Option<String>,
    pub parts: serde_json::Value,
    pub duration_min: i32,
    pub band_target: Option<f64>,
}

/// Per-word spaced-repetition state (migration 0004 `vocab_progress` table).
#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct VocabProgress {
    pub vocab_id: i32,
    pub level: i32,
    pub points: i32,
    pub correct_count: i32,
    pub wrong_count: i32,
}

/// One AI-generated batch of exercises (migration 0004 `exercise_generations` table).
#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct ExerciseGeneration {
    pub id: i32,
    pub config_snapshot: serde_json::Value,
    pub exercise_ids: Vec<i32>,
    pub status: String,
    pub total_count: i32,
    pub completed_count: i32,
    pub generated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConversationMode {
    Text,
    Voice,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Difficulty {
    Easy,
    Medium,
    Hard,
}

impl Difficulty {
    /// Number of missions the AI proposes per session for this difficulty (plan §3.2).
    pub fn mission_count(&self) -> usize {
        match self {
            Difficulty::Easy => 1,
            Difficulty::Medium => 3,
            Difficulty::Hard => 5,
        }
    }
    pub fn as_str(&self) -> &'static str {
        match self {
            Difficulty::Easy => "easy",
            Difficulty::Medium => "medium",
            Difficulty::Hard => "hard",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EndedReason {
    VoiceCommand,
    AllMissionsDone,
    AiSuggested,
    Manual,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct Conversation {
    pub id: i32,
    pub topic_id: Option<i32>,
    pub title: Option<String>,
    pub mode: String,
    pub difficulty: Option<String>,
    pub status: String,
    pub ended_reason: Option<String>,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub started_at: DateTime<Utc>,
    pub ended_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct Message {
    pub id: i32,
    pub conversation_id: i32,
    pub role: String,
    pub content: String,
    pub audio_url: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MissionStatus {
    Pending,
    Achieved,
    Skipped,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct SessionMission {
    pub id: i32,
    pub conversation_id: i32,
    pub seq: i32,
    pub title: String,
    pub description: Option<String>,
    pub status: String,
    pub achieved_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct SessionReview {
    pub id: i32,
    pub conversation_id: i32,
    pub difficulty: Option<String>,
    pub missions_result: Option<serde_json::Value>,
    pub summary: Option<String>,
    pub strengths: Option<String>,
    pub weaknesses: Option<String>,
    pub new_vocabulary: Option<serde_json::Value>,
    pub suggested_next: Option<String>,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct AppSession {
    pub id: i32,
    pub started_at: DateTime<Utc>,
    pub ended_at: Option<DateTime<Utc>>,
    pub active_sec: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DashboardStats {
    pub vocab_count: i64,
    pub exercises_done: i64,
    pub exercises_pending: i64,
    pub total_usage_sec: i64,
    pub conversations_ended: i64,
    pub daily_minutes_7d: Vec<i64>,
    pub daily_labels_7d: Vec<String>,
}
