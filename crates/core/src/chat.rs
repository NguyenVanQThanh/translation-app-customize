// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe
//! Chat providers behind one trait. Both modes speak OpenAI-compatible SSE:
//!   - Mistral API (priority): https://api.mistral.ai/v1/chat/completions, Bearer key from .env
//!   - Ollama local fallback:   http://127.0.0.1:11434/v1/chat/completions
//! The UI toggles modes with one button; the choice is persisted in `settings`.

use anyhow::Context;
use async_trait::async_trait;
use futures_util::Stream;
use serde::{Deserialize, Serialize};
use std::pin::Pin;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String, // "system" | "user" | "assistant"
    pub content: String,
}

pub type ChatStream = Pin<Box<dyn Stream<Item = anyhow::Result<String>> + Send>>;

#[async_trait]
pub trait ChatProvider: Send + Sync {
    fn name(&self) -> &'static str;
    fn model(&self) -> &str;
    /// Stream a chat completion; yields text deltas (SSE `delta.content`).
    async fn stream_chat(&self, messages: &[ChatMessage]) -> anyhow::Result<ChatStream>;
    /// Non-streaming call (used for mission proposal & review report generation).
    async fn complete(&self, messages: &[ChatMessage]) -> anyhow::Result<String> {
        let mut stream = self.stream_chat(messages).await?;
        let mut out = String::new();
        while let Some(chunk) = stream.next().await {
            out.push_str(&chunk?);
        }
        Ok(out)
    }
}

// Need StreamExt for the default impl above.
use futures_util::StreamExt;

#[derive(Serialize)]
struct ChatRequest<'a> {
    model: &'a str,
    messages: &'a [ChatMessage],
    stream: bool,
}

#[derive(Deserialize)]
struct StreamChunk {
    choices: Vec<Choice>,
}

#[derive(Deserialize)]
struct Choice {
    delta: Delta,
}

#[derive(Deserialize)]
struct Delta {
    content: Option<String>,
}

/// Shared OpenAI-compatible SSE streaming client.
async fn openai_compatible_stream(
    http: &reqwest::Client,
    url: &str,
    api_key: Option<&str>,
    model: &str,
    messages: &[ChatMessage],
) -> anyhow::Result<ChatStream> {
    let mut req = http.post(url).json(&ChatRequest { model, messages, stream: true });
    if let Some(key) = api_key {
        req = req.header("Authorization", format!("Bearer {key}"));
    }
    let resp = req.send().await.context("chat request failed")?;
    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        anyhow::bail!("chat API error: {body}");
    }
    let byte_stream = resp.bytes_stream();
    let parsed = futures_util::stream::try_unfold(byte_stream, |mut stream| async move {
        use futures_util::TryStreamExt;
        let mut buf: Vec<u8> = Vec::new();
        // Accumulate bytes, emit complete SSE `data:` lines.
        loop {
            match stream.try_next().await? {
                Some(bytes) => buf.extend_from_slice(&bytes),
                None => break,
            }
            while let Some(pos) = find_subslice(&buf, b"\n") {
                let line: Vec<u8> = buf.drain(..pos + 1).collect();
                if let Some(data) = line.strip_prefix(b"data: ") {
                    let data = &data[..data.len().saturating_sub(1)];
                    if data == b"[DONE]" {
                        return Ok(None);
                    }
                    if let Ok(chunk) = serde_json::from_slice::<StreamChunk>(data) {
                        if let Some(content) = chunk.choices.first().and_then(|c| c.delta.content.clone()) {
                            return Ok(Some((content, stream)));
                        }
                    }
                }
            }
        }
        Ok(None)
    });
    Ok(Box::pin(parsed))
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

/// Mistral La Plateforme provider (priority). Key read from MISTRAL_API_KEY env (`.env` only).
pub struct MistralProvider {
    http: reqwest::Client,
    api_key: String,
    model: String,
}

impl MistralProvider {
    pub fn from_env() -> anyhow::Result<Self> {
        let api_key = std::env::var("MISTRAL_API_KEY").context("MISTRAL_API_KEY missing (set it in .env)")?;
        let model = std::env::var("MISTRAL_CHAT_MODEL").unwrap_or_else(|_| "mistral-small-latest".into());
        Ok(Self { http: reqwest::Client::new(), api_key, model })
    }
    pub fn new(api_key: String, model: String) -> Self {
        Self { http: reqwest::Client::new(), api_key, model }
    }
}

#[async_trait]
impl ChatProvider for MistralProvider {
    fn name(&self) -> &'static str {
        "mistral"
    }
    fn model(&self) -> &str {
        &self.model
    }
    async fn stream_chat(&self, messages: &[ChatMessage]) -> anyhow::Result<ChatStream> {
        openai_compatible_stream(
            &self.http,
            "https://api.mistral.ai/v1/chat/completions",
            Some(&self.api_key),
            &self.model,
            messages,
        )
        .await
    }
}

/// Ollama local provider (offline fallback), OpenAI-compatible endpoint on localhost.
pub struct OllamaProvider {
    http: reqwest::Client,
    base_url: String,
    model: String,
}

impl OllamaProvider {
    pub fn from_env() -> Self {
        let base_url = std::env::var("OLLAMA_BASE_URL").unwrap_or_else(|_| "http://127.0.0.1:11434".into());
        let model = std::env::var("OLLAMA_CHAT_MODEL").unwrap_or_else(|_| "llama3.2".into());
        Self { http: reqwest::Client::new(), base_url, model }
    }
    pub fn new(base_url: String, model: String) -> Self {
        Self { http: reqwest::Client::new(), base_url, model }
    }
}

#[async_trait]
impl ChatProvider for OllamaProvider {
    fn name(&self) -> &'static str {
        "ollama"
    }
    fn model(&self) -> &str {
        &self.model
    }
    async fn stream_chat(&self, messages: &[ChatMessage]) -> anyhow::Result<ChatStream> {
        openai_compatible_stream(
            &self.http,
            &format!("{}/v1/chat/completions", self.base_url.trim_end_matches('/')),
            None,
            &self.model,
            messages,
        )
        .await
    }
}

/// Deterministic stub for smoke tests / CI (no network, no key).
pub struct StubProvider {
    pub model: String,
}

#[async_trait]
impl ChatProvider for StubProvider {
    fn name(&self) -> &'static str {
        "stub"
    }
    fn model(&self) -> &str {
        &self.model
    }
    async fn stream_chat(&self, messages: &[ChatMessage]) -> anyhow::Result<ChatStream> {
        let last = messages.last().map(|m| m.content.clone()).unwrap_or_default();
        let reply = format!("[stub reply] {}", last.chars().take(120).collect::<String>());
        let chunks: Vec<anyhow::Result<String>> = reply
            .chars()
            .collect::<Vec<_>>()
            .chunks(8)
            .map(|c| Ok(c.iter().collect::<String>()))
            .collect();
        Ok(Box::pin(futures_util::stream::iter(chunks)))
    }
}
