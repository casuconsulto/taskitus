// trackist on-screen piano — touch note input, with scales.
//
// regular piano board (the no-scale 'chromatic' selection):
// one octave plus the top c (13 keys): at phone width that
// keeps white keys around 48px instead of squeezing two
// octaves into unusable slivers. the flat chromatic scale is
// a different selection: 12 degrees, pad board, root live.
//
// scale board: picking a root + a named scale (js/scales.js)
// replaces the piano layout with equal pads in scale order —
// two octaves plus the top root (7-note scale = 15 pads,
// pentatonic = 11, 8-note bebop = 17), each pad labelled with
// its note name and scale degree, root pads highlighted. pads
// shrink to fit one row at phone width rather than wrapping, so
// the board always reads left-to-right as pitch ascending; at
// 390px a 17-pad bebop board gives ~20px pads, narrow but still
// taller than the 44px touch-target floor. note names use the
// app's sharp spelling (model.js NOTE_NAMES), so a b3 degree may
// be labelled D# rather than Eb — enharmonic, documented, and
// consistent with the pattern editor.
//
// scales are cents offsets from the root (see js/scales.js):
// v1 is 12-tone only, pitch = root + cents/100 semitones.
// microtonal scales later are cents values that are not
// multiples of 100; they will also need cents-offset note
// storage, which this pass deliberately does not build.
//
// custom scales: a 12-toggle degree row (root always on), a
// name, save/delete. saved customs persist in localStorage and
// appear in the dropdown under Custom; toggling degrees
// live-updates the board before saving. root + scale selection
// also persist and restore on load.
//
// octave shift stays in sync with the existing octave setting
// (#input-octave in the drawer / app.currentOctave), the same
// octave the typing keyboard (js/keyboard.js) uses: midi =
// octave * 12 + semitone, so oct 4 c is midi 48 / C-4. on the
// scale board the root sits at that octave (root F# at oct 4 =
// F#4 = midi 54) and the board ascends two octaves from there;
// pads past midi 119 (only reachable at oct 7-8) render
// disabled. root is one shared state with the typing
// keyboard: in scale mode it is the scale root, in regular
// piano mode it is the typing base note (z sounds it) while
// this board still starts on c — the selector stays live in
// both, kp4/kp6 transpose it, and every change fires
// 'trackist-scale-change' for anything tracking root/scale.
//
// input modality follows the selected instrument (oz, dec 23
// 2026): a meta instrument (kit/layer/split) selected turns the
// footer button and this sheet into pads — one labelled pad per
// mapped child/zone/stack, tap auditions through the meta
// (choke groups apply) and writes the pad note + meta instrument
// under the same rules below. any other instrument (sample,
// live synth, a drum child) keeps the piano/scale board. the
// button morphs live when selection changes kind, sheet open or
// not. pads used to be a sidebar tab; the sheet is where note
// input lives, so the tab folded into here.
//
// kit pads also carry their typing keys (every typing row
// plays pads in pad order — js/keyboard.js) and -/+ note
// steppers: pad notes are user-selectable, duplicates are
// refused naming the owner, written pattern notes are not
// rewritten (oz, dec 23 2026). unmapped literal notes
// audition the nearest pad, named in the status line.
//
// write rules (also shown in the sheet hint, never silent),
// identical for chromatic keys, scale pads, and meta pads:
//  - tapping a key always auditions it with the current instrument,
//    held for as long as the key is held;
//  - in the NANO view, a tap writes the note onto the selected
//    step (rec mode or not — nano is an editor). with no step
//    selected it is audition-only, it does not guess a step;
//  - in the pattern editor with REC on and the cursor on a note
//    column, a tap writes note + instrument at the cursor and
//    advances by the edit step, exactly like keyboard entry;
//  - otherwise (REC off, or cursor on a non-note column) it is
//    audition-only and writes nothing.

import { midiNoteToString } from './model.js';
import { SCALES, CUSTOM_DEGREES, scaleById, customScale } from './scales.js';
import { isMetaInstrument, metaPads } from './meta.js';
import { kitKeysForPad } from './keyboard.js';

const SEMITONES = [
  { semi: 0, name: 'C', black: false }, { semi: 1, name: 'C#', black: true },
  { semi: 2, name: 'D', black: false }, { semi: 3, name: 'D#', black: true },
  { semi: 4, name: 'E', black: false }, { semi: 5, name: 'F', black: false },
  { semi: 6, name: 'F#', black: true }, { semi: 7, name: 'G', black: false },
  { semi: 8, name: 'G#', black: true }, { semi: 9, name: 'A', black: false },
  { semi: 10, name: 'A#', black: true }, { semi: 11, name: 'B', black: false },
  { semi: 12, name: 'C', black: false },
];
const ROOT_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NEW_CUSTOM = '__new_custom__';
const LS_ROOT = 'trackistPianoRoot';
const LS_SCALE = 'trackistPianoScale';
const LS_CUSTOMS = 'trackistPianoCustomScales';

function el(id) {
  return typeof document !== 'undefined'
    ? document.getElementById(id) : null;
}
function app() { return window.trackerApp || null; }
function lsGet(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function lsSet(key, value) {
  try { window.localStorage.setItem(key, value); } catch { /* private mode etc. */ }
}

// ---- scale state -------------------------------------------------
let rootSemi = 0;              // 0 = C .. 11 = B
let scaleId = 'chromatic';     // built-in id, 'custom:<name>', or NEW_CUSTOM
let customs = [];              // [{ name, degrees: ['1', 'b3', ...] }]
let draftDegrees = null;       // degree labels being edited, or null
let draftName = '';            // name being edited
let editingName = null;        // saved custom being edited, or null for new

function loadState() {
  const root = parseInt(lsGet(LS_ROOT), 10);
  if (Number.isInteger(root) && root >= 0 && root <= 11) rootSemi = root;
  try {
    const parsed = JSON.parse(lsGet(LS_CUSTOMS) || '[]');
    if (Array.isArray(parsed)) {
      customs = parsed.filter((c) => c && typeof c.name === 'string' &&
        Array.isArray(c.degrees));
    }
  } catch { customs = []; }
  const savedScale = lsGet(LS_SCALE);
  if (savedScale && (scaleById(savedScale) ||
      customs.some((c) => `custom:${c.name}` === savedScale))) {
    scaleId = savedScale;
  }
  syncDraftFromSelection();
}

function emitScaleChange() {
  document.dispatchEvent(new CustomEvent('trackist-scale-change', {
    detail: getScaleState(),
  }));
}

function persistSelection() {
  lsSet(LS_ROOT, String(rootSemi));
  // an unsaved new-custom draft does not survive reload; persist
  // chromatic instead of a dangling selection.
  lsSet(LS_SCALE, scaleId === NEW_CUSTOM ? 'chromatic' : scaleId);
}

function persistCustoms() {
  lsSet(LS_CUSTOMS, JSON.stringify(customs));
}

function isCustomSelection() {
  return scaleId === NEW_CUSTOM || scaleId.startsWith('custom:');
}

// the scale the board currently shows, draft included.
function currentScale() {
  if (isCustomSelection()) {
    return customScale(draftName || 'Custom', draftDegrees || ['1']);
  }
  return scaleById(scaleId) || scaleById('chromatic');
}

function syncDraftFromSelection() {
  if (scaleId.startsWith('custom:')) {
    const found = customs.find((c) => `custom:${c.name}` === scaleId);
    editingName = found ? found.name : null;
    draftName = found ? found.name : '';
    draftDegrees = found ? [...found.degrees] : ['1'];
  } else if (scaleId !== NEW_CUSTOM) {
    editingName = null;
    draftName = '';
    draftDegrees = null;
  }
}

function currentOctave() {
  const a = app();
  if (a && typeof a.currentOctave === 'number') return a.currentOctave;
  const input = el('input-octave');
  const v = input ? parseInt(input.value, 10) : 4;
  return Number.isNaN(v) ? 4 : v;
}

function setOctave(oct) {
  const value = Math.max(0, Math.min(8, oct));
  const a = app();
  if (a) a.currentOctave = value;
  const input = el('input-octave');
  if (input && String(input.value) !== String(value)) {
    input.value = String(value);
    // let app.js's own octave handler see it too
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  renderKeys();
  updateHint();
  emitScaleChange();
}

// ---- input modality: piano board vs meta pads -------------------
// 'pads' when the selected instrument is a meta instrument,
// 'piano' otherwise. the footer button, sheet title, and board
// all follow this; refreshModality() re-syncs after selection
// or song changes.
// the sheet addresses the meta when a pool sub is selected
// for editing (app.effectiveInstrumentIdx); raw selection is
// the fallback for harnesses without it.
function effectiveIdx() {
  const a = app();
  if (!a) return 0;
  return typeof a.effectiveInstrumentIdx === 'function'
    ? a.effectiveInstrumentIdx() : (a.currentInstrumentIdx || 0);
}

export function inputModality() {
  const a = app();
  if (!a || !a.song) return 'piano';
  const inst = a.song.instruments[effectiveIdx()];
  return isMetaInstrument(inst) ? 'pads' : 'piano';
}

let lastModalityKey = null;

export function refreshModality() {
  const a = app();
  const modality = inputModality();
  const metaIdx = modality === 'pads' ? effectiveIdx() : null;
  const toggle = el('btn-piano-toggle');
  if (toggle) {
    toggle.textContent = modality === 'pads' ? '🥁 PADS' : '🎹 PIANO';
    toggle.title = modality === 'pads'
      ? 'Toggle drum pads' : 'Toggle on-screen piano';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.dataset.modality = modality;
  }
  const sheet = el('piano-sheet');
  if (sheet) {
    sheet.setAttribute('aria-label',
      modality === 'pads' ? 'Drum pads' : 'On-screen piano');
    sheet.dataset.modality = modality;
  }
  const title = document.querySelector('.piano-title');
  if (title) title.textContent = modality === 'pads' ? 'PADS' : 'PIANO';
  // scale/octave controls steer the piano board only; pad notes
  // are fixed by the mapping.
  const scaleControls = document.querySelector('.piano-scale-controls');
  if (scaleControls) {
    scaleControls.style.display = modality === 'pads' ? 'none' : '';
  }
  const octave = document.querySelector('.piano-octave');
  if (octave) octave.style.display = modality === 'pads' ? 'none' : '';
  const custom = el('piano-custom');
  if (custom && modality === 'pads') custom.hidden = true;
  const key = `${modality}:${metaIdx}`;
  if (key !== lastModalityKey) {
    lastModalityKey = key;
    renderKeys();
  }
  updateHint();
  return modality;
}

function writeNote(midi, instIdx) {
  const a = app();
  if (!a || !a.song) return 'audition';
  if (a.activeSidebarTab === 'nano') {
    const nano = window.TrackistNano;
    if (nano && nano.placeNoteOnSelected(midi, instIdx)) return 'nano';
    return 'audition';
  }
  if (a.editMode && a.cursor && a.cursor.colType === 'note' &&
      typeof a.setCellData === 'function') {
    a.setCellData('note', midiNoteToString(midi));
    a.setCellData('inst',
      String(instIdx !== undefined ? instIdx
        : effectiveIdx()).padStart(2, '0'));
    if (typeof a.advanceEditCursor === 'function') a.advanceEditCursor();
    return 'pattern';
  }
  return 'audition';
}

function keyboardHintText() {
  return scaleId === 'chromatic'
    ? 'typing rows are a regular piano (z-/ + q-p) in the note lane; ` loop, kp2/kp8 octave, kp4/kp6 transpose base, \\ note off, shift+esc panic.'
    : 'typing rows zaq1 play scale degrees in the note lane; ` loop, kp2/kp8 octave, kp4/kp6 transpose root, \\ note off, shift+esc panic.';
}

export function pianoHintText() {
  const a = app();
  if (inputModality() === 'pads') {
    const inst = a.song.instruments[effectiveIdx()];
    const who = `${String(effectiveIdx()).padStart(2, '0')} ` +
      `${inst.name} (${inst.meta.mapping.type})`;
    // kit typing layout in words (labels, not color alone):
    // pad order + the row rule + nearest-pad + remap.
    let kit = '';
    if (inst.meta.mapping.type === 'kit') {
      const order = metaPads(a.song.instruments, effectiveIdx())
        .map((p) => `${p.index + 1} ${p.label.toLowerCase()} ` +
          p.note.toLowerCase()).join(' · ');
      kit = ` pad order: ${order}. typing rows z/a/q/1 play ` +
        'pads in order left to right on every row, wrapping ' +
        'past the last pad; unmapped notes audition the ' +
        'nearest pad. −/+ under a pad changes its note; ' +
        'written pattern notes are not rewritten.';
    }
    if (a.activeSidebarTab === 'nano') {
      const nano = window.TrackistNano;
      const selected = nano && nano.getState().selectedStep !== null;
      return (selected
        ? `NANO: pads write onto the selected step. ${who}`
        : `NANO audition only — tap a step to select it, then pads write there. ${who}`) + kit;
    }
    if (a.editMode && a.cursor && a.cursor.colType === 'note') {
      return `REC on: pads write at the pattern cursor and advance. ${who}` + kit;
    }
    if (a.editMode) {
      return `Audition only — move the cursor to a note column to write. ${who}` + kit;
    }
    return `Audition only — turn REC on to write notes, or select a NANO step. ${who}` + kit;
  }
  if (a && a.activeSidebarTab === 'nano') {
    const nano = window.TrackistNano;
    const selected = nano && nano.getState().selectedStep !== null;
    return (selected
      ? 'NANO: keys write onto the selected step. '
      : 'NANO audition only — tap a step to select it, then keys write there. ') +
      keyboardHintText();
  }
  if (a && a.editMode && a.cursor && a.cursor.colType === 'note') {
    return 'REC on: keys write at the pattern cursor and advance. ' +
      keyboardHintText();
  }
  if (a && a.editMode) {
    return 'Audition only — move the cursor to a note column to write. ' +
      keyboardHintText();
  }
  return 'Audition only — turn REC on to write notes, or select a NANO step. ' +
    keyboardHintText();
}

function updateHint() {
  const hint = el('piano-hint');
  if (hint) hint.textContent = pianoHintText();
  const label = el('piano-octave-label');
  if (label) label.textContent = `OCT ${currentOctave()}`;
}

function pressKey(midi, code) {
  const a = app();
  if (a && typeof a.startAudition === 'function') {
    a.startAudition(code, effectiveIdx(), midi);
  } else if (a && typeof a.auditionInstrument === 'function') {
    a.auditionInstrument(effectiveIdx(), midi);
  }
  const result = writeNote(midi);
  updateHint();
  return result;
}

// pad press: audition through the meta instrument (choke groups
// resolve in app.startAudition), write pad note + meta index.
export function pressPad(pad, code) {
  const a = app();
  if (!a || !a.song) return 'audition';
  const metaIdx = effectiveIdx();
  if (typeof a.startAudition === 'function') {
    a.startAudition(code || `pad-${metaIdx}-${pad.midi}`, metaIdx, pad.midi);
  } else if (typeof a.auditionInstrument === 'function') {
    a.auditionInstrument(metaIdx, pad.midi);
  }
  const result = writeNote(pad.midi, metaIdx);
  updateHint();
  return result;
}

function releaseKey(code) {
  const a = app();
  if (a && typeof a.stopAudition === 'function') a.stopAudition(code);
}

function bindPress(btn, midi) {
  const code = `piano-${midi}`;
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    btn.classList.add('active');
    pressKey(midi, code);
  });
  const release = () => { btn.classList.remove('active'); releaseKey(code); };
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointerleave', release);
  btn.addEventListener('pointercancel', release);
}

function renderChromatic(wrap) {
  const octave = currentOctave();
  let whiteIndex = 0;
  for (const key of SEMITONES) {
    const midi = octave * 12 + key.semi;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = key.black ? 'piano-key black' : 'piano-key white';
    btn.dataset.midi = String(midi);
    btn.dataset.note = midiNoteToString(midi);
    btn.setAttribute('aria-label', `Piano key ${midiNoteToString(midi)}`);
    if (key.black) {
      // sit on the boundary after the previous white key; 8 whites
      btn.style.left = `calc(${whiteIndex} * (100% / 8) - (100% / 8 * 0.31))`;
    } else {
      const label = document.createElement('span');
      label.className = 'piano-key-label';
      label.textContent = key.semi === 0 || key.semi === 12
        ? midiNoteToString(midi) : key.name;
      btn.appendChild(label);
      whiteIndex++;
    }
    bindPress(btn, midi);
    wrap.appendChild(btn);
  }
}

function renderScaleBoard(wrap) {
  const scale = currentScale();
  const baseMidi = currentOctave() * 12 + rootSemi;
  const pads = [];
  for (let octaveOffset = 0; octaveOffset < 2; octaveOffset++) {
    for (const note of scale.notes) {
      pads.push({ degree: note.degree, cents: note.cents + octaveOffset * 1200 });
    }
  }
  pads.push({ degree: '1', cents: 2400 }); // top root
  for (const pad of pads) {
    // v1 cents are multiples of 100; microtonal later rounds to
    // the nearest semitone for the written note (see header).
    const midi = baseMidi + Math.round(pad.cents / 100);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'piano-pad' + (pad.degree === '1' ? ' root' : '');
    btn.dataset.midi = String(midi);
    btn.dataset.note = midiNoteToString(midi);
    btn.dataset.degree = pad.degree;
    btn.dataset.cents = String(pad.cents);
    const noteName = ROOT_NAMES[((midi % 12) + 12) % 12];
    btn.setAttribute('aria-label',
      `Scale pad ${noteName}, degree ${pad.degree}, ${midiNoteToString(midi)}`);
    const nameEl = document.createElement('span');
    nameEl.className = 'piano-pad-note';
    nameEl.textContent = noteName;
    const degreeEl = document.createElement('span');
    degreeEl.className = 'piano-pad-degree';
    degreeEl.textContent = pad.degree;
    btn.appendChild(nameEl);
    btn.appendChild(degreeEl);
    if (midi < 0 || midi > 119) {
      btn.disabled = true;
      btn.classList.add('out-of-range');
    } else {
      bindPress(btn, midi);
    }
    wrap.appendChild(btn);
  }
}

// meta pads board: one large labelled pad per mapping entry —
// child name + note (+ choke group, typing keys) as text,
// never color alone. kit pads get -/+ note steppers under
// the pad (user-selectable pad notes; duplicates refused
// naming the owner via app.remapPad).
function renderMetaPads(wrap) {
  const a = app();
  const metaIdx = effectiveIdx();
  const isKit = a.song.instruments[metaIdx].meta.mapping.type === 'kit';
  for (const pad of metaPads(a.song.instruments, metaIdx)) {
    const cell = document.createElement('div');
    cell.className = 'pad-cell';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pad-btn';
    btn.dataset.midi = String(pad.midi);
    btn.dataset.note = pad.note;
    btn.dataset.child = String(pad.child);
    if (pad.index !== undefined) btn.dataset.padIndex = String(pad.index);
    const keys = isKit ? kitKeysForPad(pad.index) : [];
    btn.setAttribute('aria-label',
      `pad ${pad.label}, note ${pad.note}` +
      (pad.choke ? `, choke group ${pad.choke}` : '') +
      (keys.length ? `, typing keys ${keys.join(' ')}` : ''));
    const label = document.createElement('span');
    label.className = 'pad-label';
    label.textContent = pad.label;
    const sub = document.createElement('span');
    sub.className = 'pad-sub';
    sub.textContent = pad.note +
      (pad.choke ? ` · choke ${pad.choke}` : '') +
      (keys.length ? ` · keys ${keys.join('/')}` : '');
    btn.appendChild(label);
    btn.appendChild(sub);
    const code = `pad-${metaIdx}-${pad.midi}`;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      btn.classList.add('active');
      pressPad(pad, code);
    });
    const release = () => { btn.classList.remove('active'); releaseKey(code); };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointerleave', release);
    btn.addEventListener('pointercancel', release);
    cell.appendChild(btn);
    if (isKit) {
      const edit = document.createElement('div');
      edit.className = 'pad-note-edit';
      const step = (delta, glyph) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pad-note-step';
        b.textContent = glyph;
        b.setAttribute('aria-label',
          `${pad.label} pad note ${delta < 0 ? 'down' : 'up'} ` +
          `a semitone from ${pad.note}`);
        b.addEventListener('click', () => {
          if (typeof a.remapPad === 'function') {
            a.remapPad(metaIdx, pad.index, pad.midi + delta);
          }
        });
        return b;
      };
      const noteSpan = document.createElement('span');
      noteSpan.className = 'pad-note-label';
      noteSpan.textContent = pad.note;
      edit.append(step(-1, '−'), noteSpan, step(1, '+'));
      cell.appendChild(edit);
    }
    wrap.appendChild(cell);
  }
}

// re-render pads + hint after a pad remap (labels, typing
// keys, and hint pad order all read the mapping live).
export function refreshPads() {
  renderKeys();
  updateHint();
}

function renderKeys() {
  const wrap = el('piano-keys');
  if (!wrap) return;
  wrap.textContent = '';
  if (inputModality() === 'pads') {
    wrap.classList.remove('scale-board');
    wrap.classList.add('pads-board');
    renderMetaPads(wrap);
    updateHint();
    return;
  }
  wrap.classList.remove('pads-board');
  const chromatic = scaleId === 'chromatic';
  wrap.classList.toggle('scale-board', !chromatic);
  if (chromatic) renderChromatic(wrap);
  else renderScaleBoard(wrap);
  updateHint();
}

// ---- scale controls ------------------------------------------------

function buildRootOptions() {
  const sel = el('piano-root');
  if (!sel) return;
  sel.textContent = '';
  ROOT_NAMES.forEach((name, semi) => {
    const opt = document.createElement('option');
    opt.value = String(semi);
    opt.textContent = name;
    opt.disabled = false;
    sel.appendChild(opt);
  });
  sel.value = String(rootSemi);
  // root is live in both modes now: scale root in scale mode,
  // typing-keyboard base note in regular piano mode (this
  // board still starts on c). explicit attribute sync: a stale
  // disabled attribute leaves the options marked disabled in
  // the accessibility tree even when the select works.
  sel.disabled = false;
  sel.removeAttribute('disabled');
  sel.setAttribute('aria-disabled', 'false');
  sel.title = scaleId === 'chromatic'
    ? 'typing keyboard base note; piano board starts on c'
    : 'scale root note';
}

function buildScaleOptions() {
  const sel = el('piano-scale');
  if (!sel) return;
  sel.textContent = '';
  let groupEl = null;
  let groupName = null;
  for (const scale of SCALES) {
    if (scale.group !== groupName) {
      groupName = scale.group;
      groupEl = document.createElement('optgroup');
      groupEl.label = groupName;
      sel.appendChild(groupEl);
    }
    const opt = document.createElement('option');
    opt.value = scale.id;
    opt.textContent = scale.name;
    groupEl.appendChild(opt);
  }
  const customGroup = document.createElement('optgroup');
  customGroup.label = 'Custom';
  for (const custom of customs) {
    const opt = document.createElement('option');
    opt.value = `custom:${custom.name}`;
    opt.textContent = custom.name;
    customGroup.appendChild(opt);
  }
  const newOpt = document.createElement('option');
  newOpt.value = NEW_CUSTOM;
  newOpt.textContent = 'New custom…';
  customGroup.appendChild(newOpt);
  sel.appendChild(customGroup);
  sel.value = scaleId;
  if (sel.value !== scaleId) sel.value = 'chromatic';
}

function renderCustomEditor() {
  const editor = el('piano-custom');
  if (!editor) return;
  const show = isCustomSelection();
  editor.hidden = !show;
  if (!show) return;
  const row = el('piano-custom-degrees');
  if (row) {
    row.textContent = '';
    for (const { degree } of CUSTOM_DEGREES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'piano-degree-toggle';
      btn.dataset.degree = degree;
      btn.textContent = degree;
      const on = (draftDegrees || ['1']).includes(degree);
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
      if (degree === '1') {
        btn.disabled = true; // root is always in the scale
        btn.title = 'Root is always in the scale';
      }
      btn.addEventListener('click', () => {
        const set = new Set(draftDegrees || ['1']);
        if (set.has(degree)) set.delete(degree);
        else set.add(degree);
        set.add('1');
        draftDegrees = CUSTOM_DEGREES
          .map((d) => d.degree).filter((d) => set.has(d));
        renderCustomEditor();
        renderKeys(); // live board update, before any save
        emitScaleChange(); // typing rows follow the draft too
      });
      row.appendChild(btn);
    }
  }
  const nameInput = el('piano-custom-name');
  if (nameInput && nameInput.value !== draftName) nameInput.value = draftName;
  const del = el('btn-piano-custom-delete');
  if (del) del.hidden = !editingName;
}

function refreshScaleControls() {
  buildRootOptions();
  buildScaleOptions();
  renderCustomEditor();
}

function setRoot(semi) {
  rootSemi = Math.max(0, Math.min(11, semi));
  persistSelection();
  buildRootOptions();
  renderKeys();
  emitScaleChange();
}

function setScale(id) {
  if (id === NEW_CUSTOM) {
    // start the draft from the board being replaced, so "make a
    // variant of this" is the natural flow. degrees outside the
    // 12 toggle labels (b4, #2, #6) map by cents.
    const prev = currentScale();
    const centsWanted = new Set(prev.notes.map((n) => n.cents));
    draftDegrees = CUSTOM_DEGREES
      .filter((d) => centsWanted.has(d.cents)).map((d) => d.degree);
    if (!draftDegrees.includes('1')) draftDegrees.unshift('1');
    draftName = '';
    editingName = null;
    scaleId = NEW_CUSTOM;
  } else {
    scaleId = id;
    syncDraftFromSelection();
  }
  persistSelection();
  refreshScaleControls();
  renderKeys();
  emitScaleChange();
}

function saveCustom() {
  const nameInput = el('piano-custom-name');
  const name = (nameInput ? nameInput.value : draftName).trim();
  if (!name) {
    if (nameInput) nameInput.focus();
    return false;
  }
  const entry = { name, degrees: [...(draftDegrees || ['1'])] };
  // saving over the custom being edited replaces it, rename
  // included; saving a new name that collides overwrites that
  // entry rather than duplicating it in the dropdown.
  customs = customs.filter((c) => c.name !== editingName && c.name !== name);
  customs.push(entry);
  customs.sort((a, b) => a.name.localeCompare(b.name));
  editingName = name;
  draftName = name;
  scaleId = `custom:${name}`;
  persistCustoms();
  persistSelection();
  refreshScaleControls();
  renderKeys();
  emitScaleChange();
  return true;
}

function deleteCustom() {
  if (!editingName) return false;
  customs = customs.filter((c) => c.name !== editingName);
  editingName = null;
  draftName = '';
  draftDegrees = null;
  scaleId = 'chromatic';
  persistCustoms();
  persistSelection();
  refreshScaleControls();
  renderKeys();
  emitScaleChange();
  return true;
}

export function getScaleState() {
  return {
    root: rootSemi,
    rootName: ROOT_NAMES[rootSemi],
    scaleId,
    scale: currentScale(),
    customs: customs.map((c) => ({ name: c.name, degrees: [...c.degrees] })),
    draftDegrees: draftDegrees ? [...draftDegrees] : null,
  };
}

export function isPianoOpen() {
  const sheet = el('piano-sheet');
  return !!sheet && !sheet.hidden;
}

export function setPianoOpen(open) {
  const sheet = el('piano-sheet');
  const toggle = el('btn-piano-toggle');
  if (!sheet) return;
  sheet.hidden = !open;
  if (toggle) {
    toggle.setAttribute('aria-pressed', String(open));
    toggle.classList.toggle('active', open);
  }
  if (open) { refreshModality(); renderKeys(); updateHint(); }
}

function init() {
  loadState();
  const toggle = el('btn-piano-toggle');
  const close = el('btn-piano-close');
  const down = el('piano-oct-down');
  const up = el('piano-oct-up');
  const octInput = el('input-octave');
  const rootSel = el('piano-root');
  const scaleSel = el('piano-scale');
  const nameInput = el('piano-custom-name');
  const saveBtn = el('btn-piano-custom-save');
  const deleteBtn = el('btn-piano-custom-delete');
  if (toggle) toggle.addEventListener('click', () => setPianoOpen(!isPianoOpen()));
  if (close) close.addEventListener('click', () => setPianoOpen(false));
  if (down) down.addEventListener('click', () => setOctave(currentOctave() - 1));
  if (up) up.addEventListener('click', () => setOctave(currentOctave() + 1));
  if (octInput) {
    const sync = () => { renderKeys(); updateHint(); };
    octInput.addEventListener('input', sync);
    octInput.addEventListener('change', sync);
  }
  if (rootSel) rootSel.addEventListener('change', () => setRoot(parseInt(rootSel.value, 10)));
  if (scaleSel) scaleSel.addEventListener('change', () => setScale(scaleSel.value));
  if (nameInput) nameInput.addEventListener('input', () => { draftName = nameInput.value; });
  if (saveBtn) saveBtn.addEventListener('click', saveCustom);
  if (deleteBtn) deleteBtn.addEventListener('click', deleteCustom);
  // rec/tab state changes the write rule — refresh the hint after
  // clicks that could change it (rec toggle, sidebar tabs).
  // instrument selection also rides clicks (inst list, nano
  // instrument mode): modality follows it live, sheet open or not.
  document.addEventListener('click', () => setTimeout(() => {
    refreshModality();
    updateHint();
  }, 0));
  window.addEventListener('trackist:song-loaded', () => {
    lastModalityKey = null;
    refreshModality();
  });
  refreshScaleControls();
  refreshModality();
  renderKeys();
}

if (typeof window !== 'undefined') {
  window.TrackistPiano = {
    setPianoOpen, isPianoOpen, pressKey, pressPad, pianoHintText,
    inputModality, refreshModality, refreshPads,
    getScaleState, setRoot, setScale, setOctave, saveCustom, deleteCustom,
    scales: SCALES,
  };
  if (typeof document !== 'undefined') init();
}
