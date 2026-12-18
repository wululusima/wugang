/* 雾港疑案 · 音频管理
 *
 * 统一封装：play(name) / stopAll() / setVolume() / setMuted() / setEnabled()
 * 资源用相对路径 audio/*.wav，页面由 server/main.py 从 web/ 目录提供；
 * exe 运行时同样从 _MEIPASS/web/audio 下发，不依赖任何源码绝对路径。
 *
 * 容错基调：所有音频操作都可能失败（无声音设备、音频缺失、浏览器未解锁自动播放、
 * 企业策略禁用音频），失败一律静默——返回 false，绝不抛出、不阻断游戏。
 */
"use strict";

const HarborAudio = (function () {
  const SOUNDS = {
    hover: "audio/hover.wav",
    click: "audio/click.wav",
    confirm: "audio/confirm.wav",
    cancel: "audio/cancel.wav",
    success: "audio/success.wav",
    fail: "audio/fail.wav",
    warn: "audio/warn.wav",
    tick: "audio/tick.wav",
    scene: "audio/scene.wav",
    tutorial: "audio/tutorial.wav",
  };
  const COPIES = 2;                 // 每个音效两个副本，快速连点时不会互相打断
  const HOVER_GAP = 70;             // 悬停音最小间隔（毫秒），避免刷屏
  const state = { enabled: true, volume: 0.6, muted: false, supported: true, unlocked: false };
  const pool = new Map();
  let lastHoverAt = 0;
  let rotation = 0;

  function clamp01(v) {
    const n = Number(v);
    return isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.6;
  }

  function build() {
    try {
      if (typeof Audio === "undefined") { state.supported = false; return; }
      Object.keys(SOUNDS).forEach(function (name) {
        const list = [];
        for (let i = 0; i < COPIES; i += 1) {
          try {
            const audio = new Audio(SOUNDS[name]);
            audio.preload = "auto";
            audio.volume = 0;  // 解锁前保持静音，避免被浏览器策略打断
            audio.addEventListener("error", function () { /* 单个文件缺失：忽略即可 */ });
            list.push(audio);
          } catch (_) { /* 构造失败，放弃这个副本 */ }
        }
        if (list.length) pool.set(name, list);
      });
    } catch (_) {
      state.supported = false;  // 极端情况（音频被策略禁用）整体降级
    }
  }

  function unlock() {
    if (state.unlocked) return;
    state.unlocked = true;
    apply();
  }

  function apply() {
    pool.forEach(function (list) {
      list.forEach(function (audio) {
        try { audio.volume = state.unlocked ? effectiveVolume() : 0; } catch (_) { /* 忽略 */ }
      });
    });
  }

  function effectiveVolume() {
    if (!state.enabled || state.muted) return 0;
    return clamp01(state.volume);
  }

  /** 播放音效；返回是否真的发起播放（供调试与单测判断）。 */
  function play(name, opts) {
    const cfg = opts || {};
    if (!state.supported || !state.enabled || state.muted) return false;
    const list = pool.get(name);
    if (!list || !list.length) return false;
    const now = Date.now();
    if (name === "hover") {
      if (now - lastHoverAt < HOVER_GAP) return false;
      lastHoverAt = now;
    }
    const audio = list[rotation++ % list.length];
    try {
      audio.volume = clamp01(effectiveVolume() * (cfg.gain == null ? 1 : cfg.gain));
      audio.currentTime = 0;
      const p = audio.play();
      if (p && typeof p.catch === "function") p.catch(function () { /* 无设备/被拦截：静默 */ });
      return true;
    } catch (_) {
      return false;  // 无声音设备时 play() 可能同步抛错
    }
  }

  function stopAll() {
    pool.forEach(function (list) {
      list.forEach(function (audio) {
        try { audio.pause(); audio.currentTime = 0; } catch (_) { /* 忽略 */ }
      });
    });
  }

  function setVolume(v) { state.volume = clamp01(v); apply(); }
  function setMuted(v) { state.muted = !!v; apply(); }
  function setEnabled(v) { state.enabled = !!v; apply(); }
  function getState() { return Object.assign({}, state, { poolSize: pool.size }); }

  /** 应用 HarborSettings 的 {audio_enabled, volume}。 */
  function applySettings(settings) {
    if (!settings) return;
    state.enabled = settings.audio_enabled !== false;
    state.volume = clamp01(settings.volume == null ? state.volume : settings.volume);
    apply();
  }

  build();
  ["pointerdown", "keydown"].forEach(function (evt) {
    window.addEventListener(evt, unlock, { once: true, passive: true });
  });

  return { play, stopAll, setVolume, setMuted, setEnabled, applySettings, getState, unlock, SOUNDS };
})();