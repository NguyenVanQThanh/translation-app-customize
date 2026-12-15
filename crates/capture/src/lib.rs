// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Antigravity
//! Windows-only text capture, cursor positioning, single-instance guard, global hotkey
//! management, and Run-at-Startup registry helpers for the quick-translate popup (plan §2.1):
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

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// Acquire a named Windows Mutex for single-instance enforcement.
    /// 1. Create `Local\TranslationAppCustomizeV1` mutex.
    /// 2. If `ERROR_ALREADY_EXISTS`, locate and focus the existing Dashboard window, then return `false`.
    /// 3. Otherwise retain the mutex handle for process lifetime and return `true`.
    pub fn acquire_single_instance_guard() -> bool {
        use windows_sys::Win32::Foundation::{ERROR_ALREADY_EXISTS, GetLastError};
        use windows_sys::Win32::System::Threading::CreateMutexW;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            FindWindowW, SW_RESTORE, SetForegroundWindow, ShowWindow,
        };

        let name = to_wide_null("Local\\TranslationAppCustomizeV1");
        unsafe {
            let handle = CreateMutexW(std::ptr::null(), 0, name.as_ptr());
            if !handle.is_null() && GetLastError() == ERROR_ALREADY_EXISTS {
                let title = to_wide_null("Translation App — Dashboard");
                let hwnd = FindWindowW(std::ptr::null(), title.as_ptr());
                if !hwnd.is_null() {
                    ShowWindow(hwnd, SW_RESTORE);
                    SetForegroundWindow(hwnd);
                }
                return false;
            }
            // Intentionally keep handle open for the lifetime of the process.
            let _ = handle;
            true
        }
    }

    /// Read the currently highlighted text from the foreground external window.
    /// 1. Try UI Automation (`UITextPattern::get_selection`).
    /// 2. Try Win32 `EM_GETSEL` + `WM_GETTEXT` (using `SendMessageTimeoutW`).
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
            SMTO_ABORTIFHUNG, SendMessageTimeoutW, WM_GETTEXT, WM_GETTEXTLENGTH,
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
            let mut res: usize = 0;
            if SendMessageTimeoutW(
                target,
                EM_GETSEL,
                (&mut start as *mut u32) as usize,
                (&mut end as *mut u32) as isize,
                SMTO_ABORTIFHUNG,
                150,
                &mut res,
            ) == 0
            {
                anyhow::bail!("Win32 EM_GETSEL timed out or failed");
            }
            if end <= start {
                anyhow::bail!("no Win32 EM_GETSEL range");
            }

            let mut len_res: usize = 0;
            if SendMessageTimeoutW(
                target,
                WM_GETTEXTLENGTH,
                0,
                0,
                SMTO_ABORTIFHUNG,
                150,
                &mut len_res,
            ) == 0 || len_res == 0
            {
                anyhow::bail!("empty Win32 text");
            }
            let mut buf = vec![0u16; len_res + 1];
            let mut copied: usize = 0;
            if SendMessageTimeoutW(
                target,
                WM_GETTEXT,
                buf.len(),
                buf.as_mut_ptr() as isize,
                SMTO_ABORTIFHUNG,
                150,
                &mut copied,
            ) == 0
            {
                anyhow::bail!("Win32 WM_GETTEXT timed out");
            }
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
        use windows_sys::Win32::System::DataExchange::{
            GetClipboardSequenceNumber, IsClipboardFormatAvailable,
        };
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
            keybd_event, KEYEVENTF_KEYUP, VK_CONTROL, VK_MENU, VK_SHIFT,
        };

        // Preserve non-text clipboard contents (CF_HDROP=15, CF_DIB=8) if no text (CF_UNICODETEXT=13) is present.
        unsafe {
            let has_text = IsClipboardFormatAvailable(13) != 0;
            let has_non_text = IsClipboardFormatAvailable(15) != 0 || IsClipboardFormatAvailable(8) != 0;
            if has_non_text && !has_text {
                anyhow::bail!("clipboard holds non-text data; skipping destructive Ctrl+C fallback");
            }
        }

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

        let deadline = Instant::now() + Duration::from_millis(180);
        let mut seq_after = seq_before;
        while Instant::now() < deadline {
            seq_after = unsafe { GetClipboardSequenceNumber() };
            if seq_after != seq_before {
                break;
            }
            std::thread::sleep(Duration::from_millis(15));
        }

        if seq_after == seq_before {
            anyhow::bail!("Ctrl+C produced no new clipboard data");
        }

        let text = cb.get_text().unwrap_or_default();

        // Restore previous clipboard content (or clear if it was empty).
        if let Some(prev) = previous {
            let _ = cb.set_text(prev);
        } else {
            let _ = cb.clear();
        }

        if text.trim().is_empty() {
            anyhow::bail!("empty clipboard selection")
        }
        Ok(text)
    }

    /// Compute a screen-clamped position near the mouse cursor on the active monitor's work area.
    pub fn get_cursor_popup_position(popup_w: i32, popup_h: i32) -> (i32, i32) {
        use windows_sys::Win32::Foundation::POINT;
        use windows_sys::Win32::Graphics::Gdi::{
            GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromPoint,
        };
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetCursorPos, GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN,
        };

        unsafe {
            let mut pt = POINT { x: 200, y: 200 };
            let _ = GetCursorPos(&mut pt);
            let mon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
            let mut mi = std::mem::zeroed::<MONITORINFO>();
            mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
            let (left, top, right, bottom) = if !mon.is_null() && GetMonitorInfoW(mon, &mut mi) != 0 {
                (mi.rcWork.left, mi.rcWork.top, mi.rcWork.right, mi.rcWork.bottom)
            } else {
                (0, 0, GetSystemMetrics(SM_CXSCREEN).max(800), GetSystemMetrics(SM_CYSCREEN).max(600))
            };
            let max_x = (right - popup_w - 8).max(left + 8);
            let max_y = (bottom - popup_h - 8).max(top + 8);
            let x = (pt.x + 12).clamp(left + 8, max_x);
            let y = (pt.y + 16).clamp(top + 8, max_y);
            (x, y)
        }
    }

    /// Register (or safely replace) the global popup hotkey on the calling Win32 UI thread.
    /// 1. Parse hotkey string.
    /// 2. Register the new hotkey BEFORE unregistering the old one so failures never drop the manager.
    /// 3. Update the callback and start the panic-guarded receiver thread once.
    pub fn register_popup_hotkey<F: Fn() + Send + Sync + 'static>(hotkey: &str, cb: F) -> anyhow::Result<()> {
        use std::str::FromStr;

        // 1. Parse hotkey.
        let parsed = HotKey::from_str(hotkey).context("bad hotkey string")?;

        // 2. Keep GlobalHotKeyManager alive in thread_local! and preserve old hotkey on failure.
        MAIN_HOTKEY_STATE.with(|cell| -> anyhow::Result<()> {
            let mut guard = cell.borrow_mut();
            if let Some((mgr, old_hk)) = guard.take() {
                if old_hk.id() == parsed.id() {
                    *guard = Some((mgr, old_hk));
                    return Ok(());
                }
                if let Err(e) = mgr.register(parsed) {
                    *guard = Some((mgr, old_hk));
                    return Err(e).context("register hotkey failed (keeping previous hotkey)");
                }
                let _ = mgr.unregister(old_hk);
                *guard = Some((mgr, parsed));
            } else {
                let mgr = GlobalHotKeyManager::new().context("hotkey manager init failed")?;
                mgr.register(parsed).context("register hotkey failed")?;
                *guard = Some((mgr, parsed));
            }
            Ok(())
        })?;

        // 3. Update callback and start receiver thread once.
        let slot = HOTKEY_CALLBACK.get_or_init(|| Mutex::new(None));
        *slot.lock().unwrap() = Some(Arc::new(cb));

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
                            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f()));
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
        let out = if enabled {
            std::process::Command::new("reg")
                .args(["add", KEY, "/v", app_name, "/t", "REG_SZ", "/d", &format!("\"{exe_path}\""), "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
        } else {
            std::process::Command::new("reg")
                .args(["delete", KEY, "/v", app_name, "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
        }
        .context("failed to invoke reg.exe")?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            if enabled || !stderr.contains("unable to find") {
                anyhow::bail!("Windows startup update failed: {}", stderr.trim());
            }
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
pub fn acquire_single_instance_guard() -> bool {
    true
}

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
