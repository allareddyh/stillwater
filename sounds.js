// Stillwater audio engine. Everything is generated with the Web Audio API, so there are no
// audio files to license or download: noise beds, slow-evolving ambient music and breathing tones.
//
// iOS note: output is routed through a MediaStream into a hidden <audio> element so Safari
// treats it as media playback. That is what lets sound keep going with the screen locked.
(function (global) {
  'use strict';

  const CATALOG = [
    { id: 'rain',  name: 'Rain',       icon: '🌧️' },
    { id: 'ocean', name: 'Ocean',      icon: '🌊' },
    { id: 'wind',  name: 'Wind',       icon: '🍃' },
    { id: 'brown', name: 'Deep hum',   icon: '🌑' },
    { id: 'fan',   name: 'Fan',        icon: '🌀' },
    { id: 'music', name: 'Calm music', icon: '🎵' },
  ];
  const SCALE = { rain: 0.9, ocean: 1.0, wind: 0.8, brown: 0.9, fan: 0.8, music: 1.2 };

  // Chord loop in D major: Dmaj9 -> Bm9 -> Gmaj7 -> Asus. MIDI note numbers.
  const CHORDS = [
    [50, 57, 61, 64, 66],
    [47, 54, 57, 62, 64],
    [43, 50, 54, 59, 62],
    [45, 52, 59, 62, 64],
  ];
  const BELLS = [74, 76, 78, 81, 83, 86]; // D major pentatonic, high register

  let ctx = null, master = null, comp = null, reverb = null, outEl = null;
  const layers = {};
  const noiseCache = {};
  let timerMin = 0, timerEnd = 0, timerHandle = null;

  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

  // ---------- setup ----------
  function init() {
    if (ctx) { ensure(); return; }
    const AC = global.AudioContext || global.webkitAudioContext;
    ctx = new AC();
    master = ctx.createGain();
    comp = ctx.createDynamicsCompressor();
    master.connect(comp);

    reverb = ctx.createConvolver();
    reverb.buffer = impulse(4, 3);
    const rg = ctx.createGain(); rg.gain.value = 0.55;
    reverb.connect(rg); rg.connect(master);

    outEl = document.getElementById('out');
    try {
      const dest = ctx.createMediaStreamDestination();
      comp.connect(dest);
      outEl.srcObject = dest.stream;
      const p = outEl.play();
      if (p && p.catch) p.catch(() => { try { comp.disconnect(dest); } catch (e) {} comp.connect(ctx.destination); });
    } catch (e) {
      comp.connect(ctx.destination);
    }
    ensure();
  }

  function ensure() {
    if (!ctx) return;
    if (ctx.state !== 'running') ctx.resume();
    if (outEl && outEl.srcObject && outEl.paused) outEl.play().catch(() => {});
  }

  function impulse(sec, decay) {
    const n = Math.floor(ctx.sampleRate * sec);
    const b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay);
    }
    return b;
  }

  // ---------- noise ----------
  function noiseBuffer(kind) {
    if (noiseCache[kind]) return noiseCache[kind];
    const sr = ctx.sampleRate, secs = 10, n = sr * secs, xf = Math.floor(sr * 0.75);
    const buf = ctx.createBuffer(2, n, sr);
    for (let c = 0; c < 2; c++) {
      const g = new Float32Array(n + xf);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
      for (let i = 0; i < g.length; i++) {
        const w = Math.random() * 2 - 1;
        if (kind === 'white') g[i] = w;
        else if (kind === 'pink') {
          b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
          b2 = 0.96900 * b2 + w * 0.1538520; b3 = 0.86650 * b3 + w * 0.3104856;
          b4 = 0.55000 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.0168980;
          g[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
          b6 = w * 0.115926;
        } else { last = (last + 0.02 * w) / 1.02; g[i] = last * 3.5; } // brown
      }
      // equal-power crossfade of the tail into the head so the loop has no seam
      const d = buf.getChannelData(c);
      for (let i = 0; i < n; i++) {
        if (i < xf) { const t = i / xf; d[i] = g[i] * Math.sin(t * Math.PI / 2) + g[n + i] * Math.cos(t * Math.PI / 2); }
        else d[i] = g[i];
      }
    }
    return (noiseCache[kind] = buf);
  }

  // ---------- layers ----------
  function buildLayer(id) {
    const out = ctx.createGain(); out.gain.value = 0; out.connect(master);
    const srcs = [];
    const noise = kind => {
      const s = ctx.createBufferSource(); s.buffer = noiseBuffer(kind); s.loop = true;
      s.start(0, Math.random() * 8); srcs.push(s); return s;
    };
    const lfo = (freq, depth, target) => {
      const o = ctx.createOscillator(); o.frequency.value = freq;
      const g = ctx.createGain(); g.gain.value = depth;
      o.connect(g); g.connect(target); o.start(); srcs.push(o);
    };
    const filt = (type, freq, q) => {
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; if (q) f.Q.value = q; return f;
    };

    if (id === 'rain') {
      const hp = filt('highpass', 500), lp = filt('lowpass', 8000);
      noise('pink').connect(hp); hp.connect(lp); lp.connect(out);
      const patter = filt('highpass', 4500), pg = ctx.createGain(); pg.gain.value = 0.05;
      noise('white').connect(patter); patter.connect(pg); pg.connect(out);
    } else if (id === 'ocean') {
      const lp = filt('lowpass', 500), swell = ctx.createGain(); swell.gain.value = 0.55;
      lfo(0.09, 300, lp.frequency); lfo(0.09, 0.4, swell.gain);
      noise('brown').connect(lp); lp.connect(swell); swell.connect(out);
      const hiss = filt('highpass', 2000), hg = ctx.createGain(); hg.gain.value = 0.03;
      lfo(0.09, 0.03, hg.gain);
      noise('pink').connect(hiss); hiss.connect(hg); hg.connect(out);
    } else if (id === 'wind') {
      const bp = filt('bandpass', 500, 1.2), gust = ctx.createGain(); gust.gain.value = 0.6;
      lfo(0.06, 250, bp.frequency); lfo(0.13, 0.4, gust.gain);
      noise('pink').connect(bp); bp.connect(gust); gust.connect(out);
    } else if (id === 'brown') {
      const lp = filt('lowpass', 700), g = ctx.createGain(); g.gain.value = 1.2;
      noise('brown').connect(lp); lp.connect(g); g.connect(out);
    } else if (id === 'fan') {
      const lp = filt('lowpass', 2200), pk = filt('peaking', 120, 1); pk.gain.value = 6;
      noise('pink').connect(lp); lp.connect(pk); pk.connect(out);
    }
    return { out, stop() { srcs.forEach(s => { try { s.stop(); } catch (e) {} }); try { out.disconnect(); } catch (e) {} } };
  }

  function buildMusic() {
    const out = ctx.createGain(); out.gain.value = 0; out.connect(master);
    const send = ctx.createGain(); send.gain.value = 0.8; send.connect(reverb);
    let next = ctx.currentTime + 0.2, idx = 0, alive = true;

    function chord(notes, t) {
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1500;
      lp.connect(out); lp.connect(send);
      notes.forEach((m, i) => {
        const peak = i < 2 ? 0.05 : 0.03;
        [-5, 5].forEach(det => {
          const o = ctx.createOscillator(); o.type = i < 2 ? 'sine' : 'triangle';
          o.frequency.value = mtof(m); o.detune.value = det;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(peak, t + 5);
          g.gain.setValueAtTime(peak, t + 10);
          g.gain.linearRampToValueAtTime(0.0001, t + 20);
          o.connect(g); g.connect(lp); o.start(t); o.stop(t + 20.5);
        });
      });
      // a few sparse bell notes over the chord
      let tt = t + 2 + Math.random() * 3;
      while (tt < t + 14) {
        const o = ctx.createOscillator(); o.type = 'sine';
        o.frequency.value = mtof(BELLS[Math.floor(Math.random() * BELLS.length)]);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, tt);
        g.gain.exponentialRampToValueAtTime(0.03, tt + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, tt + 5);
        o.connect(g); g.connect(out); g.connect(send); o.start(tt); o.stop(tt + 5.2);
        tt += 3 + Math.random() * 5;
      }
    }
    function tick() {
      if (!alive) return;
      while (next < ctx.currentTime + 25) { chord(CHORDS[idx % CHORDS.length], next); next += 16; idx++; }
    }
    tick();
    const handle = setInterval(tick, 1500);
    return { out, stop() { alive = false; clearInterval(handle); try { out.disconnect(); } catch (e) {} } };
  }

  function setVolInternal(L, v) {
    L.vol = v;
    L.out.gain.setTargetAtTime(v * v * L.scale, ctx.currentTime, 0.15);
  }
  const anyOn = () => Object.values(layers).some(l => l.on);

  // ---------- public API ----------
  const Engine = {
    catalog: CATALOG,
    init,
    isOn: id => !!(layers[id] && layers[id].on),
    anyOn,
    getVol: id => (layers[id] ? layers[id].vol : 0),

    setLayer(id, on, vol) {
      init();
      if (vol == null) vol = 0.6;
      if (on) {
        if (layers[id] && layers[id].on) { setVolInternal(layers[id], vol); return; }
        const L = id === 'music' ? buildMusic() : buildLayer(id);
        L.on = true; L.scale = SCALE[id] || 1; layers[id] = L;
        setVolInternal(L, vol);
        if (timerMin && !timerEnd) armTimer();
      } else if (layers[id] && layers[id].on) {
        const L = layers[id]; L.on = false;
        L.out.gain.setTargetAtTime(0, ctx.currentTime, 0.3);
        setTimeout(() => { if (!L.on) L.stop(); }, 1800);
        setTimeout(() => { if (!anyOn() && outEl) outEl.pause(); }, 2200);
      }
    },

    setVolume(id, v) { if (layers[id] && layers[id].on) setVolInternal(layers[id], v); },

    stopAll() {
      CATALOG.forEach(c => Engine.setLayer(c.id, false));
      timerEnd = 0; clearTimeout(timerHandle);
      if (ctx) { // undo any scheduled sleep-timer fade so the next play starts at full level
        master.gain.cancelScheduledValues(ctx.currentTime);
        master.gain.setTargetAtTime(1, ctx.currentTime + 2, 0.2);
      }
    },

    // Breathing guide tone: a soft glide between two pitches.
    tone(f0, f1, dur, vol) {
      init(); ensure();
      const t = ctx.currentTime, v = vol || 0.05;
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f1, t + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(v, t + Math.min(1.2, dur * 0.3));
      g.gain.linearRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(master); g.connect(reverb); o.start(t); o.stop(t + dur + 0.1);
    },

    // Sleep timer. Minutes of 0 means off. Counting begins when sound is playing.
    setTimer(min) {
      timerMin = min; timerEnd = 0; clearTimeout(timerHandle);
      if (ctx) {
        master.gain.cancelScheduledValues(ctx.currentTime);
        master.gain.setTargetAtTime(1, ctx.currentTime, 0.2);
        if (min && anyOn()) armTimer();
      }
    },
    timerLeft() { return ctx && timerEnd ? Math.max(0, timerEnd - ctx.currentTime) : 0; },
    onTimerEnd: null,

    suspend() { if (ctx) ctx.suspend(); },
    resume() { ensure(); },
  };

  function armTimer() {
    const t0 = ctx.currentTime;
    timerEnd = t0 + timerMin * 60;
    const fade = Math.min(40, timerMin * 30);
    master.gain.cancelScheduledValues(t0);
    master.gain.setValueAtTime(1, Math.max(t0, timerEnd - fade));
    master.gain.linearRampToValueAtTime(0.0001, timerEnd);
    clearTimeout(timerHandle);
    timerHandle = setTimeout(endTimer, timerMin * 60000 + 300);
  }
  function endTimer() {
    if (!timerEnd) return;
    timerEnd = 0;
    Engine.stopAll();
    setTimeout(() => { if (ctx) { master.gain.cancelScheduledValues(ctx.currentTime); master.gain.setValueAtTime(1, ctx.currentTime); } }, 2500);
    if (Engine.onTimerEnd) Engine.onTimerEnd();
  }
  // timers can be throttled while the screen is off; re-check when the app wakes
  document.addEventListener('visibilitychange', () => {
    if (ctx && timerEnd && ctx.currentTime >= timerEnd) endTimer();
  });

  global.Engine = Engine;
})(window);
