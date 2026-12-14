// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe
//! Smoke test (plan §8.1) — runs without Postgres by using stub providers.
//! The DB-backed checks are covered by `cargo run -p autobot -- --phase M1..M6`.

use app_core::chat::{ChatMessage, ChatProvider, StubProvider};
use app_core::models::{Difficulty, EndedReason};
use app_core::session;
use app_core::translate::{MockProvider, TranslationProvider};
use app_core::voice::{StubStt, StubTts, SttProvider, TtsProvider};
use futures_util::StreamExt;

#[tokio::test]
async fn smoke_translate_lookup_and_translate() {
    let p = MockProvider;
    let en = p.lookup_en_en("order").await.unwrap().unwrap();
    assert!(en.result_text.contains("mock"));
    let vi = p.translate("hello", "en", "vi").await.unwrap();
    assert_eq!(vi.direction, "en-vi");
}

#[tokio::test]
async fn smoke_chat_streams_first_token() {
    let p = StubProvider { model: "stub".into() };
    let mut stream = p
        .stream_chat(&[ChatMessage { role: "user".into(), content: "hi".into() }])
        .await
        .unwrap();
    let first = stream.next().await.unwrap().unwrap();
    assert!(!first.is_empty());
}

#[tokio::test]
async fn smoke_voice_stt_tts_roundtrip() {
    let text = StubStt.transcribe(b"wav").await.unwrap();
    assert!(!text.is_empty());
    let audio = StubTts.synthesize("reply").await.unwrap();
    assert!(audio.starts_with(b"RIFF"));
}

#[test]
fn smoke_voice_end_command_and_missions() {
    assert!(session::is_voice_end_command("end session"));
    assert_eq!(Difficulty::Hard.mission_count(), 5);
    assert_eq!(session::resolve_suggested_end(&[]), EndedReason::AiSuggested);
}
