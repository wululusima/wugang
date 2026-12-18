/* 雾港疑案 · 轻量视觉特效
 *
 * 原则：只用 CSS 动画 + class 切换，逐字显示用 requestAnimationFrame 按时间推进，
 * 不引第三方库、不做 canvas 粒子、不在滚动里做布局读写循环 → 低配机器不卡。
 * 关闭特效（settings.effects_enabled=false 或系统 prefers-reduced-motion）时，
 * 所有方法退化为"直接到位"，功能不受影响。
 */
"use strict";

const HarborEffects = (function () {
  let enabled = true;
  const reducedMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const typingJobs = new WeakMap();  // 元素 -> finish()，用于"点一下直接显示完"

  function active() { return enabled && !reducedMotion; }
  function setEnabled(v) { enabled = !!v; }
  function isEnabled() { return active(); }

  function restart(el, cls, ms, cleanup) {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;  // 重置动画，强制重排一次（只发生在按键/事件瞬间）
    el.classList.add(cls);
    if (cleanup) {
      const done = function () {
        el.classList.remove(cls);
        el.removeEventListener("animationend", done);
      };
      el.addEventListener("animationend", done);
      setTimeout(done, ms || 600);  // 兜底：动画事件没触发也要清掉
    }
  }

  function fadeIn(el, ms) {
    if (!el) return;
    el.classList.remove("fx-fade-out");
    if (!active()) { el.classList.remove("fx-fade-in"); return; }
    el.style.setProperty("--fx-ms", (ms || 240) + "ms");
    el.classList.remove("fx-fade-in");
    void el.offsetWidth;
    el.classList.add("fx-fade-in");
  }

  function fadeOut(el, ms, onDone) {
    if (!el) return;
    if (!active()) { if (onDone) onDone(); return; }
    el.style.setProperty("--fx-ms", (ms || 200) + "ms");
    el.classList.add("fx-fade-out");
    setTimeout(function () {
      el.classList.remove("fx-fade-out");
      if (onDone) onDone();
    }, ms || 200);
  }

  function pulse(el) { if (active()) restart(el, "fx-pulse", 700, true); }
  function flash(el) { if (active()) restart(el, "fx-flash", 720, true); }
  function shake(el) { if (active()) restart(el, "fx-shake", 460, true); }
  function highlight(el, ms) {
    if (!active() || !el) return;
    restart(el, "fx-highlight", ms || 1400, true);
  }

  /** 成功/错误提示动画：给 toast 换颜色 + 弹一下。 */
  function toastKind(el, kind) {
    if (!el) return;
    el.classList.remove("is-success", "is-error", "is-warn");
    if (kind) el.classList.add("is-" + kind);
    if (kind === "error") shake(el);
    else if (kind === "success") pulse(el);
  }

  /** 逐字显示纯文本；返回 finish()，调用后立刻补全剩余文字。 */
  function typewrite(el, text, opts) {
    if (!el) return function () {};
    const cfg = opts || {};
    const speed = cfg.speed || 18;            // 毫秒/字
    const existing = typingJobs.get(el);
    if (existing) existing();
    el.textContent = "";
    if (!active() || !speed) {
      el.textContent = text;
      return function () {};
    }
    const value = String(text == null ? "" : text);
    const perTick = Math.max(1, Math.round(16 / Math.max(8, speed)) || 1);
    let index = 0;
    let raf = null;
    const start = performance.now();
    function step(now) {
      const elapsed = now - start;
      const target = Math.min(value.length, Math.floor(elapsed / speed) + 1);
      if (target > index) {
        index = target;
        el.textContent = value.slice(0, index);
        el.scrollTop = el.scrollHeight;
      }
      if (index < value.length) raf = requestAnimationFrame(step);
      else { typingJobs.delete(el); el.classList.remove("fx-typing"); }
    }
    el.classList.add("fx-typing");
    raf = requestAnimationFrame(step);
    const finish = function () {
      if (raf) cancelAnimationFrame(raf);
      raf = null;
      el.textContent = value;
      typingJobs.delete(el);
      el.classList.remove("fx-typing");
    };
    void perTick;
    typingJobs.set(el, finish);
    return finish;
  }

  function finishTyping(el) {
    const job = el && typingJobs.get(el);
    if (job) { job(); return true; }
    return false;
  }

  /** 全局输入反馈：悬停/点击音效与按钮按下态，一处委托，覆盖所有动态生成的控件。 */
  function bindGlobalInput() {
    const CLICKABLE = "button, .case-card, .chip, .hotspot, .card, .tab, .evidence-pick label";
    let lastHover = null;
    document.addEventListener("mouseover", function (e) {
      const el = e.target && e.target.closest ? e.target.closest(CLICKABLE) : null;
      if (!el || el === lastHover) return;
      if (el.disabled || el.classList.contains("disabled")) return;
      lastHover = el;
      HarborAudio.play("hover", { gain: 0.7 });
    });
    document.addEventListener("mouseout", function (e) {
      const el = e.target && e.target.closest ? e.target.closest(CLICKABLE) : null;
      if (el && el === lastHover) lastHover = null;
    });
    document.addEventListener("click", function (e) {
      const el = e.target && e.target.closest ? e.target.closest(CLICKABLE) : null;
      if (!el || el.disabled) return;
      if (el.classList.contains("primary")) HarborAudio.play("confirm");
      else HarborAudio.play("click");
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && e.target && e.target.tagName === "INPUT") HarborAudio.play("click");
    });
  }

  return {
    setEnabled, isEnabled, active,
    fadeIn, fadeOut, pulse, flash, shake, highlight,
    toastKind, typewrite, finishTyping, bindGlobalInput,
  };
})();