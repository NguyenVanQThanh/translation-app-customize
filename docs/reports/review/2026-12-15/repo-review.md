# Code review - translation-app-customize

Date: 2026-12-15. Scope: entire repo at D:/Code/translation-app-customize (local Windows Tauri v2 + Rust workspace + Postgres translation/vocabulary desktop app) — 8 review lenses plus an adversarial verification pass; 79 raw findings, 77 confirmed, 2 partially confirmed, 0 refuted.

## Verdict

Not shippable as a trustworthy local v1.0 yet. The layering and fundamentals are sound, but the dominant risk is silent failure: errors are swallowed and then persisted or acted on as success — blank AI reviews reported to the user as "saved", stub replies streamed as model output, the previous clipboard translated as the "selection", and a migration that deletes user rows. On top of that, every network and capture path can hang or fail invisibly (timeout-free HTTP under a held mutex, unbounded SendMessage, a hotkey that dies without a trace), and captured text can egress to Mistral or arbitrary URLs even in the documented "offline" mode. What is surprisingly solid: the core crate is panic-free outside tests with fully parameterized SQL, dashboard escaping is disciplined, Mistral key hygiene is correct, schema timezone handling is consistent, and the Vite/CSP build wiring is right — the defects concentrate in lifecycle and error-handling glue, not in the fundamentals. Roughly fourteen high-severity root causes, once fixed, make this a credible v1.0; the test/CI layer must be rebuilt around real providers before its green badges mean anything.

## Top risks

| Rank | Severity | Finding | Where |
|---|---|---|---|
| 1 | high | Migration 0003 silently deletes user vocab rows and their topic links | migrations/0003_v1_fixes.sql:5-8 |
| 2 | high | Clipboard fallback returns the previous clipboard as the "selection" and destroys non-text clipboard contents | crates/capture/src/lib.rs:127-161 |
| 3 | high | Captured text egresses to api.mistral.ai (even in Ollama mode) or to unvalidated user URLs | crates/core/src/translate.rs:181,259; src-tauri/src/lib.rs:636-642 |
| 4 | high | Timeout-free AI HTTP with the chat mutex held across calls wedges chat and Settings Save until restart | crates/core/src/chat.rs:226-229; src-tauri/src/lib.rs:471-473 |
| 5 | high | Provider failures fabricated as success: all-NULL review persisted and reported "saved", stub replies shown as AI output | crates/core/src/session.rs:192-207; src-tauri/src/lib.rs:76 |
| 6 | high | Hotkey silently dies: re-registration failure drops the manager, a callback panic kills the only receiver thread | crates/capture/src/lib.rs:197-224; src-tauri/src/lib.rs:648-653 |
| 7 | high | Voice end-command suffix match ends sessions on ordinary speech ("the bus stop"); typed text is lost | crates/core/src/session.rs:19-22; src-tauri/src/lib.rs:449-455 |
| 8 | high | Smoke/CI/report scripts can never fail — GREEN with the DB down and all phases RED | scripts/smoke-test.ps1:10-31; scripts/ci-verify.sh:6-18; scripts/gen-e2e-report.ps1:14-35 |

## Findings

#### Critical

None.

#### High

### 1. Voice end-command is a suffix match, so ordinary speech ends the session
**Where:** crates/core/src/session.rs:19-22; gate also applied to typed chat at src-tauri/src/lib.rs:449 with early return at :455 (skips add_message at :459); existing test session.rs:232 only covers "stop by the shop"
Evidence: session.rs:21 — `VOICE_END_COMMANDS.iter().any(|c| t == *c || t.ends_with(c))`
Why it matters: any utterance whose final token is "stop" / "end session" / "tạm biệt" / "kết thúc" matches ("the bus stop", "I can't stop"); typing "I can't stop" ends the session and the text is never persisted.
Fix: normalize, strip trailing punctuation, and require equality against the command set; drop `ends_with` (at most a narrow allow-list such as "ok, end session").

### 2. All AI providers use timeout-free reqwest clients, and the chat mutex is held across the calls
**Where:** crates/core/src/chat.rs:226,229,274,277 plus per-call clients at crates/core/src/translate.rs:184,262 and crates/core/src/voice.rs:67; mutex held across stream_chat/complete at src-tauri/src/lib.rs:471-473, 430-433, 450-451, 501-504 and the settings swap at :640; popup awaits with no outer timeout at lib.rs:166-169; SSE loops chat.rs:31,114 have no idle deadline (only HybridProvider's LibreTranslate client has a 3 s timeout, translate.rs:41-44)
Evidence: chat.rs:226 — `Ok(Self { http: reqwest::Client::new(), api_key, model })`
Why it matters: one stalled Mistral/Ollama connection wedges every later chat_send / chat_start_session / chat_end_session and the Settings Save button (same lock) until restart; the popup can sit on "Looking up..." forever.
Fix: one shared client per provider with connect + total timeout; clone the provider Arc out of the mutex before awaiting; wrap complete()/SSE consumption in tokio::time::timeout.

### 3. Session lifecycle fabricates success on provider failure (blank review "saved", placeholder missions, stub chat)
**Where:** crates/core/src/session.rs:144-160 (start_session) and :192-207 (end_session); persistence via crates/core/src/db.rs:357-362 + json_field_as_text db.rs:332-344; UI claim src/app.js:536; stub fallback src-tauri/src/lib.rs:76 + crates/core/src/chat.rs:359; no transaction around start_conversation (:141) → missions (:159) → message (:160)
Evidence: session.rs:195 — `.unwrap_or_else(|e| format!("{{\"error\": \"review generation failed: {e}\"}}"))`; lib.rs:76 — `Box::new(StubProvider { model: "stub".into() })`
Why it matters: a network blip writes an all-NULL review row, marks the conversation ended, and tells the user "Transcript & AI review saved in Reports"; offline start persists "(offline) missions unavailable" plus a synthetic "Free conversation" mission (session.rs:103-105) and can leave orphan active conversations; an empty API key streams canned `[stub reply]` text as assistant output. Verifier note: the orphan row does not inflate the displayed count (db.rs:210-211 counts only status='ended'), but the swallowed errors and fabricated content are real.
Fix: require a non-empty summary field and return Err from end_session before end_conversation (or store the failure in a status/error column so the UI can offer retry); propagate start_session provider errors or use an explicit degraded state; return an explicit error instead of StubProvider when the selected mode has no key; wrap the start sequence in one transaction.

### 4. No single-instance guard: a relaunch creates a second tray app, DB pool, and app_sessions row
**Where:** src-tauri/src/lib.rs:669-671 (only tauri_plugin_opener registered), src-tauri/Cargo.toml:16-29; session insert crates/core/src/db.rs:215-222; usage sum db.rs:208-209; the second instance's hotkey registration fails silently at lib.rs:806
Evidence: `tauri::Builder::default().plugin(tauri_plugin_opener::init())`
Why it matters: two processes double-count usage time, clobber each other's settings writes, and Ctrl+Shift+D keeps opening the first instance's popup while the user looks at the second dashboard.
Fix: add tauri-plugin-single-instance first in the builder chain and forward the second launch to focus/raise the existing dashboard.

### 5. The hotkey path dies silently in three ways (re-registration failure, persisted dead value, callback panic)
**Where:** crates/capture/src/lib.rs:197-207 (thread-local manager taken, old hotkey unregistered, `?` on register failure drops the manager with nothing registered) and :210-224 (receiver thread spawned once; callback at :220 has no catch_unwind); both call sites discard the error: src-tauri/src/lib.rs:648-653 (save_settings_cmd persists the hotkey first at :623-630) and :806 (startup)
Evidence: `let _ = mgr.unregister(old_hk); mgr.register(parsed).context("register hotkey failed")?;`
Why it matters: picking a combination owned by another app leaves the app with no hotkey for the whole session while Settings reports a successful save, and the dead value is persisted for the next launch; any panic in the callback permanently kills the only event-receiver thread with no log.
Fix: register the new hotkey before unregistering the old (restore the old on failure); return the error from save_settings_cmd and persist only after registration succeeds; wrap the callback in catch_unwind and log/respawn the receiver thread.

### 6. Clipboard fallback returns the previous clipboard as the "selection" and destroys non-text clipboard contents
**Where:** crates/capture/src/lib.rs:127 (`previous = cb.get_text().ok()`), :140-146 (160 ms wait loop), :148-149 (sequence number read but never compared), :152-155 (restore only plain text), :158 (only emptiness checked), :161; caller src-tauri/src/lib.rs:127-149 and :153
Evidence: `let text = cb.get_text().unwrap_or_default(); let seq_after = unsafe { GetClipboardSequenceNumber() };`
Why it matters: if the injected Ctrl+C never lands (UIPI vs elevated targets, ignored Ctrl+C, a copy slower than 160 ms), the user's previous clipboard text is translated as the selection with no warning; a successful Ctrl+C irrecoverably replaces images, file copies, or rich text, restoring nothing or only the plain-text projection.
Fix: bail when seq_after == seq_before before returning text; snapshot available formats and skip the fallback (or fully restore RTF/HTML/CF_HDROP) when the clipboard holds non-text content; report the replacement otherwise.

### 7. Migration 0003's dedupe silently deletes user vocab rows and their topic links
**Where:** migrations/0003_v1_fixes.sql:5-8; cascade at migrations/0001_init.sql:46; the seed owns the lowest ids (migrations/0002_seed.sql:29-35); the unique index is created right after at 0003:10
Evidence: `DELETE FROM vocab a USING vocab b WHERE a.id > b.id AND lower(a.headword) = lower(b.headword);` — no column merge
Why it matters: the survivor is always the lowest id (usually the seed row), so a popup-saved duplicate with its own translation_vi/example_vi is deleted together with the topic links only it had — one-time irreversible loss on any DB that accumulated popup saves before 0003.
Fix: merge non-null columns into the survivor, re-point vocab_topics with ON CONFLICT DO NOTHING, then delete; prefer the most complete row over the lowest id; ship a repair script for already-migrated DBs.

### 8. Captured text can egress to api.mistral.ai or to arbitrary user-configured URLs regardless of the selected mode
**Where:** crates/core/src/translate.rs:181-203 and :259-278 (MISTRAL_API_KEY read from env at call time, no chat_mode knowledge); HybridProvider built without the mode at src-tauri/src/lib.rs:209, 642, 721-723; libretranslate_url/ollama_base_url persisted from free-text inputs (lib.rs:623-642, src/app.js:785,787) and POSTed to verbatim (translate.rs:218-224, chat.rs:290-296); CSP connect-src at src-tauri/tauri.conf.json:35 bounds nothing (no fetch/XHR in src/*.js — all egress is reqwest)
Evidence: translate.rs:181 — `if let Ok(key) = std::env::var("MISTRAL_API_KEY") { ... MistralProvider::new(key.trim().to_string(), model) }`
Why it matters: the popup feeds arbitrary captured text (passwords, private messages) to Mistral whenever a key exists in the environment, even in Ollama mode — contradicting docs/plan/v1.0-translation-app-plan.md:127 ("100% offline"); a typo'd or tampered URL silently redirects all selections and full chat transcripts to any host.
Fix: pass the active mode (cloud_fallback flag) into HybridProvider and skip the Mistral step unless mode == mistral; validate both URLs (scheme, loopback by default, explicit opt-in otherwise); drop the misleading connect-src entry and document that egress policy lives in Rust.

### 9. The smoke gate, CI script, and report generator can never fail
**Where:** scripts/smoke-test.ps1:10-31 (Check only increments $fail in catch; Test-Path piped through Out-String prints [PASS] on False; wrong binary path src-tauri\target\release — the workspace target dir is root target\release), scripts/ci-verify.sh:6-18 (`set -uo pipefail` without -e; `cargo test -p app-core 2>&1 | tail -40` never checked; rc only set by the autobot loop), scripts/gen-e2e-report.ps1:14-35 (no $LASTEXITCODE check; empty stdout → null cases → "(0 cases, GREEN)" and exit 0); README.md:32 markets the smoke script as the "full smoke gate"
Evidence: smoke-test.ps1:20 — `Check "app.binary" { Test-Path "$root\src-tauri\target\release\translation-app.exe" | Out-String }`; ci-verify.sh:10 — `cargo test -p app-core 2>&1 | tail -40`
Why it matters: with Postgres down and every autobot phase RED, all three still print GREEN / exit 0 — which is exactly how the committed e2e reports stay green without reproducible evidence.
Fix: check $LASTEXITCODE and assert truthiness inside Check; capture rc explicitly for every cargo invocation in ci-verify.sh; abort gen-e2e-report on non-zero exit or empty/null cases and include stderr; fix the binary path.

### 10. Autobot writes permanent fixtures into the live user database
**Where:** crates/autobot/src/main.rs:56 (`db::connect(None)` resolves the app's DATABASE_URL), :96-114 (`autobot-<pid>` vocab row), :127 (record_app_session 42), :152 (record_attempt 12), :164-186 (conversations/messages/reviews); no DELETE/rollback anywhere in the file; counted by crates/core/src/db.rs:200-209; committed evidence: docs/reports/e2e/M2/report.md:11 ("id=8 hits=3"), M3/report.md:9 ("usage_s=84 ended=2")
Evidence: `headword: format!("autobot-{}", std::process::id())` — inserted, never cleaned
Why it matters: every gate run pollutes the dashboard study list, search results, and usage stats with junk rows and fake sessions.
Fix: run each phase in a rolled-back transaction, or point autobot at a dedicated translation_app_e2e database, or tag rows and delete them in a finally/Drop block.

### 11. The e2e/autobot evidence does not exercise — and cannot detect failure of — the shipped code
**Where:** crates/autobot/src/main.rs:197 (only phases M1..M6 exist; M7 ungated), :79/:91 (MockProvider lookups), :67-75, :133-148, :188-195 (tautological cases: bare counts and `first token: {:?}` pass on None), :164-167 (mission count parsed from the stub's own prompt), :86 (asserts the unseeded word "compatible"); crates/core/tests/smoke.rs:16 asserts `contains("mock")`; scripts/ci-verify.sh:10,:16 never build src-tauri and no clippy/fmt exists anywhere in the repo; scripts/gen-e2e-report.ps1:24-30 only links pre-existing PNGs (zero exist under docs/) with a broken link prefix; docs/reports/e2e/M7/report.md:9-14 claims UI driving and screenshots no code produces; plan §8.2/§8.3 (docs/plan/v1.0-translation-app-plan.md:301,309) require them
Evidence: smoke.rs:16 — `assert!(en.result_text.contains("mock"));`
Why it matters: the headline M2 features are "verified" by hardcoded mock strings that would pass even if HybridProvider/LibreTranslate/Mistral were deleted; M7 (packaging) has no gate at all; a compile error in src-tauri ships with a green CI log.
Fix: assert real WordNet/LibreTranslate results (no "mock" substring, provider == wordnet-postgres) with the container up; add an M7 phase plus workspace build/clippy/fmt gates to ci-verify.sh; implement the screenshot step or remove the claim and fix the image links; label stub-derived rows as stub-only.

### 12. The documented developer workflow is broken in two places
**Where:** README.md:21-26 (`cargo tauri dev` as the first runnable step — package.json:14-16 lists only vite, no @tauri-apps/cli, so `cargo tauri --version` errors on a fresh clone; no `npm install` before tauri.conf.json:7 beforeDevCommand runs `npm run dev --prefix ..`); src-tauri/Cargo.toml:20-21 hardcodes `custom-protocol`, so even debug builds embed ../dist and `cargo tauri dev` serves the last `npm run build` output instead of devUrl
Evidence: `tauri = { version = "2", features = ["tray-icon", "custom-protocol"] }`
Why it matters: a fresh clone cannot follow the quick start, and when it runs, frontend edits are invisible until a full rebuild — silent drift. Verifier note: the dev-drift half was downgraded high→medium (impact is maintenance, not user-facing); the unrunnable quick start stays high.
Fix: add prerequisites to README (npm install; @tauri-apps/cli via devDependencies + `npm run tauri dev`, or cargo install tauri-cli); drop custom-protocol from the default feature set so dev mode uses devUrl.

### 13. README setup steps are wrong: the WordNet import runs before the table exists, and the EN↔VI engine is never started
**Where:** README.md:23-25 vs docker-compose.yml:18-19 (schema applied by sqlx migrations inside the app at src-tauri/src/lib.rs:691 or autobot main.rs:57, never by initdb); scripts/import-wordnet.py:149 INSERT INTO wordnet_entries aborts on a clean DB; docker-compose.yml:35 gates libretranslate behind `profiles: ["translate"]` while README:23 starts only `db`, so translate returns the placeholder at crates/core/src/translate.rs:284
Evidence: README.md:23 — `docker compose up -d db   # Postgres on 127.0.0.1:5433 (migrations auto-applied)`
Why it matters: on a clean machine the documented order crashes at the import step and the "auto-applied" note is false; the headline EN↔VI feature silently degrades unless the user guesses the profile flag.
Fix: reorder the quick start (launch the app or run autobot M1 before the import, or let the script apply migrations) and drop the false note; document `docker compose --profile translate up -d`.

### 14. Tab switching wipes chat state and silently drops the in-flight streamed reply
**Where:** src/app.js:18-23 (switchTab unconditionally re-runs loaders), :479 (loadChat rebuilds innerHTML), :583-585 (appendMsg returns null when #chat-log is not rendered), :613 (`if (activeStreamEl) ... = reply`), :821-826 (chat-token handler no-op), :836-839 (setTimeout(sendChat,150) races loadChat's two IPC round-trips at :475-476); the reply is persisted server-side at src-tauri/src/lib.rs:482-485
Evidence: `const log = el("chat")?.querySelector("#chat-log"); if (!log) return null;`
Why it matters: switching tabs discards the visible transcript of a live session while currentConv stays set, and the model's whole answer is thrown away after being persisted; explain-in-chat can start a brand-new session if the IPC round-trips exceed 150 ms.
Fix: keep messages in module state and re-render from it; make loadChat idempotent while a conversation is active; await the chat loader instead of a 150 ms timer; queue replies into state and flush after render.

#### Medium

### 15. SSE parser drops error frames, yielding a successful empty completion
**Where:** crates/core/src/chat.rs:146-163 (:155 `if let Ok(chunk) = serde_json::from_slice::<StreamChunk>(payload)` falls through to Ok(None) for malformed/error-shaped/usage-only frames); complete() at chat.rs:28-35 returns Ok(""); empty message persisted at src-tauri/src/lib.rs:482 (messages.content is NOT NULL but empty allowed, migrations/0001_init.sql:107)
Evidence: chat.rs:155 — the parse error is discarded and the frame becomes Ok(None)
Why it matters: a mid-stream provider error (`data: {"error": ...}`) or any payload-shape change becomes a blank assistant reply indistinguishable from a no-op model.
Fix: deserialize into an enum/Value first; treat error fields as Err; return an error when the stream ends having produced zero tokens.

### 16. Event bus: the outbox write gates the live broadcast, the table is never consumed, and a lagging receiver dies
**Where:** crates/core/src/events.rs:16-20 (trait exposes a raw broadcast::Receiver), :31 (channel capacity 256), :38-48 (INSERT with `?` at :44 before broadcast at :46); call sites discard errors with `let _ =` at src-tauri/src/lib.rs:307,315,454,505; no `FROM events` read anywhere and processed_at never written (migrations/0001_init.sql:156); consumer `while let Ok(ev) = rx.recv().await` at lib.rs:815 treats Lagged as terminal; the bus captures the pool once at lib.rs:703 and reconnect (lib.rs:194-214) never rebuilds it
Evidence: events.rs:44 — `.execute(pool).await?;` runs before events.rs:46 `let _ = self.tx.send(...)`
Why it matters: with the DB down (a supported state, lib.rs:194-213) publish returns Err before broadcasting, so the UI silently stops refreshing; one burst of >256 events permanently kills the webview event bridge with no log; the outbox grows forever and stays unwritten after reconnect.
Fix: broadcast first and persist best-effort with logging; return a crate-owned stream that logs and skips Lagged; add a consumer/retention job or drop the table; rebuild the bus on reconnect.

### 17. TTS/STT temp WAV is keyed only by PID: concurrent calls collide and error paths leak audio
**Where:** crates/core/src/voice.rs:130 and :175 (`temp_dir().join(format!("trans_tts_{}.wav", std::process::id()))`); removal only on the success path (:147; STT :195-196 returns before remove on Command failure)
Evidence: voice.rs:130 — the PID is constant for the whole process, so overlapping calls share one path
Why it matters: one call can read another utterance's partially written audio; spawn-failure branches leave recorded user speech / synthesized text in %TEMP% forever.
Fix: unique names (pid + uuid/counter) via tempfile::NamedTempFile and a Drop guard that deletes on every exit path.

### 18. add_vocab trusts arbitrary topic_ids and writes outside a transaction
**Where:** crates/core/src/db.rs:43-68 (upsert autocommits), :71-77 (per-id INSERT loop; FK at migrations/0001_init.sql:47); payload crates/core/src/models.rs:60-61; same loop-without-transaction shape in add_missions_detailed db.rs:286-296; caller src-tauri/src/lib.rs:306
Evidence: db.rs:71 — `for tid in &v.topic_ids { ... .execute(pool).await?; }`
Why it matters: a stale topic id fails after the word row is already durable, so the UI reports a failed save while the word exists with partial links (a retry's ON CONFLICT DO NOTHING keeps the stale state); also N+1 round trips per save.
Fix: validate ids first (`SELECT id FROM topics WHERE id = ANY($1)`, compare counts) and run the upsert + links in one transaction with a single `unnest($2::int[])` insert.

### 19. reconnect_db_cmd leaves the event bus, chat provider, and chat_mode stale, and inserts a duplicate app_session
**Where:** src-tauri/src/lib.rs:194-214 (replaces only pool/db_error/translate; events built once at :703 with pool_opt=None and never rebuilt; chat/chat_mode from :720-733 never re-read; start_app_session called on every reconnect at :205 → crates/core/src/db.rs:215-222; the STT provider is chosen from the stale chat_mode at :549-574)
Evidence: `*state.pool.write().await = Some(pool.clone()); *state.translate.write().await = Box::new(HybridProvider::new(pool, libre));`
Why it matters: after "Reconnect", outbox persistence stays off for the process lifetime, chat can point at the wrong provider/URL, and usage time is double-counted.
Fix: factor the startup provider/event wiring into a helper shared by run() and reconnect_db_cmd; call start_app_session only when app_session_id is still None.

### 20. The popup webview — the window that renders other apps' captured text — has the weakest protections: unescaped sink, permissive CSP, full IPC surface, unused opener grant
**Where:** popup.html:64-65 (topic `<option>` built with unescaped `t.name`/`t.icon` into innerHTML; every dashboard site escapes — src/app.js:88,104,175,245); src-tauri/tauri.conf.json:35 (`script-src 'self' 'unsafe-inline'`, `connect-src ... http://127.0.0.1:*`, object-src/base-uri unconstrained); src-tauri/capabilities/default.json:5-6 (both windows get core:default + opener:default + window/event defaults; app commands from src-tauri/src/lib.rs:838-872 are ungated, so the popup can call save_settings_cmd/delete_vocab_cmd/delete_topic_cmd); opener plugin initialized at lib.rs:671 with zero frontend usage (package.json:10-13)
Evidence: popup.html:64-65 — `topicSel.innerHTML = ... topics.map((t) => \`<option value="${t.id}">${t.icon ?? ""} ${t.name}</option>\`)`
Why it matters: markup in a topic name executes in the popup webview (CSP allows inline script) and can invoke any of the 33 registered commands. Verifier corrections: the value attribute holds only the numeric id, so quotes cannot break out — only < > & inject; severity medium because the only in-app writer of topic names is the local user (self-XSS unless another local process writes Postgres under default creds app:app, lib.rs:686-687).
Fix: build options with createElement/textContent (or one shared esc()); drop 'unsafe-inline' (nothing in dist needs it), narrow connect-src to 'self', add object-src/base-uri 'none'; split capabilities so the popup gets a minimal set; remove opener:default and the plugin init.

### 21. Popup has no blur-dismiss and no re-entrancy guard; if set_focus is denied there is no keyboard way out
**Where:** src-tauri/src/lib.rs:130-134 (`let _ = w.show(); let _ = w.set_focus();`), tauri.conf.json:27-31 (alwaysOnTop/skipTaskbar/decorations:false), on_window_event handles only CloseRequested (:672-680), tray menu :746-750 has no hide item; dismissal only via the in-page × and Esc (popup.html:89-92); each hotkey press spawns a new thread (:122) racing last_popup (:147, :157)
Evidence: `let _ = w.set_position(PhysicalPosition::new(x, y)); let _ = w.show(); let _ = w.set_focus();`
Why it matters: on Windows SetForegroundWindow from a background process is routinely denied, so Esc/typing go to the app behind the always-on-top popup; overlapping presses can leave an older word displayed.
Fix: handle WindowEvent::Focused(false) to hide (with a grace period), add a tray "Hide popup" item, and gate trigger_popup_flow with an AtomicBool.

### 22. Win32 capture tier is unbounded, broken (EM_GETSEL), and its errors are invisible
**Where:** crates/capture/src/lib.rs:91,101,106 (SendMessageW with no timeout), :91-96 (EM_GETSEL passes raw out-of-process pointers — not buffer-marshaled cross-process — and never reads the LOWORD/HIWORD return value; no GetClassNameW check, so :97 `end <= start` bails for every target), :31,:35 (`if let Ok(t) = uia_try()/win32_try()` discard diagnostics; :39 attaches context only to the clipboard tier); caller does .ok() at src-tauri/src/lib.rs:127 and shows "No text selected" at :153; the UIA tier sets no connection timeout (:53-57)
Evidence: `let len = SendMessageW(target, WM_GETTEXTLENGTH, 0, 0) as usize;`
Why it matters: a hung foreground app blocks the capture thread indefinitely (verifier corrected high→medium: the app UI stays responsive; the block only manifests when the foreground app is hung); dead tier 2 forces every capture onto the destructive clipboard tier; all failures are indistinguishable from an empty selection.
Fix: SendMessageTimeoutW with SMTO_ABORTIFHUNG|SMTO_BLOCK (150 ms); read EM_GETSEL from the return value and verify the window class is Edit/RichEdit; set a UIA timeout or wall-clock budget; aggregate all three tier errors into the final error and log it.

### 23. Popup position is clamped to the primary monitor and ignores DPI scaling
**Where:** crates/capture/src/lib.rs:173-177 (GetSystemMetrics SM_CXSCREEN/SM_CYSCREEN describe the primary only; popup_w/h are the logical 410x310 from src-tauri/tauri.conf.json:25-26, duplicated as literals at src-tauri/src/lib.rs:124; GetCursorPos and PhysicalPosition at lib.rs:131 are physical pixels)
Evidence: `let sw = GetSystemMetrics(SM_CXSCREEN).max(800); let x = (pt.x + 12).clamp(8, (sw - popup_w - 8).max(8));`
Why it matters: with the cursor on a secondary monitor the popup is pulled onto the primary, far from the selection; on a 150% display the real window is 615x465 and can hang off-screen.
Fix: MonitorFromPoint + GetMonitorInfo work area of the monitor under the cursor; multiply the logical size by that monitor's scale factor; derive the size from config instead of literals.

### 24. Tab switching destroys in-progress state, and unguarded invoke() calls fail silently
**Where:** src/app.js:22 (`loaders[tab]?.();` unguarded), unguarded invokes at :64, :290, :709 (blank sections; checkDbStatus only covers the offline case), :533-538 (End session throws before currentConv = null at :537), :521, :517, :561 (guarded counterparts exist at :476, :607-622); popup.html:140-141 (loadTopics runs once per app lifetime — new topics never appear, deleted topics break "+ Study List" via the vocab_topics FK, popup.html:113-115); src/app.js:373-397,455 (ieltsTimer keeps firing on a detached #ielts-clock after :377 re-renders; typed answers, remaining time, and the play-once flag audioPlayed at :400,:439 reset); :469-472,625-657 (mic stream/ScriptProcessor keep recording after loadChat rebuilds :479 while the fresh button reads "Mic")
Evidence: `loaders[tab]?.();` and `ieltsTimer = setInterval(...)` against a node detached by the re-render
Why it matters: failing queries leave activated tabs empty with no feedback; End session visibly no-ops on provider error and the session stays active; the popup topic list is stale for the whole app lifetime; exam rules (clock, play-once audio) are escapable by tabbing away and back; the mic stays live with no visible indication.
Fix: .catch at the dispatch plus try/catch with a visible error on each write action; refresh topics on popup-data / app-event topic.created|deleted; clear ieltsTimer and restore test state in switchTab; call stopRecording() in switchTab and render mic state from isRecording.

### 25. IELTS listening exercises render the transcript — which contains the answers — next to the questions
**Where:** src/app.js:322-326 (same passage block for ielts_reading and ielts_listening, using `p.parts?.[0]?.transcript`); seeded answers inside the transcript at migrations/0002_seed.sql:59; the IELTS player does it correctly (src/app.js:412, :447)
Evidence: `const passage = (p.passages || []).join("\n\n") || p.parts?.[0]?.transcript || "";`
Why it matters: the seeded listening exercise stores its answers in the transcript ("book a table for two" answering "How many people?"), so the answer key is on screen and scores are meaningless.
Fix: gate transcript rendering on ex.type === 'ielts_reading' and add a play-audio step for listening exercises.

### 26. Delete Topic / Delete vocab are single unconfirmed clicks with cascading effects
**Where:** src/app.js:258-261 (delete_topic_cmd on one click beside "Open in Vocabulary", no confirm, no catch) and :136-141 (vocab delete, same shape); cascades at migrations/0001_init.sql:19-20,46-47
Evidence: `await invoke("delete_topic_cmd", { id: tid });` on click
Why it matters: a misclick permanently removes word↔topic associations (vocab rows survive untagged) with no undo and no confirmation.
Fix: inline confirm naming the topic and its vocabulary count; disable the button while the invoke is in flight.

### 27. Ending a session twice stores duplicate AI reviews (no status guard, no unique constraint)
**Where:** crates/core/src/session.rs:206-207 (end_conversation then save_review as two autocommits); crates/core/src/db.rs:324 (unconditional UPDATE, no `WHERE status='active'`, no rows-affected check); no UNIQUE(conversation_id) at migrations/0001_init.sql:127-140; UI clears currentConv only after the await (src/app.js:533-537) and the mission banner (:573) can race the End button
Evidence: `db::end_conversation(pool, conversation_id, reason_str).await?; db::save_review(...)` with no guard
Why it matters: a double-click runs the LLM review twice and stores two rows visible in Reports; if save_review fails, the conversation is already ended with no review.
Fix: `UPDATE ... WHERE id = $1 AND status = 'active'` and bail when rows_affected == 0; add a UNIQUE index on session_reviews(conversation_id); run end + review in one transaction.

### 28. Full chat history is re-read unbounded and shipped as the entire LLM prompt
**Where:** crates/core/src/db.rs:272-278 (`SELECT * FROM messages WHERE conversation_id = $1 ORDER BY created_at, id` — no LIMIT); used by chat_send at src-tauri/src/lib.rs:462-468 and by the review prompt at crates/core/src/session.rs:180-185; the user message is persisted before the model call (lib.rs:459)
Evidence: the history query has no LIMIT clause
Why it matters: per-send token cost and latency grow linearly on the paid Mistral path; once the session exceeds the context window the send fails after the user turn is already persisted, leaving a turn with no reply.
Fix: prompt from a bounded window (e.g. last 40 messages via a DESC LIMIT subquery) and summarize/truncate the review prompt.

### 29. .env discovery follows the launch directory, so an unrelated .env can redirect DATABASE_URL and API keys
**Where:** src-tauri/src/lib.rs:38-56 (dotenvy::dotenv() from the CWD, then up to 5 ancestors of the exe); consumed at :195-196 and :686-687 → crates/core/src/db.rs:14-18
Evidence: `if dotenvy::dotenv().is_ok() { return; }`
Why it matters: launched from HKCU Run or shortcuts the CWD is often System32 / profile / Downloads, so any stray .env there silently wins and can redirect the database (all transcripts and vocab) or the Mistral key; nothing logs which file was loaded.
Fix: load exactly one path (exe-sibling resources/.env or a per-user config dir) and log it; remove the CWD-first walk.

### 30. WordNet importer pipes an unverified, mutable download from a predictable temp path into psql, clobbers curated definitions, and hardcodes DB credentials
**Where:** scripts/import-wordnet.py:19 (mutable gh-pages branch, plain urlretrieve), :43-48 (cache check is only exists && size > 5 MB on %TEMP%\wordnet.zip), :149-154 (ON CONFLICT DO UPDATE overwrites definition_en of the curated rows seeded in migrations/0003_v1_fixes.sql:29-65), :161-175 (docker exec ... psql -U app -d translation_app, container translation-app-db — hardcoded although docker-compose.yml:11-13 makes them env-overridable); imported rows are displayed to users at crates/core/src/translate.rs:131-161. Verifier note (partial verdict): synonyms and examples survive via COALESCE at :153-154 — only definition_en is clobbered; there is no --dry-run.
Evidence: `if os.path.exists(zip_path) and os.path.getsize(zip_path) > 5_000_000:`
Why it matters: any same-user process that pre-creates the temp zip controls the rows the app shows as WordNet definitions; non-default compose credentials break the import with a cryptic psql error.
Fix: pin a tagged URL and verify a recorded SHA-256 (abort and delete on mismatch); no-clobber upsert (keep the existing definition_en); read container/user/db from env; add --dry-run.

### 31. IELTS grading is never persisted, so results cannot reach exercise_attempts or the dashboard
**Where:** src/app.js:454-465 (submit handler only sets #ielts-score textContent; no record_attempt_cmd, unlike the exercise player at :339, :368); IELTS tests load via ielts_tests_cmd (src/app.js:376; src-tauri/src/lib.rs:413-419) with no companion exercises row (migrations/0002_seed.sql:63-69); stats count exercise_attempts only (crates/core/src/db.rs:201-202); plan §5.3 and the M5 done criterion require storage
Evidence: `player.querySelector("#ielts-score").textContent = \`Result: ${score} / ${total}\`;`
Why it matters: IELTS scores disappear on tab switch and never appear in stats — the plan's auto-marking deliverable is only half implemented.
Fix: book a companion exercises row per IELTS test (or add an ielts_test_id column on exercise_attempts) and call record_attempt_cmd on submit.

### 32. Plan and M7 report describe a voice stack and packaging state that do not exist
**Where:** docs/plan/v1.0-translation-app-plan.md:140-145 (§3.2 promises cpal, Windows.Media.SpeechRecognition via windows-rs, whisper.cpp, Piper, rodio; MEMORY.md:38 repeats it) vs the shipped code: crates/core/src/voice.rs:140-146, :191-195 (powershell + System.Speech subprocesses) and webview mic recording at src/app.js:629-651; the STT grammar at voice.rs:181 contains only 'end session','stop' — Vietnamese commands are matched post-STT at src-tauri/src/lib.rs:449 and supports_end_grammar is dead code; docs/reports/e2e/M7/report.md:9-11 claims a hidden dashboard, transparent popup, and MSIX bundle target vs src-tauri/tauri.conf.json:19 (visible: true), :28 (transparent: false), and MSI/NSIS-only Windows bundlers; M6 report:14 mislocates voice in the `capture` crate; the "voice exit <1s" criterion is never measured (autobot main.rs:172-177 only asserts the string helper); MEMORY.md:37 claims "v1.0 implemented end-to-end (M1–M7)"
Evidence: plan §3.2 vs the PowerShell spawn in voice.rs
Why it matters: maintainers are pointed at crates and package-identity requirements that do not exist, and the M7 report's PASS rows are trusted for facts that contradict tauri.conf.json.
Fix: rewrite plan §3.2/§10 and MEMORY.md:38 to the shipped bridge; correct the M7 report (visible dashboard, transparent: false, msi/nsis only, packaging unverified); measure or delete the <1s criterion.

#### Low

### 33. Suffix lemmatizer produces false headwords (news→new) and never reaches the real lemma (running→runn)
**Where:** crates/core/src/translate.rs:62-85 (suffix list at :74-79 with no doubled-consonant rule; candidates matched via `lower(headword) = ANY($1)` at :144-151); latent because wordnet_entries holds only the 35 seed rows (migrations/0003_v1_fixes.sql:30-64). Verifier corrections: "yes"→"y" cannot occur due to the stem.len() >= 2 guard at :76; the seed has 35 rows, not 36.
Evidence: `for suf in ["es","s","ed","d","ing","ly"] ... if suf == "ing" { cands.push(format!("{stem}e")); }`
Why it matters: "running" yields runn/runne and "stopped" stopp/stoppe — the real lemmas are never queried — while "news"→"new" returns another word's definition as the user's lookup.
Fix: use an irregular/lemma table or a real stemmer, undouble the final consonant before -ing/-ed, and reject candidates when the original word is already a headword; add tests for news/running/stopped/bus.

### 34. explain-phrase is emitted to a dashboard that may still be loading — the phrase is silently lost
**Where:** src-tauri/src/lib.rs:294-301 (show_dashboard then immediate `let _ = app.emit_to("dashboard", "explain-phrase", ...)`, returns Ok); the listener is registered only after webview load (src/app.js:833); the popup has get_last_popup_cmd recovery (popup.html:143-145), the dashboard has none
Evidence: `show_dashboard(&app); let _ = app.emit_to("dashboard", "explain-phrase", serde_json::json!({ "phrase": phrase }));`
Why it matters: on first launch or after a renderer restart the user sees the popup close and a dashboard that does nothing.
Fix: persist the pending phrase in AppState with a pull-on-init command (mirroring last_popup), or wait for a dashboard-ready handshake and return an error otherwise.

### 35. Both settings commands spawn and block on reg.exe inside async IPC handlers
**Where:** src-tauri/src/lib.rs:605 (get_run_at_startup → crates/capture/src/lib.rs:258-263 `.output()`) and :658-660 (set_run_at_startup → :236-245 `.status()`); the voice commands in the same workspace already use tokio::task::spawn_blocking (crates/core/src/voice.rs:129,174)
Evidence: `map.insert("run_at_startup".into(), ... capture::get_run_at_startup(STARTUP_APP_NAME))` inside the async command body
Why it matters: every Settings open/save blocks a Tokio worker thread for the process-spawn duration.
Fix: wrap the registry reads/writes in tokio::task::spawn_blocking, or cache the Run-key state in AppState.

### 36. The dashboard window is never recreated if it is destroyed rather than hidden
**Where:** src-tauri/src/lib.rs:106-112 (show_dashboard no-ops when get_webview_window returns None); all entry points :764, :768, :298; no WebviewWindowBuilder exists anywhere in the shell; CloseRequested prevented only for the two labels (:674-679)
Evidence: `if let Some(w) = app.get_webview_window("dashboard") { ... }` with no else branch
Why it matters: after a WebView2 renderer crash or an OS-level destroy, the tray app can never show its UI again until process restart.
Fix: fall back to building the window (same label/url/size as tauri.conf.json) in show_dashboard and surface build errors to the caller.

### 37. Run-at-startup toggle ignores real failures
**Where:** crates/capture/src/lib.rs:247 (disable path ignores a non-zero reg delete exit) and :262-263 (query collapses every error to false); read on every settings open at src-tauri/src/lib.rs:605
Evidence: `if enabled && !status.success() { anyhow::bail!(...); }` — the disable branch has no such check
Why it matters: disabling can report success while the HKCU Run entry survives; a blocked reg.exe displays "off" while the entry is present. Caveat: reg delete exits 1 when the value is absent, so not-found must be distinguished from real failures.
Fix: distinguish not-found from access-denied/blocked on both paths, or use RegOpenKeyExW/RegSetValueExW/RegDeleteValueW for inspectable error codes.

### 38. COM is re-initialized per capture with no CoUninitialize; STA threads would silently disable UIA
**Where:** crates/capture/src/lib.rs:52 (UIAutomation::new() per capture; uiautomation 0.25.3 core.rs:87,101 only CoInitializeEx(MTA)+CoCreateInstance); no CoUninitialize anywhere in the crate; pooled blocking threads at src-tauri/src/lib.rs:44
Evidence: `let automation = UIAutomation::new().context("UIA init failed")?;` inside uia_try
Why it matters: the per-thread COM init count grows on every hotkey press and a fresh client is built per capture; on an already-STA thread CoInitializeEx returns RPC_E_CHANGED_MODE and tier 1 is skipped with no diagnostic (currently hypothetical — callers use fresh/tokio threads).
Fix: initialize COM once per thread, cache one UIAutomation in a thread_local, call CoUninitialize on thread exit, and log RPC_E_CHANGED_MODE explicitly.

### 39. Indexes do not match the queries
**Where:** crates/core/src/db.rs:94-96 (`WHERE vt.topic_id = $1` seq-scans — vocab_topics PK is (vocab_id, topic_id), migrations/0001_init.sql:48), :205 (NOT EXISTS on exercise_id, no index, :66-75); idx_wordnet_fts (migrations/0003_v1_fixes.sql:26-27) is never used while lookup_en_en (crates/core/src/translate.rs:131-134) uses `lower(headword) = lower($1) OR lower(lemma) = lower($1)`, whose unindexed branch defeats idx_wordnet_headword_lower (:25)
Evidence: db.rs:94-96 join filtered only by topic_id with no supporting index
Why it matters: the popup hotkey path and the mindmap inspector seq-scan as vocab/wordnet grow; the FTS index is dead weight.
Fix: CREATE INDEX on vocab_topics(topic_id) and exercise_attempts(exercise_id); index lower(lemma) or split the OR into a UNION ALL; drop or actually use idx_wordnet_fts.

### 40. 0002_seed is not re-runnable: bare ON CONFLICT with no unique target
**Where:** migrations/0002_seed.sql:9,:16 (topics has no unique constraint beyond the PK, migrations/0001_init.sql:5-13), :12 (scalar subquery fails with more-than-one-row after duplicate roots already committed), :43-60 (exercises unguarded); only bites on manual psql re-seeding
Evidence: `ON CONFLICT DO NOTHING;` on a table with no matching constraint
Why it matters: a manual re-run inserts a second set of roots and then half-applies before erroring.
Fix: guard with WHERE NOT EXISTS or add unique indexes (e.g. (lower(name), parent_id); exercises(title)) so the ON CONFLICT clauses become meaningful.

### 41. app_sessions is marked ended on every 30 s tick and stores wall-clock time
**Where:** crates/core/src/db.rs:225 (`UPDATE app_sessions SET ended_at = now(), active_sec = $2 WHERE id = $1`); ticker src-tauri/src/lib.rs:822-833 passes wall-clock elapsed (:830); usage sum db.rs:208-209
Evidence: the tick UPDATE sets ended_at while the session is still running
Why it matters: live rows continuously claim ended_at = now() (indistinguishable from a clean shutdown after a crash), and active_sec includes tray-hidden time, overstating usage.
Fix: set ended_at only on shutdown; during ticks update only active_sec (delta increments or activity-gated).

### 42. API key and DB URL are inherited by every spawned powershell.exe
**Where:** crates/core/src/voice.rs:140-144 (TTS) and :191-195 (STT) spawn powershell with -Command and no env_clear; load_env_smart puts MISTRAL_API_KEY and DATABASE_URL into the process env (src-tauri/src/lib.rs:39,:47)
Evidence: `std::process::Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", &script])` without env_clear
Why it matters: the secret sits in the child environment block of every read-aloud/transcribe call — reachable via WER dumps, child processes, or same-user handle access.
Fix: .env_clear() and pass only the minimal variables the child needs (SystemRoot/TEMP), or write the script to a temp .ps1 and invoke with -File.

### 43. Default Postgres credentials app/app plus an unpinned LibreTranslate image
**Where:** docker-compose.yml:11-15,29 (`${POSTGRES_PASSWORD:-app}` on 127.0.0.1:5433; libretranslate/libretranslate:latest); hardcoded fallback URL at src-tauri/src/lib.rs:196, :687
Evidence: `POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-app}`
Why it matters: loopback is reachable by every local account/process on a shared machine, so app/app reads every transcript, review, and vocab row; a rebuilt --profile translate stack pulls whatever upstream published today.
Fix: fail fast when POSTGRES_PASSWORD is unset; drop the hardcoded URL fallback in favor of an explicit error; pin the image to a digest or concrete tag.

### 44. memory-pull integrity check covers only INDEX.md (partially confirmed)
**Where:** scripts/memory-pull.sh:76-94 — hashes only `origin/${BRANCH}:INDEX.md` against index_sha256, then fast-forward merges the whole remote tree; :82-89 shows MEMORY_ALLOW_MISMATCH=1 bypasses even that. Verifier correction to the original claim: the expected hash lives in the MAIN repo at .vibe/harness/memory-security.toml:9 (read via SECURITY_FILE at memory-pull.sh:13) while memory-bank is an independent repository cloned at :62, so a memory-bank pusher cannot re-bless a tampered INDEX.md. The residual weakness stands: every non-INDEX file in the merged tree is unverified.
Evidence: `REMOTE_SHA="$(git -C memory-bank show "origin/${BRANCH}:INDEX.md" | compute_sha256_stdin)"` then `git -C memory-bank merge --ff-only "origin/$BRANCH"`
Why it matters: a compromised memory-bank push that leaves INDEX.md byte-identical — or edits any other file — passes the gate.
Fix: hash a full manifest of the fetched commit (git ls-tree -r + per-file digests) pinned outside the synced tree, or document the trust boundary explicitly.

### 45. Primary-button contrast fails WCAG AA; the popup lacks accessible names and a live region
**Where:** src/styles.css:88 (white on --accent #4f8cff, src/styles.css:10 — ≈3.2:1, below the 4.5:1 AA threshold for 14 px/500 weight), reused at :40 (#tabs button.active) and popup.html:20; popup fields have placeholder-only accessible names (popup.html:33,39), #status is not aria-live (:47); index.html:11-20 has no tablist/tab/aria-selected markup
Evidence: `button.primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 500; }`
Why it matters: every main action and the active tab are the lowest-contrast text in the app; popup status messages are never announced to assistive technology.
Fix: darken the accent used behind white text (or use darker text); add labels/aria-label to popup fields, role="status" aria-live="polite" on #status, and tablist/tab/tabpanel roles in index.html.

### 46. TTS and export blob URLs are never revoked
**Where:** src/app.js:688-692 (playTts creates one Blob URL per spoken reply, enabled at :614-615) and :764 (Markdown export); the dashboard is hidden, not destroyed (src-tauri/src/lib.rs:674-678)
Evidence: `const url = URL.createObjectURL(blob); const audio = new Audio(url);` — no revoke anywhere
Why it matters: each spoken reply pins a WAV blob for the life of the long-lived dashboard window.
Fix: `audio.onended = () => URL.revokeObjectURL(url)` (plus an error handler); revoke the export URL in a setTimeout after a.click().

#### Nit

### 47. Stale paths and ports across plan/README/MEMORY
**Where:** docs/plan/v1.0-translation-app-plan.md:181 (Postgres on "port 5432" vs docker-compose.yml:15 mapping 127.0.0.1:5433 and .env.example:5); README.md:30,:48 cite tests/smoke.rs (actual: crates/core/tests/smoke.rs); plan §8.1:297 claims assert_cmd (in no Cargo.toml); MEMORY.md:50 says crates/app-core (actual: crates/core)
Evidence: plan §5 says port 5432 while compose maps 5433
Why it matters: a reader following the plan can point tools at the wrong database; wrong test paths waste a debug cycle on a fresh checkout.
Fix: update plan §5 to 5433, README to crates/core/tests/smoke.rs, MEMORY.md:50 to crates/core, and drop the assert_cmd mention.

## Docs vs reality

- README quick start is unrunnable as written: `cargo tauri dev` needs a Tauri CLI that is not a repo dependency (verified: `cargo tauri --version` errors on a fresh clone), and `npm install` is missing before beforeDevCommand runs — README.md:21-26, package.json:14-16, src-tauri/tauri.conf.json:7.
- README claims `docker compose up -d db` auto-applies migrations; they run only inside the app/autobot, so the documented import-wordnet.py step crashes on a clean DB — README.md:23-24, docker-compose.yml:18-19, scripts/import-wordnet.py:149.
- README advertises LibreTranslate EN↔VI but the quick start never starts the `translate` compose profile — README.md:14,23, docker-compose.yml:35.
- `cargo tauri dev` serves stale embedded dist because custom-protocol is hardcoded — src-tauri/Cargo.toml:21.
- README.md:33 and plan §8.2/§8.3 promise UI driving and mandatory screenshots; zero PNGs exist under docs/, no enigo/tauri-driver dependency exists, and the report script only links pre-existing images with a broken prefix — scripts/gen-e2e-report.ps1:24-30, docs/plan/v1.0-translation-app-plan.md:301,309.
- Plan §3.2 and MEMORY.md:38 describe a cpal/windows-rs/whisper.cpp/Piper/rodio voice stack; the shipped code is PowerShell System.Speech plus a webview microphone — docs/plan/v1.0-translation-app-plan.md:140-145, crates/core/src/voice.rs, src/app.js:629-651.
- The M7 report claims a hidden dashboard, transparent popup, and MSIX target; tauri.conf.json has visible:true and transparent:false, and Tauri v2 on Windows bundles MSI/NSIS only — docs/reports/e2e/M7/report.md:9-11, src-tauri/tauri.conf.json:19,28.
- MEMORY.md:37 claims "v1.0 implemented end-to-end (M1–M7)", but M7 has no autobot phase and no gate — crates/autobot/src/main.rs:197.
- Stale references: plan §5 says port 5432 (actual 5433), README cites tests/smoke.rs (actual crates/core/tests/smoke.rs), plan §8.1 mentions assert_cmd (unused).

## What is solid

- crates/core is panic-free on production paths (no unwrap/expect/slicing outside #[cfg(test)]) and every SQL query is parameterized with consistent row mapping.
- Schema discipline: TIMESTAMPTZ + DateTime<Utc> everywhere; docker-compose DB/user/port 5433/translation_app matches .env.example:5 and the app default at src-tauri/src/lib.rs:196.
- Mistral key hygiene: Bearer header only, never in query strings, never logged, not stored in DB settings; .env* variants are gitignored and Cargo.lock/package-lock.json are committed.
- Dashboard escaping is disciplined (esc() on DB/model text, textContent for chat and SSE tokens); Vite correctly extracts the popup's inline module into an asset chunk (verified in dist/).
- No manual BSTR/HGLOBAL/clipboard-handle leaks in the capture crate — arboard owns its handles and windows-sys is used only for message calls.
- The timeout pattern already exists once (HybridProvider's 3 s LibreTranslate client, crates/core/src/translate.rs:41-44), so extending it to the other providers is mechanical.

## Next actions

1. (M) Stop the irreversible data loss: rewrite migration 0003 to merge columns and re-point vocab_topics before deleting (survivor = most complete row), ship a repair script for already-migrated DBs, and make the clipboard fallback bail when GetClipboardSequenceNumber did not change and never destroy non-text clipboard formats (migrations/0003_v1_fixes.sql:5-8, crates/capture/src/lib.rs:148-161).
2. (S) Close the egress hole: pass chat_mode into HybridProvider so the Mistral fallback is skipped unless mode == mistral, and validate libretranslate_url/ollama_base_url (scheme + loopback by default) — crates/core/src/translate.rs:181,259, src-tauri/src/lib.rs:623-642.
3. (M) Add connect + total timeouts to every reqwest client (chat, Mistral fallback, Voxtral) and stop holding the chat mutex across awaits — crates/core/src/chat.rs:226-277, src-tauri/src/lib.rs:430-504,640.
4. (S) Fix the silent-death paths: register the new hotkey before unregistering the old, propagate the error to the Settings UI, persist only on success, catch_unwind the hotkey callback thread (crates/capture/src/lib.rs:197-224); switch the voice end-command to exact match after normalization (crates/core/src/session.rs:21).
5. (S) Make provider failures visible instead of fabricated: validate the review JSON before persisting and return Err before end_conversation; remove StubProvider from the shipped path (crates/core/src/session.rs:144-207, src-tauri/src/lib.rs:76).
6. (S) Make the gates able to fail: $LASTEXITCODE/truthiness checks in scripts/smoke-test.ps1, explicit rc capture in scripts/ci-verify.sh, abort-on-empty in scripts/gen-e2e-report.ps1, fix the binary path, and point autobot at a dedicated test database with cleanup (scripts/smoke-test.ps1:10-31, scripts/ci-verify.sh:6-18, crates/autobot/src/main.rs:56).
7. (S) Escape the popup topic sink and tighten the popup's surface: createElement/textContent in popup.html:64-65, drop 'unsafe-inline' and narrow connect-src in src-tauri/tauri.conf.json:35, split capabilities and remove opener:default in src-tauri/capabilities/default.json.
8. (M) Add tauri-plugin-single-instance first in the builder, wrap add_vocab / start_session / end_session in transactions, and fix tab-switch state destruction in src/app.js (chat state, mic, IELTS timer, unguarded invokes).

## Method

Eight lenses (rust-core, tauri-shell, capture-windows, frontend, data-layer, security-secrets, tests-ci, docs-conformance) inspected the repo in parallel; an adversarial second pass re-opened every cited line and marked each finding confirmed (77), partially confirmed (2 — sec-08's trust-boundary detail and T11's synonym/example survival were corrected), or refuted (0). Findings with medium confidence or partial verdicts still need runtime proof. This is a static review of the committed source, not a substitute for running the shipped binary against a real Postgres and real providers.

Review baseline: commit `8f11c97` on `main`. A separate, uncommitted UI port (`docs/plan/lazy-learn-ui-port.md`) rewrote `index.html`, `src/styles.css`, `src/app.js` and added `src/data.js` while this review was running. All frontend findings therefore describe the pre-port files at that commit; re-check findings 14, 20, 24, 25, 26 and 45-46 against the new UI before acting on them.
