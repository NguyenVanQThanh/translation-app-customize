// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Antigravity
//! Windows-only text capture, cursor positioning, global hotkey management, and
//! Run-at-Startup registry helpers for the quick-translate popup (plan §2.1):
//! priority order UIA -> Win32 (EM_GETSEL/WM_GETTEXT) -> clipboard fallback (Ctrl+C + restore).
//! On non-Windows targets this crate compiles to stubs so the workspace builds on Linux/macOS CI.

#[cfg(windows)]
mod imp {
    use std::cell::RefCell;
    use std::sync::{Arc, Mutex, OnceLock};
    use std::time::{Duration, Instant};

    use anyhow::Context;
    use global_hotkey::hotkey::HotKey;
    use global_hotkey::{GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState};

    static HOTKEY_CALLBACK: OnceLock<Mutex<Option<Arc<dyn Fn() + Send + Sync>>>> = OnceLock::new();
    static RECEIVER_STARTED: OnceLock<()> = OnceLock::new();

    thread_local! {
        // Kept alive on the Win32 UI thread so GlobalHotKeyManager is never dropped prematurely.
        static MAIN_HOTKEY_STATE: RefCell<Option<(GlobalHotKeyManager, HotKey)>> = const { RefCell::new(None) };
    }

    /// Read the currently highlighted text from the foreground external window.
    /// 1. Try UI Automation (`UITextPattern::get_selection`).
    /// 2. Try Win32 `EM_GETSEL` + `WM_GETTEXT` for standard Edit/RichEdit controls.
    /// 3. Fall back to synthesizing `Ctrl+C` and restoring the previous clipboard text.
    pub fn capture_selected_text_sync() -> anyhow::Result<String> {
        // 1. UI Automation
        if let Ok(t) = uia_try() {
            return Ok(t);
        }
        // 2. Win32 Edit/RichEdit
        if let Ok(t) = win32_try() {
            return Ok(t);
        }
        // 3. Clipboard fallback with Ctrl+C and restore
        clipboard_try().context("no selection could be read (UIA, Win32, and clipboard all failed)")
    }

    /// Async wrapper around `capture_selected_text_sync` for Tauri async commands.
    pub async fn get_selected_text() -> anyhow::Result<String> {
        tokio::task::spawn_blocking(capture_selected_text_sync)
            .await
            .context("capture task panicked")?
    }

    fn uia_try() -> anyhow::Result<String> {
        use uiautomation::patterns::UITextPattern as TextPattern;
        use uiautomation::UIAutomation;
        let automation = UIAutomation::new().context("UIA init failed")?;
        let focused = automation.get_focused_element().context("no focused element")?;
        let pattern = focused
            .get_pattern::<TextPattern>()
            .context("no TextPattern on focused element")?;
        let ranges = pattern.get_selection().context("no selection ranges")?;
        let mut out = String::new();
        for r in ranges {
            out.push_str(&r.get_text(-1).context("read range text")?);
        }
        if out.trim().is_empty() {
            anyhow::bail!("empty UIA selection")
        }
        Ok(out)
    }

    fn win32_try() -> anyhow::Result<String> {
        use windows_sys::Win32::UI::Controls::EM_GETSEL;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetForegroundWindow, GetGUIThreadInfo, GetWindowThreadProcessId, GUITHREADINFO,
            SendMessageW, WM_GETTEXT, WM_GETTEXTLENGTH,
        };

        unsafe {
            let fg = GetForegroundWindow();
            if fg.is_null() {
                anyhow::bail!("no foreground window");
            }
            let tid = GetWindowThreadProcessId(fg, std::ptr::null_mut());
            let mut gui = std::mem::zeroed::<GUITHREADINFO>();
            gui.cbSize = std::mem::size_of::<GUITHREADINFO>() as u32;
            let target = if GetGUIThreadInfo(tid, &mut gui) != 0 && !gui.hwndFocus.is_null() {
                gui.hwndFocus
            } else {
                fg
            };

            let mut start: u32 = 0;
            let mut end: u32 = 0;
            SendMessageW(
                target,
                EM_GETSEL,
                (&mut start as *mut u32) as usize,
                (&mut end as *mut u32) as isize,
            );
            if end <= start {
                anyhow::bail!("no Win32 EM_GETSEL range");
            }

            let len = SendMessageW(target, WM_GETTEXTLENGTH, 0, 0) as usize;
            if len == 0 {
                anyhow::bail!("empty Win32 text");
            }
            let mut buf = vec![0u16; len + 1];
            let copied = SendMessageW(target, WM_GETTEXT, buf.len(), buf.as_mut_ptr() as isize) as usize;
            let s_idx = (start as usize).min(copied);
            let e_idx = (end as usize).min(copied);
            if e_idx <= s_idx {
                anyhow::bail!("invalid Win32 selection bounds");
            }
            let text = String::from_utf16_lossy(&buf[s_idx..e_idx]);
            if text.trim().is_empty() {
                anyhow::bail!("empty Win32 selection");
            }
            Ok(text)
        }
    }

    fn clipboard_try() -> anyhow::Result<String> {
        use windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber;
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
            keybd_event, KEYEVENTF_KEYUP, VK_CONTROL, VK_MENU, VK_SHIFT,
        };

        let mut cb = arboard::Clipboard::new().context("clipboard open failed")?;
        let previous = cb.get_text().ok();
        let seq_before = unsafe { GetClipboardSequenceNumber() };

        // Release held modifier keys (e.g., Shift/Alt from global hotkey) and send Ctrl+C.
        unsafe {
            keybd_event(VK_SHIFT as u8, 0, KEYEVENTF_KEYUP, 0);
            keybd_event(VK_MENU as u8, 0, KEYEVENTF_KEYUP, 0);
            keybd_event(VK_CONTROL as u8, 0, 0, 0);
            keybd_event(b'C', 0, 0, 0);
            keybd_event(b'C', 0, KEYEVENTF_KEYUP, 0);
            keybd_event(VK_CONTROL as u8, 0, KEYEVENTF_KEYUP, 0);
        }

        let deadline = Instant::now() + Duration::from_millis(160);
        while Instant::now() < deadline {
            if unsafe { GetClipboardSequenceNumber() } != seq_before {
                break;
            }
            std::thread::sleep(Duration::from_millis(15));
        }

        let text = cb.get_text().unwrap_or_default();
        let seq_after = unsafe { GetClipboardSequenceNumber() };

        // Restore previous clipboard content if Ctrl+C replaced it.
        if seq_after != seq_before {
            if let Some(prev) = previous {
                let _ = cb.set_text(prev);
            }
        }

        if text.trim().is_empty() {
            anyhow::bail!("empty clipboard")
        }
        Ok(text)
    }

    /// Compute a screen-clamped position near the mouse cursor for the popup window.
    pub fn get_cursor_popup_position(popup_w: i32, popup_h: i32) -> (i32, i32) {
        use windows_sys::Win32::Foundation::POINT;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetCursorPos, GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN,
        };

        unsafe {
            let mut pt = POINT { x: 200, y: 200 };
            let _ = GetCursorPos(&mut pt);
            let sw = GetSystemMetrics(SM_CXSCREEN).max(800);
            let sh = GetSystemMetrics(SM_CYSCREEN).max(600);
            let x = (pt.x + 12).clamp(8, (sw - popup_w - 8).max(8));
            let y = (pt.y + 16).clamp(8, (sh - popup_h - 8).max(8));
            (x, y)
        }
    }

    /// Register (or replace) the global popup hotkey on the calling Win32 UI thread.
    /// 1. Parse hotkey string and store callback in the global slot.
    /// 2. Unregister any previous hotkey and register the new one using the persistent thread-local manager.
    /// 3. Spawn the global hotkey event listener thread once.
    pub fn register_popup_hotkey<F: Fn() + Send + Sync + 'static>(hotkey: &str, cb: F) -> anyhow::Result<()> {
        use std::str::FromStr;

        // 1. Parse hotkey and update callback.
        let parsed = HotKey::from_str(hotkey).context("bad hotkey string")?;
        let slot = HOTKEY_CALLBACK.get_or_init(|| Mutex::new(None));
        *slot.lock().unwrap() = Some(Arc::new(cb));

        // 2. Keep GlobalHotKeyManager alive in thread_local! on the UI thread.
        MAIN_HOTKEY_STATE.with(|cell| -> anyhow::Result<()> {
            let mut guard = cell.borrow_mut();
            if let Some((mgr, old_hk)) = guard.take() {
                let _ = mgr.unregister(old_hk);
                mgr.register(parsed).context("register hotkey failed")?;
                *guard = Some((mgr, parsed));
            } else {
                let mgr = GlobalHotKeyManager::new().context("hotkey manager init failed")?;
                mgr.register(parsed).context("register hotkey failed")?;
                *guard = Some((mgr, parsed));
            }
            Ok(())
        })?;

        // 3. Start receiver thread once.
        RECEIVER_STARTED.get_or_init(|| {
            let receiver = GlobalHotKeyEvent::receiver();
            std::thread::spawn(move || loop {
                if let Ok(ev) = receiver.recv() {
                    if ev.state == HotKeyState::Pressed {
                        let cb_opt = HOTKEY_CALLBACK
                            .get()
                            .and_then(|m| m.lock().ok())
                            .and_then(|g| g.clone());
                        if let Some(f) = cb_opt {
                            f();
                        }
                    }
                }
            });
        });

        Ok(())
    }

    /// Enable or disable running the app at Windows startup via HKCU Run registry key.
    pub fn set_run_at_startup(app_name: &str, exe_path: &str, enabled: bool) -> anyhow::Result<()> {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        const KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
        let status = if enabled {
            std::process::Command::new("reg")
                .args(["add", KEY, "/v", app_name, "/t", "REG_SZ", "/d", &format!("\"{exe_path}\""), "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .status()
        } else {
            std::process::Command::new("reg")
                .args(["delete", KEY, "/v", app_name, "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .status()
        }
        .context("failed to invoke reg.exe")?;
        if enabled && !status.success() {
            anyhow::bail!("failed to enable Windows startup entry");
        }
        Ok(())
    }

    /// Check whether the app is registered in HKCU Run.
    pub fn get_run_at_startup(app_name: &str) -> bool {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        const KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
        std::process::Command::new("reg")
            .args(["query", KEY, "/v", app_name])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }
}

#[cfg(windows)]
pub use imp::*;

#[cfg(not(windows))]
pub fn capture_selected_text_sync() -> anyhow::Result<String> {
    anyhow::bail!("text capture is only supported on Windows")
}

#[cfg(not(windows))]
pub async fn get_selected_text() -> anyhow::Result<String> {
    anyhow::bail!("text capture is only supported on Windows")
}

#[cfg(not(windows))]
pub fn get_cursor_popup_position(_popup_w: i32, _popup_h: i32) -> (i32, i32) {
    (200, 200)
}

#[cfg(not(windows))]
pub fn register_popup_hotkey<F: Fn() + Send + Sync + 'static>(_hotkey: &str, _cb: F) -> anyhow::Result<()> {
    anyhow::bail!("hotkey registration is only supported on Windows")
}

#[cfg(not(windows))]
pub fn set_run_at_startup(_app_name: &str, _exe_path: &str, _enabled: bool) -> anyhow::Result<()> {
    anyhow::bail!("startup registration is only supported on Windows")
}

#[cfg(not(windows))]
pub fn get_run_at_startup(_app_name: &str) -> bool {
    false
}
