// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Antigravity
//! Chat providers behind one trait. Both modes speak OpenAI-compatible SSE:
//!   - Mistral API (priority): https://api.mistral.ai/v1/chat/completions, Bearer key from .env
//!   - Ollama local fallback:   http://127.0.0.1:11434/v1/chat/completions
//! The UI toggles modes with one button; the choice is persisted in `settings`.

use anyhow::Context;
use async_trait::async_trait;
use futures_util::{Stream, StreamExt, TryStreamExt};
use serde::{Deserialize, Serialize};
use std::pin::Pin;
use std::time::Duration;

fn build_http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(90))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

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
    /// Non-streaming call (used for mission proposal, translations, & review report generation).
    async fn complete(&self, messages: &[ChatMessage]) -> anyhow::Result<String> {
        let mut stream = self.stream_chat(messages).await?;
        let mut out = String::new();
        while let Some(chunk) = stream.next().await {
            out.push_str(&chunk?);
        }
        Ok(out)
    }
}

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

#[derive(Deserialize)]
struct CompleteResponse {
    choices: Vec<CompleteChoice>,
}

#[derive(Deserialize)]
struct CompleteChoice {
    message: CompleteMessage,
}

#[derive(Deserialize)]
struct CompleteMessage {
    content: Option<String>,
}

/// Parse an arbitrary byte stream of OpenAI-compatible SSE lines without dropping buffered bytes.
/// 1. Drain any complete `\n`-delimited lines already in `buf` before pulling from `stream`.
/// 2. Parse `data: <json>` payloads and yield non-empty `delta.content` while keeping `buf` intact.
/// 3. Flush any remaining trailing `data:` line on EOF.
fn sse_byte_stream_to_tokens<S, B, E>(byte_stream: S) -> ChatStream
where
    S: Stream<Item = Result<B, E>> + Send + Unpin + 'static,
    B: AsRef<[u8]> + Send + 'static,
    E: Into<anyhow::Error> + Send + 'static,
{
    let parsed = futures_util::stream::try_unfold(
        (byte_stream, Vec::<u8>::new(), false),
        |(mut stream, mut buf, mut eof)| async move {
            loop {
                // 1. Drain complete lines already in `buf` first.
                while let Some(pos) = buf.iter().position(|&b| b == b'\n') {
                    let line: Vec<u8> = buf.drain(..=pos).collect();
                    if let Some(delta) = parse_sse_line(&line)? {
                        return Ok(Some((delta, (stream, buf, eof))));
                    }
                    if is_sse_done(&line) {
                        return Ok(None);
                    }
                }

                if eof {
                    // 3. Process any final non-newline-terminated line on EOF.
                    if !buf.is_empty() {
                        let tail = std::mem::take(&mut buf);
                        if !is_sse_done(&tail) {
                            if let Some(delta) = parse_sse_line(&tail)? {
                                return Ok(Some((delta, (stream, buf, true))));
                            }
                        }
                    }
                    return Ok(None);
                }

                // 2. Pull the next chunk into `buf`.
                match stream.try_next().await {
                    Ok(Some(bytes)) => buf.extend_from_slice(bytes.as_ref()),
                    Ok(None) => eof = true,
                    Err(e) => return Err(e.into()),
                }
            }
        },
    );
    Box::pin(parsed)
}

fn trim_ascii(bytes: &[u8]) -> &[u8] {
    let start = bytes
        .iter()
        .position(|b| !b.is_ascii_whitespace())
        .unwrap_or(bytes.len());
    let end = bytes
        .iter()
        .rposition(|b| !b.is_ascii_whitespace())
        .map(|i| i + 1)
        .unwrap_or(start);
    &bytes[start..end]
}

fn is_sse_done(line: &[u8]) -> bool {
    let trimmed = trim_ascii(line);
    trimmed
        .strip_prefix(b"data:")
        .map(|d| trim_ascii(d) == b"[DONE]")
        .unwrap_or(false)
}

fn parse_sse_line(line: &[u8]) -> anyhow::Result<Option<String>> {
    let trimmed = trim_ascii(line);
    let Some(rest) = trimmed.strip_prefix(b"data:") else {
        return Ok(None);
    };
    let payload = trim_ascii(rest);
    if payload.is_empty() || payload == b"[DONE]" {
        return Ok(None);
    }
    if let Ok(val) = serde_json::from_slice::<serde_json::Value>(payload) {
        if let Some(err) = val.get("error") {
            anyhow::bail!("chat stream error: {err}");
        }
    }
    if let Ok(chunk) = serde_json::from_slice::<StreamChunk>(payload) {
        if let Some(content) = chunk.choices.first().and_then(|c| c.delta.content.clone()) {
            if !content.is_empty() {
                return Ok(Some(content));
            }
        }
    }
    Ok(None)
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
    Ok(sse_byte_stream_to_tokens(resp.bytes_stream()))
}

/// Direct non-streaming OpenAI-compatible completion (`stream: false`).
async fn openai_compatible_complete(
    http: &reqwest::Client,
    url: &str,
    api_key: Option<&str>,
    model: &str,
    messages: &[ChatMessage],
) -> anyhow::Result<String> {
    let mut req = http.post(url).json(&ChatRequest { model, messages, stream: false });
    if let Some(key) = api_key {
        req = req.header("Authorization", format!("Bearer {key}"));
    }
    let resp = req.send().await.context("chat request failed")?;
    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        anyhow::bail!("chat API error: {body}");
    }
    let parsed: CompleteResponse = resp.json().await.context("bad chat completion response")?;
    Ok(parsed
        .choices
        .into_iter()
        .next()
        .and_then(|c| c.message.content)
        .unwrap_or_default())
}

/// Mistral La Plateforme provider (priority). Key read from MISTRAL_API_KEY env (`.env` only).
pub struct MistralProvider {
    http: reqwest::Client,
    api_key: String,
    model: String,
}

impl MistralProvider {
    pub fn from_env() -> anyhow::Result<Self> {
        let api_key = std::env::var("MISTRAL_API_KEY")
            .ok()
            .map(|k| k.trim().to_string())
            .filter(|k| !k.is_empty())
            .context("MISTRAL_API_KEY missing (set it in .env)")?;
        let model = std::env::var("MISTRAL_CHAT_MODEL").unwrap_or_else(|_| "mistral-small-latest".into());
        Ok(Self { http: build_http_client(), api_key, model })
    }
    pub fn new(api_key: String, model: String) -> Self {
        Self { http: build_http_client(), api_key, model }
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
    async fn complete(&self, messages: &[ChatMessage]) -> anyhow::Result<String> {
        openai_compatible_complete(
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
        Self { http: build_http_client(), base_url, model }
    }
    pub fn new(base_url: String, model: String) -> Self {
        Self { http: build_http_client(), base_url, model }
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
    async fn complete(&self, messages: &[ChatMessage]) -> anyhow::Result<String> {
        openai_compatible_complete(
            &self.http,
            &format!("{}/v1/chat/completions", self.base_url.trim_end_matches('/')),
            None,
            &self.model,
            messages,
        )
        .await
    }
}

/// Returned when the user selects a cloud provider without configuring an API key,
/// surfacing a clear error instead of fabricating stub replies.
pub struct UnavailableProvider {
    pub reason: String,
}

#[async_trait]
impl ChatProvider for UnavailableProvider {
    fn name(&self) -> &'static str {
        "unavailable"
    }
    fn model(&self) -> &str {
        "none"
    }
    async fn stream_chat(&self, _messages: &[ChatMessage]) -> anyhow::Result<ChatStream> {
        anyhow::bail!("{}", self.reason)
    }
    async fn complete(&self, _messages: &[ChatMessage]) -> anyhow::Result<String> {
        anyhow::bail!("{}", self.reason)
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
        let reply = if let Some(rest) = last.split("Propose exactly ").nth(1) {
            let n = rest
                .split_whitespace()
                .next()
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(1)
                .clamp(1, 5);
            let presets = [
                ("Warm Greeting", "Greet your conversation partner naturally"),
                ("Ask Details", "Ask two open-ended follow-up questions"),
                ("Use Target Vocabulary", "Include at least two new words from the topic"),
                ("Clarify & Confirm", "Paraphrase or confirm an important detail"),
                ("Polite Closing", "Summarize the outcome and wrap up politely"),
            ];
            let mut lines: Vec<String> = (0..n)
                .map(|i| {
                    let (t, d) = presets[i % presets.len()];
                    format!("{}. {} — {}", i + 1, t, d)
                })
                .collect();
            lines.push("Hello! Let's start with mission 1 whenever you are ready.".to_string());
            lines.join("\n")
        } else if last.contains("STRICT JSON with keys:") {
            serde_json::json!({
                "summary": "Completed a structured English practice session.",
                "strengths": "Clear sentence structure and polite tone.",
                "weaknesses": "Expand vocabulary variety on follow-up questions.",
                "new_vocabulary": ["order", "delicious"],
                "missions_result": {"1": "achieved"},
                "suggested_next": "Try a medium-difficulty role-play at an airport."
            })
            .to_string()
        } else {
            format!("[stub reply] {}", last.chars().take(120).collect::<String>())
        };
        let chunks: Vec<anyhow::Result<String>> = reply
            .chars()
            .collect::<Vec<_>>()
            .chunks(8)
            .map(|c| Ok(c.iter().collect::<String>()))
            .collect();
        Ok(Box::pin(futures_util::stream::iter(chunks)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn sse_parser_preserves_multiple_events_in_single_chunk() {
        let chunk1: &'static [u8] =
            b"data: {\"choices\":[{\"delta\":{\"role\":\"assistant\",\"content\":\"\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"t\"}}]}\n\n";
        let chunk2: &'static [u8] =
            b"data: {\"choices\":[{\"delta\":{\"content\":\"\xC6\xB0\xC6\xA1ng \"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"th\xC3\xADch\"}}]}\n\ndata: [DONE]\n\n";
        let raw = futures_util::stream::iter(vec![Ok::<_, std::io::Error>(chunk1), Ok(chunk2)]);
        let mut s = sse_byte_stream_to_tokens(raw);
        let mut out = String::new();
        while let Some(tok) = s.next().await {
            out.push_str(&tok.unwrap());
        }
        assert_eq!(out, "tương thích");
    }
}
