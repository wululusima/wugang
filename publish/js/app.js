/* 雾港疑案 · 前端逻辑（原生 JS，无构建） */
"use strict";

const API = {
  async req(method, path, body) {
    const res = await fetch(path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = {};
    try { data = await res.json(); } catch (_) { /* 忽略非 JSON */ }
    if (!res.ok) {
      const msg = data && data.error && data.error.message ? data.error.message : `请求失败（HTTP ${res.status}）`;
      throw new Error(msg);
    }
    return data;
  },
  get(path) { return API.req("GET", path); },
  post(path, body) { return API.req("POST", path, body); },
};

const S = {
  sid: null,
  data: null,
  scene: null,
  suspect: null,
  selectedCard: null,
  busy: false,
  lastTypedKey: null,
};

const $ = (sel) => document.querySelector(sel);
const esc = (s) =>
  String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let toastTimer = null;
function toast(msg, kind) {
  const el = $("#toast");
  el.textContent = msg;
  HarborEffects.toastKind(el, kind);
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}

document.addEventListener("DOMContentLoaded", init);

async function init() {
  /* 设置与特效/音频先就位，再进主流程；后端不可用时用默认值继续。 */
  await HarborSettings.load();
  HarborAudio.applySettings(HarborSettings.get());
  HarborEffects.setEnabled(HarborSettings.get().effects_enabled);
  HarborSettings.onChange((s) => {
    HarborAudio.applySettings(s);
    HarborEffects.setEnabled(s.effects_enabled);
  });
  HarborEffects.bindGlobalInput();
  HarborTutorial.init({ startCase: (caseId) => startCase(caseId) });

  $("#btnSubmit").addEventListener("click", openSubmit);
  $("#btnCase").addEventListener("click", showStart);
  $("#btnSettings").addEventListener("click", openSettings);
  $("#btnConfront").addEventListener("click", openConfront);
  $("#btnHint").addEventListener("click", openHints);
  $("#btnDemo").addEventListener("click", demoMode);
  $("#btnAbout").addEventListener("click", openAbout);
  bindNotes();
  $("#askForm").addEventListener("submit", (e) => { e.preventDefault(); ask(); });
  $("#chat").addEventListener("click", () => {
    /* 逐字显示中，点一下直接显示完整内容 */
    const bubbles = document.querySelectorAll("#chat .msg.them .bubble");
    if (bubbles.length) HarborEffects.finishTyping(bubbles[bubbles.length - 1]);
  });
  window.addEventListener("resize", () => drawLinks());
  await loadCases();
  const saved = localStorage.getItem("harbor_session");
  if (saved) {
    try { await resume(saved); } catch (_) { localStorage.removeItem("harbor_session"); }
  }
  if (HarborTutorial.shouldAutoOpen(HarborSettings.get())) {
    setTimeout(() => HarborTutorial.open(), 650);
  }
}

/* ---------------- 案件库 ---------------- */
async function loadCases() {
  try {
    const data = await API.get("/api/cases");
    const list = data.cases || [];
    const formal = data.formal || list.filter((c) => !c.tutorial).length;
    const doneCount = list.filter((c) => c.progress && c.progress.solved).length;
    $("#caseSummary").textContent = `正式案件 ${formal} 件 · 已结案 ${doneCount} 件 · 新手教学另算`;
    $("#caseList").innerHTML = list.map((c) => {
      const p = c.progress || {};
      const stars = "★".repeat(Math.max(1, c.difficulty)) + "☆".repeat(Math.max(0, 4 - c.difficulty));
      const pill = c.tutorial
        ? '<span class="pill">新手 · 不计分</span>'
        : `<span class="pill ${p.solved ? "ok" : ""}">${p.solved ? `已结案 · 最高 ${p.best_score} 分` : (p.attempts ? "查过，未结案" : "未开卷")}</span>`;
      const meta = c.tutorial
        ? "流程示范"
        : `${esc(c.difficulty_name || "入门")} <span class="stars">${stars}</span> · 约 ${c.est_minutes} 分钟`;
      return `
      <article class="case-card ${p.solved ? "done" : ""}" data-id="${esc(c.id)}">
        <div class="meta">${meta} ${pill}</div>
        <h3>${esc(c.title)}</h3>
        <div class="sub">${esc(c.subtitle)}</div>
        <p>${esc(c.teaser)}</p>
        <p class="muted small" style="margin-top:10px">${c.suspect_count} 名嫌疑人 · ${c.clue_count} 条线索 · ${c.scene_count} 个现场</p>
      </article>`;
    }).join("");
    document.querySelectorAll(".case-card").forEach((el) => {
      el.addEventListener("click", () => startCase(el.dataset.id));
    });
  } catch (err) {
    $("#caseList").innerHTML = `<p class="muted">案件库加载失败：${esc(err.message)}</p>`;
  }
}

/* 返回 true/false：教程里的“开始第一课”要靠它判断有没有真的开起来。 */
async function startCase(caseId) {
  if (S.busy) return false;
  S.busy = true;
  try {
    const data = await API.post("/api/sessions", { case_id: caseId });
    S.sid = data.session_id;
    S.data = data.state;
    S.scene = S.data.scenes[0] ? S.data.scenes[0].id : null;
    S.suspect = S.data.suspects[0] ? S.data.suspects[0].id : null;
    localStorage.setItem("harbor_session", S.sid);
    showGame();
    render();
    HarborTutorial.onGameStarted();
    toast(S.data.case.tutorial ? "第一课。先看现场，再开口问人。" : "到了。先看现场。", "success");
    return true;
  } catch (err) {
    toast(err.message, "error");
    return false;
  } finally {
    S.busy = false;
  }
}

async function resume(sid) {
  const data = await API.get(`/api/sessions/${sid}`);
  S.sid = sid;
  S.data = data;
  S.scene = data.scenes[0] ? data.scenes[0].id : null;
  S.suspect = data.suspects[0] ? data.suspects[0].id : null;
  showGame();
  render();
  if (data.submitted) toast("这局交过一份，还能接着查，也能重交。");
}

/* ---------------- 便签 ---------------- */
let notesTimer = null;
function bindNotes() {
  const el = $("#notes");
  if (!el) return;
  el.addEventListener("input", () => {
    clearTimeout(notesTimer);
    notesTimer = setTimeout(async () => {
      if (!S.sid) return;
      try { await API.post(`/api/sessions/${S.sid}/notes`, { text: el.value }); } catch (_) { /* 便签丢了不算大事 */ }
    }, 700);
  });
}

function renderNotes() {
  const el = $("#notes");
  if (!el || document.activeElement === el) return;
  const text = (S.data && S.data.notes) || "";
  if (el.value !== text) el.value = text;
}

function showStart() {
  $("#start").classList.remove("hidden");
  $("#game").classList.add("hidden");
  HarborEffects.fadeIn($("#start"), 220);
}

function showGame() {
  $("#start").classList.add("hidden");
  $("#game").classList.remove("hidden");
  $("#btnCase").disabled = false;
  $("#btnSubmit").disabled = false;
  HarborEffects.fadeIn($("#game"), 260);
}

/* ---------------- 刷新与渲染 ---------------- */
async function refresh() {
  if (!S.sid) return;
  S.data = await API.get(`/api/sessions/${S.sid}`);
  if (S.scene && !S.data.scenes.some((s) => s.id === S.scene)) S.scene = S.data.scenes[0]?.id || null;
  if (S.suspect && !S.data.suspects.some((s) => s.id === S.suspect)) S.suspect = S.data.suspects[0]?.id || null;
  render();
}

function render() {
  if (!S.data) return;
  const d = S.data;
  const p = d.progress;
  $("#progBar").style.width = `${p.clues_total ? Math.round((p.clues / p.clues_total) * 100) : 0}%`;
  $("#progText").textContent = `线索 ${p.clues}/${p.clues_total} · 问过 ${p.turns} 轮 · 看过 ${p.scenes_checked}/${p.scenes_total}`;
  const st = d.stage || {};
  $("#stageText").textContent = st.total ? `阶段 ${st.index}/${st.total} · ${st.label}` : "—";
  const btnConfront = $("#btnConfront");
  if (btnConfront) {
    btnConfront.classList.toggle("hidden", !(st.ready > 0));
    btnConfront.textContent = st.ready ? `对质 ${st.ready}` : "对质";
  }
  renderNotes();
  renderScenes();
  renderChips();
  renderChat();
  renderBoard();
}

function renderScenes(animate) {
  const d = S.data;
  $("#sceneTabs").innerHTML = d.scenes.map((sc) =>
    `<button class="tab ${sc.id === S.scene ? "active" : ""}" data-scene="${esc(sc.id)}">${esc(sc.name.split(" · ")[0])}</button>`
  ).join("");
  document.querySelectorAll(".tab").forEach((el) => {
    el.addEventListener("click", () => {
      if (el.dataset.scene === S.scene) return;
      S.scene = el.dataset.scene;
      HarborAudio.play("scene");
      renderScenes(true);
    });
  });
  const scene = d.scenes.find((s) => s.id === S.scene) || d.scenes[0];
  if (!scene) { $("#sceneBody").innerHTML = ""; return; }
  $("#sceneBody").innerHTML = `
    <p class="scene-desc">${esc(scene.description)}</p>
    ${scene.hotspots.map((hs) => `
      <div class="hotspot ${hs.checked ? "checked" : ""}" data-scene="${esc(scene.id)}" data-hs="${esc(hs.id)}">
        <i class="mark"></i>
        <div><strong>${esc(hs.name)}${hs.checked ? " · 看过" : ""}</strong><span>${esc(hs.desc)}</span></div>
      </div>`).join("")}`;
  document.querySelectorAll(".hotspot").forEach((el) => {
    el.addEventListener("click", () => inspect(el.dataset.scene, el.dataset.hs));
  });
  if (animate) HarborEffects.fadeIn($("#sceneBody"), 220);
}

async function inspect(sceneId, hotspotId) {
  if (S.busy) return;
  S.busy = true;
  try {
    const r = await API.post(`/api/sessions/${S.sid}/inspect`, { scene_id: sceneId, hotspot_id: hotspotId });
    await refresh();
    if (r.clue) {
      HarborAudio.play("success");
      const cardEl = document.querySelector(`.card[data-clue="${r.clue.id}"]`);
      if (cardEl) HarborEffects.highlight(cardEl, 1500);
      toast(`记下一条：${r.clue.name}`, "success");
    } else {
      toast(r.message);
    }
  } catch (err) {
    HarborAudio.play("fail");
    HarborEffects.shake($("#sceneBody"));
    toast(err.message, "error");
  } finally {
    S.busy = false;
  }
}

function renderChips() {
  const d = S.data;
  $("#suspectChips").innerHTML = d.suspects.map((s) => `
    <div class="chip ${s.id === S.suspect ? "active" : ""}" data-suspect="${esc(s.id)}" title="${esc(s.public_profile)}">
      <b>${esc(s.name)}</b>
      <div class="trust"><i style="width:${Math.max(4, s.trust)}%"></i></div>
      <span class="muted" style="font-size:10px">信任 ${s.trust}</span>
    </div>`).join("");
  document.querySelectorAll(".chip").forEach((el) => {
    el.addEventListener("click", () => { S.suspect = el.dataset.suspect; renderChips(); renderChat(); });
  });
  const active = d.suspects.find((s) => s.id === S.suspect);
  $("#moodText").textContent = active ? `${active.name} · ${active.role}` : "先点个人";
  $("#askInput").placeholder = active ? `问${active.name}一句，或者点出你手里的东西…` : "先点个人";
}

function renderChat() {
  const d = S.data;
  const box = $("#chat");
  if (!S.suspect) { box.innerHTML = '<p class="muted small">点上面的人，开口问。</p>'; return; }
  const suspect = d.suspects.find((s) => s.id === S.suspect);
  const rows = d.dialogue.filter((m) => m.suspect_id === S.suspect);
  const head = `<p class="muted small">${esc(suspect.public_profile)}</p>`;
  if (!rows.length) {
    box.innerHTML = head + '<p class="muted small">还没开口。先问一句：那晚你在哪。</p>';
    return;
  }
  box.innerHTML = head + rows.map((m) => `
    <div class="msg me"><span class="who">你</span>${esc(m.ask)}</div>
    <div class="msg them ${m.intent === "expose" ? "flag" : ""}"><span class="who">${esc(suspect.name)} · ${esc(m.mood)}</span><span class="bubble">${esc(m.reply)}</span></div>
  `).join("");
  box.scrollTop = box.scrollHeight;
  typeLatestReply(box, rows);
}

/* 只让最新一条 NPC 回复逐字出现；历史消息直接渲染，避免每次刷新重播。 */
function typeLatestReply(box, rows) {
  if (!rows.length) return;
  const last = rows[rows.length - 1];
  const key = `${S.suspect}|${rows.length}|${String(last.reply).length}`;
  if (S.lastTypedKey === key) return;
  S.lastTypedKey = key;
  const bubbles = box.querySelectorAll(".msg.them .bubble");
  const el = bubbles[bubbles.length - 1];
  if (el) HarborEffects.typewrite(el, el.textContent, { speed: 14 });
}

async function ask() {
  const input = $("#askInput");
  const text = input.value.trim();
  if (!text || !S.suspect) { if (!S.suspect) toast("先点个人"); return; }
  if (S.busy) return;
  S.busy = true;
  $("#btnAsk").disabled = true;
  try {
    const r = await API.post(`/api/sessions/${S.sid}/interrogate`, { suspect_id: S.suspect, message: text });
    input.value = "";
    await refresh();
    $("#hint").textContent = r.hint || "";
    if (r.unlocked_clues && r.unlocked_clues.length) {
      HarborAudio.play("success");
      toast(`又拿到一条：${r.unlocked_clues.map((c) => c.name).join("、")}`, "success");
    } else if (r.contradiction) {
      HarborAudio.play("warn");
      toast("他这句对不上。记下来。", "warn");
    }
  } catch (err) {
    HarborAudio.play("fail");
    toast(err.message, "error");
  } finally {
    S.busy = false;
    $("#btnAsk").disabled = false;
  }
}

/* ---------------- 证据板 ---------------- */
function renderBoard() {
  const d = S.data;
  const marks = d.board.marks || {};
  const cards = $("#cards");
  if (!d.collected.length) {
    cards.innerHTML = '<p class="muted small" style="padding:8px">还空着。去现场看看。</p>';
  } else {
    cards.innerHTML = d.collected.map((c) => `
      <div class="card ${marks[c.id] || ""} ${S.selectedCard === c.id ? "selected" : ""}" data-clue="${esc(c.id)}" draggable="true">
        <div class="tools">
          <button data-mark="solid" class="${marks[c.id] === "solid" ? "on-solid" : ""}" title="标记为可信">可信</button>
          <button data-mark="doubt" class="${marks[c.id] === "doubt" ? "on-doubt" : ""}" title="标记为存疑">存疑</button>
          <button data-mark="key" class="${marks[c.id] === "key" ? "on-key" : ""}" title="标记为关键">关键</button>
        </div>
        <b>${esc(c.name)}</b>
        <p>${esc(c.description)}</p>
      </div>`).join("");
  }
  $("#boardStat").textContent = `${d.collected.length} 条线索 · ${(d.board.links || []).length} 条连线`;

  cards.querySelectorAll(".card").forEach((el) => {
    const id = el.dataset.clue;
    el.addEventListener("click", (e) => {
      if (e.target.dataset.mark) return;
      if (S.selectedCard && S.selectedCard !== id) {
        addLink(S.selectedCard, id);
        S.selectedCard = null;
      } else {
        S.selectedCard = S.selectedCard === id ? null : id;
      }
      renderBoard();
    });
    el.querySelectorAll("button[data-mark]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const value = btn.dataset.mark;
        const next = marks[id] === value ? "none" : value;
        saveBoard({ marks: { [id]: next } });
      });
    });
    el.addEventListener("dragstart", (e) => {
      el.classList.add("dragging");
      e.dataTransfer.setData("text/plain", id);
      e.dataTransfer.effectAllowed = "link";
    });
    el.addEventListener("dragend", () => el.classList.remove("dragging"));
    el.addEventListener("dragover", (e) => { e.preventDefault(); e.dataTransfer.dropEffect = "link"; });
    el.addEventListener("drop", (e) => {
      e.preventDefault();
      const src = e.dataTransfer.getData("text/plain");
      if (src && src !== id) addLink(src, id);
    });
  });
  requestAnimationFrame(drawLinks);
}

async function saveBoard(payload) {
  if (S.busy) return;
  S.busy = true;
  try {
    await API.post(`/api/sessions/${S.sid}/board`, payload);
    await refresh();
  } catch (err) {
    toast(err.message);
  } finally {
    S.busy = false;
  }
}

function addLink(a, b) {
  const links = (S.data.board.links || []).map((pair) => [pair[0], pair[1]]);
  const sig = (x, y) => [x, y].sort().join("|");
  if (a === b || links.some(([x, y]) => sig(x, y) === sig(a, b))) return;
  links.push([a, b]);
  saveBoard({ links });
}

function drawLinks() {
  const board = $("#board");
  const cards = $("#cards");
  const svg = $("#links");
  if (!board || !svg || !S.data) return;
  svg.setAttribute("width", cards.scrollWidth);
  svg.setAttribute("height", cards.scrollHeight);
  const base = board.getBoundingClientRect();
  const center = (id) => {
    const el = cards.querySelector(`.card[data-clue="${id}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      x: r.left - base.left + board.scrollLeft + r.width / 2,
      y: r.top - base.top + board.scrollTop + r.height / 2,
    };
  };
  const parts = (S.data.board.links || []).map(([a, b]) => {
    const p1 = center(a), p2 = center(b);
    if (!p1 || !p2) return "";
    return `<line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" />`;
  });
  svg.innerHTML = parts.join("");
}

/* ---------------- 提交推理 ---------------- */
function openSubmit() {
  if (!S.data) return;
  const d = S.data;
  const suspects = d.suspects.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} · ${esc(s.role)}</option>`).join("");
  const evidence = d.collected.length
    ? d.collected.map((c) => `<label><input type="checkbox" value="${esc(c.id)}" />${esc(c.name)}</label>`).join("")
    : '<p class="muted small">证据板还是空的，先去现场找找。</p>';
  $("#modalBox").innerHTML = `
    <h2>结案</h2>
    <p class="sub">选一个人，勾出你凭的线索，把话说完整。</p>
    <div class="field"><label>你锁的人</label><select id="pickSuspect">${suspects}</select></div>
    <div class="field"><label>凭哪些线索</label><div class="evidence-pick">${evidence}</div></div>
    <div class="field"><label>你的判断</label>
      <textarea id="reasoning" maxlength="1500" placeholder="他为什么动手，什么时候，事后又做了什么。"></textarea></div>
    <div class="modal-actions">
      <button id="btnCancel">再等等</button>
      <button class="primary" id="btnSend">交卷</button>
    </div>`;
  $("#modal").classList.remove("hidden");
  $("#btnCancel").addEventListener("click", closeModal);
  $("#btnSend").addEventListener("click", sendSubmission);
}

async function sendSubmission() {
  const suspect = $("#pickSuspect").value;
  const evidence = Array.from(document.querySelectorAll(".evidence-pick input:checked")).map((el) => el.value);
  const text = $("#reasoning").value.trim();
  if (!text) {
    HarborAudio.play("warn");
    toast("空着交不了。写两句。", "warn");
    return;
  }
  $("#btnSend").disabled = true;
  try {
    const r = await API.post(`/api/sessions/${S.sid}/submit`, {
      suspect_id: suspect,
      evidence_ids: evidence,
      reasoning_text: text,
    });
    await refresh();
    renderResult(r);
  } catch (err) {
    HarborAudio.play("fail");
    HarborEffects.shake($("#modalBox"));
    toast(err.message, "error");
    $("#btnSend").disabled = false;
  }
}

function renderResult(r) {
  if (S.data && S.data.case && S.data.case.tutorial) { renderTutorialResult(r); return; }
  HarborAudio.play(r.verdict === "correct" ? "success" : r.verdict === "wrong" ? "fail" : "warn");
  if (r.verdict === "wrong") HarborEffects.shake($("#modalBox"));
  else HarborEffects.flash($("#modalBox"));
  const verdictLabel = { correct: "对上了", lucky_guess: "人对了，东西不够", accomplice: "锁到的是共犯", wrong: "锁错人了" }[r.verdict] || r.verdict;
  const b = r.breakdown;
  const flaws = (r.flaws || []).length
    ? `<ul class="flaws">${r.flaws.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>`
    : '<p class="muted small">没看出明显漏洞。</p>';
  const timeline = (r.truth.timeline || []).map((t) => `<li><b>${esc(t.t)}</b><span>${esc(t.event)}</span></li>`).join("");
  const twist = r.truth.twist ? `<p><b>反转：</b>${esc(r.truth.twist)}</p>` : "";
  $("#modalBox").innerHTML = `
    <div class="result-head">
      <div class="score-ring" style="--pct:${r.score}%"><span>${r.score}</span></div>
      <div>
        <h3>${esc(r.ending.title)}</h3>
        <div class="verdict">${esc(verdictLabel)} · 第 ${r.attempt} 次 · 真凶：${esc(r.truth.culprit_name)}</div>
      </div>
    </div>
    <p class="muted small">${esc(r.ending.text)}</p>
    <div class="breakdown">
      <div><b>${b.culprit}/40</b><span>人</span></div>
      <div><b>${b.evidence}/30</b><span>证据</span></div>
      <div><b>${b.reasoning}/25</b><span>推理</span></div>
      <div><b>${b.attitude}/5</b><span>态度</span></div>
    </div>
    ${r.penalty ? `<p class="penalty">锁错人是要付代价的：${esc(r.penalty.suspect_name || "对方")}把你的话记下了，之后更难开口（信任 -${r.penalty.trust_delta}）。</p>` : ""}
    ${flaws}
    <div class="truth">
      <h4>案子的经过</h4>
      ${twist}
      <p><b>手法：</b>${esc(r.truth.method)}</p>
      <p><b>动机：</b>${esc(r.truth.motive)}</p>
      <p>${esc(r.truth.full_story)}</p>
      <ul class="timeline">${timeline}</ul>
    </div>
    <div class="modal-actions">
      <button id="btnCopy">复制摘要</button>
      <button id="btnBack">回现场</button>
      <button class="primary" id="btnAgain">再交一次</button>
    </div>`;
  $("#modal").classList.remove("hidden");
  $("#btnBack").addEventListener("click", closeModal);
  $("#btnAgain").addEventListener("click", openSubmit);
  $("#btnCopy").addEventListener("click", () => copySummary(r, verdictLabel));
}

/* 新手案件：不计分，只给一句方向和一段经过。 */
function renderTutorialResult(r) {
  HarborSettings.patch({ tutorial_case_done: true });
  HarborAudio.play(r.verdict === "wrong" ? "warn" : "success");
  const line = r.verdict === "wrong"
    ? "锁的人不对。钱一分没少，说明冲的不是钱——回去问问阿泽那张欠条。"
    : "对上了：人、时间、东西，都在一条线上。";
  $("#modalBox").innerHTML = `
    <h2>第一课</h2>
    <p class="sub">这一局不计分，流程走完就算过。</p>
    <p class="tut-result">${esc(line)}</p>
    <div class="truth">
      <h4>案子的经过</h4>
      <p>${esc(r.truth.full_story)}</p>
    </div>
    <div class="modal-actions">
      <button class="primary" id="btnToCases">去挑正式案件</button>
    </div>`;
  $("#modal").classList.remove("hidden");
  $("#btnToCases").addEventListener("click", () => { closeModal(); showStart(); });
}

/* ---------------- 设置 ---------------- */
function openSettings() {
  const s = HarborSettings.get();
  const pct = Math.round(s.volume * 100);
  $("#modalBox").innerHTML = `
    <h2>设置</h2>
    <p class="sub">改完就生效，下次打开还在。</p>
    <p class="muted small">《雾港疑案》 v2.1 · 本地单机 · 零依赖</p>
    <div class="settings-row">
      <label>音效</label>
      <input type="checkbox" id="setAudio" ${s.audio_enabled ? "checked" : ""} />
    </div>
    <div class="settings-row">
      <label>音量</label>
      <span><input type="range" id="setVolume" min="0" max="100" step="5" value="${pct}" /> <span class="vol-text" id="setVolumeText">${pct}</span></span>
    </div>
    <div class="settings-row">
      <label>特效 <span class="sub">机器旧就关掉</span></label>
      <input type="checkbox" id="setEffects" ${s.effects_enabled ? "checked" : ""} />
    </div>
    <div class="settings-row">
      <label>引导</label>
      <button type="button" id="btnReplayTut">再看一遍</button>
    </div>
    <div class="settings-row">
      <label>进度 <span class="sub">清掉结案记录和存档</span></label>
      <button type="button" id="btnResetProgress">重置全部进度</button>
    </div>
    <div class="settings-row">
      <label>关于</label>
      <button type="button" id="btnAboutFromSettings">版本与说明</button>
    </div>
    <div class="modal-actions"><button class="primary" id="btnSettingsClose">关闭</button></div>`;
  $("#modal").classList.remove("hidden");
  $("#setAudio").addEventListener("change", (e) => {
    HarborSettings.patch({ audio_enabled: e.target.checked });
    if (e.target.checked) HarborAudio.play("confirm");
  });
  $("#setVolume").addEventListener("input", (e) => {
    const v = Number(e.target.value) / 100;
    HarborSettings.patch({ volume: v });
    $("#setVolumeText").textContent = Math.round(v * 100);
  });
  $("#setVolume").addEventListener("change", () => HarborAudio.play("click"));
  $("#setEffects").addEventListener("change", (e) => {
    HarborSettings.patch({ effects_enabled: e.target.checked });
    if (e.target.checked) HarborEffects.flash($("#modalBox"));
  });
  $("#btnReplayTut").addEventListener("click", () => {
    closeModal();
    HarborTutorial.replay();
  });
  $("#btnAboutFromSettings").addEventListener("click", openAbout);
  $("#btnResetProgress").addEventListener("click", resetProgress);
  $("#btnSettingsClose").addEventListener("click", closeModal);
}

async function resetProgress() {
  if (!confirm("重置后所有结案记录、存档、便签都会清掉，设置保留。确定？")) return;
  try {
    const data = await API.post("/api/progress/reset", { confirm: true });
    toast(`清掉了 ${data.removed} 份存档。从头来。`, "success");
    closeModal();
    localStorage.removeItem("harbor_session");
    S.sid = null;
    S.data = null;
    showStart();
    await loadCases();
  } catch (err) {
    toast(err.message, "error");
  }
}

function closeModal() {
  $("#modal").classList.add("hidden");
  $("#modalBox").innerHTML = "";
}

/* ---------------- 对质 / 提示 / 演示 / 关于 ---------------- */
async function openConfront() {
  if (!S.sid) return;
  let items = [];
  try {
    const data = await API.get(`/api/sessions/${S.sid}/contradictions`);
    items = data.items || [];
  } catch (err) {
    toast(err.message, "error");
    return;
  }
  if (!items.length) {
    toast("现在还接不上话。多看两处现场，再回来。", "warn");
    return;
  }
  $("#modalBox").innerHTML = `
    <h2>对质</h2>
    <p class="sub">手里的东西已经能把话逼回去。挑一条，当面问。</p>
    ${items.map((it, i) => `
      <div class="confront-item">
        <b>${esc(it.suspect_name)}</b>
        <p>${esc(it.topic)} —— ${esc((it.evidence || []).join("、"))}</p>
        <button class="primary" data-i="${i}">当面问</button>
      </div>`).join("")}
    <div class="modal-actions"><button id="btnConfrontClose">先不问了</button></div>`;
  $("#modal").classList.remove("hidden");
  $("#btnConfrontClose").addEventListener("click", closeModal);
  $("#modalBox").querySelectorAll("button[data-i]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const it = items[Number(btn.dataset.i)];
      closeModal();
      S.suspect = it.suspect_id;
      renderChips();
      renderChat();
      $("#askInput").value = it.ask || `${it.topic}——你再说一遍。`;
      ask();
    });
  });
}

async function openHints() {
  if (!S.sid) return;
  const seen = (S.data && S.data.hint_level) || 0;
  const level = Math.min(2, Math.max(1, seen + 1));
  let data = {};
  try {
    data = await API.post(`/api/sessions/${S.sid}/hint`, { level });
  } catch (err) {
    toast(err.message, "error");
    return;
  }
  const text = level === 1 ? data.level1 : (data.level2 || data.level1);
  $("#modalBox").innerHTML = `
    <h2>卡住了？</h2>
    <p class="sub">${level === 1 ? "先给个方向，不替你下结论。" : "说细一点，但最后那步还得你自己走。"}</p>
    <p class="hint-body">${esc(text || "再翻翻现场和口供，答案一般就在你已经看到的东西里。")}</p>
    <div class="modal-actions">
      <button id="btnHintClose">知道了</button>
      ${level === 1 ? '<button class="primary" id="btnHintMore">再具体些</button>' : ""}
    </div>`;
  $("#modal").classList.remove("hidden");
  $("#btnHintClose").addEventListener("click", () => { closeModal(); refresh(); });
  const more = $("#btnHintMore");
  if (more) more.addEventListener("click", () => { closeModal(); openHints(); });
  refresh();
}

async function demoMode() {
  if (S.busy) return;
  S.busy = true;
  try {
    const cases = (await API.get("/api/cases")).cases || [];
    const pick = cases.find((c) => c.id === "case_01" && !c.tutorial)
      || cases.find((c) => c.id === "case_02" && !c.tutorial)
      || cases.find((c) => !c.tutorial);
    if (!pick) { toast("案件库是空的，先看看 server/cases。", "error"); return; }
    const data = await API.post("/api/sessions", { case_id: pick.id });
    S.sid = data.session_id;
    S.data = data.state;
    S.scene = S.data.scenes[0] ? S.data.scenes[0].id : null;
    S.suspect = S.data.suspects[0] ? S.data.suspects[0].id : null;
    localStorage.setItem("harbor_session", S.sid);
    showGame();
    render();
    toast("演示局：看得懂「对质」和「卡住了？」就够了。", "success");
  } catch (err) {
    toast(err.message, "error");
  } finally {
    S.busy = false;
  }
}

function openAbout() {
  const ver = "2.1";
  const dataDir = "%LOCALAPPDATA%\\WugangMystery";
  $("#modalBox").innerHTML = `
    <h2>关于</h2>
    <p class="sub">《雾港疑案》 v${ver}</p>
    <p class="muted small">本地单机推理游戏：12 个案子，一个新手教学局。跑在本机的 Python 服务上，界面在浏览器里，断网也能玩。</p>
    <div class="settings-row"><label>存档 / 设置</label><code>${esc(dataDir)}</code></div>
    <div class="settings-row"><label>玩法</label><span class="muted small">看现场 → 问人 → 对质 → 交卷</span></div>
    <div class="modal-actions"><button class="primary" id="btnAboutClose">关闭</button></div>`;
  $("#modal").classList.remove("hidden");
  $("#btnAboutClose").addEventListener("click", closeModal);
}

async function copySummary(r, verdictLabel) {
  const b = r.breakdown || {};
  const lines = [
    `《雾港疑案》· ${(S.data && S.data.case && S.data.case.title) || "案件"}`,
    `判定：${verdictLabel || r.verdict} · 得分 ${r.score} · 真凶 ${r.truth.culprit_name}`,
    `人 ${b.culprit}/40 · 证据 ${b.evidence}/30 · 推理 ${b.reasoning}/25 · 态度 ${b.attitude}/5`,
    `手法：${r.truth.method}`,
    `动机：${r.truth.motive}`,
    r.truth.twist ? `反转：${r.truth.twist}` : "",
    `经过：${r.truth.full_story}`,
  ].filter(Boolean);
  const text = lines.join("\n");
  try {
    await navigator.clipboard.writeText(text);
    toast("摘要复制好了，粘到哪都行。", "success");
  } catch (_) {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); toast("摘要复制好了，粘到哪都行。", "success"); }
    catch (e) { toast("浏览器不让复制，截图凑合一下。", "warn"); }
    document.body.removeChild(ta);
  }
}