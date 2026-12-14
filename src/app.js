// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe
// Dashboard SPA: tabs for stats, vocab, mindmap, exercises, IELTS, AI chat, reports.
// All backend calls go through Tauri IPC (invoke) defined in src-tauri/src/lib.rs.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

// --- tab switching ---
document.querySelectorAll("#tabs button").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".tab").forEach((s) => s.classList.toggle("active", s.id === `tab-${btn.dataset.tab}`));
    loaders[btn.dataset.tab]?.();
  });
});

const el = (id) => document.getElementById(`tab-${id}`);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// --- Dashboard ---
async function loadDashboard() {
  const s = await invoke("dashboard_stats_cmd");
  el("dashboard").innerHTML = `
    <div class="card"><h3>Saved vocabulary</h3><p>${s.vocab_count} words</p></div>
    <div class="card"><h3>Exercises</h3><p>${s.exercises_done} done · ${s.exercises_pending} pending</p></div>
    <div class="card"><h3>Time in app</h3><p>${Math.round(s.total_usage_sec / 60)} min</p></div>
    <div class="card"><h3>AI sessions ended</h3><p>${s.conversations_ended}</p></div>`;
}

// --- Vocabulary ---
async function loadVocab() {
  const q = "";
  const rows = await invoke("search_vocab_cmd", { q, topicId: null });
  el("vocab").innerHTML = `
    <div class="card">
      <input id="vocab-q" placeholder="search…" value="${q}" />
      <button class="primary" id="vocab-search">Search</button>
      <ul>${rows.map((v) => `<li><b>${esc(v.headword)}</b> (${esc(v.pos ?? "")}) — ${esc(v.definition_en ?? "")} / ${esc(v.translation_vi ?? "")}</li>`).join("")}</ul>
    </div>`;
  el("vocab").querySelector("#vocab-search").addEventListener("click", async () => {
    const qq = el("vocab").querySelector("#vocab-q").value;
    const r = await invoke("search_vocab_cmd", { q: qq, topicId: null });
    el("vocab").querySelector("ul").innerHTML = r.map((v) => `<li><b>${esc(v.headword)}</b> — ${esc(v.definition_en ?? "")} / ${esc(v.translation_vi ?? "")}</li>`).join("");
  });
}

// --- Mindmap (vis-network) ---
async function loadMindmap() {
  const { DataSet } = await import("vis-data/peer");
  const { Network } = await import("vis-network/peer");
  const [topics, links] = await invoke("topics_cmd");
  el("mindmap").innerHTML = `<div id="mindmap-canvas"></div>`;
  const nodes = new DataSet(topics.map((t) => ({ id: t.id, label: `${t.icon ?? "📁"} ${t.name}`, color: t.color ?? "#4f8cff", level: depth(topics, t) })));
  const edges = links.map((l) => ({ from: l.from_topic, to: l.to_topic, label: l.relation, dashes: true }));
  const container = el("mindmap").querySelector("#mindmap-canvas");
  new Network(container, { nodes, edges }, { physics: true, hierarchical: { enabled: false } });
  function depth(ts, t) { let d = 0, cur = t; while (cur.parent_id) { d++; cur = ts.find((x) => x.id === cur.parent_id); if (!cur || d > 10) break; } return d; }
}

// --- Exercises ---
async function loadExercises() {
  const exs = await invoke("exercises_cmd", { topicId: null });
  el("exercises").innerHTML = `<div class="card"><ul>${exs.map((e) => `<li><b>${esc(e.title)}</b> <em>[${esc(e.type)}]</em> <button class="primary" data-id="${e.id}" data-payload='${JSON.stringify(e.payload).replace(/'/g, "&#39;")}'>Do</button></li>`).join("")}</ul></div><div id="ex-player"></div>`;
  el("exercises").querySelectorAll("button[data-id]").forEach((b) => b.addEventListener("click", () => renderExercise(b.dataset.id, JSON.parse(b.dataset.payload))));
}

async function renderExercise(id, payload) {
  const player = el("exercises").querySelector("#ex-player");
  const answer = payload.answer ?? "";
  player.innerHTML = `<div class="card"><p>${esc(payload.prompt ?? payload.sentence ?? JSON.stringify(payload))}</p>
    <input id="ex-answer" /><button class="primary" id="ex-submit">Submit</button><p id="ex-result"></p></div>`;
  player.querySelector("#ex-submit").addEventListener("click", async () => {
    const given = player.querySelector("#ex-answer").value.trim().toLowerCase();
    const ok = given === String(answer).toLowerCase();
    player.querySelector("#ex-result").textContent = ok ? "✅ Correct" : `❌ Answer: ${answer}`;
    await invoke("record_attempt_cmd", { exerciseId: Number(id), score: ok ? 1 : 0, maxScore: 1, answers: { given }, durationSec: 5 });
  });
}

// --- IELTS ---
async function loadIelts() {
  const tests = await invoke("ielts_tests_cmd", { skill: null });
  el("ielts").innerHTML = `<div class="card"><h3>Reading</h3><ul>${tests.filter((t) => t.skill === "reading").map((t) => `<li>${esc(t.title)} (${t.duration_min} min)</li>`).join("")}</ul>
    <h3>Listening</h3><ul>${tests.filter((t) => t.skill === "listening").map((t) => `<li>${esc(t.title)} (${t.duration_min} min)</li>`).join("")}</ul></div>`;
}

// --- AI Chat (dual-mode toggle + missions + end session) ---
let currentConv = null;
async function loadChat() {
  const mode = await invoke("set_chat_mode", { mode: "mistral" }).catch(() => "stub");
  el("chat").innerHTML = `
    <div class="card">
      <label>AI mode:
        <select id="chat-mode">
          <option value="mistral">Mistral API (priority)</option>
          <option value="ollama">Local (Ollama)</option>
          <option value="stub">Stub (offline test)</option>
        </select>
      </label>
      <label>Difficulty: <select id="chat-diff"><option value="easy">Easy (1 mission)</option><option value="medium">Medium (2–3)</option><option value="hard">Hard (4–5)</option></select></label>
      <button class="primary" id="chat-start">Start session</button>
      <button id="chat-end">End session</button>
    </div>
    <div class="card"><div id="chat-log"></div>
      <input id="chat-input" placeholder="type or dictate… (voice command: kết thúc / end session / stop)" />
      <button class="primary" id="chat-send">Send</button>
      <span id="chat-missions"></span>
    </div>`;
  const sel = el("chat").querySelector("#chat-mode");
  sel.addEventListener("change", () => invoke("set_chat_mode", { mode: sel.value }));
  el("chat").querySelector("#chat-start").addEventListener("click", async () => {
    const diff = el("chat").querySelector("#chat-diff").value;
    const [conv, missions] = await invoke("chat_start_session", { mode: "text", difficulty: diff, topic: null });
    currentConv = conv.id;
    el("chat").querySelector("#chat-missions").textContent = "Missions: " + missions.map((m) => `${m.seq}. ${m.title} [${m.status}]`).join(" | ");
    logMsg("assistant", missions.map((m) => `${m.seq}. ${m.title}`).join("\n"));
  });
  el("chat").querySelector("#chat-send").addEventListener("click", sendChat);
  el("chat").querySelector("#chat-end").addEventListener("click", () => invoke("chat_end_session", { conversationId: currentConv, reason: "manual" }));
  await listen("chat-token", (ev) => {
    if (ev.payload.conversation_id === currentConv) logMsg("assistant", ev.payload.delta, true);
  });
}
function logMsg(role, text, append = false) {
  const log = el("chat")?.querySelector("#chat-log");
  if (!log) return;
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.textContent = text;
  if (append && log.lastChild) log.lastChild.textContent += text;
  else log.appendChild(div);
  log.scrollTop = log.scrollHeight;
}
async function sendChat() {
  const input = el("chat").querySelector("#chat-input");
  const text = input.value.trim();
  if (!text || !currentConv) return;
  input.value = "";
  logMsg("user", text);
  const reply = await invoke("chat_send", { conversationId: currentConv, text });
  if (reply !== "__ENDED_BY_VOICE_COMMAND__") logMsg("assistant", reply);
  else logMsg("assistant", "⏹ Session ended by voice command (transcript + review saved).");
}

// --- Reports ---
async function loadReports() {
  const reviews = await invoke("reviews_cmd");
  el("reports").innerHTML = `<div class="card"><ul>${reviews.map((r) => `<li><b>Session #${r.conversation_id}</b> (${esc(r.difficulty ?? "?")}) — ${esc(r.summary ?? "")} <em>via ${esc(r.provider ?? "")}/${esc(r.model ?? "")}</em></li>`).join("") || "<li>No sessions yet.</li>"}</ul></div>`;
}

const loaders = { dashboard: loadDashboard, vocab: loadVocab, mindmap: loadMindmap, exercises: loadExercises, ielts: loadIelts, chat: loadChat, reports: loadReports };
loadDashboard();
