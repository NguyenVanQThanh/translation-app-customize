// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-16 | updatedBy: Mistral Vibe
//! Translation providers. `TranslationProvider` is the swap point:
//! EN-EN lookups go to the local WordNet-backed DB table (`wordnet_entries`), EN<->VI goes to the
//! LibreTranslate Docker service (with vocab + Mistral API fallback when offline), and a cloud API
//! can be added later without changing call sites (plan §3).

use std::time::Duration;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};

use crate::chat::{ChatMessage, ChatProvider, MistralProvider};
use crate::models::WordnetEntry;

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
    /// Machine translation EN->VI or VI->EN via the local engine (or fallback).
    async fn translate(&self, text: &str, from: &str, to: &str) -> anyhow::Result<TranslationResult>;
}

/// WordNet-backed EN-EN dictionary stored in Postgres + LibreTranslate HTTP client.
pub struct HybridProvider {
    pool: sqlx::PgPool,
    http: reqwest::Client,
    libre_url: String,
    allow_cloud_fallback: bool,
}

impl HybridProvider {
    pub fn new(pool: sqlx::PgPool, libre_url: String, allow_cloud_fallback: bool) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(2))
            .timeout(Duration::from_secs(4))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self { pool, http, libre_url, allow_cloud_fallback }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibreResponse {
    translated_text: String,
}

/// Vietnamese-specific diacritic letters (lowercase + uppercase), including đ/Đ.
const VI_DIACRITICS: &str = "àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ";

/// Common Vietnamese words, used as a weak signal when diacritic density is low.
const VI_COMMON_WORDS: &[&str] = &[
    "và", "của", "là", "có", "không", "được", "người", "này", "cho", "chào",
    "với", "trong", "khi", "đã", "những", "để", "từ", "thì", "nên", "rất",
    "một", "bạn", "tôi", "chúng", "vì", "nếu", "các", "đây", "đó", "lại", "còn",
];

/// Detect the language of `text` for popup auto-direction.
/// 1. Count alphabetic letters and how many carry Vietnamese-specific diacritics.
/// 2. If Vietnamese-specific letters exceed 5% of all letters (with at least 2 such letters,
///    or any count for short selections of <= 6 letters), return "vi".
/// 3. Otherwise, if common Vietnamese words appear (with at least one diacritic hit,
///    or two word hits alone), return "vi". Default is "en".
pub fn detect_lang(text: &str) -> &'static str {
    let mut letters = 0usize;
    let mut vi_letters = 0usize;
    for ch in text.chars() {
        if ch.is_alphabetic() {
            letters += 1;
            if VI_DIACRITICS.contains(ch) {
                vi_letters += 1;
            }
        }
    }
    if letters > 0 && vi_letters * 100 / letters > 5 && (vi_letters >= 2 || letters <= 6) {
        return "vi";
    }
    let lower = text.to_lowercase();
    let hits = VI_COMMON_WORDS
        .iter()
        .filter(|w| lower.contains(**w))
        .count();
    if (vi_letters > 0 && hits >= 1) || hits >= 2 {
        return "vi";
    }
    "en"
}

fn clean_lookup_term(raw: &str) -> String {
    raw.trim()
        .trim_matches(|c: char| !c.is_alphanumeric() && c != '-' && c != '\'' && c != ' ')
        .trim()
        .to_string()
}

fn lemma_candidates(word_lower: &str) -> Vec<String> {
    let mut cands = Vec::new();
    if let Some(stem) = word_lower.strip_suffix("ies") {
        if stem.len() >= 2 {
            cands.push(format!("{stem}y"));
        }
    }
    if let Some(stem) = word_lower.strip_suffix("ied") {
        if stem.len() >= 2 {
            cands.push(format!("{stem}y"));
        }
    }
    for suf in ["es", "s", "ed", "d", "ing", "ly"] {
        if let Some(stem) = word_lower.strip_suffix(suf) {
            if stem.len() >= 2 {
                cands.push(stem.to_string());
                if suf == "ing" {
                    cands.push(format!("{stem}e"));
                }
                if (suf == "ing" || suf == "ed") && stem.len() >= 3 {
                    let bytes = stem.as_bytes();
                    let last = bytes[bytes.len() - 1];
                    let prev = bytes[bytes.len() - 2];
                    if last == prev && last.is_ascii_alphabetic() {
                        cands.push(stem[..stem.len() - 1].to_string());
                    }
                }
            }
        }
    }
    cands
}

fn format_wordnet_entries(entries: &[WordnetEntry]) -> String {
    entries
        .iter()
        .map(|e| {
            let ipa = e
                .pronunciation
                .as_deref()
                .map(|p| format!(" {p}"))
                .unwrap_or_default();
            let syns = e
                .synonyms
                .as_deref()
                .map(|s| format!("\nSynonyms: {s}"))
                .unwrap_or_default();
            let ex = e
                .example_en
                .as_deref()
                .map(|x| format!("\nExample: {x}"))
                .unwrap_or_default();
            format!("{} ({}){} — {}{}{}", e.headword, e.pos, ipa, e.definition_en, syns, ex)
        })
        .collect::<Vec<_>>()
        .join("\n\n")
}

#[async_trait]
impl TranslationProvider for HybridProvider {
    fn name(&self) -> &'static str {
        "hybrid(wordnet+libretranslate)"
    }

    /// Look up an English word/phrase in the offline WordNet table, falling back to lemmas, `vocab`, and Mistral.
    /// 1. Clean surrounding punctuation and query all matching POS rows in `wordnet_entries`.
    /// 2. If single word with no exact match, try morphological base lemma candidates (`-s`, `-ed`, `-ing`, `-ly`).
    /// 3. Fall back to personal `vocab` exact headword match.
    /// 4. Final fallback to Mistral concise 1-line EN-EN explanation for idioms/multi-word phrases.
    async fn lookup_en_en(&self, word: &str) -> anyhow::Result<Option<TranslationResult>> {
        let trimmed = word.trim();
        let cleaned = clean_lookup_term(trimmed);
        if cleaned.is_empty() {
            return Ok(None);
        }

        // 1. Exact headword/lemma lookup in WordNet table (up to 3 POS senses).
        let mut entries = sqlx::query_as::<_, WordnetEntry>(
            r#"SELECT * FROM wordnet_entries
               WHERE lower(headword) = lower($1) OR lower(lemma) = lower($1)
               ORDER BY id LIMIT 3"#,
        )
        .bind(&cleaned)
        .fetch_all(&self.pool)
        .await?;

        // 2. Simple morphological suffix lemmatization for inflected single words.
        if entries.is_empty() && !cleaned.contains(' ') {
            let cands = lemma_candidates(&cleaned.to_lowercase());
            if !cands.is_empty() {
                entries = sqlx::query_as::<_, WordnetEntry>(
                    r#"SELECT * FROM wordnet_entries
                       WHERE lower(headword) = ANY($1)
                       ORDER BY id LIMIT 3"#,
                )
                .bind(&cands)
                .fetch_all(&self.pool)
                .await?;
            }
        }

        if !entries.is_empty() {
            return Ok(Some(TranslationResult {
                direction: "en-en".into(),
                source_text: trimmed.to_string(),
                result_text: format_wordnet_entries(&entries),
                provider: "wordnet-postgres".into(),
            }));
        }

        // 3. Fallback to personal `vocab` exact match.
        let row: Option<(String, Option<String>, Option<String>)> = sqlx::query_as(
            "SELECT headword, pos, definition_en FROM vocab WHERE lower(headword) = lower($1) AND definition_en IS NOT NULL LIMIT 1",
        )
        .bind(&cleaned)
        .fetch_optional(&self.pool)
        .await?;
        if let Some((hw, pos, def)) = row {
            return Ok(Some(TranslationResult {
                direction: "en-en".into(),
                source_text: trimmed.to_string(),
                result_text: format!("{hw} ({}) — {}", pos.unwrap_or_default(), def.unwrap_or_default()),
                provider: self.name().into(),
            }));
        }

        // 4. Final fallback via Mistral API (only when cloud fallback is enabled).
        if self.allow_cloud_fallback {
            if let Ok(key) = std::env::var("MISTRAL_API_KEY") {
                if !key.trim().is_empty() {
                    let model = std::env::var("MISTRAL_CHAT_MODEL").unwrap_or_else(|_| "mistral-small-latest".into());
                    let mistral = MistralProvider::new(key.trim().to_string(), model);
                    let prompt = format!(
                        "Give a concise 1-line English dictionary definition (part of speech + meaning) for: \"{cleaned}\""
                    );
                    if let Ok(out) = mistral
                        .complete(&[ChatMessage { role: "user".into(), content: prompt }])
                        .await
                    {
                        let def = out.trim().to_string();
                        if !def.is_empty() {
                            return Ok(Some(TranslationResult {
                                direction: "en-en".into(),
                                source_text: trimmed.to_string(),
                                result_text: def,
                                provider: "mistral-en-en".into(),
                            }));
                        }
                    }
                }
            }
        }

        Ok(None)
    }

    /// Translate text EN<->VI via LibreTranslate, falling back to DB vocab or Mistral API when offline.
    /// 1. Try local LibreTranslate container HTTP endpoint.
    /// 2. On failure, check exact match in local `vocab` table.
    /// 3. If `MISTRAL_API_KEY` is configured, translate concisely via Mistral API.
    /// 4. Otherwise return an informative offline message instead of failing hard.
    async fn translate(&self, text: &str, from: &str, to: &str) -> anyhow::Result<TranslationResult> {
        let trimmed = text.trim();
        let direction = format!("{from}-{to}");

        // 1. Primary: LibreTranslate container.
        if !self.libre_url.trim().is_empty() {
            let endpoint = format!("{}/translate", self.libre_url.trim_end_matches('/'));
            if let Ok(resp) = self
                .http
                .post(endpoint)
                .json(&serde_json::json!({"q": trimmed, "source": from, "target": to, "format": "text"}))
                .send()
                .await
            {
                if resp.status().is_success() {
                    if let Ok(parsed) = resp.json::<LibreResponse>().await {
                        return Ok(TranslationResult {
                            direction,
                            source_text: trimmed.to_string(),
                            result_text: parsed.translated_text,
                            provider: self.name().into(),
                        });
                    }
                }
            }
        }

        // 2. Local DB vocab exact-match fallback (both directions: headword is English,
        //    translation_vi is Vietnamese, so vi->en matches on translation_vi).
        if from == "en" && to == "vi" {
            let cached: Option<(Option<String>,)> = sqlx::query_as(
                "SELECT translation_vi FROM vocab WHERE lower(headword) = lower($1) AND translation_vi IS NOT NULL LIMIT 1",
            )
            .bind(trimmed)
            .fetch_optional(&self.pool)
            .await?;
            if let Some((Some(vi),)) = cached {
                return Ok(TranslationResult {
                    direction,
                    source_text: trimmed.to_string(),
                    result_text: vi,
                    provider: "vocab-cache".into(),
                });
            }
        } else if from == "vi" && to == "en" {
            let cached: Option<(Option<String>,)> = sqlx::query_as(
                "SELECT headword FROM vocab WHERE lower(translation_vi) = lower($1) AND headword IS NOT NULL LIMIT 1",
            )
            .bind(trimmed)
            .fetch_optional(&self.pool)
            .await?;
            if let Some((Some(en),)) = cached {
                return Ok(TranslationResult {
                    direction,
                    source_text: trimmed.to_string(),
                    result_text: en,
                    provider: "vocab-cache".into(),
                });
            }
        }

        // 3. Mistral API fallback if cloud fallback is enabled and key is present.
        if self.allow_cloud_fallback {
            if let Ok(key) = std::env::var("MISTRAL_API_KEY") {
                if !key.trim().is_empty() {
                    let model = std::env::var("MISTRAL_CHAT_MODEL").unwrap_or_else(|_| "mistral-small-latest".into());
                    let mistral = MistralProvider::new(key.trim().to_string(), model);
                    let prompt = format!(
                        "Translate the following {from} text to {to}. Return ONLY the translation, no explanation:\n{trimmed}"
                    );
                    if let Ok(out) = mistral
                        .complete(&[ChatMessage { role: "user".into(), content: prompt }])
                        .await
                    {
                        return Ok(TranslationResult {
                            direction,
                            source_text: trimmed.to_string(),
                            result_text: out.trim().to_string(),
                            provider: "mistral-fallback".into(),
                        });
                    }
                }
            }
        }

        // 4. Graceful offline fallback.
        Ok(TranslationResult {
            direction,
            source_text: trimmed.to_string(),
            result_text: "(LibreTranslate offline — start `docker compose --profile translate up -d` or set MISTRAL_API_KEY)".into(),
            provider: "offline-fallback".into(),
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
