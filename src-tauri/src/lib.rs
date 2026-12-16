// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Antigravity
//! Tauri app wiring: state (db pool, providers, event bus, settings), IPC commands
//! used by the webview frontend, single system-tray icon + menu, and popup capture flow.
//! 1. AppState & env loader — 2. IPC commands — 3. run() with tray, windows & hotkey.

use std::sync::Arc;
use std::time::Duration;

use base64::Engine as _;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, State, WindowEvent};
use tokio::sync::{Mutex, RwLock};

use app_core::chat::{
    ChatProvider, MistralProvider, OllamaProvider, StubProvider, UnavailableProvider,
};
use app_core::events::{EventBus, LocalEventBus};
use app_core::exercise_config::ExerciseConfigView;
use app_core::models::{
    Conversation, DashboardStats, EndedReason, Exercise, IeltsTest, Message, NewVocab, PopupPayload,
    SessionMission, SessionReview, Topic, TopicLink, Vocab, VocabProgress,
};
use app_core::session;
use app_core::translate::{HybridProvider, MockProvider, TranslationProvider, TranslationResult};
use app_core::voice::{SttProvider, StubStt, TtsProvider, VoxtralStt};

const STARTUP_APP_NAME: &str = "TranslationAppV1";

pub struct AppState {
    pub app_handle: AppHandle,
    pub pool: RwLock<Option<sqlx::PgPool>>,
    pub db_error: RwLock<Option<String>>,
    pub events: Arc<LocalEventBus>,
    pub chat: RwLock<Arc<dyn ChatProvider>>,
    pub translate: RwLock<Arc<dyn TranslationProvider>>,
    pub chat_mode: RwLock<String>,
    pub last_popup: Mutex<PopupPayload>,
    pub pending_explain_phrase: Mutex<Option<String>>,
    pub app_session_id: Mutex<Option<i32>>,
}

/// Load `.env` from the current working directory or ancestor directories of the executable.
fn load_env_smart() {
    if dotenvy::dotenv().is_ok() {
        return;
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut dir_opt = exe.parent();
        for _ in 0..5 {
            if let Some(dir) = dir_opt {
                let candidate = dir.join(".env");
                if candidate.is_file() && dotenvy::from_path(&candidate).is_ok() {
                    return;
                }
                dir_opt = dir.parent();
            } else {
                break;
            }
        }
    }
}

/// Build an Arc-wrapped ChatProvider for the given mode and optional model/URL overrides.
fn make_provider(
    mode: &str,
    mistral_model: Option<&str>,
    ollama_url: Option<&str>,
    ollama_model: Option<&str>,
) -> Arc<dyn ChatProvider> {
    match mode {
        "mistral" => {
            if let Ok(key) = std::env::var("MISTRAL_API_KEY") {
                if !key.trim().is_empty() {
                    let model = mistral_model
                        .map(str::to_owned)
                        .or_else(|| std::env::var("MISTRAL_CHAT_MODEL").ok())
                        .unwrap_or_else(|| "mistral-small-latest".into());
                    return Arc::new(MistralProvider::new(key.trim().to_string(), model));
                }
            }
            Arc::new(UnavailableProvider {
                reason: "MISTRAL_API_KEY is not set in .env — switch AI provider to Ollama Local or add your key.".into(),
            })
        }
        "ollama" => {
            let base = ollama_url
                .map(str::to_owned)
                .or_else(|| std::env::var("OLLAMA_BASE_URL").ok())
                .unwrap_or_else(|| "http://127.0.0.1:11434".into());
            let model = ollama_model
                .map(str::to_owned)
                .or_else(|| std::env::var("OLLAMA_CHAT_MODEL").ok())
                .unwrap_or_else(|| "llama3.2".into());
            Arc::new(OllamaProvider::new(base, model))
        }
        _ => Arc::new(StubProvider { model: "stub".into() }),
    }
}

async fn get_pool(state: &AppState) -> Result<sqlx::PgPool, String> {
    if let Some(p) = state.pool.read().await.as_ref() {
        return Ok(p.clone());
    }
    let err = state
        .db_error
        .read()
        .await
        .clone()
        .unwrap_or_else(|| "Database is not connected".into());
    Err(err)
}

fn show_dashboard(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("dashboard") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Capture highlighted text from the active external app BEFORE showing/focusing the popup,
/// then show the popup near the cursor and emit the translation payload.
/// 1. Compute cursor-clamped popup coordinates on the active monitor.
/// 2. Capture selected text from the currently focused external window.
/// 3. Position, show, and focus the popup window.
/// 4. Emit loading state and run concurrent EN-EN + EN->VI translation.
fn trigger_popup_flow(app: &AppHandle) {
    let app_clone = app.clone();
    std::thread::spawn(move || {
        // 1. Cursor position on active monitor
        let (x, y) = capture::get_cursor_popup_position(410, 310);

        // 2. Capture selection BEFORE popup steals focus
        let captured = capture::capture_selected_text_sync().ok();

        // 3. Show & position popup
        if let Some(w) = app_clone.get_webview_window("popup") {
            let _ = w.set_position(PhysicalPosition::new(x, y));
            let _ = w.show();
            let _ = w.set_focus();
        }

        // 4. Emit immediate loading state, then translate concurrently and emit final payload
        tauri::async_runtime::spawn(async move {
            let state = app_clone.state::<AppState>();
            let payload = match captured {
                Some(text) if !text.trim().is_empty() => {
                    let loading = PopupPayload {
                        source_text: text.trim().to_string(),
                        en_en: Some("Looking up…".into()),
                        en_vi: Some("Translating…".into()),
                        ..Default::default()
                    };
                    *state.last_popup.lock().await = loading.clone();
                    let _ = app_clone.emit_to("popup", "popup-data", loading);
                    build_popup_payload(&state, &text).await
                }
                _ => PopupPayload {
                    source_text: String::new(),
                    error: Some("No text selected. Type or paste a word/phrase below.".into()),
                    ..Default::default()
                },
            };
            *state.last_popup.lock().await = payload.clone();
            let _ = app_clone.emit_to("popup", "popup-data", payload);
        });
    });
}

async fn build_popup_payload(state: &AppState, text: &str) -> PopupPayload {
    let trimmed = text.trim().to_string();
    let tr = state.translate.read().await.clone();
    let detected = app_core::translate::detect_lang(&trimmed).to_string();
    let (en_en_res, en_vi_res, vi_en_res) = if detected == "vi" {
        (None, None, tr.translate(&trimmed, "vi", "en").await.ok().map(|r| r.result_text))
    } else {
        let (a, b) = tokio::join!(
            tr.lookup_en_en(&trimmed),
            tr.translate(&trimmed, "en", "vi")
        );
        (a.ok().flatten().map(|r| r.result_text), b.ok().map(|r| r.result_text), None)
    };
    PopupPayload {
        source_text: trimmed,
        en_en: en_en_res,
        en_vi: en_vi_res,
        vi_en: vi_en_res,
        detected_lang: Some(detected),
        pronunciation: None,
        pos: None,
        example_en: None,
        error: None,
    }
}

// --- 2. IPC commands ---

#[tauri::command]
async fn db_status_cmd(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let connected = state.pool.read().await.is_some();
    let error = state.db_error.read().await.clone();
    Ok(serde_json::json!({ "connected": connected, "error": error }))
}

/// Reconnect to Postgres and run pending migrations if DB was offline at launch.
/// 1. Connect using DATABASE_URL (or default localhost:5433).
/// 2. Run sqlx migrations and refresh providers + app_session.
#[tauri::command]
async fn reconnect_db_cmd(state: State<'_, AppState>) -> Result<bool, String> {
    let url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://app:app@127.0.0.1:5433/translation_app".into());
    // 1. Connect
    let pool = app_core::db::connect(Some(&url))
        .await
        .map_err(|e| format!("{e:#}"))?;
    // 2. Migrate and wire state
    app_core::db::run_migrations(&pool)
        .await
        .map_err(|e| format!("{e:#}"))?;
    let settings = app_core::db::get_settings(&pool).await.unwrap_or_default();
    let mode = settings
        .get("chat_mode")
        .and_then(|v| v.as_str())
        .unwrap_or("mistral")
        .to_string();
    let libre = settings
        .get("libretranslate_url")
        .and_then(|v| v.as_str())
        .map(str::to_owned)
        .or_else(|| std::env::var("LIBRETRANSLATE_URL").ok())
        .unwrap_or_else(|| "http://127.0.0.1:5000".into());

    let mut sid_guard = state.app_session_id.lock().await;
    if sid_guard.is_none() {
        *sid_guard = app_core::db::start_app_session(&pool).await.ok();
    }
    drop(sid_guard);

    *state.pool.write().await = Some(pool.clone());
    *state.db_error.write().await = None;
    *state.chat_mode.write().await = mode.clone();
    *state.chat.write().await = make_provider(
        &mode,
        settings.get("mistral_model").and_then(|v| v.as_str()),
        settings.get("ollama_base_url").and_then(|v| v.as_str()),
        settings.get("ollama_model").and_then(|v| v.as_str()),
    );
    *state.translate.write().await = Arc::new(HybridProvider::new(pool, libre, mode == "mistral"));
    Ok(true)
}

#[tauri::command]
async fn set_chat_mode(state: State<'_, AppState>, mode: String) -> Result<String, String> {
    let settings = if let Ok(pool) = get_pool(&state).await {
        app_core::db::get_settings(&pool).await.unwrap_or_default()
    } else {
        Default::default()
    };
    let mistral_model = settings.get("mistral_model").and_then(|v| v.as_str());
    let ollama_url = settings.get("ollama_base_url").and_then(|v| v.as_str());
    let ollama_model = settings.get("ollama_model").and_then(|v| v.as_str());
    let libre_url = settings
        .get("libretranslate_url")
        .and_then(|v| v.as_str())
        .unwrap_or("http://127.0.0.1:5000")
        .to_string();

    let provider = make_provider(&mode, mistral_model, ollama_url, ollama_model);
    let name = provider.name().to_string();
    *state.chat.write().await = provider;
    *state.chat_mode.write().await = mode.clone();

    if let Ok(pool) = get_pool(&state).await {
        let _ = app_core::db::set_setting(&pool, "chat_mode", &serde_json::Value::String(mode.clone())).await;
        *state.translate.write().await = Arc::new(HybridProvider::new(pool, libre_url, mode == "mistral"));
    }
    Ok(name)
}

#[tauri::command]
async fn translate_text(
    state: State<'_, AppState>,
    text: String,
    from: String,
    to: String,
) -> Result<TranslationResult, String> {
    let tr = state.translate.read().await.clone();
    tr.translate(&text, &from, &to).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn lookup_word(
    state: State<'_, AppState>,
    word: String,
) -> Result<Option<TranslationResult>, String> {
    let tr = state.translate.read().await.clone();
    tr.lookup_en_en(&word).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn get_last_popup_cmd(state: State<'_, AppState>) -> Result<PopupPayload, String> {
    Ok(state.last_popup.lock().await.clone())
}

#[tauri::command]
async fn popup_translate_manual(
    state: State<'_, AppState>,
    text: String,
) -> Result<PopupPayload, String> {
    let payload = build_popup_payload(&state, &text).await;
    *state.last_popup.lock().await = payload.clone();
    Ok(payload)
}

#[tauri::command]
async fn popup_translate_selection(state: State<'_, AppState>) -> Result<TranslationResult, String> {
    let text = capture::get_selected_text()
        .await
        .map_err(|e| format!("{e:#}"))?;
    let tr = state.translate.read().await.clone();
    if let Some(r) = tr.lookup_en_en(&text).await.map_err(|e| format!("{e:#}"))? {
        return Ok(r);
    }
    tr.translate(&text, "en", "vi").await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn hide_popup_cmd(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("popup") {
        let _ = w.hide();
    }
    Ok(())
}

/// Save a results screenshot (PNG data URL from html2canvas) under {app_data_dir}/captures/.
/// 1. Strip the `data:image/png;base64,` prefix and base64-decode the payload.
/// 2. Sanitize the filename, create the captures dir, and write `{filename}.png`.
/// 3. Return the full saved path so the frontend can toast it.
#[tauri::command]
async fn save_screenshot_cmd(
    app: AppHandle,
    data_url: String,
    filename: String,
) -> Result<String, String> {
    // 1. Split the data URL and decode the base64 body.
    let b64 = data_url
        .split_once(',')
        .map(|(_, body)| body)
        .ok_or_else(|| "Dữ liệu ảnh không hợp lệ: thiếu phần base64 sau dấu phẩy.".to_string())?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64.trim())
        .map_err(|e| format!("Giải mã base64 thất bại: {e}"))?;
    // 2. Keep the filename filesystem-safe, then ensure the captures dir exists.
    let safe: String = filename
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let safe = if safe.is_empty() { "screenshot".to_string() } else { safe };
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Không lấy được app data dir: {e}"))?
        .join("captures");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Không tạo được thư mục captures: {e}"))?;
    let path = dir.join(format!("{safe}.png"));
    std::fs::write(&path, &bytes).map_err(|e| format!("Không ghi được file ảnh: {e}"))?;
    // 3. Hand the full path back to the webview.
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
async fn open_explain_in_chat_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    phrase: String,
) -> Result<(), String> {
    *state.pending_explain_phrase.lock().await = Some(phrase.clone());
    if let Some(w) = app.get_webview_window("popup") {
        let _ = w.hide();
    }
    show_dashboard(&app);
    let _ = app.emit_to("dashboard", "explain-phrase", serde_json::json!({ "phrase": phrase }));
    Ok(())
}

#[tauri::command]
async fn take_explain_phrase_cmd(state: State<'_, AppState>) -> Result<Option<String>, String> {
    Ok(state.pending_explain_phrase.lock().await.take())
}

/// AI explanation for an exercise/IELTS question: why the given answer is correct or wrong.
/// 1. Build a focused prompt (question + correct answer + user's answer + context).
/// 2. Call the active ChatProvider (Mistral/Ollama) non-streaming.
/// 3. Return the explanation text (Vietnamese, since the app UI is Vietnamese).
#[tauri::command]
async fn ai_explain_answer_cmd(
    state: State<'_, AppState>,
    question: String,
    correct_answer: String,
    user_answer: Option<String>,
    context: Option<String>,
) -> Result<String, String> {
    let provider = state.chat.read().await.clone();
    let user_part = match &user_answer {
        Some(a) if !a.trim().is_empty() => format!("Học viên trả lời: \"{a}\". "),
        _ => "Học viên chưa trả lời. ".to_string(),
    };
    let ctx = context.unwrap_or_default();
    let messages = vec![
        app_core::chat::ChatMessage {
            role: "system".into(),
            content: "Bạn là giáo viên tiếng Anh giải thích ngắn gọn, rõ ràng bằng tiếng Việt. \
                      Trả lời chỉ phần giải thích, không dùng markdown phức tạp, tối đa 4 câu."
                .into(),
        },
        app_core::chat::ChatMessage {
            role: "user".into(),
            content: format!(
                "Câu hỏi: {question}\nĐáp án đúng: {correct_answer}\n{user_part}{ctx}\n\
                 Giải thích tại sao đáp án đúng là \"{correct_answer}\" và (nếu có) sai ở đâu?"
            ),
        },
    ];
    provider
        .complete(&messages)
        .await
        .map_err(|e| format!("{e:#}"))
}

/// AI-generated hint for a hard question (conversation / IELTS reading / listening).
/// 1. Build a prompt asking for a meaning-based hint (not the answer).
/// 2. Call the active ChatProvider non-streaming, return the hint text.
#[tauri::command]
async fn ai_hint_cmd(
    state: State<'_, AppState>,
    question: String,
    context: Option<String>,
    lang: Option<String>,
) -> Result<String, String> {
    let provider = state.chat.read().await.clone();
    let lang = lang.unwrap_or_else(|| "vi".into());
    let lang_instr = if lang == "en" {
        "Reply in English: give a meaning-based hint (what the word/phrase means), NOT the answer."
    } else {
        "Trả lời bằng tiếng Việt: gợi ý theo nghĩa của từ/cụm từ, KHÔNG đưa ra đáp án."
    };
    let ctx = context.unwrap_or_default();
    let messages = vec![
        app_core::chat::ChatMessage {
            role: "system".into(),
            content: format!("Bạn là trợ lý học tập. {lang_instr} Tối đa 2 câu, ngắn gọn."),
        },
        app_core::chat::ChatMessage {
            role: "user".into(),
            content: format!("Câu hỏi: {question}\n{ctx}\nGợi ý:"),
        },
    ];
    provider
        .complete(&messages)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn add_vocab_cmd(state: State<'_, AppState>, v: NewVocab) -> Result<i32, String> {
    let pool = get_pool(&state).await?;
    let id = app_core::db::add_vocab(&pool, &v).await.map_err(|e| format!("{e:#}"))?;
    let _ = state.events.publish("vocab.added", serde_json::json!({"id": id})).await;
    Ok(id)
}

#[tauri::command]
async fn delete_vocab_cmd(state: State<'_, AppState>, vocab_id: i32) -> Result<(), String> {
    let pool = get_pool(&state).await?;
    app_core::db::delete_vocab(&pool, vocab_id).await.map_err(|e| format!("{e:#}"))?;
    let _ = state.events.publish("vocab.deleted", serde_json::json!({"id": vocab_id})).await;
    Ok(())
}

#[tauri::command]
async fn search_vocab_cmd(
    state: State<'_, AppState>,
    q: String,
    topic_id: Option<i32>,
) -> Result<Vec<Vocab>, String> {
    let pool = get_pool(&state).await?;
    app_core::db::search_vocab(&pool, &q, topic_id).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn dashboard_stats_cmd(state: State<'_, AppState>) -> Result<DashboardStats, String> {
    let pool = get_pool(&state).await?;
    app_core::db::dashboard_stats(&pool).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn topics_cmd(state: State<'_, AppState>) -> Result<(Vec<Topic>, Vec<TopicLink>), String> {
    let pool = get_pool(&state).await?;
    let t = app_core::db::list_topics(&pool).await.map_err(|e| format!("{e:#}"))?;
    let l = app_core::db::list_topic_links(&pool).await.map_err(|e| format!("{e:#}"))?;
    Ok((t, l))
}

#[tauri::command]
async fn create_topic_cmd(
    state: State<'_, AppState>,
    name: String,
    parent_id: Option<i32>,
    icon: Option<String>,
    color: Option<String>,
) -> Result<Topic, String> {
    let pool = get_pool(&state).await?;
    let t = app_core::db::create_topic(&pool, &name, parent_id, icon.as_deref(), color.as_deref())
        .await
        .map_err(|e| format!("{e:#}"))?;
    let _ = state.events.publish("topic.created", serde_json::json!({"id": t.id})).await;
    Ok(t)
}

#[tauri::command]
async fn delete_topic_cmd(state: State<'_, AppState>, id: i32) -> Result<(), String> {
    let pool = get_pool(&state).await?;
    app_core::db::delete_topic(&pool, id).await.map_err(|e| format!("{e:#}"))?;
    let _ = state.events.publish("topic.deleted", serde_json::json!({"id": id})).await;
    Ok(())
}

#[tauri::command]
async fn create_topic_link_cmd(
    state: State<'_, AppState>,
    from_topic: i32,
    to_topic: i32,
    relation: String,
) -> Result<TopicLink, String> {
    let pool = get_pool(&state).await?;
    app_core::db::create_topic_link(&pool, from_topic, to_topic, &relation)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn delete_topic_link_cmd(state: State<'_, AppState>, id: i32) -> Result<(), String> {
    let pool = get_pool(&state).await?;
    app_core::db::delete_topic_link(&pool, id).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn exercises_cmd(
    state: State<'_, AppState>,
    topic_id: Option<i32>,
) -> Result<Vec<Exercise>, String> {
    let pool = get_pool(&state).await?;
    app_core::db::list_exercises(&pool, topic_id).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn record_attempt_cmd(
    state: State<'_, AppState>,
    exercise_id: i32,
    score: i32,
    max_score: i32,
    answers: serde_json::Value,
    duration_sec: i32,
) -> Result<i32, String> {
    let pool = get_pool(&state).await?;
    let id = app_core::db::record_attempt(&pool, exercise_id, score, max_score, answers, duration_sec)
        .await
        .map_err(|e| format!("{e:#}"))?;
    let _ = app_core::scheduler::refresh_generation_status(&pool).await;
    let _ = state.events.publish("attempt.recorded", serde_json::json!({"id": id})).await;
    Ok(id)
}

#[tauri::command]
async fn ielts_tests_cmd(
    state: State<'_, AppState>,
    skill: Option<String>,
) -> Result<Vec<IeltsTest>, String> {
    let pool = get_pool(&state).await?;
    app_core::db::list_ielts_tests(&pool, skill.as_deref()).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn chat_start_session(
    state: State<'_, AppState>,
    mode: String,
    difficulty: Option<String>,
    topic: Option<String>,
) -> Result<(Conversation, Vec<SessionMission>), String> {
    let pool = get_pool(&state).await?;
    let d = session::parse_difficulty(difficulty.as_deref());
    let provider = state.chat.read().await.clone();
    session::start_session(&pool, provider.as_ref(), &mode, d, topic.as_deref())
        .await
        .map_err(|e| format!("{e:#}"))
}

/// Send a user chat message, check instant voice-end command first, and stream assistant tokens.
/// 1. Check `is_voice_end_command` before hitting the LLM.
/// 2. Persist user message and load conversation history.
/// 3. Stream completion tokens to the dashboard via `chat-token` without holding state locks across awaits.
#[tauri::command]
async fn chat_send(
    state: State<'_, AppState>,
    conversation_id: i32,
    text: String,
) -> Result<String, String> {
    let pool = get_pool(&state).await?;
    let provider = state.chat.read().await.clone();

    // 1. Voice end-command check before hitting the model (plan §3.2).
    if session::is_voice_end_command(&text) {
        session::end_session(&pool, provider.as_ref(), conversation_id, EndedReason::VoiceCommand)
            .await
            .map_err(|e| format!("{e:#}"))?;
        let _ = state.events.publish("session.ended", serde_json::json!({"id": conversation_id})).await;
        return Ok("__ENDED_BY_VOICE_COMMAND__".into());
    }

    // 2. Persist user message and fetch history.
    app_core::db::add_message(&pool, conversation_id, "user", &text, None)
        .await
        .map_err(|e| format!("{e:#}"))?;
    let history = app_core::db::list_messages(&pool, conversation_id)
        .await
        .map_err(|e| format!("{e:#}"))?;
    let msgs: Vec<app_core::chat::ChatMessage> = history
        .iter()
        .map(|m| app_core::chat::ChatMessage { role: m.role.clone(), content: m.content.clone() })
        .collect();

    // 3. Stream tokens and persist final assistant message.
    let mut stream = provider.stream_chat(&msgs).await.map_err(|e| format!("{e:#}"))?;
    use futures_util::StreamExt;
    let mut full = String::new();
    while let Some(chunk) = stream.next().await {
        let delta = chunk.map_err(|e| format!("{e:#}"))?;
        full.push_str(&delta);
        let _ = state.app_handle.emit("chat-token", serde_json::json!({"conversation_id": conversation_id, "delta": delta}));
    }
    app_core::db::add_message(&pool, conversation_id, "assistant", &full, None)
        .await
        .map_err(|e| format!("{e:#}"))?;
    Ok(full)
}

#[tauri::command]
async fn chat_end_session(
    state: State<'_, AppState>,
    conversation_id: i32,
    reason: String,
) -> Result<(), String> {
    let pool = get_pool(&state).await?;
    let reason = match reason.as_str() {
        "voice_command" => EndedReason::VoiceCommand,
        "all_missions_done" => EndedReason::AllMissionsDone,
        "manual" => EndedReason::Manual,
        _ => EndedReason::AiSuggested,
    };
    let provider = state.chat.read().await.clone();
    session::end_session(&pool, provider.as_ref(), conversation_id, reason)
        .await
        .map_err(|e| format!("{e:#}"))?;
    let _ = state.events.publish("session.ended", serde_json::json!({"id": conversation_id})).await;
    Ok(())
}

#[tauri::command]
async fn chat_history(state: State<'_, AppState>, conversation_id: i32) -> Result<Vec<Message>, String> {
    let pool = get_pool(&state).await?;
    app_core::db::list_messages(&pool, conversation_id).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn chat_missions(
    state: State<'_, AppState>,
    conversation_id: i32,
) -> Result<Vec<SessionMission>, String> {
    let pool = get_pool(&state).await?;
    app_core::db::list_missions(&pool, conversation_id).await.map_err(|e| format!("{e:#}"))
}

/// Update mission status (`pending` | `achieved` | `skipped`) and check if all missions are done.
#[tauri::command]
async fn chat_update_mission_cmd(
    state: State<'_, AppState>,
    conversation_id: i32,
    mission_id: i32,
    status: String,
) -> Result<serde_json::Value, String> {
    let pool = get_pool(&state).await?;
    app_core::db::set_mission_status(&pool, mission_id, &status)
        .await
        .map_err(|e| format!("{e:#}"))?;
    let missions = app_core::db::list_missions(&pool, conversation_id)
        .await
        .map_err(|e| format!("{e:#}"))?;
    let all_done = session::resolve_suggested_end(&missions) == EndedReason::AllMissionsDone;
    Ok(serde_json::json!({ "missions": missions, "all_done": all_done }))
}

/// Transcribe WAV audio bytes from the dashboard microphone recorder.
#[tauri::command]
async fn voice_transcribe_wav_cmd(
    state: State<'_, AppState>,
    wav_bytes: Vec<u8>,
) -> Result<String, String> {
    let mode = state.chat_mode.read().await.clone();
    let provider: Box<dyn SttProvider> = if mode == "mistral" {
        VoxtralStt::from_env()
            .map(|p| Box::new(p) as Box<dyn SttProvider>)
            .unwrap_or_else(|_| {
                #[cfg(windows)]
                {
                    Box::new(app_core::voice::WindowsPowerShellStt)
                }
                #[cfg(not(windows))]
                {
                    Box::new(StubStt)
                }
            })
    } else if mode == "ollama" {
        #[cfg(windows)]
        {
            Box::new(app_core::voice::WindowsPowerShellStt)
        }
        #[cfg(not(windows))]
        {
            Box::new(StubStt)
        }
    } else {
        Box::new(StubStt)
    };
    provider.transcribe(&wav_bytes).await.map_err(|e| format!("{e:#}"))
}

/// Synthesize text into WAV bytes for playback in the webview.
#[tauri::command]
async fn voice_tts_wav_cmd(text: String) -> Result<Vec<u8>, String> {
    #[cfg(windows)]
    {
        let tts = app_core::voice::WindowsPowerShellTts;
        tts.synthesize(&text).await.map_err(|e| format!("{e:#}"))
    }
    #[cfg(not(windows))]
    {
        app_core::voice::StubTts.synthesize(&text).await.map_err(|e| format!("{e:#}"))
    }
}

#[tauri::command]
async fn reviews_cmd(state: State<'_, AppState>) -> Result<Vec<SessionReview>, String> {
    let pool = get_pool(&state).await?;
    app_core::db::list_reviews(&pool).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn get_settings_cmd(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let mut map = if let Ok(pool) = get_pool(&state).await {
        app_core::db::get_settings(&pool).await.unwrap_or_default()
    } else {
        Default::default()
    };
    let startup = tokio::task::spawn_blocking(|| capture::get_run_at_startup(STARTUP_APP_NAME))
        .await
        .unwrap_or(false);
    map.insert("run_at_startup".into(), serde_json::Value::Bool(startup));
    Ok(serde_json::Value::Object(map))
}

/// Save settings into Postgres, reload active providers, re-register popup hotkey, and toggle startup.
/// 1. Validate & re-register popup hotkey BEFORE persisting it if updated.
/// 2. Persist settings into `settings` table.
/// 3. Refresh active `ChatProvider` and `HybridProvider` (respecting `chat_mode`).
/// 4. Apply Windows Run-at-Startup registry setting on a blocking thread.
#[tauri::command]
async fn save_settings_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: serde_json::Map<String, serde_json::Value>,
) -> Result<(), String> {
    let pool = get_pool(&state).await?;

    // 1. Validate & re-register popup hotkey on the main UI thread first.
    if let Some(hk) = settings.get("popup_hotkey").and_then(|v| v.as_str()) {
        let hk_owned = hk.trim().to_string();
        let app2 = app.clone();
        let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
        app.run_on_main_thread(move || {
            let app3 = app2.clone();
            let res = capture::register_popup_hotkey(&hk_owned, move || {
                trigger_popup_flow(&app3);
            })
            .map_err(|e| format!("{e:#}"));
            let _ = tx.send(res);
        })
        .map_err(|e| format!("failed to dispatch hotkey registration: {e}"))?;
        rx.await.map_err(|_| "hotkey registration canceled".to_string())??;
    }

    // 2. Persist settings
    for (k, v) in &settings {
        if k == "run_at_startup" {
            continue;
        }
        app_core::db::set_setting(&pool, k, v)
            .await
            .map_err(|e| format!("{e:#}"))?;
    }

    // 3. Refresh active providers
    let all = app_core::db::get_settings(&pool).await.unwrap_or_default();
    let mode = all.get("chat_mode").and_then(|v| v.as_str()).unwrap_or("mistral").to_string();
    let mistral_model = all.get("mistral_model").and_then(|v| v.as_str());
    let ollama_url = all.get("ollama_base_url").and_then(|v| v.as_str());
    let ollama_model = all.get("ollama_model").and_then(|v| v.as_str());
    let libre_url = all
        .get("libretranslate_url")
        .and_then(|v| v.as_str())
        .unwrap_or("http://127.0.0.1:5000")
        .to_string();

    *state.chat.write().await = make_provider(&mode, mistral_model, ollama_url, ollama_model);
    *state.chat_mode.write().await = mode.clone();
    *state.translate.write().await = Arc::new(HybridProvider::new(pool.clone(), libre_url, mode == "mistral"));

    // 4. Toggle Windows Run-at-Startup off the async worker
    if let Some(enabled) = settings.get("run_at_startup").and_then(|v| v.as_bool()) {
        if let Ok(exe) = std::env::current_exe() {
            let exe_str = exe.to_string_lossy().to_string();
            tokio::task::spawn_blocking(move || {
                capture::set_run_at_startup(STARTUP_APP_NAME, &exe_str, enabled)
            })
            .await
            .map_err(|e| format!("startup task panicked: {e}"))?
            .map_err(|e| format!("{e:#}"))?;
        }
    }

    Ok(())
}

// --- Exercise engine v2 commands ---

#[tauri::command]
async fn get_vocab_progress_cmd(state: State<'_, AppState>, vocab_id: i32) -> Result<VocabProgress, String> {
    let pool = get_pool(&state).await?;
    app_core::vocab_progress::get_vocab_progress(&pool, vocab_id)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn get_all_vocab_progress_cmd(state: State<'_, AppState>) -> Result<Vec<VocabProgress>, String> {
    let pool = get_pool(&state).await?;
    app_core::vocab_progress::get_all_vocab_progress(&pool)
        .await
        .map_err(|e| format!("{e:#}"))
}

/// Record one answer per word and apply the SM-2-like points/level transitions.
#[tauri::command]
async fn record_answer_cmd(
    state: State<'_, AppState>,
    vocab_id: i32,
    correct: bool,
) -> Result<VocabProgress, String> {
    let pool = get_pool(&state).await?;
    app_core::vocab_progress::record_answer(&pool, vocab_id, correct)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn get_pending_generations_cmd(
    state: State<'_, AppState>,
) -> Result<Vec<app_core::models::ExerciseGeneration>, String> {
    let pool = get_pool(&state).await?;
    app_core::scheduler::list_pending_generations(&pool)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn get_exercise_config_cmd(state: State<'_, AppState>) -> Result<ExerciseConfigView, String> {
    let pool = get_pool(&state).await?;
    app_core::exercise_config::get_exercise_config(&pool)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn set_exercise_config_cmd(
    state: State<'_, AppState>,
    key: String,
    value: serde_json::Value,
) -> Result<(), String> {
    let pool = get_pool(&state).await?;
    app_core::exercise_config::set_exercise_config(&pool, &key, &value)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn get_ielts_config_cmd(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let band = if let Ok(pool) = get_pool(&state).await {
        app_core::exercise_config::get_ielts_band(&pool).await.unwrap_or(7.0)
    } else {
        7.0
    };
    Ok(serde_json::json!({ "band_target": band, "min": 5.0, "max": 8.0 }))
}

#[tauri::command]
async fn set_ielts_config_cmd(state: State<'_, AppState>, band_target: f64) -> Result<f64, String> {
    let pool = get_pool(&state).await?;
    app_core::exercise_config::set_ielts_band(&pool, band_target)
        .await
        .map_err(|e| format!("{e:#}"))
}

/// Immediately generate one batch of exercises using the active ChatProvider and saved config.
#[tauri::command]
async fn gen_exercises_now_cmd(state: State<'_, AppState>) -> Result<i32, String> {
    let pool = get_pool(&state).await?;
    let cfg = app_core::exercise_config::get_exercise_config(&pool)
        .await
        .map_err(|e| format!("{e:#}"))?;
    let provider = state.chat.read().await.clone();
    app_core::exercise_gen::gen_exercises_batch(
        &pool,
        provider.as_ref(),
        cfg.batch_size as i32,
        cfg.level as i32,
        cfg.band_target,
    )
    .await
    .map_err(|e| format!("{e:#}"))
}

/// Generate a full IELTS test (reading: 3 passages/40 questions; listening: 4 sections/40 questions).
#[tauri::command]
async fn gen_ielts_test_cmd(
    state: State<'_, AppState>,
    skill: String,
    band_target: f64,
) -> Result<IeltsTest, String> {
    let pool = get_pool(&state).await?;
    let provider = state.chat.read().await.clone();
    app_core::exercise_gen::gen_ielts_test(&pool, provider.as_ref(), &skill, band_target)
        .await
        .map_err(|e| format!("{e:#}"))
}

// --- 3. run(): single-instance guard, synchronous AppState, tray, windows & hotkey ---

pub fn run() {
    if !capture::acquire_single_instance_guard() {
        return;
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .on_window_event(|window, event| {
            // Keep app running in background tray when closing Dashboard or Popup.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "dashboard" || window.label() == "popup" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(|app: &mut tauri::App| -> Result<(), Box<dyn std::error::Error>> {
            load_env_smart();
            let app_handle = app.handle().clone();

            // 1. Connect to Postgres & run migrations synchronously so AppState is ready before UI loads.
            let db_url = std::env::var("DATABASE_URL")
                .unwrap_or_else(|_| "postgres://app:app@127.0.0.1:5433/translation_app".into());

            let (pool_opt, db_err_opt, settings, session_id) = tauri::async_runtime::block_on(async {
                match app_core::db::connect(Some(&db_url)).await {
                    Ok(pool) => match app_core::db::run_migrations(&pool).await {
                        Ok(()) => {
                            let s = app_core::db::get_settings(&pool).await.unwrap_or_default();
                            let sid = app_core::db::start_app_session(&pool).await.ok();
                            (Some(pool), None, s, sid)
                        }
                        Err(e) => (None, Some(format!("Migrations failed: {e:#}")), Default::default(), None),
                    },
                    Err(e) => (None, Some(format!("Database unreachable: {e:#}")), Default::default(), None),
                }
            });

            let events = Arc::new(LocalEventBus::new(pool_opt.clone()));
            let mode = settings
                .get("chat_mode")
                .and_then(|v| v.as_str())
                .map(str::to_owned)
                .or_else(|| std::env::var("CHAT_MODE").ok())
                .unwrap_or_else(|| "mistral".into());
            let mistral_model = settings.get("mistral_model").and_then(|v| v.as_str());
            let ollama_url = settings.get("ollama_base_url").and_then(|v| v.as_str());
            let ollama_model = settings.get("ollama_model").and_then(|v| v.as_str());
            let libre_url = settings
                .get("libretranslate_url")
                .and_then(|v| v.as_str())
                .map(str::to_owned)
                .or_else(|| std::env::var("LIBRETRANSLATE_URL").ok())
                .unwrap_or_else(|| "http://127.0.0.1:5000".into());

            let chat = make_provider(&mode, mistral_model, ollama_url, ollama_model);
            let translate: Arc<dyn TranslationProvider> = match &pool_opt {
                Some(pool) => Arc::new(HybridProvider::new(pool.clone(), libre_url, mode == "mistral")),
                None => Arc::new(MockProvider),
            };

            let state = AppState {
                app_handle: app_handle.clone(),
                pool: RwLock::new(pool_opt),
                db_error: RwLock::new(db_err_opt),
                events: events.clone(),
                chat: RwLock::new(chat),
                translate: RwLock::new(translate),
                chat_mode: RwLock::new(mode),
                last_popup: Mutex::new(PopupPayload::default()),
                pending_explain_phrase: Mutex::new(None),
                app_session_id: Mutex::new(session_id),
            };
            app_handle.manage(state);

            // 2. Single System Tray Icon with right-click menu.
            #[cfg(desktop)]
            {
                use tauri::menu::{Menu, MenuItemBuilder, PredefinedMenuItem};
                use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

                let open = MenuItemBuilder::with_id("open", "Open Dashboard").build(app)?;
                let popup_item = MenuItemBuilder::with_id("popup", "Quick Translate (Ctrl+Shift+D)").build(app)?;
                let sep = PredefinedMenuItem::separator(app)?;
                let quit = MenuItemBuilder::with_id("quit", "Quit Translation App").build(app)?;
                let menu = Menu::with_items(app, &[&open, &popup_item, &sep, &quit])?;

                let mut tray_builder = TrayIconBuilder::with_id("main")
                    .tooltip("Translation App — Right-click to Quit")
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .show_menu_on_right_click(true)
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            show_dashboard(tray.app_handle());
                        }
                    })
                    .on_menu_event(|app, event| match event.id().as_ref() {
                        "open" => show_dashboard(app),
                        "popup" => trigger_popup_flow(app),
                        "quit" => {
                            let app_quit = app.clone();
                            tauri::async_runtime::spawn(async move {
                                let st = app_quit.state::<AppState>();
                                if let (Some(pool), Some(sid)) =
                                    (st.pool.read().await.clone(), *st.app_session_id.lock().await)
                                {
                                    let _ = tokio::time::timeout(
                                        Duration::from_millis(300),
                                        app_core::db::finish_app_session(&pool, sid),
                                    )
                                    .await;
                                }
                                app_quit.exit(0);
                            });
                        }
                        _ => {}
                    });

                if let Some(icon) = app.default_window_icon().cloned() {
                    tray_builder = tray_builder.icon(icon);
                }
                let _tray = tray_builder.build(app)?;
            }

            // 3. Register global popup hotkey on the main Win32 UI thread.
            #[cfg(windows)]
            {
                let hk = settings
                    .get("popup_hotkey")
                    .and_then(|v| v.as_str())
                    .map(str::to_owned)
                    .or_else(|| std::env::var("POPUP_HOTKEY").ok())
                    .unwrap_or_else(|| "ctrl+shift+d".into());
                let app2 = app_handle.clone();
                if let Err(e) = capture::register_popup_hotkey(&hk, move || {
                    trigger_popup_flow(&app2);
                }) {
                    eprintln!("failed to register popup hotkey '{hk}': {e:#}");
                }
            }

            // 4. Bridge internal EventBus -> Tauri webview events (skip lagged bursts without dying).
            let mut rx = events.subscribe();
            let app_ev = app_handle.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    match rx.recv().await {
                        Ok(ev) => {
                            let _ = app_ev.emit(
                                "app-event",
                                serde_json::json!({ "kind": ev.kind, "payload": ev.payload }),
                            );
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    }
                }
            });

            // 5. Usage time ticker: increments active_sec by 30s only when a window is visible.
            let app_tick = app_handle.clone();
            tauri::async_runtime::spawn(async move {
                let mut interval = tokio::time::interval(Duration::from_secs(30));
                interval.tick().await;
                loop {
                    interval.tick().await;
                    let visible = app_tick
                        .get_webview_window("dashboard")
                        .and_then(|w| w.is_visible().ok())
                        .unwrap_or(false)
                        || app_tick
                            .get_webview_window("popup")
                            .and_then(|w| w.is_visible().ok())
                            .unwrap_or(false);
                    if !visible {
                        continue;
                    }
                    let st = app_tick.state::<AppState>();
                    if let (Some(pool), Some(sid)) =
                        (st.pool.read().await.clone(), *st.app_session_id.lock().await)
                    {
                        let _ = app_core::db::increment_app_session_active(&pool, sid, 30).await;
                    }
                }
            });

            // 6. Exercise engine scheduler (skip t=0 startup tick).
            let app_sched = app_handle.clone();
            tauri::async_runtime::spawn(async move {
                let mut interval = tokio::time::interval(Duration::from_secs(60));
                interval.tick().await;
                loop {
                    interval.tick().await;
                    let st = app_sched.state::<AppState>();
                    if let Some(pool) = st.pool.read().await.clone() {
                        let provider = st.chat.read().await.clone();
                        if let Err(e) = app_core::scheduler::tick_once(&pool, provider.as_ref()).await {
                            eprintln!("exercise scheduler tick failed: {e:#}");
                        }
                    }
                }
            });

            // 7. Hourly notification when 2+ generated batches remain incomplete (skip t=0 startup tick).
            let app_notif = app_handle.clone();
            tauri::async_runtime::spawn(async move {
                let mut interval = tokio::time::interval(Duration::from_secs(3600));
                interval.tick().await;
                loop {
                    interval.tick().await;
                    let st = app_notif.state::<AppState>();
                    if let Some(pool) = st.pool.read().await.clone() {
                        match app_core::scheduler::pending_incomplete_generations(&pool).await {
                            Ok(n) if n >= 2 => {
                                let _ = notify_rust::Notification::new()
                                    .summary("Translation App — exercises waiting")
                                    .body(&format!(
                                        "{n} generated exercise batches are still incomplete. Open the dashboard to practice."
                                    ))
                                    .show();
                            }
                            Ok(_) => {}
                            Err(e) => eprintln!("pending-batch notification check failed: {e:#}"),
                        }
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            db_status_cmd,
            reconnect_db_cmd,
            set_chat_mode,
            translate_text,
            lookup_word,
            get_last_popup_cmd,
            popup_translate_manual,
            popup_translate_selection,
            hide_popup_cmd,
            open_explain_in_chat_cmd,
            take_explain_phrase_cmd,
            ai_explain_answer_cmd,
            ai_hint_cmd,
            add_vocab_cmd,
            delete_vocab_cmd,
            search_vocab_cmd,
            dashboard_stats_cmd,
            topics_cmd,
            create_topic_cmd,
            delete_topic_cmd,
            create_topic_link_cmd,
            delete_topic_link_cmd,
            exercises_cmd,
            record_attempt_cmd,
            ielts_tests_cmd,
            chat_start_session,
            chat_send,
            chat_end_session,
            chat_history,
            chat_missions,
            chat_update_mission_cmd,
            voice_transcribe_wav_cmd,
            voice_tts_wav_cmd,
            reviews_cmd,
            get_settings_cmd,
            save_settings_cmd,
            get_vocab_progress_cmd,
            get_all_vocab_progress_cmd,
            get_pending_generations_cmd,
            record_answer_cmd,
            get_exercise_config_cmd,
            set_exercise_config_cmd,
            get_ielts_config_cmd,
            set_ielts_config_cmd,
            gen_exercises_now_cmd,
            gen_ielts_test_cmd,
            save_screenshot_cmd,
        ])
        .run(tauri::generate_context!())
        .expect("error while running translation-app");
}
