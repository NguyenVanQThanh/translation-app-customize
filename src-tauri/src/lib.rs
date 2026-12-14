// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe
//! Tauri app wiring: state (db pool, providers, event bus), IPC commands used by
//! the webview frontend, tray menu, and the popup window flow.
//! 1. AppState — 2. commands — 3. run() with tray + windows.

use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Mutex;

use app_core::chat::{ChatProvider, MistralProvider, OllamaProvider, StubProvider};
use app_core::events::{EventBus, LocalEventBus};
use app_core::models::*;
use app_core::models::{Difficulty, EndedReason};
use app_core::session;
use app_core::translate::{HybridProvider, MockProvider, TranslationProvider};

pub struct AppState {
    pub app_handle: AppHandle,
    pub pool: sqlx::PgPool,
    pub events: Arc<LocalEventBus>,
    pub chat: Arc<Mutex<Box<dyn ChatProvider>>>,
    pub translate: Box<dyn TranslationProvider>,
    pub chat_mode: Arc<Mutex<String>>, // "mistral" | "ollama" | "stub"
}

/// Swap the chat provider at runtime (the UI mode toggle calls this).
async fn make_provider(mode: &str) -> Box<dyn ChatProvider> {
    match mode {
        "mistral" => MistralProvider::from_env().map(|p| Box::new(p) as Box<dyn ChatProvider>).unwrap_or_else(|_| {
            eprintln!("MISTRAL_API_KEY missing; falling back to stub");
            Box::new(StubProvider { model: "stub".into() })
        }),
        "ollama" => Box::new(OllamaProvider::from_env()),
        _ => Box::new(StubProvider { model: "stub".into() }),
    }
}

// --- 2. IPC commands (called from the webview via @tauri-apps/api core.invoke) ---

#[tauri::command]
async fn set_chat_mode(state: State<'_, AppState>, mode: String) -> Result<String, String> {
    let provider = make_provider(&mode).await;
    let name = provider.name().to_string();
    *state.chat.lock().await = provider;
    *state.chat_mode.lock().await = mode.clone();
    Ok(name)
}

#[tauri::command]
async fn translate_text(state: State<'_, AppState>, text: String, from: String, to: String) -> Result<app_core::translate::TranslationResult, String> {
    state.translate.translate(&text, &from, &to).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn lookup_word(state: State<'_, AppState>, word: String) -> Result<Option<app_core::translate::TranslationResult>, String> {
    state.translate.lookup_en_en(&word).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn add_vocab_cmd(state: State<'_, AppState>, v: NewVocab) -> Result<i32, String> {
    let id = app_core::db::add_vocab(&state.pool, &v).await.map_err(|e| format!("{e:#}"))?;
    let _ = state.events.publish("vocab.added", serde_json::json!({"id": id})).await;
    Ok(id)
}

#[tauri::command]
async fn search_vocab_cmd(state: State<'_, AppState>, q: String, topic_id: Option<i32>) -> Result<Vec<Vocab>, String> {
    app_core::db::search_vocab(&state.pool, &q, topic_id).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn dashboard_stats_cmd(state: State<'_, AppState>) -> Result<DashboardStats, String> {
    app_core::db::dashboard_stats(&state.pool).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn topics_cmd(state: State<'_, AppState>) -> Result<(Vec<Topic>, Vec<TopicLink>), String> {
    let t = app_core::db::list_topics(&state.pool).await.map_err(|e| format!("{e:#}"))?;
    let l = app_core::db::list_topic_links(&state.pool).await.map_err(|e| format!("{e:#}"))?;
    Ok((t, l))
}

#[tauri::command]
async fn exercises_cmd(state: State<'_, AppState>, topic_id: Option<i32>) -> Result<Vec<Exercise>, String> {
    app_core::db::list_exercises(&state.pool, topic_id).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn record_attempt_cmd(state: State<'_, AppState>, exercise_id: i32, score: i32, max_score: i32, answers: serde_json::Value, duration_sec: i32) -> Result<i32, String> {
    app_core::db::record_attempt(&state.pool, exercise_id, score, max_score, answers, duration_sec).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn ielts_tests_cmd(state: State<'_, AppState>, skill: Option<String>) -> Result<Vec<IeltsTest>, String> {
    app_core::db::list_ielts_tests(&state.pool, skill.as_deref()).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn chat_start_session(state: State<'_, AppState>, mode: String, difficulty: Option<String>, topic: Option<String>) -> Result<(Conversation, Vec<SessionMission>), String> {
    let d = session::parse_difficulty(difficulty.as_deref());
    let provider = state.chat.lock().await;
    session::start_session(&state.pool, provider.as_ref(), &mode, d, topic.as_deref()).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn chat_send(state: State<'_, AppState>, conversation_id: i32, text: String) -> Result<String, String> {
    // Voice end-command is checked before hitting the model (plan §3.2).
    if session::is_voice_end_command(&text) {
        let provider = state.chat.lock().await;
        session::end_session(&state.pool, provider.as_ref(), conversation_id, EndedReason::VoiceCommand).await.map_err(|e| format!("{e:#}"))?;
        return Ok("__ENDED_BY_VOICE_COMMAND__".into());
    }
    let provider = state.chat.lock().await;
    app_core::db::add_message(&state.pool, conversation_id, "user", &text, None).await.map_err(|e| format!("{e:#}"))?;
    let history = app_core::db::list_messages(&state.pool, conversation_id).await.map_err(|e| format!("{e:#}"))?;
    let msgs: Vec<app_core::chat::ChatMessage> = history.iter().map(|m| app_core::chat::ChatMessage { role: m.role.clone(), content: m.content.clone() }).collect();
    let mut stream = provider.stream_chat(&msgs).await.map_err(|e| format!("{e:#}"))?;
    drop(provider);
    use futures_util::StreamExt;
    let mut full = String::new();
    while let Some(chunk) = stream.next().await {
        let delta = chunk.map_err(|e| format!("{e:#}"))?;
        full.push_str(&delta);
        let _ = state.app_handle.emit("chat-token", serde_json::json!({"conversation_id": conversation_id, "delta": delta}));
    }
    app_core::db::add_message(&state.pool, conversation_id, "assistant", &full, None).await.map_err(|e| format!("{e:#}"))?;
    Ok(full)
}

#[tauri::command]
async fn chat_end_session(state: State<'_, AppState>, conversation_id: i32, reason: String) -> Result<(), String> {
    let reason = match reason.as_str() {
        "voice_command" => EndedReason::VoiceCommand,
        "all_missions_done" => EndedReason::AllMissionsDone,
        "manual" => EndedReason::Manual,
        _ => EndedReason::AiSuggested,
    };
    let provider = state.chat.lock().await;
    session::end_session(&state.pool, provider.as_ref(), conversation_id, reason).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn chat_history(state: State<'_, AppState>, conversation_id: i32) -> Result<Vec<Message>, String> {
    app_core::db::list_messages(&state.pool, conversation_id).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn chat_missions(state: State<'_, AppState>, conversation_id: i32) -> Result<Vec<SessionMission>, String> {
    app_core::db::list_missions(&state.pool, conversation_id).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn reviews_cmd(state: State<'_, AppState>) -> Result<Vec<SessionReview>, String> {
    app_core::db::list_reviews(&state.pool).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn popup_translate_selection(app: AppHandle, state: State<'_, AppState>) -> Result<app_core::translate::TranslationResult, String> {
    #[cfg(windows)]
    {
        let text = capture::get_selected_text().await.map_err(|e| format!("{e:#}"))?;
        let r = state.translate.lookup_en_en(&text).await.map_err(|e| format!("{e:#}"))?;
        if let Some(r) = r {
            return Ok(r);
        }
        state.translate.translate(&text, "en", "vi").await.map_err(|e| format!("{e:#}"))
    }
    #[cfg(not(windows))]
    {
        let _ = (app, state);
        Err("capture is Windows-only".into())
    }
}

// --- 3. run(): build state, register commands, tray menu, popup hotkey ---

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app: &mut tauri::App| -> Result<(), Box<dyn std::error::Error>> {
            let app_handle = app.handle().clone();

            // Tray menu: open dashboard / quit (created synchronously, before the async init).
            #[cfg(desktop)]
            {
                use tauri::menu::{Menu, MenuItemBuilder};
                let open = MenuItemBuilder::with_id("open", "Open Dashboard").build(app)?;
                let quit = MenuItemBuilder::with_id("quit", "Quit").build(app)?;
                let menu = Menu::with_items(app, &[&open, &quit])?;
                let _tray = tauri::tray::TrayIconBuilder::new()
                    .menu(&menu)
                    .on_menu_event(move |app, event| match event.id().as_ref() {
                        "open" => {
                            if let Some(w) = app.get_webview_window("dashboard") {
                                let _ = w.show();
                                let _ = w.set_focus();
                            }
                        }
                        "quit" => app.exit(0),
                        _ => {}
                    })
                    .build(app)?;
            }

            tauri::async_runtime::spawn(async move {
                dotenvy::dotenv().ok();
                let pool = app_core::db::connect(None).await.expect("DATABASE_URL required");
                app_core::db::run_migrations(&pool).await.expect("migrations failed");
                let events = Arc::new(LocalEventBus::new(Some(pool.clone())));
                let mode = std::env::var("CHAT_MODE").unwrap_or_else(|_| "mistral".into());
                let chat: Box<dyn ChatProvider> = make_provider(&mode).await;
                let translate: Box<dyn TranslationProvider> = match std::env::var("LIBRETRANSLATE_URL") {
                    Ok(url) => Box::new(HybridProvider::new(pool.clone(), url)),
                    Err(_) => Box::new(MockProvider),
                };
                let state = AppState {
                    app_handle: app_handle.clone(),
                    pool,
                    events,
                    chat: Arc::new(Mutex::new(chat)),
                    translate,
                    chat_mode: Arc::new(Mutex::new(mode)),
                };
                app_handle.manage(state);

                // Global popup hotkey (Windows only).
                #[cfg(windows)]
                {
                    let hk = std::env::var("POPUP_HOTKEY").unwrap_or_else(|_| "ctrl+shift+d".into());
                    let app2 = app_handle.clone();
                    capture::register_popup_hotkey(&hk, move || {
                        if let Some(w) = app2.get_webview_window("popup") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    })
                    .ok();
                }
                Ok::<(), Box<dyn std::error::Error + Send + Sync>>(())
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            set_chat_mode,
            translate_text,
            lookup_word,
            add_vocab_cmd,
            search_vocab_cmd,
            dashboard_stats_cmd,
            topics_cmd,
            exercises_cmd,
            record_attempt_cmd,
            ielts_tests_cmd,
            chat_start_session,
            chat_send,
            chat_end_session,
            chat_history,
            chat_missions,
            reviews_cmd,
            popup_translate_selection,
        ])
        .run(tauri::generate_context!())
        .expect("error while running translation-app");
}
