// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Antigravity
//! Voice traits (STT/TTS). Native Windows implementations live here (cfg(windows))
//! using System.Speech; Mistral Voxtral endpoints can be plugged in API mode.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use anyhow::Context;
use async_trait::async_trait;

static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);

#[cfg(windows)]
struct TempFileGuard(std::path::PathBuf);

#[cfg(windows)]
impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

#[cfg(windows)]
fn next_temp_wav(prefix: &str) -> std::path::PathBuf {
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    std::env::temp_dir().join(format!("{prefix}_{}_{}.wav", std::process::id(), seq))
}

#[cfg(windows)]
fn apply_minimal_env(cmd: &mut std::process::Command) {
    cmd.env_clear();
    for var in ["SystemRoot", "TEMP", "TMP", "PATH"] {
        if let Ok(val) = std::env::var(var) {
            cmd.env(var, val);
        }
    }
}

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
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(60))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            http,
            api_key,
            model: model.unwrap_or_else(|| "voxtral-mini-transcribe-realtime".into()),
        }
    }
    pub fn from_env() -> anyhow::Result<Self> {
        let key = std::env::var("MISTRAL_API_KEY")
            .ok()
            .map(|k| k.trim().to_string())
            .filter(|k| !k.is_empty())
            .context("MISTRAL_API_KEY missing")?;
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
        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            anyhow::bail!("voxtral STT HTTP {status}: {body}");
        }
        #[derive(serde::Deserialize)]
        struct Tr {
            text: String,
        }
        let parsed: Tr = resp.json().await.context("bad voxtral response")?;
        Ok(parsed.text)
    }
}

/// Offline Windows TTS via built-in .NET `System.Speech.Synthesis.SpeechSynthesizer`
/// (generates WAV bytes to a temp file without leaking parent secrets).
#[cfg(windows)]
pub struct WindowsPowerShellTts;

#[cfg(windows)]
#[async_trait]
impl TtsProvider for WindowsPowerShellTts {
    fn name(&self) -> &'static str {
        "windows-speech-synthesizer"
    }

    async fn synthesize(&self, text: &str) -> anyhow::Result<Vec<u8>> {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let text = text.trim().to_string();
        anyhow::ensure!(!text.is_empty(), "empty text");
        tokio::task::spawn_blocking(move || {
            let guard = TempFileGuard(next_temp_wav("trans_tts"));
            let out_path = guard.0.to_string_lossy().replace('\'', "''");
            let safe_text = text.replace('\'', "''");
            let script = format!(
                "Add-Type -AssemblyName System.Speech; \
                 $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; \
                 $s.SetOutputToWaveFile('{out_path}'); \
                 $s.Speak('{safe_text}'); \
                 $s.Dispose()"
            );
            let mut cmd = std::process::Command::new("powershell");
            apply_minimal_env(&mut cmd);
            let status = cmd
                .args(["-NoProfile", "-NonInteractive", "-Command", &script])
                .creation_flags(CREATE_NO_WINDOW)
                .status()
                .context("failed to run powershell TTS")?;
            anyhow::ensure!(status.success(), "Windows TTS synthesis failed");
            std::fs::read(&guard.0).context("failed to read synthesized wav")
        })
        .await?
    }
}

/// Offline Windows STT via built-in .NET `System.Speech.Recognition.SpeechRecognitionEngine`.
#[cfg(windows)]
pub struct WindowsPowerShellStt;

#[cfg(windows)]
#[async_trait]
impl SttProvider for WindowsPowerShellStt {
    fn name(&self) -> &'static str {
        "windows-speech-recognizer"
    }

    fn supports_end_grammar(&self) -> bool {
        true
    }

    async fn transcribe(&self, wav: &[u8]) -> anyhow::Result<String> {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        anyhow::ensure!(!wav.is_empty(), "empty audio buffer");
        let wav_vec = wav.to_vec();
        tokio::task::spawn_blocking(move || {
            let guard = TempFileGuard(next_temp_wav("trans_stt"));
            std::fs::write(&guard.0, &wav_vec).context("failed to write temp wav")?;
            let in_path = guard.0.to_string_lossy().replace('\'', "''");
            let script = format!(
                "Add-Type -AssemblyName System.Speech; \
                 $r = New-Object System.Speech.Recognition.SpeechRecognitionEngine; \
                 $c = New-Object System.Speech.Recognition.Choices('end session','stop'); \
                 $gb = New-Object System.Speech.Recognition.GrammarBuilder; \
                 $gb.Append($c); \
                 $r.LoadGrammar((New-Object System.Speech.Recognition.Grammar($gb))); \
                 $r.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar)); \
                 $r.SetInputToWaveFile('{in_path}'); \
                 $res = $r.Recognize(); \
                 $r.Dispose(); \
                 if ($res) {{ Write-Output $res.Text }}"
            );
            let mut cmd = std::process::Command::new("powershell");
            apply_minimal_env(&mut cmd);
            let output = cmd
                .args(["-NoProfile", "-NonInteractive", "-Command", &script])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .context("failed to run powershell STT")?;
            anyhow::ensure!(output.status.success(), "Windows STT recognition failed");
            Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
        })
        .await?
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
