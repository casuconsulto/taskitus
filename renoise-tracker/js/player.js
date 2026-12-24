// trackist player mode — still Trackist, without editing
// (oz, Dec 11 2026).
//
// one app, two modes. /player deep-links player mode (vercel
// rewrite to this same index; pre-paint script in index.html sets
// data-mode before css), ?mode=player works too, root defaults to
// tracker. the toggle switches without reload or interrupting
// playback: loaded song, position, theme/palette/font all carry
// over; url updates via history API. mute/solo is session state
// in the audio engine, persists across the toggle, resets on
// song load, never writes into the song/autosave.
//
// player surfaces: explorer as a main surface (the drawer's
// panel-files node is moved into the player slot, same wiring),
// song info as liner notes, a reserved visualizer band drawing
// the real master waveform (analyser tap in js/audio.js), a
// per-channel mixer (amplitude meters + rolling level history
// from per-track analyser taps, mute/solo live — module files
// are inherently multitrack), and the read-only pattern shrunk
// by css so more lines/channels fit. no nano, piano, field
// sheet, record, new or save in player mode; load local stays.
// transport moves to the pinned bottom bar; theme + mode toggle
// stay pinned in the header.
//
// rendering pauses when the tab is hidden or playback is stopped
// (one idle frame is drawn, then a slow poll notices play).
//
// permanent song urls + shuffle/repeat (oz, Dec 11 2026):
// every library/demo song links directly in BOTH modes.
// canonical id is the la.playa-pattern short id (oz, Dec 11
// ~19:12): deterministic 8-char base62 from SHA-256 of the
// semantic chiptunes.json id, precomputed in js/short-ids.js
// (tools/gen-short-ids.py):
//   player:  /player/AUJwv9Mo   (dead feelings)
//   editor:  /AUJwv9Mo          (root /:id, oz Dec 11 ~18:55)
// aliases resolve and canonicalize to the short form:
// semantic /player/xm-138, /xm-138, /tracker/xm-138, artist-
// title slug /player/carter-dead-feelings, /carter-dead-
// feelings, legacy ?song= / #hash forms. url updates always
// emit the short canonical; share opens a variant picker
// (oz, Dec 11 ~19:34) -- short / slug / semantic -- the
// picked variant is remembered as preferred and is what
// system share + long-press quick-copy use. vercel.json
// rewrites were curl-verified live returning 200 under
// rootDirectory=dist.
// RESERVED id namespace for future server-side project storage
// (projects stored beyond IndexedDB/local, e.g. EC2): p-<id> and
// proj-<id> will resolve through the same urls; no backend yet,
// unknown ids (incl. reserved ones) fail gracefully below.
// local/user/new songs have no permanent url and say so.
//
// shuffle/repeat semantics (player transport; repeat replaces
// the tracker LOOP control in player mode, repeat-one is exactly
// LOOP: SONG; tracker loop mode is restored on toggle back):
//   context = explorer filter pill (+ search narrowing):
//     DEMO = six demos, ALL = library + demo.xrns, format pill =
//     that format, USER = device-local user files.
//   repeat off: play through context in order, stop at the end.
//   repeat all: advance through context, wrap forever.
//   repeat one: loop the current song (manual next still moves).
//   shuffle: next is random from context, never the current song
//     when alternatives exist; with repeat off each context song
//     plays once before stopping, with repeat all it is endless.
//   manual next/prev wrap; prev first walks play history.
// prefs persist in localStorage; mediaSession next/previous use
// the queue in player mode, sequence jumps in tracker mode.

import { shortIdFor, slugFor, semanticIdFor } from './short-ids.js?v=player-share-variants-1';

function el(id) { return document.getElementById(id); }
function app() { return window.trackerApp || null; }
export function mode() {
  return document.documentElement.dataset.mode === 'player' ? 'player' : 'tracker';
}

let rafId = null;
let pollId = null;
let channelHistory = []; // per song-track index: rolling rms levels
let lastSongRef = null;
let lastTrackCount = -1;
const HISTORY_LEN = 48;

// mixer display modes (oz, Dec 11 ~18:22): tapping a strip's
// display switches THAT strip between rolling amplitude
// (center-aligned stereo history, L mirrored above the centre
// line, R below, FL Studio mixer style, scrolling) and live
// waveform (oscilloscope). choice persists per track index in
// localStorage (channel 3 stays waveform across songs -- the
// strip is the unit oz tapped). default rolling. stereo comes
// from lazy splitter taps in audio.js, read only for strips
// on screen; a mono channel mirrors symmetrically.
const MIXER_DISPLAY_KEY = 'trackistPlayerMixerDisplay';
let mixerDisplayModes = {};
try {
  mixerDisplayModes = JSON.parse(
    localStorage.getItem(MIXER_DISPLAY_KEY) || '{}') || {};
} catch (e) { mixerDisplayModes = {}; }
function mixerDisplayMode(index) {
  return mixerDisplayModes[index] === 'waveform'
    ? 'waveform' : 'rolling';
}
function setMixerDisplayMode(index, modeName) {
  if (modeName === 'waveform') mixerDisplayModes[index] = 'waveform';
  else delete mixerDisplayModes[index];
  try {
    localStorage.setItem(MIXER_DISPLAY_KEY,
      JSON.stringify(mixerDisplayModes));
  } catch (e) {}
  const strip = document.querySelector(
    `.player-chan[data-track-index="${index}"]`);
  if (strip) applyStripDisplayMode(strip, index);
  return mixerDisplayMode(index);
}
function applyStripDisplayMode(strip, index) {
  const modeName = mixerDisplayMode(index);
  strip.dataset.displayMode = modeName;
  const canvas = strip.querySelector('.player-chan-wave');
  if (canvas) {
    canvas.setAttribute('aria-pressed',
      String(modeName === 'waveform'));
    canvas.setAttribute('aria-label',
      `Channel ${index + 1} display: ${modeName === 'waveform'
        ? 'waveform' : 'rolling stereo amplitude'} — tap to switch`);
    canvas.title = modeName === 'waveform'
      ? 'Waveform — tap for rolling stereo amplitude'
      : 'Rolling stereo amplitude — tap for waveform';
  }
}
// pure geometry: history columns -> mirrored bar rects around
// the centre line (left up, right down), oldest at left.
export function rollingStereoBars(histL, histR, w, h) {
  const bars = [];
  const n = Math.max(histL.length, histR.length, 1);
  const colW = w / n;
  const mid = h / 2;
  for (let k = 0; k < n; k++) {
    const l = Math.min(1, Math.max(0, histL[k] || 0));
    const r = Math.min(1, Math.max(0, histR[k] || 0));
    if (l > 0) bars.push({ x: k * colW, y: mid - l * mid,
      w: Math.max(1, colW - 0.5), h: l * mid, side: 'left' });
    if (r > 0) bars.push({ x: k * colW, y: mid,
      w: Math.max(1, colW - 0.5), h: r * mid, side: 'right' });
  }
  return bars;
}
const waveBuf = new Float32Array(1024);

function sequencerTracks(a) {
  if (!a || !a.song) return [];
  const out = [];
  a.song.tracks.forEach((t, i) => {
    if (t.type === 'SequencerTrack') out.push({ track: t, index: i });
  });
  return out.length ? out : a.song.tracks.map((t, i) => ({ track: t, index: i }));
}

function updateSongInfo() {
  const a = app();
  const title = el('player-song-title');
  if (!title) return;
  if (!a || !a.song) {
    title.textContent = 'no song loaded';
    el('player-song-meta').textContent = '';
    el('player-song-instruments').textContent = '';
    el('player-song-message').hidden = true;
    return;
  }
  const g = a.song.global || {};
  const item = a.selectedVfsItem || null;
  title.textContent = `${g.songName || 'Untitled'} — ${g.artist || 'Unknown'}`;
  const fmt = (item && item.format) ||
    (item && item.name && item.name.includes('.')
      ? item.name.split('.').pop() : 'xrns');
  const chans = sequencerTracks(a).length;
  el('player-song-meta').textContent =
    `${String(fmt).toUpperCase()} · ${chans} channels · ` +
    `${a.song.patterns.length} patterns · ${a.song.instruments.length} instruments · ` +
    `${Math.round(g.bpm || 0)} BPM`;
  const msg = el('player-song-message');
  const text = item && item.message ? String(item.message).trim() : '';
  msg.hidden = !text;
  msg.textContent = text;
  const names = a.song.instruments
    .map((inst, i) => `${String(i).padStart(2, '0')} ${inst.name || ''}`.trim())
    .filter((s) => s.length > 3);
  // one instrument per line: the liner-notes region scrolls, so
  // the list reads as a list instead of a clipped single line
  el('player-song-instruments').textContent = names.join('\n');
}

// cached mixer strips + on-screen flags (dec 24 lag
// investigation): drawMeters used to querySelector two
// children and read getBoundingClientRect/offsetParent for
// every strip at ~30fps — layout reads interleaved with
// meter/canvas writes, forcing style+layout in the frame
// that also scrolls the pattern grid. parts are cached at
// build; visibility comes from an IntersectionObserver
// rooted at the mixer wrap (plan-css display:none strips
// report not-intersecting), so the meter loop reads no
// geometry at all.
let mixerStrips = [];
let stripObserver = null;
function buildMixer() {
  const a = app();
  const wrap = el('player-mixer');
  if (!wrap) return;
  wrap.innerHTML = '';
  channelHistory = [];
  mixerStrips = [];
  if (stripObserver) { stripObserver.disconnect(); stripObserver = null; }
  if (typeof IntersectionObserver !== 'undefined') {
    stripObserver = new IntersectionObserver((entries) => {
      for (const e of entries) e.target._onScreen = e.isIntersecting;
    }, { root: wrap });
  }
  if (!a || !a.song) return;
  for (const { track, index } of sequencerTracks(a)) {
    channelHistory[index] = {
      left: new Array(HISTORY_LEN).fill(0),
      right: new Array(HISTORY_LEN).fill(0) };
    const strip = document.createElement('div');
    strip.className = 'player-chan';
    strip.dataset.trackIndex = String(index);

    const label = document.createElement('div');
    label.className = 'player-chan-label';
    label.textContent = `${String(index + 1).padStart(2, '0')} ${track.name || ''}`;
    label.title = track.name || '';

    const canvas = document.createElement('canvas');
    canvas.className = 'player-chan-wave';
    canvas.width = 96; canvas.height = 28;
    canvas.setAttribute('role', 'button');
    canvas.tabIndex = 0;
    const toggleDisplay = () => {
      const next = mixerDisplayMode(index) === 'waveform'
        ? 'rolling' : 'waveform';
      setMixerDisplayMode(index, next);
      toastOnce(`mixer-display:${next}`,
        `channel ${index + 1} ${next === 'waveform'
          ? 'waveform' : 'rolling amplitude'}`);
      drawMeters();
    };
    canvas.addEventListener('click', toggleDisplay);
    canvas.addEventListener('keydown', (e) => {
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault(); toggleDisplay();
      }
    });

    const meter = document.createElement('div');
    meter.className = 'player-chan-meter';
    const fill = document.createElement('div');
    fill.className = 'player-chan-meter-fill';
    meter.appendChild(fill);

    const btns = document.createElement('div');
    btns.className = 'player-chan-btns';
    const btnMute = document.createElement('button');
    btnMute.type = 'button';
    btnMute.className = 'player-chan-btn player-mute-btn';
    btnMute.textContent = 'M';
    btnMute.title = `Mute channel ${index + 1}`;
    btnMute.setAttribute('aria-pressed', String(a.audio.mutedTracks.has(index)));
    btnMute.classList.toggle('active', a.audio.mutedTracks.has(index));
    btnMute.addEventListener('click', () => {
      const on = !a.audio.mutedTracks.has(index);
      a.audio.setTrackMuted(index, on);
      btnMute.classList.toggle('active', on);
      btnMute.setAttribute('aria-pressed', String(on));
      strip.classList.toggle('muted', on);
    });
    const btnSolo = document.createElement('button');
    btnSolo.type = 'button';
    btnSolo.className = 'player-chan-btn player-solo-btn';
    btnSolo.textContent = 'S';
    btnSolo.title = `Solo channel ${index + 1}`;
    btnSolo.setAttribute('aria-pressed', String(a.audio.soloTracks.has(index)));
    btnSolo.classList.toggle('active', a.audio.soloTracks.has(index));
    btnSolo.addEventListener('click', () => {
      const on = !a.audio.soloTracks.has(index);
      a.audio.setTrackSolo(index, on);
      btnSolo.classList.toggle('active', on);
      btnSolo.setAttribute('aria-pressed', String(on));
      strip.classList.toggle('soloed', on);
    });
    strip.classList.toggle('muted', a.audio.mutedTracks.has(index));
    strip.classList.toggle('soloed', a.audio.soloTracks.has(index));
    btns.appendChild(btnMute);
    btns.appendChild(btnSolo);

    strip.appendChild(label);
    strip.appendChild(canvas);
    applyStripDisplayMode(strip, index);
    strip.appendChild(meter);
    strip.appendChild(btns);
    // cached parts for drawMeters (see mixerStrips note);
    // _onScreen defaults true until the observer's first
    // callback lands, so meters never start blank
    strip._fill = fill;
    strip._canvas = canvas;
    strip._ctx = canvas.getContext('2d');
    strip._onScreen = true;
    mixerStrips.push(strip);
    wrap.appendChild(strip);
    if (stripObserver) stripObserver.observe(strip);
  }
  lastSongRef = a.song;
  lastTrackCount = a.song.tracks.length;
}

// mixer scroll direction (oz, Dec 11): since the mixer bars
// live in the bottom band now, strips may either stay one
// sideways-scrolling row (horizontal, the default) or wrap
// into rows and scroll vertically -- either way constrained
// to the footer band, never spilling down the page. the
// choice persists; css keys off data-player-mixer-scroll.
// ONE toggle button cycles SIDE/WRAP (oz, Dec 11), label
// shows the current mode, and it lives in the compact fields
// row -- never in the visualizer row, which is full width.
const MIXER_SCROLL_KEY = 'trackistPlayerMixerScroll';
let mixerScroll = 'horizontal';
try {
  if (localStorage.getItem(MIXER_SCROLL_KEY) === 'vertical') {
    mixerScroll = 'vertical';
  }
} catch (e) {}
function applyMixerScroll() {
  document.documentElement.dataset.playerMixerScroll = mixerScroll;
  const btn = el('btn-mixer-scroll-toggle');
  if (!btn) return;
  const wrap = mixerScroll === 'vertical';
  btn.textContent = wrap ? '↕ WRAP' : '↔ SIDE';
  btn.setAttribute('aria-pressed', String(wrap));
  btn.classList.toggle('active', wrap);
  btn.title = wrap
    ? 'Mixer scroll: strips wrap, scrolls down inside the footer (WRAP) — tap for one sideways row'
    : 'Mixer scroll: one row sideways (SIDE) — tap for wrap + vertical scroll';
}
function toggleMixerScroll() {
  setMixerScroll(mixerScroll === 'vertical' ? 'horizontal' : 'vertical');
}
function setMixerScroll(dir) {
  if (dir !== 'horizontal' && dir !== 'vertical') return;
  mixerScroll = dir;
  try { localStorage.setItem(MIXER_SCROLL_KEY, dir); } catch (e) {}
  applyMixerScroll();
  const wrap = el('player-mixer');
  if (wrap) { wrap.scrollLeft = 0; wrap.scrollTop = 0; }
}

// AUTO is the intelligent automatic display (oz, Dec 11):
// adaptive field fit + empty track hiding + per-column
// empty hiding + PER-TRACK field gating, all recomputed per
// pattern: a field displays on a track only if that track
// actually uses it somewhere in the pattern (FX all zero on
// a track = no FX shown for that track, however much FX the
// neighbouring tracks carry). manual field toggles override
// field ELIGIBILITY only; per-track content gating stays
// sane under manual too (a field switched on shows only on
// tracks that use it) unless EMPTY is on, which shows every
// track, column and eligible field. AUTO returns to
// intelligent automatic.
//
// empty tracks + columns hidden in player (oz, Dec 11): a sequencer
// track with no notes/effects/values in any line of the
// CURRENT pattern is hidden from the player pattern, so the
// display budget goes to tracks that are actually playing.
// recomputed on pattern change / playback advance / pattern
// re-render; adaptive field fit budgets by visible count.
// per-column too: each note column and effect column is
// evaluated across every line of the current pattern -- a
// column with no content anywhere in the pattern for that
// track is hidden (headers too), a column with content
// anywhere is shown. demo.xrns is the poster child: one
// track, 12 note columns, most of them --- forever, FX
// 00 0000 on the last -- all of that leaves the display.
// SHOW EMPTY toggle (persisted, default hide) brings tracks
// and columns back. mixer strips follow the same toggle for coherence --
// hidden, not removed, so mute/solo state is preserved; a
// strip with mute/solo active stays visible so its state is
// always reachable. an all-empty pattern shows everything
// (hiding all tracks would leave a blank player). editor
// unchanged: classes only bite under data-mode="player".
const SHOW_EMPTY_KEY = 'trackistPlayerShowEmpty';
let showEmptyTracks = false;
try {
  showEmptyTracks = localStorage.getItem(SHOW_EMPTY_KEY) === 'true';
} catch (e) {}
let lastEmptyPatIdx = -1;
let lastApplySig = null;
let lastApplySong = null;
let lastEmptySongRef = null;

function noteColumnEmpty(nc) {
  if (!nc) return true;
  const blank = (v, empties) => !v || empties.includes(String(v).trim());
  return blank(nc.note, ['---', '..']) &&
    blank(nc.instrument, ['..']) && blank(nc.volume, ['..']) &&
    blank(nc.panning, ['..']) && blank(nc.delay, ['..']);
}
function effectColumnEmpty(ec) {
  if (!ec) return true;
  const blank = (v) => !v || /^[.0]+$/.test(String(v).trim());
  return blank(ec.number) && blank(ec.value);
}
// pure: which sequencer tracks are empty in one pattern
export function computeEmptyTracks(song, patIdx) {
  const empty = [], visible = [];
  if (!song || !song.patterns || !song.tracks) return { empty, visible };
  const pat = song.patterns[patIdx];
  song.tracks.forEach((track, i) => {
    if (track.type && track.type !== 'SequencerTrack') return;
    const pTrack = pat && pat.tracks ? pat.tracks[i] : null;
    // model stores lines keyed by lineIndex (sparse object),
    // not an array; plain-object fixtures may use either
    const rawLines = (pTrack && pTrack.lines) || [];
    const lines = Array.isArray(rawLines)
      ? rawLines : Object.values(rawLines);
    const isEmpty = lines.every((line) => !line ||
      (line.noteColumns || []).every(noteColumnEmpty) &&
      (line.effectColumns || []).every(effectColumnEmpty));
    (isEmpty ? empty : visible).push(i);
  });
  return { empty, visible };
}
// pure: which columns of each sequencer track are empty in
// one pattern. a column is content if ANY line carries a
// non-blank value in it; fx 00/0000 everywhere is empty.
export function computeEmptyColumns(song, patIdx) {
  const tracks = {};
  let emptyColumns = 0, visibleColumns = 0;
  if (!song || !song.patterns || !song.tracks) {
    return { tracks, emptyColumns, visibleColumns };
  }
  const pat = song.patterns[patIdx];
  song.tracks.forEach((track, i) => {
    if (track.type && track.type !== 'SequencerTrack') return;
    const pTrack = pat && pat.tracks ? pat.tracks[i] : null;
    const rawLines = (pTrack && pTrack.lines) || [];
    const lines = (Array.isArray(rawLines)
      ? rawLines : Object.values(rawLines)).filter(Boolean);
    const colCount = (declared, key) => Math.max(declared || 0,
      lines.reduce((m, l) => Math.max(m, (l[key] || []).length), 0), 1);
    const noteCount = colCount(track.visibleNoteColumns, 'noteColumns');
    const fxCount = colCount(track.visibleEffectColumns, 'effectColumns');
    const note = [], fx = [];
    for (let c = 0; c < noteCount; c++) {
      note.push(lines.every((l) =>
        noteColumnEmpty((l.noteColumns || [])[c])));
    }
    for (let c = 0; c < fxCount; c++) {
      fx.push(lines.every((l) =>
        effectColumnEmpty((l.effectColumns || [])[c])));
    }
    const visibleNote = note.flatMap((e, c) => e ? [] : [c]);
    const visibleFx = fx.flatMap((e, c) => e ? [] : [c]);
    emptyColumns += (noteCount - visibleNote.length) +
      (fxCount - visibleFx.length);
    visibleColumns += visibleNote.length + visibleFx.length;
    tracks[i] = { note, fx, visibleNote, visibleFx, noteCount, fxCount };
  });
  return { tracks, emptyColumns, visibleColumns };
}
// per-track field content (oz, Dec 11, watching dead
// feelings): which fields does THIS track use anywhere in
// the current pattern? meaningful = a value that does
// something: instrument/volume/pan set at all (00 counts --
// instrument 0, volume cut, hard-left pan are real values),
// delay nonzero (00 = no delay), effect number or value
// nonzero in any effect column (00/0000 throughout = the
// track does not use FX, display nothing for it).
function fieldSet(v) {
  return !!v && !['..', '---'].includes(String(v).trim());
}
function fieldNonzero(v) {
  return !!v && !/^[.0]+$/.test(String(v).trim());
}
// pure: { tracks: { i: {inst,vol,pan,del,fx} } }
export function computeTrackFields(song, patIdx) {
  const tracks = {};
  if (!song || !song.patterns || !song.tracks) return { tracks };
  const pat = song.patterns[patIdx];
  song.tracks.forEach((track, i) => {
    if (track.type && track.type !== 'SequencerTrack') return;
    const pTrack = pat && pat.tracks ? pat.tracks[i] : null;
    const rawLines = (pTrack && pTrack.lines) || [];
    const lines = (Array.isArray(rawLines)
      ? rawLines : Object.values(rawLines)).filter(Boolean);
    const content = { inst: false, vol: false, pan: false,
      del: false, fx: false };
    for (const line of lines) {
      for (const nc of line.noteColumns || []) {
        if (!nc) continue;
        if (fieldSet(nc.instrument)) content.inst = true;
        if (fieldSet(nc.volume)) content.vol = true;
        if (fieldSet(nc.panning)) content.pan = true;
        if (fieldNonzero(nc.delay)) content.del = true;
      }
      for (const ec of line.effectColumns || []) {
        if (ec && (fieldNonzero(ec.number) ||
            fieldNonzero(ec.value))) content.fx = true;
      }
    }
    tracks[i] = content;
  });
  return { tracks };
}
let lastTrackFieldContent = {};
let lastShownTrackFields = {};
// pattern-display cache (oz dec 21 2026 freeze): AUTO empty
// tracks/columns/fields per song+pattern, reused across
// pattern revisits while playing (player is read-only, so
// content cannot change under it; cleared on mode switch and
// song load, never used paused where edits may have landed).
let patternDisplayCache = new WeakMap();
function cachedPatternDisplay(a) {
  const compute = () => {
    const { empty, visible } =
      computeEmptyTracks(a.song, a.currentPatIdx);
    return { empty, visible,
      cols: computeColumnDisplay(a.song, a.currentPatIdx),
      fields: computeTrackFields(a.song, a.currentPatIdx).tracks };
  };
  if (!a.audio || !a.audio.isPlaying) return compute();
  let byPat = patternDisplayCache.get(a.song);
  if (!byPat) {
    byPat = new Map();
    patternDisplayCache.set(a.song, byPat);
  }
  const key = `${a.currentPatIdx}|${showEmptyTracks}`;
  if (!byPat.has(key)) byPat.set(key, compute());
  return byPat.get(key);
}
// precompute every pattern's display plan in idle chunks on
// song load (dec 21 freeze): first visit to a pattern while
// playing otherwise pays three full pattern scans inside the
// transition. plans are read-only in player, cache-shared.
let precomputeToken = 0;
function precomputePatternDisplays(a) {
  if (!a || !a.song || mode() !== 'player') return;
  const token = ++precomputeToken;
  const song = a.song;
  let byPat = patternDisplayCache.get(song);
  if (!byPat) {
    byPat = new Map();
    patternDisplayCache.set(song, byPat);
  }
  const queue = song.patterns.map((_, i) => i);
  const step = () => {
    if (token !== precomputeToken || app()?.song !== song) return;
    const t0 = performance.now();
    while (queue.length && performance.now() - t0 < 8) {
      const patIdx = queue.shift();
      const key = `${patIdx}|${showEmptyTracks}`;
      if (!byPat.has(key)) {
        const { empty, visible } =
          computeEmptyTracks(song, patIdx);
        byPat.set(key, { empty, visible,
          cols: computeColumnDisplay(song, patIdx),
          fields: computeTrackFields(song, patIdx).tracks });
      }
    }
    if (queue.length) {
      if (window.requestIdleCallback) {
        requestIdleCallback(step, { timeout: 500 });
      } else setTimeout(step, 50);
    }
  };
  if (window.requestIdleCallback) {
    requestIdleCallback(step, { timeout: 500 });
  } else setTimeout(step, 50);
}
// cached DOM node lists: pattern DOM is reused across pattern
// changes (app.js), so querySelectorAll over ~21k nodes per
// AUTO apply was pure waste. validate by identity/count and
// re-query only when structure actually changed.
let patternNodeCache = null;
function patternNodes() {
  const grid = el('pattern-grid');
  const headers = el('track-headers');
  const mixer = el('player-mixer');
  const c = patternNodeCache;
  if (c && grid && c.gridRows === grid.childElementCount &&
      c.firstRow && c.firstRow.isConnected &&
      c.headerCount === (headers ? headers.childElementCount : 0) &&
      (!c.firstHeader || c.firstHeader.isConnected) &&
      c.stripCount === (mixer ? mixer.childElementCount : 0) &&
      (!c.firstStrip || c.firstStrip.isConnected)) {
    return c;
  }
  const colNodes = [...document.querySelectorAll(
    '[data-col-kind][data-track-index]')];
  const trackNodes = [...document.querySelectorAll(
    '.track-header[data-track-index], .track-cell[data-track-index]')];
  const fxTokens = [...document.querySelectorAll('.cell-token.fxVal')];
  const strips = [...document.querySelectorAll(
    '.player-chan[data-track-index]')];
  patternNodeCache = {
    colNodes, trackNodes, fxTokens, strips,
    gridRows: grid ? grid.childElementCount : 0,
    firstRow: grid ? grid.firstElementChild : null,
    headerCount: headers ? headers.childElementCount : 0,
    firstHeader: headers ? headers.firstElementChild : null,
    stripCount: mixer ? mixer.childElementCount : 0,
    firstStrip: mixer ? mixer.firstElementChild : null,
  };
  return patternNodeCache;
}
function toggleClassIf(node, cls, on) {
  if (node.classList.contains(cls) !== !!on) {
    node.classList.toggle(cls, !!on);
  }
}
// generated plan stylesheet (oz dec 21 15:42 lenovo freeze,
// second round): AUTO empty-track/column hiding, per-track
// field gating, and per-track widths used to be class/style
// writes on ~8k per-row nodes per pattern transition. the
// plan is per-track/per-column, so it compiles to ~100 css
// rules in one <style> swap instead; the browser restyles
// without 8k js mutations. empty-plan and field/width-plan
// halves are kept separately so resize/manual field changes
// (applyPlayerFields alone) retain the empty half.
let planStyleEl = null;
let lastPlanCss = null;
let emptyPlanCss = '';
function setPlanCss(css) {
  if (css === lastPlanCss) return;
  lastPlanCss = css;
  if (!planStyleEl) {
    planStyleEl = document.createElement('style');
    planStyleEl.id = 'player-plan-style';
    document.head.appendChild(planStyleEl);
  }
  planStyleEl.textContent = css;
}
function clearPlanCss() {
  emptyPlanCss = '';
  setPlanCss('');
}
// effective columns to display per track: EMPTY on = all;
// otherwise content columns only, with a first-note-column
// fallback so an all-empty track/pattern never renders blank
let lastColumnDisplay = {};
function computeColumnDisplay(song, patIdx) {
  const { tracks, emptyColumns, visibleColumns } =
    computeEmptyColumns(song, patIdx);
  const display = {};
  for (const [i, t] of Object.entries(tracks)) {
    if (showEmptyTracks) {
      display[i] = {
        note: Array.from({ length: t.noteCount }, (_, c) => c),
        fx: Array.from({ length: t.fxCount }, (_, c) => c),
        noteCount: t.noteCount, fxCount: t.fxCount };
    } else if (t.visibleNote.length || t.visibleFx.length) {
      display[i] = { note: t.visibleNote, fx: t.visibleFx,
        noteCount: t.noteCount, fxCount: t.fxCount };
    } else {
      display[i] = { note: [0], fx: [],
        noteCount: t.noteCount, fxCount: t.fxCount };
    }
  }
  return { display, emptyColumns, visibleColumns };
}
function visibleTrackIndices(display) {
  const a = app();
  if (!a || !a.song) return null;
  const { empty, visible } = display || cachedPatternDisplay(a);
  // hide-empty on + something to show: budget by visible only
  if (!showEmptyTracks && visible.length) return visible;
  return [...visible, ...empty].sort((x, y) => x - y);
}
function applyEmptyTracks() {
  const a = app();
  const btn = el('btn-player-show-empty');
  if (btn) {
    btn.setAttribute('aria-pressed', String(showEmptyTracks));
    btn.classList.toggle('active', showEmptyTracks);
  }
  document.documentElement.dataset.playerShowEmpty =
    showEmptyTracks ? 'true' : 'false';
  if (!a || !a.song) { lastColumnDisplay = {}; applyPlayerFields(); return; }
  // dedupe (dec 21 freeze): pattern-rendered raf and the
  // meter loop both applied AUTO per transition. same song +
  // pattern + empty/mute/solo state = already applied.
  const applySig = [a.currentPatIdx, showEmptyTracks,
    a.audio ? [...a.audio.mutedTracks].join(',') : '',
    a.audio ? [...a.audio.soloTracks].join(',') : '',
    playerFieldsManual ? JSON.stringify(playerFieldsManual) : 'auto',
    // innerWidth, not clientWidth: this runs in the pattern
    // transition frame and clientWidth forces layout after
    // the token text writes (dec 24); resize detection only
    // needs a width that changes when the window does
    window.innerWidth].join('|');
  if (a.audio && a.audio.isPlaying &&
      lastApplySig === applySig && lastApplySong === a.song) {
    return;
  }
  lastApplySig = applySig;
  lastApplySong = a.song;
  const display = cachedPatternDisplay(a);
  const { empty, visible } = display;
  const allEmpty = visible.length === 0 && empty.length > 0;
  document.documentElement.dataset.playerAllEmpty =
    allEmpty ? 'true' : 'false';
  document.documentElement.dataset.playerEmptyTracks =
    String(empty.length);
  document.documentElement.dataset.playerVisibleTracks =
    String(showEmptyTracks || allEmpty ? empty.length + visible.length
      : visible.length);
  const cols = display.cols;
  lastColumnDisplay = cols.display;
  document.documentElement.dataset.playerEmptyColumns =
    String(cols.emptyColumns);
  document.documentElement.dataset.playerVisibleColumns =
    String(cols.visibleColumns);
  if (btn) {
    const bits = [];
    if (empty.length) bits.push(
      `${empty.length} empty track${empty.length === 1 ? '' : 's'}`);
    if (cols.emptyColumns) bits.push(
      `${cols.emptyColumns} empty column${cols.emptyColumns === 1 ? '' : 's'}`);
    btn.title = bits.length
      ? `${bits.join(' + ')} in this pattern — ` +
        `${showEmptyTracks ? 'shown' : 'hidden'}`
      : 'No empty tracks or columns in this pattern';
  }
  // compile the empty plan to css rules (see setPlanCss):
  // content columns stay, empty columns/tracks leave unless
  // EMPTY is on; mute/solo strips stay reachable.
  const rules = [];
  if (!showEmptyTracks) {
    for (const [i, d] of Object.entries(lastColumnDisplay)) {
      for (let c = 0; c < (d.noteCount || 0); c++) {
        if (!d.note.includes(c)) rules.push(
          `.note-col[data-track-index="${i}"][data-col-index="${c}"],` +
          `.col-labels[data-track-index="${i}"][data-col-kind="note"]` +
          `[data-col-index="${c}"]{display:none!important}`);
      }
      for (let c = 0; c < (d.fxCount || 0); c++) {
        if (!d.fx.includes(c)) rules.push(
          `.effect-col[data-track-index="${i}"][data-col-index="${c}"],` +
          `.col-labels[data-track-index="${i}"][data-col-kind="fx"]` +
          `[data-col-index="${c}"]{display:none!important}`);
      }
    }
    if (!allEmpty) {
      for (const i of empty) {
        const stateful = a.audio &&
          (a.audio.mutedTracks.has(i) || a.audio.soloTracks.has(i));
        rules.push(
          `.track-header[data-track-index="${i}"],` +
          `.track-cell[data-track-index="${i}"]` +
          (stateful ? '' : `,.player-chan[data-track-index="${i}"]`) +
          `{display:none!important}`);
      }
    }
  }
  emptyPlanCss = rules.join('\n');
  lastEmptyPatIdx = a.currentPatIdx;
  lastEmptySongRef = a.song;
  applyPlayerFields(display); // visible count feeds the budget
}
function setShowEmptyTracks(on) {
  showEmptyTracks = !!on;
  try { localStorage.setItem(SHOW_EMPTY_KEY, String(showEmptyTracks)); }
  catch (e) {}
  applyEmptyTracks();
}

let tokenColorCache = {};
let tokenColorKey = '';
function tokenColor(name, fallback) {
  // getComputedStyle per meter frame forced style work at
  // 60fps; colours only change with theme/palette/font
  const d = document.documentElement.dataset;
  const key = `${d.theme}|${d.palette}|${d.font}|${d.mode}`;
  if (key !== tokenColorKey) {
    tokenColorKey = key;
    tokenColorCache = {};
  }
  if (!(name in tokenColorCache)) {
    tokenColorCache[name] = getComputedStyle(
      document.documentElement).getPropertyValue(name).trim() ||
      fallback;
  }
  return tokenColorCache[name];
}

// visualizer modes (oz, Dec 11 ~18:22): waveform / spectrogram
// / bands, chosen in the sidebar PLAYER settings or by tapping
// the visualizer to cycle. bands = configurable log-frequency
// band EQ (count + peak hold + smoothing in settings).
// spectrogram = scrolling time/frequency from the master
// analyser, log frequency, theme-palette colours, capped
// offscreen resolution; loop() already pauses hidden/stopped.
const VIZ_MODES = ['waveform', 'spectrogram', 'bands'];
const VIZ_BAND_COUNTS = [8, 16, 24, 32, 48, 64];
let vizMode = 'waveform';
let vizBandCount = 24;
let vizPeakHold = true;
let vizSmoothing = 0.8;
try {
  const m = localStorage.getItem('trackistPlayerVizMode');
  if (VIZ_MODES.includes(m)) vizMode = m;
  const b = Number(localStorage.getItem('trackistPlayerVizBands'));
  if (VIZ_BAND_COUNTS.includes(b)) vizBandCount = b;
  vizPeakHold = localStorage.getItem('trackistPlayerVizPeak') !== 'false';
  const sm = Number(localStorage.getItem('trackistPlayerVizSmoothing'));
  if ([0.5, 0.8, 0.92].includes(sm)) vizSmoothing = sm;
} catch (e) {}
let vizPeaks = [];
let freqBuf = null;
let spectroCanvas = null;

// pure: byte frequency data -> log bands 30Hz..16kHz (capped
// at Nyquist), max magnitude per band, 0..1.
export function aggregateBands(freqData, sampleRate, fftSize, count) {
  const bands = new Array(count).fill(0);
  if (!freqData || !freqData.length || count < 1) return bands;
  const binHz = sampleRate / fftSize;
  const lo = Math.log(30);
  const hi = Math.log(Math.min(16000, sampleRate / 2));
  for (let b = 0; b < count; b++) {
    const f0 = Math.exp(lo + (hi - lo) * b / count);
    const f1 = Math.exp(lo + (hi - lo) * (b + 1) / count);
    const i0 = Math.max(1, Math.floor(f0 / binHz));
    const i1 = Math.min(freqData.length - 1,
      Math.max(i0, Math.ceil(f1 / binHz)));
    let max = 0;
    for (let i = i0; i <= i1; i++) {
      if (freqData[i] > max) max = freqData[i];
    }
    bands[b] = max / 255;
  }
  return bands;
}
function vizFreqData(a) {
  if (!a || !a.audio || !a.audio.getMasterFrequencyData) return null;
  freqBuf = a.audio.getMasterFrequencyData(freqBuf);
  return freqBuf;
}
function applyVizSettings() {
  document.documentElement.dataset.playerVizMode = vizMode;
  const sel = el('player-viz-mode');
  if (sel) sel.value = vizMode;
  const bandSel = el('player-viz-bands');
  if (bandSel) bandSel.value = String(vizBandCount);
  const smoothSel = el('player-viz-smoothing');
  if (smoothSel) smoothSel.value = String(vizSmoothing);
  const peakBtn = el('btn-player-viz-peak');
  if (peakBtn) {
    peakBtn.textContent = vizPeakHold ? 'PEAK ON' : 'PEAK OFF';
    peakBtn.setAttribute('aria-pressed', String(vizPeakHold));
    peakBtn.classList.toggle('active', vizPeakHold);
  }
  const canvas = el('player-viz');
  if (canvas) {
    canvas.setAttribute('aria-label',
      `Master visualizer: ${vizMode} — tap to switch mode`);
    canvas.title = `Visualizer: ${vizMode} — tap to switch`;
  }
  const a = app();
  if (a && a.audio && a.audio.setMasterSmoothing) {
    a.audio.setMasterSmoothing(vizSmoothing);
  }
}
function setVizMode(next, announce = false) {
  if (!VIZ_MODES.includes(next)) return vizMode;
  vizMode = next;
  vizPeaks = [];
  if (spectroCanvas) {
    const c = spectroCanvas.getContext('2d');
    if (c) c.clearRect(0, 0, spectroCanvas.width, spectroCanvas.height);
  }
  try { localStorage.setItem('trackistPlayerVizMode', vizMode); }
  catch (e) {}
  applyVizSettings();
  if (announce) toastOnce(`visualizer:${vizMode}`, `visualizer ${vizMode}`);
  drawViz();
  return vizMode;
}
function cycleVizMode() {
  const next = VIZ_MODES[(VIZ_MODES.indexOf(vizMode) + 1) %
    VIZ_MODES.length];
  return setVizMode(next, true);
}
function setVizBands(count) {
  if (!VIZ_BAND_COUNTS.includes(count)) return vizBandCount;
  vizBandCount = count;
  vizPeaks = [];
  try {
    localStorage.setItem('trackistPlayerVizBands', String(count));
  } catch (e) {}
  applyVizSettings();
  drawViz();
  return vizBandCount;
}
function hexRgb(hex) {
  const m = String(hex).trim().match(/^#([0-9a-f]{6})$/i);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mixColor(c1, c2, t) {
  return `rgb(${c1.map((v, i) =>
    Math.round(v + (c2[i] - v) * t)).join(',')})`;
}
function spectroColor(t) {
  // theme palette ramp: panel -> cyan -> green -> amber -> pink
  const stops = [
    hexRgb(tokenColor('--bg-panel-dark', '#101014')) || [16, 16, 20],
    hexRgb(tokenColor('--accent-cyan', '#4ac')) || [68, 170, 204],
    hexRgb(tokenColor('--accent-green', '#4c4')) || [68, 204, 68],
    hexRgb(tokenColor('--accent-amber', '#ea0')) || [238, 170, 0],
    hexRgb(tokenColor('--accent-pink', '#e6a')) || [238, 102, 170],
  ];
  const x = Math.min(0.999, Math.max(0, t)) * (stops.length - 1);
  const i = Math.floor(x);
  return mixColor(stops[i], stops[i + 1], x - i);
}
function drawSpectrogram(ctx, w, h, a) {
  const SW = 256, SH = 96; // capped offscreen resolution
  if (!spectroCanvas) {
    spectroCanvas = document.createElement('canvas');
    spectroCanvas.width = SW; spectroCanvas.height = SH;
  }
  const sctx = spectroCanvas.getContext('2d');
  const playing = a && a.audio && a.audio.isPlaying;
  if (playing && !document.hidden) {
    const freq = vizFreqData(a);
    if (freq) {
      // scroll left one column, paint newest at right edge
      sctx.drawImage(spectroCanvas, -1, 0);
      const bands = aggregateBands(freq, a.audio.sampleRate,
        a.audio.masterAnalyser ? a.audio.masterAnalyser.fftSize : 2048,
        SH);
      for (let y = 0; y < SH; y++) {
        const v = bands[SH - 1 - y];
        sctx.fillStyle = spectroColor(Math.pow(v, 2.4));
        sctx.fillRect(SW - 1, y, 1, 1);
      }
    }
  }
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(spectroCanvas, 0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
}
function drawBands(ctx, w, h, a) {
  const freq = vizFreqData(a);
  const bands = freq ? aggregateBands(freq, a.audio.sampleRate,
    a.audio.masterAnalyser ? a.audio.masterAnalyser.fftSize : 2048,
    vizBandCount) : new Array(vizBandCount).fill(0);
  if (vizPeaks.length !== vizBandCount) {
    vizPeaks = new Array(vizBandCount).fill(0);
  }
  const gap = vizBandCount > 32 ? 1 : 2;
  const bw = (w - gap * (vizBandCount - 1)) / vizBandCount;
  const green = tokenColor('--accent-green', '#4c4');
  const amber = tokenColor('--accent-amber', '#ea0');
  const pink = tokenColor('--accent-pink', '#e6a');
  bands.forEach((v, i) => {
    const bh = Math.max(1, Math.pow(v, 1.8) * (h - 4));
    const x = i * (bw + gap);
    ctx.fillStyle = v > 0.85 ? pink : v > 0.6 ? amber : green;
    ctx.globalAlpha = 0.9;
    ctx.fillRect(x, h - bh, Math.max(1, bw), bh);
    ctx.globalAlpha = 1;
    if (vizPeakHold) {
      vizPeaks[i] = Math.max(v, vizPeaks[i] - 0.004);
      const py = h - Math.max(1, Math.pow(vizPeaks[i], 1.8) * (h - 4));
      ctx.fillStyle = amber;
      ctx.fillRect(x, Math.max(0, py - 2), Math.max(1, bw), 2);
    }
  });
}

// viz canvas size cached via ResizeObserver (dec 24 lag
// investigation): getBoundingClientRect at ~30fps forced
// style+layout whenever the pattern scroll/highlight had
// dirtied it. the observer keeps the size current; the
// first draw before it fires reads the rect once.
let vizSize = null;
let vizSizeCanvas = null;
function drawViz() {
  const canvas = el('player-viz');
  if (!canvas) return;
  if (vizSizeCanvas !== canvas) {
    vizSizeCanvas = canvas;
    vizSize = null;
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver((entries) => {
        const r = entries[0] && entries[0].contentRect;
        if (r) vizSize = { w: r.width, h: r.height };
      }).observe(canvas);
    }
  }
  if (!vizSize) {
    const rect = canvas.getBoundingClientRect();
    vizSize = { w: rect.width, h: rect.height };
  }
  const w = Math.max(50, Math.floor(vizSize.w));
  const h = Math.max(30, Math.floor(vizSize.h));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w; canvas.height = h;
  }
  const ctx = canvas._ctx2d ||
    (canvas._ctx2d = canvas.getContext('2d'));
  if (!ctx) return;
  const a = app();
  ctx.clearRect(0, 0, w, h);
  if (vizMode === 'spectrogram') {
    drawSpectrogram(ctx, w, h, a);
    return;
  }
  if (vizMode === 'bands') {
    drawBands(ctx, w, h, a);
    return;
  }
  const wave = a && a.audio ? a.audio.getMasterWaveform(waveBuf) : waveBuf.fill(0);
  // centre line
  ctx.strokeStyle = tokenColor('--border-color', '#444');
  ctx.beginPath();
  ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
  // filled waveform, real master samples only
  ctx.beginPath();
  for (let x = 0; x < w; x++) {
    const v = wave[Math.floor(x * wave.length / w)] || 0;
    const y = h / 2 - v * (h / 2 - 2);
    if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = tokenColor('--accent-green', '#4c4');
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.lineTo(w, h / 2); ctx.lineTo(0, h / 2); ctx.closePath();
  ctx.fillStyle = tokenColor('--accent-cyan', '#4ac');
  ctx.globalAlpha = 0.18;
  ctx.fill();
  ctx.globalAlpha = 1;
}

const chanWaveBuf = new Float32Array(256);
function drawMeters() {
  const a = app();
  const wrap = el('player-mixer');
  if (!a || !wrap) return;
  // song changed under us (library/demo/local load): rebuild strips
  if (a.song !== lastSongRef ||
      (a.song && a.song.tracks.length !== lastTrackCount)) {
    buildMixer();
    updateSongInfo();
    applyEmptyTracks(); // refit + empty set for the new song
  } else if (a.song && (a.currentPatIdx !== lastEmptyPatIdx ||
      a.song !== lastEmptySongRef)) {
    // playback advanced to another pattern: empty set changes
    applyEmptyTracks();
  }
  // only strips on screen compute (64ch: the visible handful,
  // not every analyser every frame); off-screen history pauses
  // and resumes when scrolled back into view. visibility is
  // the IntersectionObserver flag cached at build (dec 24):
  // no geometry reads in this loop.
  const strips = mixerStrips.length &&
      mixerStrips[0].parentElement === wrap
    ? mixerStrips : [...wrap.children];
  const visible = strips.filter((strip) => strip._onScreen !== false);
  const visibleIdx = visible.map((strip) =>
    Number(strip.dataset.trackIndex));
  const levels = a.audio.getChannelLevels(visibleIdx);
  const stereo = a.audio.getChannelStereoLevels
    ? a.audio.getChannelStereoLevels(visibleIdx) : [];
  const accent = tokenColor('--accent-amber', '#ea0');
  const accentR = tokenColor('--accent-pink', '#e6a');
  const centre = tokenColor('--border-color', '#444');
  for (const strip of visible) {
    const index = Number(strip.dataset.trackIndex);
    const level = levels[index] || { rms: 0, peak: 0 };
    const st = stereo[index];
    const hist = channelHistory[index] || (channelHistory[index] = {
      left: new Array(HISTORY_LEN).fill(0),
      right: new Array(HISTORY_LEN).fill(0) });
    const lRms = st ? st.left.rms : level.rms;
    const rRms = st ? st.right.rms : level.rms;
    hist.left.push(Math.min(1, lRms * 1.8)); hist.left.shift();
    hist.right.push(Math.min(1, rRms * 1.8)); hist.right.shift();
    const fill = strip._fill ||
      strip.querySelector('.player-chan-meter-fill');
    if (fill) {
      // transform, not width: width writes + the 60ms width
      // transition kept layout dirty every meter frame
      // (dec 24); scaleX composites without layout
      fill.style.transform =
        `scaleX(${Math.min(1, level.peak).toFixed(3)})`;
    }
    const canvas = strip._canvas ||
      strip.querySelector('.player-chan-wave');
    if (!canvas) continue;
    const ctx = strip._ctx || canvas.getContext('2d');
    if (!ctx) continue;
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (mixerDisplayMode(index) === 'waveform') {
      // live oscilloscope, centre line + trace
      const wave = a.audio.getChannelWaveform
        ? a.audio.getChannelWaveform(index, chanWaveBuf)
        : chanWaveBuf.fill(0);
      ctx.strokeStyle = centre;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
      ctx.strokeStyle = accent;
      ctx.beginPath();
      for (let x = 0; x < w; x++) {
        const v = wave[Math.floor(x * wave.length / w)] || 0;
        const y = h / 2 - v * (h / 2 - 1);
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    } else {
      // rolling stereo amplitude: L mirrored above centre,
      // R below, history scrolling right-to-left (FL style)
      ctx.strokeStyle = centre;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
      for (const bar of rollingStereoBars(hist.left, hist.right, w, h)) {
        ctx.fillStyle = bar.side === 'left' ? accent : accentR;
        ctx.globalAlpha = 0.85;
        ctx.fillRect(bar.x, bar.y, bar.w, Math.max(1, bar.h));
      }
      ctx.globalAlpha = 1;
    }
  }
}

function stopLoop() {
  if (rafId !== null) cancelAnimationFrame(rafId);
  if (pollId !== null) clearTimeout(pollId);
  rafId = null; pollId = null;
}

let lastVizDraw = 0;
function loop() {
  stopLoop();
  if (mode() !== 'player') return;
  const a = app();
  if (document.hidden) {
    pollId = setTimeout(loop, 500);
    return;
  }
  // viz + meters capped at ~30fps (dec 21 lenovo freeze):
  // analyser reads + canvas draws for every visible strip at
  // 60fps starved the scheduler on slower machines; 30fps
  // meters still read as live.
  const now = performance.now();
  if (now - lastVizDraw >= 33) {
    lastVizDraw = now;
    drawViz();
    drawMeters();
  }
  if (a && a.audio && a.audio.isPlaying) {
    rafId = requestAnimationFrame(loop);
  } else {
    // idle: one frame drawn above, poll slowly for play/song change
    pollId = setTimeout(loop, 300);
  }
}

function moveNodes(toPlayer) {
  // transport stays in the TOP strip in both modes (oz, Dec 11:
  // like the editor, scrolling strip); viz + mixer anchor to
  // the bottom band instead. file ui stays in the drawer.
  // player top bar is just hamburger + transport (+ theme,
  // pinned per standing rule): filename display and the link
  // to tracker move into the drawer top section.
  const transport = document.querySelector('.transport-section');
  const strip = el('transport-scroll');
  if (transport && strip && transport.parentElement !== strip) {
    strip.appendChild(transport);
  }
  const logo = document.querySelector('.logo-section');
  const toggle = el('btn-mode-toggle');
  const slot = el('menu-mode-slot');
  const section = el('menu-mode-section');
  const header = document.querySelector('header');
  const theme = el('btn-appearance');
  if (section) section.hidden = !toPlayer;
  if (toPlayer && slot) {
    if (logo) slot.appendChild(logo);
    if (toggle) slot.appendChild(toggle);
  } else {
    if (logo && strip && transport) strip.insertBefore(logo, transport);
    if (toggle && header && theme) header.insertBefore(toggle, theme);
  }
}

// ---- pattern field visibility: adaptive (oz, Dec 11).
// few tracks spread evenly across the display and show extra
// fields while everything stays visible; as track count grows
// fields drop off lowest-priority first, reenable manually.
// priority: note always, then INS (which instrument), VOL
// (dynamics), FX (effect + value), PAN, DEL (rarest).
// eligibility is global, display is PER TRACK: a field is
// eligible if it fits, and shown on a track only if that
// track uses it in the current pattern (computeTrackFields)
// -- so a field costs budget only on the tracks that show
// it, and FX used by one track of six is cheap. fit greedily
// adds eligible fields in priority order while the SUM of
// per-track min widths (shown fields/columns only) fits the
// display width minus line numbers; a narrower field can
// still slot in when FX cannot. track width = its own min
// width plus an even share of leftover, capped: few tracks
// flex-spread, many tracks sit at min width and the pattern
// scrolls sideways. manual toggles override eligibility and
// persist; AUTO is the intelligent automatic display (this
// fit + empty track/column hiding + per-track gating): it
// clears the override and recomputes on resize / song
// change / pattern change / mode switch. a saved
// PRE-adaptive toggle set (unversioned key) migrates to AUTO
// once: it was saved when fields were fixed toggles, and
// honouring it made one track eat the phone screen (oz,
// Dec 11). manual sets saved after adaptive live under a
// versioned key and still override -- but intelligently:
// fields that do not fit the display budget drop visually
// lowest-priority first, toggle state retained and marked
// dropped-for-fit, so manual can never produce the
// one-track-per-screen absurdity either. manual eligibility
// still displays per track: on = eligible, shown only where
// the track uses it, unless EMPTY shows everything.
// player FX value digits (oz, Dec 11): player defaults to
// XY (2-digit, classic) rather than XXYY (4-digit, Renoise),
// toggleable in the drawer sidebar PLAYER section (oz, Dec
// 11: a sidebar toggle, not fields-row), persisted as a
// PLAYER pref
// independent of the editor FX digits setting (nano/field
// sheet readouts keep following the editor setting). same
// display rule as the editor: XY shows the low byte (last
// two hex digits), XXYY the full value; song data unchanged.
// narrower XY also costs less budget (30px vs 42px per FX
// column), which is part of why it is the player default.
const PLAYER_FX_DIGITS_KEY = 'trackistPlayerFxDigits';
let playerFxDigits = 2;
try {
  if (localStorage.getItem(PLAYER_FX_DIGITS_KEY) === '4') {
    playerFxDigits = 4;
  }
} catch (e) {}
function formatFxTokens() {
  const a = app();
  // editor tokens follow the editor setting; player tokens
  // follow the player pref. reformatting from song data (not
  // token text) means XY -> XXYY recovers the full value
  // even when the editor rendered 2-digit.
  const digits = mode() === 'player' ? playerFxDigits
    : ((a && a.fxDigitsMode === 4) ? 4 : 2);
  const pat = a && a.song ? a.song.patterns[a.currentPatIdx] : null;
  // renderPattern already wrote the player digits (app.js
  // stamps the grid); only a pref toggle / mode switch with
  // stale tokens needs the ~2k-token rewrite.
  const grid = el('pattern-grid');
  if (grid && grid.dataset.fxDigitsRendered === String(digits)) {
    return;
  }
  for (const tok of patternNodes().fxTokens) {
    const m = /^token-(\d+)-(\d+)-fxVal-(\d+)$/.exec(tok.id || '');
    let value = tok.textContent;
    if (m && pat && pat.tracks[Number(m[1])]) {
      const raw = pat.tracks[Number(m[1])].lines;
      const line = Array.isArray(raw) ? raw[Number(m[2])]
        : (raw || {})[m[2]];
      const ec = line && (line.effectColumns || [])[Number(m[3])];
      if (ec) value = ec.value || '00';
    }
    const formatted = String(value || '00')
      .padStart(digits, '0').slice(-digits);
    if (tok.textContent !== formatted) tok.textContent = formatted;
  }
  if (grid) grid.dataset.fxDigitsRendered = String(digits);
}
function applyPlayerFxDigits() {
  document.documentElement.dataset.playerFxDigits =
    String(playerFxDigits);
  const btn = el('btn-player-fx-digits');
  if (btn) {
    btn.textContent = playerFxDigits === 4 ? 'XXYY' : 'XY';
    btn.setAttribute('aria-pressed', String(playerFxDigits === 4));
    btn.classList.toggle('active', playerFxDigits === 4);
    btn.title = playerFxDigits === 4
      ? 'Player FX values: XXYY (4-digit) — tap for XY (2-digit)'
      : 'Player FX values: XY (2-digit) — tap for XXYY (4-digit)';
  }
  formatFxTokens();
}
function setPlayerFxDigits(digits) {
  playerFxDigits = digits === 4 ? 4 : 2;
  try {
    localStorage.setItem(PLAYER_FX_DIGITS_KEY, String(playerFxDigits));
  } catch (e) {}
  applyPlayerFxDigits();
  applyVizSettings();
  const vizModeSel = el('player-viz-mode');
  if (vizModeSel) {
    vizModeSel.addEventListener('change', () =>
      setVizMode(vizModeSel.value, true));
  }
  const vizBandSel = el('player-viz-bands');
  if (vizBandSel) {
    vizBandSel.addEventListener('change', () =>
      setVizBands(Number(vizBandSel.value)));
  }
  const vizSmoothSel = el('player-viz-smoothing');
  if (vizSmoothSel) {
    vizSmoothSel.addEventListener('change', () => {
      vizSmoothing = Number(vizSmoothSel.value);
      try {
        localStorage.setItem('trackistPlayerVizSmoothing',
          String(vizSmoothing));
      } catch (e) {}
      applyVizSettings();
    });
  }
  const vizPeakBtn = el('btn-player-viz-peak');
  if (vizPeakBtn) {
    vizPeakBtn.addEventListener('click', () => {
      vizPeakHold = !vizPeakHold;
      vizPeaks = [];
      try {
        localStorage.setItem('trackistPlayerVizPeak',
          String(vizPeakHold));
      } catch (e) {}
      applyVizSettings();
      drawViz();
    });
  }
  const vizCanvas = el('player-viz');
  if (vizCanvas) {
    vizCanvas.setAttribute('role', 'button');
    vizCanvas.tabIndex = 0;
    vizCanvas.addEventListener('click', cycleVizMode);
    vizCanvas.addEventListener('keydown', (e) => {
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault(); cycleVizMode();
      }
    });
  }
  applyPlayerFields(); // FX column width feeds the budget
}
function togglePlayerFxDigits() {
  setPlayerFxDigits(playerFxDigits === 4 ? 2 : 4);
}

const FIELD_GROUPS = ['inst', 'vol', 'fx', 'pan', 'del'];
const PLAYER_TRACK_MAX = 320;
let playerFields = null;      // effective (shown) fields
let playerFieldsManual = null; // persisted override, or null = auto
let playerFieldsDropped = [];  // manual fields hidden to fit budget
const PLAYER_FIELDS_KEY = 'trackistPlayerFieldsV2';
try {
  const saved = JSON.parse(localStorage.getItem(PLAYER_FIELDS_KEY) || 'null');
  if (saved && saved.v === 2 && saved.fields) playerFieldsManual = saved.fields;
  // one-time migration: pre-adaptive set -> AUTO (see above)
  localStorage.removeItem('trackistPlayerFields');
} catch (e) {}

// min legible track width for a field set, from the player
// token widths in style.css (note 20px, fields 12px, gaps 2px)
function playerTrackMinWidth(fields, noteCols = 1, fxCols = 1, fxDigits = 2) {
  const noteFields = ['inst', 'vol', 'pan', 'del']
    .filter((f) => fields[f]).length;
  const noteW = 22 + noteFields * 14; // note token + padding/gaps
  const fxW = fields.fx ? (fxDigits === 4 ? 42 : 30) : 0;
  return 5 + noteCols * noteW + fxCols * fxW; // cell padding+border
}

// fields shown on one track: eligible AND used by that
// track in this pattern (EMPTY on: every eligible field)
function shownFieldsFor(eligible, track, showEmpty) {
  const shown = {};
  for (const f of FIELD_GROUPS) {
    shown[f] = !!eligible[f] &&
      (showEmpty || !!(track.content && track.content[f]));
  }
  return shown;
}
function trackMinWidth(shown, track, fxDigits) {
  return playerTrackMinWidth(shown, track.noteCols || 1,
    shown.fx ? (track.fxCols || 1) : 0, fxDigits);
}

// pure field fit (oz, Dec 11): eligibility global, display
// per track. desired=null means AUTO (every field a
// candidate; a field no visible track uses is not eligible,
// so its button reads off). desired=object means manual:
// only desired fields are candidates, ones that do not fit
// come back dropped-for-fit (desired state retained by the
// caller). a candidate is kept while the sum of per-track
// min widths -- shown fields/columns only, so a field costs
// only on tracks that use it -- fits the display width.
export function computeFieldFit({ width, lineWidth = 36,
    fxDigits = 2, tracks = [], desired = null,
    showEmpty = false }) {
  const available = Math.max(0, (width || 0) - lineWidth);
  const eligible = Object.fromEntries(
    FIELD_GROUPS.map((f) => [f, false]));
  const dropped = [];
  const totalFor = (trial) => tracks.reduce((sum, t) =>
    sum + trackMinWidth(shownFieldsFor(trial, t, showEmpty),
      t, fxDigits), 0);
  for (const f of FIELD_GROUPS) {
    if (desired && !desired[f]) continue;
    const used = showEmpty ||
      tracks.some((t) => t.content && t.content[f]);
    if (!used && !desired) continue; // auto: reads off
    const trial = { ...eligible, [f]: true };
    if (!tracks.length || totalFor(trial) <= available) {
      eligible[f] = true;
    } else if (desired) dropped.push(f);
  }
  const shown = tracks.map((t) =>
    shownFieldsFor(eligible, t, showEmpty));
  return { fields: eligible, dropped, shown, available,
    budget: available / Math.max(1, tracks.length),
    minWidths: tracks.map((t, i) =>
      trackMinWidth(shown[i], t, fxDigits)) };
}

function uniformTracks(trackCount, noteCols, fxCols) {
  const content = Object.fromEntries(
    FIELD_GROUPS.map((f) => [f, true]));
  return Array.from({ length: Math.max(1, trackCount || 1) },
    () => ({ noteCols, fxCols, content }));
}

// pure auto fit, uniform tracks (kept for the fit cases):
// which fields fit when every track uses every field
export function computeAutoFields({ width, trackCount, noteCols = 1,
    fxCols = 1, fxDigits = 2, lineWidth = 36 }) {
  const fit = computeFieldFit({ width, lineWidth, fxDigits,
    tracks: uniformTracks(trackCount, noteCols, fxCols) });
  return { fields: fit.fields, budget: fit.budget,
    minWidth: fit.minWidths[0] };
}

// pure manual fit, uniform tracks: desired fields greedily
// kept in priority order while they fit; the rest dropped
export function computeManualFields(manual, { width, trackCount,
    noteCols = 1, fxCols = 1, fxDigits = 2, lineWidth = 36 }) {
  const fit = computeFieldFit({ width, lineWidth, fxDigits,
    tracks: uniformTracks(trackCount, noteCols, fxCols),
    desired: manual || {} });
  return { fields: fit.fields, dropped: fit.dropped,
    budget: fit.budget, minWidth: fit.minWidths[0] };
}

function playerPatternMetrics(display) {
  const a = app();
  let trackCount = 0;
  const perTrack = [];
  if (a && a.song) {
    // budget by VISIBLE tracks and VISIBLE columns: sequencer
    // only (master/group/send hidden in player), minus empty
    // tracks/columns while hide-empty is on (all-empty falls
    // back). a 12-note-column track with one content column
    // budgets as one column, not twelve.
    const vis = visibleTrackIndices(display);
    const visSet = vis ? new Set(vis) : null;
    trackCount = vis ? vis.length : sequencerTracks(a).length;
    lastTrackFieldContent = display
      ? display.fields
      : computeTrackFields(a.song, a.currentPatIdx).tracks;
    for (const { track: t, index } of sequencerTracks(a)) {
      if (visSet && !visSet.has(index)) continue;
      const d = lastColumnDisplay[index];
      perTrack.push({ index,
        noteCols: d ? d.note.length : (t.visibleNoteColumns || 1),
        fxCols: d ? d.fx.length : (t.visibleEffectColumns || 1),
        content: lastTrackFieldContent[index] || {} });
    }
  }
  const avg = (key) => perTrack.length
    ? perTrack.reduce((sum, t) => sum + t[key], 0) / perTrack.length : 1;
  const scroll = document.querySelector('.pattern-grid-scroll');
  const width = (scroll && scroll.clientWidth) || window.innerWidth || 0;
  const lineWidth = window.innerWidth <= 700 ? 30 : 36;
  return { width, trackCount: Math.max(1, trackCount),
    noteCols: avg('noteCols'), fxCols: avg('fxCols'), perTrack,
    // player FX digits pref (XY default), NOT the editor
    // setting: budget follows what the player displays
    fxDigits: playerFxDigits, lineWidth };
}

function applyPlayerFields(display) {
  const m = playerPatternMetrics(display);
  const fit = computeFieldFit({ width: m.width,
    lineWidth: m.lineWidth, fxDigits: m.fxDigits,
    tracks: m.perTrack, desired: playerFieldsManual,
    showEmpty: showEmptyTracks });
  playerFields = fit.fields;
  playerFieldsDropped = fit.dropped;
  lastShownTrackFields = {};
  m.perTrack.forEach((t, i) => {
    lastShownTrackFields[t.index] = fit.shown[i];
  });
  // per-track gating compiled to plan css (see setPlanCss):
  // eligible-but-unused fields leave that track's cells +
  // subheaders (global hide-* covers ineligible fields)
  const fieldRules = [];
  for (const [i, shown] of Object.entries(lastShownTrackFields)) {
    for (const f of FIELD_GROUPS) {
      if (!playerFields[f] || (shown && shown[f])) continue;
      if (f === 'fx') fieldRules.push(
        `.track-cell[data-track-index="${i}"] .effect-col,` +
        `.track-header[data-track-index="${i}"] .fx-labels` +
        `{display:none!important}`);
      else fieldRules.push(
        `.track-cell[data-track-index="${i}"] .cell-token.${f},` +
        `.track-header[data-track-index="${i}"] .lbl-${f}` +
        `{display:none!important}`);
    }
  }
  formatFxTokens();
  const hidden = FIELD_GROUPS.filter((f) => !playerFields[f])
    .map((f) => 'hide-' + f).join(' ');
  document.documentElement.dataset.playerFields = hidden;
  document.documentElement.dataset.playerFieldsMode =
    playerFieldsManual ? 'manual' : 'auto';
  document.documentElement.dataset.playerFieldsDropped =
    playerFieldsDropped.join(' ');
  document.querySelectorAll('.player-field-btn').forEach((b) => {
    const f = b.dataset.field;
    // aria/active reflect desired state; dropped-for-fit is
    // marked so a retained-but-hidden field reads as such
    const desired = playerFieldsManual
      ? !!playerFieldsManual[f] : !!playerFields[f];
    const dropped = playerFieldsDropped.includes(f);
    b.setAttribute('aria-pressed', String(desired));
    b.classList.toggle('active', desired && !dropped);
    b.classList.toggle('dropped-for-fit', dropped);
    b.title = dropped
      ? 'on, hidden to fit — fewer tracks, wider display, or turn other fields off'
      : '';
  });
  const autoBtn = el('btn-player-fields-auto');
  if (autoBtn) {
    autoBtn.setAttribute('aria-pressed', String(!playerFieldsManual));
    autoBtn.classList.toggle('active', !playerFieldsManual);
  }
  // spread evenly when few, min width + sideways scroll when
  // many; never wider than half the display on a phone unless
  // there are only 1-2 tracks to spread. widths are per track
  // now: each track's min width follows its VISIBLE columns,
  // leftover display width is shared out evenly (waterfill,
  // capped) so few tracks fill the viewport and a one-content-
  // column track never inherits a 12-column width.
  const cap = m.width <= 700
    ? (m.trackCount > 2
      ? Math.min(PLAYER_TRACK_MAX, Math.floor(m.width / 2))
      : Math.max(PLAYER_TRACK_MAX, m.width - m.lineWidth))
    : (m.trackCount <= 2 ? 480 : PLAYER_TRACK_MAX);
  const widths = {};
  if (m.perTrack.length) {
    const mins = m.perTrack.map((t, i) => Math.max(40,
      fit.minWidths[i]));
    const available = Math.max(0, m.width - m.lineWidth);
    const grown = [...mins];
    let leftover = available - mins.reduce((a, b) => a + b, 0);
    while (leftover > 0.5) {
      const growable = grown.map((w, i) => w < cap ? i : -1)
        .filter((i) => i >= 0);
      if (!growable.length) break;
      const share = leftover / growable.length;
      let used = 0;
      for (const i of growable) {
        const add = Math.min(share, cap - grown[i]);
        grown[i] += add; used += add;
      }
      if (used <= 0.5) break;
      leftover -= used;
    }
    m.perTrack.forEach((t, i) => { widths[t.index] = Math.round(grown[i]); });
  }
  const fallbackW = Math.round(Math.min(cap,
    Math.max(40, fit.budget)));
  document.documentElement.style.setProperty(
    '--player-track-width', fallbackW + 'px');
  const widthRules = Object.entries(widths).map(([i, w]) =>
    `.track-cell[data-track-index="${i}"],` +
    `.track-header[data-track-index="${i}"]` +
    `{--player-track-width:${w}px}`);
  if (mode() === 'player') {
    setPlanCss([emptyPlanCss, ...fieldRules, ...widthRules]
      .filter(Boolean).join('\n'));
  }
  syncPlayerHeaderScroll();
  return playerFields;
}
function setPlayerField(field, on) {
  if (!FIELD_GROUPS.includes(field)) return;
  // manual override starts from desired state if there is
  // one (dropped-for-fit fields stay desired), else shown
  playerFieldsManual = { ...(playerFieldsManual || playerFields || {}),
    [field]: !!on };
  try {
    localStorage.setItem(PLAYER_FIELDS_KEY,
      JSON.stringify({ v: 2, fields: playerFieldsManual }));
  } catch (e) {}
  applyPlayerFields();
}
function setPlayerFieldsAuto() {
  playerFieldsManual = null;
  try {
    localStorage.removeItem(PLAYER_FIELDS_KEY);
    localStorage.removeItem('trackistPlayerFields');
  } catch (e) {}
  applyPlayerFields();
}
// refit as the display changes shape: auto recomputes, manual
// desired state stays but dropped-for-fit fields re-evaluate
let fieldResizeRaf = null;
window.addEventListener('resize', () => {
  if (mode() !== 'player') return;
  if (fieldResizeRaf) cancelAnimationFrame(fieldResizeRaf);
  fieldResizeRaf = requestAnimationFrame(() => applyPlayerFields());
});

export function setMode(next, opts = {}) {
  patternDisplayCache = new WeakMap();
  patternNodeCache = null;
  const toPlayer = next === 'player';
  const a = app();
  document.documentElement.dataset.mode = toPlayer ? 'player' : 'tracker';
  const view = el('player-view');
  if (view) view.hidden = !toPlayer;
  const band = el('player-bottom-band');
  if (band) band.hidden = !toPlayer;
  moveNodes(toPlayer);
  applyEmptyTracks();

  // editing surfaces close and stay closed in player mode
  if (toPlayer) {
    // a typing-key audition held across the switch must not
    // stick sounding in player mode (oz, dec 21 2026)
    if (a && typeof a.stopAllAuditions === 'function') {
      a.stopAllAuditions();
    }
    const piano = el('piano-sheet'); if (piano) piano.hidden = true;
    const field = el('field-sheet'); if (field) field.hidden = true;
    if (window.TrackistChrome) window.TrackistChrome.closeMenu();
    if (a && a.editMode && typeof a.toggleEditMode === 'function') {
      a.toggleEditMode(); // record off; returning stays off
    }
    if (a && typeof a.loadVfsTree === 'function') a.loadVfsTree(false);
    buildMixer();
    updateSongInfo();
    precomputePatternDisplays(a);
    loop();
  } else {
    stopLoop();
    clearPlanCss(); // editor shows every track/column/field
  }

  const btn = el('btn-mode-toggle');
  if (btn) {
    btn.textContent = toPlayer ? '✎ TRACKER' : '▶ PLAYER';
    btn.title = toPlayer
      ? 'Tracker mode: full editing chrome'
      : 'Player mode: listen, no editing';
    btn.setAttribute('aria-pressed', String(toPlayer));
  }
  syncCurrentId();
  updateTitle();
  updateQueueButtons();
  applyRepeatToAudio();

  if (opts.push !== false && window.history && history.pushState) {
    // mode toggle preserves the permanent song id across modes
    const url = canonicalSongUrl(currentSongId, next);
    if (location.pathname + location.search !== url) {
      try { history.pushState({ mode: next, song: currentSongId }, '', url); }
      catch (e) { /* file:// */ }
    }
  }
  return mode();
}

// ---- permanent song urls, share, shuffle/repeat ----
let shuffleOn = false;
let repeatMode = 'off'; // 'off' | 'one' | 'all'
let playHistory = [];   // items, for previous-song
let playedKeys = new Set(); // shuffle + repeat-off exhaustion
let currentSongId = null;
let randomFn = () => Math.random();
try {
  shuffleOn = localStorage.getItem('trackistShuffle') === 'true';
  const r = localStorage.getItem('trackistRepeat');
  if (['off', 'one', 'all'].includes(r)) repeatMode = r;
} catch (e) {}

// root /:id is constrained to id shapes -- 8-char short ids,
// hyphenated lowercase semantic/slug/reserved ids -- so it can
// never swallow assets, /player, manifests or other routes
// (no root file is an 8-char bare name or hyphenated lowercase
// without an extension; same pattern in vercel.json).
const ROOT_SONG_ID =
  /^\/([0-9A-Za-z]{8}|[a-z0-9]+(?:-[a-z0-9]+)+)\/?$/;
// dev preview prefix (oz, Dec 11 2026): canonical previews
// live at preview.casuconsulto.click/<project>/; the legacy
// cloud.casuconsulto.click/preview/<project>/ path also works.
// url parsing strips the prefix, canonical/share paths re-add
// it, so a preview link never escapes into production paths.
// production has no prefix.
export function previewPrefix(pathname = location.pathname,
                              hostname = location.hostname) {
  const path = String(pathname || '');
  const legacy = path.match(/^(\/preview\/[^/]+)(?:\/|$)/);
  if (legacy) return legacy[1];
  if (hostname === 'preview.casuconsulto.click') {
    const m = path.match(/^(\/[^/]+)(?:\/|$)/);
    return m ? m[1] : '';
  }
  return '';
}
function stripPreview(path, hostname) {
  const pre = previewPrefix(path, hostname);
  return pre ? (path.slice(pre.length) || '/') : path;
}
// returns the SEMANTIC id: short/slug inbound resolves here,
// canonicalSongUrl re-emits the short form.
export function parseSongId(loc = location) {
  const path = stripPreview(loc.pathname || '/', loc.hostname);
  const pretty = path.match(/^\/(?:player|tracker)\/([^/]+)\/?$/);
  if (pretty) return semanticIdFor(decodeURIComponent(pretty[1]));
  const root = path.match(ROOT_SONG_ID);
  if (root) return semanticIdFor(decodeURIComponent(root[1]));
  const q = new URLSearchParams(loc.search || '');
  if (q.get('song')) return semanticIdFor(q.get('song'));
  const hash = (loc.hash || '').replace(/^#/, '');
  if (hash.startsWith('song=')) {
    return semanticIdFor(decodeURIComponent(hash.slice(5)));
  }
  if (/^[0-9A-Za-z]{8}$/.test(hash) ||
      /^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(hash)) {
    return semanticIdFor(hash);
  }
  return null;
}

export function canonicalSongUrl(id, forMode = mode()) {
  const pre = previewPrefix();
  if (!id) return pre + (forMode === 'player' ? '/player' : '/');
  const base = pre + (forMode === 'player' ? '/player/' : '/');
  // short id canonical; reserved p-/proj- pass through
  return base + encodeURIComponent(shortIdFor(semanticIdFor(id)) || id);
}

function notice(msg) {
  const n = el('song-link-notice');
  if (!n) return;
  n.textContent = msg || '';
  n.hidden = !msg;
}

let shareCheckTimer = null;
function shareStatus(msg, copied = false) {
  const s = el('player-share-status');
  if (s) s.textContent = msg || '';
  if (copied) {
    // icon button: check state + toast, no notice bar line
    toast('link copied');
    document.querySelectorAll('.player-share-btn').forEach((b) =>
      b.classList.add('copied'));
    if (shareCheckTimer) clearTimeout(shareCheckTimer);
    shareCheckTimer = setTimeout(() => {
      document.querySelectorAll('.player-share-btn').forEach((b) =>
        b.classList.remove('copied'));
    }, 1800);
  } else if (msg) notice(msg);
}

function syncCurrentId() {
  const a = app();
  currentSongId = (a && a.currentLibraryItem && a.currentLibraryItem.id) || null;
  return currentSongId;
}

function updateUrlForSong(id, replace = false) {
  const url = canonicalSongUrl(id);
  if (location.pathname + location.search === url) return;
  try {
    history[replace ? 'replaceState' : 'pushState'](
      { mode: mode(), song: id }, '', url);
  } catch (e) { /* file:// */ }
}

// lowercase title typography site-wide (oz, Dec 11 2026):
// the <title> element reads e.g.
// 'dead feelings — carter · trackist player' (editor:
// '· trackist editor'), song/artist lowercased in the title
// element only — data everywhere else keeps its own casing.
// no meaningful song restores the generic static title.
// static og/twitter cards cannot be per-song without server
// rendering; they stay generic trackist / trackist player.
export function formatDocumentTitle(g, forMode = mode()) {
  const generic = forMode === 'player' ? 'trackist player' : 'trackist';
  if (!g || !g.songName || g.songName === 'Untitled Song') return generic;
  const suffix = forMode === 'player' ? 'trackist player' : 'trackist editor';
  return `${g.songName} — ${g.artist || 'unknown'} · ${suffix}`.toLowerCase();
}
function updateTitle() {
  const a = app();
  document.title = formatDocumentTitle(a && a.song ? a.song.global : null);
}

// share variant picker (oz, Dec 11 ~19:34): which url form
// gets copied/shared is oz's choice per share, remembered
// as the preferred variant. default short (canonical).
const SHARE_VARIANTS = ['short', 'slug', 'semantic'];
const SHARE_VARIANT_KEY = 'trackistShareVariant';
let shareVariantPref = 'short';
try {
  const v = localStorage.getItem(SHARE_VARIANT_KEY);
  if (SHARE_VARIANTS.includes(v)) shareVariantPref = v;
} catch (e) {}
function setShareVariantPref(v) {
  if (!SHARE_VARIANTS.includes(v)) return shareVariantPref;
  shareVariantPref = v;
  try { localStorage.setItem(SHARE_VARIANT_KEY, v); } catch (e) {}
  return shareVariantPref;
}
// all url forms for a song in a mode, preferred first-class:
// player /player/<form>, editor /<form>. reserved p-/proj-
// ids have no short/slug yet, so only the semantic row shows.
export function shareUrlVariants(id, forMode = mode()) {
  if (!id) return [];
  const semantic = semanticIdFor(id);
  const base = previewPrefix() + (forMode === 'player' ? '/player/' : '/');
  const forms = [
    ['short', 'SHORT', shortIdFor(semantic)],
    ['slug', 'SLUG', slugFor(semantic)],
    ['semantic', 'SEMANTIC', semantic],
  ];
  return forms.filter(([, , form]) => form).map(([key, label, form]) => {
    const path = base + encodeURIComponent(form);
    return { key, label, form, path,
      url: new URL(path, location.origin).href,
      preferred: key === shareVariantPref };
  });
}
function preferredVariant(id, forMode = mode()) {
  const variants = shareUrlVariants(id, forMode);
  return variants.find((v) => v.key === shareVariantPref) ||
    variants[0] || null;
}
function shareTitle(id) {
  const a = app();
  const g = a && a.song ? a.song.global : {};
  return `${g.songName || id} — ${g.artist || 'Unknown'} · trackist`;
}
function modifiedShareNote() {
  const a = app();
  if (!a || !a.currentLibraryModified) return '';
  return a.currentLibraryItem &&
      a.currentLibraryItem.source === 'project'
    ? 'edited locally — share link opens the accepted project version'
    : 'edited locally — share link opens the original library song';
}
const NO_LINK_MSG =
  'no permanent link for local/user songs — library and demo songs have shareable urls';

// copy one variant; picking it also makes it the preferred
// variant for system share + long-press quick-copy.
async function copyShareVariant(key) {
  const id = syncCurrentId();
  if (!id) { shareStatus(NO_LINK_MSG); return false; }
  const variant = shareUrlVariants(id).find((v) => v.key === key) ||
    preferredVariant(id);
  if (!variant) { shareStatus(NO_LINK_MSG); return false; }
  setShareVariantPref(variant.key);
  try {
    await navigator.clipboard.writeText(variant.url);
    shareStatus(`link copied: ${variant.url}`, true);
    const note = modifiedShareNote();
    if (note) notice(note);
    return true;
  } catch (e) {
    shareStatus(`share link: ${variant.url}`);
    return false;
  }
}

// system share sheet with the preferred (or named) variant.
// url goes in text TOO (oz, Dec 11 ~18:37): iOS share
// targets that take text drop the url field, so copying
// from the sheet pasted artist+song with no link.
async function shareSong(key) {
  const id = syncCurrentId();
  if (!id) { shareStatus(NO_LINK_MSG); return false; }
  const variant = (key &&
    shareUrlVariants(id).find((v) => v.key === key)) ||
    preferredVariant(id);
  if (!variant) { shareStatus(NO_LINK_MSG); return false; }
  if (key) setShareVariantPref(variant.key);
  const url = variant.url;
  const title = shareTitle(id);
  const modifiedNote = modifiedShareNote();
  if (navigator.share) {
    try {
      await navigator.share({ title, text: `${title}\n${url}`, url });
      if (modifiedNote) notice(modifiedNote);
      return true;
    } catch (e) { if (e && e.name === 'AbortError') return false; }
  }
  return copyShareVariant(variant.key);
}

let shareSheetReturnFocus = null;
function closeShareSheet() {
  const sheet = el('share-sheet');
  const backdrop = el('share-sheet-backdrop');
  if (sheet) sheet.hidden = true;
  if (backdrop) backdrop.hidden = true;
  document.querySelectorAll('.btn-share-song').forEach((b) =>
    b.setAttribute('aria-expanded', 'false'));
  if (shareSheetReturnFocus &&
      document.contains(shareSheetReturnFocus)) {
    shareSheetReturnFocus.focus();
  }
  shareSheetReturnFocus = null;
}
function openShareSheet() {
  const sheet = el('share-sheet');
  const backdrop = el('share-sheet-backdrop');
  const options = el('share-sheet-options');
  const note = el('share-sheet-note');
  const system = el('share-sheet-system');
  if (!sheet || !options) return false;
  shareSheetReturnFocus = document.activeElement;
  const id = syncCurrentId();
  const variants = shareUrlVariants(id);
  options.textContent = '';
  if (!id || !variants.length) {
    // local/user/new: explain in the sheet itself, no dead rows
    if (note) note.textContent = NO_LINK_MSG;
    if (system) system.hidden = true;
  } else {
    const modified = modifiedShareNote();
    if (note) {
      note.textContent = modified ||
        'tap a variant to copy it — your pick is remembered';
    }
    if (system) {
      system.hidden = false;
      const pref = preferredVariant(id);
      system.textContent =
        `SHARE VIA SYSTEM — ${pref ? pref.label : 'SHORT'}`;
    }
    for (const v of variants) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'share-sheet-option' +
        (v.preferred ? ' preferred' : '');
      row.dataset.variant = v.key;
      row.setAttribute('aria-pressed', v.preferred ? 'true' : 'false');
      row.setAttribute('aria-label',
        `Copy ${v.label.toLowerCase()} link ${v.path}` +
        (v.preferred ? ' (preferred)' : ''));
      const label = document.createElement('span');
      label.className = 'share-sheet-option-label';
      label.textContent = v.label +
        (v.preferred ? ' · PREFERRED' : '');
      const url = document.createElement('span');
      url.className = 'share-sheet-option-url';
      url.textContent = v.path;
      const action = document.createElement('span');
      action.className = 'share-sheet-option-action';
      action.textContent = 'COPY';
      row.append(label, url, action);
      row.addEventListener('click', async () => {
        closeShareSheet();
        await copyShareVariant(v.key);
      });
      options.appendChild(row);
    }
  }
  if (backdrop) backdrop.hidden = false;
  sheet.hidden = false;
  document.querySelectorAll('.btn-share-song').forEach((b) =>
    b.setAttribute('aria-expanded', 'true'));
  const first = options.querySelector('.share-sheet-option') ||
    el('share-sheet-close');
  if (first) first.focus();
  return true;
}

function contextItems() {
  const a = app();
  return a && a.playbackContextItems ? a.playbackContextItems() : [];
}
function itemKey(item) { return item ? (item.id || item.path || item.name) : null; }
function currentItem() {
  const a = app();
  return a ? (a.currentLibraryItem || a.selectedVfsItem || null) : null;
}

// pick the next context item. returns null at end-of-context
// (repeat off). manual next wraps; auto advance does not.
export function pickNextItem({ manual = false } = {}) {
  const items = contextItems();
  if (!items.length) return null;
  const curKey = itemKey(currentItem()) || currentSongId;
  if (shuffleOn) {
    let pool = items.filter((i) => itemKey(i) !== curKey);
    if (!pool.length) return manual ? items[0] : null;
    if (repeatMode === 'off') {
      const fresh = pool.filter((i) => !playedKeys.has(itemKey(i)));
      if (!fresh.length) return manual ? pool[Math.floor(randomFn() * pool.length)] : null;
      pool = fresh;
    }
    return pool[Math.min(pool.length - 1, Math.floor(randomFn() * pool.length))];
  }
  const idx = items.findIndex((i) => itemKey(i) === curKey);
  if (idx < 0) return items[0];
  if (idx + 1 < items.length) return items[idx + 1];
  return (manual || repeatMode === 'all') ? items[0] : null;
}

async function loadQueueItem(item, { autoplay = false, pushHistory = true } = {}) {
  const a = app();
  if (!a || !item) return false;
  const prev = currentItem();
  if (pushHistory && prev && itemKey(prev) !== itemKey(item)) {
    playHistory.push(prev);
    if (playHistory.length > 100) playHistory.shift();
  }
  playedKeys.add(itemKey(item));
  const ok = await a.loadVfsItem(item);
  if (!ok) { notice(`could not load ${item.title || item.name || 'song'}`); return false; }
  const warnings = (a.song && a.song.loadWarnings) || [];
  notice(warnings.length
    ? `loaded with warnings: ${warnings[0]}${warnings.length > 1 ? ` (+${warnings.length - 1} more)` : ''}`
    : '');
  if (autoplay) { try { await a.playCurrent(); } catch (e) {} }
  updateSongInfo(); buildMixer(); updateTitle();
  return true;
}

export async function nextSong({ manual = true } = {}) {
  const a = app();
  const wasPlaying = !!(a && a.isCurrentPlaying && a.isCurrentPlaying());
  const item = pickNextItem({ manual });
  if (!item) return false;
  return loadQueueItem(item, { autoplay: wasPlaying || !manual });
}

export async function previousSong() {
  const a = app();
  const wasPlaying = !!(a && a.isCurrentPlaying && a.isCurrentPlaying());
  const prev = playHistory.pop();
  if (prev) return loadQueueItem(prev, { autoplay: wasPlaying, pushHistory: false });
  const items = contextItems();
  if (!items.length) return false;
  const curKey = itemKey(currentItem()) || currentSongId;
  const idx = items.findIndex((i) => itemKey(i) === curKey);
  const item = items[(idx <= 0 ? items.length : idx) - 1];
  return loadQueueItem(item, { autoplay: wasPlaying, pushHistory: false });
}

async function handleSongEnd() {
  if (mode() !== 'player') return;
  if (repeatMode === 'one') {
    const a = app();
    if (a && a.enginePlayer) { a.enginePlayer.seek(0); a.playCurrent(); }
    return; // module audio loops itself
  }
  const advanced = await nextSong({ manual: false });
  if (!advanced) {
    const a = app();
    if (a && a.stopCurrent) a.stopCurrent();
    notice(shuffleOn
      ? 'shuffle played everything in this filter — repeat all for endless shuffle'
      : 'end of this filter — repeat all to keep going');
  }
}

if (typeof window !== 'undefined' && !window._trackistEngineEndedBound) {
  window._trackistEngineEndedBound = true;
  window.addEventListener('trackist:engine-ended', () => { handleSongEnd(); });
}
function applyRepeatToAudio() {
  const a = app();
  if (!a || !a.audio) return;
  if (mode() === 'player') {
    a.audio.setLoopMode('song'); // repeat replaces tracker LOOP here
    a.audio.songEndMode = repeatMode === 'one' ? 'loop' : 'stop';
    a.audio.onSongEnd = handleSongEnd;
    a.audio.onNextTrack = () => { nextSong({ manual: true }); };
    a.audio.onPreviousTrack = () => { previousSong(); };
  } else {
    a.audio.songEndMode = 'loop';
    a.audio.onSongEnd = null;
    a.audio.onNextTrack = null;
    a.audio.onPreviousTrack = null;
    a.audio.setLoopMode(a.loopMode || 'song');
  }
}

function updateQueueButtons() {
  const sh = el('btn-shuffle');
  if (sh) {
    sh.classList.toggle('active', shuffleOn);
    sh.setAttribute('aria-pressed', String(shuffleOn));
  }
  const rp = el('btn-repeat');
  if (rp) {
    rp.textContent = `🔁 REPEAT ${repeatMode.toUpperCase()}`;
    rp.classList.toggle('active', repeatMode !== 'off');
    rp.setAttribute('aria-pressed', String(repeatMode !== 'off'));
  }
}

// toast policy (oz, Dec 11 ~18:36): mode-change hints are
// educational the first time each control/mode is reached, then
// silent -- the strip/viz itself already shows the new state, and
// a bottom popup on every tap is just nagging. seen keys persist
// in localStorage. transport state toasts (shuffle/repeat, the
// shared la.playa vocabulary) and link-copied still announce every
// time, but everything is short: 1.2s, not a few seconds.
const TOAST_MS = 1200;
const TOAST_SEEN_KEY = 'trackistPlayerToastSeen';
let toastTimer = null;
function toast(msg) {
  const t = el('player-toast');
  if (!t) return false;
  t.textContent = msg;
  t.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, TOAST_MS);
  return true;
}
function toastSeen() {
  try {
    const seen = JSON.parse(localStorage.getItem(TOAST_SEEN_KEY) || '[]');
    return Array.isArray(seen) ? seen : [];
  } catch (e) { return []; }
}
function toastOnce(key, msg) {
  const seen = toastSeen();
  if (seen.includes(key)) return false;
  seen.push(key);
  try { localStorage.setItem(TOAST_SEEN_KEY, JSON.stringify(seen)); }
  catch (e) {}
  return toast(msg);
}

function setShuffle(on) {
  shuffleOn = !!on;
  playedKeys = new Set();
  const cur = currentItem();
  if (cur) playedKeys.add(itemKey(cur));
  try { localStorage.setItem('trackistShuffle', String(shuffleOn)); } catch (e) {}
  updateQueueButtons();
  toast(shuffleOn ? 'shuffle on' : 'shuffle off');
}
function cycleRepeat() {
  repeatMode = repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'one' : 'off';
  try { localStorage.setItem('trackistRepeat', repeatMode); } catch (e) {}
  updateQueueButtons();
  applyRepeatToAudio();
  toast(`repeat ${repeatMode}`);
}

async function bootSongFromUrl() {
  const id = parseSongId();
  if (!id) {
    // restored library/demo song (autosave identity): put its
    // permanent id back in the url, canonical pretty form, so
    // reopening dead feelings lands on /player/AUJwv9Mo and
    // share has a link. replaceState: no fake history entry.
    for (let tries = 0; tries < 60; tries++) {
      const a = app();
      if (a && a.song) {
        const restoredId = syncCurrentId();
        if (restoredId) {
          playedKeys.add(restoredId);
          updateUrlForSong(restoredId, true);
          updateSongInfo(); updateTitle();
        }
        return;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    return;
  }
  // wait for app + initial song so autosave/default cannot
  // overwrite the linked song after we load it
  for (let tries = 0; tries < 60; tries++) {
    const a = app();
    if (a && a.song) {
      const item = await a.loadItemById(id);
      if (item) {
        currentSongId = id;
        playedKeys.add(id);
        updateUrlForSong(id, true); // canonicalizes ?song=/hash inbound to pretty
        const warnings = (a.song && a.song.loadWarnings) || [];
        notice(warnings.length ? warnings[0] : '');
        updateSongInfo(); buildMixer(); updateTitle();
      } else {
        notice(/^(p|proj)-/.test(id)
          ? `project "${id}" not found — pick a song below`
          : `song "${id}" not found in the library — pick one below`);
        if (mode() === 'player') {
          if (typeof a.loadVfsTree === 'function') a.loadVfsTree(false);
        } else if (window.TrackistChrome) {
          window.TrackistChrome.openMenu();
        }
      }
      return;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}


// cold-boot player landing (oz, Dec 11): /player with no
// song id in the link opens straight to the file selector,
// DEMO section selected -- the player is for picking something
// to hear. but only when nothing meaningful is already loaded:
// reopening with dead feelings restored from autosave must not
// pop the sidebar over it (oz, Dec 11 ~17:52), and a song link
// (pretty path / legacy ?song=) never does. toggling tracker->player
// mid-session never forces the drawer either: this runs only
// from init, only when the initial mode is player with no id.
// selecting a demo closes the drawer + updates the url via
// the song-loaded handler, as before.
//
// "meaningful" is deliberately not "an autosave exists": the
// clean new-module default autosaves itself too, so a fresh
// install's second open restores an empty Untitled Song --
// that still counts as no song and gets the DEMO drawer. a
// restored song counts when it has pattern content anywhere,
// a real title/artist, or structure beyond the default
// (patterns/sequence/tracks/instruments).
export function hasMeaningfulSong(song) {
  if (!song) return false;
  const g = song.global || {};
  const title = String(g.songName || '').trim();
  const artist = String(g.artist || '').trim();
  if (title && !['untitled', 'untitled song'].includes(title.toLowerCase())) {
    return true;
  }
  if (artist && !['unknown', 'artist'].includes(artist.toLowerCase())) {
    return true;
  }
  if ((song.patterns || []).length > 1 ||
      (song.sequence || []).length > 1 ||
      (song.tracks || []).filter((t) =>
        !t.type || t.type === 'SequencerTrack').length > 4 ||
      (song.instruments || []).length > 1) {
    return true;
  }
  for (const pat of song.patterns || []) {
    for (const pTrack of (pat && pat.tracks) || []) {
      const rawLines = (pTrack && pTrack.lines) || [];
      const lines = Array.isArray(rawLines)
        ? rawLines : Object.values(rawLines);
      for (const line of lines) {
        if (!line) continue;
        if ((line.noteColumns || []).some((nc) => !noteColumnEmpty(nc)) ||
            (line.effectColumns || []).some((ec) => !effectColumnEmpty(ec))) {
          return true;
        }
      }
    }
  }
  return false;
}
// song === undefined means "initial song not known yet" (init
// runs before the autosave restore settles): candidate yes,
// and openDemoDrawerOnBoot re-checks once the song exists.
// an explicit null / empty default is a settled no-song.
export function bootOpensDemoDrawer(loc = location,
    initialMode = mode(), song = undefined) {
  return initialMode === 'player' && !parseSongId(loc) &&
    !hasMeaningfulSong(song);
}
let bootDemoPending = false;
function openDemoDrawerOnBoot() {
  bootDemoPending = true;
  // user grabbing the drawer themselves cancels the forced open
  const cancel = () => { bootDemoPending = false; };
  for (const id of ['btn-menu', 'btn-menu-close', 'menu-backdrop']) {
    const node = el(id);
    if (node) node.addEventListener('pointerdown', cancel, { once: true });
  }
  let tries = 0;
  const wait = setInterval(() => {
    tries++;
    if (!bootDemoPending) { clearInterval(wait); return; }
    const a = app();
    if (!a || !window.TrackistChrome) {
      if (tries > 120) { clearInterval(wait); bootDemoPending = false; }
      return;
    }
    // wait for the initial song (autosave restore or clean
    // default) before deciding: opening on app-exists alone
    // popped the drawer over a restored song (oz, Dec 11).
    // fallback after ~30s so a broken boot still lands on DEMO.
    if (!a.song && tries <= 120) return;
    clearInterval(wait);
    bootDemoPending = false;
    if (hasMeaningfulSong(a.song)) return;
    document.querySelectorAll('.vfs-pill').forEach((pill) => {
      pill.classList.toggle('active', pill.dataset.fmt === 'DEMO');
    });
    a.vfsFilterFmt = 'DEMO';
    // openMenu refreshes the tree; render now too if the
    // library is already in memory so DEMO shows immediately
    window.TrackistChrome.openMenu();
    if (typeof a.renderVfsTree === 'function') a.renderVfsTree();
  }, 250);
}

// header/body horizontal scroll sync (oz screenshot, dead
// feelings playing): scrollLeft sync clamped because the
// pattern body scrolls further than the header strip
// (trailing grid padding + vertical scrollbar), leaving
// cells slid out from under their headers. transform has
// no clamp: headers translate by exactly the body scroll.
function syncPlayerHeaderScroll() {
  const scroller = el('pattern-scroll');
  const headers = el('track-headers');
  if (!scroller || !headers) return;
  headers.style.setProperty('--player-header-scroll',
    (scroller.scrollLeft || 0) + 'px');
}

function init() {
  const scroller = el('pattern-scroll');
  if (scroller) {
    scroller.addEventListener('scroll', syncPlayerHeaderScroll,
      { passive: true });
  }
  syncPlayerHeaderScroll();
  const btn = el('btn-mode-toggle');
  if (btn) {
    btn.addEventListener('click', () => {
      setMode(mode() === 'player' ? 'tracker' : 'player');
    });
  }
  const btnNext = el('btn-next-song');
  if (btnNext) btnNext.addEventListener('click', () => nextSong({ manual: true }));
  const btnPrev = el('btn-prev-song');
  if (btnPrev) btnPrev.addEventListener('click', () => previousSong());
  const btnShuffle = el('btn-shuffle');
  if (btnShuffle) btnShuffle.addEventListener('click', () => setShuffle(!shuffleOn));
  const btnRepeat = el('btn-repeat');
  if (btnRepeat) btnRepeat.addEventListener('click', cycleRepeat);
  document.querySelectorAll('.btn-share-song').forEach((b) => {
    // tap = variant picker; long-press = quick-copy the
    // preferred variant without opening anything.
    let pressTimer = null;
    let longPressed = false;
    b.addEventListener('pointerdown', () => {
      longPressed = false;
      pressTimer = setTimeout(() => {
        longPressed = true;
        copyShareVariant(shareVariantPref);
      }, 550);
    });
    const cancelPress = () => {
      if (pressTimer) clearTimeout(pressTimer);
      pressTimer = null;
    };
    b.addEventListener('pointerup', cancelPress);
    b.addEventListener('pointercancel', cancelPress);
    b.addEventListener('pointerleave', cancelPress);
    b.addEventListener('contextmenu', (e) => {
      if (longPressed) e.preventDefault();
    });
    b.addEventListener('click', () => {
      if (longPressed) { longPressed = false; return; }
      openShareSheet();
    });
  });
  const shareClose = el('share-sheet-close');
  if (shareClose) shareClose.addEventListener('click', closeShareSheet);
  const shareBackdrop = el('share-sheet-backdrop');
  if (shareBackdrop) {
    shareBackdrop.addEventListener('click', closeShareSheet);
  }
  const shareSystem = el('share-sheet-system');
  if (shareSystem) {
    shareSystem.addEventListener('click', async () => {
      closeShareSheet();
      await shareSong();
    });
  }
  document.addEventListener('keydown', (e) => {
    const sheet = el('share-sheet');
    if (e.key === 'Escape' && sheet && !sheet.hidden) {
      closeShareSheet();
    }
  });
  document.querySelectorAll('.player-field-btn').forEach((b) =>
    b.addEventListener('click', () => setPlayerField(b.dataset.field,
      !(playerFieldsManual ? playerFieldsManual[b.dataset.field]
        : playerFields[b.dataset.field]))));
  const btnFieldsAuto = el('btn-player-fields-auto');
  if (btnFieldsAuto) {
    btnFieldsAuto.addEventListener('click', setPlayerFieldsAuto);
  }
  const btnMixerToggle = el('btn-mixer-scroll-toggle');
  if (btnMixerToggle) {
    btnMixerToggle.addEventListener('click', toggleMixerScroll);
  }
  applyMixerScroll();
  const btnFxDigits = el('btn-player-fx-digits');
  if (btnFxDigits) {
    btnFxDigits.addEventListener('click', togglePlayerFxDigits);
  }
  applyPlayerFxDigits();
  applyVizSettings();
  const vizModeSel = el('player-viz-mode');
  if (vizModeSel) {
    vizModeSel.addEventListener('change', () =>
      setVizMode(vizModeSel.value, true));
  }
  const vizBandSel = el('player-viz-bands');
  if (vizBandSel) {
    vizBandSel.addEventListener('change', () =>
      setVizBands(Number(vizBandSel.value)));
  }
  const vizSmoothSel = el('player-viz-smoothing');
  if (vizSmoothSel) {
    vizSmoothSel.addEventListener('change', () => {
      vizSmoothing = Number(vizSmoothSel.value);
      try {
        localStorage.setItem('trackistPlayerVizSmoothing',
          String(vizSmoothing));
      } catch (e) {}
      applyVizSettings();
    });
  }
  const vizPeakBtn = el('btn-player-viz-peak');
  if (vizPeakBtn) {
    vizPeakBtn.addEventListener('click', () => {
      vizPeakHold = !vizPeakHold;
      vizPeaks = [];
      try {
        localStorage.setItem('trackistPlayerVizPeak',
          String(vizPeakHold));
      } catch (e) {}
      applyVizSettings();
      drawViz();
    });
  }
  const vizCanvas = el('player-viz');
  if (vizCanvas) {
    vizCanvas.setAttribute('role', 'button');
    vizCanvas.tabIndex = 0;
    vizCanvas.addEventListener('click', cycleVizMode);
    vizCanvas.addEventListener('keydown', (e) => {
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault(); cycleVizMode();
      }
    });
  }
  const btnShowEmpty = el('btn-player-show-empty');
  if (btnShowEmpty) {
    btnShowEmpty.addEventListener('click',
      () => setShowEmptyTracks(!showEmptyTracks));
  }
  // pattern re-renders (pattern change, song load) recreate
  // header/cell nodes: re-tag empty tracks on the new nodes
  let emptyRaf = null;
  const scheduleApplyEmpty = () => {
    if (mode() !== 'player' || emptyRaf) return;
    emptyRaf = requestAnimationFrame(() => {
      emptyRaf = null; applyEmptyTracks();
    });
  };
  const emptyObserver = new MutationObserver(scheduleApplyEmpty);
  // reused pattern DOM fires no childList mutation on pattern
  // change; app.js announces renders explicitly instead
  window.addEventListener('trackist:pattern-rendered',
    scheduleApplyEmpty);
  for (const id of ['pattern-grid', 'track-headers']) {
    const node = el(id);
    if (node) emptyObserver.observe(node, { childList: true });
  }
  applyEmptyTracks();
  // loading a library/demo song anywhere updates the permanent
  // url in whichever mode you are in; local/user loads clear it
  window.addEventListener('trackist:load-warnings', (e) => {
    const warnings = (e.detail && e.detail.warnings) || [];
    if (warnings.length) {
      notice(`loaded with warnings: ${warnings[0]}${warnings.length > 1 ? ` (+${warnings.length - 1} more)` : ''}`);
    }
  });
  window.addEventListener('trackist:song-loaded', (e) => {
    patternDisplayCache = new WeakMap();
    patternNodeCache = null;
    currentSongId = (e.detail && e.detail.permanentId) || null;
    if (currentSongId) playedKeys.add(currentSongId);
    // restored-from-autosave identity canonicalizes in place
    // and never closes a drawer the user may have opened;
    // a fresh pick pushes history and closes it, as before.
    const restored = !!(e.detail && e.detail.restored);
    updateUrlForSong(currentSongId, restored);
    if (!restored && mode() === 'player' && window.TrackistChrome) {
      window.TrackistChrome.closeMenu();
    }
    shareStatus('');
    updateSongInfo(); updateTitle(); buildMixer(); applyEmptyTracks();
    precomputePatternDisplays(app());
    // repeat state must reach the audio engine on every song
    // load, not only on mode toggle / repeat tap (see init).
    applyRepeatToAudio();
  });
  updateQueueButtons();
  window.addEventListener('popstate', async () => {
    const bare = stripPreview(location.pathname);
    const toPlayer = bare === '/player' ||
      bare.startsWith('/player/') ||
      new URLSearchParams(location.search).get('mode') === 'player';
    setMode(toPlayer ? 'player' : 'tracker', { push: false });
    const id = parseSongId();
    if (id && id !== syncCurrentId()) {
      const a = app();
      if (a) {
        const item = await a.loadItemById(id);
        if (!item) notice(`song "${id}" not found in the library`);
      }
    }
  });
  // keyboard: player mode is listening only. space/navigation
  // pass through to app.js; backquote cycles repeat (the
  // loop key, same as tracker — repeat replaces tracker LOOP
  // here, oz dec 13 ~16:38); editing keys are swallowed in
  // capture phase. typing in explorer search works, backquote
  // included.
  window.addEventListener('keydown', (e) => {
    if (mode() !== 'player') return;
    const t = e.target;
    if (t && (['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName) ||
        t.isContentEditable)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'Backquote') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) cycleRepeat();
      return;
    }
    // transport + navigation pass through to app.js (space
    // play/pause, arrows/page/home/end move the read cursor,
    // escape closes sheets/drawer, shift+esc panics); note
    // entry keys are swallowed here and gated again in
    // classifyKey, so player can never audition or write.
    if (['Space', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown',
         'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown',
         'Home', 'End'].includes(e.code) ||
        /^F\d+$/.test(e.code)) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  document.addEventListener('visibilitychange', () => {
    if (mode() === 'player') loop();
  });
  // initial mode from pre-paint script; app may boot after us, so
  // retry mixer/info until trackerApp exists
  if (mode() === 'player') {
    const coldBootCandidate = bootOpensDemoDrawer();
    setMode('player', { push: false });
    if (coldBootCandidate) openDemoDrawerOnBoot();
    let tries = 0;
    const wait = setInterval(() => {
      tries++;
      if (app() && app().song) {
        if (typeof app().loadVfsTree === 'function') app().loadVfsTree(false);
        // refit now the real track count exists: the boot-time
        // fit ran with no song (count 1, one giant track) and
        // default/autosave loads fire no song-loaded event.
        // same boot-order trap for repeat (oz, Dec 12 2026):
        // init's setMode runs before DOMContentLoaded creates
        // trackerApp, so applyRepeatToAudio no-oped and the
        // engine kept its default songEndMode 'loop' — dead
        // feelings looped forever with repeat OFF until the
        // repeat button was tapped. re-apply now the app exists.
        buildMixer(); updateSongInfo(); applyEmptyTracks(); loop();
        applyRepeatToAudio();
        clearInterval(wait);
      } else if (tries > 40) clearInterval(wait);
    }, 250);
  } else {
    setMode('tracker', { push: false });
  }
  bootSongFromUrl();
}

window.TrackistPlayer = { mode, setMode, buildMixer, updateSongInfo,
  formatDocumentTitle, updateTitle,
  parseSongId, canonicalSongUrl, shareSong, shareUrlVariants, previewPrefix,
  copyShareVariant, openShareSheet, closeShareSheet,
  getShareVariantPref: () => shareVariantPref, setShareVariantPref,
  nextSong, previousSong,
  pickNextItem, setShuffle, cycleRepeat, setPlayerField,
  setPlayerFieldsAuto, applyPlayerFields, computeAutoFields,
  computeManualFields, computeFieldFit, computeTrackFields,
  getTrackFields: () => lastShownTrackFields,
  getTrackFieldContent: () => lastTrackFieldContent,
  setPlayerFxDigits, togglePlayerFxDigits,
  getPlayerFxDigits: () => playerFxDigits,
  getPlayerFields: () => ({ ...playerFields }),
  getPlayerFieldsMode: () => playerFieldsManual ? 'manual' : 'auto',
  getPlayerFieldsManual: () => playerFieldsManual
    ? { ...playerFieldsManual } : null,
  getPlayerFieldsDropped: () => [...playerFieldsDropped],
  setMixerScroll, getMixerScroll: () => mixerScroll,
  computeEmptyTracks, computeEmptyColumns, setShowEmptyTracks,
  applyEmptyTracks, toggleMixerScroll,
  getColumnDisplay: () => lastColumnDisplay,
  bootOpensDemoDrawer, hasMeaningfulSong,
  rollingStereoBars, aggregateBands,
  getMixerDisplayMode: mixerDisplayMode, setMixerDisplayMode,
  getVizSettings: () => ({ mode: vizMode, bands: vizBandCount,
    peakHold: vizPeakHold, smoothing: vizSmoothing }),
  setVizMode, cycleVizMode, setVizBands,
  toast, toastOnce, toastSeen, toastMs: TOAST_MS,
  getShowEmptyTracks: () => showEmptyTracks,
  getQueueState: () => ({ shuffle: shuffleOn, repeat: repeatMode,
    currentSongId, history: playHistory.length }),
  setRandomForTest: (fn) => { randomFn = fn || (() => Math.random()); },
  handleSongEnd };
init();
