// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Mistral Vibe
//! Core library of translation-app-customize (v1.0).
//!
//! Cross-platform business logic: DB access, translation providers,
//! chat providers (Mistral API / Ollama), voice STT/TTS traits,
//! session/mission lifecycle, and the in-process event bus.
//! Windows-only glue (text capture, native STT/TTS) lives in `crates/capture`.

pub mod chat;
pub mod db;
pub mod events;
pub mod exercise_config;
pub mod exercise_gen;
pub mod models;
pub mod scheduler;
pub mod session;
pub mod translate;
pub mod vocab_progress;
pub mod voice;

pub use events::{EventBus, LocalEventBus};
