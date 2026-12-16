// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-16 | updatedBy: Antigravity
// Lazy Learn Dashboard SPA — full Lazy Learn UI & features backed 100% by PostgreSQL & Tauri IPC.
// Routes: overview, vocabulary, mindmap, practice, exercise, ielts, reading, listening,
//         chat, reports, report, settings, translate.
// The exercise route runs a multi-question session flow (guide → question → feedback → results)
// over the built-in static exercises; DB-generated exercises keep the legacy single/multi form.
// W-A: `state.lang` ('vi' | 'en') drives hint language (meaning-based {vi,en} hints) and the
// translate-mode default (EN-VI vs EN-EN).

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  routes, themes, exercises, exerciseTypeMeta,
  $, $$, h, icon, button, iconButton, tile, badge, header, back, empty,
  readStorage, writeStorage, toast, sky, confirmDialog,
} from "./data.js";

const state = {
  route: "overview",
  theme: readStorage("theme", "galaxy"),
  lang: readStorage("lang", "vi"),
  starredIds: readStorage("starred_ids", []),
  onlyStarred: false,
  showAddVocab: false,
  showTopicForms: false,
  query: "",
  vocabTopicId: null,
  allVocab: [],
  dbVocab: [],
  dbTopics: [],
  dbLinks: [],
  topicCounts: new Map(),
  selectedTopicId: null,
  vocabProgressMap: new Map(),
  exerciseLevelFilter: 0,
  // W1: unified vocabulary & SRS progress filters (level filter + sort) and per-question AI hint cache.
  progressLevel: 0,
  progressSort: "recent",
  activeExercise: null,
  session: null,
  attempts: readStorage("exercise_attempts", {}),
  // W3: IELTS session flow (guide → test → results). Separate from W2's state.session.
  ieltsSession: null,
  readPane: "passage",
  currentConv: null,
  chatMode: "mistral",
  chatDifficulty: "easy",
  chatMissions: [],
  chatLogs: [],
  chatAllDone: false,
  chatSpeakReplies: false,
  chatBusy: false,
  activeStreamEl: null,
  isRecording: false,
  mediaStream: null,
  audioCtx: null,
  pcmChunks: [],
  dbReviews: [],
  activeReport: null,
  settingsCache: {},
  // W-A: `language` stays "" until the user picks a mode manually; the translate view
  // then defaults to state.lang (vi → EN-VI, en → EN-EN).
  translation: { input: "", language: "", result: "", enEn: "", enVi: "" },
};

/** W-A: resolve a question's hint to the active UI language (supports legacy string hints). */
function hintText(q) {
  const hint = q?.hint;
  if (!hint) return "";
  if (typeof hint === "string") return hint;
  return hint[state.lang] ?? hint.vi ?? "";
}

/** W1: sentinel stored in an aiExplanation/aiHint cache slot while the AI call is in flight. */
const AI_LOADING = "__loading__";

/** W1: render a cached AI text block (explanation or hint) in a border-left accent box. */
function aiBoxHtml(text, label) {
  if (!text) return "";
  if (text === AI_LOADING) {
    return `<div class="explanation-box ai-explanation" style="border-left:3px solid var(--accent)"><b>${icon("psychology")} ${h(label)}:</b> <span class="muted">Đang tạo…</span></div>`;
  }
  return `<div class="explanation-box ai-explanation" style="border-left:3px solid var(--accent)"><b>${icon("psychology")} ${h(label)}:</b> ${h(text)}</div>`;
}

// --- DB status banner ---
async function checkDbStatus() {
  const banner = $("#db-banner");
  if (!banner) return true;
  try {
    const st = await invoke("db_status_cmd");
    if (!st.connected) {
      banner.hidden = false;
      banner.innerHTML = `<span>CSDL đang offline: ${h(st.error || "Hãy bật Docker Postgres (docker compose up -d db)")}</span>
        <button class="btn primary small" id="db-retry" type="button">Kết nối lại CSDL</button>`;
      banner.querySelector("#db-retry").addEventListener("click", async () => {
        try {
          await invoke("reconnect_db_cmd");
          banner.hidden = true;
          void render();
        } catch (e) {
          banner.querySelector("span").textContent = "Kết nối lại thất bại: " + e;
        }
      });
      return false;
    }
    banner.hidden = true;
    return true;
  } catch (e) {
    banner.hidden = false;
    banner.textContent = "Lỗi kết nối backend: " + e;
    return false;
  }
}

// --- Speech & Shared Helpers ---
let activeAudio = null;

/** Speak English text via Rust WindowsPowerShellTts WAV first, falling back to Web SpeechSynthesis.
 * 1. Cancel any active audio playback and invoke `voice_tts_wav_cmd`.
 * 2. Play the WAV Blob with URL cleanup on finish/error.
 * 3. Fall back to `window.speechSynthesis` only if Rust TTS fails.
 */
async function speak(text, onError = () => toast("Không phát được giọng đọc.")) {
  const clean = String(text ?? "").trim();
  if (!clean) return false;
  try {
    // 1. Stop previous audio and synthesize WAV via Rust backend.
    if (activeAudio) {
      activeAudio.pause();
      activeAudio = null;
    }
    const bytes = await invoke("voice_tts_wav_cmd", { text: clean });
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "audio/wav" }));
    const audio = new Audio(url);
    activeAudio = audio;
    // 2. Revoke Blob URL after playback ends or errors.
    const cleanup = () => {
      URL.revokeObjectURL(url);
      if (activeAudio === audio) activeAudio = null;
    };
    audio.onended = cleanup;
    audio.onerror = () => {
      cleanup();
      onError();
    };
    await audio.play();
    return true;
  } catch {
    // 3. Browser fallback when Rust TTS is unavailable.
    if ("speechSynthesis" in window) {
      try {
        const u = new SpeechSynthesisUtterance(clean);
        u.lang = "en-US";
        u.rate = 0.92;
        u.onerror = onError;
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(u);
        return true;
      } catch {
        onError();
        return false;
      }
    }
    onError();
    return false;
  }
}

function pendingRemaining(g) {
  const total = Number(g?.total_count ?? g?.total ?? 0);
  const done = Number(g?.completed_count ?? g?.done ?? 0);
  return Math.max(0, total - done);
}

function levelBadge(vocabId, progressMap) {
  const p = progressMap?.get(vocabId) || {};
  const level = p.level ?? 1;
  const points = p.points ?? 0;
  return `<span class="badge l${level}" data-level-vocab="${vocabId}" title="Cấp ${level} · ${points} điểm">L${level} · ${points}đ</span>`;
}

function dbWordList(rows, progressMap, { withStar = false, withDelete = false, withProgressMeta = false } = {}) {
  if (!rows.length) return empty("Chưa có từ vựng nào phù hợp.");
  return `<ul class="list">${rows
    .map((v) => {
      const starred = state.starredIds.includes(v.id);
      const metaParts = [v.pos, v.pronunciation, v.translation_vi].filter(Boolean);
      const p = progressMap?.get(v.id) || { correct_count: 0, wrong_count: 0, last_reviewed: null };
      const last = p.last_reviewed ? new Date(p.last_reviewed).toLocaleString("vi-VN") : "Chưa ôn lần nào";
      return `<li class="list-item word">
        <div>
          <span class="list-label">${h(v.headword)} ${levelBadge(v.id, progressMap)}</span>
          ${metaParts.length ? `<span class="list-meta">${h(metaParts.join(" · "))}</span>` : ""}
          ${v.definition_en ? `<span class="list-meta">${h(v.definition_en)}</span>` : ""}
          ${withProgressMeta ? `<span class="list-meta">Đúng: <b>${p.correct_count ?? 0}</b> · Sai: <b>${p.wrong_count ?? 0}</b> · Lần ôn cuối: ${h(last)}</span>` : ""}
        </div>
        <div class="row">
          ${iconButton("volume_up", "Phát âm " + v.headword, "speak-db", `data-text="${h(v.headword)}"`)}
          ${withStar ? iconButton("star", starred ? "Bỏ đánh dấu" : "Đánh dấu từ", "star-vocab", `data-id="${v.id}" aria-pressed="${starred}"`) : ""}
          ${withDelete ? iconButton("trash", "Xóa từ " + v.headword, "delete-vocab", `data-id="${v.id}" data-word="${h(v.headword)}"`, "danger-ghost") : ""}
        </div>
      </li>`;
    })
    .join("")}</ul>`;
}

async function recordAnswerForWord(wordText, correct) {
  if (!wordText) return;
  try {
    const rows = await invoke("search_vocab_cmd", { q: wordText, topicId: null });
    const row = rows.find((v) => v.headword.toLowerCase() === wordText.toLowerCase()) || rows[0];
    if (!row) return;
    const p = await invoke("record_answer_cmd", { vocabId: row.id, correct });
    state.vocabProgressMap.set(row.id, p);
    const badgeEl = document.querySelector(`[data-level-vocab="${row.id}"]`);
    if (badgeEl) {
      badgeEl.className = `badge l${p.level ?? 1}`;
      badgeEl.textContent = `L${p.level ?? 1} · ${p.points ?? 0}đ`;
      badgeEl.title = `Cấp ${p.level ?? 1} · ${p.points ?? 0} điểm`;
    }
  } catch {
    /* ignore if word is not in personal study list */
  }
}

// --- Screenshot capture of results screens (html2canvas → PNG via Rust) ---
/** Render a results DOM node to PNG with html2canvas and save it through the Rust backend.
 * 1. Dynamically import html2canvas so a missing bundle never breaks the app build.
 * 2. Render the target element to a canvas at 2x scale, convert to a PNG data URL.
 * 3. Invoke `save_screenshot_cmd` to write the file, then toast the saved path.
 */
async function captureResults(targetId) {
  const el = document.getElementById(targetId);
  if (!el) {
    toast("Không tìm thấy vùng kết quả để chụp.");
    return;
  }
  toast("Đang chụp màn hình…");
  try {
    // 1. Lazy-load html2canvas (pure JS, safe inside the Tauri WebView).
    const { default: html2canvas } = await import("html2canvas");
    // 2. Canvas at 2x scale for a crisp PNG; transparent background keeps the theme.
    const canvas = await html2canvas(el, { backgroundColor: null, scale: 2 });
    const dataUrl = canvas.toDataURL("image/png");
    // 3. Persist via Rust command and confirm with the returned path.
    const filename = `results-${Date.now()}`;
    const path = await invoke("save_screenshot_cmd", { dataUrl, filename });
    toast(`Đã lưu ảnh chụp màn hình: ${path}`);
  } catch (e) {
    toast("Chụp màn hình thất bại: " + e);
  }
}

// --- 1. Overview ---
async function overview() {
  if (!(await checkDbStatus())) {
    return header("Tổng quan", "Kết nối PostgreSQL để xem tiến độ học tập.") + empty("CSDL hiện đang offline.");
  }
  const [s, recentRows, progressRows, pendingGens] = await Promise.all([
    invoke("dashboard_stats_cmd"),
    invoke("search_vocab_cmd", { q: "", topicId: null }),
    invoke("get_all_vocab_progress_cmd").catch(() => []),
    invoke("get_pending_generations_cmd").catch(() => []),
  ]);

  const progressMap = new Map((progressRows || []).map((p) => [p.vocab_id ?? p.id, p]));
  state.vocabProgressMap = progressMap;
  const newest3 = (recentRows || []).slice(0, 3);

  const incompleteCount = (pendingGens || []).reduce((a, g) => a + pendingRemaining(g), 0);
  const pendingBanner = incompleteCount > 0
    ? `<div class="banner info" role="status"><span>Bạn có ${incompleteCount} bài tập chưa hoàn thành từ đợt trước</span>${button("Tiếp tục luyện", { to: "practice", style: "primary" })}</div>`
    : "";

  const minutes = Array.isArray(s.daily_minutes_7d) && s.daily_minutes_7d.length ? s.daily_minutes_7d : [0, 0, 0, 0, 0, 0, 0];
  const labels = Array.isArray(s.daily_labels_7d) && s.daily_labels_7d.length ? s.daily_labels_7d : ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
  const maxAxis = Math.max(30, Math.ceil(Math.max(...minutes, 0) / 10) * 10);
  const chart = `<div class="activity" role="img" aria-label="${minutes.map((x, i) => `${labels[i]} ${x} phút`).join(", ")}">
    <div class="axis" aria-hidden="true"><span>${maxAxis}</span><span>${Math.round((maxAxis * 2) / 3)}</span><span>${Math.round(maxAxis / 3)}</span><span>0</span></div>
    <div class="bars" aria-hidden="true">${minutes.map((n, i) => `<div class="bar ${i === minutes.length - 1 ? "highlight" : ""}" style="--height:${Math.max(2, (n / maxAxis) * 100)}%" title="${h(labels[i])} · ${n} phút"></div>`).join("")}</div>
    <div class="days" aria-hidden="true">${labels.map((x) => `<span>${h(x)}</span>`).join("")}</div></div>`;

  const stats = [
    [s.vocab_count, "Từ đã lưu", "book_2", ""],
    [`${s.exercises_done} / ${s.exercises_done + s.exercises_pending}`, "Bài đã làm", "edit_note", "mint"],
    [`${Math.round(s.total_usage_sec / 60)} phút`, "Thời gian học", "bar_chart", "warm"],
  ];

  return header("Tổng quan", "Tiến độ học của bạn trong 7 ngày qua.") + pendingBanner + `<div class="stack">
    <section class="hero" aria-labelledby="hero-title">${sky()}<div class="hero-copy">
      ${badge("Gợi ý hôm nay")}<h2 class="hero-title" id="hero-title">Luyện nói theo tình huống</h2>
      <p>Thực hành giao tiếp tiếng Anh theo nhiệm vụ với AI.</p>
      ${button("Bắt đầu luyện nói", { to: "chat", symbol: "mic", style: "primary" })}
    </div></section>
    <div class="grid cols-3 dashboard-stats">${stats.map(([n, label, ic, color]) => `<div class="pane stat">${tile(ic, color)}<div><p>${label}</p><strong>${n}</strong></div></div>`).join("")}</div>
    <div class="grid split stack-at-tablet">
      <section class="pane"><div class="pane-head"><h2>Thời gian học</h2>${badge("7 ngày qua")}</div><p class="muted small">Số phút hoạt động mỗi ngày</p>${chart}</section>
      <section class="pane"><div class="pane-head"><h2>Từ mới lưu</h2>${button("Xem tất cả", { to: "vocabulary", style: "quiet" })}</div>
      ${dbWordList(newest3, progressMap)}</section>
    </div></div>`;
}

// --- 2. Vocabulary & SRS Progress ---

/** Build the 3-card SRS progress summary strip from the full vocabulary list.
 * 1. Tally total words, per-level counts (L1-L5), and sum of levels.
 * 2. Compute average level and return the 3-column summary HTML.
 */
function buildVocabSummaryHtml(allRows, progressMap) {
  // 1. Aggregate level distribution across all saved words.
  const total = (allRows || []).length;
  const perLevel = [0, 0, 0, 0, 0, 0];
  let levelSum = 0;
  for (const v of allRows || []) {
    const rawLevel = progressMap?.get(v.id)?.level ?? 1;
    const l = Math.min(5, Math.max(1, Number(rawLevel) || 1));
    perLevel[l]++;
    levelSum += l;
  }
  // 2. Render summary stat cards.
  const avgLevel = total ? (levelSum / total).toFixed(1) : "0.0";
  return `<div class="grid cols-3 dashboard-stats" style="margin-bottom:16px">
    <div class="pane stat">${tile("book_2", "")}<div><p>Tổng số từ</p><strong>${total}</strong></div></div>
    <div class="pane stat">${tile("trending_up", "mint")}<div><p>Cấp trung bình</p><strong>L${avgLevel}</strong></div></div>
    <div class="pane stat"><div><p>Số từ theo cấp</p><div class="row" style="flex-wrap:wrap;gap:6px">${[1, 2, 3, 4, 5].map((l) => badge(`L${l}: ${perLevel[l]}`, "l" + l)).join("")}</div></div></div>
  </div>`;
}

/** Apply starred filter, SRS level filter, and sort order to vocabulary rows.
 * 1. Filter by `state.onlyStarred` when active.
 * 2. Filter by `state.progressLevel` (1..5) using `state.vocabProgressMap`.
 * 3. Sort by `state.progressSort` (`level` | `points` | `recent`).
 */
function filteredVocabRows(rows) {
  // 1. Starred filter.
  let list = state.onlyStarred ? (rows || []).filter((v) => state.starredIds.includes(v.id)) : (rows || []).slice();
  // 2. SRS level filter.
  const level = Number(state.progressLevel) || 0;
  if (level > 0) {
    list = list.filter((v) => {
      const l = Math.min(5, Math.max(1, Number(state.vocabProgressMap.get(v.id)?.level) || 1));
      return l === level;
    });
  }
  // 3. Sort order (`recent` preserves DB order).
  const sort = state.progressSort || "recent";
  if (sort === "points") {
    list.sort((a, b) => {
      const pa = state.vocabProgressMap.get(a.id) || {};
      const pb = state.vocabProgressMap.get(b.id) || {};
      return (Number(pb.points) || 0) - (Number(pa.points) || 0) || (Number(pb.level) || 1) - (Number(pa.level) || 1);
    });
  } else if (sort === "level") {
    list.sort((a, b) => {
      const pa = state.vocabProgressMap.get(a.id) || {};
      const pb = state.vocabProgressMap.get(b.id) || {};
      return (Number(pb.level) || 1) - (Number(pa.level) || 1) || (Number(pb.points) || 0) - (Number(pa.points) || 0);
    });
  }
  return list;
}

/** Render the unified Vocabulary & SRS Progress screen.
 * 1. Load topics, full vocabulary list (for summary), filtered query rows, and SRS progress map.
 * 2. Build the 3-card summary strip and filter/sort/add-word controls.
 * 3. Render the filtered word list with SRS badges, review counts, and action buttons.
 */
async function vocabulary() {
  if (!(await checkDbStatus())) return header("Từ vựng & Tiến trình", "CSDL đang offline.") + empty("Hãy kết nối PostgreSQL.");
  // 1. Load topics, full vocab list, active query rows, and SRS progress.
  const hasFilter = Boolean(state.query || state.vocabTopicId);
  const [[topics], allRows, progressRows] = await Promise.all([
    invoke("topics_cmd"),
    invoke("search_vocab_cmd", { q: "", topicId: null }),
    invoke("get_all_vocab_progress_cmd").catch(() => []),
  ]);
  const rows = hasFilter
    ? await invoke("search_vocab_cmd", { q: state.query, topicId: state.vocabTopicId })
    : allRows;
  state.dbTopics = topics || [];
  state.allVocab = allRows || [];
  state.dbVocab = rows || [];
  state.vocabProgressMap = new Map((progressRows || []).map((p) => [p.vocab_id ?? p.id, p]));

  // 2. Build summary strip and filter controls.
  const summaryHtml = buildVocabSummaryHtml(state.allVocab, state.vocabProgressMap);
  const visible = filteredVocabRows(state.dbVocab);
  const level = Number(state.progressLevel) || 0;
  const sort = state.progressSort || "recent";
  const countText = visible.length === state.allVocab.length
    ? `${visible.length} từ`
    : `${visible.length}/${state.allVocab.length} từ`;

  // 3. Render unified Vocabulary & Progress page.
  return header("Từ vựng & Tiến trình", "Tra cứu, quản lý từ đã lưu và theo dõi cấp độ ôn tập (L1–L5).", button("Dịch nhanh", { to: "translate", symbol: "translate" })) +
    `<div id="vocab-summary">${summaryHtml}</div>` +
    `<div class="stack">
    <section class="pane stack compact">
      <div class="filters">
        <label class="field-label"><span>Tìm từ hoặc nghĩa</span><input class="field" id="word-query" type="search" value="${h(state.query)}" placeholder="Ví dụ: compatible"></label>
        <label class="field-label"><span>Chủ đề</span><select class="field" id="word-topic">
          <option value="">Tất cả chủ đề</option>
          ${state.dbTopics.map((t) => `<option value="${t.id}" ${state.vocabTopicId === t.id ? "selected" : ""}>${h(t.icon ? t.icon + " " : "")}${h(t.name)}</option>`).join("")}
        </select></label>
      </div>
      <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:10px">
        <div class="row" role="group" aria-label="Lọc theo cấp" style="flex-wrap:wrap;gap:6px">
          ${[0, 1, 2, 3, 4, 5].map((l) => button(l === 0 ? "Tất cả" : "L" + l, { action: "progress-filter-level", attr: `data-level="${l}" aria-pressed="${level === l}"`, style: (level === l ? "primary" : "quiet") + " small" })).join("")}
        </div>
        <div class="row" role="group" aria-label="Sắp xếp" style="flex-wrap:wrap;gap:6px">
          ${button("Mới lưu", { action: "progress-sort", attr: `data-sort="recent" aria-pressed="${sort === "recent"}"`, style: (sort === "recent" ? "primary" : "quiet") + " small" })}
          ${button("Cấp độ", { action: "progress-sort", attr: `data-sort="level" aria-pressed="${sort === "level"}"`, style: (sort === "level" ? "primary" : "quiet") + " small" })}
          ${button("Điểm", { action: "progress-sort", attr: `data-sort="points" aria-pressed="${sort === "points"}"`, style: (sort === "points" ? "primary" : "quiet") + " small" })}
        </div>
      </div>
      <div class="pane-head" style="margin-bottom:0">
        <label class="row"><input type="checkbox" id="only-starred" ${state.onlyStarred ? "checked" : ""}> Chỉ hiện từ đánh dấu</label>
        ${button("+ Thêm từ mới", { action: "toggle-add-vocab", style: "quiet" })}
      </div>
      <form id="add-vocab-form" class="stack compact" ${state.showAddVocab ? "" : "hidden"}>
        <div class="grid cols-2">
          <input class="field" name="headword" required placeholder="Từ tiếng Anh (vd: resilient)" />
          <input class="field" name="pos" placeholder="Từ loại (noun/verb/adj)" />
          <input class="field" name="definition_en" placeholder="Nghĩa tiếng Anh" />
          <input class="field" name="translation_vi" placeholder="Nghĩa tiếng Việt" />
        </div>
        <div class="row">
          <select class="field" name="topic_id">
            <option value="">Không gắn chủ đề</option>
            ${state.dbTopics.map((t) => `<option value="${t.id}">${h(t.name)}</option>`).join("")}
          </select>
          <button type="submit" class="btn primary">Lưu từ</button>
        </div>
      </form>
    </section>
    <section class="pane">
      <div class="pane-head"><h2>Từ vựng trong CSDL</h2><p id="word-count" class="small muted" role="status">${countText}</p></div>
      <div id="word-results">${dbWordList(visible, state.vocabProgressMap, { withStar: true, withDelete: true, withProgressMeta: true })}</div>
    </section>
  </div>`;
}

/** Refresh vocabulary results (and optionally summary stats) in place without losing input focus.
 * 1. Query backend for active search/topic filters and update `state.allVocab` + `#vocab-summary` when requested.
 * 2. Apply client-side starred, level, and sort filters via `filteredVocabRows`.
 * 3. Patch `#word-count` and `#word-results` in place.
 */
async function refreshVocabResults({ reloadAll = false } = {}) {
  // 1. Fetch filtered rows (and full list for summary if needed).
  const rows = await invoke("search_vocab_cmd", { q: state.query, topicId: state.vocabTopicId });
  state.dbVocab = rows || [];
  if (reloadAll || (!state.query && !state.vocabTopicId)) {
    state.allVocab = (!state.query && !state.vocabTopicId)
      ? state.dbVocab
      : await invoke("search_vocab_cmd", { q: "", topicId: null });
    const summaryEl = $("#vocab-summary");
    if (summaryEl) summaryEl.innerHTML = buildVocabSummaryHtml(state.allVocab, state.vocabProgressMap);
  }
  // 2. Apply client-side filters and sort.
  const visible = filteredVocabRows(state.dbVocab);
  // 3. Patch count and list in place.
  const totalCount = state.allVocab.length || state.dbVocab.length;
  const count = $("#word-count");
  if (count) {
    count.textContent = visible.length === totalCount ? `${visible.length} từ` : `${visible.length}/${totalCount} từ`;
  }
  const res = $("#word-results");
  if (res) res.innerHTML = dbWordList(visible, state.vocabProgressMap, { withStar: true, withDelete: true, withProgressMeta: true });
}

// --- 3. Mindmap (Lazy Learn CSS Tree + PostgreSQL Topics/Links) ---
async function mindmap() {
  if (!(await checkDbStatus())) return header("Sơ đồ chủ đề", "CSDL đang offline.") + empty("Hãy kết nối PostgreSQL.");
  const [[topics, links], progressRows] = await Promise.all([
    invoke("topics_cmd"),
    invoke("get_all_vocab_progress_cmd").catch(() => []),
  ]);
  state.dbTopics = topics || [];
  state.dbLinks = links || [];
  state.vocabProgressMap = new Map((progressRows || []).map((p) => [p.vocab_id ?? p.id, p]));

  const countPairs = await Promise.all(
    state.dbTopics.map((t) =>
      invoke("search_vocab_cmd", { q: "", topicId: t.id })
        .then((r) => [t.id, (r || []).length])
        .catch(() => [t.id, 0])
    )
  );
  state.topicCounts = new Map(countPairs);
  // 2. Parent topics also count vocab from their descendants (recursive), so a root
  //    like "IELTS Preparation" shows the total words of Reading/Listening children.
  const childrenOf = (pid) => state.dbTopics.filter((t) => t.parent_id === pid);
  const countWithDescendants = (t) => {
    let total = state.topicCounts.get(t.id) ?? 0;
    for (const c of childrenOf(t.id)) total += countWithDescendants(c);
    return total;
  };
  for (const t of state.dbTopics) {
    if (t.parent_id === null) state.topicCounts.set(t.id, countWithDescendants(t));
  }

  if (!state.selectedTopicId || !state.dbTopics.some((t) => t.id === state.selectedTopicId)) {
    state.selectedTopicId = state.dbTopics[0]?.id ?? null;
  }

  const opts = state.dbTopics.map((t) => `<option value="${t.id}">${h((t.icon ? t.icon + " " : "") + t.name)}</option>`).join("");
  const detailHtml = await buildTopicDetailHtml(state.selectedTopicId);

  return header("Sơ đồ chủ đề", "Chọn một chủ đề để xem các từ được liên kết.", badge(`${state.dbTopics.length} chủ đề`)) + `<div class="grid split">
    <section class="pane stack compact">
      <div class="pane-head" style="margin-bottom:0">
        <h2>Chủ đề học</h2>
        ${button("+ Chủ đề", { action: "toggle-topic-forms", style: "quiet" })}
      </div>
      <div id="topic-forms" class="stack compact" ${state.showTopicForms ? "" : "hidden"}>
        <form id="add-topic-form" class="row">
          <input class="field" name="name" required placeholder="Tên chủ đề mới…" />
          <select class="field" name="parent_id"><option value="">Chủ đề gốc</option>${opts}</select>
          <button class="btn primary" type="submit">Thêm</button>
        </form>
        <form id="add-link-form" class="row">
          <select class="field" name="from_topic">${opts}</select>
          <select class="field" name="to_topic">${opts}</select>
          <input class="field" name="relation" value="related" placeholder="Quan hệ" style="max-width:120px" />
          <button class="btn" type="submit">Liên kết</button>
        </form>
      </div>
      <div class="mindmap">
        <div class="core">Từ vựng của bạn</div>
        <div class="trunk"></div>
        <div class="branches">
        ${state.dbTopics
          .map((t) => {
            const wc = state.topicCounts.get(t.id) ?? 0;
            return `<button class="topic" type="button" data-action="pick-topic" data-id="${t.id}" aria-pressed="${t.id === state.selectedTopicId}">
              ${h((t.icon ? t.icon + " " : "") + t.name)}<span>${wc} từ</span>
            </button>`;
          })
          .join("") || empty("Chưa có chủ đề nào.")}
        </div>
      </div>
    </section>
    <section class="pane" id="topic-detail">${detailHtml}</section>
  </div>`;
}

async function buildTopicDetailHtml(topicId) {
  const topic = state.dbTopics.find((t) => t.id === topicId);
  if (!topic) return empty("Chọn một chủ đề để xem từ vựng.");
  const [vocabRows, exRows] = await Promise.all([
    invoke("search_vocab_cmd", { q: "", topicId }),
    invoke("exercises_cmd", { topicId }),
  ]);
  const parentTopic = topic.parent_id ? state.dbTopics.find((t) => t.id === topic.parent_id) : null;
  const childTopics = state.dbTopics.filter((t) => t.parent_id === topic.id);
  const linkedTopics = state.dbLinks
    .filter((l) => l.from_topic === topic.id || l.to_topic === topic.id)
    .map((l) => {
      const otherId = l.from_topic === topic.id ? l.to_topic : l.from_topic;
      return { other: state.dbTopics.find((t) => t.id === otherId), relation: l.relation };
    })
    .filter((x) => x.other);

  const relChips = [
    parentTopic ? `<button type="button" class="chip" data-action="pick-topic" data-id="${parentTopic.id}">Thuộc: ${h(parentTopic.name)}</button>` : "",
    ...childTopics.map((c) => `<button type="button" class="chip" data-action="pick-topic" data-id="${c.id}">Nhánh: ${h(c.name)}</button>`),
    ...linkedTopics.map((x) => `<button type="button" class="chip" data-action="pick-topic" data-id="${x.other.id}">${h(x.relation)}: ${h(x.other.name)}</button>`),
  ].filter(Boolean);

  return `
    <div class="pane-head"><h2>${h((topic.icon ? topic.icon + " " : "") + topic.name)}</h2>${badge(`${vocabRows.length} từ`)}</div>
    ${relChips.length ? `<div class="chips" style="margin-bottom:12px">${relChips.join("")}</div>` : ""}
    ${dbWordList(vocabRows, state.vocabProgressMap)}
    ${exRows.length ? `<div class="stack compact" style="margin-top:14px"><h3>Bài tập (${exRows.length})</h3>
      <ul class="list">${exRows.map((e) => `<li class="list-item"><span>${h(e.title)}</span>${badge(exerciseTypeMeta(e.type)[0])}</li>`).join("")}</ul></div>` : ""}
    <div class="actions" style="margin-top:14px">
      ${button("Mở trong Từ vựng", { action: "topic-words", symbol: "arrow_forward", attr: `data-id="${topic.id}"` })}
      ${button("Xóa chủ đề", { action: "delete-topic", style: "quiet", attr: `data-id="${topic.id}" data-name="${h(topic.name)}" data-count="${vocabRows.length}"` })}
    </div>`;
}

// --- 4. Practice & Exercise Player ---
async function practice() {
  if (!(await checkDbStatus())) return header("Bài tập", "CSDL đang offline.") + empty("Hãy kết nối PostgreSQL.");
  const [dbExs, [topics], pendingGens] = await Promise.all([
    invoke("exercises_cmd", { topicId: null }),
    invoke("topics_cmd").catch(() => [[]]),
    invoke("get_pending_generations_cmd").catch(() => []),
  ]);
  const topicMap = new Map((topics || []).map((t) => [t.id, t.name]));
  const levelFilter = state.exerciseLevelFilter || 0;
  const filtered = (dbExs || []).filter((e) => !levelFilter || (e.level ?? 1) === levelFilter);

  const builtinCards = `<section class="pane" style="margin-bottom:16px">
    <div class="pane-head"><h2>Bài luyện có sẵn</h2>${badge(exercises.length + " bài")}</div>
    <div class="grid cols-3">${exercises
      .map((e, idx) => {
        const [typeLabel, ic, tone] = exerciseTypeMeta(e.type);
        const qCount = e.questions.length;
        const estMin = Math.max(1, Math.round((qCount * e.timePerQuestion) / 60));
        const done = state.attempts[e.id];
        return `<article class="pane item-card">
          ${tile(ic, tone)}
          <div class="row">${badge(typeLabel)} ${badge("Cấp " + e.level, "l" + e.level)} ${badge(e.topic)}${done ? badge(`Đã làm ${done.score}/${done.total}`, "mint") : ""}</div>
          <h2>${h(e.title)}</h2>
          <p class="small muted">${qCount} câu hỏi · ~${estMin} phút</p>
          ${button("Làm bài", { action: "open-exercise", symbol: "arrow_forward", attr: `data-idx="${idx}"`, style: "primary" })}
        </article>`;
      })
      .join("")}</div></section>`;

  const filterBar = `<div class="row" role="group" aria-label="Lọc bài tập theo cấp" style="margin-bottom:14px">
    ${[0, 1, 2, 3].map((l) => button(l === 0 ? "Tất cả" : "Cấp " + l, { action: "filter-level", attr: `data-level="${l}" aria-pressed="${levelFilter === l}"`, style: levelFilter === l ? "primary" : "quiet" })).join("")}
  </div>`;

  const cards = filtered.length
    ? `<div class="grid cols-3">${filtered
        .map((e) => {
          const [typeLabel, ic, tone] = exerciseTypeMeta(e.type);
          const lvl = Math.min(3, Math.max(1, e.level ?? 1));
          const topicName = e.topic_id ? topicMap.get(e.topic_id) : "";
          const qCount = Array.isArray(e.payload?.questions)
            ? e.payload.questions.length
            : Array.isArray(e.payload?.parts?.[0]?.questions)
            ? e.payload.parts[0].questions.length
            : 1;
          return `<article class="pane item-card">
            ${tile(ic, tone)}
            <div class="row">${badge(typeLabel)} ${badge("Cấp " + lvl, "l" + lvl)}${topicName ? `<span class="small muted">${h(topicName)}</span>` : ""}</div>
            <h2>${h(e.title)}</h2>
            <p class="small muted">${qCount} câu hỏi · ~${Math.max(1, qCount)} phút</p>
            ${button("Làm bài", { action: "open-db-exercise", symbol: "arrow_forward", attr: `data-id="${e.id}"`, style: "primary" })}
          </article>`;
        })
        .join("")}</div>`
    : empty("Không có bài nào ở cấp này.");

  const pendingSection = (pendingGens || []).length
    ? `<section class="pane" style="margin-top:16px"><div class="pane-head"><h2>Đợt bài tập đã tạo</h2>${badge(pendingGens.length + " đợt", "pending")}</div>
      <ul class="list">${pendingGens.map((g) => `<li class="list-item"><div><span class="list-label">Đợt bài tập #${g.id}</span>
        <span class="list-meta">còn ${pendingRemaining(g)}/${g.total_count} chưa hoàn thành</span></div>
        ${pendingRemaining(g) > 0 ? badge("Chưa xong", "pending") : badge("Xong", "mint")}</li>`).join("")}</ul></section>`
    : "";

  return header(
    "Bài tập",
    "Chọn bài luyện từ vựng, ngữ pháp hoặc dịch câu.",
    button("Tạo đợt bài tập", { action: "gen-exercises-now", symbol: "auto_awesome" })
  ) + builtinCards + filterBar + cards + pendingSection;
}

function renderExerciseQuestionsForm(exId, questions, kind) {
  return `<form id="db-exercise-form" class="stack compact" data-id="${exId}" data-kind="${kind}">
    ${questions
      .map(
        (q, idx) => `<fieldset class="question">
        <legend lang="en">${idx + 1}. ${h(q.q)}</legend>
        ${Array.isArray(q.options)
          ? q.options
              .map(
                (opt) => `<label class="choice" lang="en"><input type="radio" name="q${idx}" value="${h(opt)}" required><span>${h(opt)}</span></label>`
              )
              .join("")
          : `<input class="field" name="q${idx}" required lang="en" placeholder="Nhập câu trả lời…">`}
      </fieldset>`
      )
      .join("")}
    <div><button type="submit" class="btn primary">Nộp bài</button></div>
    <p id="exercise-feedback" role="status" class="result"></p>
  </form>`;
}

// --- 4b. Multi-question exercise session flow (guide → question → feedback → results) ---

/** Current built-in exercise of the running session, or null. */
function sessionExercise() {
  const s = state.session;
  return s ? exercises[s.exIdx] || null : null;
}

/** Stop the per-question countdown interval if it is running. */
function clearSessionTimer() {
  const s = state.session;
  if (s?.timerId) {
    clearInterval(s.timerId);
    s.timerId = null;
  }
}

/** Start a 1s countdown for the current question; ticks update only the timer chip
 *  (in place, to preserve input focus) and auto-marks the question wrong at 0s.
 * 1. Reset timeLeft from the exercise config and clear any old interval.
 * 2. Every second decrement timeLeft and patch the chip text/danger class.
 * 3. At 0, clear the timer and grade the question as wrong.
 */
function startSessionTimer() {
  const s = state.session;
  if (!s) return;
  clearSessionTimer();
  // 1. Fresh countdown for the current question.
  s.timeLeft = sessionExercise()?.timePerQuestion ?? 60;
  s.timerId = setInterval(() => {
    const cur = state.session;
    if (!cur || cur.phase !== "question") return;
    // 2. Tick: decrement and update the chip without a full re-render.
    cur.timeLeft = Math.max(0, cur.timeLeft - 1);
    const chip = $("#session-timer");
    const val = $("#session-timer-val");
    if (val) val.textContent = `${cur.timeLeft}s`;
    if (chip) chip.classList.toggle("danger", cur.timeLeft < 10);
    // 3. Expiry: auto-mark wrong and move to feedback.
    if (cur.timeLeft <= 0) {
      clearSessionTimer();
      void submitSessionAnswer(true);
    }
  }, 1000);
}

/** Normalize a free-text answer for comparison: lowercase, strip trailing punctuation. */
function normalizeSessionAnswer(str) {
  return String(str ?? "").toLowerCase().replace(/[.!?]+$/g, "").trim();
}

/** Check a given answer against the question's accepted answer(s). */
function isSessionAnswerCorrect(q, given) {
  const accepted = Array.isArray(q.answer) ? q.answer : [q.answer];
  const norm = normalizeSessionAnswer(given);
  return accepted.some((a) => normalizeSessionAnswer(a) === norm);
}

/** XP value of a question: vocab level from the SRS progress map when linked, else exercise level. */
function sessionQuestionXp(ex, q) {
  if (q.vocabId != null && state.vocabProgressMap.has(Number(q.vocabId))) {
    return Number(state.vocabProgressMap.get(Number(q.vocabId))?.level ?? ex.level);
  }
  return ex.level;
}

/** Grade the current question and enter the feedback phase.
 * 1. Read the given answer from the choice radios or the text input.
 * 2. Mark correct unless the timer expired (forcedWrong).
 * 3. Push the result, record it via record_answer_cmd for the linked vocabId, re-render.
 */
async function submitSessionAnswer(forcedWrong = false) {
  const s = state.session;
  const ex = sessionExercise();
  if (!s || !ex || s.phase !== "question") return;
  const q = ex.questions[s.currentQ];
  // 1. Collect the given answer from the DOM.
  let given = "";
  if (q.type === "choice") {
    given = document.querySelector('input[name="session-answer"]:checked')?.value || "";
  } else {
    given = $("#session-answer-input")?.value || "";
  }
  // 2. Grade and stop the countdown.
  const correct = !forcedWrong && isSessionAnswerCorrect(q, given);
  clearSessionTimer();
  s.answers.push({ given, correct, hintUsed: s.hintShown });
  // 3. SRS point recording for the linked dictionary entry (best effort).
  if (q.vocabId != null) {
    try {
      const p = await invoke("record_answer_cmd", { vocabId: Number(q.vocabId), correct });
      if (p) state.vocabProgressMap.set(Number(q.vocabId), p);
    } catch {
      /* static vocabId may not exist in the DB — ignore */
    }
  }
  s.phase = "feedback";
  await render();
}

/** Advance after feedback: next question, or results when the last question is done.
 * 1. On the last question, switch to results and persist the attempt (state.attempts + record_attempt_cmd).
 * 2. Otherwise increment currentQ, reset the hint, restart the timer.
 */
async function nextSessionQuestion() {
  const s = state.session;
  const ex = sessionExercise();
  if (!s || !ex || s.phase !== "feedback") return;
  clearSessionTimer();
  if (s.currentQ >= ex.questions.length - 1) {
    // 1. Session finished: mark exercise as completed and record the attempt.
    s.phase = "results";
    const score = s.answers.filter((a) => a.correct).length;
    state.attempts[ex.id] = { score, total: ex.questions.length, at: Date.now() };
    writeStorage("exercise_attempts", state.attempts);
    try {
      await invoke("record_attempt_cmd", {
        exerciseId: ex.id,
        score,
        maxScore: ex.questions.length,
        answers: { given: s.answers.map((a) => a.given) },
        durationSec: Math.max(1, Math.round((Date.now() - s.startedAt) / 1000)),
      });
    } catch {
      /* static exercise id may not exist in the DB — local attempt is still kept */
    }
  } else {
    // 2. Move to the next question with a fresh timer.
    s.currentQ++;
    s.hintShown = false;
    s.phase = "question";
    startSessionTimer();
  }
  await render();
}

/** W1: reveal the hint area for the current question. Hints are unlimited — no XP penalty;
 *  hintsUsed only feeds the stats on the results screen. */
function useSessionHint() {
  const s = state.session;
  if (!s || s.phase !== "question") return;
  s.hintShown = true;
  s.hintsUsed++;
  void render();
}

/** Open a built-in exercise: reset the session and show the guide screen first. */
function openExerciseSession(exIdx) {
  clearSessionTimer();
  const ex = exercises[exIdx];
  if (!ex) return;
  state.activeExercise = null;
  state.session = {
    exIdx,
    currentQ: 0,
    answers: [],
    hintsUsed: 0,
    hintShown: false,
    aiHints: {},
    startedAt: Date.now(),
    timeLeft: ex.timePerQuestion,
    timerId: null,
    phase: "guide",
  };
  go("exercise");
}

/** Restart the current session from the guide screen. */
function restartExerciseSession() {
  const s = state.session;
  if (s) openExerciseSession(s.exIdx);
}

/** Leave the exercise view: stop the timer, clear session state, back to practice. */
function backToPractice() {
  clearSessionTimer();
  state.session = null;
  state.activeExercise = null;
  go("practice");
}

/** Navigation dots under the question: answered dots colored by result, current highlighted. */
function sessionDotsHtml(s, total) {
  const dots = Array.from({ length: total }, (_, i) => {
    let cls = "dot";
    if (i < s.currentQ && s.answers[i]) cls += s.answers[i].correct ? " correct" : " wrong";
    else if (i === s.currentQ && s.phase === "question") cls += " current";
    return `<span class="${cls}"></span>`;
  }).join("");
  return `<div class="question-dots" aria-hidden="true">${dots}</div>`;
}

/** Guide screen: exercise meta, rules, and the start button. */
function renderSessionGuide(ex, typeLabel) {
  const qCount = ex.questions.length;
  const estMin = Math.max(1, Math.round((qCount * ex.timePerQuestion) / 60));
  return header(ex.title, typeLabel, back("practice")) + `<section class="pane guide-card">
    <h2>${h(ex.title)}</h2>
    <div class="row" style="justify-content:center">${badge(typeLabel)} ${badge("Cấp " + ex.level, "l" + ex.level)} ${badge(ex.topic)}</div>
    <div class="meta">
      <span>${icon("quiz")} ${qCount} câu hỏi</span>
      <span>${icon("schedule")} ${ex.timePerQuestion}s / câu</span>
      <span>${icon("timer")} ~${estMin} phút</span>
    </div>
    <ul class="list" style="text-align:left;max-width:440px;margin:0 auto">
      <li class="list-item"><span>Mỗi câu có timer ${ex.timePerQuestion}s — hết giờ tự động tính sai.</span></li>
      <li class="list-item"><span>${icon("lightbulb")} Hint không giới hạn (kể cả gợi ý AI) — không trừ XP.</span></li>
      <li class="list-item"><span>Trả lời đúng +XP theo cấp từ vựng.</span></li>
    </ul>
    <div class="actions" style="justify-content:center;margin-top:16px">
      ${button("Bắt đầu làm bài", { action: "start-session", symbol: "play_arrow", style: "primary" })}
    </div>
  </section>`;
}

/** Question screen: top bar (counter + progress + timer), prompt, input, hint, submit. */
function renderSessionQuestion(ex, typeLabel) {
  const s = state.session;
  const total = ex.questions.length;
  const q = ex.questions[s.currentQ];
  const pct = Math.round(((s.currentQ + 1) / total) * 100);
  const inputHtml = q.type === "choice"
    ? `<fieldset class="question">${(q.options || [])
        .map((o) => `<label class="choice" lang="en"><input type="radio" name="session-answer" value="${h(o)}"><span>${h(o)}</span></label>`)
        .join("")}</fieldset>`
    : `<label class="field-label"><span>Câu trả lời</span><input class="field" id="session-answer-input" lang="en" autocomplete="off" placeholder="Nhập câu trả lời…"></label>`;
  return header(ex.title, typeLabel, back("practice")) + `
    <div class="session-topbar">
      <strong>Câu ${s.currentQ + 1}/${total}</strong>
      <div class="progress-track" role="progressbar" aria-valuenow="${s.currentQ + 1}" aria-valuemin="0" aria-valuemax="${total}"><div class="progress-fill" style="width:${pct}%"></div></div>
      <span class="timer-chip${s.timeLeft < 10 ? " danger" : ""}" id="session-timer">${icon("schedule")}<span id="session-timer-val">${s.timeLeft}s</span></span>
    </div>
    <section class="pane stack">
      <h2 lang="en">${h(q.prompt)}</h2>
      ${inputHtml}
      ${s.hintShown ? `<div class="explanation-box">${icon("lightbulb")} ${hintText(q) ? `Gợi ý: ${h(hintText(q))}` : "Câu này chưa có gợi ý tĩnh — dùng Gợi ý AI bên dưới."}
        <div class="row" style="margin-top:6px">${button("Gợi ý AI", { action: "ai-hint", symbol: "psychology", style: "hint-btn", attr: s.aiHints[s.currentQ] === AI_LOADING ? "disabled" : "" })}</div>
        ${aiBoxHtml(s.aiHints[s.currentQ], "Gợi ý AI")}
      </div>` : ""}
      <div class="row">
        ${button("Gợi ý", { action: "use-hint", symbol: "lightbulb", style: "hint-btn" })}
        ${button("Nộp bài", { action: "submit-answer", symbol: "check", style: "primary" })}
      </div>
      ${sessionDotsHtml(s, total)}
    </section>`;
}

/** Feedback screen: green/red verdict, correct answer, explanation, next button. */
function renderSessionFeedback(ex, typeLabel) {
  const s = state.session;
  const total = ex.questions.length;
  const q = ex.questions[s.currentQ];
  const last = s.answers[s.answers.length - 1] || { given: "", correct: false };
  const accepted = Array.isArray(q.answer) ? q.answer : [q.answer];
  const isLast = s.currentQ >= total - 1;
  const pct = Math.round(((s.currentQ + 1) / total) * 100);
  return header(ex.title, typeLabel, back("practice")) + `
    <div class="session-topbar">
      <strong>Câu ${s.currentQ + 1}/${total}</strong>
      <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
      <span class="timer-chip">${icon("check")}</span>
    </div>
    <section class="pane stack">
      <div class="feedback ${last.correct ? "correct" : "wrong"}" role="status">
        <strong>${last.correct ? "Chính xác!" : "Chưa đúng."}</strong>
        <div>Đáp án đúng: <b lang="en">${h(accepted.join(" / "))}</b>${last.given && !last.correct ? ` — bạn trả lời: <b lang="en">${h(last.given)}</b>` : ""}</div>
      </div>
      <div class="explanation-box"><b>Giải thích:</b> ${h(q.explanation)}</div>
      ${aiBoxHtml(last.aiExplanation, "Giải thích AI")}
      <div class="actions">
        ${button("Giải thích bằng AI", { action: "ai-explain", symbol: "psychology", style: "quiet", attr: last.aiExplanation === AI_LOADING ? "disabled" : "" })}
        ${button(isLast ? "Xem kết quả" : "Câu tiếp theo", { action: "next-question", symbol: "arrow_forward", style: "primary" })}
      </div>
      ${sessionDotsHtml(s, total)}
    </section>`;
}

/** Results screen: animated score ring, stats, per-question review, restart/back buttons. */
function renderSessionResults(ex, typeLabel) {
  const s = state.session;
  const total = ex.questions.length;
  const score = s.answers.filter((a) => a.correct).length;
  const pct = Math.round((score / total) * 100);
  const elapsedSec = Math.max(1, Math.round((Date.now() - s.startedAt) / 1000));
  // W1: hints are unlimited, so hintsUsed no longer deducts XP.
  const xp = s.answers.reduce((sum, a, i) => sum + (a.correct ? sessionQuestionXp(ex, ex.questions[i]) : 0), 0);
  const r = 52;
  const circ = 2 * Math.PI * r;
  const ring = `<svg class="score-ring" width="140" height="140" viewBox="0 0 140 140" role="img" aria-label="Đúng ${pct}%">
    <circle cx="70" cy="70" r="${r}" fill="none" stroke="var(--line)" stroke-width="12"/>
    <circle cx="70" cy="70" r="${r}" fill="none" stroke="var(--mint)" stroke-width="12" stroke-linecap="round"
      stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${(circ * (1 - pct / 100)).toFixed(2)}"
      transform="rotate(-90 70 70)" style="transition:stroke-dashoffset .8s ease"/>
    <text x="70" y="68" text-anchor="middle" font-size="26" font-weight="700" fill="var(--text)">${pct}%</text>
    <text x="70" y="90" text-anchor="middle" font-size="12" fill="var(--muted)">${score}/${total} câu</text>
  </svg>`;
  const stats = [
    [`${score}/${total}`, "Điểm"],
    [`${pct}%`, "Độ chính xác"],
    [`${Math.floor(elapsedSec / 60)}:${String(elapsedSec % 60).padStart(2, "0")}`, "Thời gian"],
    [`${s.hintsUsed}`, "Hint đã dùng"],
    [`${xp} XP`, "Điểm kinh nghiệm"],
  ];
  const review = ex.questions
    .map((q, i) => {
      const a = s.answers[i] || { given: "", correct: false };
      const accepted = Array.isArray(q.answer) ? q.answer : [q.answer];
      return `<li class="list-item">
        <div>
          <span class="list-label">${i + 1}. <span lang="en">${h(q.prompt)}</span> ${a.correct ? icon("check") : badge("Sai", "pending")}</span>
          <span class="list-meta">Bạn trả lời: <b lang="en">${h(a.given || "—")}</b> · Đáp án: <b lang="en">${h(accepted.join(" / "))}</b></span>
          <span class="list-meta">${h(q.explanation)}</span>
        </div>
      </li>`;
    })
    .join("");
  return header(ex.title, typeLabel, back("practice")) + `<div class="stack" id="session-results">
    <section class="pane result-card">
      <h2>Kết quả bài làm</h2>
      ${ring}
      <div class="grid cols-3" style="margin-top:16px">${stats.map(([n, label]) => `<div class="pane stat"><strong>${h(n)}</strong><p class="muted small">${h(label)}</p></div>`).join("")}</div>
      <div class="actions" style="justify-content:center;margin-top:16px">
        ${button("Làm lại", { action: "restart-session", symbol: "replay", style: "primary" })}
        ${button("Chụp màn hình", { action: "capture-results", symbol: "photo_camera", attr: 'data-target="session-results"' })}
        ${button("Quay lại", { action: "back-to-practice", symbol: "arrow_back", style: "quiet" })}
      </div>
    </section>
    <section class="pane">
      <div class="pane-head"><h2>Xem lại từng câu</h2>${badge(total + " câu")}</div>
      <ul class="list">${review}</ul>
    </section>
  </div>`;
}

/** Render the exercise route for the running session according to its phase. */
function renderSession() {
  const s = state.session;
  const ex = sessionExercise();
  if (!s || !ex) return header("Làm bài", "Chưa chọn bài tập.", back("practice")) + empty("Hãy chọn một bài từ danh sách.");
  const [typeLabel] = exerciseTypeMeta(ex.type);
  if (s.phase === "guide") return renderSessionGuide(ex, typeLabel);
  if (s.phase === "question") return renderSessionQuestion(ex, typeLabel);
  if (s.phase === "feedback") return renderSessionFeedback(ex, typeLabel);
  return renderSessionResults(ex, typeLabel);
}

function exercise() {
  if (state.session) return renderSession();
  const ex = state.activeExercise;
  if (!ex) return header("Làm bài", "Chưa chọn bài tập.", back("practice")) + empty("Hãy chọn một bài từ danh sách.");
  const [typeLabel] = exerciseTypeMeta(ex.type);
  const p = ex.payload || {};

  if (ex.type === "ai_conversation") {
    const scenario = p.scenario ?? "Thực hành hội thoại tiếng Anh theo tình huống.";
    return header(ex.title, typeLabel, back("practice")) + `<section class="pane stack prose">
      <h2>Tình huống luyện nói</h2>
      <p>${h(scenario)}</p>
      <div>${button("Bắt đầu luyện nói", { action: "start-chat-from-exercise", symbol: "mic", style: "primary", attr: `data-scenario="${h(scenario)}"` })}</div>
    </section>`;
  }

  if (ex.type === "ielts_reading") {
    const questions = p.questions || p.parts?.[0]?.questions || [];
    const passageText = (p.passages || []).join("\n\n") || p.passage || "";
    return header(ex.title, typeLabel, back("practice")) + `<div class="grid split">
      <section class="pane prose" style="white-space:pre-wrap"><h2>Bài đọc</h2><div lang="en">${h(passageText)}</div></section>
      <section class="pane"><div class="pane-head"><h2>Câu hỏi</h2>${badge(questions.length + " câu")}</div>
        ${renderExerciseQuestionsForm(ex.id, questions, "multi")}
      </section>
    </div>`;
  }

  if (ex.type === "ielts_listening") {
    const questions = p.questions || p.parts?.[0]?.questions || [];
    const transcript = p.transcript || p.parts?.[0]?.transcript || "";
    return header(ex.title, typeLabel, back("practice")) + `<div class="grid split">
      <section class="pane"><div class="pane-head"><h2>Đoạn nghe</h2>${tile("headphones", "mint")}</div>
        <div class="audio-box">
          ${button("Phát đoạn nghe", { action: "speak-db", symbol: "volume_up", style: "primary", attr: `data-text="${h(transcript)}"` })}
          <span class="muted small">Nghe câu hỏi và điền đáp án</span>
        </div>
        ${transcript ? `<details><summary>Transcript luyện tập</summary><p class="prose" lang="en">${h(transcript)}</p></details>` : ""}
      </section>
      <section class="pane"><div class="pane-head"><h2>Câu hỏi</h2>${badge(questions.length + " câu")}</div>
        ${renderExerciseQuestionsForm(ex.id, questions, "multi")}
      </section>
    </div>`;
  }

  const promptText = p.prompt ?? p.sentence ?? p.source_en ?? "";
  const options = Array.isArray(p.options) ? p.options : null;
  return header(ex.title, typeLabel, back("practice")) + `<section class="pane stack prose">
    <h2>Trả lời câu hỏi</h2>
    <p lang="en">${h(promptText)}</p>
    ${p.hint ? `<p class="muted small">Gợi ý: ${h(hintText(p))}</p>` : ""}
    <form id="db-exercise-form" class="stack compact" data-id="${ex.id}" data-kind="single">
      ${options
        ? `<fieldset class="question">${options.map((o) => `<label class="choice" lang="en"><input type="radio" name="answer" value="${h(o)}" required><span>${h(o)}</span></label>`).join("")}</fieldset>`
        : `<label class="field-label"><span>Câu trả lời</span><input required class="field" name="answer" lang="en" placeholder="Nhập câu trả lời"></label>`}
      <div><button type="submit" class="btn primary">Nộp bài</button></div>
      <p id="exercise-feedback" role="status" class="result"></p>
    </form></section>`;
}

// --- 5. IELTS Exam Mode (session flow: guide → test → results) ---

/** Flatten a test's parts into an ordered question list with stable keys `p{part}_q{i}`.
 * 1. Walk each part's questions in order.
 * 2. Attach a stable key so answers can be saved per question across navigation.
 */
function ieltsFlatQuestions(t) {
  const parts = Array.isArray(t.parts) ? t.parts : [];
  const flat = [];
  parts.forEach((pt, pi) => {
    (pt.questions || []).forEach((q, qi) => {
      flat.push({ ...q, key: `p${pi}_q${qi}` });
    });
  });
  return flat;
}

function ieltsTimeLimitMin(s) {
  return s.test.duration_min || (s.kind === "reading" ? 60 : 30);
}

function fmtClock(sec) {
  return `${Math.floor(sec / 60)}:${String(Math.max(0, sec) % 60).padStart(2, "0")}`;
}

/** Create a fresh IELTS session in the guide phase (timer not started yet). */
function newIeltsSession(t, kind) {
  stopIeltsTimer();
  return {
    kind,
    test: t,
    questions: ieltsFlatQuestions(t),
    currentQ: 0,
    answers: {},
    // W1: unlimited hints per question key (static + AI), counted for stats only.
    hints: {},
    hintsUsed: 0,
    startedAt: null,
    timeLeft: (t.duration_min || (kind === "reading" ? 60 : 30)) * 60,
    timerId: null,
    phase: "guide",
    played: false,
    result: null,
  };
}

function stopIeltsTimer() {
  const s = state.ieltsSession;
  if (s?.timerId) clearInterval(s.timerId);
  if (s) s.timerId = null;
}

/** Band estimate from raw score using the IELTS conversion table (per skill). */
function ieltsBandEstimate(kind, score) {
  const table =
    kind === "listening"
      ? [[35, 8.0], [32, 7.5], [30, 7.0], [27, 6.5], [23, 6.0]]
      : [[35, 8.0], [33, 7.5], [30, 7.0], [27, 6.5], [23, 6.0]];
  for (const [min, band] of table) if (score >= min) return band;
  return 5.5;
}

/** Move guide → test: stamp start time and start the countdown (auto-submits at 0). */
function beginIeltsTest() {
  const s = state.ieltsSession;
  if (!s || s.phase !== "guide") return;
  s.phase = "test";
  s.currentQ = 0;
  s.startedAt = Date.now();
  s.timeLeft = ieltsTimeLimitMin(s) * 60;
  s.timerId = setInterval(ieltsTick, 1000);
  void render();
}

function ieltsTick() {
  const s = state.ieltsSession;
  if (!s || s.phase !== "test") return;
  if (s.timeLeft > 0) s.timeLeft--;
  // Update only the chip in place so an in-progress text input keeps focus.
  const chip = $("#ielts-timer-chip");
  if (chip) {
    chip.textContent = "⏱ " + fmtClock(s.timeLeft);
    chip.classList.toggle("danger", s.timeLeft <= 60);
  }
  if (s.timeLeft <= 0) {
    stopIeltsTimer();
    void submitIelts(true);
  }
}

/** Grade all answers, record vocab progress per answer, and move to results phase.
 * 1. Compare each saved answer (case-insensitive) against the answer key.
 * 2. Call record_answer_cmd for each question's answer word when one exists.
 * 3. Store score / band / per-question review on the session and re-render.
 */
async function submitIelts(auto = false) {
  const s = state.ieltsSession;
  if (!s || s.phase !== "test") return;
  stopIeltsTimer();
  let score = 0;
  const review = s.questions.map((q, i) => {
    const given = String(s.answers[q.key] ?? "").trim();
    const ans = String(q.answer ?? "").trim();
    const ok = ans !== "" && given.toLowerCase() === ans.toLowerCase();
    if (ok) score++;
    if (ans) void recordAnswerForWord(ans, ok);
    return { n: q.n ?? i + 1, q: q.q, given, answer: ans, ok, explanation: q.explanation ?? q.hint ?? "" };
  });
  s.phase = "results";
  s.result = {
    auto,
    score,
    total: s.questions.length,
    timeUsedSec: s.startedAt ? Math.round((Date.now() - s.startedAt) / 1000) : 0,
    band: ieltsBandEstimate(s.kind, score),
    review,
  };
  if (state.route === "reading" || state.route === "listening") void render();
}

function ieltsSkillLabel(kind) {
  return kind === "listening" ? "Listening" : "Reading";
}

/** Guide screen: title, skill, band target, question count, time limit, rules, start button. */
function ieltsGuideHtml(s) {
  const t = s.test;
  const mins = ieltsTimeLimitMin(s);
  return header(t.title, `IELTS ${ieltsSkillLabel(s.kind)} · Đề luyện`, back("ielts")) + `<section class="pane guide-card stack compact" style="max-width:620px">
    <h2>${h(t.title)}</h2>
    <div class="meta">
      <span>Kỹ năng: <b>IELTS ${ieltsSkillLabel(s.kind)}</b></span>
      <span>Band mục tiêu: <b>${Number(t.band_target ?? 7).toFixed(1)}</b></span>
      <span>Số câu: <b>${s.questions.length}</b></span>
      <span>Thời gian: <b>${mins} phút</b></span>
    </div>
    <ul class="prose small muted" style="text-align:left">
      ${s.kind === "listening" ? "<li>Đoạn nghe chỉ được phát <b>1 lượt</b> duy nhất.</li>" : ""}
      <li>Đồng hồ bắt đầu tính khi bạn nhấn <b>Bắt đầu</b>.</li>
      <li>Khi hết giờ, bài làm sẽ tự động được nộp.</li>
      <li>Bạn có thể nhảy giữa các câu bằng các chấm điều hướng bên trên câu hỏi.</li>
    </ul>
    <div>${button("Bắt đầu", { action: "start-ielts", symbol: "play_arrow", style: "primary" })}</div>
  </section>`;
}

/** Top bar shared by the test screen: "Câu X/Y" label + progress bar + timer chip + nav dots. */
function ieltsProgressHtml(s) {
  const total = s.questions.length;
  const idx = s.currentQ;
  const answered = s.questions.filter((q) => String(s.answers[q.key] ?? "").trim() !== "").length;
  const pct = total ? Math.round(((idx + 1) / total) * 100) : 0;
  return `<div class="session-topbar">
    <span class="small" id="ielts-progress-label" role="status">Câu ${idx + 1}/${total}</span>
    <div class="progress-track" aria-hidden="true"><div class="progress-fill" style="width:${pct}%"></div></div>
    <span class="timer-chip ${s.timeLeft <= 60 ? "danger" : ""}" id="ielts-timer-chip">⏱ ${fmtClock(s.timeLeft)}</span>
  </div>
  <div class="question-dots" role="group" aria-label="Điều hướng câu hỏi">
    ${s.questions
      .map((q, i) => {
        const cls = ["dot", i === idx ? "current" : "", String(s.answers[q.key] ?? "").trim() !== "" ? "correct" : ""].join(" ");
        return `<button type="button" class="${cls}" data-action="ielts-goto" data-q="${i}" aria-label="Câu ${i + 1}${String(s.answers[q.key] ?? "").trim() !== "" ? " (đã trả lời)" : ""}"></button>`;
      })
      .join("")}
  </div>
  <p class="small muted" id="ielts-answered-label" role="status">Đã trả lời ${answered}/${total}</p>`;
}

/** One question with its choices; inputs carry data-action="ielts-answer" for the change listener. */
function ieltsQuestionHtml(s) {
  const q = s.questions[s.currentQ];
  if (!q) return empty("Đề chưa có câu hỏi nào.");
  const idx = s.currentQ;
  const saved = String(s.answers[q.key] ?? "");
  const qType = q.type || "short_answer";
  const choices = Array.isArray(q.options)
    ? q.options
    : qType === "true_false_not_given"
    ? ["TRUE", "FALSE", "NOT GIVEN"]
    : qType === "yes_no_not_given"
    ? ["YES", "NO", "NOT GIVEN"]
    : null;
  const total = s.questions.length;
  // W1: unlimited hints — static hint (if any) plus an AI hint fetched on demand.
  const hintState = s.hints?.[q.key] || {};
  const aiHint = s.hints?.[q.key]?.ai || "";
  return `<fieldset class="question">
    <legend lang="en">${q.n ?? idx + 1}. ${h(q.q)}</legend>
    ${choices
      ? choices
          .map(
            (opt) => `<label class="choice" lang="en"><input type="radio" name="ielts-current-q" value="${h(opt)}" data-action="ielts-answer" data-key="${q.key}" ${saved === opt ? "checked" : ""}><span>${h(opt)}</span></label>`
          )
          .join("")
      : `<input class="field" value="${h(saved)}" data-action="ielts-answer" data-key="${q.key}" lang="en" placeholder="Nhập đáp án…">`}
  </fieldset>
  ${hintState.shown ? `<div class="explanation-box">${icon("lightbulb")} ${hintText(q) ? `Gợi ý: ${h(hintText(q))}` : "Câu này chưa có gợi ý tĩnh — dùng Gợi ý AI bên dưới."}
    <div class="row" style="margin-top:6px">${button("Gợi ý AI", { action: "ielts-ai-hint", symbol: "psychology", style: "hint-btn", attr: aiHint === AI_LOADING ? "disabled" : "" })}</div>
    ${aiBoxHtml(aiHint, "Gợi ý AI")}
  </div>` : ""}
  <div class="row" style="margin-top:14px;flex-wrap:wrap">
    ${button("Gợi ý", { action: "ielts-use-hint", symbol: "lightbulb", style: "hint-btn" })}
    ${button("Câu trước", { action: "ielts-prev", symbol: "arrow_back", attr: idx === 0 ? "disabled" : "" })}
    ${button("Câu sau", { action: "ielts-next", symbol: "arrow_forward", attr: idx >= total - 1 ? "disabled" : "" })}
    ${button(`Nộp bài`, { action: "submit-ielts", symbol: "check", style: "primary" })}
  </div>`;
}

/** Reading test screen: passage/questions pane toggle preserved, one question at a time. */
function ieltsReadingTestHtml(s) {
  const t = s.test;
  const parts = Array.isArray(t.parts) ? t.parts : [];
  return header(t.title, `READING · ${ieltsTimeLimitMin(s)} phút`, back("ielts")) + `<div class="stack">
    <div class="reading-tools actions" aria-label="Phần hiển thị trên điện thoại">
      ${button("Bài đọc", { action: "reading-pane", attr: `data-pane="passage" aria-controls="reading-passage" aria-pressed="${state.readPane === "passage"}"`, style: state.readPane === "passage" ? "primary" : "" })}
      ${button("Câu hỏi", { action: "reading-pane", attr: `data-pane="questions" aria-controls="reading-questions" aria-pressed="${state.readPane === "questions"}"`, style: state.readPane === "questions" ? "primary" : "" })}
    </div>
    <div class="grid split reading-grid" data-pane="${state.readPane}">
      <section class="pane reading-passage prose" id="reading-passage">
        <div class="pane-head"><h2 lang="en">${h(t.title)}</h2></div>
        ${t.passage_text ? `<div lang="en" style="white-space:pre-wrap">${h(t.passage_text)}</div>` : ""}
        ${parts
          .map((pt, pi) => `<div class="stack compact" style="margin-top:${pi ? "16px" : "0"}">
            ${pt.passage_title || pt.title ? `<h3>${h(pt.passage_title || pt.title)}</h3>` : ""}
            ${pt.passage || pt.passage_text ? `<div lang="en" style="white-space:pre-wrap">${h(pt.passage || pt.passage_text)}</div>` : ""}
          </div>`)
          .join("")}
      </section>
      <section class="pane reading-questions" id="reading-questions">
        <div class="pane-head"><h2>Câu hỏi</h2>${badge(s.questions.length + " câu")}</div>
        ${ieltsProgressHtml(s)}
        ${ieltsQuestionHtml(s)}
      </section>
    </div>
  </div>`;
}

/** Listening test screen: play button preserved (1 listen), timer keeps running during playback. */
function ieltsListeningTestHtml(s) {
  const t = s.test;
  const parts = Array.isArray(t.parts) ? t.parts : [];
  const transcript = parts.map((pt) => pt.transcript || "").filter(Boolean).join("\n\n");
  return header(t.title, `LISTENING · ${ieltsTimeLimitMin(s)} phút`, back("ielts")) + `<div class="grid split">
    <section class="pane">
      <div class="pane-head"><h2 lang="en">${h(t.title)}</h2>${tile("headphones", "mint")}</div>
      <div class="audio-box">
        ${button(s.played ? "Đã phát" : "Phát đoạn nghe", { action: "play-db-listening", symbol: "volume_up", style: "primary", attr: s.played ? "disabled" : "" })}
        <span class="muted small">1 lượt nghe</span>
      </div>
      ${transcript ? `<details><summary>Transcript luyện tập</summary><p class="prose" lang="en" style="white-space:pre-wrap">${h(transcript)}</p></details>` : ""}
    </section>
    <section class="pane reading-questions" id="listening-questions">
      <div class="pane-head"><h2>Câu hỏi</h2>${badge(s.questions.length + " câu")}</div>
      ${ieltsProgressHtml(s)}
      ${ieltsQuestionHtml(s)}
    </section>
  </div>`;
}

/** Results screen: score, band estimate, accuracy, time used, per-question review, restart. */
function ieltsResultsHtml(s) {
  const r = s.result;
  const t = s.test;
  if (!r) return empty("Chưa có kết quả.");
  const pct = r.total ? Math.round((r.score / r.total) * 100) : 0;
  const stats = [
    [`${r.score}/${r.total}`, "Điểm", "check_circle", "mint"],
    [`${pct}%`, "Độ chính xác", "percent", ""],
    [fmtClock(r.timeUsedSec), "Thời gian làm", "schedule", "warm"],
    [r.band.toFixed(1), "Band ước tính", "emoji_events", ""],
  ];
  return header(t.title, `Kết quả · IELTS ${ieltsSkillLabel(s.kind)}`, back("ielts")) + `<div class="stack" id="ielts-results">
    <section class="pane result-card stack compact">
      <div class="pane-head" style="justify-content:center"><h2>Kết quả bài làm</h2>${badge(`Band ước tính ${r.band.toFixed(1)}`, "mint")}</div>
      ${r.auto ? `<p class="muted small" role="status">Hết giờ — bài đã được nộp tự động.</p>` : ""}
      <div class="grid cols-4" style="margin:14px 0">${stats.map(([n, label, ic, color]) => `<div class="pane stat">${tile(ic, color)}<div><p>${label}</p><strong>${n}</strong></div></div>`).join("")}</div>
      <div class="actions" style="justify-content:center">
        ${button("Làm lại", { action: "restart-ielts", symbol: "replay", style: "primary" })}
        ${button("Chụp màn hình", { action: "capture-results", symbol: "photo_camera", attr: 'data-target="ielts-results"' })}
        ${button("Về trang IELTS", { to: "ielts", style: "quiet" })}
      </div>
    </section>
    <section class="pane">
      <div class="pane-head"><h2>Xem lại từng câu</h2>${badge(r.total + " câu")}</div>
      <ul class="list">${r.review
        .map(
          (rv, ri) => `<li class="list-item">
            <div><span class="list-label" lang="en">${rv.n}. ${h(rv.q)}</span>
            <span class="list-meta">Bạn chọn: <b lang="en">${rv.given ? h(rv.given) : "—"}</b> · Đáp án: <b lang="en">${h(rv.answer)}</b></span>
            ${aiBoxHtml(rv.aiExplanation, "Giải thích AI")}
            <div class="row" style="margin-top:6px">${button("Giải thích câu này bằng AI", { action: "ai-explain-ielts", symbol: "psychology", style: "quiet", attr: `data-idx="${ri}"${rv.aiExplanation === AI_LOADING ? " disabled" : ""}` })}</div></div>
            ${rv.ok ? badge("Đúng", "mint") : badge("Sai", "pending")}
          </li>`
        )
        .join("")}</ul>
    </section>
  </div>`;
}

async function renderIeltsExam(skill) {
  if (!(await checkDbStatus())) return header(`IELTS ${ieltsSkillLabel(skill)}`, "CSDL đang offline.", back("ielts")) + empty("Hãy kết nối PostgreSQL.");
  if (!state.ieltsSession || state.ieltsSession.kind !== skill || state.ieltsSession.test.skill !== skill) {
    const tests = await invoke("ielts_tests_cmd", { skill }).catch(() => []);
    const t = Array.isArray(tests) && tests.length ? tests[0] : null;
    if (!t) {
      return header(`IELTS ${ieltsSkillLabel(skill)}`, "Chưa có đề nào trong CSDL.", back("ielts")) +
        empty("Hãy quay lại IELTS và nhấn 'Tạo đề mới ở band này'.");
    }
    state.ieltsSession = newIeltsSession(t, skill);
  }
  const s = state.ieltsSession;
  if (s.phase === "guide") return ieltsGuideHtml(s);
  if (s.phase === "results") return ieltsResultsHtml(s);
  return s.kind === "reading" ? ieltsReadingTestHtml(s) : ieltsListeningTestHtml(s);
}

async function ielts() {
  if (!(await checkDbStatus())) return header("IELTS", "CSDL đang offline.") + empty("Hãy kết nối PostgreSQL.");
  const [dbTests, ieltsCfg] = await Promise.all([
    invoke("ielts_tests_cmd", { skill: null }),
    invoke("get_ielts_config_cmd").catch(() => ({ band_target: 7.0 })),
  ]);
  const tests = dbTests || [];
  const readingCount = tests.filter((t) => t.skill === "reading").length;
  const listeningCount = tests.filter((t) => t.skill === "listening").length;
  const bandTarget = Number(ieltsCfg?.band_target ?? 7.0);
  const bands = [];
  for (let b = 5.0; b <= 8.0 + 1e-9; b += 0.5) bands.push(Math.round(b * 10) / 10);

  return header("IELTS", "Chọn kỹ năng để luyện đề IELTS Academic Reading & Listening.") + `
    <section class="pane stack compact" style="margin-bottom:16px">
      <div class="pane-head"><h2>Band mục tiêu</h2>${badge("Band " + bandTarget.toFixed(1))}</div>
      <div class="row align-end">
        <label class="field-label"><span>Band IELTS</span><select class="field" id="ielts-band">${bands.map((b) => `<option value="${b}" ${b === bandTarget ? "selected" : ""}>${b.toFixed(1)}</option>`).join("")}</select></label>
        <label class="field-label"><span>Kỹ năng</span><select class="field" id="ielts-skill"><option value="reading">Reading</option><option value="listening">Listening</option></select></label>
        ${button("Tạo đề mới ở band này", { action: "gen-ielts", symbol: "auto_awesome", style: "primary" })}
      </div>
      <p class="muted small" id="ielts-gen-msg" role="status"></p>
    </section>
    <div class="grid cols-2" style="margin-bottom:16px">
      <article class="pane item-card">
        ${tile("book_2", "")}${badge(`${readingCount} đề · Band ${bandTarget.toFixed(1)}`)}
        <h2>Reading</h2>
        <p class="muted">Đọc bài đọc học thuật và trả lời các dạng câu hỏi IELTS Reading.</p>
        ${button("Mở đề Reading", { to: "reading", symbol: "arrow_forward", style: "primary" })}
      </article>
      <article class="pane item-card">
        ${tile("headphones", "mint")}${badge(`${listeningCount} đề · Band ${bandTarget.toFixed(1)}`)}
        <h2>Listening</h2>
        <p class="muted">Nghe đoạn hội thoại/bài giảng (1 lượt) và trả lời câu hỏi.</p>
        ${button("Mở đề Listening", { to: "listening", symbol: "arrow_forward", style: "primary" })}
      </article>
    </div>
    <section class="pane"><div class="pane-head"><h2>Đề trong CSDL</h2>${badge(tests.length + " đề")}</div>
      <ul class="list">${tests.map((t) => `<li class="list-item"><div><span class="list-label">${h(t.title)}</span>
        <span class="list-meta">${h(t.skill)} · ${t.duration_min} phút ${t.band_target ? `· Band ${Number(t.band_target).toFixed(1)}` : ""}</span></div>
        ${button("Mở đề", { action: "open-db-test", attr: `data-id="${t.id}"` })}</li>`).join("") || "<li class='muted'>Chưa có đề nào.</li>"}</ul>
    </section>`;
}

// --- 6. AI Chat + Voice + Missions ---
async function chat() {
  if (!(await checkDbStatus())) return header("Hội thoại AI", "CSDL đang offline.") + empty("Hãy kết nối PostgreSQL.");
  const cfg = await invoke("get_settings_cmd").catch(() => ({}));
  state.chatMode = cfg.chat_mode === "ollama" ? "ollama" : "mistral";

  if (state.currentConv) {
    try {
      const [msgs, missions] = await Promise.all([
        invoke("chat_history", { conversationId: state.currentConv }),
        invoke("chat_missions", { conversationId: state.currentConv }),
      ]);
      state.chatLogs = (msgs || []).map((m) => [m.role, m.content]);
      state.chatMissions = missions || [];
    } catch {
      /* ignore transient */
    }
  }

  const diffLabels = { easy: "Dễ", medium: "Trung bình", hard: "Khó" };
  return header("Hội thoại AI", "Thực hành hội thoại tiếng Anh theo nhiệm vụ với AI.", badge(state.currentConv ? `Phiên #${state.currentConv}` : "Sẵn sàng")) + `<div class="grid split">
    <section class="pane">
      <div class="pane-head"><h2>Cuộc hội thoại</h2>${state.currentConv ? badge("Đang luyện", "mint") : ""}</div>
      <div class="chat-log" id="chat-log" role="log" aria-label="Tin nhắn">
        ${state.chatLogs.map(([role, text]) => `<div class="message ${h(role)}" lang="en">${h(text)}</div>`).join("") || `<div class="message assistant">Chọn độ khó rồi nhấn <b>Bắt đầu luyện</b> để nhận nhiệm vụ.</div>`}
      </div>
      ${state.currentConv ? `<form id="chat-form" class="composer">
        <label class="field-label"><span>Câu trả lời</span><input id="chat-input" class="field" name="message" required maxlength="800" autocomplete="off" placeholder="Nhập câu tiếng Anh hoặc nhấn Mic… (nói 'kết thúc' / 'end session' / 'stop' để dừng)"></label>
        ${iconButton("mic", "Nhập bằng giọng nói", "dictate", `id="chat-mic-btn" aria-pressed="${state.isRecording}"`)}
        <button class="btn primary icon-only" type="submit" aria-label="Gửi" title="Gửi">${icon("send")}</button>
      </form>` : `<p class="muted">Chọn độ khó rồi bắt đầu phiên để trò chuyện.</p>`}
    </section>
    <aside class="stack">
      <section class="pane stack compact">
        <h2>${state.currentConv ? "Phiên đang chạy" : "Bắt đầu phiên"}</h2>
        ${state.currentConv
          ? `<p class="muted">${h(diffLabels[state.chatDifficulty] || state.chatDifficulty)} · ${state.chatMode === "ollama" ? "Ollama Local" : "Mistral API"}</p>
             <label class="row"><input type="checkbox" id="chat-tts-toggle" ${state.chatSpeakReplies ? "checked" : ""} /> Đọc câu trả lời AI (TTS)</label>
             <div>${button(state.chatBusy ? "Đang tạo báo cáo…" : "Kết thúc phiên", { action: "end-chat", style: "danger", attr: state.chatBusy ? "disabled" : "" })}</div>`
          : `<label class="field-label"><span>Độ khó</span><select id="chat-difficulty" class="field">
              <option value="easy" ${state.chatDifficulty === "easy" ? "selected" : ""}>Dễ (1 nhiệm vụ)</option>
              <option value="medium" ${state.chatDifficulty === "medium" ? "selected" : ""}>Trung bình (3 nhiệm vụ)</option>
              <option value="hard" ${state.chatDifficulty === "hard" ? "selected" : ""}>Khó (5 nhiệm vụ)</option>
            </select></label>
            <label class="field-label"><span>AI Provider</span><select id="chat-mode-select" class="field">
              <option value="mistral" ${state.chatMode === "mistral" ? "selected" : ""}>Mistral API</option>
              <option value="ollama" ${state.chatMode === "ollama" ? "selected" : ""}>Ollama Local</option>
            </select></label>
            <div>${button(state.chatBusy ? "Đang khởi tạo…" : "Bắt đầu luyện", { action: "start-chat", style: "primary", symbol: "mic", attr: state.chatBusy ? "disabled" : "" })}</div>`}
      </section>
      <section class="pane">
        <div class="pane-head"><h2>Nhiệm vụ</h2></div>
        ${state.chatAllDone ? `<div class="banner info" style="margin-bottom:10px"><span>Đã hoàn thành mọi nhiệm vụ!</span><button class="btn primary small" type="button" data-action="end-chat-all-done">Kết thúc & Lưu</button></div>` : ""}
        <ul class="list" id="chat-missions">
          ${state.chatMissions.map((m) => `<li class="list-item">
            <div><span class="list-label">${m.seq}. ${h(m.title)}</span>${m.description ? `<span class="list-meta">${h(m.description)}</span>` : ""}</div>
            <button type="button" class="badge ${m.status === "achieved" ? "mint" : m.status === "skipped" ? "skipped" : ""}" data-action="mission-status" data-id="${m.id}" data-status="${m.status === "achieved" ? "pending" : "achieved"}" title="Nhấn để đánh dấu hoàn thành">${m.status === "achieved" ? "Đã luyện" : m.status === "skipped" ? "Bỏ qua" : "Chờ luyện"}</button>
          </li>`).join("") || empty("Bắt đầu phiên để xem nhiệm vụ.")}
        </ul>
      </section>
    </aside>
  </div>`;
}

async function startChat(topicHint = null) {
  if (state.chatBusy) return;
  state.chatBusy = true;
  await render();
  try {
    const [conv, missions] = await invoke("chat_start_session", {
      mode: "text",
      difficulty: state.chatDifficulty,
      topic: topicHint,
    });
    state.currentConv = conv.id;
    state.chatMissions = missions || [];
    state.chatAllDone = false;
    const msgs = await invoke("chat_history", { conversationId: conv.id });
    state.chatLogs = (msgs || []).map((m) => [m.role, m.content]);
  } catch (e) {
    toast("Không khởi tạo được phiên chat: " + e);
  } finally {
    state.chatBusy = false;
  }
  await render();
  $("#chat-input")?.focus();
}

async function sendChat(message) {
  if (!state.currentConv) {
    await startChat();
    if (!state.currentConv) return;
  }
  const convId = state.currentConv;
  state.chatLogs.push(["user", message]);
  const log = $("#chat-log");
  if (log) {
    const uDiv = document.createElement("div");
    uDiv.className = "message user";
    uDiv.textContent = message;
    log.appendChild(uDiv);

    const aDiv = document.createElement("div");
    aDiv.className = "message assistant";
    log.appendChild(aDiv);
    state.activeStreamEl = aDiv;
    log.scrollTop = log.scrollHeight;
  }

  try {
    const reply = await invoke("chat_send", { conversationId: convId, text: message });
    if (reply === "__ENDED_BY_VOICE_COMMAND__") {
      if (state.activeStreamEl) state.activeStreamEl.textContent = "⏹ Đã kết thúc phiên bằng lệnh giọng nói (đã lưu báo cáo).";
      state.chatLogs.push(["assistant", "⏹ Đã kết thúc phiên bằng lệnh giọng nói."]);
      state.currentConv = null;
      state.activeStreamEl = null;
      return;
    }
    if (state.activeStreamEl) state.activeStreamEl.textContent = reply;
    state.chatLogs.push(["assistant", reply]);
    if (state.chatSpeakReplies) void speak(reply);
  } catch (e) {
    if (state.activeStreamEl) state.activeStreamEl.textContent = "Lỗi: " + e;
    toast("Lỗi chat: " + e);
  } finally {
    state.activeStreamEl = null;
  }
}

async function endChat(reason = "manual") {
  if (!state.currentConv || state.chatBusy) return;
  const convId = state.currentConv;
  state.chatBusy = true;
  await render();
  try {
    await invoke("chat_end_session", { conversationId: convId, reason });
    state.currentConv = null;
    state.chatMissions = [];
    state.chatLogs = [];
    state.chatAllDone = false;
    const reviews = await invoke("reviews_cmd");
    state.dbReviews = reviews || [];
    state.activeReport = state.dbReviews.find((r) => r.conversation_id === convId) || state.dbReviews[0] || null;
    state.chatBusy = false;
    go("report");
  } catch (e) {
    state.chatBusy = false;
    toast("Không kết thúc được phiên: " + e);
    void render();
  }
}

async function toggleMic() {
  const btn = $("#chat-mic-btn");
  if (!state.isRecording) {
    try {
      state.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      state.audioCtx = new AudioContext({ sampleRate: 16000 });
      const src = state.audioCtx.createMediaStreamSource(state.mediaStream);
      const proc = state.audioCtx.createScriptProcessor(4096, 1, 1);
      state.pcmChunks = [];
      proc.onaudioprocess = (e) => state.pcmChunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      src.connect(proc);
      proc.connect(state.audioCtx.destination);
      state.isRecording = true;
      if (btn) btn.setAttribute("aria-pressed", "true");
      toast("Đang ghi âm… Nhấn Mic lần nữa để dừng.");
    } catch (e) {
      toast("Không mở được micro: " + e);
    }
  } else {
    state.isRecording = false;
    if (btn) btn.setAttribute("aria-pressed", "false");
    state.mediaStream?.getTracks().forEach((t) => t.stop());
    const wav = encodeWav16k(state.pcmChunks, state.audioCtx?.sampleRate || 16000);
    await state.audioCtx?.close();
    try {
      const text = await invoke("voice_transcribe_wav_cmd", { wavBytes: Array.from(wav) });
      if (text && text.trim()) await sendChat(text.trim());
      else toast("Không nhận diện được giọng nói.");
    } catch (e) {
      toast("Lỗi STT: " + e);
    }
  }
}

function encodeWav16k(chunks, sampleRate) {
  const len = chunks.reduce((a, c) => a + c.length, 0);
  const buf = new ArrayBuffer(44 + len * 2);
  const view = new DataView(buf);
  const writeStr = (o, s) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + len * 2, true);
  writeStr(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, len * 2, true);
  let off = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++, off += 2) {
      const s = Math.max(-1, Math.min(1, c[i]));
      view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
  }
  return new Uint8Array(buf);
}

// --- 7. Reports ---
async function reports() {
  if (!(await checkDbStatus())) return header("Báo cáo", "CSDL đang offline.") + empty("Hãy kết nối PostgreSQL.");
  const rows = await invoke("reviews_cmd");
  state.dbReviews = rows || [];
  return header("Báo cáo", "Xem lại các phiên hội thoại và phần nhận xét.") + `<section class="pane">
    <div class="pane-head"><h2>Lịch sử phiên</h2>${badge(state.dbReviews.length + " phiên")}</div>
    <ul class="list">${state.dbReviews.map((r, i) => `<li class="list-item">
      <div><span class="list-label">Session #${r.conversation_id}</span> <span class="list-meta">${h(r.difficulty ?? "free")} · ${h((r.summary ?? "").slice(0, 70))}</span></div>
      ${button("Xem chi tiết", { action: "open-db-report", attr: `data-index="${i}"` })}
    </li>`).join("") || empty("Chưa có phiên nào kết thúc.")}</ul></section>`;
}

async function report() {
  const r = state.activeReport;
  if (!r) return header("Chi tiết phiên", "Chưa chọn báo cáo.", back("reports")) + empty("Hãy chọn một báo cáo từ danh sách.");
  const msgs = await invoke("chat_history", { conversationId: r.conversation_id }).catch(() => []);
  const newVocab = Array.isArray(r.new_vocabulary) ? r.new_vocabulary : [];
  const missionsObj = r.missions_result && typeof r.missions_result === "object" ? Object.entries(r.missions_result) : [];

  return header(`Session #${r.conversation_id}`, `${r.difficulty ?? "free"} · ${r.provider ?? ""}/${r.model ?? ""}`, `${button("Xuất .md", { action: "export-report-md" })} ${button("In / PDF", { action: "print-report" })} ${button("Chụp màn hình", { action: "capture-results", symbol: "photo_camera", attr: 'data-target="report-detail"' })} ${back("reports")}`) + `<div class="grid split" id="report-detail">
    <section class="pane stack"><h2>Bản chép lời</h2><div class="chat-log">
      ${msgs.map((m) => `<div class="message ${h(m.role)}"><small class="muted">${m.role === "user" ? "Bạn" : "AI"}</small><p lang="en">${h(m.content)}</p></div>`).join("") || empty("Không có tin nhắn.")}
    </div></section>
    <section class="pane stack">
      <h2>Nhận xét phiên</h2>
      <p>${h(r.summary ?? "—")}</p>
      ${r.strengths ? `<h3>Điểm tốt</h3><p>${h(r.strengths)}</p>` : ""}
      ${r.weaknesses ? `<h3>Điểm cần cải thiện</h3><p>${h(r.weaknesses)}</p>` : ""}
      <h3>Đã luyện</h3>
      ${missionsObj.length ? `<ul class="list">${missionsObj.map(([k, v]) => `<li class="list-item"><span>Nhiệm vụ ${h(k)}</span>${v === "achieved" ? icon("check") : badge(String(v))}</li>`).join("")}</ul>` : empty("Không có dữ liệu nhiệm vụ.")}
      <h3>Từ vựng mới</h3>
      <div class="chips">${newVocab.map((w) => `<span class="chip">${h(w)} <button class="btn small" type="button" data-action="save-review-vocab" data-word="${h(w)}">+</button></span>`).join("") || `<span class="muted">Không có.</span>`}</div>
      <h3>Gợi ý cho lần sau</h3><p>${h(r.suggested_next ?? "—")}</p>
    </section>
  </div>`;
}

// --- 8. Settings ---
async function settings() {
  if (!(await checkDbStatus())) return header("Cài đặt", "CSDL đang offline.") + empty("Hãy kết nối PostgreSQL.");
  const [s, exCfg, ieltsCfg] = await Promise.all([
    invoke("get_settings_cmd"),
    invoke("get_exercise_config_cmd"),
    invoke("get_ielts_config_cmd"),
  ]);
  state.settingsCache = s || {};
  const provider = s.chat_mode === "ollama" ? "ollama" : "mistral";
  const mistralModel = s.mistral_model ?? "mistral-small-latest";
  const ollamaModel = s.ollama_model ?? "llama3.2";
  const activeModel = provider === "ollama" ? ollamaModel : mistralModel;
  const ollamaUrl = s.ollama_base_url ?? "http://127.0.0.1:11434";
  const libreUrl = s.libretranslate_url ?? "http://127.0.0.1:5000";
  const hotkey = s.popup_hotkey ?? "ctrl+shift+d";
  const runStartup = Boolean(s.run_at_startup);

  const bands = [];
  for (let b = 5.0; b <= 8.0 + 1e-9; b += 0.5) bands.push(Math.round(b * 10) / 10);
  const bandTarget = Number(ieltsCfg?.band_target ?? exCfg.band_target ?? 7.0);

  const options = Object.entries(themes)
    .map(([key, [name, ...colors]]) => `<button type="button" class="theme-card" data-action="theme" data-theme="${key}" aria-pressed="${state.theme === key}">
      <span class="swatches" aria-hidden="true">${colors.map((c) => `<i style="--tone:${c}"></i>`).join("")}</span><span>${name}</span></button>`)
    .join("");

  return header("Cài đặt", "Tuỳ chỉnh giao diện và cấu hình trên thiết bị.") + `
    <div class="grid cols-2 stack-at-tablet">
      <section class="pane stack">
        <h2>Giao diện</h2>
        <div class="theme-options" aria-label="Theme">${options}</div>
        <p class="muted small">Lựa chọn được lưu trong thiết bị này.</p>
        <h2 style="margin-top:14px">Ngôn ngữ gợi ý &amp; dịch</h2>
        <div class="theme-options" role="group" aria-label="Ngôn ngữ gợi ý và dịch">
          <button type="button" class="theme-card" data-action="lang" data-lang="vi" aria-pressed="${state.lang === "vi"}"><span>Tiếng Việt</span></button>
          <button type="button" class="theme-card" data-action="lang" data-lang="en" aria-pressed="${state.lang === "en"}"><span>English</span></button>
        </div>
        <p class="muted small">VI: gợi ý bằng tiếng Việt, dịch Anh → Việt. EN: English hints, EN → EN (WordNet).</p>
      </section>
      <section class="pane stack">
        <h2>AI và phím tắt</h2>
        <form id="settings-form" class="stack compact">
          <label class="field-label"><span>Nhà cung cấp</span><select name="chat_mode" id="settings-provider" class="field">
            <option value="mistral" ${provider === "mistral" ? "selected" : ""}>Mistral API</option>
            <option value="ollama" ${provider === "ollama" ? "selected" : ""}>Ollama Local</option>
          </select></label>
          <label class="field-label"><span>Model</span><input name="model" id="settings-model" class="field" required maxlength="120" value="${h(activeModel)}" /></label>
          <label class="field-label"><span>Phím tắt popup Windows</span><input name="popup_hotkey" class="field" required maxlength="60" value="${h(hotkey)}" /></label>
          <details>
            <summary class="small muted">Tuỳ chọn nâng cao (URL & Khởi động)</summary>
            <div class="stack compact" style="margin-top:10px">
              <label class="field-label"><span>Ollama URL</span><input name="ollama_base_url" class="field" value="${h(ollamaUrl)}" /></label>
              <label class="field-label"><span>LibreTranslate URL</span><input name="libretranslate_url" class="field" value="${h(libreUrl)}" /></label>
              <label class="row"><input type="checkbox" name="run_at_startup" ${runStartup ? "checked" : ""} /> Khởi động cùng Windows</label>
            </div>
          </details>
          <div><button type="submit" class="btn primary">Lưu cấu hình</button></div>
        </form>
      </section>
    </div>
    <section class="pane stack" style="margin-top:16px"><h2>Tự động tạo bài tập</h2>
      <form id="exercise-config-form" class="stack compact">
        <label class="field-label"><span>Khoảng cách giữa các đợt (giờ, ${exCfg.min.interval_hours}-${exCfg.max.interval_hours})</span>
          <input class="field" type="number" name="interval_hours" min="${exCfg.min.interval_hours}" max="${exCfg.max.interval_hours}" step="1" value="${exCfg.interval_hours}" required /></label>
        <label class="field-label"><span>Số bài mỗi đợt (${exCfg.min.batch_size}-${exCfg.max.batch_size})</span>
          <input class="field" type="number" name="batch_size" min="${exCfg.min.batch_size}" max="${exCfg.max.batch_size}" step="1" value="${exCfg.batch_size}" required /></label>
        <label class="field-label"><span>Cấp bài tập</span>
          <select class="field" name="level">${[1, 2, 3].map((l) => `<option value="${l}" ${exCfg.level === l ? "selected" : ""}>Cấp ${l}</option>`).join("")}</select>
          <span class="muted small">Cấp càng cao càng nhiều từ vựng</span></label>
        <label class="field-label"><span>Band IELTS mục tiêu</span>
          <select class="field" name="band_target">${bands.map((b) => `<option value="${b}" ${b === bandTarget ? "selected" : ""}>${b.toFixed(1)}</option>`).join("")}</select></label>
        <div><button type="submit" class="btn primary">Lưu cấu hình bài tập</button></div>
        <p class="muted small" id="exercise-config-msg" role="status"></p>
      </form>
    </section>`;
}

// --- 9. Translate Route ---
function translate() {
  const t = state.translation;
  // W-A: manual choice wins; otherwise the mode default follows state.lang (vi → EN-VI, en → EN-EN).
  const mode = t.language || state.lang;
  return header("Dịch nhanh", "Tra cứu WordNet EN–EN (155k+ từ) và dịch EN ↔ VI.") + `<section class="popup-preview" aria-label="Cửa sổ dịch nhanh">
    <div class="popup-title">${icon("translate")} Dịch đoạn đã chọn</div>
    <div class="popup-body">
      <form id="translate-form" class="stack compact">
        <label class="field-label"><span>Cụm từ tiếng Anh</span><textarea class="field" required maxlength="600" name="source" lang="en">${h(t.input)}</textarea></label>
        <label class="field-label"><span>Chế độ dịch</span><select class="field" name="language">
          <option value="auto" ${!t.language || t.language === "auto" ? "selected" : ""}>Tự nhận diện (Auto)</option>
          <option value="vi" ${mode === "vi" ? "selected" : ""}>Anh → Việt</option>
          <option value="en" ${mode === "en" ? "selected" : ""}>Anh → Anh (WordNet)</option>
          <option value="vi-en" ${mode === "vi-en" ? "selected" : ""}>Việt → Anh</option>
        </select></label>
        <div><button type="submit" class="btn primary">Dịch</button></div>
      </form>
      <div class="translation-result" id="translation-result" role="status">${h(t.result || "Nhấn Dịch để xem nghĩa và giải thích.")}</div>
      <div class="actions" id="translation-actions" ${t.result ? "" : "hidden"}>
        ${button("Lưu từ", { action: "save-translation", symbol: "book_2", style: "primary" })}
        ${button("Phát âm", { action: "speak-db", symbol: "volume_up", attr: `id="translate-speak-btn" data-text="${h(t.input)}"` })}
        ${button("Sao chép", { action: "copy-translation", symbol: "content_copy" })}
      </div>
    </div></section>`;
}

// --- Router & Shell ---
const views = {
  overview,
  vocabulary,
  mindmap,
  practice,
  exercise,
  ielts,
  reading: () => renderIeltsExam("reading"),
  listening: () => renderIeltsExam("listening"),
  chat,
  reports,
  report,
  settings,
  translate,
};

const main = $("#main");
const menu = $("#menu");

async function render(focusHeading = false) {
  if (!main) return;
  const rawHash = location.hash.slice(1);
  const requested = rawHash === "progress" ? "vocabulary" : rawHash;
  state.route = Object.hasOwn(views, requested) ? requested : "overview";
  // Leaving the exercise view stops the session countdown.
  if (state.route !== "exercise") clearSessionTimer();
  const [name, , parent] = routes[state.route];
  document.title = `${name} · Translation App`;
  main.innerHTML = await views[state.route]();
  if (state.route === "chat" && state.currentConv) {
    const log = $("#chat-log");
    if (log) log.scrollTop = log.scrollHeight;
  }
  $$(".nav-link[data-route]").forEach((link) => {
    const active = link.dataset.route === (parent || state.route);
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (focusHeading) {
    window.scrollTo(0, 0);
    $("#page-title")?.focus({ preventScroll: true });
  }
}

function go(route) {
  if (location.hash === "#" + route) void render(true);
  else location.hash = route;
}

function applyTheme(theme) {
  if (!Object.hasOwn(themes, theme)) theme = "galaxy";
  state.theme = theme;
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", themes[theme][1]);
  writeStorage("theme", theme);
  $$('[data-action="theme"]').forEach((el) => el.setAttribute("aria-pressed", el.dataset.theme === theme));
}

function navLink(route, shortLabel) {
  const [label, ic] = routes[route];
  return `<a class="nav-link" data-route="${route}" href="#${route}" aria-label="${h(label)}" title="${h(label)}">${icon(ic)}<span>${h(shortLabel || label)}</span></a>`;
}

function initShell() {
  if (!$("#nav")) return;
  $("#nav").innerHTML = [
    ["Không gian học", ["overview", "vocabulary", "mindmap", "practice", "ielts"]],
    ["Hội thoại", ["chat", "reports"]],
  ]
    .map(([title, keys]) => `<div class="nav-group"><div class="nav-caption">${title}</div>${keys.map((k) => navLink(k)).join("")}</div>`)
    .join("");
  $(".sidebar-footer").innerHTML = navLink("settings");
  $("#mobile-nav").innerHTML =
    navLink("overview", "Tổng quan") +
    navLink("vocabulary", "Từ vựng") +
    navLink("practice", "Bài tập") +
    navLink("chat", "Hội thoại") +
    `<button class="nav-link" type="button" data-action="menu" aria-haspopup="dialog">${icon("more_horiz")}<span>Thêm</span></button>`;
  $("#search-trigger").innerHTML = icon("search") + '<span class="search-label">Tìm màn hình</span><kbd class="kbd">Ctrl K</kbd>';
  $("#translate-trigger").innerHTML = icon("translate") + "<span>Dịch nhanh</span>";
  $("#close-menu").innerHTML = icon("close");
  const toggleBtn = $("#sidebar-toggle");
  if (toggleBtn) toggleBtn.innerHTML = icon("panel_close");
  $("#search-results").innerHTML = Object.keys(routes).filter((key) => !routes[key][2]).map((k) => navLink(k)).join("");
}

function showMenu() {
  if (!menu) return;
  const field = $("#global-search");
  field.value = "";
  filterMenu("");
  menu.showModal();
  field.focus();
}

function filterMenu(value) {
  const q = value.trim().toLocaleLowerCase("vi");
  const links = $$("#search-results a");
  for (const link of links) {
    link.hidden = !link.getAttribute("aria-label").toLocaleLowerCase("vi").includes(q);
  }
  const emptyEl = $("#search-empty");
  if (emptyEl) emptyEl.hidden = links.some((link) => !link.hidden);
}

// --- Event Listeners ---
window.addEventListener("hashchange", () => void render(true));
document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    if (menu && !menu.open) showMenu();
  }
  // 1. Enter inside the global search dialog navigates to the first visible result.
  if (event.key === "Enter" && event.target.id === "global-search") {
    event.preventDefault();
    const first = $("#search-results a:not([hidden])");
    if (first) { location.hash = first.getAttribute("href"); menu?.close(); }
  }
  // 2. Enter in the exercise session answer input submits the answer ("Nộp bài").
  if (event.key === "Enter" && event.target.id === "session-answer-input") {
    event.preventDefault();
    const s = state.session;
    if (s && s.phase === "question") void submitSessionAnswer(false);
    return;
  }
  // 3. Enter in an IELTS text-answer input jumps to the next question (or submits if last).
  if (event.key === "Enter" && event.target.dataset?.action === "ielts-answer" && event.target.tagName === "INPUT") {
    event.preventDefault();
    const s = state.ieltsSession;
    if (s && s.phase === "test") {
      if (s.currentQ < s.questions.length - 1) { s.currentQ++; void render(); }
      else void submitIelts(false);
    }
    return;
  }
  // 4. Enter on the feedback screen advances to the next question.
  if (event.key === "Enter" && state.session?.phase === "feedback" && event.target === document.body) {
    event.preventDefault();
    void nextSessionQuestion();
  }
});

document.addEventListener("click", async (event) => {
  const inMenu = event.target.closest("#search-results a");
  if (inMenu && menu) menu.close();
  const control = event.target.closest("[data-action]");
  if (!control || control.disabled) return;
  const info = control.dataset;

  switch (info.action) {
    case "menu":
      showMenu();
      break;
    case "toggle-sidebar": {
      const shell = document.querySelector(".shell");
      const collapsed = shell?.classList.toggle("collapsed");
      const btn = document.getElementById("sidebar-toggle");
      if (btn) {
        btn.innerHTML = icon(collapsed ? "panel_open" : "panel_close");
        const lbl = collapsed ? "Mở rộng thanh bên" : "Thu gọn thanh bên";
        btn.title = lbl;
        btn.setAttribute("aria-label", lbl);
      }
      break;
    }
    case "close-menu":
      menu?.close();
      break;
    case "speak-db":
      void speak(info.text || "");
      break;
    case "toggle-add-vocab":
      state.showAddVocab = !state.showAddVocab;
      {
        const form = $("#add-vocab-form");
        if (form) form.hidden = !state.showAddVocab;
      }
      break;
    case "star-vocab": {
      const id = Number(info.id);
      const idx = state.starredIds.indexOf(id);
      if (idx === -1) state.starredIds.push(id);
      else state.starredIds.splice(idx, 1);
      writeStorage("starred_ids", state.starredIds);
      void refreshVocabResults();
      break;
    }
    case "delete-vocab": {
      const ok = await confirmDialog(`Xóa từ "${info.word}" khỏi danh sách từ vựng?`, {
        title: "Xóa từ vựng",
        okLabel: "Xóa",
        cancelLabel: "Huỷ",
        danger: true,
      });
      if (!ok) break;
      await invoke("delete_vocab_cmd", { vocabId: Number(info.id) });
      state.vocabProgressMap.delete(Number(info.id));
      await refreshVocabResults({ reloadAll: true });
      toast("Đã xóa từ.");
      break;
    }
    case "toggle-topic-forms":
      state.showTopicForms = !state.showTopicForms;
      {
        const forms = $("#topic-forms");
        if (forms) forms.hidden = !state.showTopicForms;
      }
      break;
    case "pick-topic": {
      const tid = Number(info.id);
      state.selectedTopicId = tid;
      $$(".topic[data-action='pick-topic']").forEach((btn) =>
        btn.setAttribute("aria-pressed", String(Number(btn.dataset.id) === tid))
      );
      const detail = $("#topic-detail");
      if (detail) detail.innerHTML = await buildTopicDetailHtml(tid);
      break;
    }
    case "topic-words":
      state.vocabTopicId = Number(info.id);
      state.query = "";
      go("vocabulary");
      break;
    case "delete-topic": {
      const ok = await confirmDialog(`Xóa chủ đề "${info.name}" (${info.count} từ liên kết)?`, {
        title: "Xóa chủ đề",
        okLabel: "Xóa",
        cancelLabel: "Huỷ",
        danger: true,
      });
      if (!ok) break;
      await invoke("delete_topic_cmd", { id: Number(info.id) });
      state.selectedTopicId = null;
      void render();
      break;
    }
    case "filter-level":
      state.exerciseLevelFilter = Number(info.level) || 0;
      void render();
      break;
    case "gen-exercises-now":
      toast("Đang tạo đợt bài tập bằng AI…");
      try {
        await invoke("gen_exercises_now_cmd");
        toast("Đã tạo xong đợt bài tập mới!");
        void render();
      } catch (e) {
        toast("Không tạo được bài tập: " + e);
      }
      break;
    case "open-db-exercise": {
      const exs = await invoke("exercises_cmd", { topicId: null });
      clearSessionTimer();
      state.session = null;
      state.activeExercise = exs.find((x) => x.id === Number(info.id)) || null;
      go("exercise");
      break;
    }
    case "open-exercise":
      openExerciseSession(Number(info.idx));
      break;
    case "start-session": {
      const s = state.session;
      if (!s || s.phase !== "guide") break;
      s.phase = "question";
      s.currentQ = 0;
      s.answers = [];
      s.hintsUsed = 0;
      s.hintShown = false;
      s.aiHints = {};
      s.startedAt = Date.now();
      startSessionTimer();
      await render();
      if (exercises[s.exIdx]?.questions[s.currentQ]?.type !== "choice") $("#session-answer-input")?.focus();
      break;
    }
    case "submit-answer":
      await submitSessionAnswer(false);
      break;
    case "next-question":
      await nextSessionQuestion();
      break;
    case "use-hint":
      useSessionHint();
      break;

    // W1: ask the AI to explain the just-answered question; result cached on the answer entry.
    case "ai-explain": {
      const s = state.session;
      if (!s || s.phase !== "feedback") break;
      const ex = sessionExercise();
      const q = ex?.questions[s.currentQ];
      const last = s.answers[s.answers.length - 1];
      if (!q || !last || (last.aiExplanation && last.aiExplanation !== AI_LOADING)) break;
      const accepted = Array.isArray(q.answer) ? q.answer : [q.answer];
      last.aiExplanation = AI_LOADING;
      await render();
      try {
        last.aiExplanation = String(await invoke("ai_explain_answer_cmd", {
          question: q.prompt,
          correctAnswer: accepted.join(" / "),
          userAnswer: last.given,
          context: q.explanation,
        }));
      } catch (e) {
        last.aiExplanation = "Lỗi: " + e;
      }
      await render();
      break;
    }

    // W1: unlimited AI hint for the current session question, cached per question index.
    case "ai-hint": {
      const s = state.session;
      if (!s || s.phase !== "question") break;
      const q = sessionExercise()?.questions[s.currentQ];
      if (!q) break;
      const cur = s.aiHints[s.currentQ];
      if (cur && cur !== AI_LOADING) break;
      s.aiHints[s.currentQ] = AI_LOADING;
      await render();
      try {
        s.aiHints[s.currentQ] = String(await invoke("ai_hint_cmd", {
          question: q.prompt,
          context: q.explanation,
          lang: state.lang,
        }));
      } catch (e) {
        s.aiHints[s.currentQ] = "Lỗi: " + e;
      }
      await render();
      break;
    }

    // W1: AI explanation for one IELTS results review row, cached on the review entry.
    case "ai-explain-ielts": {
      const s = state.ieltsSession;
      const rv = s?.result?.review?.[Number(info.idx)];
      if (!rv || (rv.aiExplanation && rv.aiExplanation !== AI_LOADING)) break;
      rv.aiExplanation = AI_LOADING;
      await render();
      try {
        rv.aiExplanation = String(await invoke("ai_explain_answer_cmd", {
          question: rv.q,
          correctAnswer: rv.answer,
          userAnswer: rv.given,
          context: rv.explanation || null,
        }));
      } catch (e) {
        rv.aiExplanation = "Lỗi: " + e;
      }
      await render();
      break;
    }

    // W1: reveal the (unlimited) hint area for the current IELTS question.
    case "ielts-use-hint": {
      const s = state.ieltsSession;
      if (!s || s.phase !== "test") break;
      const q = s.questions[s.currentQ];
      if (!q) break;
      s.hints[q.key] = { ...(s.hints[q.key] || {}), shown: true };
      s.hintsUsed++;
      void render();
      break;
    }

    // W1: fetch an AI hint for the current IELTS question, cached per question key.
    case "ielts-ai-hint": {
      const s = state.ieltsSession;
      if (!s || s.phase !== "test") break;
      const q = s.questions[s.currentQ];
      if (!q) break;
      const cur = s.hints[q.key]?.ai;
      if (cur && cur !== AI_LOADING) break;
      s.hints[q.key] = { ...(s.hints[q.key] || {}), shown: true, ai: AI_LOADING };
      await render();
      try {
        const text = await invoke("ai_hint_cmd", {
          question: q.q,
          context: q.explanation ?? hintText(q) ?? null,
          lang: state.lang,
        });
        s.hints[q.key] = { ...(s.hints[q.key] || {}), ai: String(text) };
      } catch (e) {
        s.hints[q.key] = { ...(s.hints[q.key] || {}), ai: "Lỗi: " + e };
      }
      await render();
      break;
    }

    case "progress-filter-level": {
      state.progressLevel = Number(info.level) || 0;
      $$('[data-action="progress-filter-level"]').forEach((btn) => {
        const active = Number(btn.dataset.level) === state.progressLevel;
        btn.setAttribute("aria-pressed", String(active));
        btn.classList.toggle("primary", active);
        btn.classList.toggle("quiet", !active);
      });
      void refreshVocabResults();
      break;
    }

    case "progress-sort": {
      state.progressSort = ["recent", "level", "points"].includes(info.sort) ? info.sort : "recent";
      $$('[data-action="progress-sort"]').forEach((btn) => {
        const active = btn.dataset.sort === state.progressSort;
        btn.setAttribute("aria-pressed", String(active));
        btn.classList.toggle("primary", active);
        btn.classList.toggle("quiet", !active);
      });
      void refreshVocabResults();
      break;
    }
    case "restart-session":
      restartExerciseSession();
      break;
    case "back-to-practice":
      backToPractice();
      break;
    case "start-chat-from-exercise":
      go("chat");
      void startChat(info.scenario || null);
      break;
    case "open-db-test": {
      const tests = await invoke("ielts_tests_cmd", { skill: null });
      const t = tests.find((x) => x.id === Number(info.id));
      if (!t) break;
      state.ieltsSession = newIeltsSession(t, t.skill === "listening" ? "listening" : "reading");
      go(t.skill === "listening" ? "listening" : "reading");
      break;
    }
    case "start-ielts":
      beginIeltsTest();
      break;
    case "ielts-goto": {
      const s = state.ieltsSession;
      if (!s || s.phase !== "test") break;
      s.currentQ = Math.max(0, Math.min(s.questions.length - 1, Number(info.q) || 0));
      void render();
      break;
    }
    case "ielts-next": {
      const s = state.ieltsSession;
      if (!s || s.phase !== "test") break;
      s.currentQ = Math.min(s.questions.length - 1, s.currentQ + 1);
      void render();
      break;
    }
    case "ielts-prev": {
      const s = state.ieltsSession;
      if (!s || s.phase !== "test") break;
      s.currentQ = Math.max(0, s.currentQ - 1);
      void render();
      break;
    }
    case "submit-ielts":
      void submitIelts(false);
      break;
    case "restart-ielts": {
      const s = state.ieltsSession;
      if (!s) break;
      state.ieltsSession = newIeltsSession(s.test, s.kind);
      void render();
      break;
    }
    case "reading-pane":
      state.readPane = info.pane === "questions" ? "questions" : "passage";
      {
        const grid = $(".reading-grid");
        if (grid) grid.dataset.pane = state.readPane;
        $$('[data-action="reading-pane"]').forEach((btn) =>
          btn.setAttribute("aria-pressed", String(btn.dataset.pane === state.readPane))
        );
      }
      break;
    case "play-db-listening": {
      const s = state.ieltsSession;
      if (!s || s.played) break;
      s.played = true;
      control.disabled = true;
      const t = s.test;
      if (t.audio_url) {
        const audio = new Audio(t.audio_url);
        void audio.play();
      } else {
        const script = (t.parts || []).map((pt) => pt.transcript || "").join(". ");
        void speak(script);
      }
      void render();
      break;
    }
    case "gen-ielts": {
      const bandTarget = Number($("#ielts-band")?.value || 7.0);
      const skill = $("#ielts-skill")?.value || "reading";
      const msg = $("#ielts-gen-msg");
      if (msg) msg.textContent = `Đang tạo đề ${skill} ở band ${bandTarget.toFixed(1)}…`;
      try {
        const t = await invoke("gen_ielts_test_cmd", { skill, bandTarget });
        if (msg) msg.textContent = `Đã tạo đề mới: ${t.title}`;
        void render();
      } catch (e) {
        if (msg) msg.textContent = "Không tạo được đề: " + e;
      }
      break;
    }
    case "start-chat":
      void startChat();
      break;
    case "end-chat":
      void endChat("manual");
      break;
    case "end-chat-all-done":
      void endChat("all_missions_done");
      break;
    case "dictate":
      void toggleMic();
      break;
    case "mission-status": {
      if (!state.currentConv) break;
      const res = await invoke("chat_update_mission_cmd", {
        conversationId: state.currentConv,
        missionId: Number(info.id),
        status: info.status,
      });
      state.chatMissions = res.missions || [];
      state.chatAllDone = Boolean(res.all_done);
      void render();
      break;
    }
    case "open-db-report":
      state.activeReport = state.dbReviews[Number(info.index)] || null;
      go("report");
      break;
    case "save-review-vocab":
      await invoke("add_vocab_cmd", { v: { headword: info.word, source: "exercise", topic_ids: [] } });
      control.textContent = "✔";
      toast(`Đã lưu "${info.word}".`);
      break;
    case "export-report-md": {
      const r = state.activeReport;
      if (!r) break;
      const msgs = await invoke("chat_history", { conversationId: r.conversation_id }).catch(() => []);
      const md = `# Session #${r.conversation_id} Review\n\n- Difficulty: ${r.difficulty ?? "free"}\n- Provider: ${r.provider}/${r.model}\n\n## Summary\n${r.summary ?? ""}\n\n## Strengths\n${r.strengths ?? ""}\n\n## Weaknesses\n${r.weaknesses ?? ""}\n\n## Transcript\n` +
        msgs.map((m) => `- **${m.role}**: ${m.content}`).join("\n");
      const url = URL.createObjectURL(new Blob([md], { type: "text/markdown" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `session-${r.conversation_id}-review.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      break;
    }
    case "print-report":
      window.print();
      break;
    case "capture-results":
      await captureResults(info.target || "session-results");
      break;
    case "theme":
      applyTheme(info.theme);
      break;
    case "lang": {
      // W-A: switch hint/translate language ('vi' | 'en'), persist, and re-render.
      const lang = info.lang === "en" ? "en" : "vi";
      if (lang !== state.lang) {
        state.lang = lang;
        writeStorage("lang", lang);
      }
      $$('[data-action="lang"]').forEach((el) => el.setAttribute("aria-pressed", el.dataset.lang === lang));
      await render();
      break;
    }
    case "save-translation":
      if (!state.translation.input) break;
      await invoke("add_vocab_cmd", {
        v: {
          headword: state.translation.input,
          definition_en: state.translation.enEn || null,
          translation_vi: state.translation.enVi || null,
          source: "manual",
          topic_ids: [],
        },
      });
      toast("Đã lưu vào Từ vựng trong CSDL.");
      break;
    case "copy-translation":
      if (state.translation.result) {
        await navigator.clipboard.writeText(state.translation.result);
        toast("Đã sao chép kết quả.");
      }
      break;
  }
});

document.addEventListener("input", (event) => {
  const input = event.target;
  if (input.id === "word-query") {
    state.query = input.value;
    void refreshVocabResults();
  }
  if (input.id === "global-search") filterMenu(input.value);
});

document.addEventListener("change", (event) => {
  const input = event.target;
  if (input.id === "word-topic") {
    state.vocabTopicId = input.value ? Number(input.value) : null;
    void refreshVocabResults();
  }
  if (input.id === "only-starred") {
    state.onlyStarred = input.checked;
    void refreshVocabResults();
  }
  if (input.id === "chat-difficulty") state.chatDifficulty = input.value;
  if (input.id === "chat-mode-select") {
    state.chatMode = input.value;
    void invoke("set_chat_mode", { mode: input.value }).then(() => toast("Đã đổi AI provider."));
  }
  if (input.id === "chat-tts-toggle") state.chatSpeakReplies = input.checked;
  if (input.id === "settings-provider") {
    const modelInput = $("#settings-model");
    if (modelInput) {
      modelInput.value =
        input.value === "ollama"
          ? state.settingsCache.ollama_model ?? "llama3.2"
          : state.settingsCache.mistral_model ?? "mistral-small-latest";
    }
  }
  if (input.id === "ielts-band") {
    void invoke("set_ielts_config_cmd", { bandTarget: Number(input.value) }).then(() => toast("Đã lưu band mục tiêu."));
  }
  // IELTS session: save an answer and refresh the progress label/dots in place (no full re-render, keeps input focus).
  if (input.dataset.action === "ielts-answer") {
    const s = state.ieltsSession;
    if (s && s.phase === "test") {
      s.answers[input.dataset.key] = input.value;
      const answered = s.questions.filter((q) => String(s.answers[q.key] ?? "").trim() !== "").length;
      const label = $("#ielts-answered-label");
      if (label) label.textContent = `Đã trả lời ${answered}/${s.questions.length}`;
      $$(".question-dots .dot").forEach((dot, i) => {
        const has = String(s.answers[s.questions[i]?.key] ?? "").trim() !== "";
        dot.classList.toggle("correct", has);
        dot.setAttribute("aria-label", `Câu ${i + 1}${has ? " (đã trả lời)" : ""}`);
      });
    }
  }
});

document.addEventListener("submit", async (event) => {
  const form = event.target;
  event.preventDefault();
  const data = new FormData(form);

  switch (form.id) {
    case "add-vocab-form": {
      const tid = data.get("topic_id");
      await invoke("add_vocab_cmd", {
        v: {
          headword: String(data.get("headword")).trim(),
          pos: String(data.get("pos") || "").trim() || null,
          definition_en: String(data.get("definition_en") || "").trim() || null,
          translation_vi: String(data.get("translation_vi") || "").trim() || null,
          source: "manual",
          topic_ids: tid ? [Number(tid)] : [],
        },
      });
      form.reset();
      toast("Đã thêm từ vào CSDL.");
      void render();
      break;
    }
    case "add-topic-form": {
      const pid = data.get("parent_id");
      await invoke("create_topic_cmd", {
        name: String(data.get("name")).trim(),
        parentId: pid ? Number(pid) : null,
        icon: "📌",
        color: "#4f8cff",
      });
      void render();
      break;
    }
    case "add-link-form": {
      const fromTopic = Number(data.get("from_topic"));
      const toTopic = Number(data.get("to_topic"));
      const relation = String(data.get("relation") || "related").trim();
      if (fromTopic && toTopic && fromTopic !== toTopic) {
        await invoke("create_topic_link_cmd", { fromTopic, toTopic, relation });
        void render();
      }
      break;
    }
    case "db-exercise-form": {
      const ex = state.activeExercise;
      if (!ex) break;
      const p = ex.payload || {};
      const feedback = $("#exercise-feedback");
      if (form.dataset.kind === "multi") {
        const questions = p.questions || p.parts?.[0]?.questions || [];
        let score = 0;
        const given = [];
        questions.forEach((q, idx) => {
          const val = String(data.get(`q${idx}`) || "").trim();
          given.push(val);
          if (val.toLowerCase() === String(q.a ?? q.answer ?? "").trim().toLowerCase()) score++;
        });
        await invoke("record_attempt_cmd", {
          exerciseId: ex.id,
          score,
          maxScore: Math.max(1, questions.length),
          answers: { given },
          durationSec: 15,
        });
        if (feedback) {
          feedback.textContent = `Kết quả: ${score}/${questions.length}`;
          feedback.classList.toggle("mint", score === questions.length);
        }
      } else {
        const expected = String(p.answer ?? p.reference_vi ?? "").trim();
        const given = String(data.get("answer") || "").trim();
        const norm = (s) => s.toLowerCase().replace(/[.!?]+$/g, "").trim();
        const ok = Boolean(expected) && norm(given) === norm(expected);
        await invoke("record_attempt_cmd", {
          exerciseId: ex.id,
          score: ok ? 1 : 0,
          maxScore: 1,
          answers: { given },
          durationSec: 10,
        });
        if (feedback) {
          feedback.textContent = ok
            ? "Chính xác!"
            : ex.type === "translate_sentence"
            ? `Bản dịch tham khảo: ${expected}`
            : `Đáp án mẫu: ${expected}`;
          feedback.classList.toggle("mint", ok);
        }
        if (expected) void recordAnswerForWord(expected, ok);
      }
      break;
    }
    case "chat-form": {
      const message = String(data.get("message") || "").trim();
      if (message) {
        form.reset();
        void sendChat(message);
      }
      break;
    }
    case "settings-form": {
      // 1. Preserve existing provider models when updating active provider & hotkey.
      const mode = String(data.get("chat_mode") || "mistral");
      const modelVal = String(data.get("model") || "").trim();
      const cached = state.settingsCache || {};
      const payload = {
        chat_mode: mode,
        mistral_model: mode === "mistral" ? modelVal : cached.mistral_model ?? "mistral-small-latest",
        ollama_model: mode === "ollama" ? modelVal : cached.ollama_model ?? "llama3.2",
        ollama_base_url: String(data.get("ollama_base_url") || cached.ollama_base_url || "http://127.0.0.1:11434").trim(),
        libretranslate_url: String(data.get("libretranslate_url") || cached.libretranslate_url || "http://127.0.0.1:5000").trim(),
        popup_hotkey: String(data.get("popup_hotkey") || "ctrl+shift+d").trim(),
        run_at_startup: Boolean(form.querySelector('[name="run_at_startup"]')?.checked),
      };
      try {
        // 2. Persist settings, re-register hotkey, and refresh cached state.
        await invoke("save_settings_cmd", { settings: payload });
        state.settingsCache = { ...cached, ...payload };
        toast("Đã lưu cấu hình vào CSDL.");
      } catch (e) {
        toast("Lỗi lưu cấu hình: " + e);
      }
      break;
    }
    case "exercise-config-form": {
      // 1. Persist each exercise-engine setting key via set_exercise_config_cmd.
      const keys = {
        interval_hours: "exercise.interval_hours",
        batch_size: "exercise.batch_size",
        level: "exercise.level",
        band_target: "ielts.band_target",
      };
      const msg = $("#exercise-config-msg");
      const saves = Object.entries(keys).map(([name, key]) =>
        invoke("set_exercise_config_cmd", { key, value: Number(data.get(name)) })
          .then(() => null)
          .catch((e) => `${key} (${typeof e === "string" ? e : "lỗi không xác định"})`)
      );
      // 2. Filter out successful (null) entries before formatting error text.
      const errs = (await Promise.all(saves)).filter(Boolean);
      if (msg) {
        msg.textContent = errs.length
          ? "Một số mục chưa lưu được: " + errs.join("; ")
          : "Đã lưu cấu hình bài tập vào CSDL.";
      }
      if (!errs.length) toast("Đã lưu cấu hình bài tập.");
      break;
    }
    case "translate-form": {
      // 1. Update result box in-place so form inputs/focus remain intact.
      const source = String(data.get("source") || "").trim();
      // W-A: fall back to state.lang so the mode default follows the settings language toggle.
      let lang = String(data.get("language") || state.lang || "vi");
      // 2. Auto mode: detect Vietnamese diacritics -> VI->EN, otherwise EN->VI + EN-EN.
      if (lang === "auto") {
        const viChars = source.match(/[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/gi);
        lang = (viChars && viChars.length >= 2) || /[àáạảãâăèéêìíòóôơùúđ]/i.test(source) ? "vi-en" : "vi";
      }
      const resEl = $("#translation-result");
      const actEl = $("#translation-actions");
      const speakBtn = $("#translate-speak-btn");
      state.translation = { input: source, language: lang, result: "Đang dịch…", enEn: "", enVi: "" };
      if (resEl) resEl.textContent = state.translation.result;
      if (actEl) actEl.hidden = true;
      if (speakBtn) speakBtn.dataset.text = source;
      try {
        // 3. Route by mode: en = WordNet EN-EN; vi = EN->VI (+EN-EN); vi-en = VI->EN.
        if (lang === "vi-en") {
          const r = await invoke("translate_text", { text: source, from: "vi", to: "en" });
          const txt = r?.result_text || "Không dịch được.";
          state.translation = { input: source, language: lang, result: txt, enEn: "", enVi: txt };
        } else if (lang === "en") {
          const r = await invoke("lookup_word", { word: source });
          const txt = r?.result_text || "Không tìm thấy mục từ trong WordNet.";
          state.translation = { input: source, language: lang, result: txt, enEn: txt, enVi: "" };
        } else {
          const [enRes, viRes] = await Promise.all([
            invoke("lookup_word", { word: source }).catch(() => null),
            invoke("translate_text", { text: source, from: "en", to: "vi" }),
          ]);
          const enEn = enRes?.result_text || "";
          const enVi = viRes?.result_text || "";
          state.translation = {
            input: source,
            language: lang,
            result: enEn ? `${enVi}\n\n[WordNet]\n${enEn}` : enVi,
            enEn,
            enVi,
          };
        }
        if (resEl) resEl.textContent = state.translation.result;
        if (actEl) actEl.hidden = !state.translation.result;
      } catch (e) {
        state.translation.result = "Lỗi dịch: " + e;
        if (resEl) resEl.textContent = state.translation.result;
      }
      break;
    }
  }
});

// --- Global Tauri Event Listeners (registered once) ---
await listen("chat-token", (ev) => {
  if (ev.payload.conversation_id === state.currentConv && state.activeStreamEl) {
    state.activeStreamEl.textContent += ev.payload.delta;
    const log = $("#chat-log");
    if (log) log.scrollTop = log.scrollHeight;
  }
});

await listen("app-event", () => {
  if (state.route === "overview") void render();
});

await listen("explain-phrase", async (ev) => {
  const phrase = ev.payload?.phrase || (await invoke("take_explain_phrase_cmd").catch(() => null));
  if (!phrase) return;
  go("chat");
  setTimeout(() => void sendChat(`Please explain the meaning, usage, and examples of: "${phrase}"`), 100);
});

initShell();
applyTheme(state.theme);
await render();

const pendingExplain = await invoke("take_explain_phrase_cmd").catch(() => null);
if (pendingExplain) {
  go("chat");
  setTimeout(() => void sendChat(`Please explain the meaning, usage, and examples of: "${pendingExplain}"`), 100);
}
