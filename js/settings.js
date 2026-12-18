/* 雾港疑案 · 用户设置（音效/音量/特效/教程标记）
 *
 * 与后端 /api/settings 同步，落到用户目录 settings.json（%LOCALAPPDATA%\WugangMystery），
 * 不写浏览器 localStorage，也不写临时目录——换浏览器、换端口都读同一份。
 * 设计：本地先改、后台防抖保存；接口失败只影响持久化，不影响本次游玩。
 */
"use strict";

const HarborSettings = (function () {
  const DEFAULTS = {
    audio_enabled: true,
    volume: 0.6,
    effects_enabled: true,
    tutorial_seen: false,
    tutorial_version: 2,
    tutorial_case_done: false,
  };
  let state = Object.assign({}, DEFAULTS);
  const listeners = [];
  let saveTimer = null;
  let saving = null;

  function notify() {
    listeners.forEach((fn) => {
      try { fn(state); } catch (_) { /* 订阅方异常不影响设置 */ }
    });
  }

  function merge(patch) {
    const next = Object.assign({}, state);
    if (patch && typeof patch === "object") {
      if ("audio_enabled" in patch) next.audio_enabled = !!patch.audio_enabled;
      if ("effects_enabled" in patch) next.effects_enabled = !!patch.effects_enabled;
      if ("tutorial_seen" in patch) next.tutorial_seen = !!patch.tutorial_seen;
      if ("tutorial_version" in patch) next.tutorial_version = Math.max(0, parseInt(patch.tutorial_version, 10) || 0);
      if ("tutorial_case_done" in patch) next.tutorial_case_done = !!patch.tutorial_case_done;
      if ("volume" in patch) {
        const v = Number(patch.volume);
        if (isFinite(v)) next.volume = Math.min(1, Math.max(0, v));
      }
    }
    state = next;
    notify();
    return state;
  }

  async function flush() {
    clearingTimer();
    saving = fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state),
    }).catch(function () { return null; });
    const res = await saving;
    if (res) {
      try {
        const data = await res.json();
        if (data && data.settings) merge(data.settings);  // 以服务端归一化结果为准
      } catch (_) { /* 忽略 */ }
    }
    return state;
  }

  function clearingTimer() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  }

  async function load() {
    try {
      const res = await fetch("/api/settings", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (data && data.settings) merge(data.settings);
      }
    } catch (_) {
      /* 后端不可用：用默认值，不影响游戏主流程 */
    }
    return state;
  }

  function patch(patchObj) {
    merge(patchObj);
    clearingTimer();
    saveTimer = setTimeout(flush, 260);  // 拖动音量条时合并写入
    return state;
  }

  function get() { return Object.assign({}, state); }

  function onChange(fn) {
    if (typeof fn === "function") listeners.push(fn);
  }

  return { DEFAULTS, load, get, patch, flush, onChange };
})();