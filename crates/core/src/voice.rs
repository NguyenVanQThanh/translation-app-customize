// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe
//! Voice traits (STT/TTS). Native Windows implementations live in `crates/capture`
//! (cfg(windows)); Mistral Voxtral endpoints can be plugged in API mode.
//! Here we define the traits + an offline stub so core compiles and tests anywhere.

use anyhow::Context;
use async_trait::async_trait;

#[async_trait]
pub trait SttProvider: Send + Sync {
    fn name(&self) -> &'static str;
    /// Transcribe an audio buffer (wav bytes) to text.
    async fn transcribe(&self, wav: &[u8]) -> anyhow::Result<String>;
    /// Whether this provider recognizes the end-session voice commands itself.
    fn supports_end_grammar(&self) -> bool {
        false
    }
}

#[async_trait]
pub trait TtsProvider: Send + Sync {
    fn name(&self) -> &'static str;
    /// Synthesize `text` to a playable audio buffer (wav/mp3 bytes).
    async fn synthesize(&self, text: &str) -> anyhow::Result<Vec<u8>>;
}

/// Offline stubs for smoke tests / CI.
pub struct StubStt;
pub struct StubTts;

#[async_trait]
impl SttProvider for StubStt {
    fn name(&self) -> &'static str {
        "stub-stt"
    }
    async fn transcribe(&self, wav: &[u8]) -> anyhow::Result<String> {
        anyhow::ensure!(!wav.is_empty(), "empty audio buffer");
        Ok("hello this is a stub transcription".into())
    }
}

#[async_trait]
impl TtsProvider for StubTts {
    fn name(&self) -> &'static str {
        "stub-tts"
    }
    async fn synthesize(&self, text: &str) -> anyhow::Result<Vec<u8>> {
        anyhow::ensure!(!text.is_empty(), "empty text");
        // Minimal WAV header so downstream players see a valid file.
        let mut wav = b"RIFF".to_vec();
        wav.extend_from_slice(&36u32.to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        Ok(wav)
    }
}

/// Mistral Voxtral Transcribe Realtime client (API mode, ~$0.008/min audio).
pub struct VoxtralStt {
    http: reqwest::Client,
    api_key: String,
    model: String,
}

impl VoxtralStt {
    pub fn new(api_key: String, model: Option<String>) -> Self {
        Self {
            http: reqwest::Client::new(),
            api_key,
            model: model.unwrap_or_else(|| "voxtral-mini-transcribe-realtime".into()),
        }
    }
    pub fn from_env() -> anyhow::Result<Self> {
        let key = std::env::var("MISTRAL_API_KEY").context("MISTRAL_API_KEY missing")?;
        Ok(Self::new(key, None))
    }
}

#[async_trait]
impl SttProvider for VoxtralStt {
    fn name(&self) -> &'static str {
        "voxtral"
    }
    async fn transcribe(&self, wav: &[u8]) -> anyhow::Result<String> {
        let part = reqwest::multipart::Part::bytes(wav.to_vec())
            .file_name("audio.wav")
            .mime_str("audio/wav")?;
        let form = reqwest::multipart::Form::new()
            .text("model", self.model.clone())
            .part("file", part);
        let resp = self
            .http
            .post("https://api.mistral.ai/v1/audio/transcriptions")
            .header("Authorization", format!("Bearer {}", self.api_key))
            .multipart(form)
            .send()
            .await
            .context("voxtral request failed")?;
        #[derive(serde::Deserialize)]
        struct Tr {
            text: String,
        }
        let parsed: Tr = resp.json().await.context("bad voxtral response")?;
        Ok(parsed.text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn stub_stt_tts_roundtrip() {
        let stt = StubStt;
        let tts = StubTts;
        let text = stt.transcribe(b"fake-wav").await.unwrap();
        assert!(text.contains("stub"));
        let audio = tts.synthesize("reply").await.unwrap();
        assert!(audio.starts_with(b"RIFF"));
    }
}
