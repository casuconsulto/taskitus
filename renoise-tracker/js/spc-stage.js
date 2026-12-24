// spc-stage.js — full-stage voice view for player engines
// (oz dec 21 2026): spc/rsn (8 dsp voices) and gbs (4 apu
// voices) have no pattern grid, so screen real estate goes to
// voices: waveform history canvas, level bar, pitch/rate, pan,
// hardware indicators, mute/solo. no fake patterns; engine->
// module translation is future research, not this view.
//
// dom is built once and reused across tracks (8 cards, canvas
// per voice, no per-frame node churn). draw every raf (oz dec
// 21 chunky viz: 33ms cap juddered on 60hz), text readouts at
// 10hz, canvas size cached via resizeobserver, no layout reads
// in the draw path. reduced-motion drops to 2fps. indicators carry
// text labels + shape, never color alone (protanomaly rule).
const STATE_LABEL = {
  attack: 'atk', decay: 'dec', sustain: 'sus', release: 'rel',
};

function fmtRate(hz) {
  if (!hz) return '0khz';
  return hz >= 10000
    ? `${(hz / 1000).toFixed(1)}khz`
    : `${Math.round(hz)}hz`;
}
// dc offset of a min/max envelope: mean bucket midpoint.
// gb dac output is unipolar (digital 0 = +1, full = -1), so
// its waveform honestly sits on a dc pedestal; the stage
// draws the ac component around the central axis and labels
// it dc-removed (oz dec 21: origin at top feels odd). spc
// output is signed around zero and is not shifted.
export function dcOffsetFor(historyMin, historyMax) {
  const n = Math.min(historyMin?.length || 0,
    historyMax?.length || 0);
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += ((historyMin[i] || 0) + (historyMax[i] || 0)) / 2;
  }
  return sum / n;
}
function fmtPan(pan) {
  if (Math.abs(pan) < 0.08) return 'pan ctr';
  const side = pan < 0 ? 'L' : 'R';
  return `pan ${side}${Math.round(Math.abs(pan) * 100)}`;
}

export function createSpcStage(mount) {
  const root = document.createElement('section');
  root.id = 'spc-stage';
  root.className = 'spc-stage';
  root.setAttribute('aria-label', 'engine voices');
  root.hidden = true;

  const head = document.createElement('div');
  head.className = 'spc-stage-head';
  const headTitle = document.createElement('div');
  headTitle.className = 'spc-stage-title';
  const headMeta = document.createElement('div');
  headMeta.className = 'spc-stage-meta';
  head.append(headTitle, headMeta);

  const grid = document.createElement('div');
  grid.className = 'spc-voice-grid';

  const cards = [];
  for (let v = 0; v < 10; v++) {
    const card = document.createElement('article');
    card.className = 'spc-voice-card';
    card.dataset.voice = String(v);

    const top = document.createElement('div');
    top.className = 'spc-voice-top';
    const label = document.createElement('span');
    label.className = 'spc-voice-label';
    label.textContent = `v${v + 1}`;
    const state = document.createElement('span');
    state.className = 'spc-voice-state';
    state.textContent = 'rel';
    const srcn = document.createElement('span');
    srcn.className = 'spc-voice-srcn';
    srcn.textContent = 'src --';
    top.append(label, state, srcn);

    const canvas = document.createElement('canvas');
    canvas.className = 'spc-voice-wave';
    canvas.setAttribute('aria-label',
      `dsp voice ${v + 1} waveform history`);

    const envBar = document.createElement('div');
    envBar.className = 'spc-voice-env';
    envBar.setAttribute('aria-hidden', 'true');
    const envFill = document.createElement('div');
    envFill.className = 'spc-voice-env-fill';
    envBar.appendChild(envFill);

    const readout = document.createElement('div');
    readout.className = 'spc-voice-readout';
    readout.textContent = 'p:---- · 0khz · pan ctr';

    const flags = document.createElement('div');
    flags.className = 'spc-voice-flags';
    const flagEls = {};
    for (const [key, text, title] of [
      ['noise', '▦ noise', 'noise generator replaces sample'],
      ['pitchMod', '∿ pmod', 'pitch modulated by previous voice'],
      ['echoSend', '◎ echo', 'sent to echo unit'],
    ]) {
      const el = document.createElement('span');
      el.className = 'spc-voice-flag';
      el.textContent = text;
      el.title = title;
      el.dataset.on = 'false';
      flags.appendChild(el);
      flagEls[key] = el;
    }

    const btns = document.createElement('div');
    btns.className = 'spc-voice-btns';
    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'spc-voice-mute';
    muteBtn.textContent = 'mute';
    muteBtn.setAttribute('aria-pressed', 'false');
    muteBtn.setAttribute('aria-label', `mute dsp voice ${v + 1}`);
    const soloBtn = document.createElement('button');
    soloBtn.type = 'button';
    soloBtn.className = 'spc-voice-solo';
    soloBtn.textContent = 'solo';
    soloBtn.setAttribute('aria-pressed', 'false');
    soloBtn.setAttribute('aria-label', `solo dsp voice ${v + 1}`);
    btns.append(muteBtn, soloBtn);

    card.append(top, canvas, envBar, readout, flags, btns);
    grid.appendChild(card);
    cards.push({
      card, canvas, label, state, srcn, envFill, readout, flagEls,
      muteBtn, soloBtn, lastText: '', lastState: '',
      cw: 0, ch: 0, ctx: null, lastLevel: -1,
    });
  }

  const note = document.createElement('div');
  note.className = 'spc-stage-note';
  note.textContent = 'hardware snapshot playback — the driver ' +
    'program in the file is running the 8 dsp voices. no ' +
    'pattern grid exists to show.';

  root.append(head, grid, note);
  mount.appendChild(root);

  let player = null;
  let rafId = null;
  let lastDraw = 0;
  let lastTextDraw = 0;
  const drawStats = { draws: 0, lastDrawAt: 0 };
  root._drawStats = drawStats;
  let colors = null;
  let colorsAt = 0;
  const reducedMotion = window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)');

  function themeColors(now) {
    if (colors && now - colorsAt < 1000) return colors;
    colorsAt = now;
    const cs = getComputedStyle(document.documentElement);
    const get = (name, fallback) =>
      cs.getPropertyValue(name).trim() || fallback;
    colors = {
      wave: get('--accent-green', '#4c4'),
      waveDim: get('--text-dim', '#888'),
      centre: get('--border-color', '#444'),
      env: get('--accent-amber', '#ea0'),
    };
    return colors;
  }

  function drawCard(entry, snap, now, withText) {
    const { canvas } = entry;
    // size cached by resizeobserver (show() seeds it); dpr
    // capped 2 so traces are not chunky on retina either.
    const w = entry.cw || 160;
    const h = entry.ch || 48;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw; canvas.height = bh;
    }
    const ctx = entry.ctx || (entry.ctx = canvas.getContext('2d'));
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const c = themeColors(now);
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = c.centre;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
    let hist = snap.history || snap.waveform || [];
    let histMin = snap.historyMin || hist;
    let histMax = snap.historyMax || hist;
    if (hist && hist.min && hist.max) {
      // nsf ring object {min,max,head}: rotate into scratch.
      if (!entry.scratchMin) {
        entry.scratchMin = new Float32Array(256);
        entry.scratchMax = new Float32Array(256);
      }
      for (let j = 0; j < 256; j++) {
        const at = (hist.head + j) & 255;
        entry.scratchMin[j] = hist.min[at];
        entry.scratchMax[j] = hist.max[at];
      }
      histMin = entry.scratchMin; histMax = entry.scratchMax;
      hist = histMax;
    }
    const n = hist.length;
    // central axis is zero. dc-offset sources (gbs) are
    // drawn dc-removed: envelope midpoint mean subtracted,
    // asymmetry preserved, flat dc collapses to the axis.
    const offset = snap.dcOffset
      ? dcOffsetFor(histMin, histMax) : 0;
    const amp = h / 2 - 1;
    const yOf = (v) => h / 2 -
      Math.max(-1, Math.min(1, (v || 0) - offset)) * amp;
    if (n > 1) {
      // min/max envelope, one bucket per vertex: symmetric
      // around the axis unless the signal genuinely isn't.
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = i * (w - 1) / (n - 1);
        const y = yOf(histMax[i]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      for (let i = n - 1; i >= 0; i--) {
        ctx.lineTo(i * (w - 1) / (n - 1), yOf(histMin[i]));
      }
      ctx.closePath();
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = snap.muted ? c.waveDim : c.wave;
      ctx.fill();
      ctx.globalAlpha = 1;
      // midpoint trace over the envelope.
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = i * (w - 1) / (n - 1);
        const y = yOf(((histMin[i] || 0) + (histMax[i] || 0)) / 2);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = snap.muted ? c.waveDim : c.wave;
      ctx.lineWidth = 1.5;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    const level = snap.env != null ? snap.env
      : snap.meter != null ? Math.min(1, Math.abs(snap.meter) * 3)
      : Math.min(1, (snap.volume || 0) / 15);
    const levelQ = Math.round(level * 200) / 200;
    if (entry.lastLevel !== levelQ) {
      entry.lastLevel = levelQ;
      entry.envFill.style.transform = `scaleX(${levelQ})`;
    }
    if (!withText) return;
    const stateText = STATE_LABEL[snap.state] || snap.state ||
      (snap.enabled ? 'on' : 'off');
    if (entry.lastState !== stateText) {
      entry.lastState = stateText;
      entry.state.textContent = stateText;
      entry.card.dataset.state = snap.state;
    }
    const isGbs = snap.kind && snap.frequency != null;
    const isGeneric = !isGbs && typeof snap.readout === 'string';
    const pan = snap.pan != null ? snap.pan
      : snap.panLeft && !snap.panRight ? -1
      : snap.panRight && !snap.panLeft ? 1 : 0;
    const text = isGeneric
      ? `${snap.name} · ${snap.readout} · ${fmtPan(pan)}`
      : isGbs
      ? `${snap.name} · ${fmtRate(snap.frequency)} · ${fmtPan(pan)}` +
        (snap.kind === 'wave' ? ` · lvl ${snap.waveLevel}`
          : snap.kind === 'noise' ? ' · lfsr'
          : ` · duty ${snap.duty}`) + ' · dc removed'
      : `p:${snap.pitch.toString(16).padStart(4, '0')}` +
        ` · ${fmtRate(snap.rateHz)} · ${fmtPan(pan)}` +
        (snap.adsr ? ' · adsr' : ' · gain');
    if (entry.lastText !== text) {
      entry.lastText = text;
      entry.readout.textContent = text;
      entry.srcn.textContent = isGeneric
        ? (snap.kind || 'voice')
        : isGbs
        ? (snap.dac ? 'dac on' : 'dac off')
        : `src ${snap.srcn.toString(16).padStart(2, '0')}`;
      const flags = isGeneric
        ? { noise: /noise/.test(snap.name || ''),
            pitchMod: snap.kind === 'fm',
            echoSend: /dac/.test(snap.readout || '') }
        : isGbs
        ? { noise: snap.kind === 'noise',
            pitchMod: snap.kind === 'pulse-sweep',
            echoSend: snap.kind === 'wave' }
        : snap;
      for (const key of ['noise', 'pitchMod', 'echoSend']) {
        entry.flagEls[key].dataset.on = String(!!flags[key]);
      }
    }
    entry.card.classList.toggle('muted', snap.muted);
    entry.card.classList.toggle('sounding', level > 0.01);
  }

  function syncButtons() {
    if (!player) return;
    cards.forEach((entry, v) => {
      const muted = player.voiceMuted(v);
      const soloed = player.voiceSoloed(v);
      entry.muteBtn.setAttribute('aria-pressed', String(muted));
      entry.muteBtn.classList.toggle('active', muted);
      entry.soloBtn.setAttribute('aria-pressed', String(soloed));
      entry.soloBtn.classList.toggle('active', soloed);
      entry.card.classList.toggle('soloed', soloed);
    });
  }

  cards.forEach((entry, v) => {
    entry.muteBtn.addEventListener('click', () => {
      if (!player) return;
      player.setVoiceMuted(v, !player.voiceMuted(v));
      syncButtons();
      drawOnce();
    });
    entry.soloBtn.addEventListener('click', () => {
      if (!player) return;
      player.setVoiceSolo(v, !player.voiceSoloed(v));
      syncButtons();
      drawOnce();
    });
  });

  function drawOnce(forceText = false) {
    if (!player || root.hidden) return;
    const now = performance.now();
    const withText = forceText || now - lastTextDraw >= 100;
    if (withText) lastTextDraw = now;
    const snaps = player.voiceSnapshot();
    cards.forEach((entry, v) => {
      entry.card.hidden = v >= snaps.length;
      if (snaps[v]) drawCard(entry, snaps[v], now, withText);
    });
    drawStats.draws++;
    drawStats.lastDrawAt = now;
  }

  function loop() {
    rafId = null;
    if (root.hidden || !player) return;
    if (document.hidden) {
      rafId = requestAnimationFrame(loop);
      return;
    }
    const now = performance.now();
    const interval = reducedMotion && reducedMotion.matches
      ? 500 : 0;
    if (now - lastDraw >= interval) {
      lastDraw = now;
      drawOnce();
    }
    rafId = requestAnimationFrame(loop);
  }
  function seedCanvasSizes() {
    for (const entry of cards) {
      const r = entry.canvas.getBoundingClientRect();
      if (r.width > 0) {
        entry.cw = Math.max(40, Math.floor(r.width));
        entry.ch = Math.max(24, Math.floor(r.height));
      }
    }
  }
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const entry = cards.find((c) => c.canvas === e.target);
        if (entry && e.contentRect.width > 0) {
          entry.cw = Math.max(40, Math.floor(e.contentRect.width));
          entry.ch = Math.max(24, Math.floor(e.contentRect.height));
        }
      }
    });
    for (const entry of cards) ro.observe(entry.canvas);
  }
  function startLoop() {
    if (rafId === null) rafId = requestAnimationFrame(loop);
  }
  function stopLoop() {
    if (rafId !== null) cancelAnimationFrame(rafId);
    rafId = null;
  }

  return {
    element: root,
    show(nextPlayer, metadata, fileName, kind = 'spc') {
      player = nextPlayer;
      const m = metadata || {};
      const isGbs = kind === 'gbs';
      const isNsf = kind === 'nsf';
      const isVgm = kind === 'vgm';
      const isSid = kind === 'sid';
      const voiceNames = (isNsf || isVgm || isSid) && player.voiceSnapshot ?
        player.voiceSnapshot().map((v) => v.name) : null;
      const voiceShown = (isNsf || isVgm || isSid)
        ? Math.min(10, voiceNames?.length || 5) : 8;
      root.dataset.engine = kind;
      grid.classList.toggle('voices-4', isGbs);
      grid.classList.toggle('voices-10', isVgm);
      cards.forEach((entry, v) => {
        entry.label.textContent = isGbs
          ? ['pulse 1', 'pulse 2', 'wave', 'noise'][v] || `v${v + 1}`
          : (isNsf || isVgm || isSid) ? voiceNames?.[v] || `v${v + 1}`
          : `v${v + 1}`;
        entry.card.hidden = (isGbs && v >= 4) ||
          ((isNsf || isVgm || isSid) && v >= voiceShown) ||
          (!isGbs && !isNsf && !isVgm && !isSid && v >= 8);
        entry.lastText = '';
        entry.lastState = '';
      });
      note.textContent = isSid
        ? 'c64 driver playback — the 6510 program in the file ' +
          'is running the sid voices. no pattern grid exists ' +
          'to show. subsongs queue in the explorer.' +
          (m.warnings && m.warnings.length
            ? ` ${m.warnings.join('; ')}.` : '')
        : isVgm
        ? 'vgm register-log playback — sn76489 psg + ym2612 fm ' +
          'voices from the command stream. no pattern grid ' +
          'exists to show.' +
          (m.unsupportedChips && m.unsupportedChips.length
            ? ` unsupported chips in this file (silent, named): ` +
              `${m.unsupportedChips.join(', ')}.`
            : '')
        : isNsf
        ? 'nes driver playback — the 6502 program in the file ' +
          'is running the apu voices. no pattern grid exists ' +
          'to show. subsongs queue in the explorer.'
        : isGbs
        ? 'game boy driver playback — the program in the file ' +
          'is running the 4 apu voices. no pattern grid exists ' +
          'to show. subsongs queue in the explorer. waveforms ' +
          'are dc-removed around the central axis (gb dac ' +
          'output is unipolar).'
        : 'hardware snapshot playback — the driver program in ' +
          'the file is running the 8 dsp voices. no pattern ' +
          'grid exists to show.';
      const title = (m.title || fileName || kind).toLowerCase();
      const game = (m.game || m.system || (isGbs ? 'game boy' : isNsf ? 'nes' : isVgm ? 'sega' : isSid ? 'commodore 64' : 'super nintendo')).toLowerCase();
      const artist = (m.artist || '').toLowerCase();
      headTitle.textContent = `${title} — ${game}`;
      const dur = player.duration;
      headMeta.textContent = [
        artist, m.dumper ? `dumped by ${m.dumper.toLowerCase()}` : '',
        isVgm ? `${Math.round(dur)}s total + one loop`
          : isGbs || isSid ? `${Math.round(dur)}s policy cap (no tag duration)`
          : dur ? `${Math.round(dur)}s tag duration+fade`
          : 'loops (no tag duration)',
        fileName || '',
      ].filter(Boolean).join(' · ');
      root.hidden = false;
      seedCanvasSizes();
      syncButtons();
      drawOnce(true);
      startLoop();
    },
    hide() {
      root.hidden = true;
      player = null;
      stopLoop();
    },
    refresh() { syncButtons(); drawOnce(); },
  };
}
