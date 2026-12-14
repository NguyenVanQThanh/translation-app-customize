// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe
//! Windows-only text capture for the quick-translate popup (plan §2.1):
//! priority order UIA -> clipboard fallback. On non-Windows targets this crate
//! compiles to stubs so the rest of the workspace still builds on Linux/macOS CI.

#[cfg(windows)]
mod imp {
    use anyhow::Context;

    /// Read the current text selection from the foreground window.
    /// 1. Try UI Automation (works in most modern apps, no clipboard touch).
    /// 2. Fall back to the clipboard (read current clipboard content).
    pub async fn get_selected_text() -> anyhow::Result<String> {
        uia_try().await.or_else(|_| clipboard_try()).context(
            "no selection could be read (UIA and clipboard both failed)",
        )
    }

    async fn uia_try() -> anyhow::Result<String> {
        use uiautomation::patterns::UITextPattern as TextPattern;
        use uiautomation::UIAutomation;
        let automation = UIAutomation::new().context("UIA init failed")?;
        let focused = automation.get_focused_element().context("no focused element")?;
        let pattern = focused.get_pattern::<TextPattern>().context("no TextPattern on focused element")?;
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

    fn clipboard_try() -> anyhow::Result<String> {
        let mut cb = arboard::Clipboard::new().context("clipboard open failed")?;
        let text = cb.get_text().context("clipboard has no text")?;
        if text.trim().is_empty() {
            anyhow::bail!("empty clipboard")
        }
        Ok(text)
    }

    /// Register the global popup hotkey (e.g. "ctrl+shift+d") and invoke `cb` on press.
    pub fn register_popup_hotkey<F: Fn() + Send + Sync + 'static>(hotkey: &str, cb: F) -> anyhow::Result<()> {
        use global_hotkey::hotkey::HotKey;
        use global_hotkey::{GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState};
        use std::str::FromStr;
        let parsed = HotKey::from_str(hotkey).context("bad hotkey string")?;
        let mgr = GlobalHotKeyManager::new().context("hotkey manager init failed")?;
        mgr.register(parsed).context("register hotkey failed")?;
        let receiver = GlobalHotKeyEvent::receiver();
        std::thread::spawn(move || loop {
            if let Ok(ev) = receiver.recv() {
                if ev.state == HotKeyState::Pressed {
                    cb();
                }
            }
        });
        Ok(())
    }
}

#[cfg(windows)]
pub use imp::*;

#[cfg(not(windows))]
pub async fn get_selected_text() -> anyhow::Result<String> {
    anyhow::bail!("text capture is only supported on Windows")
}

#[cfg(not(windows))]
pub fn register_popup_hotkey<F: Fn() + Send + Sync + 'static>(_hotkey: &str, _cb: F) -> anyhow::Result<()> {
    anyhow::bail!("hotkey registration is only supported on Windows")
}
