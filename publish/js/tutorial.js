/* 雾港疑案 · 新手引导
 *
 * 锁交互：教程打开期间，除 #tutCard 内的按钮外，页面一律不响应
 *   ① body.tut-lock 把 #start/#game/顶栏/弹窗设成 pointer-events: none；
 *   ② 捕获阶段拦住 pointerdown/mousedown/click/wheel/touchstart/contextmenu；
 *   ③ 键盘只放行 Tab 在卡片内循环、←/→ 翻步、Esc 跳过，其余拦掉；
 *   ④ focusin 把焦点锁回卡片。
 * 这样遮罩不穿透、点击不改视图；关闭或走完立即移除，交互全部恢复。
 *
 * 推进只靠框内按钮：开局步骤把“开始第一课”做成框内按钮，点击后调注入的 startCase
 * 直接进入新手案件，不需要用户去点框外的案件卡。
 *
 * 高亮框只做提示（pointer-events: none），不承担点击。
 */
"use strict";

const HarborTutorial = (function () {
  const VERSION = 2;

  const STEPS = [
    {
      view: "start", anchor: ".start-inner h1", place: "bottom",
      title: "雾港的第一夜",
      text: "你是市局临时请来的调查员。案卷排了一整排，先走一遍流程，再挑难的。",
    },
    {
      view: "start", anchor: "#caseList", place: "top",
      title: "卷宗都在这",
      text: "正式案件按难度排着：入门、普通、困难、烧脑。最前面那件小事是给新手的，先拿它练手。",
    },
    {
      view: "start", anchor: "#caseList", place: "top",
      action: "startCase", caseId: "case_00_tutorial",
      nextLabel: "开始第一课",
      title: "第一课 · 三号库的雨夜",
      text: "门卫室的铁皮箱被撬，钱没少，少了一页单据。这案子不难，够你把流程摸一遍。",
    },
    {
      view: "game", anchor: "#sceneTabs", place: "bottom",
      title: "先看现场",
      text: "左边是现场。切页签换地方，每一处都能点开看看——看见什么，就记什么。",
    },
    {
      view: "game", anchor: "#suspectChips", place: "bottom",
      title: "再问人",
      text: "中间是当事人，点名字换人。名字底下那条是信任度：客气点会涨，逼太紧会掉。",
    },
    {
      view: "game", anchor: "#askForm", place: "top",
      title: "怎么问",
      text: "把话打在框里，问时间、问地点、问东西。戳到矛盾，那一句会红。",
    },
    {
      view: "game", anchor: "#board", place: "top",
      title: "把东西摆上板",
      text: "右边的卡片是你问出来的东西。拖两张靠在一起能连线，点一下能标「可信」或「存疑」。",
    },
    {
      view: "game", anchor: "#btnSubmit", place: "bottom",
      title: "结案",
      text: "想清楚了就结案：选人、勾依据、把话说完整。分怎么给，看你拿出的东西够不够。",
    },
    {
      view: "game", anchor: "#btnSettings", place: "bottom",
      title: "声音和特效",
      text: "右上角齿轮。嫌吵就关声音，机器旧就关特效，教程也能从这儿再看一遍。",
    },
    {
      view: "game", anchor: "#btnCase", place: "bottom",
      title: "换个案子",
      text: "案子办完或办不下去，点这里回卷宗。旧局存档一直留着。",
    },
  ];

  let root = null;
  let hole = null;
  let card = null;
  let index = 0;
  let opened = false;
  let busy = false;
  let startCaseFn = null;
  const els = {};

  function build() {
    if (root) return;
    root = document.createElement("div");
    root.id = "tutRoot";
    root.className = "tut-root hidden";
    root.innerHTML = [
      '<div class="tut-hole" id="tutHole"></div>',
      '<div class="tut-card" id="tutCard" role="dialog" aria-modal="true" aria-label="新手引导">',
      '  <div class="tut-head"><span class="tut-step" id="tutStep"></span><b id="tutTitle"></b></div>',
      '  <p class="tut-text" id="tutText"></p>',
      '  <div class="tut-actions">',
      '    <button type="button" class="ghost" id="tutSkip">跳过这次</button>',
      '    <button type="button" class="ghost" id="tutNever">不再提示</button>',
      '    <span class="tut-spacer"></span>',
      '    <button type="button" id="tutPrev">上一步</button>',
      '    <button type="button" class="primary" id="tutNext">下一步</button>',
      "  </div>",
      "</div>",
    ].join("");
    document.body.appendChild(root);
    hole = root.querySelector("#tutHole");
    card = root.querySelector("#tutCard");
    els.step = root.querySelector("#tutStep");
    els.title = root.querySelector("#tutTitle");
    els.text = root.querySelector("#tutText");
    els.prev = root.querySelector("#tutPrev");
    els.next = root.querySelector("#tutNext");
    els.skip = root.querySelector("#tutSkip");
    els.never = root.querySelector("#tutNever");

    els.prev.addEventListener("click", function () { prev(); });
    els.next.addEventListener("click", function () { next(); });
    els.skip.addEventListener("click", function () { close({ skipped: true }); });
    els.never.addEventListener("click", function () { close({ skipped: true, never: true }); });

    window.addEventListener("resize", layout);
    window.addEventListener("scroll", layout, true);

    /* ---- 锁交互：捕获阶段拦掉卡片外的一切输入 ---- */
    ["pointerdown", "mousedown", "click", "dblclick", "contextmenu", "wheel", "touchstart"].forEach(function (type) {
      document.addEventListener(type, guardPointer, true);
    });
    document.addEventListener("keydown", guardKeys, true);
    document.addEventListener("focusin", guardFocus, true);
  }

  function insideCard(node) {
    return !!(node && node.closest && node.closest("#tutCard"));
  }

  function guardPointer(e) {
    if (!opened || insideCard(e.target)) return;
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
  }

  function guardKeys(e) {
    if (!opened) return;
    if (e.key === "Escape") { e.preventDefault(); close({ skipped: true }); return; }
    if (e.key === "ArrowRight") { e.preventDefault(); next(); return; }
    if (e.key === "ArrowLeft") { e.preventDefault(); prev(); return; }
    if (e.key === "Tab") {
      if (!insideCard(e.target)) { e.preventDefault(); els.next.focus(); }
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      if (!insideCard(e.target)) e.preventDefault();
      return;
    }
  }

  function guardFocus(e) {
    if (!opened) return;
    if (!insideCard(e.target)) {
      try { e.target.blur(); } catch (_) { /* 忽略 */ }
      els.next.focus();
    }
  }

  function lock(on) {
    opened = on;
    document.body.classList.toggle("tut-on", on);
    document.body.classList.toggle("tut-lock", on);
    if (on) {
      root.classList.remove("hidden");
      setTimeout(function () { try { els.next.focus(); } catch (_) { /* 忽略 */ } }, 30);
    } else {
      root.classList.add("hidden");
    }
  }

  function currentStep() { return STEPS[index]; }

  function render() {
    build();
    const step = currentStep();
    const last = index >= STEPS.length - 1;
    els.step.textContent = (index + 1) + " / " + STEPS.length;
    els.title.textContent = step.title;
    els.prev.disabled = index === 0;
    els.next.disabled = false;
    els.next.textContent = last ? "完成" : (step.nextLabel || "下一步");
    els.text.textContent = step.text;
    layout();
  }

  function layout() {
    if (!opened || !card) return;
    const step = currentStep();
    const anchor = step.anchor ? document.querySelector(step.anchor) : null;
    const visible = anchor && anchor.offsetParent !== null && anchor.getClientRects().length > 0;
    if (!visible) {
      hole.classList.add("hidden");
      card.style.left = "50%";
      card.style.top = "50%";
      card.style.transform = "translate(-50%, -50%)";
      return;
    }
    card.style.transform = "none";
    const r = anchor.getBoundingClientRect();
    const pad = 6;
    const holeTop = Math.max(0, r.top - pad);
    const holeLeft = Math.max(0, r.left - pad);
    const holeW = Math.min(window.innerWidth - holeLeft, r.width + pad * 2);
    const holeH = Math.min(window.innerHeight - holeTop, r.height + pad * 2);
    hole.classList.remove("hidden");
    hole.style.top = holeTop + "px";
    hole.style.left = holeLeft + "px";
    hole.style.width = holeW + "px";
    hole.style.height = holeH + "px";

    const cardW = card.offsetWidth || 380;
    const cardH = card.offsetHeight || 200;
    const gap = 14;
    let top;
    if (step.place === "top") {
      top = holeTop - cardH - gap;
      if (top < 12) top = holeTop + holeH + gap;
    } else {
      top = holeTop + holeH + gap;
      if (top + cardH > window.innerHeight - 12) top = holeTop - cardH - gap;
    }
    top = Math.min(Math.max(12, top), Math.max(12, window.innerHeight - cardH - 12));
    let left = holeLeft + holeW / 2 - cardW / 2;
    left = Math.min(Math.max(12, left), Math.max(12, window.innerWidth - cardW - 12));
    card.style.top = top + "px";
    card.style.left = left + "px";
  }

  function go(next) {
    if (!opened) return;
    if (next >= STEPS.length) { close({}); return; }
    if (next < 0) next = 0;
    index = next;
    HarborAudio.play("tutorial");
    render();
  }

  function next() {
    if (!opened || busy) return;
    const step = currentStep();
    if (step.action === "startCase" && startCaseFn) {
      busy = true;
      els.next.disabled = true;
      els.next.textContent = "正在进入…";
      Promise.resolve(startCaseFn(step.caseId)).then(function (ok) {
        busy = false;
        els.next.disabled = false;
        if (ok) go(index + 1);
        else {
          els.next.textContent = "再试一次";
          els.text.textContent = "这一课没开起来。稍等一下，再点一次试试。";
        }
      });
      return;
    }
    go(index + 1);
  }

  function prev() {
    if (!opened || busy) return;
    if (index === 0) return;
    go(index - 1);
  }

  function close(opts) {
    if (!opened) return;
    const cfg = opts || {};
    const skipped = !!cfg.skipped;
    const never = !!cfg.never;
    lock(false);
    if (!skipped || never) {
      HarborSettings.patch({ tutorial_seen: true, tutorial_version: VERSION });
    }
    HarborAudio.play(skipped ? "cancel" : "confirm");
  }

  /** 已在游戏里时从游戏内第一步开始；否则从卷宗页开始。 */
  function firstStep() {
    const game = document.querySelector("#game");
    const inGame = game && !game.classList.contains("hidden");
    if (!inGame) return 0;
    const idx = STEPS.findIndex(function (s) { return s.view === "game"; });
    return idx < 0 ? 0 : idx;
  }

  function open(opts) {
    build();
    index = firstStep();
    lock(true);
    HarborAudio.play("tutorial");
    render();
  }

  function replay() { open({ replay: true }); }

  function onGameStarted() {
    if (!opened) return;
    if (currentStep().view === "game") render();
  }

  function shouldAutoOpen(settings) {
    return !settings.tutorial_seen || (settings.tutorial_version || 0) < VERSION;
  }

  function init(opts) {
    build();
    if (opts && typeof opts.startCase === "function") startCaseFn = opts.startCase;
  }

  return { init, open, replay, close, onGameStarted, shouldAutoOpen, VERSION, STEPS };
})();