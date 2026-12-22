/*
 * EchoPulse — app wiring.
 * ONE PitchEngine emits frames; three modalities subscribe to the same frames:
 *   • Ear:   guidance beeps + reference tone + ARIA live announcements
 *   • Eye:   note / badge / cents meter / oscilloscope / piano / mood colour / word cues
 *   • Touch: navigator.vibrate pulses (mirrored by an on-screen pulse indicator)
 */
(function () {
  'use strict';
  const P = window.EchoPitch;
  const $ = (id) => document.getElementById(id);

  const LOW = 36, HIGH = 95;                 // C2–B6
  const HIT_CENTS = 10;                      // 🎯 HIT zone
  const HIT_COUNT_MS = 200;                  // time in zone before a hit counts
  const HOLD_SIGNAL_MS = 1000;               // "hit and hold" tactile/audio signature
  const STREAK_BREAK_MS = 700;               // off-target (while singing) this long breaks a streak
  const STABILITY_WINDOW = 30;
  const STORAGE_KEY = 'echopulse.v1';

  const engine = new window.PitchEngine();
  const tone = new window.ToneOutput();
  const canVibrate = typeof navigator.vibrate === 'function';

  /* ======================= Options & persistence ======================= */

  const PRESETS = {
    ear: { beeps: true, announce: 'changes', haptics: false, click: true, large: true },
    eye: { beeps: false, announce: 'off', haptics: true, click: false, large: false },
    combined: { beeps: true, announce: 'off', haptics: true, click: true, large: false },
  };
  const PRESET_LABEL = {
    ear: 'Ear mode. Sound cues and spoken pitch announcements on. Vibration off.',
    eye: 'Eye and touch mode. Visual feedback and vibration on. Sound cues off.',
    combined: 'Ear and eye mode. Sound cues, visuals and vibration on.',
  };

  const opts = Object.assign({
    modality: 'combined', mood: true, anyOctave: true, clickTarget: true, refSource: 'target',
    a4: 440, smoothing: 'normal', gate: -55, volume: 60, cueVolume: 35, bpm: 80,
    lyrics: 'Do re mi fa sol la ti do', lyricsMode: 'beat', announceWords: false, target: 60,
  }, PRESETS.combined, loadSaved());

  function loadSaved() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch (e) { return {}; }
  }
  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.assign({}, opts, { target: S.target }))); } catch (e) { /* private mode */ }
    }, 250);
  }

  /* ======================= Runtime state ======================= */

  const S = {
    running: false, held: false, calibrating: false,
    target: opts.target == null ? null : opts.target,
    f: null,                 // latest frame
    lastVoicedAt: 0, prevVoiced: false, lastOnsetAt: 0, lastMidi: null,
    lastStableMidi: null,
    history: [], stability: null,
    energy: 0,
    sess: null,
    ann: { candKey: null, candSince: 0, lastKey: null, lastAt: 0 },
    detectedKey: null,
    hitPopAt: 0,
  };

  function newSession() {
    return {
      runStart: S.running ? performance.now() : null, activeMs: 0,
      hits: 0, streak: 0, bestStreak: 0, bestHold: 0, bestStability: null,
      peak: null, peakCand: null, peakCount: 0,
      inZoneSince: null, counted: false, holdSignaled: false, lastHoldPulse: 0, offSince: null, holdMs: 0,
    };
  }
  S.sess = newSession();

  /* ======================= Screen reader output ======================= */

  const live = { status: $('sr-status'), pitch: $('sr-pitch'), alert: $('sr-alert') };
  function say(region, text) {
    const el = live[region];
    el.textContent = '';
    // Re-insert on next tick so identical consecutive messages are still announced.
    setTimeout(() => { el.textContent = text; }, 40);
  }
  const announce = (t) => say('status', t);

  /* ======================= Haptics ======================= */

  const hapticInd = $('haptic-ind'), hapticText = $('haptic-ind-text');
  let hapticTimer = null;
  function haptic(pattern, kind) {
    if (!opts.haptics) return;
    if (canVibrate) { try { navigator.vibrate(pattern); } catch (e) { /* ignore */ } }
    // Visual mirror so the cue exists on devices without a vibration motor (desktop, iOS).
    hapticInd.classList.add('fire');
    hapticInd.classList.toggle('strong', kind === 'hold');
    hapticText.textContent = kind === 'hold' ? 'HELD ✓' : kind === 'beat' ? 'beat' : 'pulse';
    clearTimeout(hapticTimer);
    hapticTimer = setTimeout(() => hapticInd.classList.remove('fire', 'strong'), kind === 'hold' ? 500 : 110);
  }
  const HAPTIC = {
    approach: [18],
    hit: [40],
    hold: [70, 50, 70, 50, 220],   // distinct triple buzz: "you hit it and held it"
    holding: [35],
    beat: [30],
    downbeat: [65],
  };

  /* ======================= Piano ======================= */

  const piano = $('piano');
  const keys = new Map();
  (function buildPiano() {
    const WHITE = [0, 2, 4, 5, 7, 9, 11];
    let whiteTotal = 0;
    for (let m = LOW; m <= HIGH; m++) if (WHITE.includes(m % 12)) whiteTotal++;
    const ww = 100 / whiteTotal, bw = ww * 0.62;
    let wi = 0;
    const frag = document.createDocumentFragment();
    for (let m = LOW; m <= HIGH; m++) {
      const white = WHITE.includes(m % 12);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'key ' + (white ? 'white' : 'black');
      b.dataset.midi = m;
      b.tabIndex = -1;
      if (white) { b.style.left = wi * ww + '%'; b.style.width = ww + '%'; wi++; }
      else { b.style.left = wi * ww - bw / 2 + '%'; b.style.width = bw + '%'; }
      const flag = document.createElement('span'); flag.className = 'k-flag'; flag.setAttribute('aria-hidden', 'true');
      const lab = document.createElement('span'); lab.className = 'k-lab'; lab.setAttribute('aria-hidden', 'true');
      lab.textContent = m % 12 === 0 ? P.noteName(m) : '';
      b.append(flag, lab);
      keys.set(m, b);
      frag.appendChild(b);
    }
    piano.appendChild(frag);
  })();

  function keyLabel(m) {
    let l = P.spokenName(m);
    if (m === 60) l += ', middle C';
    if (m === S.target) l += ', target';
    return l;
  }
  function refreshKeyLabels() { keys.forEach((b, m) => b.setAttribute('aria-label', keyLabel(m))); }

  let rovingKey = 60;
  function setRoving(m, focus) {
    const old = keys.get(rovingKey); if (old) old.tabIndex = -1;
    rovingKey = P.clamp(m, LOW, HIGH);
    const k = keys.get(rovingKey); k.tabIndex = 0;
    if (focus) { k.focus(); k.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  }

  piano.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -12, ArrowUp: 12 }[e.key];
    if (step) { e.preventDefault(); setRoving(rovingKey + step, true); return; }
    if (e.key === 'Home') { e.preventDefault(); setRoving(LOW, true); }
    if (e.key === 'End') { e.preventDefault(); setRoving(HIGH, true); }
  });
  piano.addEventListener('click', (e) => {
    const k = e.target.closest('.key');
    if (!k) return;
    const m = +k.dataset.midi;
    setRoving(m, false);
    playKey(m);
    if (opts.clickTarget) setTarget(m);
  });

  function playKey(m) {
    tone.playNote(P.midiToFreq(m, engine.a4), 0.9);
    const k = keys.get(m);
    if (k) { k.classList.add('playing'); setTimeout(() => k.classList.remove('playing'), 450); }
  }

  /* ======================= Target ======================= */

  const targetSelect = $('target-select');
  (function buildTargetSelect() {
    const none = new Option('None (free singing)', '');
    targetSelect.add(none);
    for (let m = LOW; m <= HIGH; m++) {
      const name = P.noteName(m);
      const text = name.includes('♯') ? `${name} (${P.SPOKEN_NAMES[m % 12]})` : name;
      targetSelect.add(new Option(m === 60 ? text + ', middle C' : text, String(m)));
    }
  })();

  function setTarget(m, quiet) {
    const prev = S.target;
    S.target = m == null ? null : P.clamp(m, LOW, HIGH);
    targetSelect.value = S.target == null ? '' : String(S.target);
    if (prev != null && keys.get(prev)) { keys.get(prev).classList.remove('target'); keys.get(prev).querySelector('.k-flag').textContent = ''; }
    if (S.target != null) {
      const k = keys.get(S.target);
      k.classList.add('target');
      k.querySelector('.k-flag').textContent = '🎯';
      setRoving(S.target, false);
    }
    refreshKeyLabels();
    Object.assign(S.sess, { inZoneSince: null, counted: false, holdSignaled: false, offSince: null, holdMs: 0 });
    S.ann.lastKey = null;
    if (tone.droneOn && opts.refSource === 'target' && S.target != null) tone.setDroneFreq(P.midiToFreq(S.target, engine.a4));
    renderTargetStatus();
    save();
    if (!quiet) announce(S.target == null ? 'Target cleared. Free singing.' : `Target ${P.spokenName(S.target)}. Press P to hear it.`);
  }

  function playTarget() {
    if (S.target == null) { announce('No target selected.'); return; }
    playKey(S.target);
  }

  targetSelect.addEventListener('change', () => setTarget(targetSelect.value === '' ? null : +targetSelect.value));
  $('btn-target-down').addEventListener('click', () => setTarget((S.target == null ? 60 : S.target) - 1));
  $('btn-target-up').addEventListener('click', () => setTarget((S.target == null ? 60 : S.target) + 1));
  $('btn-target-play').addEventListener('click', playTarget);
  $('btn-target-here').addEventListener('click', targetFromVoice);
  function targetFromVoice() {
    if (S.lastStableMidi == null) { announce('Sing a note first, then press N.'); return; }
    setTarget(S.lastStableMidi);
  }

  /* ======================= Microphone / transport ======================= */

  const btnMic = $('btn-mic'), btnHold = $('btn-hold'), btnTone = $('btn-tone');
  const pill = $('state-pill');

  function setPill(text, cls) { pill.textContent = text; pill.className = 'pill' + (cls ? ' ' + cls : ''); }

  async function startMic() {
    if (S.running) return;
    tone.ensure(); // unlock output audio within the user gesture
    try {
      await engine.start();
    } catch (err) {
      const msg = err && err.name === 'NotAllowedError'
        ? 'Microphone access was blocked. Allow it from the address bar, then try again.'
        : err && err.name === 'NotFoundError' ? 'No microphone was found.' : (err && err.message) || 'Could not start the microphone.';
      setPill('Mic error', 'live');
      say('alert', msg);
      return;
    }
    S.running = true;
    hideSummary();
    S.sess = newSession();
    S.history = []; S.stability = null;
    btnMic.classList.add('is-live');
    btnMic.querySelector('.btn-label').textContent = 'Stop microphone';
    btnHold.disabled = false;
    setPill('Listening', 'live');
    startGuidance();
    announce('Microphone on. Sing when ready.');
  }

  function stopMic() {
    if (!S.running) return;
    engine.stop();
    S.running = false;
    S.calibrating = false;
    if (S.held) toggleHold(true);
    if (S.sess.runStart != null) { S.sess.activeMs += performance.now() - S.sess.runStart; S.sess.runStart = null; }
    if (tone.droneOn && opts.refSource === 'detected') stopTone(true);
    stopGuidance();
    btnMic.classList.remove('is-live');
    btnMic.querySelector('.btn-label').textContent = 'Start microphone';
    btnHold.disabled = true;
    setPill('Mic off');
    S.f = null;
    S.sess.holdMs = 0;
    clearReadout();
    showSummary();
  }
  const toggleMic = () => (S.running ? stopMic() : startMic());

  function toggleHold(quiet) {
    if (!S.running && !S.held) { announce('Start the microphone first.'); return; }
    S.held = !S.held;
    btnHold.setAttribute('aria-pressed', String(S.held));
    $('note-big').classList.toggle('held', S.held);
    setPill(S.held ? 'Display held' : S.running ? 'Listening' : 'Mic off', S.held ? 'hold' : S.running ? 'live' : '');
    if (quiet !== true) announce(S.held ? 'Display held. Your session keeps recording. Press H to resume.' : 'Display resumed.');
  }

  function restart() {
    S.sess = newSession();
    S.history = []; S.stability = null; S.lastStableMidi = null;
    S.ann = { candKey: null, candSince: 0, lastKey: null, lastAt: 0 };
    hideSummary();
    if (S.held) toggleHold(true);
    clearReadout();
    renderStats();
    announce(S.running ? 'Session restarted. Keep singing.' : 'Session reset.');
  }

  async function calibrate() {
    if (S.calibrating) return;
    if (!S.running) { await startMic(); if (!S.running) return; }
    S.calibrating = true;
    const droneWasOn = tone.droneOn;
    if (droneWasOn) tone.stopDrone();
    setPill('Calibrating…', 'calib');
    announce('Calibrating. Stay quiet for a moment.');
    await new Promise((r) => setTimeout(r, 900)); // let the spoken prompt finish before sampling
    try {
      const r = await engine.calibrate(1500);
      opts.gate = r.gateDb;
      syncGate();
      save();
      announce(`Calibration done. Room noise about ${Math.round(r.noiseDb)} decibels. Sensitivity gate set to ${r.gateDb} decibels.`);
    } catch (e) {
      announce(e.message);
    }
    S.calibrating = false;
    if (S.running) setPill(S.held ? 'Display held' : 'Listening', S.held ? 'hold' : 'live');
    if (droneWasOn) startTone(true);
  }

  /* ---------- Reference tone ---------- */

  function refFreq() {
    if (opts.refSource === 'target' && S.target != null) return P.midiToFreq(S.target, engine.a4);
    const m = S.lastStableMidi != null ? S.lastStableMidi : S.target != null ? S.target : 69;
    return P.midiToFreq(m, engine.a4);
  }
  function startTone(quiet) {
    tone.startDrone(refFreq());
    btnTone.setAttribute('aria-pressed', 'true');
    if (!quiet) {
      announce(opts.refSource === 'target' && S.target != null
        ? `Reference tone on: ${P.spokenName(S.target)}.`
        : 'Reference tone on. It follows the note you sing.');
    }
  }
  function stopTone(quiet) {
    tone.stopDrone();
    btnTone.setAttribute('aria-pressed', 'false');
    if (!quiet) announce('Reference tone off.');
  }
  const toggleTone = () => (tone.droneOn ? stopTone() : startTone());

  btnMic.addEventListener('click', toggleMic);
  btnHold.addEventListener('click', () => toggleHold());
  $('btn-restart').addEventListener('click', restart);
  btnTone.addEventListener('click', toggleTone);
  $('btn-calibrate').addEventListener('click', calibrate);
  $('btn-readout').addEventListener('click', speakReading);

  /* ======================= Frame processing (the one engine) ======================= */

  engine.on(onFrame);

  function onFrame(f) {
    S.f = f;
    const now = f.time;
    const sess = S.sess;

    // Energy → mood (smoothed, independent of pitch)
    const e = f.db > f.gateDb ? P.clamp((f.db - f.gateDb) / 35, 0, 1) : 0;
    S.energy += (e - S.energy) * (e > S.energy ? 0.15 : 0.05);

    if (f.voiced) {
      const m = f.midi;
      const leap = S.lastMidi != null && Math.abs(m - S.lastMidi) * 100 > 150;
      const gap = now - S.lastVoicedAt > 300;

      // Onset (new sung note) → word cues
      if ((!S.prevVoiced && now - S.lastVoicedAt > 120) || leap) {
        if (now - S.lastOnsetAt > 220) { S.lastOnsetAt = now; onVoiceOnset(); }
      }

      // Stability over the last 30 readings of the current sustained note
      if (leap || gap) S.history = [];
      S.history.push(m);
      if (S.history.length > STABILITY_WINDOW) S.history.shift();
      if (S.history.length >= 10) {
        const st = P.stabilityScore(S.history);
        S.stability = st.score;
        if (S.history.length === STABILITY_WINDOW && (sess.bestStability == null || st.score > sess.bestStability)) sess.bestStability = st.score;
      }

      // Peak note (must persist 4 frames to ignore glitches)
      const cand = Math.round(m);
      if (cand === sess.peakCand) sess.peakCount++; else { sess.peakCand = cand; sess.peakCount = 1; }
      if (sess.peakCount >= 4) {
        S.lastStableMidi = cand;
        if (sess.peak == null || cand > sess.peak) sess.peak = cand;
      }

      // Reference tone that follows the singer snaps to the nearest true note
      if (tone.droneOn && opts.refSource === 'detected' && sess.peakCount >= 4) tone.setDroneFreq(P.midiToFreq(cand, engine.a4));

      S.lastVoicedAt = now;
      S.lastMidi = m;
    }
    S.prevVoiced = f.voiced;

    practiceLogic(f, now);
    if (!S.held && !S.calibrating) announcePitch(f, now);
  }

  function practiceLogic(f, now) {
    const sess = S.sess;
    if (S.target == null) return;
    if (f.voiced) {
      const d = P.centsToTarget(f.midi, S.target, opts.anyOctave);
      if (Math.abs(d) <= HIT_CENTS) {
        sess.offSince = null;
        if (sess.inZoneSince == null) { sess.inZoneSince = now; sess.counted = false; sess.holdSignaled = false; }
        sess.holdMs = now - sess.inZoneSince;
        if (sess.holdMs > sess.bestHold) sess.bestHold = sess.holdMs;
        if (!sess.counted && sess.holdMs >= HIT_COUNT_MS) {
          sess.counted = true;
          sess.hits++; sess.streak++;
          if (sess.streak > sess.bestStreak) sess.bestStreak = sess.streak;
          S.hitPopAt = now;
          haptic(HAPTIC.hit, 'pulse');
          if (opts.announce !== 'off' && !S.held) {
            say('pitch', `Hit! ${P.spokenName(Math.round(f.midi))}. Streak ${sess.streak}.`);
            S.ann.lastAt = now; S.ann.lastKey = Math.round(f.midi) + '|hit';
          }
        }
        if (!sess.holdSignaled && sess.holdMs >= HOLD_SIGNAL_MS) {
          sess.holdSignaled = true; sess.lastHoldPulse = now;
          haptic(HAPTIC.hold, 'hold');
          if (opts.beeps) tone.success();
        } else if (sess.holdSignaled && now - sess.lastHoldPulse > 1500) {
          sess.lastHoldPulse = now;
          haptic(HAPTIC.holding, 'hold');
        }
      } else {
        sess.inZoneSince = null; sess.holdMs = 0;
        if (sess.offSince == null) sess.offSince = now;
        if (sess.streak && now - sess.offSince > STREAK_BREAK_MS) sess.streak = 0;
      }
    } else {
      // Breathing between attempts doesn't break a streak.
      sess.inZoneSince = null; sess.offSince = null; sess.holdMs = 0;
    }
  }

  /* ---------- Spoken pitch (ARIA live) ---------- */

  function pitchPhrase(f) {
    const n = f.note;
    if (S.target != null) {
      const d = P.centsToTarget(f.midi, S.target, opts.anyOctave);
      const a = Math.abs(d), dir = d < 0 ? 'higher' : 'lower';
      if (a <= HIT_CENTS) return { key: n.midi + '|hit', text: `${n.spoken}, on target` };
      if (a < 50) return { key: n.midi + '|near' + dir, text: `${n.spoken}, a little ${dir}` };
      const st = Math.round(a / 100);
      return { key: n.midi + '|' + st + dir, text: `${n.spoken}, ${st} semitone${st > 1 ? 's' : ''} ${dir}` };
    }
    const b = P.accuracyBand(f.cents);
    return {
      key: n.midi + '|' + b.key,
      text: b.key === 'in' ? `${n.spoken}, in tune` : `${n.spoken}, ${b.spoken}, ${Math.round(Math.abs(f.cents))} cents`,
    };
  }

  function announcePitch(f, now) {
    if (opts.announce === 'off' || !f.voiced) return;
    const a = S.ann;
    const p = pitchPhrase(f);
    if (p.key !== a.candKey) { a.candKey = p.key; a.candSince = now; return; }
    if (now - a.candSince < 350 || now - a.lastAt < 1100) return;          // debounce flicker, rate-limit speech
    const changed = p.key !== a.lastKey;
    const repeat = opts.announce === 'periodic' && now - a.lastAt > 2000;
    if (!changed && !repeat) return;
    say('pitch', p.text);
    a.lastKey = p.key; a.lastAt = now;
  }

  function speakReading() {
    const f = S.f;
    const parts = [];
    if (!S.running) parts.push('Microphone is off.');
    else if (f && f.voiced) parts.push(pitchPhrase(f).text + '.', `${Math.round(f.freq)} hertz.`);
    else parts.push(S.lastStableMidi != null ? `Silent. Last note ${P.spokenName(S.lastStableMidi)}.` : 'No pitch detected yet.');
    if (S.target != null) parts.push(`Target ${P.spokenName(S.target)}.`);
    if (S.stability != null) parts.push(`Stability ${S.stability}.`);
    parts.push(`${S.sess.hits} target hit${S.sess.hits === 1 ? '' : 's'}, streak ${S.sess.streak}.`);
    announce(parts.join(' '));
  }

  /* ======================= Audio + haptic guidance loop ======================= */

  let guideTimer = null, guideTick = 0;
  function startGuidance() { stopGuidance(); guideLoop(); }
  function stopGuidance() { clearTimeout(guideTimer); guideTimer = null; }

  /** Cue interval shrinks from 1000 ms (far) to ~130 ms (close): the classic "Geiger counter". */
  function guideLoop() {
    let next = 250;
    const f = S.f;
    if (S.running && f && f.voiced && !S.held && !S.calibrating) {
      const hasTarget = S.target != null;
      const d = hasTarget ? P.centsToTarget(f.midi, S.target, opts.anyOctave) : f.cents;
      const a = Math.abs(d);
      const inZone = a <= (hasTarget ? HIT_CENTS : 5);
      next = inZone ? 140 : 130 + Math.sqrt(Math.min(a, 600) / 600) * 870;
      if (opts.beeps) tone.cue(inZone ? 'ok' : d < 0 ? 'up' : 'down');
      if (!inZone && (++guideTick % 2 === 0)) haptic(HAPTIC.approach, 'pulse');
    }
    guideTimer = setTimeout(guideLoop, next);
  }

  /* ======================= Rendering ======================= */

  const el = {
    note: $('note-big'), freq: $('freq-text'), cents: $('cents-text'), badge: $('badge'),
    needle: $('cm-needle'), ts: $('target-status'), readout: $('readout-text'),
    level: $('level-fill'), levelText: $('level-text'), gateMark: $('gate-mark'),
    conf: $('conf-fill'), confText: $('conf-text'), energy: $('energy-fill'), energyText: $('energy-text'),
    stab: $('stat-stability'), hits: $('stat-hits'), streak: $('stat-streak'), hold: $('stat-hold'),
    scope: $('scope'), cmLabels: document.querySelector('.cm-labels'),
  };
  const sctx = el.scope.getContext('2d');
  let lastMoodAt = 0, lastReadoutAt = 0;

  function sizeScope() {
    const dpr = window.devicePixelRatio || 1;
    el.scope.width = Math.round(el.scope.clientWidth * dpr);
    el.scope.height = Math.round(el.scope.clientHeight * dpr);
    drawScope(null);
  }
  new ResizeObserver(sizeScope).observe(el.scope);

  function drawScope(f) {
    const W = el.scope.width, H = el.scope.height;
    sctx.fillStyle = '#000'; sctx.fillRect(0, 0, W, H);
    sctx.strokeStyle = '#2c3646'; sctx.lineWidth = 1;
    sctx.beginPath(); sctx.moveTo(0, H / 2); sctx.lineTo(W, H / 2); sctx.stroke();
    if (!f) return;
    const buf = f.waveform, n = 1024;
    // Trigger on a rising zero crossing so periodic waves stand still.
    let start = 0;
    for (let i = 1; i < buf.length - n; i++) if (buf[i - 1] < 0 && buf[i] >= 0) { start = i; break; }
    let peak = 0.02;
    for (let i = start; i < start + n; i++) peak = Math.max(peak, Math.abs(buf[i]));
    const gain = (H * 0.42) / peak;
    sctx.strokeStyle = f.voiced ? '#ffd60a' : '#6b7686';
    sctx.lineWidth = Math.max(2, W / 400);
    sctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * W, y = H / 2 - buf[start + i] * gain;
      i ? sctx.lineTo(x, y) : sctx.moveTo(x, y);
    }
    sctx.stroke();
  }

  function setDetectedKey(m) {
    if (m === S.detectedKey) return;
    if (S.detectedKey != null && keys.get(S.detectedKey)) keys.get(S.detectedKey).classList.remove('detected');
    S.detectedKey = m;
    if (m != null && keys.get(m)) keys.get(m).classList.add('detected');
  }

  function renderTargetStatus(f) {
    const ts = el.ts, main = ts.querySelector('.ts-main'), sub = ts.querySelector('.ts-sub');
    ts.classList.remove('hit', 'near', 'far');
    if (S.target == null) { main.textContent = 'No target selected'; sub.textContent = 'Pick a note on the piano below, or sing freely'; return; }
    const tName = P.noteName(S.target);
    if (!f || !f.voiced) { main.textContent = `🎯 Target ${tName}`; sub.textContent = S.running ? 'Sing when you\'re ready. P plays the note.' : 'Press Space to start the microphone'; return; }
    const d = P.centsToTarget(f.midi, S.target, opts.anyOctave), a = Math.abs(d);
    if (a <= HIT_CENTS) {
      ts.classList.add('hit');
      main.textContent = '🎯 HIT!';
      sub.textContent = `${tName} · holding ${(S.sess.holdMs / 1000).toFixed(1)} s`;
      if (performance.now() - S.hitPopAt < 60) { ts.classList.remove('hit-pop'); void ts.offsetWidth; ts.classList.add('hit-pop'); }
    } else {
      const up = d < 0;
      ts.classList.add(a < 50 ? 'near' : 'far');
      main.textContent = (up ? '↑ ' : '↓ ') + (a < 50 ? `A little ${up ? 'higher' : 'lower'}` : `Sing ${up ? 'higher' : 'lower'}`);
      const st = Math.round(a / 100);
      sub.textContent = a < 50 ? `${Math.round(a)} ¢ ${up ? 'below' : 'above'} ${tName}` : `About ${st} semitone${st > 1 ? 's' : ''} ${up ? 'below' : 'above'} ${tName}`;
    }
  }

  function renderStats() {
    const s = S.sess;
    el.stab.textContent = S.stability == null ? '—' : String(S.stability);
    el.hits.textContent = s.hits;
    el.streak.textContent = s.streak;
    el.hold.textContent = (s.holdMs / 1000).toFixed(1) + ' s';
  }

  function clearReadout() {
    el.note.textContent = '—'; el.note.classList.add('stale');
    el.freq.textContent = '— Hz'; el.cents.textContent = '±0 ¢';
    el.badge.className = 'badge badge-idle'; el.badge.textContent = S.running ? 'Listening…' : 'Sing a note';
    el.needle.className = 'cm-needle'; el.needle.style.left = '50%';
    el.level.style.width = el.conf.style.width = el.energy.style.width = '0%';
    el.levelText.textContent = '— dB'; el.confText.textContent = '—'; el.energyText.textContent = '—';
    el.readout.textContent = 'No pitch yet.';
    setDetectedKey(null);
    drawScope(null);
    renderTargetStatus();
    renderStats();
    S.energy = 0; applyMood(true);
  }

  function applyMood(force) {
    const now = performance.now();
    if (!force && now - lastMoodAt < 150) return;
    lastMoodAt = now;
    const root = document.documentElement.style;
    root.setProperty('--mood-h', String(Math.round(220 + 140 * S.energy)));   // blue → violet → red
    root.setProperty('--mood-e', S.energy.toFixed(2));
  }

  function render() {
    requestAnimationFrame(render);
    const f = S.f;
    if (!S.running || !f || S.held) return;
    const now = performance.now();

    drawScope(f);

    // Meters
    const dbPct = P.clamp((f.db + 90) / 90, 0, 1) * 100;
    el.level.style.width = dbPct + '%';
    el.levelText.textContent = Math.round(f.db) + ' dB';
    el.gateMark.style.left = P.clamp((f.gateDb + 90) / 90, 0, 1) * 100 + '%';
    el.conf.style.width = (f.confidence * 100).toFixed(0) + '%';
    el.confText.textContent = f.db >= f.gateDb ? Math.round(f.confidence * 100) + '%' : '—';
    el.energy.style.width = (S.energy * 100).toFixed(0) + '%';
    el.energyText.textContent = S.energy < 0.05 ? 'Quiet' : S.energy < 0.4 ? 'Mellow' : S.energy < 0.75 ? 'Warm' : 'High';
    if (opts.mood) applyMood();

    if (f.voiced) {
      const n = f.note;
      el.note.textContent = n.label;
      el.note.classList.remove('stale');
      el.freq.textContent = f.freq.toFixed(1) + ' Hz';
      el.cents.textContent = (n.cents >= 0 ? '+' : '−') + Math.abs(n.cents).toFixed(0) + ' ¢';
      const band = P.accuracyBand(n.cents);
      el.badge.className = 'badge badge-' + band.level;
      el.badge.textContent = band.text;

      // Needle: relative to target if one is set, else to the nearest note.
      const c = S.target != null ? P.centsToTarget(f.midi, S.target, opts.anyOctave) : n.cents;
      const lvl = Math.abs(c) <= HIT_CENTS ? 'good' : Math.abs(c) <= 20 ? 'warn' : 'bad';
      el.needle.className = 'cm-needle on ' + lvl;
      el.needle.style.left = ((P.clamp(c, -50, 50) + 50)) + '%';
      setDetectedKey(n.midi >= LOW && n.midi <= HIGH ? n.midi : null);
    } else {
      if (now - S.lastVoicedAt > 400) {
        el.note.classList.add('stale');
        el.badge.className = 'badge badge-idle';
        el.badge.textContent = S.calibrating ? 'Calibrating… stay quiet' : 'Listening…';
        el.needle.className = 'cm-needle';
        setDetectedKey(null);
      }
    }
    renderTargetStatus(f);
    renderStats();

    if (now - lastReadoutAt > 500) {
      lastReadoutAt = now;
      el.readout.textContent = f.voiced ? pitchPhrase(f).text : 'Silent.';
    }
  }
  requestAnimationFrame(render);

  /* ======================= Metronome + word cues ======================= */

  const lyr = {
    running: false, words: [], idx: -1, countIn: 0, beat: 0, nextAt: 0, timer: null,
    elPrev: $('lyric-prev'), elCur: $('lyric-current'), elNext: $('lyric-next'), elProg: $('lyric-progress-fill'),
    btn: $('btn-lyrics'), dots: Array.from(document.querySelectorAll('.beat-dots span')),
  };
  const beatInd = $('beat-ind');

  function parseWords() { return $('lyrics-input').value.trim().split(/\s+/).filter(Boolean); }

  function renderLyrics() {
    const w = lyr.words;
    if (lyr.idx < 0) {
      lyr.elPrev.innerHTML = '&nbsp;';
      lyr.elCur.textContent = lyr.running && lyr.countIn > 0 ? String(lyr.countIn) : (w.length ? 'Ready' : 'Add some words');
      lyr.elNext.textContent = w[0] || '\u00a0';
    } else {
      lyr.elPrev.textContent = w[lyr.idx - 1] || '\u00a0';
      lyr.elCur.textContent = w[lyr.idx] || '✓ Done';
      lyr.elNext.textContent = w.slice(lyr.idx + 1, lyr.idx + 4).join('  ') || '\u00a0';
    }
    lyr.elProg.style.width = w.length ? ((Math.max(0, lyr.idx + 1) / w.length) * 100) + '%' : '0%';
  }

  function flashWord() { lyr.elCur.classList.remove('flash'); void lyr.elCur.offsetWidth; lyr.elCur.classList.add('flash'); }

  function advanceWord() {
    if (!lyr.words.length) return;
    lyr.idx++;
    if (lyr.idx >= lyr.words.length) {
      renderLyrics();
      stopCues(true);
      announce('End of lyrics. Press L to go again.');
      return;
    }
    renderLyrics();
    flashWord();
    if (opts.announceWords) say('pitch', lyr.words[lyr.idx]);
  }

  function onBeat() {
    const accent = lyr.beat % 4 === 0;
    lyr.dots.forEach((d, i) => { d.classList.toggle('on', i === lyr.beat % 4); d.classList.toggle('accent', i === 0 && accent); });
    beatInd.classList.add('fire'); beatInd.classList.toggle('accent', accent);
    setTimeout(() => beatInd.classList.remove('fire', 'accent'), 110);
    if (opts.click) tone.click(accent);
    haptic(accent ? HAPTIC.downbeat : HAPTIC.beat, 'beat');

    if (opts.lyricsMode === 'beat') {
      if (lyr.countIn > 0) {
        renderLyrics();
        lyr.countIn--;
      } else if (lyr.running) advanceWord();
    }
    lyr.beat++;
  }

  function scheduleBeat() {
    if (!lyr.running) return;
    const now = performance.now();
    if (now >= lyr.nextAt - 2) {
      onBeat();
      lyr.nextAt += 60000 / P.clamp(opts.bpm, 40, 200);
      if (lyr.nextAt < now) lyr.nextAt = now + 60000 / opts.bpm; // recover after a throttled tab
    }
    if (lyr.running) lyr.timer = setTimeout(scheduleBeat, Math.max(1, lyr.nextAt - performance.now() - 1));
  }

  function startCues() {
    tone.ensure();
    lyr.words = parseWords();
    lyr.idx = -1;
    lyr.beat = 0;
    lyr.countIn = opts.lyricsMode === 'beat' ? 4 : 0;
    lyr.running = true;
    lyr.nextAt = performance.now() + 50;
    lyr.btn.setAttribute('aria-pressed', 'true');
    lyr.btn.querySelector('.btn-label').textContent = 'Stop cues';
    lyr.btn.querySelector('.btn-icon').textContent = '■';
    renderLyrics();
    scheduleBeat();
    if (opts.lyricsMode === 'beat') announce(`Cues started at ${opts.bpm} beats per minute. Four-beat count-in, then one word per beat.`);
    else announce(S.running ? 'Cues started. Each new sung note moves to the next word.' : 'Cues started. Start the microphone so your singing can move through the words.');
  }

  function stopCues(quiet) {
    lyr.running = false;
    clearTimeout(lyr.timer);
    lyr.btn.setAttribute('aria-pressed', 'false');
    lyr.btn.querySelector('.btn-label').textContent = 'Start cues';
    lyr.btn.querySelector('.btn-icon').textContent = '▶';
    lyr.dots.forEach((d) => d.classList.remove('on', 'accent'));
    if (!quiet) announce('Cues stopped.');
  }
  const toggleCues = () => (lyr.running ? stopCues() : startCues());

  function onVoiceOnset() {
    if (lyr.running && opts.lyricsMode === 'onset') advanceWord();
  }

  lyr.btn.addEventListener('click', toggleCues);
  $('btn-lyrics-reset').addEventListener('click', () => { lyr.words = parseWords(); lyr.idx = -1; lyr.countIn = 0; renderLyrics(); announce('Back to the first word.'); });

  /* ======================= Session summary ======================= */

  const summary = $('summary');
  function fmtDuration(ms) {
    const s = Math.round(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  function showSummary() {
    const s = S.sess;
    $('sum-peak').textContent = s.peak == null ? '—' : P.noteName(s.peak);
    $('sum-duration').textContent = fmtDuration(s.activeMs);
    $('sum-hits').textContent = s.hits;
    $('sum-streak').textContent = s.bestStreak;
    $('sum-hold').textContent = (s.bestHold / 1000).toFixed(1) + ' s';
    $('sum-stability').textContent = s.bestStability == null ? '—' : s.bestStability + ' / 100';
    summary.hidden = false;
    $('summary-heading').focus();
    const secs = Math.round(s.activeMs / 1000);
    announce(`Microphone off. Session summary: ${secs} seconds. ` +
      (s.peak == null ? 'No notes detected. ' : `Highest note ${P.spokenName(s.peak)}. `) +
      `${s.hits} target hit${s.hits === 1 ? '' : 's'}, best streak ${s.bestStreak}, longest hold ${(s.bestHold / 1000).toFixed(1)} seconds. ` +
      (s.bestStability == null ? '' : `Best stability ${s.bestStability} out of 100.`));
  }
  function hideSummary() { summary.hidden = true; }
  $('btn-summary-close').addEventListener('click', () => { hideSummary(); btnMic.focus(); });

  /* ======================= Settings controls ======================= */

  const ctl = {
    beeps: $('opt-beeps'), announce: $('opt-announce'), haptics: $('opt-haptics'), click: $('opt-click'),
    mood: $('opt-mood'), large: $('opt-large'), anyOctave: $('opt-any-octave'), clickTarget: $('opt-click-target'),
    a4: $('a4'), a4Range: $('a4-range'), gate: $('gate'), gateOut: $('gate-out'),
    volume: $('volume'), cueVolume: $('cue-volume'), bpm: $('bpm'), lyrics: $('lyrics-input'),
    lyricsMode: $('lyrics-mode'), announceWords: $('opt-announce-words'),
  };

  function syncGate() {
    engine.gateDb = opts.gate;
    ctl.gate.value = opts.gate;
    const t = `−${Math.abs(opts.gate)} dB`;
    ctl.gateOut.textContent = t;
    ctl.gate.setAttribute('aria-valuetext', `${opts.gate} decibels`);
  }
  function setA4(v) {
    if (!Number.isFinite(v)) return;
    opts.a4 = P.clamp(Math.round(v), 400, 480);
    engine.a4 = opts.a4;
    ctl.a4.value = ctl.a4Range.value = opts.a4;
    ctl.a4Range.setAttribute('aria-valuetext', `${opts.a4} hertz`);
    if (tone.droneOn) tone.setDroneFreq(refFreq());
    save();
  }
  function applyClasses() {
    document.documentElement.classList.toggle('large', !!opts.large);
    document.documentElement.classList.toggle('no-mood', !opts.mood);
    if (!opts.mood) { document.documentElement.style.setProperty('--mood-e', '0'); }
  }
  function syncControls() {
    ctl.beeps.checked = opts.beeps; ctl.announce.value = opts.announce; ctl.haptics.checked = opts.haptics;
    ctl.click.checked = opts.click; ctl.mood.checked = opts.mood; ctl.large.checked = opts.large;
    ctl.anyOctave.checked = opts.anyOctave; ctl.clickTarget.checked = opts.clickTarget;
    ctl.volume.value = opts.volume; ctl.cueVolume.value = opts.cueVolume; ctl.bpm.value = opts.bpm;
    ctl.lyrics.value = opts.lyrics; ctl.lyricsMode.value = opts.lyricsMode; ctl.announceWords.checked = opts.announceWords;
    document.querySelector(`input[name="smoothing"][value="${opts.smoothing}"]`).checked = true;
    document.querySelector(`input[name="ref-source"][value="${opts.refSource}"]`).checked = true;
    const mod = document.querySelector(`input[name="modality"][value="${opts.modality}"]`);
    if (mod) mod.checked = true;
    syncGate(); setA4(opts.a4);
    engine.setSmoothing(opts.smoothing);
    tone.setVolume(opts.volume / 100); tone.cueVolume = opts.cueVolume / 100;
    applyClasses();
  }

  const bindCheck = (name) => ctl[name].addEventListener('change', () => { opts[name] = ctl[name].checked; applyClasses(); save(); });
  ['beeps', 'haptics', 'click', 'mood', 'large', 'anyOctave', 'clickTarget', 'announceWords'].forEach(bindCheck);
  ctl.anyOctave.addEventListener('change', () => renderTargetStatus(S.f));
  ctl.haptics.addEventListener('change', () => { if (opts.haptics) haptic(HAPTIC.hit, 'pulse'); });
  ctl.announce.addEventListener('change', () => { opts.announce = ctl.announce.value; S.ann.lastKey = null; save(); });
  ctl.a4.addEventListener('change', () => setA4(+ctl.a4.value));
  ctl.a4Range.addEventListener('input', () => setA4(+ctl.a4Range.value));
  ctl.gate.addEventListener('input', () => { opts.gate = +ctl.gate.value; syncGate(); save(); });
  ctl.volume.addEventListener('input', () => { opts.volume = +ctl.volume.value; tone.setVolume(opts.volume / 100); save(); });
  ctl.cueVolume.addEventListener('input', () => { opts.cueVolume = +ctl.cueVolume.value; tone.cueVolume = opts.cueVolume / 100; save(); });
  ctl.bpm.addEventListener('change', () => { opts.bpm = P.clamp(+ctl.bpm.value || 80, 40, 200); ctl.bpm.value = opts.bpm; save(); });
  ctl.lyrics.addEventListener('input', () => { opts.lyrics = ctl.lyrics.value; if (!lyr.running) { lyr.words = parseWords(); renderLyrics(); } save(); });
  ctl.lyricsMode.addEventListener('change', () => { opts.lyricsMode = ctl.lyricsMode.value; save(); });
  document.querySelectorAll('input[name="smoothing"]').forEach((r) => r.addEventListener('change', () => {
    opts.smoothing = r.value; engine.setSmoothing(r.value); save();
  }));
  document.querySelectorAll('input[name="ref-source"]').forEach((r) => r.addEventListener('change', () => {
    opts.refSource = r.value; if (tone.droneOn) tone.setDroneFreq(refFreq()); save();
  }));
  document.querySelectorAll('input[name="modality"]').forEach((r) => r.addEventListener('change', () => setModality(r.value)));

  function setModality(mode, quiet) {
    if (!PRESETS[mode]) return;
    opts.modality = mode;
    Object.assign(opts, PRESETS[mode]);
    S.ann.lastKey = null;
    syncControls();
    save();
    if (!quiet) announce(PRESET_LABEL[mode]);
  }

  $('haptic-support').textContent = canVibrate ? '' : '(this device can\'t vibrate, so an on-screen pulse is shown instead)';

  /* ======================= Keyboard shortcuts ======================= */

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const t = e.target;
    const tag = t.tagName;
    const textEntry = (tag === 'INPUT' && !['checkbox', 'radio', 'button', 'range'].includes(t.type)) ||
      tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
    if (textEntry) return;

    if (e.code === 'Space' || e.key === ' ') {
      // Keep native Space for focused controls (buttons, checkboxes, piano keys).
      if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'SUMMARY' || t.getAttribute('role') === 'button') return;
      e.preventDefault(); toggleMic(); return;
    }
    const k = e.key.toLowerCase();
    const map = {
      m: toggleMic, h: () => toggleHold(), r: restart, t: toggleTone, c: calibrate,
      p: playTarget, n: targetFromVoice, s: speakReading, l: toggleCues,
      '[': () => setTarget((S.target == null ? 60 : S.target) - 1),
      ']': () => setTarget((S.target == null ? 60 : S.target) + 1),
      1: () => { document.querySelector('input[name="modality"][value="ear"]').checked = true; setModality('ear'); },
      2: () => { document.querySelector('input[name="modality"][value="eye"]').checked = true; setModality('eye'); },
      3: () => { document.querySelector('input[name="modality"][value="combined"]').checked = true; setModality('combined'); },
    };
    if (map[k]) { e.preventDefault(); map[k](); }
  });

  /* ======================= Init ======================= */

  syncControls();
  setTarget(S.target, true);
  setRoving(S.target != null ? S.target : 60, false);
  lyr.words = parseWords();
  renderLyrics();
  clearReadout();
})();
