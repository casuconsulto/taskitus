// spc-stage.js — full-stage voice view for player engines
// (oz dec 21 2026): spc/rsn (8 dsp voices) and gbs (4 apu
// voices) have no pattern grid, so screen real estate goes to
// voices: waveform history canvas, level bar, pitch/rate, pan,
// hardware indicators, mute/solo. no fake patterns; engine->
// module translation is future research, not this view.
//
// dom is built once and reused across tracks (8 cards, canvas
// per voice, no per-frame node churn). draw capped ~30fps,
// reduced-motion drops to 2fps level traces. indicators carry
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
  for (let v = 0; v < 8; v++) {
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

  function drawCard(entry, snap, now) {
    const { canvas } = entry;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(40, Math.floor(rect.width));
    const h = Math.max(24, Math.floor(rect.height));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w; canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const c = themeColors(now);
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = c.centre;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
    const hist = snap.history || snap.waveform || [];
    ctx.beginPath();
    for (let x = 0; x < w; x++) {
      const val = hist[Math.floor(x * hist.length / w)] || 0;
      const y = h / 2 - val * (h / 2 - 1);
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = snap.muted ? c.waveDim : c.wave;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const level = snap.env != null ? snap.env
      : Math.min(1, (snap.volume || 0) / 15);
    entry.envFill.style.width =
      `${Math.round(level * 100)}%`;
    const stateText = STATE_LABEL[snap.state] || snap.state ||
      (snap.enabled ? 'on' : 'off');
    if (entry.lastState !== stateText) {
      entry.lastState = stateText;
      entry.state.textContent = stateText;
      entry.card.dataset.state = snap.state;
    }
    const isGbs = snap.kind && snap.frequency != null;
    const pan = snap.pan != null ? snap.pan
      : snap.panLeft && !snap.panRight ? -1
      : snap.panRight && !snap.panLeft ? 1 : 0;
    const text = isGbs
      ? `${snap.name} · ${fmtRate(snap.frequency)} · ${fmtPan(pan)}` +
        (snap.kind === 'wave' ? ` · lvl ${snap.waveLevel}`
          : snap.kind === 'noise' ? ' · lfsr'
          : ` · duty ${snap.duty}`)
      : `p:${snap.pitch.toString(16).padStart(4, '0')}` +
        ` · ${fmtRate(snap.rateHz)} · ${fmtPan(pan)}` +
        (snap.adsr ? ' · adsr' : ' · gain');
    if (entry.lastText !== text) {
      entry.lastText = text;
      entry.readout.textContent = text;
      entry.srcn.textContent = isGbs
        ? (snap.dac ? 'dac on' : 'dac off')
        : `src ${snap.srcn.toString(16).padStart(2, '0')}`;
      const flags = isGbs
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

  function drawOnce() {
    if (!player || root.hidden) return;
    const now = performance.now();
    const snaps = player.voiceSnapshot();
    cards.forEach((entry, v) => {
      entry.card.hidden = v >= snaps.length;
      if (snaps[v]) drawCard(entry, snaps[v], now);
    });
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
      ? 500 : 33;
    if (now - lastDraw >= interval) {
      lastDraw = now;
      drawOnce();
    }
    rafId = requestAnimationFrame(loop);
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
      root.dataset.engine = kind;
      grid.classList.toggle('voices-4', isGbs);
      cards.forEach((entry, v) => {
        entry.label.textContent = isGbs
          ? ['pulse 1', 'pulse 2', 'wave', 'noise'][v] || `v${v + 1}`
          : `v${v + 1}`;
        entry.card.hidden = isGbs && v >= 4;
        entry.lastText = '';
        entry.lastState = '';
      });
      note.textContent = isGbs
        ? 'game boy driver playback — the program in the file ' +
          'is running the 4 apu voices. no pattern grid exists ' +
          'to show. subsongs queue in the explorer.'
        : 'hardware snapshot playback — the driver program in ' +
          'the file is running the 8 dsp voices. no pattern ' +
          'grid exists to show.';
      const title = (m.title || fileName || kind).toLowerCase();
      const game = (m.game || (isGbs ? 'game boy' : 'super nintendo')).toLowerCase();
      const artist = (m.artist || '').toLowerCase();
      headTitle.textContent = `${title} — ${game}`;
      const dur = player.duration;
      headMeta.textContent = [
        artist, m.dumper ? `dumped by ${m.dumper.toLowerCase()}` : '',
        isGbs ? `${Math.round(dur)}s policy cap (no tag duration)`
          : dur ? `${Math.round(dur)}s tag duration+fade`
          : 'loops (no tag duration)',
        fileName || '',
      ].filter(Boolean).join(' · ');
      root.hidden = false;
      syncButtons();
      drawOnce();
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
