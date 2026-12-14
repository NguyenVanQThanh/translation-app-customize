// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Antigravity
// Dashboard SPA: stats, vocabulary CRUD/filter, mindmap (tree + cross-links),
// exercise suite, IELTS reading/listening player, dual-mode AI chat + voice missions,
// session reports (transcript + Markdown/PDF export), and settings.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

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

  el("chat").querySelector("#chat-send").addEventListener("click", () => sendChat());
  el("chat").querySelector("#chat-input").addEventListener("keydown", (e) => { if (e.key === "Enter") sendChat(); });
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

async function sendChat(overrideText = null) {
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
      if (text && text.trim()) await sendChat(text.trim());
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
    sendChat(`Please explain the meaning, usage, and examples of: "${phrase}"`);
  }, 150);
});

loadDashboard();
