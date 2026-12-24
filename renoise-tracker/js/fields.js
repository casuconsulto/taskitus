// trackist field controls — mobile value entry without a qwerty.
//
// design settled with oz (Dec 11, 2026): the grid is for moving,
// the sheet is for editing. dragging/scrubbing in the pattern
// section moves the cursor across fields and lines and never
// changes a value; tapping a field opens that field's own control
// in a bottom sheet:
//   note            -> the piano/scale sheet (js/piano.js), but
//                      only in REC mode; out of REC a note tap
//                      selects + auditions, nothing pops up.
//   inst/vol/pan/del, effect value
//                   -> big readout scrubbed by vertical drag,
//                      steppers, and a hex pad for exact entry.
//   effect type     -> named effect list, tap or drag to cycle
//                      (wraps, nano precedent), value resets to
//                      the effect's default on type change.
// non-note fields open their control on tap regardless of REC:
// that sheet is the mobile entry path, there is no other one.
// mouse is the exception that preserves desktop behaviour: click
// selects (keyboard entry unchanged), double-click opens the
// control; touch/pen tap opens it.
//
// editing advances by the configured edit step in REC mode,
// exactly like typing (app.advanceEditCursor), and stays put out
// of REC. numeric fields clamp at their ends; effect type wraps.
// clear is an explicit button on every control. hex entry commits
// on full digits; cancel discards the partial entry unchanged.

import { stringToMidiNote } from './model.js';
import { SUBTRACTIVE_SCHEMA } from './synth.js';

// named effects the audio engine plays — mirror of js/nano.js
// FIELD_EFFECTS (source: js/audio.js + js/interop/effects.js). ED is
// note delay, retrigger is 0R (E9 alias).
const FIELD_EFFECTS = [
  { num: '00', name: 'arpeggio', def: '37' },
  { num: '01', name: 'portamento up', def: '10' },
  { num: '02', name: 'portamento down', def: '10' },
  { num: '03', name: 'tone portamento', def: '20' },
  { num: '04', name: 'vibrato', def: '44' },
  { num: '07', name: 'tremolo', def: '44' },
  { num: '08', name: 'set panning', def: '80' },
  { num: '09', name: 'sample offset', def: '40' },
  { num: '0A', name: 'volume slide', def: '04' },
  { num: '0C', name: 'set volume', def: '40' },
  { num: 'E1', name: 'fine portamento up', def: '04' },
  { num: 'E2', name: 'fine portamento down', def: '04' },
  { num: 'EA', name: 'fine volume slide up', def: '04' },
  { num: 'EB', name: 'fine volume slide down', def: '04' },
  { num: 'EC', name: 'note cut', def: '03' },
  { num: 'ED', name: 'note delay', def: '03' },
  { num: '0R', name: 'retrigger', def: '03' },
  // live synth parameter commands by name (js/synth.js)
  ...SUBTRACTIVE_SCHEMA.flatMap((def, i) => {
    const idx = i.toString(16).toUpperCase();
    return [
      { num: 'P' + idx, name: `${def.label} set`, def: '80' },
      { num: 'Q' + idx, name: `${def.label} slide`, def: '80' },
    ];
  }),
];
const FIELD_EFFECT_ALIASES = { E9: '0R', R: '0R', '0J': '00', J: '00' };
function canonicalFieldEffect(num) {
  const n = String(num || '').toUpperCase();
  return FIELD_EFFECT_ALIASES[n] || n;
}

// numeric field definitions: range in hex units, scrub rate,
// clear value. volume/pan are 00..80 (pan centre 40), delay and
// instrument 00..FF, effect value follows the FX digits setting.
const FIELD_NUMERIC = {
  inst: { label: 'INSTRUMENT', min: 0, max: 0xFF, digits: 2, per10px: 1, clear: '..' },
  vol: { label: 'VOLUME', min: 0, max: 0x80, digits: 2, per10px: 8, clear: '..' },
  pan: { label: 'PAN', min: 0, max: 0x80, digits: 2, per10px: 8, clear: '..' },
  del: { label: 'DELAY', min: 0, max: 0xFF, digits: 2, per10px: 16, clear: '..' },
  fxVal: { label: 'EFFECT VALUE', min: 0, max: 0xFF, digits: 2, per10px: 4, clear: '00' },
};
const FIELD_COL_LABEL = {
  note: 'NOTE', inst: 'INSTRUMENT', vol: 'VOLUME', pan: 'PAN',
  del: 'DELAY', fxNum: 'EFFECT', fxVal: 'EFFECT VALUE',
};
const FIELD_DRAG_THRESHOLD_PX = 8;

function el(id) { return document.getElementById(id); }
function app() { return window.trackerApp || null; }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function hex(v, digits) {
  return Math.round(v).toString(16).toUpperCase().padStart(digits, '0').slice(-digits);
}

let openCol = null;      // colType the sheet is editing, or null
let hexEntry = '';       // partial hex-pad entry, '' = none
let suppressClick = false;

function fxDigits() {
  const a = app();
  return a && a.fxDigitsMode === 2 ? 2 : 4;
}
function numericDef(col) {
  const def = { ...FIELD_NUMERIC[col] };
  if (col === 'fxVal') {
    def.digits = fxDigits();
    def.max = def.digits === 4 ? 0xFFFF : 0xFF;
    def.per10px = def.digits === 4 ? 16 : 4;
    def.clear = '0'.repeat(def.digits);
  }
  return def;
}
function currentRaw(col) {
  const a = app();
  if (!a || typeof a.getCellData !== 'function') return '';
  return a.getCellData(col) || '';
}
function currentNumeric(col) {
  const def = numericDef(col);
  const raw = currentRaw(col);
  const v = parseInt(raw, 16);
  if (Number.isNaN(v)) {
    // empty field: start from a musical default, not zero, for
    // volume (full) and pan (centre) — nano precedent.
    if (col === 'vol') return 0x80;
    if (col === 'pan') return 0x40;
    if (col === 'inst') return (app() && app().currentInstrumentIdx) || 0;
    return 0;
  }
  return clamp(v, def.min, def.max);
}
function contextText() {
  const a = app();
  if (!a || !a.song) return '';
  const track = a.song.tracks[a.cursor.trackIdx];
  const name = track ? track.name : `track ${a.cursor.trackIdx}`;
  const line = String(a.cursor.lineIdx).padStart(2, '0');
  const rec = a.editMode ? `REC on · advance ${a.editStep}` : 'REC off · stays put';
  return `${name} · line ${line} · ${FIELD_COL_LABEL[a.cursor.colType] || a.cursor.colType} · ${rec}`;
}
function hintText(col) {
  if (col === 'fxNum') return 'Tap an effect, or drag the readout to cycle (wraps). Clear empties the effect.';
  return 'Drag the readout up/down to scrub, steppers for small moves, hex pad for exact values. No keyboard needed.';
}

// write + optional REC advance, then re-render for the (possibly
// new) cursor position so column entry can continue.
function commit(col, value, advance = true) {
  const a = app();
  if (!a || typeof a.setCellData !== 'function') return;
  a.setCellData(col, value);
  if (advance && a.editMode && typeof a.advanceEditCursor === 'function') {
    a.advanceEditCursor();
  }
  if (typeof a.updateCursorVisual === 'function') a.updateCursorVisual();
  hexEntry = '';
  render();
}

function isFieldOpen() {
  const sheet = el('field-sheet');
  return !!sheet && !sheet.hidden;
}
function closeField() {
  const sheet = el('field-sheet');
  if (sheet) sheet.hidden = true;
  openCol = null;
  hexEntry = '';
}
function openField(col) {
  const a = app();
  if (!a) return false;
  if (col === 'note') {
    closeField();
    if (window.TrackistPiano) window.TrackistPiano.setPianoOpen(true);
    return true;
  }
  if (!FIELD_NUMERIC[col] && col !== 'fxNum') return false;
  if (window.TrackistPiano) window.TrackistPiano.setPianoOpen(false);
  openCol = col;
  hexEntry = '';
  const sheet = el('field-sheet');
  if (sheet) sheet.hidden = false;
  render();
  return true;
}

function button(label, cls, title, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = label;
  if (title) b.title = title;
  b.addEventListener('click', onClick);
  return b;
}

// vertical scrub on a big surface: value follows the drag from
// where it started; live write, REC advance only on release and
// only if the value actually changed.
function bindScrub(surface, getStart, apply, per10px, onRelease) {
  let drag = null;
  surface.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    drag = { y: e.clientY, start: getStart(), moved: false, last: null };
    if (surface.setPointerCapture) {
      try { surface.setPointerCapture(e.pointerId); } catch { /* jsdom */ }
    }
  });
  surface.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dy = drag.y - e.clientY; // up = increase
    if (Math.abs(dy) < 2) return;
    drag.moved = true;
    drag.last = apply(drag.start, Math.round(dy / 10) * per10px);
  });
  const end = () => {
    if (!drag) return;
    const changed = drag.moved && drag.last !== null && drag.last !== drag.start;
    drag = null;
    if (changed && onRelease) onRelease();
    else render();
  };
  surface.addEventListener('pointerup', end);
  surface.addEventListener('pointercancel', end);
}

function renderNumeric(body, col) {
  const def = numericDef(col);
  const value = currentNumeric(col);
  const raw = currentRaw(col);
  const empty = !raw || raw === '..';

  const main = document.createElement('div');
  main.className = 'field-main';
  const readout = document.createElement('div');
  readout.className = 'field-readout';
  readout.id = 'field-readout';
  readout.setAttribute('role', 'slider');
  readout.setAttribute('aria-label', `${def.label} value, drag up or down to scrub`);
  readout.setAttribute('aria-valuemin', String(def.min));
  readout.setAttribute('aria-valuemax', String(def.max));
  readout.setAttribute('aria-valuenow', String(value));
  const big = document.createElement('span');
  big.className = 'field-readout-value';
  big.textContent = hexEntry
    ? hexEntry.padEnd(def.digits, '·')
    : (empty ? '--' : hex(value, def.digits));
  const sub = document.createElement('span');
  sub.className = 'field-readout-sub';
  sub.textContent = col === 'fxVal'
    ? effectNameFor(currentRaw('fxNum'))
    : (empty ? `empty · scrub starts ${hex(value, def.digits)}` : 'drag to scrub');
  readout.append(big, sub);
  bindScrub(readout,
    () => currentNumeric(col),
    (start, delta) => {
      const v = clamp(start + delta, def.min, def.max);
      const a = app();
      if (a) a.setCellData(col, hex(v, def.digits));
      big.textContent = hex(v, def.digits);
      readout.setAttribute('aria-valuenow', String(v));
      return v;
    },
    def.per10px,
    () => { // release: REC advance by configured step
      const a = app();
      if (a && a.editMode && typeof a.advanceEditCursor === 'function') a.advanceEditCursor();
      if (a && a.updateCursorVisual) a.updateCursorVisual();
      render();
    });
  main.appendChild(readout);

  const steppers = document.createElement('div');
  steppers.className = 'field-steppers';
  for (const step of [-16, -1, 1, 16]) {
    steppers.appendChild(button(step > 0 ? `+${step}` : String(step),
      'field-step-btn', `${def.label} ${step > 0 ? '+' : ''}${step}`, () => {
        const v = clamp(currentNumeric(col) + step, def.min, def.max);
        commit(col, hex(v, def.digits));
      }));
  }
  main.appendChild(steppers);
  body.appendChild(main);

  // hex pad: exact entry without a touch qwerty
  const pad = document.createElement('div');
  pad.className = 'field-hexpad';
  pad.setAttribute('role', 'group');
  pad.setAttribute('aria-label', `${def.label} hex pad`);
  for (const digit of '0123456789ABCDEF') {
    pad.appendChild(button(digit, 'field-hex-btn', `Hex digit ${digit}`, () => {
      hexEntry += digit;
      if (hexEntry.length >= def.digits) {
        const v = clamp(parseInt(hexEntry, 16), def.min, def.max);
        commit(col, hex(v, def.digits));
      } else {
        render();
      }
    }));
  }
  pad.appendChild(button('⌫', 'field-hex-btn field-hex-util', 'Delete last hex digit', () => {
    hexEntry = hexEntry.slice(0, -1);
    render();
  }));
  pad.appendChild(button('CANCEL', 'field-hex-btn field-hex-util', 'Cancel hex entry, value unchanged', () => {
    hexEntry = '';
    render();
  }));
  body.appendChild(pad);

  const actions = document.createElement('div');
  actions.className = 'field-actions';
  actions.appendChild(button('CLEAR', 'field-clear-btn', `Clear ${def.label.toLowerCase()}`, () => {
    commit(col, def.clear);
  }));
  main.appendChild(actions); // under the steppers, not a tall side column
}

function effectNameFor(num) {
  const fx = FIELD_EFFECTS.find((e) => e.num === canonicalFieldEffect(num));
  return fx ? `${fx.num} ${fx.name}` : (num && num !== '00' ? `${num} effect` : 'no effect');
}

function renderEffect(body) {
  const current = canonicalFieldEffect(currentRaw('fxNum'));
  const list = [...FIELD_EFFECTS];
  if (current && current !== '00' && !list.some((e) => e.num === current)) {
    list.unshift({ num: current, name: 'current effect', def: currentRaw('fxVal') || '00' });
  }
  const main = document.createElement('div');
  main.className = 'field-main';
  const readout = document.createElement('div');
  readout.className = 'field-readout';
  readout.id = 'field-readout';
  readout.setAttribute('role', 'slider');
  readout.setAttribute('aria-label', 'Effect type, drag up or down to cycle');
  const big = document.createElement('span');
  big.className = 'field-readout-value field-readout-fx';
  big.textContent = effectNameFor(current);
  const sub = document.createElement('span');
  sub.className = 'field-readout-sub';
  sub.textContent = `value ${currentRaw('fxVal') || '00'} · drag to cycle`;
  readout.append(big, sub);
  const pick = (fx, advance) => {
    const a = app();
    if (!a) return;
    const same = canonicalFieldEffect(currentRaw('fxNum')) === fx.num;
    a.setCellData('fxNum', fx.num);
    if (!same) a.setCellData('fxVal', fx.def.padStart(fxDigits(), '0').slice(-fxDigits()));
    if (advance && a.editMode && typeof a.advanceEditCursor === 'function') a.advanceEditCursor();
    if (a.updateCursorVisual) a.updateCursorVisual();
    render();
  };
  bindScrub(readout,
    () => Math.max(0, list.findIndex((e) => e.num === canonicalFieldEffect(currentRaw('fxNum')))),
    (startIdx, delta) => {
      const idx = ((startIdx + delta) % list.length + list.length) % list.length;
      const fx = list[idx];
      const a = app();
      if (a) {
        a.setCellData('fxNum', fx.num);
        a.setCellData('fxVal', fx.def.padStart(fxDigits(), '0').slice(-fxDigits()));
      }
      big.textContent = `${fx.num} ${fx.name}`;
      return idx;
    },
    1, // one effect per 10px of scrub
    () => {
      const a = app();
      if (a && a.editMode && typeof a.advanceEditCursor === 'function') a.advanceEditCursor();
      if (a && a.updateCursorVisual) a.updateCursorVisual();
      render();
    });
  main.appendChild(readout);
  const actions = document.createElement('div');
  actions.className = 'field-actions';
  actions.appendChild(button('CLEAR', 'field-clear-btn', 'Clear effect', () => {
    const a = app();
    if (!a) return;
    a.setCellData('fxNum', '00');
    a.setCellData('fxVal', '0'.repeat(fxDigits()));
    if (a.editMode && typeof a.advanceEditCursor === 'function') a.advanceEditCursor();
    if (a.updateCursorVisual) a.updateCursorVisual();
    render();
  }));
  main.appendChild(actions);
  body.appendChild(main);

  const grid = document.createElement('div');
  grid.className = 'field-fx-list';
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', 'Effect types');
  for (const fx of list) {
    const b = button('', 'field-fx-btn' + (fx.num === current ? ' active' : ''),
      `${fx.num} ${fx.name}`, () => pick(fx, true));
    const num = document.createElement('span');
    num.className = 'field-fx-num';
    num.textContent = fx.num;
    const name = document.createElement('span');
    name.className = 'field-fx-name';
    name.textContent = fx.name;
    b.append(num, name);
    b.dataset.fx = fx.num;
    grid.appendChild(b);
  }
  body.appendChild(grid);
}

function render() {
  if (!isFieldOpen() || !openCol) return;
  const a = app();
  // cursor may have moved (advance / keyboard): follow its column
  if (a && a.cursor && a.cursor.colType !== openCol &&
      (FIELD_NUMERIC[a.cursor.colType] || a.cursor.colType === 'fxNum')) {
    openCol = a.cursor.colType;
    hexEntry = '';
  }
  const title = el('field-title');
  const context = el('field-context');
  const hint = el('field-hint');
  const body = el('field-body');
  if (title) title.textContent = FIELD_COL_LABEL[openCol] || openCol;
  if (context) context.textContent = contextText();
  if (hint) hint.textContent = hintText(openCol);
  if (!body) return;
  body.textContent = '';
  if (openCol === 'fxNum') renderEffect(body);
  else renderNumeric(body, openCol);
}

// ---- grid: drag navigates, tap edits ------------------------------

// flattened field sequence across tracks/columns, so scrubbing
// right walks note -> inst -> vol -> pan -> del -> fx -> next track
function fieldSequence() {
  const a = app();
  const seq = [];
  if (!a || !a.song) return seq;
  a.song.tracks.forEach((track, trackIdx) => {
    const noteCols = track.visibleNoteColumns || 1;
    for (let c = 0; c < noteCols; c++) {
      for (const colType of ['note', 'inst', 'vol', 'pan', 'del']) {
        seq.push({ trackIdx, colType, colIndex: c });
      }
    }
    const fxCols = track.visibleEffectColumns || 1;
    for (let c = 0; c < fxCols; c++) {
      seq.push({ trackIdx, colType: 'fxNum', colIndex: c });
      seq.push({ trackIdx, colType: 'fxVal', colIndex: c });
    }
  });
  return seq;
}
function moveField(delta) {
  const a = app();
  if (!a) return;
  const seq = fieldSequence();
  if (!seq.length) return;
  let idx = seq.findIndex((f) => f.trackIdx === a.cursor.trackIdx &&
    f.colType === a.cursor.colType && f.colIndex === a.cursor.colIndex);
  if (idx < 0) idx = 0;
  idx = clamp(idx + delta, 0, seq.length - 1);
  Object.assign(a.cursor, seq[idx], { subCol: 0 });
}
function moveLine(delta) {
  const a = app();
  if (!a || !a.song) return;
  const pat = a.song.patterns[a.currentPatIdx];
  const lines = pat ? pat.numberOfLines : 64;
  // scrub clamps at pattern ends: no wrap, no sequence jump —
  // the finger is steering, ends should feel like ends.
  a.cursor.lineIdx = clamp(a.cursor.lineIdx + delta, 0, lines - 1);
  a.cursor.subCol = 0;
}
function syncCursor() {
  const a = app();
  if (!a) return;
  if (a.updateCursorVisual) a.updateCursorVisual();
  if (a.scrollToLine) a.scrollToLine(a.cursor.lineIdx);
  if (a.updatePosIndicator) a.updatePosIndicator(a.currentSeqIdx, a.currentPatIdx, a.cursor.lineIdx);
  if (a.audio && !a.audio.isPlaying) {
    a.audio.currentLineIndex = a.cursor.lineIdx;
    a.audio.currentSeqIndex = a.currentSeqIdx;
    if (a.highlightPlayingLine) a.highlightPlayingLine(a.cursor.lineIdx);
  }
  if (isFieldOpen()) render();
}
function parseToken(target) {
  const token = target && target.closest ? target.closest('.cell-token') : null;
  if (!token || !token.id) return null;
  const m = token.id.match(/^token-(\d+)-(\d+)-([A-Za-z]+)-(\d+)$/);
  if (!m) return null;
  return {
    trackIdx: Number(m[1]), lineIdx: Number(m[2]),
    colType: m[3], colIndex: Number(m[4]),
  };
}
function auditionCell(field) {
  const a = app();
  if (!a || !a.song) return;
  const pat = a.song.patterns[a.currentPatIdx];
  const pTrack = pat && pat.tracks[field.trackIdx];
  const line = pTrack && pTrack.lines[field.lineIdx];
  const nc = line && line.noteColumns && line.noteColumns[field.colIndex];
  if (!nc) return;
  const midi = stringToMidiNote(nc.note);
  if (midi < 0 || midi > 119) return;
  const inst = parseInt(nc.instrument, 16);
  const instIdx = Number.isNaN(inst) ? (a.currentInstrumentIdx || 0) : inst;
  // gated + toggle (oz, dec 13 ~18:15: clicked a looping
  // sample note and it looped forever). click audition is
  // bounded; clicking the same note again stops it now.
  const sounding = a.auditionVoices && a.auditionVoices.get('field-audition');
  if (sounding && sounding.instIdx === instIdx && sounding.midiNote === midi) {
    if (a.stopAudition) a.stopAudition('field-audition');
    return;
  }
  if (a.startAudition) {
    a.startAudition('field-audition', instIdx, midi, { gateMs: 1500 });
  }
}
function tapField(field, pointerType) {
  const a = app();
  if (!a) return;
  const prevTrack = a.cursor.trackIdx;
  Object.assign(a.cursor, field, { subCol: 0 });
  // tapping into another track selects its defaultInstrument
  if (field.trackIdx !== prevTrack &&
      typeof a.selectTrackDefaultInstrument === 'function') {
    a.selectTrackDefaultInstrument(field.trackIdx);
  }
  syncCursor();
  const touchLike = pointerType === 'touch' || pointerType === 'pen';
  if (field.colType === 'note') {
    if (a.editMode && touchLike) openField('note');
    else auditionCell(field);
    return;
  }
  if (touchLike) openField(field.colType);
}

function initGrid() {
  const grid = el('pattern-grid');
  if (!grid) return;
  let drag = null;
  grid.addEventListener('pointerdown', (e) => {
    if (document.documentElement.dataset.mode === 'player') return;
    const field = parseToken(e.target);
    if (!field) return;
    drag = {
      x: e.clientX, y: e.clientY, accX: 0, accY: 0,
      field, pointerType: e.pointerType || 'mouse',
      time: Date.now(), scrubbing: false,
    };
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.scrubbing && Math.hypot(dx, dy) < FIELD_DRAG_THRESHOLD_PX) return;
    if (!drag.scrubbing) {
      drag.scrubbing = true;
      // select where the finger landed, then steer from there;
      // page/grid scroll is held off by touch-action on the grid
      // while scrubbing (css), restored when the drag ends.
      const a = app();
      if (a) Object.assign(a.cursor, drag.field, { subCol: 0 });
      grid.classList.add('scrubbing');
      document.body.classList.add('grid-scrubbing');
    }
    e.preventDefault();
    drag.accX += e.clientX - (drag.lastX ?? drag.x);
    drag.accY += e.clientY - (drag.lastY ?? drag.y);
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    const STEP_X = 28; // px per field
    const STEP_Y = 22; // px per line
    let moved = false;
    while (drag.accX >= STEP_X) { moveField(1); drag.accX -= STEP_X; moved = true; }
    while (drag.accX <= -STEP_X) { moveField(-1); drag.accX += STEP_X; moved = true; }
    while (drag.accY >= STEP_Y) { moveLine(1); drag.accY -= STEP_Y; moved = true; }
    while (drag.accY <= -STEP_Y) { moveLine(-1); drag.accY += STEP_Y; moved = true; }
    if (moved) syncCursor();
  }, { passive: false });
  const endDrag = (e) => {
    if (!drag) return;
    const wasScrub = drag.scrubbing;
    const field = drag.field;
    const pointerType = drag.pointerType;
    const quick = Date.now() - drag.time < 700;
    drag = null;
    grid.classList.remove('scrubbing');
    document.body.classList.remove('grid-scrubbing');
    if (wasScrub) {
      suppressClick = true; // the click after a scrub selects nothing
      setTimeout(() => { suppressClick = false; }, 0);
      syncCursor();
    } else if (quick && e.type === 'pointerup') {
      tapField(field, pointerType);
    }
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  grid.addEventListener('click', (e) => {
    if (suppressClick) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  grid.addEventListener('dblclick', (e) => {
    if (document.documentElement.dataset.mode === 'player') return;
    const field = parseToken(e.target);
    if (!field) return;
    const a = app();
    if (!a) return;
    Object.assign(a.cursor, field, { subCol: 0 });
    syncCursor();
    if (field.colType === 'note') {
      if (a.editMode) openField('note');
      else auditionCell(field);
    } else {
      openField(field.colType);
    }
  });
}

function init() {
  initGrid();
  const close = el('btn-field-close');
  if (close) close.addEventListener('click', closeField);
  // piano and field sheet share the bottom: opening one closes
  // the other (piano toggle handler runs before this listener,
  // fields.js loads after piano.js).
  const pianoToggle = el('btn-piano-toggle');
  if (pianoToggle) {
    pianoToggle.addEventListener('click', () => {
      if (window.TrackistPiano && window.TrackistPiano.isPianoOpen()) closeField();
    });
  }
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && isFieldOpen()) {
      e.preventDefault();
      e.stopPropagation();
      closeField();
    }
  }, true);
  // keep context honest when the cursor moves by keyboard/click
  document.addEventListener('keyup', () => { if (isFieldOpen()) render(); });
  document.addEventListener('click', () => {
    if (isFieldOpen()) setTimeout(render, 0);
  });
}

window.TrackistFields = {
  openField, closeField, isFieldOpen, render,
  getState: () => ({ openCol, hexEntry }),
  effects: FIELD_EFFECTS,
};
init();
