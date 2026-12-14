// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe
//! Tauri v2 app entry: tray + dashboard window + quick-translate popup.
//! Windows-only glue (hotkey, UIA capture) is in the `capture` crate.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    translation_app_lib::run()
}
