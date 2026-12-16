/* Stillwater motion helpers.
 * Thin vanilla-JS wrappers around the official transitions.dev recipes (see motion.css and
 * docs/transitions-recipes/). The recipes own the visuals; this file owns the orchestration:
 *   - every call respects prefers-reduced-motion (state still changes, motion is skipped)
 *   - elements that are not on screen are updated instantly instead of animated
 *   - each element has at most one pending timer, so a newer call replaces an older one
 *     and nothing fires after the state it was meant for is gone
 * Nothing here delays the real action: callers change state first, motion follows.
 */
(() => {
  'use strict';

  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => mq.matches;
  const root = document.documentElement;
  const visible = el => !!el && el.isConnected && el.getClientRects().length > 0;
  const reflow = el => void el.offsetWidth;
  const ms = (name, fallback) => {
    const v = parseFloat(getComputedStyle(root).getPropertyValue(name));
    return Number.isFinite(v) ? v : fallback;
  };

  // One pending timer per element.
  const pending = new WeakMap();
  const cancel = el => {
    const t = pending.get(el);
    if (t) { clearTimeout(t); pending.delete(el); }
  };
  const later = (el, fn, wait) => {
    cancel(el);
    pending.set(el, setTimeout(() => { pending.delete(el); fn(); }, wait));
  };

  // ---- Text states swap: old label lifts out with blur, new one rises in ----
  // `el` is a .t-text-swap. The text changes after the exit phase; the caller's real state has
  // already changed by then.
  function swapText(el, next) {
    next = String(next);
    const target = el._swapTo !== undefined ? el._swapTo : el.textContent;
    if (target === next) return;
    if (reduced() || !visible(el)) {
      cancel(el);
      el._swapTo = undefined;
      el.classList.remove('is-exit', 'is-enter-start');
      el.textContent = next;
      return;
    }
    el._swapTo = next;
    el.classList.add('is-exit');
    later(el, () => {
      el.textContent = next;
      el._swapTo = undefined;
      el.classList.remove('is-exit');
      el.classList.add('is-enter-start');
      reflow(el);
      el.classList.remove('is-enter-start');
    }, ms('--text-swap-dur', 150));
  }
  // Change text with no animation (new screen, first paint).
  function setText(el, text) {
    cancel(el);
    el._swapTo = undefined;
    el.classList.remove('is-exit', 'is-enter-start');
    el.textContent = String(text);
  }

  // ---- Number pop-in: digits re-enter with blur and a small stagger ----
  function setDigits(group, value, animate) {
    const str = String(value);
    group.classList.remove('is-animating');
    group.replaceChildren();
    const chars = [...str];
    chars.forEach((ch, i) => {
      const s = document.createElement('span');
      s.className = 't-digit';
      s.textContent = ch;
      s.setAttribute('aria-hidden', 'true');
      const fromEnd = chars.length - i;
      if (fromEnd === 2) s.dataset.stagger = '1';
      else if (fromEnd === 1) s.dataset.stagger = '2';
      group.appendChild(s);
    });
    // The digits are decorative glyphs; the group carries the readable value.
    group.setAttribute('role', 'img');
    group.setAttribute('aria-label', str);
    if (animate && !reduced() && visible(group)) {
      reflow(group);
      group.classList.add('is-animating');
    }
  }

  // ---- Texts reveal: lines rise in with a stagger, blur clearing ----
  // `box` is a .t-stagger whose children are .t-stagger-line elements.
  function showStagger(box) {
    cancel(box);
    box.classList.remove('is-hiding');
    box.classList.add('is-shown');
  }
  // Fade the current lines out (200ms, no reverse stagger), swap content, reveal the new lines.
  function replaceStagger(box, build) {
    const empty = !box.textContent.trim() && !box.querySelector('svg');
    if (reduced() || !visible(box) || empty) {
      cancel(box);
      box.classList.remove('is-hiding', 'is-reset');
      build(box);
      box.classList.add('is-shown');
      return;
    }
    box.classList.add('is-hiding');
    box.classList.remove('is-shown');
    later(box, () => {
      box.classList.remove('is-hiding');
      build(box);
      reflow(box);
      box.classList.add('is-shown');
    }, 200);
  }
  // Snap the lines back to hidden, then play the entrance again (box must be on screen).
  function replayStagger(box) {
    if (reduced() || !visible(box)) return;
    cancel(box);
    box.classList.add('is-reset');
    box.classList.remove('is-shown', 'is-hiding');
    reflow(box);
    box.classList.remove('is-reset');
    reflow(box);
    box.classList.add('is-shown');
  }

  // ---- Success check: the tick draws itself ----
  function armCheck(check) {
    const path = check.querySelector('path');
    if (path && path.getTotalLength) {
      const len = Math.ceil(path.getTotalLength()) + 1;
      path.style.strokeDasharray = String(len);
      path.style.strokeDashoffset = String(len);
    }
  }
  function playCheck(check) {
    check.setAttribute('data-state', 'out');
    reflow(check);
    check.setAttribute('data-state', 'in');
  }
  function resetCheck(check) { check.setAttribute('data-state', 'out'); }

  // ---- Skeleton loader and reveal ----
  // Wrap = .t-skel with .t-skel-skeleton and .t-skel-content. Content starts inert and hidden
  // from assistive tech; revealing makes it live again.
  function revealSkeleton(wrap) {
    if (!wrap || wrap.classList.contains('is-revealed')) return;
    wrap.classList.add('is-revealed');
    wrap.setAttribute('aria-busy', 'false');
    const content = wrap.querySelector('.t-skel-content');
    if (content) { content.removeAttribute('inert'); content.removeAttribute('aria-hidden'); }
    const sk = wrap.querySelector('.t-skel-skeleton');
    if (sk) later(wrap, () => sk.remove(), (reduced() ? 0 : ms('--reveal-dur', 400)) + 80);
  }

  // ---- Toast open/close: arrives slower, leaves faster (timing lives in the recipe) ----
  const T = { el: null, msg: null };
  function toastEl() {
    if (T.el && T.el.isConnected) return T.el;
    const el = document.createElement('div');
    el.className = 't-toast toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.setAttribute('aria-atomic', 'true');
    const m = document.createElement('span');
    el.appendChild(m);
    document.body.appendChild(el);
    T.el = el; T.msg = m;
    return el;
  }
  function toast(message, hold) {
    const el = toastEl();
    cancel(el);
    T.msg.textContent = message;
    reflow(el);
    el.classList.add('is-open');
    later(el, () => {
      el.classList.remove('is-open');
      // Clear the text once it has faded so a stale message is never read out later.
      later(el, () => { T.msg.textContent = ''; }, ms('--toast-close', 250) + 60);
    }, hold || 3200);
  }

  window.Motion = {
    reduced, visible, ms,
    swapText, setText, setDigits,
    showStagger, replaceStagger, replayStagger,
    armCheck, playCheck, resetCheck,
    revealSkeleton, toast, cancel
  };
})();
