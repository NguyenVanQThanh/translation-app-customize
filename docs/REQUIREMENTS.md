<!-- createdAt: 2026-12-15 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Mistral Vibe -->

# REQUIREMENTS.md — Single source of truth for what is done & what you want next

> How to use: Section 1 is auto-filled from MEMORY.md checkpoints, the v1.0 plan and
> the repo review — do not edit by hand. **Section 2 is yours**: add one row per
> specific wish ("mong muốn") and I will implement exactly what you write there.
> You may write the values in Vietnamese; only the column headers are English
> (repo English-only convention).

---

## 1. Status summary (from memory + completed work)

| ID | Feature / Requirement | Details | Source | Status |
|---|---|---|---|---|
| M1 | Foundation | Rust workspace, Tauri v2 tray app, Docker Postgres + sqlx migrations, full schema | plan §7; MEMORY checkpoint 12-14 12:30 | Done (tests 9/9, autobot GREEN) |
| M2 | Quick-translate popup | 3-tier capture (UIA → Win32 → clipboard guard), global hotkey, popup window, WordNet 155,287 entries in Postgres, EN↔VI via LibreTranslate, add-to-study-list | plan §7; checkpoints 12-15 04:00 / 04:10 | Done |
| M3 | Dashboard basics | Vocab CRUD + topic filter, usage time tracking, exercise stats, 8-tab SPA | plan §7; checkpoint 12-15 13:05 | Done |
| M4 | Mindmap | Topic CRUD + links, vis-network mindmap, node click filters vocab | plan §7 | Done |
| M5 | Exercise suite | 5 types: fill word, fill blank, translate sentence, IELTS Reading, IELTS Listening (audio + auto-marking), `exercise_attempts` | plan §7 | Done |
| M6 | AI conversation + voice | Dual-mode chat (Mistral API priority ↔ Ollama, SSE streaming), voice mode (mic → STT → chat → TTS), mission-based sessions by difficulty (easy=1, medium=2-3, hard=4-5), voice command "kết thúc/end session/stop" exit < 1s, transcript + `session_reviews`, Reports tab export MD/PDF | plan §3.1/§3.2; checkpoints 12-14 11:30 / 11:45 | Done |
| M7 | Packaging & polish | Real Windows exe built (translation-app.exe 19.8MB, logo icons, runtime verified no crash); tray single-instance, hide-to-tray, Settings/Startup | plan §7; commit 9a976d5 | Partial — MSIX/WiX installer + auto-start registration still pending |
| R1 | Review fixes (79 findings) | 77 confirmed high/medium findings fixed: 0003 dedupe data loss, popup egress in local mode, reqwest timeouts + lock-free chat, silent hotkey death, exact voice end-command, gates that can fail, popup XSS/CSP/capabilities, IELTS transcript leak | docs/reports/review/2026-12-15; checkpoint 12-15 12:05 | Done (re-check findings 14, 20, 24, 25, 26, 45-46 against the new UI) |
| R2 | Lazy Learn UI restore | Full UI design restored, 100% Postgres-backed, `vite build` + `cargo test` 12/12 + release 17.5MB + smoke M1..M7 GREEN | checkpoint 12-15 13:05 | Done |
| P1 | Exercise Engine v2 | Cronjob-generated exercises, SM-2/Leitner SRS (5 levels, promotion thresholds), IELTS band config (max 8.0 = 35/40) | docs/plan/exercise-engine-v2.md | Planned, not implemented |
| P2 | UI Redesign v3 | WCAG AA typography, scrollbars, quiz UX (timer bar, progress, auto-submit), exercise session flow v2 | docs/plan/ui-redesign-v3.md | Planned, not implemented |
| P3 | Windows-machine e2e | Run `cargo tauri build` (MSIX) + capture real UI screenshots on Windows | MEMORY next-step 12-14 12:30 | Pending (needs a Windows machine) |
| F1 | Cloud sync / multi-device | Out of v1.0 scope; schema leaves the door open | plan §1.2 | Future |
| F2 | Mobile app, accounts/login | Out of v1.0 scope | plan §1.2 | Future |
| F3 | Advanced spaced repetition | v1.0 has basic stats only; SM-2 covered by P1 | plan §1.2 | Future |

---

## 2. Your wishlist — fill in one row per "mong muốn" (this is what I will build)

| ID | Mong muốn cụ thể (your wish) | Mô tả chi tiết (behavior, input/output) | Độ ưu tiên (P0 highest – P3) | Phụ thuộc (depends on) | Ghi chú của bạn |
|---|---|---|---|---|---|
| W-01 | | | | | |
| W-02 | | | | | |
| W-03 | | | | | |
| W-04 | | | | | |
| W-05 | | | | | |

Suggested candidates if you want to start from the plans already researched: W-01 = Exercise Engine v2 (P1), W-02 = UI Redesign v3 (P2), W-03 = MSIX installer + auto-start (M7 remainder), W-04 = Windows e2e screenshots (P3).
