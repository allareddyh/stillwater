/* Motion lab wiring.
 * The scripts for 3D tilt, avatar falloff, error shake and input dissolve are the official
 * transitions.dev recipe scripts, copied from docs/transitions-recipes/ (changes are marked
 * "(added)"). The rest use the shared helpers in motion.js. Nothing runs on a timer after leaving the page
 * except the single toast / skeleton timers, which are replaced on every new call.
 */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  $('#rmState').textContent = 'Reduced motion: ' + (Motion.reduced() ? 'on (motion skipped)' : 'off');
  // Run something the first time its block is mostly on screen.
  const once = (el, fn) => {
    if (!('IntersectionObserver' in window)) return fn();
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); fn(); } }, { threshold: 0.4 });
    io.observe(el);
  };

  // ---- 2 Number pop-in ----
  const numG = $('#numG'); let n = 128;
  Motion.setDigits(numG, n, false);
  $('#numPlus').onclick = () => Motion.setDigits(numG, ++n, true);
  $('#numRand').onclick = () => { n = 100 + Math.floor(Math.random() * 900); Motion.setDigits(numG, n, true); };

  // ---- 3 Text states swap ----
  const labels = ['Begin', 'Pause', 'Resume', 'Close']; let li = 0;
  $('#swapBtn').onclick = () => Motion.swapText($('#swapT'), labels[++li % labels.length]);

  // ---- 6 Icon swap ----
  const iconBtn = $('#iconBtn'), iconSw = iconBtn.querySelector('.t-icon-swap');
  iconBtn.onclick = () => {
    const toB = iconSw.dataset.state === 'a';
    iconSw.dataset.state = toB ? 'b' : 'a';
    iconBtn.setAttribute('aria-pressed', String(toB));
    iconBtn.setAttribute('aria-label', toB ? 'Pause' : 'Play');
  };

  // ---- 7 Success check ----
  const ok = $('#okCheck'); Motion.armCheck(ok);
  $('#okBtn').onclick = () => Motion.playCheck(ok);
  once($('#d7'), () => Motion.playCheck(ok));

  // ---- 12 Skeleton loader and reveal (the recipe's own replay: snap back, pulse, reveal) ----
  const skel = $('#skel'), skeleton = skel.querySelector('.t-skel-skeleton'); let skelTimer = 0;
  function skelReplay() {
    clearTimeout(skelTimer);
    skel.classList.add('is-resetting'); skel.classList.remove('is-revealed'); skel.setAttribute('aria-busy', 'true');
    skeleton.classList.remove('is-pulsing'); void skeleton.offsetWidth;
    skel.classList.remove('is-resetting'); skeleton.classList.add('is-pulsing');
    const total = Motion.reduced() ? 0 : Motion.ms('--pulse-dur', 1000) * Motion.ms('--pulse-count', 1);
    skelTimer = setTimeout(() => { skel.classList.add('is-revealed'); skel.setAttribute('aria-busy', 'false'); }, total);
  }
  $('#skelBtn').onclick = skelReplay;
  once($('#d12'), skelReplay);

  // ---- 13 Texts reveal ----
  const rv = $('#rv');
  $('#rvBtn').onclick = () => Motion.replayStagger(rv);
  once($('#d13'), () => Motion.showStagger(rv));
  if (Motion.reduced()) Motion.showStagger(rv);

  // ---- 16 Dropdown menu morph (plus-menu-morph) ----
  const morph = $('#morph'), plus = $('#morphPlus'), menu = morph.querySelector('.t-morph-menu');
  function setOpen(open, focusItem) {
    morph.setAttribute('data-open', String(open));
    plus.setAttribute('aria-expanded', String(open));
    menu.toggleAttribute('inert', !open);
    if (open && focusItem) menu.querySelector('button').focus({ preventScroll: true });
  }
  plus.addEventListener('click', (e) => { e.stopPropagation(); setOpen(true, true); });
  menu.addEventListener('click', (e) => { if (e.target.closest('button')) { setOpen(false); plus.focus({ preventScroll: true }); } });
  document.addEventListener('click', (e) => { if (!morph.contains(e.target)) setOpen(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && morph.getAttribute('data-open') === 'true') { setOpen(false); plus.focus({ preventScroll: true }); }
  });

  // ---- 17 Toast ----
  const msgs = ['Sleep timer set for 30 min', 'Saved to your journal', 'Recorded session unavailable. Using the live voice instead.']; let ti = 0;
  $('#toastBtn').onclick = () => Motion.toast(msgs[ti++ % msgs.length]);

  // ---- 18 Like button ----
  const like = $('#like'); let burstTimer = 0;
  like.onclick = () => {
    const on = like.dataset.liked !== 'true';
    like.dataset.liked = String(on);
    like.setAttribute('aria-pressed', String(on));
    if (!on || Motion.reduced()) return;           // the burst only plays on the way in
    const dots = like.querySelectorAll('.t-like-particles i');
    const dist = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--like-particle-dist')) || 20;
    dots.forEach((d, i) => {
      const a = (i / dots.length) * Math.PI * 2 + (Math.random() - 0.5) * 0.5, r = dist * (0.9 + Math.random() * 0.5);
      d.style.setProperty('--px', (Math.cos(a) * r).toFixed(1) + 'px');
      d.style.setProperty('--py', (Math.sin(a) * r).toFixed(1) + 'px');
      d.style.setProperty('--pdur', (500 + Math.random() * 200).toFixed(0) + 'ms');
      d.style.setProperty('--pdelay', (Math.random() * 60).toFixed(0) + 'ms');
      d.style.setProperty('--p-end-scale', (0.4 + Math.random() * 0.4).toFixed(2));
      d.style.setProperty('--psize', (0.8 + Math.random() * 0.8).toFixed(2));
    });
    like.classList.remove('is-bursting'); void like.offsetWidth; like.classList.add('is-bursting');
    clearTimeout(burstTimer);
    burstTimer = setTimeout(() => like.classList.remove('is-bursting'), 900);
  };

  // ---- 20 Checkbox check ----
  const chk = $('#chk'), chkPath = chk.querySelector('path');
  chk.style.setProperty('--check-len', String(Math.ceil(chkPath.getTotalLength()) + 1));
  const flip = () => chk.setAttribute('aria-checked', String(chk.getAttribute('aria-checked') !== 'true'));
  chk.addEventListener('click', flip);
  $('#chkLbl').addEventListener('click', flip);

  // ---- 1 3D tilt (official recipe script) ----
  (() => {
    // Track the pointer on the OUTER .t-tilt (never transforms) and write
    // rotation + glare position onto the inner card. Works for mouse
    // (hover) and touch / pen (tap-hold-drag) — a touch pointermove only
    // fires while a finger is down, so the press naturally drives the tilt.
    const tilt = document.querySelector(".t-tilt");
    const card = tilt.querySelector(".t-tilt-card");
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");

    const MAX = 14; // peak tilt in degrees at the card edges (raise for a stronger lean)

    function reset() {
      tilt.classList.remove("is-hover");
      card.classList.remove("is-tilting");
      card.style.setProperty("--tilt-rx", "0deg");
      card.style.setProperty("--tilt-ry", "0deg");
    }

    function track(e) {
      if (reduce.matches) return;
      const r = tilt.getBoundingClientRect();
      const px = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      const py = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      tilt.classList.add("is-hover");
      card.classList.add("is-tilting");
      card.style.setProperty("--tilt-ry", ((px - 0.5) * MAX).toFixed(2) + "deg");
      card.style.setProperty("--tilt-rx", ((0.5 - py) * MAX).toFixed(2) + "deg");
      card.style.setProperty("--tilt-gx", (px * 100).toFixed(1) + "%");
      card.style.setProperty("--tilt-gy", (py * 100).toFixed(1) + "%");
    }

    tilt.addEventListener("pointerdown", (e) => {
      // Touch / pen: capture so the drag keeps targeting the card even if
      // the finger drifts past its edge. Pair with touch-action: none on
      // .t-tilt so the drag tilts instead of scrolling the page.
      if (e.pointerType !== "mouse") {
        try { tilt.setPointerCapture(e.pointerId); } catch (_) {}
      }
    });
    tilt.addEventListener("pointermove", track);
    tilt.addEventListener("pointerup", reset);
    tilt.addEventListener("pointercancel", reset);
    tilt.addEventListener("pointerleave", (e) => {
      // Mouse: leaving the card flattens it. Touch already reset on up.
      if (e.pointerType === "mouse") reset();
    });
  })();

  // ---- 8 Avatar group hover (official recipe script) ----
  (() => {
    // Distance-falloff lift with direction-aware easing. The trick
    // is setting transition-timing-function inline BEFORE writing the
    // CSS variables — the browser uses whatever timing-function is
    // current at the moment a transitionable property changes, so this
    // gives us ease-in on the way up and a bouncy spring on the return
    // without two separate transition declarations.
    const root = document.querySelector(".t-avatar-group");
    const avatars = Array.from(root.querySelectorAll(".t-avatar"));
    const cs = getComputedStyle(document.documentElement);
    const num = (name, fb) => {
      const v = parseFloat(cs.getPropertyValue(name));
      return Number.isFinite(v) ? v : fb;
    };
    const ease = (name, fb) =>
      cs.getPropertyValue(name).trim() || fb;

    function setShifts(activeIdx, phase) {
      const lift    = num("--avatar-lift", -4);
      const falloff = num("--avatar-falloff", 0.45);
      const scale   = num("--avatar-scale", 1.05);
      const tf      = phase === "out"
        ? ease("--avatar-ease-out", "cubic-bezier(0.34, 3.85, 0.64, 1)")
        : ease("--avatar-ease-in",  "cubic-bezier(0.22, 1, 0.36, 1)");

      avatars.forEach((el, i) => {
        el.style.transitionTimingFunction = tf;
        if (activeIdx == null) {
          el.style.setProperty("--shift", "0px");
          el.style.setProperty("--scale-active", "1");
          return;
        }
        const d = Math.abs(i - activeIdx);
        el.style.setProperty(
          "--shift",
          (lift * Math.pow(falloff, d)).toFixed(3) + "px"
        );
        el.style.setProperty(
          "--scale-active",
          i === activeIdx ? String(scale) : "1"
        );
      });
    }

    avatars.forEach((el, i) => {
      el.addEventListener("mouseenter", () => setShifts(i, "in"));
    });
    root.addEventListener("mouseleave", () => setShifts(null, "out"));

    // Keyboard focus mirrors hover so the effect is not pointer-only.
    avatars.forEach((el, i) => el.addEventListener("focus", () => setShifts(i, "in")));
    root.addEventListener("focusout", (e) => { if (!root.contains(e.relatedTarget)) setShifts(null, "out"); });
  })();

  // ---- 10 Error state shake (official recipe script) ----
  (() => {
    // Trigger the error state, replay the shake, and schedule the
    // auto-revert. Cancel any in-flight revert so the timer always
    // tracks the latest call.
    const wrap = document.querySelector(".t-input-wrap");
    const input = wrap.querySelector(".t-input");

    const cs = getComputedStyle(document.documentElement);
    const ms = (name, fb) => {
      const v = parseFloat(cs.getPropertyValue(name));
      return Number.isFinite(v) ? v : fb;
    };

    function showError() {
      wrap.classList.add("is-error");
      input.classList.add("is-error");

      // Replay the shake from a clean baseline.
      input.classList.remove("is-shaking");
      void input.offsetWidth; // force reflow
      input.classList.add("is-shaking");

      const shakeMs =
        ms("--shake-dur-a", 80) * 2 +
        ms("--shake-dur-b", 60) * 2;
      setTimeout(() => input.classList.remove("is-shaking"), shakeMs + 20);

      // Auto-revert: hold long enough to read the message, then fade
      // border + message back to neutral via the CSS transitions.
      if (wrap._revertTimer) clearTimeout(wrap._revertTimer);
      const hold = ms("--revert-hold", 3000);
      wrap._revertTimer = setTimeout(() => {
        wrap._revertTimer = null;
        wrap.classList.remove("is-error");
        input.classList.remove("is-error");
        wrap.querySelector("input").setAttribute("aria-invalid", "false"); // (added) keep ARIA in step
      }, shakeMs + hold);
    }

    // Optional but recommended: typing cancels the auto-revert and
    // clears the error so the user isn't shaking at a value they're
    // already correcting.
    const inputEl = wrap.querySelector("input, textarea");
      inputEl?.addEventListener("input", () => {
      if (wrap._revertTimer) {
        clearTimeout(wrap._revertTimer);
        wrap._revertTimer = null;
      }
      wrap.classList.remove("is-error");
      input.classList.remove("is-error");
    });

    // (added) Validate button + ARIA. The error state is shown at once; the shake never delays it.
    const emailIn = wrap.querySelector("input");
    const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
    document.getElementById("errBtn").addEventListener("click", () => {
      if (validEmail(emailIn.value)) { emailIn.setAttribute("aria-invalid", "false"); return; }
      emailIn.setAttribute("aria-invalid", "true");
      showError();
    });
    emailIn.addEventListener("input", () => emailIn.setAttribute("aria-invalid", "false"));
  })();

  // ---- 11 Input clear with dissolve (official recipe script) ----
  (() => {
    // One clear routine per .t-clear. Reads timing/geometry from the
    // CSS variables each call so live tweaks apply without a reload.
    const root = document.documentElement;
    const num = (name, fb) => {
      const v = parseFloat(getComputedStyle(root).getPropertyValue(name));
      return Number.isFinite(v) ? v : fb;
    };
    // Minimal cubic-bezier(x1,y1,x2,y2) sampler so JS easing matches CSS.
    function bezier(str) {
      const m = String(str).match(/cubic-bezier\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\)/);
      if (!m) return (t) => t;
      const [x1, y1, x2, y2] = m.slice(1).map(parseFloat);
      const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
      const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
      return (t) => {
        if (t <= 0) return 0;
        if (t >= 1) return 1;
        let s = t;
        for (let i = 0; i < 8; i++) {
          const dx = ((ax * s + bx) * s + cx) * s - t;
          const d = (3 * ax * s + 2 * bx) * s + cx;
          if (Math.abs(dx) < 1e-6 || d === 0) break;
          s -= dx / d;
        }
        return ((ay * s + by) * s + cy) * s;
      };
    }

    document.querySelectorAll(".t-clear").forEach((wrap) => {
      const input  = wrap.querySelector("input");
      const mirror = wrap.querySelector(".t-clear-mirror");
      const phold  = wrap.querySelector(".t-clear-placeholder");
      const glow   = wrap.querySelector(".t-clear-glow");
      const btn    = wrap.querySelector(".t-clear-btn");
      const canvas = document.createElement("canvas").getContext("2d");
      let clearing = false;

      const sync = () => {
        const has = input.value.length > 0;
        wrap.classList.toggle("has-value", has);
        if (has) mirror.textContent = input.value.replace(/ /g, "\u00a0");
      };

      function buildGlow(text) {
        canvas.font = getComputedStyle(input).font;
        const isDark = root.getAttribute("data-theme") === "dark";
        const rgb = isDark ? "255,255,255" : "0,0,0";
        const w = wrap.clientWidth || 280;
        const padLeft = parseFloat(getComputedStyle(input).paddingLeft) || 12;
        const spread = num("--glow-spread", 1.5);
        const layers = [];
        let x = 0;
        text.split(/(\s+)/).forEach((seg) => {
          const segW = canvas.measureText(seg).width;
          if (seg.trim()) {
            const cx = padLeft + x + segW / 2;
            const hw = Math.max(segW * 0.45, 8) * spread;
            [[0, 0.8, 7, 0.22], [hw * 0.45, 0.55, 8, 0.18],
             [-hw * 0.4, 0.65, 6, 0.16], [hw * 0.15, 0.9, 5, 0.14]]
              .forEach(([dx, rwm, rh, a]) => {
                const lx = (((cx + dx) / w) * 100).toFixed(2);
                layers.push(
                  `radial-gradient(ellipse ${Math.max(hw * rwm, 2).toFixed(1)}px ${rh}px at ${lx}% 100%, rgba(${rgb},${a}), transparent)`
                );
              });
          }
          x += segW;
        });
        return layers.join(", ");
      }

      function clearWithAnimation() {
        if (clearing || !input.value) return;
        // (added) Reduced motion: clear at once, no dissolve.
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
          input.value = ""; sync(); input.focus({ preventScroll: true }); return;
        }
        clearing = true;
        const keepFocus = document.activeElement === input;
        mirror.textContent = input.value.replace(/ /g, "\u00a0");

        const total = num("--clear-dur", 1000);
        const outDur = num("--clear-out-dur", 400);
        const inDur  = num("--clear-in-dur", 400);
        const outFly = num("--clear-out-fly", 12);
        const inFly  = num("--clear-in-fly", 12);
        const blur   = num("--clear-blur", 2);
        const delay  = num("--glow-delay", 50);
        const peakAt = num("--glow-peak-at", 0.15);
        const gOp    = num("--glow-opacity", 0.42);
        const easeOut = bezier(getComputedStyle(root).getPropertyValue("--clear-out-ease"));
        const easeIn  = bezier(getComputedStyle(root).getPropertyValue("--clear-in-ease"));

        input.value = "";
        wrap.classList.remove("has-value");
        wrap.classList.add("is-clearing");
        glow.style.background = buildGlow(mirror.textContent);
        glow.style.opacity = "0";
        phold.style.transform = `translateY(-${inFly}px)`;
        phold.style.opacity = "0.9";
        phold.style.filter = `blur(${blur}px)`;

        const t0 = performance.now();
        (function tick(now) {
          const el = now - t0;
          const eo = easeOut(Math.min(1, el / outDur));
          mirror.style.transform = `translateY(${(eo * outFly).toFixed(1)}px)`;
          mirror.style.opacity = (1 - eo).toFixed(3);
          mirror.style.filter = `blur(${(eo * blur).toFixed(1)}px)`;

          const ei = easeIn(Math.min(1, el / inDur));
          phold.style.transform = `translateY(${(-inFly + ei * inFly).toFixed(1)}px)`;
          phold.style.opacity = (0.9 + ei * 0.1).toFixed(3);
          phold.style.filter = `blur(${(blur - ei * blur).toFixed(1)}px)`;

          let g = 0;
          if (el > delay) {
            const gp = Math.min(1, (el - delay) / Math.max(1, total - delay));
            g = gp < peakAt ? gp / peakAt : 1 - (gp - peakAt) / (1 - peakAt);
          }
          glow.style.opacity = (g * gOp).toFixed(3);

          if (el < total) {
            requestAnimationFrame(tick);
          } else {
            wrap.classList.remove("is-clearing");
            [mirror, phold].forEach((el) => (el.style.cssText = ""));
            mirror.textContent = "";
            glow.style.opacity = "0";
            glow.style.background = "";
            clearing = false;
            if (keepFocus) requestAnimationFrame(() => input.focus({ preventScroll: true }));
          }
        })(performance.now());
      }

      const keep = (e) => { if (document.activeElement === input) e.preventDefault(); };
      btn.addEventListener("pointerdown", keep);
      btn.addEventListener("mousedown", keep);
      btn.addEventListener("click", clearWithAnimation);
      input.addEventListener("input", sync);
      sync();
    });

    // (added) Refill button so the dissolve can be replayed.
    document.getElementById("clrReset").addEventListener("click", () => {
      const i = document.querySelector(".t-clear input");
      i.value = "slow breathing for sleep";
      i.dispatchEvent(new Event("input"));
    });
  })();
})();
