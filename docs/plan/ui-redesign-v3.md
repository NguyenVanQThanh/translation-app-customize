<!-- createdAt: 2026-12-15 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Mistral Vibe -->

# Plan: UI Redesign v3 + Exercise Session Flow v2

## Research findings (2026 sources)

### Typography (WCAG 2.1 AA)
- Body: 16px, line-height 1.5–1.6 (sweet spot for readability)
- Modular scale 1.2–1.333 between levels; 20-25% size increase between nearby levels
- Muted/secondary text must also meet 4.5:1 contrast ratio on dark themes
- Line length: 45–75 chars optimal

### Scrollbars (Tauri WebView = Chromium)
- `::-webkit-scrollbar { width: 8px }` — thin but accessible
- Track: theme bg color, thumb: muted color with 2px border gap, border-radius 4px
- Hover state with transition; also `scrollbar-width: thin` for standard

### Quiz/Exercise UX (Nielsen Norman + Duolingo patterns)
- Timer: visible top bar, non-intrusive, auto-submit on expiry
- Progress: "Question X of Y" + progress bar at top
- Hint: lightbulb icon, limited per session, subtle feedback
- Immediate feedback after each answer with explanation (delay 1-2s for reflection)
- Results screen: animated score ring, per-question breakdown, accuracy, time, restart button
- Multi-question sessions: 5-10 questions per session (not 1)
- Gamification: XP/streak per correct answer

## Changes

### W1 — CSS overhaul (src/styles.css)
- [ ] Body font-size: 15px (from 16px), line-height 1.6
- [ ] Typography scale: h1 clamp(1.5rem, 2.2vw, 1.875rem), h2 clamp(1.125rem, 1.6vw, 1.375rem), h3 1.0625rem
- [ ] Custom scrollbars: `::-webkit-scrollbar` 8px, thumb var(--line) with 2px transparent border, border-radius 4px, hover var(--muted); `scrollbar-width: thin; scrollbar-color: var(--line) transparent`
- [ ] Improve muted text contrast: --muted from #A8AEC8 → #B8BED8 (galaxy), check all 3 themes meet 4.5:1
- [ ] Tighter layout: reduce pane padding 20px→18px, grid gap 16px→14px, stack gap 18px→16px
- [ ] New components: `.progress-bar` (top of exercise), `.timer-chip`, `.hint-btn`, `.feedback-correct`/`.feedback-wrong`, `.score-ring` (SVG circle), `.question-nav` (dots), `.result-summary`
- [ ] Smooth transitions on interactive elements (0.15s ease)
- [ ] File header update

### W2 — Exercise session flow (src/app.js + src/data.js)
- [ ] Multi-question: each exercise becomes a session of 5-10 questions (generate variants or use vocab pool)
- [ ] `startExerciseSession(exIdx)`: shows guide screen first (title, type, level, question count, time limit, "Start" button)
- [ ] During session: top bar with progress "Câu X/Y" + progress bar + timer chip (countdown, e.g. 60s/question)
- [ ] Each question: prompt + input/choices + Hint button (lightbulb, reveals partial answer, -1 XP) + Submit
- [ ] Immediate feedback: correct (green) / wrong (red) + explanation text + "Next" button
- [ ] Timer expiry: auto-mark wrong, show explanation, move on
- [ ] Results screen: score ring (animated), score X/Y, accuracy %, total time, per-question review list (question, your answer, correct answer, explanation), XP earned, "Làm lại" + "Quay lại" buttons
- [ ] record_answer_cmd called per question with correct/incorrect
- [ ] Update practice() to show question count per exercise ("5 câu hỏi · ~3 phút")

### W3 — IELTS test flow upgrade (src/app.js)
- [ ] Apply same session flow to reading/listening tests: guide → questions with timer → results
- [ ] Progress bar, question navigation dots (click to jump)
- [ ] Results: band estimate based on score (using conversion table: 35/40=band 8.0, etc.)

### W4 — Verify + report
- [ ] vite build green, cargo check green
- [ ] tauri build exe
- [ ] Write e2e report to docs/reports/e2e/ui-redesign-v3/report.md
