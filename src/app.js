// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Mistral Vibe
// Dashboard SPA: stats, vocabulary CRUD/filter, mindmap (tree + cross-links),
// exercise suite, IELTS reading/listening player, dual-mode AI chat + voice missions,
// session reports (transcript + Markdown/PDF export), and settings.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  routes, themes, topics, dictionary, exercises, passage, listeningScript, tests,
  chatPrompts, missionPool, sampleReport, stars,
  $, $$, h, icon, button, iconButton, tile, badge, header, back, empty,
  wordIndex, readStorage, writeStorage, toast, sky,
} from "./data.js";

// Lazy Learn hash router + view renderers are ported at the bottom of this file
// (W3 section), importing routes/themes/data from ./data.js.

const el = (id) => document.getElementById(`tab-${id}`);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let currentTab = "dashboard";
let currentConv = null;
let activeStreamEl = null;
let vocabFilterTopicId = null;

function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  document.querySelectorAll(".tab").forEach((s) => s.classList.toggle("active", s.id === `tab-${tab}`));
  loaders[tab]?.();
}

document.querySelectorAll("#tabs button").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

// --- DB status banner ---
async function checkDbStatus() {
  const banner = document.getElementById("db-banner");
  try {
    const st = await invoke("db_status_cmd");
    if (!st.connected) {
      banner.hidden = false;
      banner.innerHTML = `<span>Database offline: ${esc(st.error || "Start Docker Postgres (docker compose up -d db)")}</span>
        <button class="primary small" id="db-retry">Reconnect DB</button>`;
      banner.querySelector("#db-retry").addEventListener("click", async () => {
        try {
          await invoke("reconnect_db_cmd");
          banner.hidden = true;
          loaders[currentTab]?.();
        } catch (e) {
          banner.querySelector("span").textContent = "Reconnect failed: " + e;
        }
      });
      return false;
    }
    banner.hidden = true;
    return true;
  } catch (e) {
    banner.hidden = false;
    banner.textContent = "Backend error: " + e;
    return false;
  }
}

// --- 1. Dashboard ---
async function loadDashboard() {
  if (!(await checkDbStatus())) {
    el("dashboard").innerHTML = `<div class="card"><p class="muted">Connect to PostgreSQL to load dashboard stats.</p></div>`;
    return;
  }
  const s = await invoke("dashboard_stats_cmd");
  el("dashboard").innerHTML = `
    <div class="stats-grid">
      <div class="card stat-card"><h3>Saved vocabulary</h3><p>${s.vocab_count}</p></div>
      <div class="card stat-card"><h3>Exercises done / pending</h3><p>${s.exercises_done} / ${s.exercises_pending}</p></div>
      <div class="card stat-card"><h3>Time in app</h3><p>${Math.round(s.total_usage_sec / 60)} min</p></div>
      <div class="card stat-card"><h3>AI sessions ended</h3><p>${s.conversations_ended}</p></div>
    </div>
    <div class="card row">
      <button class="primary" id="dash-vocab">Manage Vocabulary</button>
      <button id="dash-ex">Practice Exercises</button>
      <button id="dash-chat">Start AI Session</button>
      <span class="muted">Tip: Press <b>Ctrl+Shift+D</b> anywhere to open Quick Translate, or right-click the tray icon to Quit.</span>
    </div>`;
  el("dashboard").querySelector("#dash-vocab").addEventListener("click", () => switchTab("vocab"));
  el("dashboard").querySelector("#dash-ex").addEventListener("click", () => switchTab("exercises"));
  el("dashboard").querySelector("#dash-chat").addEventListener("click", () => switchTab("chat"));
}

// --- 2. Vocabulary ---
async function loadVocab() {
  if (!(await checkDbStatus())) return;
  const [topics] = await invoke("topics_cmd");
  const topicOptions = `<option value="">All topics</option>` +
    topics.map((t) => `<option value="${t.id}" ${vocabFilterTopicId === t.id ? "selected" : ""}>${esc(t.icon ?? "")} ${esc(t.name)}</option>`).join("");

  el("vocab").innerHTML = `
    <div class="card">
      <div class="row">
        <input id="vocab-q" placeholder="Search word, definition, or Vietnamese…" style="flex:1" />
        <select id="vocab-topic">${topicOptions}</select>
        <button class="primary" id="vocab-search">Search</button>
      </div>
      <details>
        <summary style="cursor:pointer; margin-bottom:8px;">+ Add new word</summary>
        <div class="row">
          <input id="nv-word" placeholder="Headword (e.g. resilient)" />
          <input id="nv-pos" placeholder="POS (noun/verb/adj)" style="width:130px" />
          <input id="nv-def" placeholder="English definition" style="flex:1" />
          <input id="nv-vi" placeholder="Vietnamese translation" style="flex:1" />
          <select id="nv-topic"><option value="">No topic</option>${topics.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("")}</select>
          <button class="primary" id="nv-save">Save</button>
        </div>
      </details>
    </div>
    <div class="card"><ul class="clean" id="vocab-list"></ul></div>`;

  async function refreshList() {
    const q = el("vocab").querySelector("#vocab-q").value;
    const tidVal = el("vocab").querySelector("#vocab-topic").value;
    vocabFilterTopicId = tidVal ? Number(tidVal) : null;
    const rows = await invoke("search_vocab_cmd", { q, topicId: vocabFilterTopicId });
    const ul = el("vocab").querySelector("#vocab-list");
    ul.innerHTML = rows
      .map(
        (v) => `<li>
          <div>
            <b>${esc(v.headword)}</b> <span class="muted">${esc(v.pos ?? "")} ${esc(v.pronunciation ?? "")}</span>
            <div>${esc(v.definition_en ?? "")}</div>
            <div class="muted">${esc(v.translation_vi ?? "")}</div>
          </div>
          <div class="row" style="margin:0">
            <button class="small" data-speak="${esc(v.headword)}">🔊</button>
            <button class="small danger" data-del="${v.id}">Delete</button>
          </div>
        </li>`
      )
      .join("") || `<li class="muted">No vocabulary found.</li>`;

    ul.querySelectorAll("button[data-speak]").forEach((b) =>
      b.addEventListener("click", () => speakText(b.dataset.speak))
    );
    ul.querySelectorAll("button[data-del]").forEach((b) =>
      b.addEventListener("click", async () => {
        await invoke("delete_vocab_cmd", { vocabId: Number(b.dataset.del) });
        refreshList();
      })
    );
  }

  el("vocab").querySelector("#vocab-search").addEventListener("click", refreshList);
  el("vocab").querySelector("#vocab-topic").addEventListener("change", refreshList);
  el("vocab").querySelector("#vocab-q").addEventListener("keydown", (e) => { if (e.key === "Enter") refreshList(); });
  el("vocab").querySelector("#nv-save").addEventListener("click", async () => {
    const headword = el("vocab").querySelector("#nv-word").value.trim();
    if (!headword) return;
    const tid = el("vocab").querySelector("#nv-topic").value;
    await invoke("add_vocab_cmd", {
      v: {
        headword,
        pos: el("vocab").querySelector("#nv-pos").value.trim() || null,
        definition_en: el("vocab").querySelector("#nv-def").value.trim() || null,
        translation_vi: el("vocab").querySelector("#nv-vi").value.trim() || null,
        source: "manual",
        topic_ids: tid ? [Number(tid)] : [],
      },
    });
    el("vocab").querySelector("#nv-word").value = "";
    refreshList();
  });

  await refreshList();
}

// --- 3. Mindmap (vis-network: parent_id hierarchy + topic_links) ---
async function loadMindmap() {
  if (!(await checkDbStatus())) return;
  const { DataSet } = await import("vis-data/peer");
  const { Network } = await import("vis-network/peer");
  const [topics, links] = await invoke("topics_cmd");

  const topicOpts = topics.map((t) => `<option value="${t.id}">${esc(t.icon ?? "📁")} ${esc(t.name)}</option>`).join("");
  el("mindmap").innerHTML = `
    <div class="card row">
      <input id="mm-name" placeholder="New topic name…" />
      <select id="mm-parent"><option value="">Root topic</option>${topicOpts}</select>
      <input id="mm-color" type="color" value="#4f8cff" style="width:44px; padding:2px" />
      <button class="primary" id="mm-add-topic">+ Add Topic</button>
      <span class="muted">|</span>
      <select id="mm-from">${topicOpts}</select>
      <select id="mm-to">${topicOpts}</select>
      <input id="mm-rel" placeholder="Relation" value="related" style="width:120px" />
      <button id="mm-add-link">+ Link</button>
    </div>
    <div class="split">
      <div class="card" style="padding:8px"><div id="mindmap-canvas"></div></div>
      <div class="card" id="mm-inspector"><p class="muted">Click any topic node to inspect its vocabulary & exercises.</p></div>
    </div>`;

  function depth(ts, t) {
    let d = 0, cur = t;
    while (cur && cur.parent_id) {
      d++;
      cur = ts.find((x) => x.id === cur.parent_id);
      if (!cur || d > 10) break;
    }
    return d;
  }

  const nodes = new DataSet(
    topics.map((t) => ({
      id: t.id,
      label: `${t.icon ?? "📁"} ${t.name}`,
      color: t.color ?? "#4f8cff",
      level: depth(topics, t),
    }))
  );

  // Combine tree edges (parent_id -> id) AND cross-links (from_topic -> to_topic).
  const parentEdges = topics
    .filter((t) => t.parent_id != null)
    .map((t) => ({
      from: t.parent_id,
      to: t.id,
      arrows: "to",
      dashes: false,
      color: { color: "#6c8eef" },
    }));
  const crossEdges = links.map((l) => ({
    from: l.from_topic,
    to: l.to_topic,
    label: l.relation,
    dashes: true,
    arrows: "to",
    color: { color: "#f2a33c" },
  }));

  const net = new Network(
    el("mindmap").querySelector("#mindmap-canvas"),
    { nodes, edges: [...parentEdges, ...crossEdges] },
    { physics: true, layout: { hierarchical: false } }
  );

  net.on("selectNode", async (params) => {
    const tid = params.nodes[0];
    const topic = topics.find((t) => t.id === tid);
    if (!topic) return;
    const vocabRows = await invoke("search_vocab_cmd", { q: "", topicId: tid });
    const exRows = await invoke("exercises_cmd", { topicId: tid });
    const insp = el("mindmap").querySelector("#mm-inspector");
    insp.innerHTML = `
      <h3>${esc(topic.icon ?? "📁")} ${esc(topic.name)}</h3>
      <div class="row">
        <button class="primary small" id="mm-filter-vocab">Open in Vocabulary (${vocabRows.length})</button>
        <button class="danger small" id="mm-del-topic">Delete Topic</button>
      </div>
      <h4>Vocabulary (${vocabRows.length})</h4>
      <ul class="clean">${vocabRows.map((v) => `<li><b>${esc(v.headword)}</b> <span class="muted">${esc(v.translation_vi ?? "")}</span></li>`).join("") || "<li class='muted'>None</li>"}</ul>
      <h4>Exercises (${exRows.length})</h4>
      <ul class="clean">${exRows.map((e) => `<li>${esc(e.title)} <span class="badge">${esc(e.type)}</span></li>`).join("") || "<li class='muted'>None</li>"}</ul>`;
    insp.querySelector("#mm-filter-vocab").addEventListener("click", () => {
      vocabFilterTopicId = tid;
      switchTab("vocab");
    });
    insp.querySelector("#mm-del-topic").addEventListener("click", async () => {
      await invoke("delete_topic_cmd", { id: tid });
      loadMindmap();
    });
  });

  el("mindmap").querySelector("#mm-add-topic").addEventListener("click", async () => {
    const name = el("mindmap").querySelector("#mm-name").value.trim();
    if (!name) return;
    const parentVal = el("mindmap").querySelector("#mm-parent").value;
    await invoke("create_topic_cmd", {
      name,
      parentId: parentVal ? Number(parentVal) : null,
      icon: "📌",
      color: el("mindmap").querySelector("#mm-color").value,
    });
    loadMindmap();
  });

  el("mindmap").querySelector("#mm-add-link").addEventListener("click", async () => {
    const fromTopic = Number(el("mindmap").querySelector("#mm-from").value);
    const toTopic = Number(el("mindmap").querySelector("#mm-to").value);
    const relation = el("mindmap").querySelector("#mm-rel").value.trim() || "related";
    if (!fromTopic || !toTopic || fromTopic === toTopic) return;
    await invoke("create_topic_link_cmd", { fromTopic, toTopic, relation });
    loadMindmap();
  });
}

// --- 4. Exercises ---
async function loadExercises() {
  if (!(await checkDbStatus())) return;
  const exs = await invoke("exercises_cmd", { topicId: null });
  el("exercises").innerHTML = `
    <div class="split">
      <div class="card">
        <h3>Exercise Suite</h3>
        <ul class="clean" id="ex-list">
          ${exs.map((e) => `<li><div><b>${esc(e.title)}</b><div><span class="badge">${esc(e.type)}</span></div></div><button class="primary small" data-eid="${e.id}">Do</button></li>`).join("")}
        </ul>
      </div>
      <div id="ex-player" class="card"><p class="muted">Select an exercise on the left to start.</p></div>
    </div>`;

  el("exercises").querySelectorAll("button[data-eid]").forEach((b) => {
    b.addEventListener("click", () => {
      const ex = exs.find((x) => x.id === Number(b.dataset.eid));
      if (ex) renderExercise(ex);
    });
  });
}

function renderExercise(ex) {
  const player = el("exercises").querySelector("#ex-player");
  const p = ex.payload || {};
  const startedAt = Date.now();

  if (ex.type === "ai_conversation") {
    player.innerHTML = `<h3>${esc(ex.title)}</h3><p>${esc(p.scenario ?? "Role-play conversation")}</p>
      <button class="primary" id="ex-go-chat">Start in AI Chat</button>`;
    player.querySelector("#ex-go-chat").addEventListener("click", () => switchTab("chat"));
    return;
  }

  if (ex.type === "ielts_reading" || ex.type === "ielts_listening") {
    const questions = p.questions || (p.parts?.[0]?.questions ?? []);
    const passage = (p.passages || []).join("\n\n") || p.parts?.[0]?.transcript || "";
    player.innerHTML = `<h3>${esc(ex.title)}</h3>
      <div style="max-height:180px; overflow-y:auto; margin-bottom:10px; white-space:pre-wrap" class="muted">${esc(passage)}</div>
      ${questions.map((q, idx) => `<div style="margin-bottom:8px"><div>${idx + 1}. ${esc(q.q)}</div><input class="ex-q-ans" data-idx="${idx}" placeholder="Your answer…" /></div>`).join("")}
      <button class="primary" id="ex-submit">Submit</button><p id="ex-result"></p>`;
    player.querySelector("#ex-submit").addEventListener("click", async () => {
      let score = 0;
      const given = [];
      questions.forEach((q, idx) => {
        const val = player.querySelector(`.ex-q-ans[data-idx="${idx}"]`).value.trim();
        given.push(val);
        if (val.toLowerCase() === String(q.a ?? q.answer ?? "").trim().toLowerCase()) score++;
      });
      const dur = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      player.querySelector("#ex-result").textContent = `Score: ${score}/${questions.length} (${dur}s)`;
      await invoke("record_attempt_cmd", { exerciseId: ex.id, score, maxScore: Math.max(1, questions.length), answers: { given }, durationSec: dur });
    });
    return;
  }

  const options = Array.isArray(p.options) ? p.options : null;
  const promptText = p.prompt ?? p.sentence ?? JSON.stringify(p);
  const answer = String(p.answer ?? "");

  player.innerHTML = `<h3>${esc(ex.title)}</h3>
    <p>${esc(promptText)}</p>
    ${p.hint ? `<p class="muted">Hint: ${esc(p.hint)}</p>` : ""}
    ${options ? `<div class="row">${options.map((o) => `<button class="ex-opt" data-val="${esc(o)}">${esc(o)}</button>`).join("")}</div>` : `<input id="ex-answer" placeholder="Type your answer…" />`}
    <div style="margin-top:10px"><button class="primary" id="ex-submit">Submit</button></div>
    <p id="ex-result"></p>`;

  let selectedOpt = "";
  player.querySelectorAll(".ex-opt").forEach((b) =>
    b.addEventListener("click", () => {
      selectedOpt = b.dataset.val;
      player.querySelectorAll(".ex-opt").forEach((x) => x.classList.toggle("primary", x === b));
    })
  );

  player.querySelector("#ex-submit").addEventListener("click", async () => {
    const given = options ? selectedOpt : player.querySelector("#ex-answer").value.trim();
    const ok = given.toLowerCase() === answer.trim().toLowerCase();
    const dur = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    player.querySelector("#ex-result").textContent = ok ? "✅ Correct" : `❌ Expected: ${answer}`;
    await invoke("record_attempt_cmd", { exerciseId: ex.id, score: ok ? 1 : 0, maxScore: 1, answers: { given }, durationSec: dur });
  });
}

// --- 5. IELTS Exam Mode ---
let ieltsTimer = null;
async function loadIelts() {
  if (!(await checkDbStatus())) return;
  const tests = await invoke("ielts_tests_cmd", { skill: null });
  el("ielts").innerHTML = `
    <div class="split">
      <div class="card">
        <h3>IELTS Practice Tests</h3>
        <ul class="clean">
          ${tests.map((t) => `<li><div><b>${esc(t.title)}</b> <span class="badge">${esc(t.skill)} · ${t.duration_min}m</span></div><button class="primary small" data-tid="${t.id}">Start</button></li>`).join("")}
        </ul>
      </div>
      <div id="ielts-player" class="card"><p class="muted">Select a Reading or Listening test to begin.</p></div>
    </div>`;

  el("ielts").querySelectorAll("button[data-tid]").forEach((b) => {
    b.addEventListener("click", () => {
      const test = tests.find((x) => x.id === Number(b.dataset.tid));
      if (test) startIeltsTest(test);
    });
  });
}

function startIeltsTest(test) {
  if (ieltsTimer) clearInterval(ieltsTimer);
  const player = el("ielts").querySelector("#ielts-player");
  let remaining = (test.duration_min || 30) * 60;
  let audioPlayed = false;
  const parts = Array.isArray(test.parts) ? test.parts : [];

  player.innerHTML = `
    <div class="row" style="justify-content:space-between">
      <h3 style="margin:0">${esc(test.title)}</h3>
      <span class="badge" id="ielts-clock"></span>
    </div>
    ${test.skill === "listening" ? `<div class="row"><button class="primary small" id="ielts-play">▶ Play Recording (1x only)</button><span id="ielts-audio-st" class="muted"></span></div>` : ""}
    ${parts.map((pt, pi) => `
      <div style="margin-top:10px; padding-top:10px; border-top:1px solid var(--border)">
        <b>Part ${pt.part ?? pi + 1}${pt.title ? `: ${esc(pt.title)}` : ""}</b>
        ${pt.passage ? `<p style="white-space:pre-wrap">${esc(pt.passage)}</p>` : ""}
        ${(pt.questions || []).map((q, qi) => `
          <div style="margin:8px 0">
            <div>${qi + 1}. ${esc(q.q)} <span class="muted">[${esc(q.type || "short_answer")}]</span></div>
            ${q.type === "true_false_not_given"
              ? `<select class="ielts-ans" data-p="${pi}" data-q="${qi}"><option value="">Select…</option><option value="TRUE">TRUE</option><option value="FALSE">FALSE</option><option value="NOT GIVEN">NOT GIVEN</option></select>`
              : `<input class="ielts-ans" data-p="${pi}" data-q="${qi}" placeholder="Answer…" />`}
          </div>`).join("")}
      </div>`).join("")}
    <button class="primary" id="ielts-submit">Grade Test</button>
    <p id="ielts-score"></p>`;

  const clock = player.querySelector("#ielts-clock");
  const updateClock = () => {
    const m = Math.floor(remaining / 60);
    const s = String(remaining % 60).padStart(2, "0");
    clock.textContent = `⏱ ${m}:${s}`;
  };
  updateClock();
  ieltsTimer = setInterval(() => {
    if (remaining > 0) remaining--;
    updateClock();
  }, 1000);

  if (test.skill === "listening") {
    const playBtn = player.querySelector("#ielts-play");
    playBtn.addEventListener("click", async () => {
      if (audioPlayed) return;
      audioPlayed = true;
      playBtn.disabled = true;
      player.querySelector("#ielts-audio-st").textContent = "Playing once (IELTS rule)…";
      if (test.audio_url) {
        const audio = new Audio(test.audio_url);
        audio.play();
      } else {
        const scriptText = parts.map((p) => p.transcript || "").join(". ");
        await playTts(scriptText);
      }
      player.querySelector("#ielts-audio-st").textContent = "Recording finished (replay locked).";
    });
  }

  player.querySelector("#ielts-submit").addEventListener("click", () => {
    if (ieltsTimer) clearInterval(ieltsTimer);
    let score = 0, total = 0;
    parts.forEach((pt, pi) => {
      (pt.questions || []).forEach((q, qi) => {
        total++;
        const inp = player.querySelector(`.ielts-ans[data-p="${pi}"][data-q="${qi}"]`);
        if (inp && inp.value.trim().toLowerCase() === String(q.answer ?? "").trim().toLowerCase()) score++;
      });
    });
    player.querySelector("#ielts-score").textContent = `Result: ${score} / ${total}`;
  });
}

// --- 6. AI Chat + Voice + Missions ---
let mediaStream = null;
let audioCtx = null;
let pcmChunks = [];
let isRecording = false;

async function loadChat() {
  if (!(await checkDbStatus())) return;
  const settings = await invoke("get_settings_cmd").catch(() => ({}));
  const savedMode = settings.chat_mode || "mistral";

  el("chat").innerHTML = `
    <div class="card row">
      <label>AI mode:
        <select id="chat-mode">
          <option value="mistral" ${savedMode === "mistral" ? "selected" : ""}>Mistral API (priority)</option>
          <option value="ollama" ${savedMode === "ollama" ? "selected" : ""}>Local (Ollama)</option>
          <option value="stub" ${savedMode === "stub" ? "selected" : ""}>Stub (offline test)</option>
        </select>
      </label>
      <label>Difficulty:
        <select id="chat-diff">
          <option value="easy">Easy (1 mission)</option>
          <option value="medium">Medium (3 missions)</option>
          <option value="hard">Hard (5 missions)</option>
        </select>
      </label>
      <label><input type="checkbox" id="chat-tts" /> Speak replies</label>
      <button class="primary" id="chat-start">Start session</button>
      <button class="danger" id="chat-end">End session</button>
    </div>
    <div class="split">
      <div class="card">
        <div id="chat-log"></div>
        <div class="row" style="margin:0">
          <input id="chat-input" style="flex:1" placeholder="Type or press 🎤 Mic… (say 'kết thúc' / 'end session' / 'stop' to exit)" />
          <button id="chat-mic">🎤 Mic</button>
          <button class="primary" id="chat-send">Send</button>
        </div>
      </div>
      <div class="card">
        <h3 style="margin-top:0">Session Missions</h3>
        <div id="chat-suggest-end" class="banner" style="display:none; margin-bottom:10px"></div>
        <ul class="clean" id="chat-missions"><li class="muted">Start a session to receive missions.</li></ul>
      </div>
    </div>`;

  const sel = el("chat").querySelector("#chat-mode");
  await invoke("set_chat_mode", { mode: sel.value }).catch(() => {});
  sel.addEventListener("change", () => invoke("set_chat_mode", { mode: sel.value }));

  el("chat").querySelector("#chat-start").addEventListener("click", async () => {
    const diff = el("chat").querySelector("#chat-diff").value;
    const [conv, missions] = await invoke("chat_start_session", { mode: "text", difficulty: diff, topic: null });
    currentConv = conv.id;
    activeStreamEl = null;
    el("chat").querySelector("#chat-log").innerHTML = "";
    renderMissions(missions);
    const intro = missions.map((m) => `${m.seq}. ${m.title}${m.description ? ` — ${m.description}` : ""}`).join("\n");
    appendMsg("assistant", intro);
  });

  el("chat").querySelector("#chat-send").addEventListener("click", () => sendChatDb());
  el("chat").querySelector("#chat-input").addEventListener("keydown", (e) => { if (e.key === "Enter") sendChatDb(); });
  el("chat").querySelector("#chat-mic").addEventListener("click", toggleMic);
  el("chat").querySelector("#chat-end").addEventListener("click", async () => {
    if (!currentConv) return;
    await invoke("chat_end_session", { conversationId: currentConv, reason: "manual" });
    appendMsg("assistant", "⏹ Session ended. Transcript & AI review saved in Reports.");
    currentConv = null;
  });
}

function renderMissions(missions) {
  const ul = el("chat")?.querySelector("#chat-missions");
  if (!ul) return;
  ul.innerHTML = missions
    .map(
      (m) => `<li>
        <div>
          <b>${m.seq}. ${esc(m.title)}</b>
          ${m.description ? `<div class="muted">${esc(m.description)}</div>` : ""}
          <span class="badge ${esc(m.status)}">${esc(m.status)}</span>
        </div>
        <div class="row" style="margin:0">
          <button class="small success" data-mid="${m.id}" data-st="achieved">✓</button>
          <button class="small" data-mid="${m.id}" data-st="skipped">Skip</button>
        </div>
      </li>`
    )
    .join("");
  ul.querySelectorAll("button[data-mid]").forEach((b) =>
    b.addEventListener("click", async () => {
      const res = await invoke("chat_update_mission_cmd", {
        conversationId: currentConv,
        missionId: Number(b.dataset.mid),
        status: b.dataset.st,
      });
      renderMissions(res.missions);
      const banner = el("chat").querySelector("#chat-suggest-end");
      if (res.all_done) {
        banner.style.display = "flex";
        banner.innerHTML = `<span>All missions complete! End session & generate review?</span>
          <button class="primary small" id="confirm-end-all">End & Review</button>`;
        banner.querySelector("#confirm-end-all").addEventListener("click", async () => {
          await invoke("chat_end_session", { conversationId: currentConv, reason: "all_missions_done" });
          appendMsg("assistant", "✅ All missions completed! Review saved in Reports.");
          banner.style.display = "none";
          currentConv = null;
        });
      }
    })
  );
}

function appendMsg(role, text) {
  const log = el("chat")?.querySelector("#chat-log");
  if (!log) return null;
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.textContent = text;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
  return div;
}

// DB-backed chat send (Tauri invoke). Renamed from sendChat so the Lazy Learn
// demo sendChat (ported below) can keep the reference name; all invoke() logic preserved.
async function sendChatDb(overrideText = null) {
  const input = el("chat")?.querySelector("#chat-input");
  const text = (overrideText ?? input?.value ?? "").trim();
  if (!text) return;
  if (!currentConv) {
    const diff = el("chat")?.querySelector("#chat-diff")?.value || "easy";
    const [conv, missions] = await invoke("chat_start_session", { mode: "text", difficulty: diff, topic: null });
    currentConv = conv.id;
    renderMissions(missions);
  }
  if (!overrideText && input) input.value = "";
  appendMsg("user", text);
  activeStreamEl = appendMsg("assistant", "");
  try {
    const reply = await invoke("chat_send", { conversationId: currentConv, text });
    if (reply === "__ENDED_BY_VOICE_COMMAND__") {
      if (activeStreamEl) activeStreamEl.textContent = "⏹ Session ended by voice command (transcript + review saved).";
      currentConv = null;
    } else {
      if (activeStreamEl) activeStreamEl.textContent = reply;
      if (el("chat")?.querySelector("#chat-tts")?.checked) {
        playTts(reply);
      }
    }
  } catch (e) {
    if (activeStreamEl) activeStreamEl.textContent = "Error: " + e;
  } finally {
    activeStreamEl = null;
  }
}

async function toggleMic() {
  const btn = el("chat")?.querySelector("#chat-mic");
  if (!isRecording) {
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioCtx = new AudioContext({ sampleRate: 16000 });
      const src = audioCtx.createMediaStreamSource(mediaStream);
      const proc = audioCtx.createScriptProcessor(4096, 1, 1);
      pcmChunks = [];
      proc.onaudioprocess = (e) => pcmChunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      src.connect(proc);
      proc.connect(audioCtx.destination);
      isRecording = true;
      btn.textContent = "⏹ Stop Mic";
      btn.classList.add("danger");
    } catch (e) {
      appendMsg("assistant", "Microphone unavailable: " + e);
    }
  } else {
    isRecording = false;
    btn.textContent = "🎤 Mic";
    btn.classList.remove("danger");
    mediaStream?.getTracks().forEach((t) => t.stop());
    const wav = encodeWav16k(pcmChunks, audioCtx?.sampleRate || 16000);
    await audioCtx?.close();
    try {
      const text = await invoke("voice_transcribe_wav_cmd", { wavBytes: Array.from(wav) });
      if (text && text.trim()) await sendChatDb(text.trim());
    } catch (e) {
      appendMsg("assistant", "STT error: " + e);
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

async function playTts(text) {
  try {
    const bytes = await invoke("voice_tts_wav_cmd", { text });
    const blob = new Blob([new Uint8Array(bytes)], { type: "audio/wav" });
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    await audio.play();
  } catch {
    speakText(text);
  }
}

function speakText(text) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-US";
  window.speechSynthesis.speak(u);
}

// --- 7. Reports ---
async function loadReports() {
  if (!(await checkDbStatus())) return;
  const reviews = await invoke("reviews_cmd");
  el("reports").innerHTML = `
    <div class="split">
      <div class="card">
        <h3>Session Reviews</h3>
        <ul class="clean">
          ${reviews.map((r) => `<li><div><b>Session #${r.conversation_id}</b> <span class="badge">${esc(r.difficulty ?? "free")}</span><div class="muted">${esc((r.summary ?? "").slice(0, 90))}</div></div><button class="primary small" data-rid="${r.id}">View</button></li>`).join("") || "<li class='muted'>No ended sessions yet.</li>"}
        </ul>
      </div>
      <div class="card" id="report-detail"><p class="muted">Select a session review to inspect transcript & export.</p></div>
    </div>`;

  el("reports").querySelectorAll("button[data-rid]").forEach((b) => {
    b.addEventListener("click", () => {
      const r = reviews.find((x) => x.id === Number(b.dataset.rid));
      if (r) showReportDetail(r);
    });
  });
}

async function showReportDetail(r) {
  const detail = el("reports").querySelector("#report-detail");
  const msgs = await invoke("chat_history", { conversationId: r.conversation_id }).catch(() => []);
  const newVocab = Array.isArray(r.new_vocabulary) ? r.new_vocabulary : [];

  detail.innerHTML = `
    <div class="row no-print" style="justify-content:space-between">
      <h3 style="margin:0">Session #${r.conversation_id} (${esc(r.difficulty ?? "free")})</h3>
      <div class="row" style="margin:0">
        <button class="small" id="rep-md">Export .md</button>
        <button class="small" id="rep-pdf">Print / PDF</button>
      </div>
    </div>
    <p><b>Summary:</b> ${esc(r.summary ?? "—")}</p>
    <p><b>Strengths:</b> ${esc(r.strengths ?? "—")}</p>
    <p><b>Weaknesses:</b> ${esc(r.weaknesses ?? "—")}</p>
    <p><b>Suggested next:</b> ${esc(r.suggested_next ?? "—")}</p>
    <div><b>New vocabulary:</b>
      <div class="chips">${newVocab.map((w) => `<span class="chip">${esc(w)} <button class="small" data-save="${esc(w)}">+</button></span>`).join("") || "<span class='muted'>None</span>"}</div>
    </div>
    <h4 style="margin-top:14px">Transcript</h4>
    <div style="max-height:240px; overflow-y:auto">${msgs.map((m) => `<p><b>${esc(m.role)}:</b> ${esc(m.content)}</p>`).join("")}</div>`;

  detail.querySelectorAll("button[data-save]").forEach((b) =>
    b.addEventListener("click", async () => {
      await invoke("add_vocab_cmd", { v: { headword: b.dataset.save, source: "exercise", topic_ids: [] } });
      b.textContent = "✔";
    })
  );

  detail.querySelector("#rep-pdf").addEventListener("click", () => window.print());
  detail.querySelector("#rep-md").addEventListener("click", () => {
    const md = `# Session #${r.conversation_id} Review\n\n- Difficulty: ${r.difficulty ?? "free"}\n- Provider: ${r.provider}/${r.model}\n\n## Summary\n${r.summary ?? ""}\n\n## Strengths\n${r.strengths ?? ""}\n\n## Weaknesses\n${r.weaknesses ?? ""}\n\n## Transcript\n` +
      msgs.map((m) => `- **${m.role}**: ${m.content}`).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([md], { type: "text/markdown" }));
    a.download = `session-${r.conversation_id}-review.md`;
    a.click();
  });
}

// --- 8. Settings ---
async function loadSettings() {
  if (!(await checkDbStatus())) return;
  const s = await invoke("get_settings_cmd");
  el("settings").innerHTML = `
    <div class="card">
      <h3>Application Settings</h3>
      <div class="row"><label style="width:180px">AI Mode</label>
        <select id="st-mode">
          <option value="mistral" ${s.chat_mode === "mistral" ? "selected" : ""}>Mistral API (priority)</option>
          <option value="ollama" ${s.chat_mode === "ollama" ? "selected" : ""}>Local (Ollama)</option>
          <option value="stub" ${s.chat_mode === "stub" ? "selected" : ""}>Stub</option>
        </select>
      </div>
      <div class="row"><label style="width:180px">Mistral Model</label><input id="st-mistral-model" value="${esc(s.mistral_model ?? "mistral-small-latest")}" style="flex:1" /></div>
      <div class="row"><label style="width:180px">Ollama URL</label><input id="st-ollama-url" value="${esc(s.ollama_base_url ?? "http://127.0.0.1:11434")}" style="flex:1" /></div>
      <div class="row"><label style="width:180px">Ollama Model</label><input id="st-ollama-model" value="${esc(s.ollama_model ?? "llama3.2")}" style="flex:1" /></div>
      <div class="row"><label style="width:180px">LibreTranslate URL</label><input id="st-libre-url" value="${esc(s.libretranslate_url ?? "http://127.0.0.1:5000")}" style="flex:1" /></div>
      <div class="row"><label style="width:180px">Popup Hotkey</label><input id="st-hotkey" value="${esc(s.popup_hotkey ?? "ctrl+shift+d")}" /></div>
      <div class="row"><label><input type="checkbox" id="st-startup" ${s.run_at_startup ? "checked" : ""} /> Run at Windows startup</label></div>
      <button class="primary" id="st-save">Save Settings</button>
      <span id="st-msg" class="muted"></span>
    </div>`;

  el("settings").querySelector("#st-save").addEventListener("click", async () => {
    const payload = {
      chat_mode: el("settings").querySelector("#st-mode").value,
      mistral_model: el("settings").querySelector("#st-mistral-model").value.trim(),
      ollama_base_url: el("settings").querySelector("#st-ollama-url").value.trim(),
      ollama_model: el("settings").querySelector("#st-ollama-model").value.trim(),
      libretranslate_url: el("settings").querySelector("#st-libre-url").value.trim(),
      popup_hotkey: el("settings").querySelector("#st-hotkey").value.trim(),
      run_at_startup: el("settings").querySelector("#st-startup").checked,
    };
    await invoke("save_settings_cmd", { settings: payload });
    el("settings").querySelector("#st-msg").textContent = "✔ Settings saved.";
  });
}

const loaders = {
  dashboard: loadDashboard,
  vocab: loadVocab,
  mindmap: loadMindmap,
  exercises: loadExercises,
  ielts: loadIelts,
  chat: loadChat,
  reports: loadReports,
  settings: loadSettings,
};

// Register global Tauri event listeners ONCE at module startup (prevents listener leaks).
await listen("chat-token", (ev) => {
  if (ev.payload.conversation_id === currentConv && activeStreamEl) {
    activeStreamEl.textContent += ev.payload.delta;
    const log = el("chat")?.querySelector("#chat-log");
    if (log) log.scrollTop = log.scrollHeight;
  }
});

await listen("app-event", () => {
  if (currentTab === "dashboard") loadDashboard();
});

await listen("explain-phrase", async (ev) => {
  const phrase = ev.payload?.phrase;
  if (!phrase) return;
  switchTab("chat");
  setTimeout(() => {
    sendChatDb(`Please explain the meaning, usage, and examples of: "${phrase}"`);
  }, 150);
});

// Legacy tab-based dashboard boot (only when the old #tabs shell exists).
if (document.getElementById("tabs")) loadDashboard();

// ============================================================================
// Lazy Learn UI port (docs/plan/lazy-learn-reference.html) — view layer.
// Renders into #main via a hash router; DB-backed invoke() calls from above
// are merged into the demo templates where a view needs live data.
// ============================================================================

const state = {
  route: 'overview', theme: readStorage('theme', 'galaxy'), saved: readStorage('saved', [0, 1, 2, 3, 4, 5]),
  starred: readStorage('starred', [0]), settings: readStorage('settings', { provider: 'mistral', model: 'mistral-small-latest', hotkey: 'Ctrl+Shift+D' }),
  reports: readStorage('reports', [sampleReport]), attempts: readStorage('attempts', []),
  topic: topics[0], query: '', filter: '', onlyStarred: false, exercise: 0, exerciseResult: null, report: 0,
  chat: null, difficulty: 'Dễ', quiz: { reading: {}, listening: {} }, readPane: 'passage',
  translation: { input: 'would you like', language: 'vi', index: null },
  dbReviews: null, dbReportIndex: null,
  exerciseLevelFilter: 0, dbVocab: null, vocabProgressMap: null,
};

// --- DB-first helpers (exercise engine v2) ---
// 1. Try the DB call first; only fall back to the demo producer when the DB
//    is offline or the command is not implemented yet.
async function dbOrDemo(dbPromise, demoFn) {
  try { return await dbPromise; } catch { return demoFn(); }
}

// Remaining (incomplete) exercise count of one generated batch. Tolerates the
// different field names the backend may return.
function pendingRemaining(g) {
  if (typeof g?.pending === 'number') return g.pending;
  if (typeof g?.incomplete === 'number') return g.incomplete;
  const total = Number(g?.total ?? g?.exercise_count ?? 0);
  const done = Number(g?.done ?? g?.completed ?? g?.completed_count ?? 0);
  return Math.max(0, total - done);
}
function generationTotal(g) {
  return Number(g?.total ?? g?.exercise_count ?? pendingRemaining(g) ?? 0);
}

// Level badge (L1-L5) + points for a vocab row, merged from vocab_progress.
function levelBadge(vocabId, progressMap) {
  const p = progressMap?.get(vocabId) || {};
  const level = p.level ?? 1;
  const points = p.points ?? 0;
  return `<span class="badge l${level}" data-level-vocab="${vocabId}" title="Cấp ${level} · ${points} điểm">L${level} · ${points}đ</span>`;
}

// DB vocab list with level badges (primary list in the vocabulary view).
function dbWordList(rows, progressMap) {
  if (!rows.length) return empty('Chưa có từ phù hợp.');
  return `<ul class="list">${rows.map(v => `<li class="list-item word"><div><span class="list-label">${h(v.headword)}</span> ${levelBadge(v.id, progressMap)}
      <span class="list-meta">${h(v.pos ?? '')} ${h(v.pronunciation ?? '')} · ${h(v.translation_vi ?? '')}</span>
      <span class="list-meta">${h(v.definition_en ?? '')}</span></div>
      <div class="row">${iconButton('volume_up', 'Phát âm ' + v.headword, 'speak-db', `data-text="${h(v.headword)}"`)}</div></li>`).join('')}</ul>`;
}

// 7. Record one answer for a vocab word and refresh its level badge in-place.
async function recordAnswerForWord(wordText, correct) {
  try {
    const rows = await invoke("search_vocab_cmd", { q: wordText, topicId: null });
    const row = rows.find(v => v.headword.toLowerCase() === wordText.toLowerCase()) || rows[0];
    if (!row) return;
    await invoke("record_answer_cmd", { vocabId: row.id, correct });
    try {
      const progress = await invoke("get_all_vocab_progress_cmd");
      const p = (progress || []).find(x => (x.vocab_id ?? x.id) === row.id);
      if (p) {
        const badgeEl = document.querySelector(`[data-level-vocab="${row.id}"]`);
        if (badgeEl) {
          badgeEl.className = `badge l${p.level ?? 1}`;
          badgeEl.textContent = `L${p.level ?? 1} · ${p.points ?? 0}đ`;
          badgeEl.title = `Cấp ${p.level ?? 1} · ${p.points ?? 0} điểm`;
        }
      }
    } catch { /* progress re-read unavailable */ }
  } catch { /* DB offline or command not implemented yet */ }
}

function wordList(items, withActions = true) {
  if (!items.length) return empty('Chưa có từ phù hợp.');
  return `<ul class="list">${items.map(item => {
    const i = wordIndex(item);
    const starred = state.starred.includes(i);
    return `<li class="list-item word"><div><span class="list-label">${h(item.word)}</span>
      <span class="list-meta">${h(item.ipa)} · ${h(item.type)} · ${h(item.vi)}</span>
      ${withActions ? `<span class="list-meta">${h(item.example)}</span>` : ''}</div>
      <div class="row">${iconButton('volume_up', 'Phát âm ' + item.word, 'speak', `data-word="${i}"`)}
      ${withActions ? iconButton('star', starred ? 'Bỏ đánh dấu' : 'Đánh dấu từ', 'star', `data-word="${i}" aria-pressed="${starred}"`) : ''}</div></li>`;
  }).join('')}</ul>`;
}

function vocabularyItems() {
  const q = state.query.trim().toLocaleLowerCase('vi');
  return state.saved.map(i => dictionary[i]).filter(Boolean).filter(item =>
    (!state.filter || item.topic === state.filter) && (!state.onlyStarred || state.starred.includes(wordIndex(item))) &&
    (!q || (item.word + ' ' + item.vi).toLocaleLowerCase('vi').includes(q)));
}

async function overview() {
  let db = null;
  try { db = await invoke("dashboard_stats_cmd"); } catch { /* demo fallback */ }
  // 1. DB-first "Từ mới lưu": latest vocab rows from the DB; demo only when DB offline.
  const recentDb = await dbOrDemo(
    invoke("search_vocab_cmd", { q: "", topicId: null }).then(rows => (rows || []).slice(-3).reverse()),
    () => null
  );
  const progressMap = new Map(
    (await dbOrDemo(invoke("get_all_vocab_progress_cmd"), () => []) || [])
      .map(p => [p.vocab_id ?? p.id, p])
  );
  // 6. Pending alert banner when earlier generated batches still have incomplete exercises.
  const pendingGens = await dbOrDemo(invoke("get_pending_generations_cmd"), () => []);
  const incompleteCount = (pendingGens || []).reduce((a, g) => a + pendingRemaining(g), 0);
  const pendingBanner = incompleteCount > 0
    ? `<div class="banner" role="status" style="margin-bottom:14px"><span>Bạn có ${incompleteCount} bài tập chưa hoàn thành từ đợt trước</span>${button('Tiếp tục luyện', { to: 'practice', style: 'primary' })}</div>`
    : '';
  const minutes = [12, 20, 17, 27, 13, 24, 0];
  const labels = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
  const chart = `<div class="activity" role="img" aria-label="${minutes.map((x, i) => labels[i] + ' ' + x + ' phút').join(', ')}">
    <div class="axis" aria-hidden="true"><span>30</span><span>20</span><span>10</span><span>0</span></div>
    <div class="bars" aria-hidden="true">${minutes.map((n, i) => `<div class="bar ${i === 3 ? 'highlight' : ''}" style="--height:${Math.max(1, n / 30 * 100)}%" title="${labels[i]} · ${n} phút"></div>`).join('')}</div>
    <div class="days" aria-hidden="true">${labels.map(x => `<span>${x}</span>`).join('')}</div></div>`;
  const stats = [
    [db ? db.vocab_count : state.saved.length, 'Từ đã lưu', 'book_2', ''],
    [db ? `${db.exercises_done} / ${db.exercises_pending}` : state.attempts.length, 'Bài đã làm', 'edit_note', 'mint'],
    [db ? Math.round(db.total_usage_sec / 60) + ' phút' : minutes.reduce((a, b) => a + b, 0) + ' phút', 'Thời gian học', 'bar_chart', 'warm'],
  ];
  return header('Tổng quan', 'Tiến độ học của bạn trong 7 ngày qua.') + pendingBanner + `<div class="stack">
    <section class="hero" aria-labelledby="hero-title">${sky()}<div class="hero-copy">
      ${badge('Gợi ý hôm nay')}<h2 class="hero-title" id="hero-title">Luyện nói theo tình huống</h2>
      <p>Gọi món bằng tiếng Anh trong một quán cà phê.</p>
      ${button('Bắt đầu luyện nói', { to: 'chat', symbol: 'mic', style: 'primary' })}
    </div></section>
    <div class="grid cols-3 dashboard-stats">${stats.map(([n, label, ic, color]) => `<div class="pane stat">${tile(ic, color)}<div><p>${label}</p><strong>${n}</strong></div></div>`).join('')}</div>
    <div class="grid split stack-at-tablet">
      <section class="pane"><div class="pane-head"><h2>Thời gian học</h2>${badge('7 ngày qua')}</div><p class="muted small">Số phút hoạt động mỗi ngày</p>${chart}</section>
      <section class="pane"><div class="pane-head"><h2>Từ mới lưu</h2>${button('Xem tất cả', { to: 'vocabulary', style: 'quiet' })}</div>
      ${recentDb && recentDb.length ? dbWordList(recentDb, progressMap) : wordList(state.saved.slice(-3).reverse().map(i => dictionary[i]).filter(Boolean), false)}</section>
    </div></div>`;
}

async function vocabulary() {
  // 1+4. DB is the primary list; the localStorage demo list is only a fallback
  //    when the DB is offline. Level badges (L1-L5) + points come from vocab_progress.
  const dbRows = await dbOrDemo(invoke("search_vocab_cmd", { q: "", topicId: null }), () => null);
  const usingDb = Array.isArray(dbRows);
  state.dbVocab = usingDb ? dbRows : null;
  const progressRows = await dbOrDemo(invoke("get_all_vocab_progress_cmd"), () => []);
  state.vocabProgressMap = new Map((progressRows || []).map(p => [p.vocab_id ?? p.id, p]));
  const items = usingDb ? dbRows : vocabularyItems();
  return header('Từ vựng', 'Tra cứu và ôn lại từ đã lưu.', button('Dịch nhanh', { to: 'translate', symbol: 'translate' })) + `<div class="stack">
    <section class="pane stack compact">
      <div class="filters">
      <label class="field-label"><span>Tìm từ hoặc nghĩa</span><input class="field" id="word-query" type="search" value="${h(state.query)}" placeholder="Ví dụ: confident"></label>
      ${usingDb ? '' : `<label class="field-label"><span>Chủ đề</span><select class="field" id="word-topic"><option value="">Tất cả chủ đề</option>${topics.map(x => `<option ${state.filter === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>`}
      </div>${usingDb ? '' : `<label class="row"><input type="checkbox" id="only-starred" ${state.onlyStarred ? 'checked' : ''}> Chỉ hiện từ đánh dấu</label>`}
    </section><section class="pane"><div class="pane-head"><h2>${usingDb ? 'Từ vựng trong CSDL' : 'Từ đã lưu (bản mẫu — CSDL đang offline)'}</h2><p id="word-count" class="small muted" role="status">${items.length} từ</p></div>
      <div id="word-results">${usingDb ? dbWordList(dbRows, state.vocabProgressMap) : wordList(items)}</div></section></div>`;
}

function topicDetail() {
  const words = state.saved.map(i => dictionary[i]).filter(item => item?.topic === state.topic);
  return `<div class="pane-head"><h2>${h(state.topic)}</h2>${badge(words.length + ' từ')}</div>${wordList(words, false)}
    <div class="actions" style="margin-top:14px">${button('Mở trong Từ vựng', { action: 'topic-words', symbol: 'arrow_forward' })}</div>`;
}

async function mindmap() {
  let dbCount = null;
  try { const [ts] = await invoke("topics_cmd"); dbCount = ts.length; } catch { /* demo fallback */ }
  return header('Sơ đồ chủ đề', 'Chọn một chủ đề để xem các từ được liên kết.', dbCount != null ? badge(dbCount + ' chủ đề trong CSDL') : '') + `<div class="grid split">
    <section class="pane"><h2>Chủ đề học</h2><div class="mindmap"><div class="core">Từ vựng của bạn</div>
    ${topics.map(topic => `<button class="topic" type="button" data-action="pick-topic" data-topic="${h(topic)}" aria-pressed="${topic === state.topic}">
      ${h(topic)}<span>${state.saved.filter(i => dictionary[i]?.topic === topic).length} từ</span></button>`).join('')}</div></section>
    <section class="pane" id="topic-detail">${topicDetail()}</section></div>`;
}

async function practice() {
  // 1. DB-first exercise list; demo cards only when the DB is offline.
  const dbExs = await dbOrDemo(invoke("exercises_cmd", { topicId: null }), () => null);
  const usingDb = Array.isArray(dbExs);
  // 3. Pending generated batches from the exercise cronjob.
  const pendingGens = await dbOrDemo(invoke("get_pending_generations_cmd"), () => []);
  const levelFilter = state.exerciseLevelFilter || 0;
  const filterBar = `<div class="row" role="group" aria-label="Lọc bài tập theo cấp" style="margin-bottom:14px">
    ${[0, 1, 2, 3].map(l => button(l === 0 ? 'Tất cả' : 'Cấp ' + l, { action: 'filter-level', attr: `data-level="${l}" aria-pressed="${levelFilter === l}"`, style: levelFilter === l ? 'primary' : 'quiet' })).join('')}
  </div>`;
  const pendingSection = (pendingGens || []).length ? `<section class="pane" style="margin-top:14px"><div class="pane-head"><h2>Đợt bài tập đã tạo</h2>${badge(pendingGens.length + ' đợt', 'pending')}</div>
    <ul class="list">${pendingGens.map(g => `<li class="list-item"><div><span class="list-label">Đợt bài tập #${g.id ?? g.batch ?? '?'}</span>
      <span class="list-meta">còn ${pendingRemaining(g)}/${generationTotal(g)} chưa hoàn thành</span></div>
      ${pendingRemaining(g) > 0 ? badge('Chưa xong', 'pending') : badge('Xong', 'mint')}</li>`).join('')}</ul></section>` : '';
  const demoCards = usingDb ? '' : `<div class="grid cols-3">
    ${exercises.map((item, i) => `<article class="pane item-card">
      ${tile(i === 2 ? 'translate' : 'edit_note', i === 1 ? 'mint' : '')}
      <div class="row">${badge(item.type)} ${badge('Cấp ' + (i + 1), 'l' + Math.min(3, i + 1))}<span class="small muted">${h(item.topic)}</span></div>
      <h2>${h(item.title)}</h2><p class="small muted">${state.attempts.includes('exercise:' + i) ? 'Đã hoàn thành' : '1 câu · Khoảng 1 phút'}</p>
      ${button('Làm bài', { action: 'open-exercise', symbol: 'arrow_forward', attr: `data-index="${i}"`, style: 'primary' })}
    </article>`).join('')}</div>`;
  const dbSection = usingDb && dbExs.length ? `<section class="pane"><div class="pane-head"><h2>Bài tập trong CSDL</h2>${badge(dbExs.length + ' bài')}</div>
    <ul class="list">${dbExs.filter(e => !levelFilter || (e.level ?? 1) === levelFilter).map(e => `<li class="list-item"><div><span class="list-label">${h(e.title)}</span> ${badge('Cấp ' + (e.level ?? 1), 'l' + Math.min(3, Math.max(1, e.level ?? 1)))} <span class="list-meta">${h(e.type)}</span></div>
      ${button('Làm bài', { action: 'open-db-exercise', attr: `data-id="${e.id}"` })}</li>`).join('') || `<li class='muted'>Không có bài nào ở cấp này.</li>`}</ul></section>` : '';
  return header('Bài tập', 'Chọn bài luyện từ vựng, ngữ pháp hoặc dịch câu.') + filterBar + (usingDb ? dbSection : demoCards) + pendingSection;
}

function exercise() {
  const item = exercises[state.exercise];
  return header(item.title, item.type, back('practice')) + `<section class="pane stack prose">
    <h2>Trả lời câu hỏi</h2><p lang="${state.exercise === 2 ? 'vi' : 'en'}">${h(item.prompt)}</p>
    <form id="exercise-form" class="stack compact">
      <label class="field-label"><span>Câu trả lời</span><input required class="field" name="answer" lang="en" placeholder="Nhập câu trả lời"></label>
      <div><button type="submit" class="btn primary">Nộp bài</button></div>
      <p id="exercise-feedback" role="status" class="result"></p>
    </form></section>`;
}

async function ielts() {
  let dbTests = [];
  try { dbTests = await invoke("ielts_tests_cmd", { skill: null }); } catch { /* demo fallback */ }
  // 5. Current IELTS band target from DB config (default 7.0, max 8.0).
  const ieltsCfg = await dbOrDemo(invoke("get_ielts_config_cmd"), () => null);
  const bandTarget = Number(ieltsCfg?.band_target ?? ieltsCfg?.["ielts.band_target"] ?? 7.0);
  const bands = [];
  for (let b = 5.0; b <= 8.0 + 1e-9; b += 0.5) bands.push(Math.round(b * 10) / 10);
  const bandBar = `<section class="pane stack compact" style="margin-bottom:14px">
    <div class="pane-head"><h2>Band mục tiêu</h2>${badge('Band ' + bandTarget.toFixed(1))}</div>
    <div class="row">
      <label class="field-label"><span>Band IELTS</span><select class="field" id="ielts-band">${bands.map(b => `<option value="${b}" ${b === bandTarget ? 'selected' : ''}>${b.toFixed(1)}</option>`).join('')}</select></label>
      <label class="field-label"><span>Kỹ năng</span><select class="field" id="ielts-skill"><option value="reading">Reading</option><option value="listening">Listening</option></select></label>
      ${button('Tạo đề mới ở band này', { action: 'gen-ielts', symbol: 'auto_awesome', style: 'primary' })}
    </div>
    <p class="muted small" id="ielts-gen-msg" role="status"></p>
  </section>`;
  const dbSection = dbTests.length ? `<section class="pane" style="margin-top:14px"><div class="pane-head"><h2>Đề trong CSDL</h2>${badge(dbTests.length + ' đề')}</div>
    <ul class="list">${dbTests.map(t => `<li class="list-item"><div><span class="list-label">${h(t.title)}</span> <span class="list-meta">${h(t.skill)} · ${t.duration_min} phút</span></div>
      ${button('Mở đề', { action: 'open-db-test', attr: `data-id="${t.id}"` })}</li>`).join('')}</ul></section>` : '';
  return header('IELTS', 'Chọn kỹ năng để thử đề luyện IELTS Academic rút gọn.') + bandBar + `<div class="grid cols-2">
    ${[['reading', 'Reading', 'book_2', 'Đọc một đoạn văn và chọn câu trả lời.'], ['listening', 'Listening', 'headphones', 'Nghe đoạn giới thiệu và trả lời câu hỏi.']].map(([key, label, ic, detail]) => `
    <article class="pane item-card">${tile(ic, key === 'listening' ? 'mint' : '')}${badge('Đề mẫu · 3 câu')}
      <h2>${label}</h2><p class="muted">${detail}</p>
      ${button('Mở đề ' + label, { to: key, symbol: 'arrow_forward', style: 'primary' })}</article>`).join('')}</div>` + dbSection;
}

function testQuestions(kind) {
  const trial = state.quiz[kind];
  return `<section class="pane reading-questions" id="${kind}-questions"><div class="pane-head"><h2>Câu hỏi</h2>${badge(tests[kind].questions.length + ' câu')}</div>
  <form id="test-form" data-kind="${kind}" class="stack compact">
    ${tests[kind].questions.map(([prompt, options], i) => `<fieldset class="question" ${trial.score !== undefined ? 'disabled' : ''}>
      <legend lang="en">${i + 1}. ${h(prompt)}</legend>
      ${options.map((option, j) => `<label class="choice" lang="en"><input type="radio" name="q${i}" value="${j}" ${trial.answers?.[i] === j ? 'checked' : ''} required><span>${h(option)}</span></label>`).join('')}
    </fieldset>`).join('')}
    ${trial.score === undefined ? `<div><button type="submit" class="btn primary">Nộp bài</button></div>` :
      `<div role="status"><strong class="mint">Kết quả: ${trial.score}/${tests[kind].questions.length}</strong>
       <p class="small muted">${tests[kind].questions.map(([, options, key], i) => `Câu ${i + 1}: ${h(options[key])}`).join(' · ')}</p></div>
       <div>${button('Làm lại', { action: 'retry-test', attr: `data-kind="${kind}"` })}</div>`}
  </form></section>`;
}

function reading() {
  return header('IELTS Reading', 'Đề luyện rút gọn · 3 câu hỏi', back('ielts')) + `<div class="stack">
    <div class="reading-tools actions" aria-label="Phần hiển thị trên điện thoại">
      ${button('Bài đọc', { action: 'reading-pane', attr: `data-pane="passage" aria-controls="reading-passage" aria-pressed="${state.readPane === 'passage'}"`, style: state.readPane === 'passage' ? 'primary' : '' })}
      ${button('Câu hỏi', { action: 'reading-pane', attr: `data-pane="questions" aria-controls="reading-questions" aria-pressed="${state.readPane === 'questions'}"`, style: state.readPane === 'questions' ? 'primary' : '' })}
    </div>
    <div class="grid split reading-grid" data-pane="${state.readPane}">
      <section class="pane reading-passage prose" id="reading-passage"><div class="pane-head"><h2 lang="en">${tests.reading.title}</h2></div>
      <div lang="en">${passage.map(text => `<p>${h(text)}</p>`).join('')}</div></section>
      ${testQuestions('reading')}
    </div></div>`;
}

function listening() {
  return header('IELTS Listening', 'Đề luyện rút gọn · 3 câu hỏi', back('ielts')) + `<div class="grid split">
    <section class="pane"><div class="pane-head"><h2 lang="en">${tests.listening.title}</h2>${tile('headphones', 'mint')}</div>
      <div class="audio-box">${button(state.quiz.listening.played ? 'Đã phát' : 'Phát đoạn nghe', { action: 'play-listening', symbol: 'volume_up', style: 'primary', attr: state.quiz.listening.played ? 'disabled' : '' })}
       <span class="muted small">1 lượt nghe</span></div>
      <details><summary>Transcript luyện tập</summary><p class="prose" lang="en">${h(listeningScript)}</p></details>
    </section>${testQuestions('listening')}</div>`;
}

function chatLog() {
  if (!state.chat) return `<div class="message" lang="en">${h(chatPrompts[0])}</div>`;
  return state.chat.logs.map(([role, message]) => `<div class="message ${role}" lang="en">${h(message)}</div>`).join('');
}
function chatMissions() {
  if (!state.chat) return empty('Bắt đầu phiên để xem nhiệm vụ.');
  return `<ul class="list">${state.chat.missions.map((text, i) => `<li class="list-item"><div><span class="list-label">${h(text)}</span></div>
    ${badge(i < state.chat.turn ? 'Đã luyện' : 'Chờ luyện', i < state.chat.turn ? 'mint' : '')}</li>`).join('')}</ul>`;
}
async function chat() {
  let dbMsgs = [];
  try { if (currentConv) dbMsgs = await invoke("chat_history", { conversationId: currentConv }); } catch { /* demo fallback */ }
  const dbLog = dbMsgs.length ? dbMsgs.map(m => `<div class="message ${h(m.role)}" lang="en">${h(m.content)}</div>`).join('') : '';
  return header('Hội thoại AI', 'Thực hành tình huống gọi món tại quán cà phê.', badge(currentConv ? 'Phiên CSDL #' + currentConv : 'Phiên mẫu')) + `<div class="grid split">
    <section class="pane">
      <div class="pane-head"><h2>Cuộc hội thoại</h2>${state.chat ? badge('Đang luyện', 'mint') : ''}</div>
      <div class="chat-log" id="chat-log" role="log" aria-label="Tin nhắn">${chatLog()}${dbLog}</div>
      ${state.chat ? `<form id="chat-form" class="composer">
        <label class="field-label"><span>Câu trả lời</span><input id="chat-input" class="field" name="message" required maxlength="400" autocomplete="off" placeholder="I’d like a latte, please."></label>
        ${iconButton('mic', 'Nhập bằng giọng nói', 'dictate')}
        <button class="btn primary icon-only" type="submit" aria-label="Gửi" title="Gửi">${icon('send')}</button>
      </form>` : `<p class="muted">Chọn độ khó rồi bắt đầu phiên để trả lời.</p>`}
    </section>
    <aside class="stack"><section class="pane stack compact"><h2>${state.chat ? 'Độ khó' : 'Bắt đầu phiên'}</h2>
      ${state.chat ? `<p class="muted">${h(state.difficulty)} · Hội thoại mẫu</p>
        <div>${button('Kết thúc phiên', { action: 'end-chat' })}</div>` :
        `<label class="field-label"><span>Độ khó</span><select id="chat-difficulty" class="field">${['Dễ', 'Trung bình', 'Khó'].map(level => `<option ${state.difficulty === level ? 'selected' : ''}>${level}</option>`).join('')}</select></label>
        <div>${button('Bắt đầu luyện', { action: 'start-chat', style: 'primary', symbol: 'mic' })}</div>`}</section>
      <section class="pane"><div class="pane-head"><h2>Nhiệm vụ</h2></div><div id="chat-missions">${chatMissions()}</div></section>
    </aside></div>`;
}

async function reports() {
  // 1. DB-first: reviews come from reviews_cmd; localStorage demo only when DB offline.
  const dbReviews = await dbOrDemo(invoke("reviews_cmd"), () => null);
  const usingDb = Array.isArray(dbReviews);
  state.dbReviews = usingDb ? dbReviews : null;
  const listSection = usingDb
    ? `<section class="pane"><div class="pane-head"><h2>Báo cáo trong CSDL</h2>${badge(dbReviews.length + ' phiên')}</div>
    <ul class="list">${dbReviews.map((r, i) => `<li class="list-item"><div><span class="list-label">Session #${r.conversation_id}</span>
      <span class="list-meta">${h(r.difficulty ?? 'free')} · ${h((r.summary ?? '').slice(0, 60))}</span></div>
      ${button('Xem chi tiết', { action: 'open-db-report', attr: `data-index="${i}"` })}</li>`).join('') || `<li class='muted'>Chưa có phiên nào kết thúc.</li>`}</ul></section>`
    : `<section class="pane"><div class="pane-head"><h2>Lịch sử phiên (bản mẫu — CSDL đang offline)</h2>${badge(state.reports.length + ' phiên')}</div>
    <ul class="list">${state.reports.map((rep, i) => `<li class="list-item"><div><span class="list-label">${h(rep.title)}</span>
      <span class="list-meta">${h(rep.date)} · ${h(rep.level)} · ${rep.logs.filter(([role]) => role === 'user').length} lượt trả lời</span></div>
      ${button('Xem chi tiết', { action: 'open-report', attr: `data-index="${i}"` })}</li>`).join('')}</ul></section>`;
  return header('Báo cáo', 'Xem lại các phiên hội thoại và phần nhận xét.') + listSection;
}

function reportView(current) {
  return header(current.title, `${current.date} · ${current.level} · ${current.provider}`, back('reports')) + `<div class="grid split">
    <section class="pane stack"><h2>Bản chép lời</h2><div class="chat-log">
    ${current.logs.map(([role, text]) => `<div class="message ${role}"><small class="muted">${role === 'user' ? 'Bạn' : 'Lazy Learn'}</small><p lang="en">${h(text)}</p></div>`).join('')}
    </div></section><section class="pane stack"><h2>Nhận xét phiên</h2><p>${h(current.summary)}</p>
    ${current.strengths ? `<h3>Điểm tốt</h3><p>${h(current.strengths)}</p>` : ''}
    ${current.weaknesses ? `<h3>Điểm cần cải thiện</h3><p>${h(current.weaknesses)}</p>` : ''}
    <h3>Đã luyện</h3>${current.missions.length ? `<ul class="list">${current.missions.map(x => `<li class="list-item">${h(x)} ${icon('check')}</li>`).join('')}</ul>` : empty('Bạn chưa hoàn thành nhiệm vụ trong phiên này.')}
    <h3>Gợi ý cho lần sau</h3><p>${h(current.advice)}</p></section></div>`;
}

async function report() {
  if (state.dbReportIndex != null && Array.isArray(state.dbReviews) && state.dbReviews[state.dbReportIndex]) {
    const r = state.dbReviews[state.dbReportIndex];
    let msgs = [];
    try { msgs = await invoke("chat_history", { conversationId: r.conversation_id }); } catch { msgs = []; }
    return reportView({
      title: `Session #${r.conversation_id}`, date: 'Từ CSDL', level: r.difficulty ?? 'free',
      provider: `${r.provider ?? ''}/${r.model ?? ''}`, summary: r.summary ?? '—',
      strengths: r.strengths ?? '', weaknesses: r.weaknesses ?? '', advice: r.suggested_next ?? '—',
      missions: Array.isArray(r.missions) ? r.missions : [],
      logs: msgs.map(m => [m.role, m.content]),
    });
  }
  const current = state.reports[state.report] || sampleReport;
  return reportView(current);
}

async function settings() {
  let s = {};
  try { s = await invoke("get_settings_cmd"); } catch { /* demo fallback */ }
  const provider = s.chat_mode === 'ollama' ? 'ollama' : 'mistral';
  const model = s.mistral_model ?? state.settings.model;
  const hotkey = s.popup_hotkey ?? state.settings.hotkey;
  // 2. Exercise engine config (interval / batch / level) + IELTS band target.
  const exCfg = await dbOrDemo(invoke("get_exercise_config_cmd"), () => null);
  const ieltsCfg = await dbOrDemo(invoke("get_ielts_config_cmd"), () => null);
  const exVal = (key, dflt) => exCfg ? Number(exCfg[key] ?? exCfg['exercise.' + key] ?? dflt) : dflt;
  const minInterval = exCfg?.min?.interval_hours ?? exVal('min_interval_hours', 1);
  const maxInterval = exCfg?.max?.interval_hours ?? exVal('max_interval_hours', 24);
  const intervalHours = Math.min(maxInterval, Math.max(minInterval, exVal('interval_hours', 4)));
  const batchSize = Math.min(exCfg?.max?.batch_size ?? 20, Math.max(exCfg?.min?.batch_size ?? 3, exVal('batch_size', 5)));
  const exLevel = Math.min(3, Math.max(1, exVal('level', 2)));
  const bandTarget = Math.min(8.0, Number(ieltsCfg?.band_target ?? ieltsCfg?.['ielts.band_target'] ?? 7.0));
  const bands = [];
  for (let b = 5.0; b <= 8.0 + 1e-9; b += 0.5) bands.push(Math.round(b * 10) / 10);
  const exerciseConfigSection = `<section class="pane stack" style="margin-top:14px"><h2>Tự động tạo bài tập</h2>
    <form id="exercise-config-form" class="stack compact">
     <label class="field-label"><span>Khoảng cách giữa các đợt (giờ, ${minInterval}-${maxInterval})</span><input class="field" type="number" name="interval_hours" min="${minInterval}" max="${maxInterval}" step="1" value="${intervalHours}" required></label>
     <label class="field-label"><span>Số bài mỗi đợt (3-20)</span><input class="field" type="number" name="batch_size" min="3" max="20" step="1" value="${batchSize}" required></label>
     <label class="field-label"><span>Cấp bài tập</span><select class="field" name="level">
       ${[1, 2, 3].map(l => `<option value="${l}" ${exLevel === l ? 'selected' : ''}>Cấp ${l}</option>`).join('')}</select>
       <span class="muted small">Cấp càng cao càng nhiều từ vựng</span></label>
     <label class="field-label"><span>Band IELTS mục tiêu</span><select class="field" name="band_target">
       ${bands.map(b => `<option value="${b}" ${b === bandTarget ? 'selected' : ''}>${b.toFixed(1)}</option>`).join('')}</select></label>
     <div><button type="submit" class="btn primary">Lưu cấu hình bài tập</button></div>
     <p class="muted small" id="exercise-config-msg" role="status"></p>
    </form></section>`;
  const options = Object.entries(themes).map(([key, [name, ...colors]]) => `<button type="button" class="theme-card" data-action="theme" data-theme="${key}" aria-pressed="${state.theme === key}">
      <span class="swatches" aria-hidden="true">${colors.map(c => `<i style="--tone:${c}"></i>`).join('')}</span><span>${name}</span></button>`).join('');
  return header('Cài đặt', 'Tuỳ chỉnh giao diện và cấu hình trên thiết bị.') + `<div class="grid cols-2 stack-at-tablet">
    <section class="pane stack"><h2>Giao diện</h2><div class="theme-options" aria-label="Theme">${options}</div>
    <p class="muted small">Lựa chọn được lưu trong trình duyệt này.</p></section>
    <section class="pane stack"><h2>AI và phím tắt</h2><form id="settings-form" class="stack compact">
     <label class="field-label"><span>Nhà cung cấp</span><select name="provider" class="field">
       <option value="mistral" ${provider === 'mistral' ? 'selected' : ''}>Mistral API</option>
       <option value="ollama" ${provider === 'ollama' ? 'selected' : ''}>Ollama Local</option></select></label>
     <label class="field-label"><span>Model</span><input name="model" class="field" required maxlength="120" value="${h(model)}"></label>
     <label class="field-label"><span>Phím tắt popup Windows</span><input name="hotkey" class="field" required maxlength="60" value="${h(hotkey)}"></label>
     <div><button type="submit" class="btn primary">Lưu cấu hình</button></div>
    </form><p class="muted small">Cấu hình được lưu vào cả bản mẫu và cơ sở dữ liệu ứng dụng.</p></section></div>` + exerciseConfigSection;
}

function translate() {
  const t = state.translation;
  return header('Dịch nhanh', 'Bản xem trước cửa sổ dịch trên Windows.') + `<section class="popup-preview" aria-label="Cửa sổ dịch nhanh">
    <div class="popup-title">${icon('translate')} Dịch đoạn đã chọn</div>
    <div class="popup-body"><form id="translate-form" class="stack compact">
      <label class="field-label"><span>Cụm từ tiếng Anh</span><textarea class="field" required maxlength="350" name="source" lang="en">${h(t.input)}</textarea></label>
      <label class="field-label"><span>Chế độ</span><select class="field" name="language"><option value="vi" ${t.language === 'vi' ? 'selected' : ''}>Anh → Việt</option><option value="en" ${t.language === 'en' ? 'selected' : ''}>Anh → Anh</option></select></label>
      <div><button type="submit" class="btn primary">Dịch</button></div>
    </form><div class="translation-result" id="translation-result" role="status"></div>
    <div class="actions" id="translation-actions" hidden>
      ${button('Lưu từ', { action: 'save-translation', symbol: 'book_2', style: 'primary' })}
      ${button('Sao chép', { action: 'copy-translation', symbol: 'content_copy' })}
    </div></div></section>`;
}

const views = { overview, vocabulary, mindmap, practice, exercise, ielts, reading, listening, chat, reports, report, settings, translate };
const main = $('#main');
const menu = $('#menu');

async function render(focusHeading = false) {
  if (!main) return;
  const requested = location.hash.slice(1);
  state.route = Object.hasOwn(views, requested) ? requested : 'overview';
  const [name, , parent] = routes[state.route];
  document.title = name + ' · Lazy Learn';
  main.innerHTML = await views[state.route]();
  if (state.route === 'translate') showTranslation();
  if (state.route === 'chat' && state.chat) scrollChat();
  $$('.nav-link[data-route]').forEach(link => {
    const active = link.dataset.route === (parent || state.route);
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (focusHeading) {
    window.scrollTo(0, 0);
    $('#page-title')?.focus({ preventScroll: true });
  }
}
function go(route) {
  if (location.hash === '#' + route) render(true);
  else location.hash = route;
}
function applyTheme(theme) {
  if (!Object.hasOwn(themes, theme)) theme = 'galaxy';
  state.theme = theme;
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themes[theme][1]);
  writeStorage('theme', theme);
  $$('[data-action="theme"]').forEach(el => el.setAttribute('aria-pressed', el.dataset.theme === theme));
}
function navLink(route, shortLabel) {
  const [label, ic] = routes[route];
  return `<a class="nav-link" data-route="${route}" href="#${route}" aria-label="${h(label)}" title="${h(label)}">${icon(ic)}<span>${h(shortLabel || label)}</span></a>`;
}
function initShell() {
  if (!$('#nav')) return;
  $('#nav').innerHTML = [
    ['Không gian học', ['overview', 'vocabulary', 'mindmap', 'practice', 'ielts']],
    ['Hội thoại', ['chat', 'reports']]
  ].map(([title, keys]) => `<div class="nav-group"><div class="nav-caption">${title}</div>${keys.map(k => navLink(k)).join('')}</div>`).join('');
  $('.sidebar-footer').innerHTML = navLink('settings');
  $('#mobile-nav').innerHTML = navLink('overview', 'Tổng quan') + navLink('vocabulary', 'Từ vựng') + navLink('practice', 'Bài tập') + navLink('chat', 'Hội thoại') +
    `<button class="nav-link" type="button" data-action="menu" aria-haspopup="dialog">${icon('more_horiz')}<span>Thêm</span></button>`;
  $('#search-trigger').innerHTML = icon('search') + '<span class="search-label">Tìm màn hình</span><kbd class="kbd">Ctrl K</kbd>';
  $('#translate-trigger').innerHTML = icon('translate') + '<span>Dịch nhanh</span>';
  $('#close-menu').innerHTML = icon('close');
  $('#search-results').innerHTML = Object.keys(routes).filter(key => !routes[key][2]).map(k => navLink(k)).join('');
}
function showMenu() {
  if (!menu) return;
  const field = $('#global-search');
  field.value = '';
  filterMenu('');
  menu.showModal();
  field.focus();
}
function filterMenu(value) {
  const q = value.trim().toLocaleLowerCase('vi');
  const links = $$('#search-results a');
  for (const link of links) {
    link.hidden = !link.getAttribute('aria-label').toLocaleLowerCase('vi').includes(q);
  }
  const emptyEl = $('#search-empty');
  if (emptyEl) emptyEl.hidden = links.some(link => !link.hidden);
}
function updateVocabulary() {
  const count = $('#word-count');
  const results = $('#word-results');
  if (!results) return;
  // DB-first: filter the cached DB rows client-side; demo list only when DB offline.
  if (Array.isArray(state.dbVocab)) {
    const q = state.query.trim().toLocaleLowerCase('vi');
    const rows = state.dbVocab.filter(v => !q || `${v.headword} ${v.translation_vi ?? ''}`.toLocaleLowerCase('vi').includes(q));
    if (count) count.textContent = rows.length + ' từ';
    results.innerHTML = dbWordList(rows, state.vocabProgressMap);
    return;
  }
  const items = vocabularyItems();
  if (count) count.textContent = items.length + ' từ';
  results.innerHTML = wordList(items);
}
function speak(text, onError = () => toast('Trình duyệt này không phát được giọng đọc.')) {
  if (!('speechSynthesis' in window)) { onError(); return false; }
  const audio = new SpeechSynthesisUtterance(text);
  audio.lang = 'en-GB';
  audio.rate = .9;
  audio.onerror = onError;
  speechSynthesis.cancel();
  speechSynthesis.speak(audio);
  return true;
}
function scrollChat() {
  const log = $('#chat-log');
  if (log) log.scrollTop = log.scrollHeight;
}
async function startChat() {
  const count = { 'Dễ': 1, 'Trung bình': 2, 'Khó': 4 }[state.difficulty];
  state.chat = { turn: 0, missions: missionPool.slice(0, count), logs: [['assistant', chatPrompts[0]]] };
  // DB merge: also open a real Tauri conversation with missions.
  try {
    const diff = { 'Dễ': 'easy', 'Trung bình': 'medium', 'Khó': 'hard' }[state.difficulty] || 'easy';
    const [conv, missions] = await invoke("chat_start_session", { mode: "text", difficulty: diff, topic: null });
    currentConv = conv.id;
    if (Array.isArray(missions) && missions.length) state.chat.missions = missions.map(m => m.title);
  } catch { /* demo session only */ }
  render();
  $('#chat-input')?.focus();
}
function sendChat(message) {
  if (/^(kết thúc|end session|stop)[.!]?$/i.test(message)) { endChat(); return; }
  const setup = state.chat;
  if (!setup) return;
  setup.turn++;
  const response = chatPrompts[Math.min(setup.turn, chatPrompts.length - 1)];
  const finished = setup.turn === setup.missions.length;
  const suffix = finished ? ' You’ve finished the practice goals. Type “end session” when you’re ready.' : '';
  setup.logs.push(['user', message], ['assistant', response + suffix]);
  const log = $('#chat-log');
  if (log) log.innerHTML = chatLog();
  const missions = $('#chat-missions');
  if (missions) missions.innerHTML = chatMissions();
  scrollChat();
  // DB merge: forward the message to the active Tauri conversation (SSE tokens
  // are appended by the global "chat-token" listener registered above).
  if (currentConv) {
    invoke("chat_send", { conversationId: currentConv, text: message })
      .then((reply) => {
        if (reply === "__ENDED_BY_VOICE_COMMAND__") { currentConv = null; return; }
        if (typeof reply === 'string' && reply && state.chat) {
          state.chat.logs.push(['assistant', reply]);
          const l = $('#chat-log');
          if (l) l.innerHTML = chatLog();
          scrollChat();
        }
      })
      .catch(() => {});
  }
}
function endChat() {
  if (state.chat) {
    const completed = state.chat.missions.slice(0, state.chat.turn);
    state.reports.unshift({
      title: sampleReport.title, date: new Date().toLocaleDateString('vi-VN'), level: state.difficulty,
      provider: 'Hội thoại mẫu', logs: state.chat.logs, missions: completed,
      summary: `Bạn đã gửi ${state.chat.turn} lượt trả lời trong tình huống gọi món.`,
      advice: sampleReport.advice
    });
    writeStorage('reports', state.reports);
    state.chat = null;
    state.report = 0;
  }
  // DB merge: end the Tauri conversation so transcript + review land in Reports.
  if (currentConv) {
    const id = currentConv;
    currentConv = null;
    invoke("chat_end_session", { conversationId: id, reason: "manual" }).catch(() => {});
  }
  go('report');
}
function showTranslation() {
  const t = state.translation;
  const item = dictionary[t.index];
  const result = $('#translation-result');
  if (!result) return;
  result.textContent = item
    ? (t.language === 'vi' ? item.vi : item.en) + '\n' + item.example
    : t.index === -1 ? 'Bản mẫu chưa có cụm từ này. Hãy thử “confident”, “deadline” hoặc “would you like”.' : 'Nhấn Dịch để xem nghĩa và ví dụ.';
  const actions = $('#translation-actions');
  if (actions) actions.hidden = !item;
}
async function copyTranslation() {
  const result = $('#translation-result');
  try {
    await navigator.clipboard.writeText(result.textContent);
    toast('Đã sao chép kết quả.');
  } catch {
    const selection = getSelection();
    const range = document.createRange();
    range.selectNodeContents(result);
    selection.removeAllRanges();
    selection.addRange(range);
    toast('Kết quả đã được chọn. Dùng lệnh Sao chép của thiết bị.');
  }
}
function markAttempt(key) {
  if (!state.attempts.includes(key)) state.attempts.push(key);
  writeStorage('attempts', state.attempts);
}

window.addEventListener('hashchange', () => render(true));
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    if (menu && !menu.open) showMenu();
  }
});
document.addEventListener('click', event => {
  const inMenu = event.target.closest('#search-results a');
  if (inMenu && menu) menu.close();
  const control = event.target.closest('[data-action]');
  if (!control || control.disabled) return;
  const info = control.dataset;
  const index = Number(info.index);
  switch (info.action) {
    case 'menu': showMenu(); break;
    case 'close-menu': menu?.close(); break;
    case 'speak': { const w = dictionary[Number(info.word)]; if (w) speak(w.word); break; }
    case 'speak-db': speak(info.text || ''); break;
    case 'star': {
      const id = Number(info.word);
      const existing = state.starred.includes(id);
      state.starred = existing ? state.starred.filter(n => n !== id) : [...state.starred, id];
      writeStorage('starred', state.starred);
      updateVocabulary();
      $(`[data-action="star"][data-word="${id}"]`)?.focus();
      toast(existing ? 'Đã bỏ đánh dấu.' : 'Đã đánh dấu từ.');
      break;
    }
    case 'pick-topic':
      state.topic = info.topic;
      $$('[data-action="pick-topic"]').forEach(el => el.setAttribute('aria-pressed', el.dataset.topic === state.topic));
      { const td = $('#topic-detail'); if (td) td.innerHTML = topicDetail(); }
      break;
    case 'topic-words':
      state.filter = state.topic; state.query = ''; state.onlyStarred = false; go('vocabulary'); break;
    case 'open-exercise':
      state.exercise = index; state.exerciseResult = null; go('exercise'); break;
    case 'open-db-exercise':
      toast('Bài tập CSDL id ' + info.id + ' — xem chi tiết trong Bài tập.');
      break;
    case 'open-db-test':
      toast('Đề CSDL id ' + info.id + ' — mở trong IELTS.');
      break;
    case 'filter-level':
      state.exerciseLevelFilter = Number(info.level) || 0;
      render();
      break;
    case 'gen-ielts': {
      const bandTarget = Number($('#ielts-band')?.value || 7.0);
      const skill = $('#ielts-skill')?.value || 'reading';
      const msg = $('#ielts-gen-msg');
      if (msg) msg.textContent = `Đang tạo đề ${skill} ở band ${bandTarget.toFixed(1)}…`;
      invoke("gen_ielts_test_cmd", { skill, bandTarget })
        .then((t) => {
          if (msg) msg.textContent = 'Đã tạo đề mới: ' + (t?.title ?? 'xong') + '. Xem trong danh sách đề bên dưới.';
          render();
        })
        .catch((e) => { if (msg) msg.textContent = 'Không tạo được đề: ' + e; });
      break;
    }
    case 'reading-pane': {
      state.readPane = info.pane;
      const grid = $('.reading-grid');
      if (grid) grid.dataset.pane = state.readPane;
      $$('[data-action="reading-pane"]').forEach(el => {
        const active = el.dataset.pane === state.readPane;
        el.setAttribute('aria-pressed', active);
        el.classList.toggle('primary', active);
      });
      break;
    }
    case 'retry-test': state.quiz[info.kind] = {}; render(); $('#test-form input')?.focus(); break;
    case 'play-listening': {
      const trial = state.quiz.listening;
      const played = speak(listeningScript, () => {
        trial.played = false;
        if (state.route === 'listening') render();
        toast('Không phát được âm thanh. Bạn có thể mở transcript.');
      });
      if (played) { trial.played = true; render(); }
      break;
    }
    case 'start-chat': void startChat(); break;
    case 'end-chat': endChat(); break;
    case 'dictate': {
      const input = $('#chat-input');
      if (input && state.chat) {
        input.value = ['I’d like a latte, please.', 'A small one, please.', 'Could I have that with oat milk?', 'By card, please.'][Math.min(state.chat.turn, 3)];
        input.focus(); toast('Đã điền câu mẫu để xem luồng nhập giọng nói.');
      }
      break;
    }
    case 'open-report': state.dbReportIndex = null; state.report = index; go('report'); break;
    case 'open-db-report': state.dbReportIndex = index; go('report'); break;
    case 'theme': applyTheme(info.theme); break;
    case 'save-translation':
      if (state.translation.index != null && !state.saved.includes(state.translation.index)) {
        state.saved.push(state.translation.index);
        writeStorage('saved', state.saved);
        toast('Đã lưu vào Từ vựng.');
      } else toast('Từ này đã có trong danh sách.');
      break;
    case 'copy-translation': void copyTranslation(); break;
  }
});
document.addEventListener('input', event => {
  const input = event.target;
  if (input.id === 'word-query') { state.query = input.value; updateVocabulary(); }
  if (input.id === 'global-search') filterMenu(input.value);
});
document.addEventListener('change', event => {
  const input = event.target;
  if (input.id === 'word-topic') { state.filter = input.value; updateVocabulary(); }
  if (input.id === 'only-starred') { state.onlyStarred = input.checked; updateVocabulary(); }
  if (input.id === 'chat-difficulty') state.difficulty = input.value;
  if (input.form?.id === 'test-form') {
    const quiz = state.quiz[input.form.dataset.kind];
    quiz.answers ??= {};
    quiz.answers[Number(input.name.slice(1))] = Number(input.value);
  }
});
document.addEventListener('submit', event => {
  const form = event.target;
  event.preventDefault();
  const data = new FormData(form);
  switch (form.id) {
    case 'exercise-form': {
      const e = exercises[state.exercise];
      const answer = String(data.get('answer')).trim().toLowerCase().replace(/[.!?]+$/, '');
      const correct = e.answers.includes(answer);
      const feedback = $('#exercise-feedback');
      if (feedback) {
        feedback.textContent = correct ? 'Chính xác!' : 'Đáp án mẫu: ' + e.answers[0];
        feedback.classList.toggle('mint', correct);
      }
      markAttempt('exercise:' + state.exercise);
      // 7. Record the answer for each vocab word involved (updates SRS level badge).
      for (const ans of e.answers) {
        const word = dictionary.find(d => d.word.toLowerCase() === ans.toLowerCase());
        if (word) void recordAnswerForWord(word.word, correct);
      }
      break;
    }
    case 'test-form': {
      const kind = form.dataset.kind;
      const trial = state.quiz[kind];
      trial.score = tests[kind].questions.filter((q, i) => Number(data.get('q' + i)) === q[2]).length;
      markAttempt(kind);
      // 7. Record answers for vocab words appearing in the test questions/options.
      const words = new Set();
      tests[kind].questions.forEach(([, options, key]) => {
        [...options, options[key]].forEach(opt => {
          const w = dictionary.find(d => d.word.toLowerCase() === String(opt).toLowerCase());
          if (w) words.add(w.word);
        });
      });
      words.forEach(w => void recordAnswerForWord(w, trial.score > 0));
      render();
      $('#test-form [role="status"]')?.scrollIntoView({ block: 'nearest' });
      break;
    }
    case 'exercise-config-form': {
      // 2. Persist each exercise-engine setting key via set_exercise_config_cmd.
      const keys = {
        interval_hours: 'exercise.interval_hours',
        batch_size: 'exercise.batch_size',
        level: 'exercise.level',
        band_target: 'ielts.band_target',
      };
      const msg = $('#exercise-config-msg');
      const saves = Object.entries(keys).map(([name, key]) =>
        invoke("set_exercise_config_cmd", { key, value: Number(data.get(name)) })
          .then(() => null)
          .catch((e) => `${key} (${typeof e === 'string' ? e : 'lỗi không xác định'})`)
      );
      Promise.all(saves).then(failed => {
        if (msg) msg.textContent = failed.length
          ? 'Một số mục chưa lưu được: ' + failed.join('; ')
          : 'Đã lưu cấu hình bài tập vào CSDL.';
        if (!failed.length) toast('Đã lưu cấu hình bài tập.');
      });
      break;
    }
    case 'chat-form': {
      const message = String(data.get('message')).trim();
      if (message) { form.reset(); sendChat(message); }
      break;
    }
    case 'settings-form': {
      state.settings = { provider: String(data.get('provider')), model: String(data.get('model')).trim(), hotkey: String(data.get('hotkey')).trim() };
      writeStorage('settings', state.settings);
      toast('Đã lưu cấu hình mẫu.');
      // DB merge: persist to the Tauri/Postgres settings store as well.
      invoke("save_settings_cmd", {
        settings: {
          chat_mode: state.settings.provider,
          mistral_model: state.settings.model,
          popup_hotkey: state.settings.hotkey,
        },
      }).then(() => toast('Đã lưu vào CSDL.')).catch(() => {});
      break;
    }
    case 'translate-form': {
      const source = String(data.get('source')).trim();
      const index = dictionary.findIndex(item => item.word === source.toLowerCase().replace(/[.!?]+$/, ''));
      state.translation = { input: source, language: String(data.get('language')), index };
      showTranslation();
      // DB merge: also run the real translation engine (LibreTranslate/lookup).
      invoke("translate_text", { text: source, from: "en", to: String(data.get('language')) })
        .then((res) => {
          const elRes = $('#translation-result');
          if (elRes && res && res.result_text) elRes.textContent = res.result_text;
        })
        .catch(() => {});
      break;
    }
  }
});

initShell();
applyTheme(state.theme);
render();
