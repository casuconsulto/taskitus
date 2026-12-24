// nanoloop view — a real 16-step 4x4 grid that edits the song.
// nanoloop (oliver wittchow, game boy / gba / ds / ios) is a step
// sequencer, not a tracker: a pattern of 16 1/16 notes played in a
// loop, shown as a matrix of 4x4 squares, the currently playing step
// marked darker. channel upper left, edit parameter upper right.
//
// here the grid maps onto the real song data: one sequencer track,
// one pattern, steps = 16 lines of that pattern, first note
// column. tapping a square places / removes a note in the pattern
// (the same note the pattern editor shows), so nothing lives in a
// separate format — it is the song. patterns longer than 16 lines
// are paged in 16-line groups: group 0 is lines 00-15, group 1 is
// lines 16-31, and so on; the last group may be partial (a 40-line
// pattern has groups 00-15, 16-31, 32-39, so 2.5 groups). paging
// stops at the ends — the prev/next buttons disable at the first /
// last group — instead of wrapping, so the group you are looking at
// never changes under you while editing or playing.
//
// opening NANO scopes to the track / pattern / 16-line group the
// pattern-editor cursor is on at open time; the track + pattern
// pickers remain as options to change scope afterwards, but every
// open re-scopes. oz thinks of individual track lanes as belonging
// to one instrument, knowing that is not the tracker format
// standard — nanoloop itself has no channel / instrument settings,
// all parameters are step-wise. so placing a note uses the lane's
// instrument: the most-used instrument among notes in that track in
// the current pattern (ties go to the latest line), falling back to
// the current instrument when the lane is empty. instrument mode
// remains for per-step changes.
//
// input modes, nanoloop-style: EDIT selects a parameter (pitch /
// volume / instrument / pan / delay / effect / effect value,
// shown upper right), and
// dragging up/down on a step alters that parameter for that step.
// a tap (under the 8px drag threshold) keeps the tap semantics
// below; a drag never also counts as a tap. dragging an empty
// step places a note first, then adjusts it — except pan/delay,
// which set the note-column value without placing a note (renoise
// allows pan/delay on an empty note column, and a note the user
// only meant to pan should not appear or vanish). in pan/delay
// mode a tap selects the step and toggles just that value: first
// tap writes the current readout if the step has none, tapping the
// selected step again clears the value back to '..'. the note is
// never touched in pan/delay mode. pitch moves a semitone per
// 12px, volume and pan 0x08 per 10px, delay 0x10 per 10px,
// instrument one per 16px, all from the value the step had when
// the drag started. pan is 00 (left) .. 40 (centre) .. 80
// (right), matching audio.js (hex-64)/64; delay is 00..FF, a
// fraction of a line (hex/256 in audio.js).
//
// effect is a drag property like the rest, no picker/modal setter
// (oz, Dec 11): EFFECT drag cycles the step's effect type through
// the 17-effect list, one effect per 20px, wrapping at both ends
// (the list is a cycle; reversing a drag recovers overshoot, and
// wrap lets you reach the last effect from the first the short
// way). changing type resets the value to the new effect's
// default, except dragging back to the type the drag started on
// restores its original value. dragging an empty-effect step
// starts from the last effect type used, at its default value.
// EFFECT VALUE drag sets the value (0x04 per 10px, clamp 00-FF);
// on an empty-effect step it places the last-used effect first,
// then adjusts. tap in EFFECT mode places the last-used effect
// on an empty step, or clears whatever effect is there; tap in
// EFFECT VALUE mode selects (placing the last-used effect if the
// step has none) and never clears the effect or touches the note.
//
// mouse wheel over a step is the desktop form of the drag
// (oz, dec 23 2026): hover a step, scroll scrubs the EDIT
// parameter by the drag quanta — one wheel notch (100px, or 3
// lines, or a page) is one unit: pitch a semitone, volume/pan
// 0x08, delay 0x10, instrument one, effect one type in the
// cycle, effect value 0x04. trackpad deltas accumulate toward
// the notch so a two-finger swipe scrubs smoothly. wheel up
// raises, like dragging up. preventDefault only over the step
// grid; ctrl+wheel stays browser zoom. empty-step placement
// mirrors drag start (place-then-adjust; pan/delay set the
// column only; effect modes touch the effect only) and wheel
// never removes. pitch scrubs audition the note, throttled.
//
// integration: this module does not touch app.js. it waits for
// window.trackerApp, wraps switchSidebarTab / renderPattern /
// highlightPlayingLine, and owns the NANO tab + panel.

import { NoteColumn, EffectColumn, midiNoteToString, stringToMidiNote } from './model.js';
import { SUBTRACTIVE_SCHEMA } from './synth.js';

const STEPS = 16;

// named effects the audio engine plays, with default values.
// source: js/audio.js effect handling + js/interop/effects.js names.
const EFFECTS = [
  { num: '00', name: 'arpeggio', short: 'ARP', def: '37' },
  { num: '01', name: 'portamento up', short: 'PUP', def: '10' },
  { num: '02', name: 'portamento down', short: 'PDN', def: '10' },
  { num: '03', name: 'tone portamento', short: 'TPO', def: '20' },
  { num: '04', name: 'vibrato', short: 'VIB', def: '44' },
  { num: '07', name: 'tremolo', short: 'TRM', def: '44' },
  { num: '08', name: 'set panning', short: 'PAN', def: '80' },
  { num: '09', name: 'sample offset', short: 'OFF', def: '40' },
  { num: '0A', name: 'volume slide', short: 'VSL', def: '04' },
  { num: '0C', name: 'set volume', short: 'VOL', def: '40' },
  { num: 'E1', name: 'fine portamento up', short: 'FPU', def: '04' },
  { num: 'E2', name: 'fine portamento down', short: 'FPD', def: '04' },
  { num: 'EA', name: 'fine volume slide up', short: 'FVU', def: '04' },
  { num: 'EB', name: 'fine volume slide down', short: 'FVD', def: '04' },
  { num: 'EC', name: 'note cut', short: 'CUT', def: '03' },
  { num: 'ED', name: 'note delay', short: 'DLY', def: '03' },
  { num: '0R', name: 'retrigger', short: 'RET', def: '03' },
  // live synth parameter commands (js/synth.js): P<idx> set /
  // Q<idx> slide by name, value normalized 00-FF
  ...SUBTRACTIVE_SCHEMA.flatMap((def, i) => {
    const idx = i.toString(16).toUpperCase();
    return [
      { num: 'P' + idx, name: `${def.label} set`, short: 'P' + idx, def: '80' },
      { num: 'Q' + idx, name: `${def.label} slide`, short: 'Q' + idx, def: '80' },
    ];
  }),
];
// aliases the engine/interop accept for the same effect, so a step
// holding e.g. E9 counts as retrigger for tap-to-clear
const EFFECT_ALIASES = {
  '0J': '00', J: '00', 0: '00', 1: '01', '0U': '01', 2: '02',
  3: '03', '0G': '03', 4: '04', '0V': '04', 7: '07', '0T': '07',
  8: '08', '0P': '08', 9: '09', '0S': '09', A: '0A', C: '0C',
  E9: '0R', R: '0R', 14: 'EC',
};
function canonicalEffect(num) {
  const n = String(num || '').toUpperCase();
  return EFFECT_ALIASES[n] || n;
}
const state = {
  app: null,
  trackIdx: 0,
  colIdx: 0, // note column within the track (cursor-scoped)
  patIdx: 0,
  group: 0, // 16-line group within the pattern: 0 = lines 00-15, 1 = 16-31, ...
  selectedStep: null, // step within the shown group, not an absolute line
  pitch: 48, // C-4
  volume: '80',
  instrument: 0,
  pan: '40', // centre; 00 left .. 80 right
  delay: '00', // 00..FF, fraction of a line
  effectNum: '04',
  effectValue: '44',
  param: 'pitch', // 'pitch' | 'volume' | 'instrument' | 'pan' | 'delay' | 'effect' | 'effect-value'
  playingStep: -1,
  songSig: '',
};

function app() { return state.app; }
function song() { return state.app && state.app.song; }

function patternTrack() {
  const s = song();
  if (!s) return null;
  const pat = s.patterns[state.patIdx];
  if (!pat) return null;
  return pat.tracks[state.trackIdx] || null;
}

function patternLength() {
  const s = song();
  const pat = s ? s.patterns[state.patIdx] : null;
  return pat ? pat.numberOfLines : 0;
}

function groupCount() {
  return Math.max(1, Math.ceil(patternLength() / STEPS));
}

function clampGroup() {
  const n = groupCount();
  if (state.group >= n) state.group = n - 1;
  if (state.group < 0) state.group = 0;
}

function groupStart() { return state.group * STEPS; }

// absolute line a grid step maps to in the shown group
function lineForStep(step) { return groupStart() + step; }

function groupLabel() {
  const len = patternLength();
  if (!len) return '–/–';
  const start = groupStart();
  const end = Math.min(start + STEPS - 1, len - 1);
  return `${state.group + 1}/${groupCount()} · lines ${String(start).padStart(2, '0')}-${String(end).padStart(2, '0')}`;
}

function stepColumn(step) {
  const pt = patternTrack();
  if (!pt) return null;
  const line = pt.lines[lineForStep(step)];
  return line && line.noteColumns
    ? line.noteColumns[state.colIdx] || null : null;
}

function ensureColumn(step) {
  const pt = patternTrack();
  if (!pt) return null;
  const line = pt.getOrCreateLine(lineForStep(step));
  while (line.noteColumns.length <= state.colIdx) {
    line.noteColumns.push(new NoteColumn());
  }
  return line.noteColumns[state.colIdx];
}

function stepEffect(step) {
  const pt = patternTrack();
  if (!pt) return null;
  const line = pt.lines[lineForStep(step)];
  return line && line.effectColumns ? line.effectColumns[0] || null : null;
}

function effectIsEmpty(ec) {
  return !ec || ((ec.number === '00' || ec.number === '..' || !ec.number) &&
    (ec.value === '00' || ec.value === '..' || !ec.value));
}

function ensureEffect(step) {
  const pt = patternTrack();
  if (!pt) return null;
  const line = pt.getOrCreateLine(lineForStep(step));
  if (!line.effectColumns[0]) line.effectColumns[0] = new EffectColumn('00', '00');
  // make sure the pattern editor actually shows the effect column
  const s = song();
  const track = s ? s.tracks[state.trackIdx] : null;
  if (track && !(track.visibleEffectColumns >= 1)) track.visibleEffectColumns = 1;
  return line.effectColumns[0];
}

// respect the FX 4-digit / 2-digit display setting for the value
function fxDisplay(num, value) {
  const digits = app() && app().fxDigitsMode === 2 ? 2 : 4;
  return `${num}${String(value || '00').padStart(digits, '0').slice(-digits)}`;
}

function effectIndex(num) {
  return EFFECTS.findIndex((e) => e.num === canonicalEffect(num));
}
function effectLabel(num) { // "04 VIB" for steps, full name in readout
  const fx = EFFECTS[effectIndex(num)];
  return fx ? `${fx.num} ${fx.short}` : String(num || '--');
}
function effectFullLabel(num) {
  const fx = EFFECTS[effectIndex(num)];
  return fx ? `${fx.num} ${fx.name}` : String(num || '--');
}
const PARAM_LABELS = { 'effect-value': 'EFFECT VALUE' };
function modeLabel() {
  return PARAM_LABELS[state.param] || state.param.toUpperCase();
}

function hex2(n) {
  return String(n.toString(16).toUpperCase()).padStart(2, '0');
}

function el(id) { return document.getElementById(id); }

// the instrument a track lane "belongs to": most-used among notes in
// this track in the current pattern, ties to the latest line.
// falls back to the current instrument for an empty lane.
function laneInstrument() {
  const pt = patternTrack();
  const counts = new Map(); // inst -> {count, lastLine}
  if (pt && pt.lines) {
    for (const [lineIdx, line] of Object.entries(pt.lines)) {
      const col = line && line.noteColumns
        ? line.noteColumns[state.colIdx] : null;
      if (!col || !col.note || col.note === '---') continue;
      const inst = parseInt(col.instrument, 16);
      if (Number.isNaN(inst)) continue;
      const prev = counts.get(inst) || { count: 0, lastLine: -1 };
      counts.set(inst, { count: prev.count + 1, lastLine: Math.max(prev.lastLine, Number(lineIdx)) });
    }
  }
  let best = null;
  for (const [inst, info] of counts) {
    if (!best || info.count > best.info.count ||
        (info.count === best.info.count && info.lastLine > best.info.lastLine)) {
      best = { inst, info };
    }
  }
  const s = song();
  if (best && s && best.inst < s.instruments.length &&
      !s.instruments[best.inst].pool) return best.inst;
  const a = app();
  if (!a) return 0;
  return typeof a.effectiveInstrumentIdx === 'function'
    ? a.effectiveInstrumentIdx() : (a.currentInstrumentIdx || 0);
}

// scope to the pattern-editor cursor at open time. a cursor on a
// non-sequencer track (master/group/send) keeps the previous nano
// track, since the grid only edits sequencer lanes; pattern and
// group still follow the cursor. selection clears: the cursor step
// is not pre-selected, so a first tap can never remove its note.
function scopeToCursor() {
  const a = app(); const s = song();
  if (!a || !s) return;
  const cursor = a.cursor || {};
  const track = s.tracks[cursor.trackIdx];
  if (track && track.type === 'SequencerTrack') {
    state.trackIdx = cursor.trackIdx;
    // nano edits the cursor's note column, so a drums track's
    // hat column is a lane of its own here too.
    const cols = Math.max(1, track.visibleNoteColumns || 1);
    state.colIdx = Math.min(cols - 1,
      Math.max(0, cursor.colIndex || 0));
  }
  if (Number.isInteger(a.currentPatIdx) && s.patterns[a.currentPatIdx]) {
    state.patIdx = a.currentPatIdx;
  }
  state.group = Math.floor(Math.max(0, cursor.lineIdx || 0) / STEPS);
  clampGroup();
  state.selectedStep = null;
  state.instrument = laneInstrument();
}

function refreshPickers() {
  const s = song();
  const trackSel = el('nano-track');
  const patSel = el('nano-pattern');
  if (!s || !trackSel || !patSel) return;
  const sig = `${s.tracks.length}/${s.patterns.length}`;
  if (sig === state.songSig) {
    // pickers already built; still sync them to the scoped state
    trackSel.value = String(state.trackIdx);
    patSel.value = String(state.patIdx);
    return;
  }
  state.songSig = sig;
  const seqTracks = s.tracks
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => t.type === 'SequencerTrack');
  trackSel.textContent = '';
  for (const { t, i } of seqTracks) {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = `${String(i + 1).padStart(2, '0')} ${t.name}`;
    trackSel.appendChild(opt);
  }
  patSel.textContent = '';
  s.patterns.forEach((p, i) => {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = `Pat ${String(i).padStart(2, '0')} (${p.numberOfLines} lines)`;
    patSel.appendChild(opt);
  });
  if (state.trackIdx >= s.tracks.length) state.trackIdx = 0;
  if (state.patIdx >= s.patterns.length) state.patIdx = 0;
  trackSel.value = String(state.trackIdx);
  patSel.value = String(state.patIdx);
}

function updateGroupUI() {
  const prev = el('nano-group-prev');
  const next = el('nano-group-next');
  const label = el('nano-group-label');
  const n = groupCount();
  if (label) label.textContent = groupLabel();
  // stop at the ends: disabled, never wrapping
  if (prev) prev.disabled = !song() || state.group <= 0;
  if (next) next.disabled = !song() || state.group >= n - 1;
}

function renderGrid() {
  const grid = el('nano-grid');
  const chanLabel = el('nano-chan-label');
  const paramLabel = el('nano-param-label');
  if (!grid) return;
  clampGroup();
  const s = song();
  const pat = s ? s.patterns[state.patIdx] : null;
  const track = s ? s.tracks[state.trackIdx] : null;
  if (chanLabel) {
    chanLabel.textContent = track
      ? `CH ${String(state.trackIdx + 1).padStart(2, '0')} ${track.name}` +
        ((track.visibleNoteColumns || 1) > 1
          ? ` · col ${state.colIdx + 1}` : '')
      : 'CH --';
  }
  if (paramLabel) paramLabel.textContent = modeLabel();
  grid.textContent = '';
  for (let i = 0; i < STEPS; i++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nano-step';
    btn.dataset.step = String(i);
    const col = stepColumn(i);
    const filled = !!(col && col.note && col.note !== '---');
    const beyond = !pat || lineForStep(i) >= pat.numberOfLines;
    if (filled) {
      btn.classList.add('filled');
      const note = document.createElement('span');
      note.className = 'nano-note';
      note.textContent = col.note;
      const vol = document.createElement('span');
      vol.className = 'nano-vol' +
        (state.param === 'effect' || state.param === 'effect-value' ? ' nano-fx-label' : '');
      vol.textContent = state.param === 'instrument'
        ? `I${col.instrument && col.instrument !== '..' ? col.instrument : '--'}`
        : state.param === 'pan'
          ? `P${col.panning && col.panning !== '..' ? col.panning : '--'}`
          : state.param === 'delay'
            ? `D${col.delay && col.delay !== '..' ? col.delay : '--'}`
            : state.param === 'effect'
              ? (effectIsEmpty(stepEffect(i)) ? '--'
                : effectLabel(stepEffect(i).number))
              : state.param === 'effect-value'
                ? (effectIsEmpty(stepEffect(i)) ? '--'
                  : fxDisplay(stepEffect(i).number, stepEffect(i).value))
              : (col.volume && col.volume !== '..' ? col.volume : '--');
      btn.append(note, vol);
    } else {
      // empty squares show their absolute line number, so the group
      // you are looking at is obvious (16-31 in group 2, not 00-15).
      // a pan/delay value with no note still shows, in its mode.
      const ec = stepEffect(i);
      const paramVal = col && state.param === 'pan' && col.panning && col.panning !== '..'
        ? `P${col.panning}`
        : col && state.param === 'delay' && col.delay && col.delay !== '..'
          ? `D${col.delay}`
          : state.param === 'effect' && !effectIsEmpty(ec)
            ? effectLabel(ec.number)
            : state.param === 'effect-value' && !effectIsEmpty(ec)
              ? fxDisplay(ec.number, ec.value) : null;
      if (paramVal) {
        btn.classList.add('has-param');
        const line = document.createElement('span');
        line.className = 'nano-note';
        line.textContent = String(lineForStep(i)).padStart(2, '0');
        const val = document.createElement('span');
        val.className = 'nano-vol' +
          (state.param === 'effect' || state.param === 'effect-value' ? ' nano-fx-label' : '');
        val.textContent = paramVal;
        btn.append(line, val);
      } else {
        btn.textContent = String(lineForStep(i)).padStart(2, '0');
      }
    }
    if (i === state.selectedStep) btn.classList.add('selected');
    if (i === state.playingStep) btn.classList.add('playing');
    btn.disabled = beyond || !s;
    btn.addEventListener('pointerdown', (e) => onStepPointerDown(e, i, btn));
    btn.addEventListener('pointermove', (e) => onStepPointerMove(e, i, btn));
    btn.addEventListener('pointerup', (e) => onStepPointerUp(e, i, btn));
    btn.addEventListener('pointercancel', (e) => onStepPointerUp(e, i, btn));
    btn.addEventListener('click', () => onStepClick(i));
    btn.addEventListener('wheel', (e) => onStepWheel(e, i, btn),
      { passive: false });
    grid.appendChild(btn);
  }
  updateGroupUI();
  updateEditDisplays();
}

function updateEditDisplays() {
  const pitchVal = el('nano-pitch-val');
  const volVal = el('nano-vol-val');
  const instVal = el('nano-inst-val');
  const panVal = el('nano-pan-val');
  const delayVal = el('nano-delay-val');
  const fxVal = el('nano-fx-val');
  const fxValueVal = el('nano-fxvalue-val');
  if (pitchVal) pitchVal.textContent = midiNoteToString(state.pitch);
  if (volVal) volVal.textContent = state.volume;
  if (instVal) instVal.textContent = hex2(state.instrument);
  if (panVal) panVal.textContent = state.pan;
  if (delayVal) delayVal.textContent = state.delay;
  if (fxVal) fxVal.textContent = effectFullLabel(state.effectNum);
  if (fxValueVal) fxValueVal.textContent = fxDisplay(state.effectNum, state.effectValue);
  // only the active mode's +/- row shows, so the panel stays
  // usable at phone width as modes are added
  document.querySelectorAll('.nano-edit-row[data-param]').forEach((row) => {
    row.style.display = row.dataset.param === state.param ? 'flex' : 'none';
  });
}

function afterEdit() {
  const a = app();
  if (!a) return;
  a.renderPattern();
  if (typeof a.triggerAutosave === 'function') a.triggerAutosave();
  renderGrid();
}

// pan/delay tap: select + toggle just that column value. the note
// on the line is never placed or removed in these modes.
function onStepTapPanDelay(step) {
  const field = state.param; // 'pan' -> panning, 'delay' -> delay
  const key = field === 'pan' ? 'panning' : 'delay';
  const col = ensureColumn(step);
  if (!col) return;
  const has = col[key] && col[key] !== '..';
  if (state.selectedStep === step && has) {
    col[key] = '..';
    state.selectedStep = null;
    afterEdit();
    return;
  }
  state.selectedStep = step;
  if (has) {
    state[field] = col[key].toUpperCase();
    renderGrid();
  } else {
    col[key] = state[field];
    afterEdit();
  }
}

// effect tap: place the last-used effect on an empty step, or
// clear whatever effect is there. note never touched.
function onStepTapEffect(step) {
  const ec = ensureEffect(step);
  if (!ec) return;
  if (!effectIsEmpty(ec)) {
    // remember what was cleared as the last-used type, if known
    const canon = canonicalEffect(ec.number);
    if (effectIndex(canon) >= 0) state.effectNum = canon;
    ec.number = '00';
    ec.value = '00';
    state.selectedStep = null;
    afterEdit();
    return;
  }
  const fx = EFFECTS[effectIndex(state.effectNum)] || EFFECTS[0];
  ec.number = fx.num;
  ec.value = fx.def;
  state.effectNum = fx.num;
  state.effectValue = fx.def;
  state.selectedStep = step;
  afterEdit();
}

// effect-value tap: select only. places the last-used effect if
// the step has none (so +/- and drag have a value to edit), loads
// an existing effect into the readout, and never clears anything.
function onStepTapEffectValue(step) {
  const ec = ensureEffect(step);
  if (!ec) return;
  state.selectedStep = step;
  if (effectIsEmpty(ec)) {
    const fx = EFFECTS[effectIndex(state.effectNum)] || EFFECTS[0];
    ec.number = fx.num;
    ec.value = fx.def;
    state.effectNum = fx.num;
    state.effectValue = fx.def;
    afterEdit();
    return;
  }
  const canon = canonicalEffect(ec.number);
  if (effectIndex(canon) >= 0) state.effectNum = canon;
  const v = parseInt(ec.value, 16);
  if (!Number.isNaN(v)) state.effectValue = hex2(v);
  renderGrid();
}

function onStepTap(step) {
  if (state.param === 'effect') {
    onStepTapEffect(step);
    return;
  }
  if (state.param === 'effect-value') {
    onStepTapEffectValue(step);
    return;
  }
  if (state.param === 'pan' || state.param === 'delay') {
    onStepTapPanDelay(step);
    return;
  }
  const col = stepColumn(step);
  const filled = !!(col && col.note && col.note !== '---');
  if (filled) {
    if (state.selectedStep === step) {
      // second tap on the selected filled step removes it
      col.note = '---';
      col.instrument = '..';
      col.volume = '..';
      col.panning = '..';
      col.delay = '..';
      state.selectedStep = null;
      afterEdit();
    } else {
      // first tap selects it and loads its pitch / volume
      state.selectedStep = step;
      const midi = stringToMidiNote(col.note);
      if (midi >= 0 && midi <= 119) state.pitch = midi;
      if (col.volume && col.volume !== '..') state.volume = col.volume.toUpperCase();
      const inst = parseInt(col.instrument, 16);
      if (!Number.isNaN(inst)) state.instrument = inst;
      if (col.panning && col.panning !== '..') state.pan = col.panning.toUpperCase();
      if (col.delay && col.delay !== '..') state.delay = col.delay.toUpperCase();
      renderGrid();
    }
    return;
  }
  // empty step: place a note at the current pitch / volume
  const nc = ensureColumn(step);
  if (!nc) return;
  nc.note = midiNoteToString(state.pitch);
  state.instrument = laneInstrument();
  nc.instrument = hex2(state.instrument);
  nc.volume = state.volume;
  nc.panning = '..';
  nc.delay = '..';
  state.selectedStep = step;
  afterEdit();
}

function adjustPitch(delta) {
  state.pitch = Math.max(0, Math.min(119, state.pitch + delta));
  const col = state.selectedStep !== null ? stepColumn(state.selectedStep) : null;
  if (col && col.note && col.note !== '---') {
    col.note = midiNoteToString(state.pitch);
    afterEdit();
  } else {
    updateEditDisplays();
  }
}

function adjustVolume(delta) {
  const v = Math.max(0, Math.min(0x80, parseInt(state.volume, 16) + delta));
  state.volume = hex2(v);
  const col = state.selectedStep !== null ? stepColumn(state.selectedStep) : null;
  if (col && col.note && col.note !== '---') {
    col.volume = state.volume;
    afterEdit();
  } else {
    updateEditDisplays();
  }
}


// pool subs have no number: instrument scrubbing snaps off
// pool indices to the nearest top-level instrument.
function topLevelInstrument(idx, dir) {
  const s = song();
  if (!s) return idx;
  let cand = Math.max(0, Math.min(maxInstrument(), idx));
  while (s.instruments[cand] && s.instruments[cand].pool) {
    cand += dir >= 0 ? 1 : -1;
    if (cand < 0 || cand > maxInstrument()) {
      return topLevelInstrument(idx, dir >= 0 ? -1 : 1);
    }
  }
  return cand;
}

function maxInstrument() {
  const s = song();
  return s && s.instruments.length ? s.instruments.length - 1 : 0;
}

function adjustInstrument(delta) {
  // pool subs have no number: instrument mode steps over them
  const s = song();
  let next = state.instrument;
  const step = delta >= 0 ? 1 : -1;
  for (let n = 0; n < Math.abs(delta); n++) {
    let cand = next + step;
    while (s && s.instruments[cand] && s.instruments[cand].pool) {
      cand += step;
    }
    if (cand < 0 || cand > maxInstrument()) break;
    next = cand;
  }
  state.instrument = next;
  if (app()) app().currentInstrumentIdx = state.instrument;
  const col = state.selectedStep !== null ? stepColumn(state.selectedStep) : null;
  if (col && col.note && col.note !== '---') {
    col.instrument = hex2(state.instrument);
    afterEdit();
  } else {
    updateEditDisplays();
  }
}

function adjustPan(delta) {
  const v = Math.max(0, Math.min(0x80, parseInt(state.pan, 16) + delta));
  state.pan = hex2(v);
  const col = state.selectedStep !== null ? stepColumn(state.selectedStep) : null;
  if (col) { col.panning = state.pan; afterEdit(); } else updateEditDisplays();
}

function adjustDelay(delta) {
  const v = Math.max(0, Math.min(0xFF, parseInt(state.delay, 16) + delta));
  state.delay = hex2(v);
  const col = state.selectedStep !== null ? stepColumn(state.selectedStep) : null;
  if (col) { col.delay = state.delay; afterEdit(); } else updateEditDisplays();
}

// cycle effect type by delta, wrapping. applies to the selected
// step (placing if it has no effect); with no selection it cycles
// the last-used type readout only. value resets to the new default.
function adjustEffectType(delta) {
  const ec = state.selectedStep !== null ? ensureEffect(state.selectedStep) : null;
  const base = ec && !effectIsEmpty(ec) && effectIndex(ec.number) >= 0
    ? effectIndex(ec.number)
    : Math.max(0, effectIndex(state.effectNum));
  const fx = EFFECTS[(base + delta + EFFECTS.length) % EFFECTS.length];
  state.effectNum = fx.num;
  state.effectValue = fx.def;
  if (ec) { ec.number = fx.num; ec.value = fx.def; afterEdit(); }
  else updateEditDisplays();
}

function adjustEffectValue(delta) {
  const ec = state.selectedStep !== null ? ensureEffect(state.selectedStep) : null;
  if (ec && effectIsEmpty(ec)) {
    const fx = EFFECTS[effectIndex(state.effectNum)] || EFFECTS[0];
    ec.number = fx.num;
    ec.value = fx.def;
    state.effectNum = fx.num;
    state.effectValue = fx.def;
  } else if (ec) {
    const canon = canonicalEffect(ec.number);
    if (effectIndex(canon) >= 0) state.effectNum = canon;
    const cur = parseInt(ec.value, 16);
    if (!Number.isNaN(cur)) state.effectValue = hex2(cur);
  }
  const v = Math.max(0, Math.min(0xFF, parseInt(state.effectValue, 16) + delta));
  state.effectValue = hex2(v);
  if (ec) { ec.value = state.effectValue; afterEdit(); }
  else updateEditDisplays();
}

// ---- drag input: pointerdown records, move past 8px becomes a
// drag (tap semantics are suppressed for that gesture), up commits
// with one render + autosave. data is updated in place during the
// drag and the button label is patched directly — re-rendering the
// grid mid-drag would destroy the element holding pointer capture.
const DRAG_THRESHOLD_PX = 8;
let drag = null; // {step, startY, dragging, startPitch, ..., startEffectIndex, startEffectValue, startEffectHad}
let suppressClick = null; // {step, at} — the click after a drag

function paramDisplay(col, step) {
  if (state.param === 'effect') {
    const ec = stepEffect(step);
    return effectIsEmpty(ec) ? '--' : effectLabel(ec.number);
  }
  if (state.param === 'effect-value') {
    const ec = stepEffect(step);
    return effectIsEmpty(ec) ? '--' : fxDisplay(ec.number, ec.value);
  }
  if (state.param === 'pitch') return col.note;
  if (state.param === 'volume') return col.volume;
  if (state.param === 'pan') return `P${col.panning}`;
  if (state.param === 'delay') return `D${col.delay}`;
  return `I${col.instrument}`;
}

function paintDragButton(btn, col, step) {
  const filled = !!(col.note && col.note !== '---');
  btn.classList.add('selected', 'dragging');
  btn.classList.toggle('filled', filled);
  btn.classList.toggle('has-param', !filled);
  btn.textContent = '';
  const note = document.createElement('span');
  note.className = 'nano-note';
  note.textContent = filled ? col.note : String(lineForStep(step)).padStart(2, '0');
  const val = document.createElement('span');
  val.className = 'nano-drag-val';
  val.textContent = paramDisplay(col, step);
  btn.append(note, val);
}

function onStepPointerDown(e, step, btn) {
  if (btn.disabled) return;
  drag = {
    step, startY: e.clientY || 0, dragging: false,
    startPitch: state.pitch, startVolume: parseInt(state.volume, 16) || 0,
    startInstrument: state.instrument,
    startPan: parseInt(state.pan, 16) || 0,
    startDelay: parseInt(state.delay, 16) || 0,
    startEffectValue: parseInt(state.effectValue, 16) || 0,
    startEffectIndex: Math.max(0, effectIndex(state.effectNum)),
    startEffectHad: false,
  };
  try { if (btn.setPointerCapture && e.pointerId !== undefined) btn.setPointerCapture(e.pointerId); } catch { /* jsdom */ }
}

function onStepPointerMove(e, step, btn) {
  if (!drag || drag.step !== step) return;
  const dy = drag.startY - (e.clientY || 0); // up is positive
  if (!drag.dragging) {
    if (Math.abs(dy) < DRAG_THRESHOLD_PX) return;
    drag.dragging = true;
    // select the step, loading its current values as the drag base;
    // an empty step gets a note placed first, then adjusted.
    let col = stepColumn(step);
    const filled = !!(col && col.note && col.note !== '---');
    state.selectedStep = step;
    if (state.param === 'effect' || state.param === 'effect-value') {
      // cycle/adjust the effect already there, or place the
      // last-used effect first; note untouched either way. an
      // effect outside the 17-list (e.g. from a loaded file) is
      // treated as starting from the last-used type.
      const ec = ensureEffect(step);
      if (!ec) { drag = null; return; }
      if (effectIsEmpty(ec)) {
        const fx = EFFECTS[Math.max(0, effectIndex(state.effectNum))];
        ec.number = fx.num;
        ec.value = fx.def;
        drag.startEffectIndex = EFFECTS.indexOf(fx);
        drag.startEffectValue = parseInt(fx.def, 16);
        drag.startEffectHad = false;
        state.effectNum = fx.num;
        state.effectValue = fx.def;
      } else {
        const idx = effectIndex(ec.number);
        drag.startEffectHad = idx >= 0;
        drag.startEffectIndex = idx >= 0 ? idx : Math.max(0, effectIndex(state.effectNum));
        const v = parseInt(ec.value, 16);
        if (!Number.isNaN(v)) drag.startEffectValue = v;
        if (idx >= 0) {
          state.effectNum = EFFECTS[idx].num;
          state.effectValue = hex2(drag.startEffectValue);
        }
      }
    } else if (state.param === 'pan' || state.param === 'delay') {
      // set the column value without placing a note
      col = ensureColumn(step);
      if (!col) { drag = null; return; }
      const pan = parseInt(col.panning, 16);
      if (!Number.isNaN(pan)) drag.startPan = pan;
      const del = parseInt(col.delay, 16);
      if (!Number.isNaN(del)) drag.startDelay = del;
    } else if (filled) {
      const midi = stringToMidiNote(col.note);
      if (midi >= 0 && midi <= 119) drag.startPitch = midi;
      const vol = parseInt(col.volume, 16);
      if (!Number.isNaN(vol)) drag.startVolume = vol;
      const inst = parseInt(col.instrument, 16);
      if (!Number.isNaN(inst)) drag.startInstrument = inst;
    } else {
      col = ensureColumn(step);
      if (!col) { drag = null; return; }
      state.instrument = laneInstrument();
      drag.startInstrument = state.instrument;
      col.note = midiNoteToString(drag.startPitch);
      col.instrument = hex2(state.instrument);
      col.volume = hex2(drag.startVolume);
      col.panning = '..';
      col.delay = '..';
    }
  }
  if (e.preventDefault) e.preventDefault();
  // effect mode must not create a note column on an effect-only step
  const col = stepColumn(step) ||
    (state.param === 'effect' || state.param === 'effect-value'
      ? { note: '---' } : ensureColumn(step));
  if (!col) return;
  if (state.param === 'pitch') {
    const midi = Math.max(0, Math.min(119, drag.startPitch + Math.round(dy / 12)));
    col.note = midiNoteToString(midi);
    state.pitch = midi;
  } else if (state.param === 'volume') {
    const vol = Math.max(0, Math.min(0x80, drag.startVolume + Math.round(dy / 10) * 0x08));
    col.volume = hex2(vol);
    state.volume = col.volume;
  } else if (state.param === 'instrument') {
    const inst = topLevelInstrument(
      drag.startInstrument + Math.round(dy / 16), dy);
    col.instrument = hex2(inst);
    state.instrument = inst;
    if (app()) app().currentInstrumentIdx = inst;
  } else if (state.param === 'pan') {
    const pan = Math.max(0, Math.min(0x80, drag.startPan + Math.round(dy / 10) * 0x08));
    col.panning = hex2(pan);
    state.pan = col.panning;
  } else if (state.param === 'delay') {
    const del = Math.max(0, Math.min(0xFF, drag.startDelay + Math.round(dy / 10) * 0x10));
    col.delay = hex2(del);
    state.delay = col.delay;
  } else if (state.param === 'effect') {
    const ec = ensureEffect(step);
    if (ec) {
      // one effect per 20px, wrapping at both ends
      const idx = ((drag.startEffectIndex + Math.round(dy / 20)) % EFFECTS.length
        + EFFECTS.length) % EFFECTS.length;
      const fx = EFFECTS[idx];
      ec.number = fx.num;
      // new type gets its default; dragging back to the starting
      // type restores the value the step originally had
      ec.value = (drag.startEffectHad && idx === drag.startEffectIndex)
        ? hex2(drag.startEffectValue) : fx.def;
      state.effectNum = fx.num;
      state.effectValue = ec.value;
    }
  } else if (state.param === 'effect-value') {
    const ec = ensureEffect(step);
    if (ec) {
      const v = Math.max(0, Math.min(0xFF,
        drag.startEffectValue + Math.round(dy / 10) * 0x04));
      ec.value = hex2(v);
      state.effectValue = ec.value;
    }
  }
  paintDragButton(btn, col, step);
  updateEditDisplays();
}

function onStepPointerUp(e, step, btn) {
  if (!drag || drag.step !== step) return;
  const wasDragging = drag.dragging;
  drag = null;
  if (wasDragging) {
    suppressClick = { step, at: Date.now() };
    btn.classList.remove('dragging');
    afterEdit(); // one render + autosave for the whole drag
  }
  // not dragging: fall through to the click event = tap semantics
}

// ---- wheel input: scroll over a step scrubs the EDIT parameter,
// the mouse form of drag up/down. one notch = one drag quantum.
// pure accumulator, exported for tests: returns whole units to
// apply (wheel up positive) and the leftover fraction to carry.
const WHEEL_NOTCH_PX = 100;
function wheelUnits(acc, deltaY, deltaMode) {
  const px = deltaMode === 1 ? deltaY * (WHEEL_NOTCH_PX / 3)
    : deltaMode === 2 ? deltaY * WHEEL_NOTCH_PX
    : deltaY;
  const total = acc - px / WHEEL_NOTCH_PX; // up (negative) raises
  const units = Math.trunc(total);
  return { units, acc: total - units };
}

let wheelAcc = { step: null, param: null, acc: 0 };
let wheelCommitTimer = null;
let wheelAuditionAt = 0;

function onStepWheel(e, step, btn) {
  if (e.ctrlKey || btn.disabled || !song()) return; // zoom stays zoom
  e.preventDefault();
  if (wheelAcc.step !== step || wheelAcc.param !== state.param) {
    wheelAcc = { step, param: state.param, acc: 0 };
  }
  const { units, acc } = wheelUnits(wheelAcc.acc,
    e.deltaY || 0, e.deltaMode || 0);
  wheelAcc.acc = acc;
  if (!units) return;
  applyWheelUnits(step, btn, units);
}

// placement + base loading mirror drag start, then apply units
// with the drag quanta. readout paints on the step; the grid
// re-render + autosave debounce to the end of the scrub so the
// hovered button is not destroyed mid-gesture.
function applyWheelUnits(step, btn, units) {
  state.selectedStep = step;
  let col = stepColumn(step);
  const filled = !!(col && col.note && col.note !== '---');
  if (state.param === 'effect' || state.param === 'effect-value') {
    const ec = ensureEffect(step);
    if (!ec) return;
    if (effectIsEmpty(ec)) {
      const fx = EFFECTS[Math.max(0, effectIndex(state.effectNum))];
      ec.number = fx.num;
      ec.value = fx.def;
      state.effectNum = fx.num;
      state.effectValue = fx.def;
    } else if (effectIndex(ec.number) >= 0) {
      state.effectNum = EFFECTS[effectIndex(ec.number)].num;
      const v = parseInt(ec.value, 16);
      if (!Number.isNaN(v)) state.effectValue = hex2(v);
    }
    if (state.param === 'effect') {
      const base = effectIndex(ec.number) >= 0
        ? effectIndex(ec.number)
        : Math.max(0, effectIndex(state.effectNum));
      const fx = EFFECTS[((base + units) % EFFECTS.length +
        EFFECTS.length) % EFFECTS.length];
      ec.number = fx.num;
      ec.value = fx.def;
      state.effectNum = fx.num;
      state.effectValue = fx.def;
    } else {
      const v = Math.max(0, Math.min(0xFF,
        (parseInt(state.effectValue, 16) || 0) + units * 0x04));
      ec.value = hex2(v);
      state.effectValue = ec.value;
    }
    col = col || { note: '---' };
  } else if (state.param === 'pan' || state.param === 'delay') {
    col = ensureColumn(step);
    if (!col) return;
    const key = state.param === 'pan' ? 'panning' : 'delay';
    const cur = parseInt(col[key], 16);
    const base = Number.isNaN(cur)
      ? parseInt(state[state.param], 16) || 0 : cur;
    const quantum = state.param === 'pan' ? 0x08 : 0x10;
    const cap = state.param === 'pan' ? 0x80 : 0xFF;
    col[key] = hex2(Math.max(0, Math.min(cap, base + units * quantum)));
    state[state.param] = col[key];
  } else {
    if (!filled) {
      col = ensureColumn(step);
      if (!col) return;
      state.instrument = laneInstrument();
      col.note = midiNoteToString(state.pitch);
      col.instrument = hex2(state.instrument);
      col.volume = state.volume;
      col.panning = '..';
      col.delay = '..';
    }
    if (state.param === 'pitch') {
      const midi = Math.max(0, Math.min(119,
        (stringToMidiNote(col.note) >= 0
          ? stringToMidiNote(col.note) : state.pitch) + units));
      col.note = midiNoteToString(midi);
      state.pitch = midi;
      const now = Date.now();
      const a = app();
      if (a && typeof a.startAudition === 'function' &&
          now - wheelAuditionAt >= 120) {
        wheelAuditionAt = now;
        const inst = parseInt(col.instrument, 16);
        a.startAudition('nano-wheel',
          Number.isNaN(inst) ? state.instrument : inst, midi,
          { gateMs: 350 });
      }
    } else if (state.param === 'volume') {
      const cur = parseInt(col.volume, 16);
      const base = Number.isNaN(cur) ? parseInt(state.volume, 16) || 0 : cur;
      col.volume = hex2(Math.max(0, Math.min(0x80, base + units * 0x08)));
      state.volume = col.volume;
    } else if (state.param === 'instrument') {
      const cur = parseInt(col.instrument, 16);
      const base = Number.isNaN(cur) ? state.instrument : cur;
      const inst = topLevelInstrument(base + units, units);
      col.instrument = hex2(inst);
      state.instrument = inst;
      if (app()) app().currentInstrumentIdx = inst;
    }
  }
  paintDragButton(btn, col, step);
  updateEditDisplays();
  if (wheelCommitTimer) clearTimeout(wheelCommitTimer);
  wheelCommitTimer = setTimeout(() => {
    wheelCommitTimer = null;
    afterEdit(); // one render + autosave per scrub burst
  }, 250);
}

function onStepClick(step) {
  if (suppressClick && suppressClick.step === step &&
      Date.now() - suppressClick.at < 500) {
    suppressClick = null;
    return; // that gesture was a drag, not a tap
  }
  onStepTap(step);
}

// api for the bottom sheet (js/piano.js): write a note onto the
// selected step. returns false when no step is selected, so the
// sheet can stay audition-only instead of guessing a step.
// instIdx (meta pad writes) pins the instrument to the meta;
// without it the lane instrument rule applies as before.
function placeNoteOnSelected(midi, instIdx) {
  if (state.selectedStep === null || !song()) return false;
  const nc = ensureColumn(state.selectedStep);
  if (!nc) return false;
  const hadNote = !!(nc.note && nc.note !== '---' && nc.instrument && nc.instrument !== '..');
  nc.note = midiNoteToString(midi);
  if (instIdx !== undefined && instIdx !== null) {
    nc.instrument = hex2(instIdx);
  } else if (!hadNote) nc.instrument = hex2(laneInstrument());
  if (!nc.volume || nc.volume === '..') nc.volume = state.volume;
  nc.panning = nc.panning || '..';
  nc.delay = nc.delay || '..';
  state.pitch = midi;
  const inst = parseInt(nc.instrument, 16);
  if (!Number.isNaN(inst)) state.instrument = inst;
  afterEdit();
  return true;
}

function getNanoState() {
  return {
    trackIdx: state.trackIdx, patIdx: state.patIdx, group: state.group,
    selectedStep: state.selectedStep, param: state.param,
    pitch: state.pitch, volume: state.volume, instrument: state.instrument,
    pan: state.pan, delay: state.delay,
    effectNum: state.effectNum, effectValue: state.effectValue,
  };
}

function updatePlaying(lineIndex) {
  const a = app();
  let step = -1;
  if (a && a.audio && a.audio.isPlaying && song()) {
    const playingPat = song().getSequencePattern(a.audio.currentSeqIndex);
    // only highlight when the playing line is in the shown group;
    // the group never auto-follows playback
    if (playingPat === state.patIdx && lineIndex >= groupStart() && lineIndex < groupStart() + STEPS) {
      step = lineIndex - groupStart();
    }
  }
  if (step === state.playingStep) return;
  state.playingStep = step;
  document.querySelectorAll('.nano-step').forEach((btn) => {
    btn.classList.toggle('playing', Number(btn.dataset.step) === step);
  });
}

function setGroup(g) {
  clampGroup();
  state.group = Math.max(0, Math.min(groupCount() - 1, g));
  state.selectedStep = null; // selection is a step within the shown group
  renderGrid();
}

function wire(appInstance) {
  state.app = appInstance;
  state.patIdx = appInstance.currentPatIdx || 0;

  const tabNano = el('tab-nano');
  const panelNano = el('panel-nano');
  if (tabNano) {
    tabNano.addEventListener('click', () => appInstance.switchSidebarTab('nano'));
  }

  // teach the app's tab switcher about nano without editing app.js
  const origSwitch = appInstance.switchSidebarTab.bind(appInstance);
  appInstance.switchSidebarTab = (tab) => {
    const tabs = ['matrix', 'inst', 'sampler', 'mixer', 'pool']; // files is in the drawer
    if (tab === 'nano') {
      appInstance.activeSidebarTab = 'nano';
      for (const t of tabs) {
        const tabEl = el(`tab-${t}`);
        const panelEl = el(`panel-${t}`);
        if (tabEl) tabEl.classList.remove('active');
        if (panelEl) panelEl.style.display = 'none';
      }
      if (tabNano) tabNano.classList.add('active');
      if (panelNano) panelNano.style.display = 'flex';
      scopeToCursor(); // every open re-scopes to the cursor lane
      refreshPickers();
      renderGrid();
      return;
    }
    origSwitch(tab);
    if (tabNano) tabNano.classList.remove('active');
    if (panelNano) panelNano.style.display = 'none';
  };

  // keep the grid in step with the song: every pattern re-render
  // (song load, edits, pattern switches) refreshes pickers + grid.
  const origRender = appInstance.renderPattern.bind(appInstance);
  appInstance.renderPattern = (...args) => {
    const out = origRender(...args);
    const sigBefore = state.songSig;
    refreshPickers();
    if (state.songSig !== sigBefore) {
      // a new song loaded: follow the main editor's pattern
      state.patIdx = appInstance.currentPatIdx || 0;
      state.group = 0;
      state.selectedStep = null;
    }
    renderGrid();
    return out;
  };

  // playing-step highlight, darker like the original.
  const origHighlight = appInstance.highlightPlayingLine.bind(appInstance);
  appInstance.highlightPlayingLine = (lineIndex) => {
    origHighlight(lineIndex);
    updatePlaying(lineIndex);
  };

  const trackSel = el('nano-track');
  const patSel = el('nano-pattern');
  const paramSel = el('nano-param');
  if (trackSel) {
    trackSel.addEventListener('change', () => {
      const prevTrack = state.trackIdx;
      state.trackIdx = Number(trackSel.value);
      state.group = 0;
      state.selectedStep = null;
      // nano track switch selects the track's defaultInstrument,
      // same as moving the pattern cursor into the track
      if (state.trackIdx !== prevTrack && app() &&
          typeof app().selectTrackDefaultInstrument === 'function') {
        app().selectTrackDefaultInstrument(state.trackIdx);
      }
      renderGrid();
    });
  }
  if (patSel) {
    patSel.addEventListener('change', () => {
      state.patIdx = Number(patSel.value);
      state.group = 0;
      state.selectedStep = null;
      renderGrid();
    });
  }
  if (paramSel) {
    paramSel.addEventListener('change', () => {
      state.param = paramSel.value;
      renderGrid();
    });
  }
  const pd = el('nano-pitch-down');
  const pu = el('nano-pitch-up');
  const vd = el('nano-vol-down');
  const vu = el('nano-vol-up');
  if (pd) pd.addEventListener('click', () => adjustPitch(-1));
  if (pu) pu.addEventListener('click', () => adjustPitch(1));
  if (vd) vd.addEventListener('click', () => adjustVolume(-0x10));
  if (vu) vu.addEventListener('click', () => adjustVolume(0x10));
  const idown = el('nano-inst-down');
  const iup = el('nano-inst-up');
  if (idown) idown.addEventListener('click', () => adjustInstrument(-1));
  if (iup) iup.addEventListener('click', () => adjustInstrument(1));
  const pand = el('nano-pan-down');
  const panu = el('nano-pan-up');
  if (pand) pand.addEventListener('click', () => adjustPan(-0x08));
  if (panu) panu.addEventListener('click', () => adjustPan(0x08));
  const dd = el('nano-delay-down');
  const du = el('nano-delay-up');
  if (dd) dd.addEventListener('click', () => adjustDelay(-0x10));
  if (du) du.addEventListener('click', () => adjustDelay(0x10));
  const fxd = el('nano-fx-down');
  const fxu = el('nano-fx-up');
  if (fxd) fxd.addEventListener('click', () => adjustEffectType(-1));
  if (fxu) fxu.addEventListener('click', () => adjustEffectType(1));
  const fxvd = el('nano-fxvalue-down');
  const fxvu = el('nano-fxvalue-up');
  if (fxvd) fxvd.addEventListener('click', () => adjustEffectValue(-1));
  if (fxvu) fxvu.addEventListener('click', () => adjustEffectValue(1));
  const gp = el('nano-group-prev');
  const gn = el('nano-group-next');
  if (gp) gp.addEventListener('click', () => setGroup(state.group - 1));
  if (gn) gn.addEventListener('click', () => setGroup(state.group + 1));

  refreshPickers();
  renderGrid();
}

function waitForApp(tries = 0) {
  if (window.trackerApp) {
    wire(window.trackerApp);
    return;
  }
  if (tries < 100) setTimeout(() => waitForApp(tries + 1), 100);
}

window.TrackistNano = { placeNoteOnSelected, getState: getNanoState,
  effects: EFFECTS, wheelUnits, onStepWheel };
waitForApp();
