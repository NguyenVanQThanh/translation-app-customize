// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe
//! Translation providers. `TranslationProvider` is the swap point:
//! EN-EN lookups go to the local WordNet-backed DB table, EN<->VI goes to the
//! LibreTranslate Docker service, and a cloud API can be added later without
//! changing call sites (plan §3).

use anyhow::Context;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TranslationResult {
    pub direction: String, // "en-en" | "en-vi" | "vi-en"
    pub source_text: String,
    pub result_text: String,
    pub provider: String,
}

#[async_trait]
pub trait TranslationProvider: Send + Sync {
    fn name(&self) -> &'static str;
    /// EN-EN dictionary lookup (definition/synonyms) against Postgres.
    async fn lookup_en_en(&self, word: &str) -> anyhow::Result<Option<TranslationResult>>;
    /// Machine translation EN->VI or VI->EN via the local engine.
    async fn translate(&self, text: &str, from: &str, to: &str) -> anyhow::Result<TranslationResult>;
}

/// WordNet-backed EN-EN dictionary stored in Postgres + LibreTranslate HTTP client.
pub struct HybridProvider {
    pool: sqlx::PgPool,
    http: reqwest::Client,
    libre_url: String,
}

impl HybridProvider {
    pub fn new(pool: sqlx::PgPool, libre_url: String) -> Self {
        Self { pool, http: reqwest::Client::new(), libre_url }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibreResponse {
    translated_text: String,
}

#[async_trait]
impl TranslationProvider for HybridProvider {
    fn name(&self) -> &'static str {
        "hybrid(wordnet+libretranslate)"
    }

    async fn lookup_en_en(&self, word: &str) -> anyhow::Result<Option<TranslationResult>> {
        let row: Option<(String, Option<String>, Option<String>)> = sqlx::query_as(
            "SELECT headword, pos, definition_en FROM vocab WHERE headword ILIKE $1 ORDER BY headword LIMIT 1",
        )
        .bind(word)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(|(hw, pos, def)| TranslationResult {
            direction: "en-en".into(),
            source_text: word.to_string(),
            result_text: format!("{hw} ({}) — {}", pos.unwrap_or_default(), def.unwrap_or_default()),
            provider: self.name().into(),
        }))
    }

    async fn translate(&self, text: &str, from: &str, to: &str) -> anyhow::Result<TranslationResult> {
        let resp = self
            .http
            .post(format!("{}/translate", self.libre_url.trim_end_matches('/')))
            .json(&serde_json::json!({"q": text, "source": from, "target": to, "format": "text"}))
            .send()
            .await
            .context("libretranslate request failed (is the container up? see docker-compose.yml)")?;
        let parsed: LibreResponse = resp.json().await.context("bad libretranslate response")?;
        Ok(TranslationResult {
            direction: format!("{from}-{to}"),
            source_text: text.to_string(),
            result_text: parsed.translated_text,
            provider: self.name().into(),
        })
    }
}

/// Offline mock used by smoke tests / CI when no services are running.
pub struct MockProvider;

#[async_trait]
impl TranslationProvider for MockProvider {
    fn name(&self) -> &'static str {
        "mock"
    }
    async fn lookup_en_en(&self, word: &str) -> anyhow::Result<Option<TranslationResult>> {
        Ok(Some(TranslationResult {
            direction: "en-en".into(),
            source_text: word.into(),
            result_text: format!("[mock definition] {word}"),
            provider: self.name().into(),
        }))
    }
    async fn translate(&self, text: &str, from: &str, to: &str) -> anyhow::Result<TranslationResult> {
        Ok(TranslationResult {
            direction: format!("{from}-{to}"),
            source_text: text.into(),
            result_text: format!("[mock {from}->{to}] {text}"),
            provider: self.name().into(),
        })
    }
}
