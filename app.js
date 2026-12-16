(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];

  // ---------- storage ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };
  const settings = Object.assign(
    { music: true, voice: '', pace: 1, mix: {}, last: ['rain', 'music'], bTone: true, bMusic: false, bPattern: 'box', bMin: 3, timer: 0 },
    store.get('sw.settings', {})
  );
  const save = () => store.set('sw.settings', settings);

  // ---------- practice log + streak ----------
  const pad = n => String(n).padStart(2, '0');
  const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  function logPractice(mins, kind, id) {
    const log = store.get('sw.log', []);
    log.push({ d: dayKey(new Date()), m: Math.round(mins), k: kind, i: id || '' });
    store.set('sw.log', log.slice(-2000));
    renderStreak();
    if (kind === 'session') renderToday();
  }
  const completedIds = () => new Set(store.get('sw.log', []).filter(x => x.i).map(x => x.i));
  function streak() {
    const days = new Set(store.get('sw.log', []).map(x => x.d));
    const d = new Date();
    if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1);
    let n = 0;
    while (days.has(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }
  // Streak number pops in when it changes. If it changes while the session screen covers the Today
  // tab, the pop is held back and played when that screen closes, so it is actually seen.
  let shownStreak = null, streakPending = false;
  const renderStreak = () => {
    const n = String(streak());
    if (n === shownStreak) return;
    const first = shownStreak === null;
    const covered = !$('#player').classList.contains('hidden');
    shownStreak = n;
    if (covered && !first) streakPending = true;
    Motion.setDigits($('#streakNum'), n, !first && !covered);
  };

  // ---------- screen wake lock (keeps the screen on during sessions) ----------
  let wl = null;
  async function lock() { try { if (navigator.wakeLock) wl = await navigator.wakeLock.request('screen'); } catch (e) {} }
  function unlock() { if (wl) { wl.release().catch(() => {}); wl = null; } }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (P.running || B.on)) lock();
  });

  // ---------- lock-screen controls ----------
  function setMedia(title) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title, artist: 'Stillwater' });
      navigator.mediaSession.setActionHandler('pause', () => Engine.suspend());
      navigator.mediaSession.setActionHandler('play', () => Engine.resume());
    } catch (e) {}
  }

  // ---------- tabs ----------
  $$('#tabbar button').forEach(b => b.onclick = () => {
    $$('#tabbar button').forEach(x => x.classList.toggle('on', x === b));
    $$('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + b.dataset.tab));
    window.scrollTo(0, 0);
  });

  // ============================================================
  //  TODAY: guided sessions
  // ============================================================
  const TRACKS = {}; // recorded tracks from audio/manifest.json, keyed by session id
  const estMinutes = s => {
    if (TRACKS[s.id]) return Math.max(1, Math.round(TRACKS[s.id].duration / 60));
    const words = s.lines.reduce((a, l) => a + l[0].split(/\s+/).length, 0);
    const pauses = s.lines.reduce((a, l) => a + l[1], 0) * settings.pace;
    return Math.max(1, Math.round((words / 2.0 + pauses) / 60));
  };

  let heroId = null, heroChanged = false;   // hero text replays its reveal when a new day comes up
  function renderToday() {
    const now = new Date();
    const h = now.getHours();
    $('#greeting').textContent = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
    $('#dateLine').textContent = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    // The 30-day journey (recorded sessions named day-NN) is walked in order: today's session is the
    // first one not yet finished. Without journey tracks we fall back to the weekday session.
    const num = s => parseInt(s.id.match(/^custom-day-(\d+)/)[1], 10);
    const journey = SESSIONS.filter(s => /^custom-day-\d+/.test(s.id)).sort((a, b) => num(a) - num(b));
    const done = completedIds();
    let todays = SESSIONS[now.getDay()], eyebrow = "Today's session";
    if (journey.length) {
      const next = journey.find(s => !done.has(s.id));
      todays = next || journey[0];
      eyebrow = next ? `Your journey · day ${journey.indexOf(next) + 1} of ${journey.length}` : 'Journey complete · repeat any day';
    }
    $('#todayEye').textContent = eyebrow;
    $('#todayTitle').textContent = todays.title;
    $('#todayBlurb').textContent = todays.blurb;
    $('#todayMin').textContent = estMinutes(todays);
    $('#playToday').onclick = () => startSession(todays);
    if (heroId && heroId !== todays.id) heroChanged = true;
    heroId = todays.id;

    const list = $('#sessionList'); list.innerHTML = '';
    const addGroup = (label, items) => {
      if (!items.length) return;
      const h = document.createElement('p'); h.className = 'eyebrow grp'; h.textContent = label; list.appendChild(h);
      items.forEach(s => {
        const d = document.createElement('div');
        d.className = 'item' + (s === todays ? ' today' : '');
        const left = document.createElement('div');
        const b = document.createElement('b'); b.textContent = (done.has(s.id) ? '✓ ' : '') + s.title;
        const sm = document.createElement('small'); sm.textContent = s.blurb;
        left.append(b, document.createElement('br'), sm);
        const t = document.createElement('small'); t.textContent = estMinutes(s) + ' min';
        d.append(left, t);
        d.onclick = () => startSession(s);
        list.appendChild(d);
      });
    };
    addGroup('30-day journey', journey);
    addGroup(journey.length ? 'Short sessions' : 'Sessions', SESSIONS.filter(s => !journey.includes(s)));
    renderDiag();
  }

  // Status line for the lock-screen test: shows what this phone/browser actually supports.
  function renderDiag() {
    const standalone = (navigator.standalone === true) || matchMedia('(display-mode: standalone)').matches;
    const n = Object.keys(TRACKS).length;
    $('#diag').textContent = `Installed app: ${standalone ? 'yes' : 'no (use Add to Home Screen)'} · `
      + `Recorded tracks: ${n || 'none yet (live voice)'} · Keep-awake: ${navigator.wakeLock ? 'yes' : 'no'}`;
  }

  // voices
  function loadVoices() {
    if (!('speechSynthesis' in window)) { $('#setVoice').innerHTML = '<option>Not supported</option>'; return; }
    const vs = speechSynthesis.getVoices().filter(v => /^en([-_]|$)/i.test(v.lang));
    const score = v => (/premium|enhanced/i.test(v.name) ? 4 : 0)
      + (/ava|samantha|allison|serena|zoe|nicky|karen|moira|tessa/i.test(v.name) ? 2 : 0)
      + (/^en[-_]US/i.test(v.lang) ? 1 : 0);
    vs.sort((a, b) => score(b) - score(a));
    const sel = $('#setVoice'); sel.innerHTML = '';
    vs.forEach(v => { const o = document.createElement('option'); o.value = v.name; o.textContent = `${v.name} (${v.lang})`; sel.appendChild(o); });
    if (!vs.length) { sel.innerHTML = '<option>Default voice</option>'; return; }
    if (!settings.voice || !vs.some(v => v.name === settings.voice)) settings.voice = vs[0].name;
    sel.value = settings.voice;
  }
  if ('speechSynthesis' in window) { speechSynthesis.onvoiceschanged = loadVoices; }
  loadVoices();

  $('#setMusic').checked = settings.music;
  $('#setMusic').onchange = e => { settings.music = e.target.checked; save(); };
  $('#setVoice').onchange = e => { settings.voice = e.target.value; save(); };
  $('#setPace').value = String(settings.pace);
  $('#setPace').onchange = e => { settings.pace = parseFloat(e.target.value); save(); renderToday(); };

  // player
  const P = { s: null, idx: 0, paused: false, running: false, token: 0, timer: null, startedMusic: false, t0: 0 };

  // A recorded track (voice + pauses + music baked in) plays through a real <audio> element,
  // so it keeps going with the screen locked. Without one we fall back to the live voice.
  function startSession(s) {
    const tr = TRACKS[s.id];
    if (tr) startTrack(s, tr); else startSpeech(s);
  }

  // ---- seek bar + 10 s skip (recorded tracks only) ----
  const fmt = x => { x = Math.max(0, Math.round(x)); return Math.floor(x / 60) + ':' + String(x % 60).padStart(2, '0'); };
  const trackDur = () => { const a = $('#narr'); return (a.duration && isFinite(a.duration)) ? a.duration : (P.tr ? P.tr.duration : 0); };
  function paintSeek(t) {
    const d = trackDur() || 1;
    const p = Math.min(100, Math.max(0, t / d * 100));
    const r = $('#seekBar');
    r.value = Math.round(p * 10); r.style.setProperty('--p', p + '%');
    $('#tNow').textContent = fmt(t); $('#tLeft').textContent = '-' + fmt(d - t);
  }
  function showSeek(on) {
    ['#seek', '#back10', '#fwd10'].forEach(q => $(q).classList.toggle('hidden', !on));
    $('#playerBarWrap').classList.toggle('hidden', on);
  }
  function skip(sec) {
    if (P.mode !== 'track' || !P.running) return;
    const a = $('#narr'); const d = trackDur();
    a.currentTime = Math.min(Math.max(0, a.currentTime + sec), Math.max(0, d - 0.5));
    paintSeek(a.currentTime);
  }
  $('#back10').onclick = () => skip(-10);
  $('#fwd10').onclick = () => skip(10);
  const seekEl = $('#seekBar');
  seekEl.addEventListener('input', () => {            // dragging: preview the time, don't fight timeupdate
    P.seeking = true;
    const t = seekEl.value / 1000 * (trackDur() || 0);
    seekEl.style.setProperty('--p', (seekEl.value / 10) + '%');
    $('#tNow').textContent = fmt(t); $('#tLeft').textContent = '-' + fmt((trackDur() || 0) - t);
  });
  seekEl.addEventListener('change', () => {           // released: jump there
    const a = $('#narr'); const d = trackDur();
    if (P.mode === 'track' && P.running && d) a.currentTime = Math.min(seekEl.value / 1000 * d, Math.max(0, d - 0.5));
    P.seeking = false;
  });

  // ---- player motion ----
  const playerLineEl = () => $('#playerLine');
  const setPauseLabel = (text, instant) => (instant ? Motion.setText : Motion.swapText)($('#pauseLbl'), text);
  const lineSpan = (cls, text) => {
    const el = document.createElement('span');
    el.className = 't-stagger-line ' + cls; el.textContent = text;
    return el;
  };
  function resetLine() {                         // new session: clear at once, no exit animation
    const el = playerLineEl();
    Motion.cancel(el); clearTimeout(P.prepTimer);
    el.classList.remove('is-done', 'is-hiding', 'is-shown');
    el.replaceChildren();
  }
  function showLine(text) {                      // one narration line rises in with blur
    Motion.replaceStagger(playerLineEl(), box => {
      box.classList.remove('is-done');
      box.replaceChildren(...(text ? [lineSpan('t-stagger-line--1', text)] : []));
    });
  }
  function showPrep() {                          // shown only if the recording is slow to start
    Motion.replaceStagger(playerLineEl(), box => {
      const t = document.createElement('span');
      t.className = 't-shimmer'; t.dataset.text = 'Preparing your session…'; t.textContent = 'Preparing your session…';
      const line = lineSpan('t-stagger-line--1', ''); line.appendChild(t);
      box.replaceChildren(line);
    });
    P.prepShown = true;
  }
  function showDone() {                          // tick draws itself, then the closing words rise in
    clearTimeout(P.prepTimer);
    Motion.replaceStagger(playerLineEl(), box => {
      box.classList.add('is-done');
      const check = document.createElement('span');
      check.className = 't-success-check'; check.setAttribute('data-state', 'out'); check.setAttribute('aria-hidden', 'true');
      check.style.color = 'var(--acc)';
      check.innerHTML = '<svg width="52" height="52" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 25l8 8 16-18"/></svg>';
      box.replaceChildren(check, lineSpan('t-stagger-line--1 done-h', 'Well done.'), lineSpan('t-stagger-line--2 done-sub', 'Take a moment before you move on.'));
      Motion.armCheck(check);
      requestAnimationFrame(() => Motion.playCheck(check));
    });
  }

  function startTrack(s, tr) {
    const a = $('#narr');
    P.s = s; P.tr = tr; P.seeking = false; P.mode = 'track'; P.running = true; P.paused = false; P.done = false;
    P.t0 = Date.now(); P.cue = -1; P.startedMusic = false; P.token++;
    $('#playerTitle').textContent = s.title;
    resetLine();
    $('#playerBar').style.width = '0%';
    showSeek(true); paintSeek(0);
    setPauseLabel('Pause', true);
    $('#player').classList.remove('hidden');
    a.onerror = () => {
      if (!P.running || P.mode !== 'track') return;
      a.onerror = null; delete TRACKS[s.id];
      Motion.toast('Recorded session unavailable. Using the live voice instead.');
      startSpeech(s); // track missing: use the live voice
    };
    a.ontimeupdate = () => {
      const t = a.currentTime;
      let k = -1;
      for (let i = 0; i < tr.cues.length; i++) { if (tr.cues[i].t <= t) k = i; else break; }
      if (k !== P.cue) {
        P.cue = k;
        showLine(k >= 0 ? tr.cues[k].text : '');
      }
      if (!P.seeking) paintSeek(t);
      if ('mediaSession' in navigator && navigator.mediaSession.setPositionState && trackDur()) {
        try { navigator.mediaSession.setPositionState({ duration: trackDur(), position: Math.min(t, trackDur()), playbackRate: 1 }); } catch (e) {}
      }
    };
    a.onloadedmetadata = () => paintSeek(a.currentTime);
    a.onended = finishSession;
    // Slow start (big file, weak signal): after a short grace, say so with shimmering text.
    P.playingSeen = false; P.prepShown = false;
    a.onplaying = () => {
      P.playingSeen = true; clearTimeout(P.prepTimer);
      if (P.prepShown) { P.prepShown = false; if (P.cue < 0) showLine(''); }
    };
    P.prepTimer = setTimeout(() => { if (P.running && P.mode === 'track' && !P.playingSeen) showPrep(); }, 400);
    a.src = tr.file;
    const p = a.play(); if (p && p.catch) p.catch(() => {});
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({ title: s.title, artist: 'Stillwater' });
        navigator.mediaSession.setActionHandler('play', () => a.play());
        navigator.mediaSession.setActionHandler('pause', () => a.pause());
        navigator.mediaSession.setActionHandler('seekbackward', () => skip(-10));
        navigator.mediaSession.setActionHandler('seekforward', () => skip(10));
        try { navigator.mediaSession.setActionHandler('seekto', d => { if (d.seekTime != null) { a.currentTime = d.seekTime; paintSeek(a.currentTime); } }); } catch (e) {}
      } catch (e) {}
    }
  }

  function startSpeech(s) {
    Engine.init();
    P.mode = 'speech'; showSeek(false);
    P.s = s; P.idx = 0; P.paused = false; P.running = true; P.t0 = Date.now(); P.token++;
    $('#playerTitle').textContent = s.title;
    resetLine();
    $('#playerBar').style.width = '0%';
    setPauseLabel('Pause', true);
    $('#player').classList.remove('hidden');
    P.startedMusic = false;
    if (settings.music && !Engine.isOn('music')) { Engine.setLayer('music', true, 0.4); P.startedMusic = true; }
    lock(); setMedia(s.title);
    runLine();
  }

  function runLine() {
    if (!P.running || P.paused) return;
    const s = P.s;
    if (P.idx >= s.lines.length) return finishSession();
    const token = ++P.token;
    const [text, pause] = s.lines[P.idx];
    showLine(text);
    $('#playerBar').style.width = Math.round((P.idx / s.lines.length) * 100) + '%';

    const next = () => {
      if (token !== P.token || !P.running || P.paused) return;
      P.timer = setTimeout(() => { P.idx++; runLine(); }, pause * 1000 * settings.pace);
    };
    if (!('speechSynthesis' in window)) { P.timer = setTimeout(next, Math.max(3, text.length / 14) * 1000); return; }

    const u = new SpeechSynthesisUtterance(text);
    const v = speechSynthesis.getVoices().find(x => x.name === settings.voice);
    if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = 0.82; u.pitch = 0.95;
    u.onend = next;
    u.onerror = e => { if (e.error === 'interrupted' || e.error === 'canceled') return; next(); };
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }

  function finishSession() {
    P.running = false; P.token++;
    showDone();
    $('#playerBar').style.width = '100%';
    showSeek(false); $('#playerBarWrap').classList.remove('hidden');
    setPauseLabel('Close');
    P.done = true;
    logPractice((Date.now() - P.t0) / 60000, 'session', P.s.id);
    unlock();
    if (P.startedMusic) setTimeout(() => { if (!P.running) Engine.setLayer('music', false); }, 12000);
  }

  function closeSession() {
    P.token++; clearTimeout(P.timer);
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    const a = $('#narr');
    a.onerror = null; a.ontimeupdate = null; a.onended = null; a.onloadedmetadata = null; P.seeking = false;
    a.pause(); a.removeAttribute('src'); a.load();
    const wasRunning = P.running;
    P.running = false; P.paused = false; P.done = false;
    $('#player').classList.add('hidden');
    Motion.cancel(playerLineEl()); clearTimeout(P.prepTimer);
    if (wasRunning && P.startedMusic) Engine.setLayer('music', false);
    unlock();
    // Back on the Today tab: the new streak number pops in, and a new day's text rises in.
    if (streakPending) { streakPending = false; Motion.setDigits($('#streakNum'), shownStreak, true); }
    if (heroChanged) { heroChanged = false; Motion.replayStagger($('#heroText')); }
  }

  $('#playerClose').onclick = closeSession;
  $('#playerPause').onclick = () => {
    if (!P.running) return closeSession();
    if (P.mode === 'track') {
      const a = $('#narr');
      if (a.paused) { a.play(); setPauseLabel('Pause'); }
      else { a.pause(); setPauseLabel('Resume'); }
      return;
    }
    if (!P.paused) {
      P.paused = true; P.token++; clearTimeout(P.timer);
      if ('speechSynthesis' in window) speechSynthesis.cancel();
      setPauseLabel('Resume');
    } else {
      P.paused = false; setPauseLabel('Pause'); runLine(); // replays the current line
    }
  };

  // ============================================================
  //  SLEEP: sound mixer + timer
  // ============================================================
  function renderTiles() {
    const box = $('#tiles'); box.innerHTML = '';
    Engine.catalog.forEach(c => {
      const m = settings.mix[c.id] || { v: c.id === 'music' ? 0.5 : 0.6 };
      const d = document.createElement('div');
      d.className = 'tile'; d.dataset.id = c.id;
      d.innerHTML = `<button class="tbtn"><span class="ti">${c.icon}</span><span>${c.name}</span></button>
        <input type="range" min="0" max="1" step="0.01" value="${m.v}" aria-label="${c.name} volume">`;
      const btn = d.querySelector('button'), rng = d.querySelector('input');
      btn.onclick = () => {
        const on = !Engine.isOn(c.id);
        Engine.setLayer(c.id, on, parseFloat(rng.value));
        if (on) setMedia('Sleep sounds');
        settings.last = Engine.catalog.filter(x => Engine.isOn(x.id)).map(x => x.id);
        if (settings.last.length) save();
        refreshTiles();
      };
      rng.oninput = () => {
        settings.mix[c.id] = { v: parseFloat(rng.value) }; save();
        Engine.setVolume(c.id, parseFloat(rng.value));
      };
      box.appendChild(d);
    });
  }
  const refreshTiles = () => $$('.tile').forEach(t => t.classList.toggle('on', Engine.isOn(t.dataset.id)));

  const TIMERS = [[15, '15 min'], [30, '30 min'], [60, '1 hour'], [90, '90 min'], [0, 'No timer']];
  function renderTimers() {
    const box = $('#timerChips'); box.innerHTML = '';
    TIMERS.forEach(([m, label]) => {
      const b = document.createElement('button');
      b.className = 'chip' + (settings.timer === m ? ' on' : ''); b.textContent = label;
      b.onclick = () => { settings.timer = m; save(); Engine.setTimer(m); renderTimers(); Motion.toast(m ? 'Sleep timer set for ' + label.toLowerCase() : 'Sleep timer off'); };
      box.appendChild(b);
    });
  }
  Engine.setTimer(settings.timer);
  Engine.onTimerEnd = () => { refreshTiles(); $('#timerLeft').textContent = 'Timer finished. Sleep well.'; };
  setInterval(() => {
    const s = Engine.timerLeft();
    if (s > 0) $('#timerLeft').textContent = `Fades out in ${Math.ceil(s / 60)} min`;
    else if (!settings.timer) $('#timerLeft').textContent = '';
  }, 1000);

  $('#playMix').onclick = () => {
    (settings.last.length ? settings.last : ['rain', 'music']).forEach(id => {
      const v = (settings.mix[id] || { v: id === 'music' ? 0.5 : 0.6 }).v;
      Engine.setLayer(id, true, v);
    });
    setMedia('Sleep sounds'); refreshTiles();
  };
  $('#stopAll').onclick = () => { Engine.stopAll(); refreshTiles(); $('#timerLeft').textContent = ''; };

  // ============================================================
  //  BREATHE
  // ============================================================
  const PATTERNS = [
    { id: 'box',  name: 'Box 4-4-4-4', steps: [['in', 4], ['hold', 4], ['out', 4], ['hold', 4]] },
    { id: '478',  name: '4-7-8',       steps: [['in', 4], ['hold', 7], ['out', 8]] },
    { id: 'coh',  name: 'Coherent',    steps: [['in', 5.5], ['out', 5.5]] },
    { id: 'calm', name: 'Calm 4-6',    steps: [['in', 4], ['out', 6]] },
  ];
  const DURS = [1, 3, 5, 10];
  const B = { on: false, i: 0, t0: 0, timer: null, tick: null, total: 0, music: false };
  const pattern = () => PATTERNS.find(p => p.id === settings.bPattern) || PATTERNS[0];

  function renderBreatheChips() {
    const pc = $('#patternChips'); pc.innerHTML = '';
    PATTERNS.forEach(p => {
      const b = document.createElement('button'); b.className = 'chip' + (p.id === settings.bPattern ? ' on' : ''); b.textContent = p.name;
      b.onclick = () => { if (B.on) return; settings.bPattern = p.id; save(); renderBreatheChips(); };
      pc.appendChild(b);
    });
    const dc = $('#durChips'); dc.innerHTML = '';
    DURS.forEach(m => {
      const b = document.createElement('button'); b.className = 'chip' + (m === settings.bMin ? ' on' : ''); b.textContent = m + ' min';
      b.onclick = () => { if (B.on) return; settings.bMin = m; save(); renderBreatheChips(); };
      dc.appendChild(b);
    });
  }

  function bStart() {
    Engine.init();
    B.on = true; B.i = 0; B.t0 = performance.now(); B.total = settings.bMin * 60000;
    const orb = $('#orb');
    orb.style.transitionDuration = '0s'; orb.style.transform = 'scale(.55)'; void orb.offsetWidth;
    B.music = false;
    if (settings.bMusic && !Engine.isOn('music')) { Engine.setLayer('music', true, 0.35); B.music = true; }
    Motion.swapText($('#breatheLbl'), 'Stop');
    lock(); setMedia('Breathing');
    B.tick = setInterval(bMeta, 500); bMeta();
    bStep();
  }

  function bStep() {
    if (!B.on) return;
    const pat = pattern(), n = pat.steps.length;
    if (B.i > 0 && B.i % n === 0 && performance.now() - B.t0 >= B.total) return bEnd(true);
    const [ph, dur] = pat.steps[B.i % n];
    const orb = $('#orb');
    orb.style.transitionDuration = dur + 's';
    if (ph === 'in') orb.style.transform = 'scale(1)';
    if (ph === 'out') orb.style.transform = 'scale(.55)';
    Motion.swapText($('#orbLabel'), ph === 'in' ? 'Breathe in' : ph === 'out' ? 'Breathe out' : 'Hold');
    if (settings.bTone) {
      if (ph === 'in') Engine.tone(196, 294, dur);
      if (ph === 'out') Engine.tone(294, 196, dur);
    }
    B.timer = setTimeout(() => { B.i++; bStep(); }, dur * 1000);
  }

  function bMeta() {
    const left = Math.max(0, B.total - (performance.now() - B.t0)) / 1000;
    const n = pattern().steps.length;
    $('#breatheMeta').textContent = `Cycle ${Math.floor(B.i / n) + 1} · ${Math.floor(left / 60)}:${pad(Math.floor(left % 60))} left`;
  }

  function bEnd(completed) {
    clearTimeout(B.timer); clearInterval(B.tick);
    const elapsed = (performance.now() - B.t0) / 60000;
    B.on = false;
    const orb = $('#orb'); orb.style.transitionDuration = '2s'; orb.style.transform = 'scale(.55)';
    Motion.swapText($('#orbLabel'), completed ? 'Well done' : 'Ready');
    $('#breatheMeta').innerHTML = '&nbsp;';
    Motion.swapText($('#breatheLbl'), 'Start');
    if (B.music) Engine.setLayer('music', false);
    unlock();
    if (completed || elapsed >= 1) logPractice(elapsed, 'breathe');
  }

  $('#breatheBtn').onclick = () => (B.on ? bEnd(false) : bStart());
  $('#bTone').checked = settings.bTone;
  $('#bTone').onchange = e => { settings.bTone = e.target.checked; save(); };
  $('#bMusic').checked = settings.bMusic;
  $('#bMusic').onchange = e => { settings.bMusic = e.target.checked; save(); };

  // ---------- boot ----------
  let bootRevealed = false;
  function revealBoot() {
    if (bootRevealed) return;
    bootRevealed = true; heroChanged = false;
    Motion.revealSkeleton($('#hero')); Motion.revealSkeleton($('#listWrap'));
  }
  renderToday(); renderStreak(); renderTiles(); renderTimers(); renderBreatheChips();
  // recorded tracks (built with tools/build_audio.py); custom sessions appear in the list too
  fetch('audio/manifest.json', { cache: 'no-cache' })
    .then(r => (r.ok ? r.json() : Promise.reject()))
    .then(m => {
      (m.sessions || []).forEach(t => {
        TRACKS[t.id] = t;
        if (!SESSIONS.some(s => s.id === t.id)) SESSIONS.push({ id: t.id, title: t.title, blurb: t.blurb || '', lines: [] });
      });
      renderToday();
    })
    .catch(() => {})
    .then(() => revealBoot());           // reveal whether or not the manifest arrived
  setTimeout(revealBoot, 3000);          // never leave the skeleton up longer than this
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
