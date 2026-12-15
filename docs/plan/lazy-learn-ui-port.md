<!-- createdAt: 2026-12-15 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Mistral Vibe -->

# Plan: Port Lazy Learn UI into translation-app-customize

## What changes

Port the single-file **Lazy Learn** responsive design (`docs/plan/lazy-learn-reference.html`,
1294 lines, galaxy/daylight/focus themes, sidebar rail + hash router + mobile bottom nav)
into the existing Tauri v2 dashboard frontend (`index.html` + `src/app.js` + `src/styles.css`).

The existing app already has the same 8 tabs (dashboard, vocab, mindmap, exercises, IELTS,
chat, reports, settings) backed by Rust/Postgres via `invoke()`. This plan replaces the
**visual layer only** — the new design system, layout, and component classes — while keeping
all Tauri `invoke()` calls and DB wiring intact.

## Source → target mapping

| Lazy Learn route | Existing tab | Notes |
|---|---|---|
| `overview` | `dashboard` | Hero + stats grid + activity chart + saved words preview |
| `vocabulary` | `vocab` | Search + topic filter + starred toggle + word list |
| `mindmap` | `mindmap` | Topic cards + detail pane |
| `practice` / `exercise` | `exercises` | Exercise cards + single-exercise form |
| `ielts` / `reading` / `listening` | `ielts` | Test cards + reading/listening panes |
| `chat` | `chat` | Chat log + missions + difficulty select |
| `reports` / `report` | `reports` | Session list + report detail |
| `settings` | `settings` | Theme picker + AI provider/model/hotkey form |
| `translate` | (popup.html) | Quick-translate preview pane (kept in dashboard as a route too) |

## PRs (single PR, one branch `feature/lazy-learn-ui-port`)

This is one cohesive UI change split into 3 worker tasks executed in parallel on disjoint files,
then one integration task. One PR because the files interlock (CSS classes referenced by JS/HTML).

### Task W1 — Design system CSS (`src/styles.css`)
- [ ] Replace `src/styles.css` with the Lazy Learn CSS design tokens + components
- [ ] Keep CSS variables (`--bg`, `--rail`, `--surface`, `--accent`, …) and 3 themes
      (`[data-theme="galaxy"|"daylight"|"focus"]`)
- [ ] Port all component classes: `.shell`, `.sidebar`, `.nav-link`, `.pane`, `.btn`,
      `.field`, `.hero`, `.sky`, `.stat`, `.activity`/`.bar`, `.list-item`, `.word`,
      `.mindmap`/`.topic`, `.message`, `.toast`, `.menu` dialog, `.mobile-nav`, responsive
      breakpoints (`@media max-width`)
- [ ] Add `@media (prefers-color-scheme)` fallback if needed
- **Verify:** `npx vite build` succeeds; no CSS syntax errors

### Task W2 — HTML shell + router (`index.html`, `src/app.js` top section)
- [ ] Rewrite `index.html` body to the Lazy Learn shell: `.shell > .sidebar + .content`,
      `.mobile-nav`, `<dialog id="menu">`, `#toast`, skip link
- [ ] Replace tab-based nav with hash-router (`location.hash`) matching Lazy Learn routes
- [ ] Keep `<script type="module" src="/src/app.js">`
- [ ] Port `render()`, `go()`, `hashchange` listener, `toast()`, global `data-action` click
      delegation, `Ctrl+K` search dialog
- **Verify:** `npx vite build` succeeds

### Task W3 — Data + view renderers (`src/data.js` new, `src/app.js` view functions)
- [ ] Create `src/data.js`: export `routes`, `themes`, `topics`, `dictionary`, `exercises`,
      `passage`, `listeningScript`, `tests`, `chatPrompts`, `missionPool`, `sampleReport`,
      helper fns (`$`, `$$`, `h`, `icon`, `button`, `badge`, `header`, `back`, `empty`,
      `wordList`, `readStorage`/`writeStorage`)
- [ ] Port all view functions (`overview`, `vocabulary`, `mindmap`, `practice`, `exercise`,
      `ielts`, `reading`, `listening`, `chat`, `reports`, `report`, `settings`, `translate`)
      into `src/app.js`, wired to render into `#main`
- [ ] Keep existing Tauri `invoke()` calls inside views where they load DB data
      (dashboard stats, vocab CRUD, chat SSE stream, reports from DB)
- **Verify:** `npx vite build` succeeds; all imports resolve

### Task W4 — Integration & polish (after W1–W3 merge)
- [ ] Wire theme switcher to `document.documentElement.dataset.theme`
- [ ] Ensure `popup.html` still works (it has its own styles — leave unchanged)
- [ ] Add file header comments (`createdAt`/`createdBy`/`updatedAt`/`updatedBy`)
- [ ] Run `npx vite build` and confirm `dist/` output
- **Verify:** build green, no console errors on load

## Dependency graph

```
W1 (styles.css) ──┐
W2 (index.html) ──┼──► W4 (integration + verify)
W3 (data.js + app.js views) ─┘
```

W1, W2, W3 touch disjoint files and can run in parallel. W4 runs after all three.

## Done check

- [ ] `npx vite build` exits 0
- [ ] `index.html` loads with sidebar rail, 3 themes switchable, all 13 routes render
- [ ] Existing Tauri `invoke()` calls still present in `src/app.js` (no backend regression)
- [ ] `popup.html` unchanged and still builds
