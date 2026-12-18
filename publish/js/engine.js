/* 雾港疑案 · 静态版（纯前端）本地引擎
 *
 * 作用：把 server/ 下的规则引擎原样搬到浏览器——
 *   game.py     -> inspect / interrogate / board / stage / contradictions / hints / submit
 *   scoring.py  -> 四维评分、蒙对/共犯/错判判定、结局映射
 *   mock.py     -> 按嫌疑人 voice 取开场白的表达层
 *   sessions.py -> 状态默认值、旧字段迁移、按案汇总进度
 * API 层：拦截 window.fetch 的 /api/* 请求，直接用内存/localStorage 返回，
 *   因此 web/app.js、tutorial.js、audio.js、effects.js、settings.js 一行都不用改。
 * 数据：cases-data.js 已把 12 个案件 JSON 内嵌为 window.WUGANG_CASES。
 * 存档：localStorage（wg_* 键），与 exe 版 %LOCALAPPDATA% 存档互不相通。
 */
"use strict";

(function (ROOT) {
  const LIB = (ROOT.WUGANG_CASES && ROOT.WUGANG_CASES.cases) || {};
  const ORDER = (ROOT.WUGANG_CASES && ROOT.WUGANG_CASES.order) || Object.keys(LIB);
  const FORMAL = ORDER.filter(function (id) { return LIB[id] && !LIB[id].tutorial; }).length;
  const DIFFICULTY_NAMES = { 0: "新手", 1: "入门", 2: "普通", 3: "困难", 4: "烧脑" };
  const MAX_MESSAGE_LEN = 300;
  const MAX_REASONING_LEN = 1500;

  const COURTESY_WORDS = ["请", "谢谢", "感谢", "理解", "辛苦", "抱歉", "对不起", "不急", "慢慢说", "麻烦"];
  const PRESSURE_WORDS = ["老实说", "撒谎", "骗子", "隐瞒", "交代", "必须", "证明", "监控", "日志", "记录", "证据", "别装", "你在骗"];

  const NEUTRAL_LINES = {
    "戒备": "这事我不想多说。你想问什么？",
    "平静": "这我不清楚。问点别的吧。",
    "配合": "让我想想……你换个说法？",
    "信任": "我知道的真不多，别难为我。",
  };
  const HINT_NO_MATCH = "他没接这句。问他具体的时间、地点，或者某件东西。";
  const HINT_NEED_EVIDENCE = "他在绕。把拿到的东西说出来，点到他身上试试。";
  const HINT_NEED_TRUST = "他还没打算跟一个生人说这事。客气点，或者先亮一点东西。";
  const HINT_NEED_CLUE = "他停了一下，像在等你先提某件东西。";
  const HINT_NEED_FACT = "他在等你先把另一件事说清。";
  const HINT_REPEAT = "这话问过了，再问一样。换个说法，或者先找点新东西。";

  const DEFAULT_POOLS = {
    expose: ["{name}沉默了几秒，手指在桌沿停住。", "{name}的呼吸乱了一拍，抬眼看你。"],
    lie: ["{name}答得很快，眼睛却没有看你。", "{name}把话接得极顺，像是准备过。"],
    fact: ["{name}想了想，把杯子往旁边挪了挪。", "{name}看了你一眼，语气松了些。"],
    deflect: ["{name}摇了摇头。", "{name}没有立刻接话，视线落在别处。"],
  };
  const MOOD_TAIL = { "戒备": "（他还防着你）", "平静": "", "配合": "（他松了口）", "信任": "（他把你当能说话的人）" };

  // ---------------- 存储 ----------------
  function makeStore() {
    try {
      if (typeof localStorage !== "undefined" && localStorage) {
        localStorage.setItem("__wg_probe", "1");
        localStorage.removeItem("__wg_probe");
        return localStorage;
      }
    } catch (_) { /* 隐私模式/被禁用：退到内存，本次仍可玩 */ }
    const mem = new Map();
    return {
      getItem: function (k) { return mem.has(k) ? mem.get(k) : null; },
      setItem: function (k, v) { mem.set(k, String(v)); },
      removeItem: function (k) { mem.delete(k); },
    };
  }
  const STORE = makeStore();
  const KEY_SESSIONS = "wg_sessions_v21";
  const KEY_SETTINGS = "wg_settings_v21";

  function readJSON(key) {
    try {
      const raw = STORE.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }
  function writeJSON(key, value) {
    try {
      STORE.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      return false;
    }
  }

  // ---------------- 错误 ----------------
  class ApiError extends Error {
    constructor(status, code, message) {
      super(message);
      this.status = status;
      this.code = code;
      this.message = message;
    }
  }

  // ---------------- 基础工具 ----------------
  const clamp = function (v, lo, hi) {
    lo = lo == null ? 0 : lo;
    hi = hi == null ? 100 : hi;
    return Math.max(lo, Math.min(hi, v));
  };
  const pyRound = function (x) {           // Python round：四舍六入五取偶
    const f = Math.floor(x);
    const d = x - f;
    if (d > 0.5) return f + 1;
    if (d < 0.5) return f;
    return f % 2 === 0 ? f : f + 1;
  };
  const round1 = function (x) { return pyRound(x * 10) / 10; };
  const round2 = function (x) { return pyRound(x * 100) / 100; };

  const moodOf = function (trust) {
    if (trust < 30) return "戒备";
    if (trust < 50) return "平静";
    if (trust < 75) return "配合";
    return "信任";
  };
  const getSuspect = function (c, id) { return c.suspects.find(function (s) { return s.id === id; }); };
  const getScene = function (c, id) { return c.scenes.find(function (s) { return s.id === id; }); };
  const getClue = function (c, id) { return c.clues.find(function (x) { return x.id === id; }); };

  function addClue(c, st, clueId) {
    if (!clueId || st.collected.indexOf(clueId) >= 0) return null;
    const clue = getClue(c, clueId);
    if (!clue) return null;
    st.collected.push(clueId);
    return clue;
  }

  function progressOf(c, st) {
    const talked = new Set(st.dialogue.map(function (d) { return d.suspect_id; }));
    return {
      clues: st.collected.length,
      clues_total: c.clues.length,
      scenes_checked: st.scene_checked.length,
      scenes_total: c.scenes.reduce(function (n, sc) { return n + sc.hotspots.length; }, 0),
      suspects_talked: talked.size,
      suspects_total: c.suspects.length,
      turns: st.dialogue.length,
      solved: !!st.submitted,
    };
  }

  function matchScore(item, message, extra) {
    let best = 0;
    const kws = (item.keywords || []).concat(extra || []);
    kws.forEach(function (kw) {
      if (kw && message.indexOf(kw) >= 0 && kw.length > best) best = kw.length;
    });
    return best;
  }

  function bestMatch(items, message, extraAttr) {
    let best = null;
    let bestScore = 0;
    items.forEach(function (item) {
      const extra = extraAttr ? item[extraAttr] : null;
      const score = matchScore(item, message, extra);
      if (score > bestScore) { best = item; bestScore = score; }
    });
    return [best, bestScore];
  }

  function toneDelta(message) {
    if (PRESSURE_WORDS.some(function (w) { return message.indexOf(w) >= 0; })) return -3;
    if (COURTESY_WORDS.some(function (w) { return message.indexOf(w) >= 0; })) return 2;
    return 0;
  }

  function mentionedClues(c, st, message) {
    const hits = [];
    st.collected.forEach(function (cid) {
      const clue = getClue(c, cid);
      if (clue && clue.name.length >= 2 && message.indexOf(clue.name) >= 0) hits.push(clue);
    });
    return hits;
  }

  function revealOk(fact, st, trust) {
    const reveal = fact.reveal || {};
    if (trust < (parseInt(reveal.trust_min, 10) || 0)) return [false, HINT_NEED_TRUST];
    const need = reveal.requires_clue || [];
    for (let i = 0; i < need.length; i += 1) {
      if (st.collected.indexOf(need[i]) < 0) return [false, HINT_NEED_CLUE];
    }
    const needFact = reveal.requires_fact || [];
    for (let i = 0; i < needFact.length; i += 1) {
      if (st.revealed_facts.indexOf(needFact[i]) < 0) return [false, HINT_NEED_FACT];
    }
    return [true, null];
  }

  // ---------------- 脱敏 ----------------
  function publicCase(c) {
    const raw = c.difficulty;
    const difficulty = raw == null ? 1 : parseInt(raw, 10);
    return {
      id: c.id,
      title: c.title,
      subtitle: c.subtitle || "",
      difficulty: difficulty,
      difficulty_name: DIFFICULTY_NAMES[difficulty] || "入门",
      est_minutes: c.est_minutes == null ? 12 : c.est_minutes,
      teaser: c.teaser || "",
      tutorial: !!c.tutorial,
      suspect_count: c.suspects.length,
      clue_count: c.clues.length,
      scene_count: c.scenes.length,
    };
  }

  function publicSuspect(sp, st) {
    return {
      id: sp.id,
      name: sp.name,
      role: sp.role,
      public_profile: sp.public_profile,
      trust: st.trust[sp.id] == null ? (sp.trust_start == null ? 50 : sp.trust_start) : st.trust[sp.id],
    };
  }

  function publicClue(clue) {
    return {
      id: clue.id,
      name: clue.name,
      description: clue.description,
      credibility: "unknown",
      related_suspects: clue.related_suspects || [],
    };
  }

  function publicScene(sc, st) {
    return {
      id: sc.id,
      name: sc.name,
      description: sc.description,
      hotspots: sc.hotspots.map(function (hs) {
        return { id: hs.id, name: hs.name, desc: hs.desc, checked: st.scene_checked.indexOf(sc.id + ":" + hs.id) >= 0 };
      }),
    };
  }

  function publicState(c, st) {
    const byId = {};
    c.clues.forEach(function (x) { byId[x.id] = x; });
    return {
      session_id: st.session_id,
      case: publicCase(c),
      briefing: c.briefing,
      victim: c.victim,
      scenes: c.scenes.map(function (sc) { return publicScene(sc, st); }),
      suspects: c.suspects.map(function (sp) { return publicSuspect(sp, st); }),
      collected: st.collected.filter(function (cid) { return byId[cid]; }).map(function (cid) { return publicClue(byId[cid]); }),
      board: st.board,
      dialogue: st.dialogue,
      progress: progressOf(c, st),
      submitted: st.submitted == null ? null : st.submitted,
      attempts: st.attempts || 0,
      stage: stageOf(c, st),
      notes: st.notes || "",
      hint_level: parseInt(st.hint_level, 10) || 0,
    };
  }

  // ---------------- 状态 ----------------
  const DEFAULTS = {
    collected: [],
    scene_checked: [],
    trust: {},
    revealed_facts: [],
    exposed_lies: [],
    dialogue: [],
    board: { links: [], marks: {} },
    asked: {},
    submitted: null,
    attempts: 0,
    notes: "",
    hint_level: 0,
  };

  function newState(c) {
    const st = JSON.parse(JSON.stringify(DEFAULTS));
    const now = Date.now() / 1000;
    st.session_id = Array.from({ length: 12 }, function () { return "0123456789abcdef"[Math.floor(Math.random() * 16)]; }).join("");
    st.case_id = c.id;
    st.created_at = now;
    st.updated_at = now;
    st.trust = {};
    c.suspects.forEach(function (sp) { st.trust[sp.id] = parseInt(sp.trust_start == null ? 50 : sp.trust_start, 10); });
    return st;
  }

  function migrate(st) {
    Object.keys(DEFAULTS).forEach(function (k) {
      if (st[k] == null) st[k] = JSON.parse(JSON.stringify(DEFAULTS[k]));
    });
    ["collected", "scene_checked", "revealed_facts", "exposed_lies", "dialogue"].forEach(function (k) {
      if (!Array.isArray(st[k])) st[k] = [];
    });
    if (!st.trust || typeof st.trust !== "object") st.trust = {};
    if (!st.asked || typeof st.asked !== "object") st.asked = {};
    if (!st.board || typeof st.board !== "object") st.board = { links: [], marks: {} };
    if (!Array.isArray(st.board.links)) st.board.links = [];
    if (!st.board.marks || typeof st.board.marks !== "object") st.board.marks = {};
    st.attempts = parseInt(st.attempts, 10) || 0;
    if (typeof st.notes !== "string") st.notes = "";
    st.hint_level = parseInt(st.hint_level, 10) || 0;
    return st;
  }

  function sessionsMap() { return readJSON(KEY_SESSIONS) || {}; }
  function saveSession(st) {
    const m = sessionsMap();
    st.updated_at = Date.now() / 1000;
    m[st.session_id] = st;
    writeJSON(KEY_SESSIONS, m);
  }
  function loadSession(sid) {
    const m = sessionsMap();
    const st = m[sid];
    if (!st) throw new ApiError(404, "session_not_found", "这局存档不在了（网页版只能读本浏览器的记录）");
    return migrate(st);
  }

  // ---------------- 勘察 ----------------
  function inspect(c, st, sceneId, hotspotId) {
    const scene = getScene(c, sceneId);
    if (!scene) throw new ApiError(400, "not_found_in_case", "这处现场不在这一案里");
    const hotspot = scene.hotspots.find(function (hs) { return hs.id === hotspotId; });
    if (!hotspot) throw new ApiError(400, "not_found_in_case", "这处现场不在这一案里");

    const key = sceneId + ":" + hotspotId;
    const firstTime = st.scene_checked.indexOf(key) < 0;
    if (firstTime) st.scene_checked.push(key);

    const newClue = addClue(c, st, hotspot.clue_id);
    let message = hotspot.desc || "没什么特别的。";
    if (firstTime && newClue) message = message + " 记下了：" + newClue.name + "。";
    else if (!firstTime) message = "看过了，板上记着呢。";
    else if (firstTime) message = message + "（没留下什么）";

    return {
      message: message,
      clue: newClue ? publicClue(newClue) : null,
      progress: progressOf(c, st),
    };
  }

  // ---------------- 表达层（mock.py） ----------------
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  function opener(sp, intent) {
    const voice = sp.voice || {};
    const pool = voice[intent] || DEFAULT_POOLS[intent] || DEFAULT_POOLS.deflect;
    return pick(pool).replace(/\{name\}/g, sp.name || "对方");
  }

  function stylize(sp, intent, content, mood) {
    let line = String(content || "").trim();
    if (line.length >= 2 && line.charAt(0) === "「" && line.charAt(line.length - 1) === "」") {
      line = line.slice(1, -1);
    }
    const lead = opener(sp, intent);
    const tail = MOOD_TAIL[mood] || "";
    return lead + "「" + line + "」" + tail;
  }

  // ---------------- 询问 ----------------
  function interrogate(c, st, suspectId, message) {
    const sp = getSuspect(c, suspectId);
    if (!sp) throw new ApiError(400, "suspect_not_found", "没有这个人");
    const msg = String(message || "").trim();
    if (!msg) throw new ApiError(400, "bad_message", "message 不能为空");
    if (msg.length > MAX_MESSAGE_LEN) throw new ApiError(400, "bad_message", "问句过长（上限 " + MAX_MESSAGE_LEN + " 字，当前 " + msg.length + " 字）");

    if (!st.asked || typeof st.asked !== "object") st.asked = {};
    const seen = st.asked[suspectId] || (st.asked[suspectId] = []);
    const askKey = msg.toLowerCase().replace(/\s+/g, "");
    const repeat = seen.indexOf(askKey) >= 0;

    let trust = parseInt(st.trust[suspectId] == null ? (sp.trust_start == null ? 50 : sp.trust_start) : st.trust[suspectId], 10);
    let delta = repeat ? 0 : toneDelta(msg);
    const mentioned = mentionedClues(c, st, msg);
    if (mentioned.length) delta += 5;
    trust = clamp(trust + delta);
    st.trust[suspectId] = trust;
    let mood = moodOf(trust);

    let [lie, lieScore] = bestMatch(sp.lies || [], msg, "pressure_keywords");
    let [fact, factScore] = bestMatch(sp.facts || [], msg);
    if (lie === null || (fact !== null && factScore > lieScore + 1)) lie = null;
    else fact = null;

    let intent = "deflect";
    let content = "";
    let hint = null;
    const unlocked = [];
    let contradiction = false;

    if (lie !== null) {
      const need = lie.expose_requires || [];
      const exposeReady = need.every(function (cid) { return st.collected.indexOf(cid) >= 0; });
      const pressured = (lie.pressure_keywords || []).some(function (w) { return msg.indexOf(w) >= 0; }) || mentioned.length > 0;
      if (exposeReady && pressured) {
        intent = "expose";
        content = lie.expose_line || lie.claim || "";
        contradiction = true;
        if (st.exposed_lies.indexOf(lie.id) < 0) {
          st.exposed_lies.push(lie.id);
          trust = clamp(trust - 8);
          st.trust[suspectId] = trust;
          mood = moodOf(trust);
          const newClue = addClue(c, st, lie.expose_clue_id);
          if (newClue) unlocked.push(publicClue(newClue));
        }
      } else {
        intent = "lie";
        content = lie.claim || "";
        hint = exposeReady ? HINT_NEED_EVIDENCE : HINT_NEED_CLUE;
      }
    } else if (fact !== null) {
      const [ok, why] = revealOk(fact, st, trust);
      if (ok) {
        intent = "fact";
        content = fact.content || "";
        if (st.revealed_facts.indexOf(fact.id) < 0) {
          st.revealed_facts.push(fact.id);
          const newClue = addClue(c, st, fact.clue_id);
          if (newClue) unlocked.push(publicClue(newClue));
          trust = clamp(trust + 1);
          st.trust[suspectId] = trust;
          mood = moodOf(trust);
        }
      } else {
        hint = why;
        content = "这件事……我现在不太想说。";
      }
    } else {
      content = NEUTRAL_LINES[mood];
      hint = HINT_NO_MATCH;
    }

    if (repeat) hint = HINT_REPEAT;

    const reply = stylize(sp, intent, content, mood);

    st.dialogue.push({
      suspect_id: suspectId,
      ask: msg,
      reply: reply,
      intent: intent,
      trust: trust,
      mood: mood,
      ts: Date.now() / 1000,
    });
    if (st.dialogue.length > 200) st.dialogue = st.dialogue.slice(-200);

    if (!repeat) {
      seen.push(askKey);
      st.asked[suspectId] = seen.slice(-80);
    }

    return {
      reply: reply,
      intent: intent,
      trust: trust,
      mood: mood,
      contradiction: contradiction,
      unlocked_clues: unlocked,
      hint: hint,
      progress: progressOf(c, st),
    };
  }

  // ---------------- 证据板 ----------------
  function updateBoard(c, st, links, marks) {
    const collected = new Set(st.collected);
    const board = st.board;

    if (links != null) {
      if (!Array.isArray(links)) throw new ApiError(400, "bad_board", "links 必须是数组");
      const clean = [];
      const seen = new Set();
      links.forEach(function (pair) {
        if (!Array.isArray(pair) || pair.length !== 2) return;
        const a = String(pair[0]);
        const b = String(pair[1]);
        if (a === b || !collected.has(a) || !collected.has(b)) return;
        const sig = [a, b].sort().join("|");
        if (seen.has(sig)) return;
        seen.add(sig);
        clean.push([a, b]);
      });
      board.links = clean.slice(0, 300);
    }

    if (marks != null) {
      if (typeof marks !== "object") throw new ApiError(400, "bad_board", "marks 必须是对象");
      Object.keys(marks).forEach(function (cid) {
        if (!collected.has(cid)) return;
        const value = marks[cid];
        if (value === "solid" || value === "doubt" || value === "key") board.marks[cid] = value;
        else if (value === null || value === "" || value === "none") delete board.marks[cid];
      });
    }
    return board;
  }

  function setNotes(st, text) {
    const note = String(text == null ? "" : text).slice(0, 800);
    st.notes = note;
    return note;
  }

  // ---------------- 评分（scoring.py） ----------------
  const W_CULPRIT = 40;
  const W_ACCOMPLICE = 20;
  const W_EVIDENCE = 30;
  const W_REASONING = 25;
  const W_ATTITUDE = 5;
  const MISLEADING_PENALTY = 2;
  const LUCKY_CAP = 45;
  const ACCOMPLICE_CAP = 60;
  const WRONG_CAP = 35;

  function hitPoint(point, text) {
    const keywords = (point.keywords || []).filter(Boolean);
    const hits = keywords.filter(function (k) { return text.indexOf(k) >= 0; });
    if (!hits.length) return false;
    const need = keywords.length >= 2 ? 2 : 1;
    return hits.length >= need || hits.some(function (k) { return k.length >= 4; });
  }

  function attitudeOf(c, cited) {
    if (!cited.length) return [0, ["一条线索都没引。这一维只能空着。"], []];
    const misleading = c.clues.filter(function (cl) { return cl.credibility === "misleading" && cited.indexOf(cl.id) >= 0; });
    const points = Math.max(0, W_ATTITUDE - MISLEADING_PENALTY * misleading.length);
    const notes = misleading.map(function (cl) { return "「" + cl.name + "」你当成了证据，它更像一条岔路。"; });
    return [points, notes, misleading.map(function (cl) { return cl.id; })];
  }

  function pickEnding(c, score, verdict) {
    if (verdict === "lucky_guess") return { title: "侥幸命中", text: "人是指对了，可拿不出东西支撑。报告不能靠运气收尾。" };
    if (verdict === "accomplice") return { title: "抓到的是共犯", text: "这人脱不了身，可不是主凶。顺着他的话往回推，里面还有人。" };
    if (verdict === "wrong") return { title: "错判", text: "真凶不在这几个人里。你可能被某条线索带偏了，回去把时间顺序重排一遍。" };
    const tiers = (c.endings || []).slice().sort(function (a, b) { return (b.min_score || 0) - (a.min_score || 0); });
    for (let i = 0; i < tiers.length; i += 1) {
      if (score >= (parseInt(tiers[i].min_score, 10) || 0)) return { title: tiers[i].title || "", text: tiers[i].text || "" };
    }
    return { title: "悬案", text: "证据还撑不起指控。" };
  }

  function scoreSubmission(c, st, payload) {
    const solution = c.solution;
    const culprit = payload.suspect_id;
    const reasoning = String(payload.reasoning_text || "").trim().slice(0, MAX_REASONING_LEN);
    const evidenceIds = (payload.evidence_ids || []).filter(function (x) { return st.collected.indexOf(x) >= 0; });
    const cited = evidenceIds.filter(function (x, i) { return evidenceIds.indexOf(x) === i; });

    const keyEvidence = solution.key_evidence || [];
    const covered = cited.filter(function (x) { return keyEvidence.indexOf(x) >= 0; });
    const coverage = keyEvidence.length ? covered.length / keyEvidence.length : 0;

    const points = solution.key_points || [];
    const hitPoints = points.filter(function (p) { return hitPoint(p, reasoning); });
    const hitRatio = points.length ? hitPoints.length / points.length : 0;

    const [attitude, attNotes, misleadingCited] = attitudeOf(c, cited);

    const accomplices = solution.accomplices || [];
    const culpritOk = culprit === solution.culprit;
    const accompliceOk = !culpritOk && accomplices.indexOf(culprit) >= 0;
    const culpritPoints = culpritOk ? W_CULPRIT : (accompliceOk ? W_ACCOMPLICE : 0);

    const raw = culpritPoints + W_EVIDENCE * coverage + W_REASONING * hitRatio + attitude;

    let verdict;
    let score;
    if (culpritOk) {
      if (coverage < 0.34 && hitRatio < 0.25) { verdict = "lucky_guess"; score = Math.min(raw, LUCKY_CAP); }
      else { verdict = "correct"; score = raw; }
    } else if (accompliceOk) {
      verdict = "accomplice"; score = Math.min(raw, ACCOMPLICE_CAP);
    } else {
      verdict = "wrong"; score = Math.min(raw, WRONG_CAP);
    }
    score = pyRound(Math.max(0, Math.min(100, score)));

    const flaws = [];
    if (accompliceOk) {
      const main = (c.suspects.find(function (s) { return s.id === solution.culprit; }) || {}).name || "";
      flaws.push("你锁的是" + main + "，他脱不了身，但不是主凶。");
    } else if (!culpritOk) {
      flaws.push("你锁的人，和证据指向的不是一路。");
    }
    const missing = keyEvidence.filter(function (x) { return cited.indexOf(x) < 0; });
    if (missing.length) {
      const names = c.clues.filter(function (cl) { return missing.indexOf(cl.id) >= 0; }).map(function (cl) { return cl.name; });
      flaws.push("还没引的关键证据：" + names.join("、"));
    }
    points.forEach(function (p) {
      if (hitPoints.indexOf(p) < 0) flaws.push("这段没说到：" + p.text);
    });
    flaws.push.apply(flaws, attNotes);

    const ending = pickEnding(c, score, verdict);
    const truth = {
      culprit: solution.culprit,
      culprit_name: (c.suspects.find(function (s) { return s.id === solution.culprit; }) || {}).name || "",
      accomplices: accomplices,
      method: solution.method || "",
      twist: solution.twist || "",
      motive: solution.motive || "",
      full_story: solution.full_story || "",
      timeline: c.timeline || [],
    };

    return {
      score: score,
      verdict: verdict,
      breakdown: {
        culprit: culpritPoints,
        evidence: round1(W_EVIDENCE * coverage),
        reasoning: round1(W_REASONING * hitRatio),
        attitude: round1(attitude),
        evidence_coverage: round2(coverage),
        reasoning_hit: round2(hitRatio),
        cited: cited,
        missing_evidence: missing,
        misleading_cited: misleadingCited,
        hit_points: hitPoints.length,
        total_points: points.length,
      },
      flaws: flaws,
      truth: truth,
      ending: ending,
      submitted_at: Date.now() / 1000,
    };
  }

  function submit(c, st, payload) {
    const result = scoreSubmission(c, st, payload);
    st.attempts = (parseInt(st.attempts, 10) || 0) + 1;
    result.attempt = st.attempts;
    if (result.verdict === "wrong") {
      const sid = payload.suspect_id;
      if (st.trust[sid] != null) {
        const before = parseInt(st.trust[sid], 10);
        const after = clamp(before - 6);
        st.trust[sid] = after;
        result.penalty = { suspect_id: sid, trust_delta: after - before };
      }
    }
    st.submitted = result;
    return result;
  }

  // ---------------- 阶段 / 对质 / 提示 ----------------
  const STAGES = [["survey", "看现场"], ["interview", "问话"], ["confront", "对质"], ["close", "结案"]];

  function contradictions(c, st) {
    const out = [];
    c.suspects.forEach(function (sp) {
      (sp.lies || []).forEach(function (lie) {
        if (st.exposed_lies.indexOf(lie.id) >= 0) return;
        const need = lie.expose_requires || [];
        if (!need.length) return;
        if (!need.every(function (cid) { return st.collected.indexOf(cid) >= 0; })) return;
        const names = [];
        need.forEach(function (cid) {
          const clue = getClue(c, cid);
          if (clue) names.push(clue.name);
        });
        const topic = lie.topic || "那件事";
        const pressure = (lie.pressure_keywords || []).filter(Boolean);
        const ask = pressure.length
          ? topic + "——" + pressure[0] + "就摆在这儿，你再说一遍。"
          : topic + "——你再说一遍。";
        out.push({ suspect_id: sp.id, suspect_name: sp.name, topic: topic, evidence: names, ask: ask });
      });
    });
    return out;
  }

  function hints(c, st) {
    const prog = progressOf(c, st);
    const unseen = [];
    c.scenes.forEach(function (sc) {
      sc.hotspots.forEach(function (hs) {
        if (st.scene_checked.indexOf(sc.id + ":" + hs.id) < 0) unseen.push(sc.name.split(" · ")[0]);
      });
    });
    const talked = new Set(st.dialogue.map(function (d) { return d.suspect_id; }));
    const silent = c.suspects.filter(function (sp) { return !talked.has(sp.id); }).map(function (sp) { return sp.name; });
    const ready = contradictions(c, st);

    const first = [];
    if (unseen.length) first.push("还有 " + new Set(unseen).size + " 处现场没走完");
    if (silent.length) first.push(silent.slice(0, 2).join("、") + " 还没开过口");
    if (ready.length) first.push(ready[0].suspect_name + " 的话已经能对上号了");
    const level1 = first.length ? first.join("；") + "。" : "线索差不多齐了，回证据板把话理一遍。";

    const second = [];
    if (unseen.length) second.push("先去「" + unseen[0] + "」把没看的地方看完");
    const missing = c.clues.filter(function (cl) { return st.collected.indexOf(cl.id) < 0; }).map(function (cl) { return cl.name; });
    if (missing.length > 0 && missing.length <= 4) second.push("还可能差：" + missing.slice(0, 3).join("、"));
    if (ready.length) {
      const item = ready[0];
      second.push("对质时问 " + item.suspect_name + " 的「" + item.topic + "」，手里有 " + item.evidence.length + " 条能压住");
    }
    const level2 = second.length ? second.join("；") + "。" : "把板上的线索连一连，再回头问一遍人。";
    return { level1: level1, level2: level2, seens: parseInt(st.hint_level, 10) || 0 };
  }

  function stageOf(c, st) {
    const prog = progressOf(c, st);
    const ready = contradictions(c, st);
    const totalSpots = Math.max(1, Math.floor(prog.scenes_total / 2));
    let idx;
    if (prog.solved) idx = 3;
    else if (ready.length) idx = 2;
    else if (prog.clues === 0 || prog.scenes_checked < totalSpots) idx = 0;
    else if (prog.turns === 0) idx = 1;
    else if (prog.clues >= prog.clues_total * 0.6) idx = 3;
    else idx = 1;
    return { key: STAGES[idx][0], label: STAGES[idx][1], index: idx + 1, total: STAGES.length, ready: ready.length };
  }

  // ---------------- 设置 ----------------
  const SETTINGS_DEFAULTS = {
    audio_enabled: true,
    volume: 0.6,
    effects_enabled: true,
    tutorial_seen: false,
    tutorial_version: 2,
    tutorial_case_done: false,
  };

  function clampVolume(v) {
    const n = Number(v);
    return isFinite(n) ? Math.round(Math.max(0, Math.min(1, n)) * 1000) / 1000 : 0.6;
  }

  function sanitizeSettings(patch, base) {
    const out = Object.assign({}, base);
    if (!patch || typeof patch !== "object") return out;
    ["audio_enabled", "effects_enabled", "tutorial_seen", "tutorial_case_done"].forEach(function (k) {
      if (k in patch) out[k] = !!patch[k];
    });
    if ("volume" in patch) out.volume = clampVolume(patch.volume);
    if ("tutorial_version" in patch) {
      const n = parseInt(patch.tutorial_version, 10);
      if (isFinite(n)) out.tutorial_version = Math.max(0, n);
    }
    return out;
  }

  function loadSettings() {
    return sanitizeSettings(readJSON(KEY_SETTINGS) || {}, SETTINGS_DEFAULTS);
  }

  function saveSettings(patch) {
    const merged = sanitizeSettings(patch, loadSettings());
    writeJSON(KEY_SETTINGS, merged);
    return merged;
  }

  // ---------------- 进度汇总（sessions.case_progress） ----------------
  function caseProgress() {
    const out = {};
    Object.keys(sessionsMap()).forEach(function (sid) {
      const st = sessionsMap()[sid];
      if (!st || !st.case_id) return;
      const rec = out[st.case_id] || (out[st.case_id] = { solved: false, best_score: 0, attempts: 0, verdict: null });
      rec.attempts = Math.max(rec.attempts, parseInt(st.attempts, 10) || 0);
      const sub = st.submitted;
      if (!sub || typeof sub !== "object") return;
      const score = parseInt(sub.score, 10) || 0;
      rec.best_score = Math.max(rec.best_score, score);
      if (sub.verdict === "correct") { rec.solved = true; rec.verdict = "correct"; }
      else if (rec.verdict === null && sub.verdict) rec.verdict = sub.verdict;
    });
    return out;
  }

  // ---------------- 路由 ----------------
  function caseOf(caseId) {
    const c = LIB[caseId];
    if (!c) throw new ApiError(404, "case_not_found", "没有这一案：" + caseId);
    return c;
  }

  function requireBody(body) {
    if (!body || typeof body !== "object") throw new ApiError(400, "bad_body", "请求格式不对");
    return body;
  }

  function handle(method, pathname, body) {
    const parts = String(pathname).split("/").filter(Boolean);
    if (parts[0] !== "api") throw new ApiError(404, "not_found", "没有这个接口");

    if (parts.length === 2 && parts[1] === "health") {
      return [200, {
        ok: true,
        app: "雾港疑案",
        version: "2.1",
        cases: Object.keys(LIB).length,
        formal: FORMAL,
        provider: "static",
      }];
    }

    if (parts.length === 2 && parts[1] === "cases") {
      if (method !== "GET") throw new ApiError(405, "method_not_allowed", "这个地址只接受 GET");
      const prog = caseProgress();
      const empty = { solved: false, best_score: 0, attempts: 0, verdict: null };
      const items = ORDER.filter(function (id) { return LIB[id]; }).map(function (id) {
        const item = publicCase(LIB[id]);
        item.progress = prog[id] || Object.assign({}, empty);
        return item;
      });
      return [200, { cases: items, formal: FORMAL, total: items.length }];
    }

    if (parts.length === 2 && parts[1] === "settings") {
      if (method === "GET") return [200, { settings: loadSettings() }];
      if (method !== "POST") throw new ApiError(405, "method_not_allowed", "这个地址只接受 GET 或 POST");
      return [200, { settings: saveSettings(requireBody(body)) }];
    }

    if (parts.length === 3 && parts[1] === "progress" && parts[2] === "reset") {
      if (method !== "POST") throw new ApiError(405, "method_not_allowed", "这一步要用 POST");
      const data = requireBody(body);
      if (!data.confirm) throw new ApiError(400, "need_confirm", "清空进度要把话说清楚：确认一次");
      const removed = Object.keys(sessionsMap()).length;
      STORE.removeItem(KEY_SESSIONS);
      return [200, { removed: removed }];
    }

    if (parts.length === 2 && parts[1] === "sessions") {
      if (method !== "POST") throw new ApiError(405, "method_not_allowed", "这一步要用 POST");
      const data = requireBody(body);
      const c = caseOf(data.case_id);
      const st = newState(c);
      saveSession(st);
      return [201, { session_id: st.session_id, state: publicState(c, st) }];
    }

    if (parts[1] !== "sessions" || parts.length < 3) throw new ApiError(404, "not_found", "没有这个接口");

    const sid = parts[2];
    const rest = parts.slice(3);
    const st = loadSession(sid);
    const c = caseOf(st.case_id);

    if (method === "GET" && !rest.length) return [200, publicState(c, st)];

    if (method === "GET" && rest.length === 1 && rest[0] === "scene") {
      return [200, { scenes: c.scenes.map(function (sc) { return publicScene(sc, st); }) }];
    }

    if (method === "GET" && rest.length === 1 && rest[0] === "contradictions") {
      return [200, { items: contradictions(c, st) }];
    }

    if (method === "GET" && rest.length === 1 && rest[0] === "hints") {
      return [200, hints(c, st)];
    }

    if (method !== "POST") throw new ApiError(405, "method_not_allowed", "这一步要用 POST");
    const data = requireBody(body);

    if (rest.length === 1 && rest[0] === "inspect") {
      const result = inspect(c, st, data.scene_id, data.hotspot_id);
      saveSession(st);
      return [200, result];
    }

    if (rest.length === 1 && rest[0] === "interrogate") {
      const result = interrogate(c, st, data.suspect_id, data.message || "");
      saveSession(st);
      return [200, result];
    }

    if (rest.length === 1 && rest[0] === "board") {
      const board = updateBoard(c, st, data.links, data.marks);
      saveSession(st);
      return [200, { board: board }];
    }

    if (rest.length === 1 && rest[0] === "notes") {
      const note = setNotes(st, data.text);
      saveSession(st);
      return [200, { notes: note }];
    }

    if (rest.length === 1 && rest[0] === "hint") {
      let level = parseInt(data.level, 10);
      if (!isFinite(level)) level = 1;
      level = Math.max(1, Math.min(2, level));
      st.hint_level = Math.max(parseInt(st.hint_level, 10) || 0, level);
      saveSession(st);
      return [200, hints(c, st)];
    }

    if (rest.length === 1 && rest[0] === "submit") {
      if (!data.suspect_id) throw new ApiError(400, "missing_suspect", "还没选人");
      const result = submit(c, st, {
        suspect_id: data.suspect_id,
        evidence_ids: data.evidence_ids || [],
        reasoning_text: data.reasoning_text || "",
      });
      saveSession(st);
      return [200, result];
    }

    throw new ApiError(404, "not_found", "没有这个接口");
  }

  // ---------------- fetch 拦截 ----------------
  function makeRes(status, data) {
    return {
      ok: status >= 200 && status < 300,
      status: status,
      json: function () { return Promise.resolve(data); },
      text: function () { return Promise.resolve(JSON.stringify(data)); },
    };
  }

  function apiPathOf(input) {
    /* 注意：用 file 协议直接打开时，new URL("/api/x", 页面地址) 会解析成 /C:/api/x，
       前缀判断会失效并让请求落到原生 fetch。所以先按字符串截 /api/，URL 只作兜底。 */
    const raw = typeof input === "string" ? input : String((input && input.url) || "");
    const idx = raw.indexOf("/api/");
    if (idx >= 0) return raw.slice(idx);
    try {
      const url = new URL(raw, (typeof location !== "undefined" && location.href) || "http://local/");
      const i2 = url.pathname.indexOf("/api/");
      if (i2 >= 0) return url.pathname.slice(i2);
    } catch (_) { /* 解析失败就当它需要走网络 */ }
    return "";
  }

  function installFetchShim() {
    if (typeof window === "undefined" || typeof window.fetch !== "function") return;
    const native = window.fetch.bind(window);
    window.fetch = function (input, init) {
      const apiPath = apiPathOf(input);
      if (!apiPath) return native(input, init);
      const method = String((init && init.method) || "GET").toUpperCase();
      let body = null;
      if (init && init.body) {
        try { body = JSON.parse(init.body); } catch (_) { body = null; }
      }
      return Promise.resolve()
        .then(function () { return handle(method, apiPath, body); })
        .then(function (pair) { return makeRes(pair[0], pair[1]); })
        .catch(function (err) {
          if (err instanceof ApiError) return makeRes(err.status, { error: { code: err.code, message: err.message } });
          return makeRes(500, { error: { code: "internal_error", message: "网页版本地引擎出错：" + (err && err.message ? err.message : String(err)) } });
        });
    };
  }

  ROOT.WUGANG_ENGINE = { handle: handle, makeRes: makeRes, LIB: LIB, ORDER: ORDER };
  installFetchShim();

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { handle: handle, makeRes: makeRes, LIB: LIB, ORDER: ORDER };
  }
})(typeof window !== "undefined" ? window : globalThis);