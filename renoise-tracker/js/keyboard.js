// trackist typing -> audio keyboard — pure mapping + key
// classification (oz, dec 13 2026). app.js owns the DOM side
// (audition, writing, badge); everything decidable without a
// DOM lives here so tools/test-keyboard.js can prove it.
//
// two geometries, chosen by the scale selection:
//  - scale playing mode (any named/custom scale, incl. the flat
//    chromatic preset): the regular piano geometry no longer
//    applies at all. the whole keyboard is straight degree
//    rows, zaq1 = root of successive octaves:
//      1234567890-=   root +3 octaves
//      qwertyuiop[]   root +2
//      asdfghjkl;'    root +1
//      zxcvbnm,./     root, current octave
//    each key right is the next scale degree, wrapping into
//    the next octave past the scale length. rows are uneven
//    (10/11/12/12 keys); the row above covers what the row
//    below truncates.
//  - regular piano (the no-scale selection, scale id
//    'chromatic' for saved-selection compatibility): piano
//    geometry with accidentals, two octaves, z-/ lower and
//    q-p upper, whites on the letter row, sharps above.
//
// both geometries share one base/root state (piano.js rootSemi)
// and the current octave: z sounds root/base at the current
// octave. kp4/kp6 transpose that base in both modes, kp2/kp8
// shift the octave window. backquote arms the audio keyboard
// everywhere (audition only outside the note field); disarmed
// is the old typing behavior exactly. see classifyKey.
//
// keys are e.code physical positions, so the rows follow the
// hardware, not the printed layout. notes outside midi 0..119
// (model.js midiNoteToString range; 120 is OFF) never sound
// and never write — no clamping to a wrong pitch.

export const MIDI_MIN = 0;
export const MIDI_MAX = 119;
export const OCTAVE_MIN = 0;
export const OCTAVE_MAX = 8;

// scale-mode rows, bottom first; index in row = degree index.
export const SCALE_ROWS = [
  ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'],
  ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote'],
  ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP', 'BracketLeft', 'BracketRight'],
  ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal'],
];

// regular piano: code -> semitones above the base note.
// lower octave z-/ (whites zxcvbnm,./, sharps s d g h j l ;),
// upper octave q-p (whites qwertyuiop, sharps 2 3 5 6 7 9 0).
export const REGULAR_MAP = {
  KeyZ: 0, KeyS: 1, KeyX: 2, KeyD: 3, KeyC: 4, KeyV: 5, KeyG: 6,
  KeyB: 7, KeyH: 8, KeyN: 9, KeyJ: 10, KeyM: 11, Comma: 12,
  KeyL: 13, Period: 14, Semicolon: 15, Slash: 16,
  KeyQ: 12, Digit2: 13, KeyW: 14, Digit3: 15, KeyE: 16, KeyR: 17,
  Digit5: 18, KeyT: 19, Digit6: 20, KeyY: 21, Digit7: 22, KeyU: 23,
  KeyI: 24, Digit9: 25, KeyO: 26, Digit0: 27, KeyP: 28,
};

const SCALE_KEY_POS = new Map();
SCALE_ROWS.forEach((row, octaveOffset) => {
  row.forEach((code, degreeIndex) => {
    SCALE_KEY_POS.set(code, { octaveOffset, degreeIndex });
  });
});

// the no-scale selection keeps the historical 'chromatic' id;
// every other selection (named, custom, draft, flat chromatic)
// is scale playing mode.
export function isScaleMode(scaleId) {
  return scaleId !== 'chromatic';
}

export function clampOctave(octave) {
  return Math.max(OCTAVE_MIN, Math.min(OCTAVE_MAX, octave));
}

// transpose the shared root/base by delta semitones. wrapping
// b->c bumps the octave (c->b drops it) so the board moves by
// one semitone instead of jumping eleven; at the octave clamp
// the root still wraps and the octave stays.
export function transposeRoot(root, octave, delta) {
  let nextRoot = root + delta;
  let nextOctave = octave;
  while (nextRoot > 11) { nextRoot -= 12; nextOctave += 1; }
  while (nextRoot < 0) { nextRoot += 12; nextOctave -= 1; }
  return { root: nextRoot, octave: clampOctave(nextOctave) };
}

function inRange(midi) {
  return midi >= MIDI_MIN && midi <= MIDI_MAX ? midi : null;
}

// midi note for a physical key, or null when the key is not
// part of the active geometry or the note is out of range.
// state: { scaleId, scale, root, octave } — scale is the
// scales.js object ({ notes: [{ degree, cents }] }), root is
// rootSemi 0..11, octave is the current octave setting.
export function noteForKey(code, state) {
  const base = state.octave * 12 + state.root;
  if (!isScaleMode(state.scaleId)) {
    const semi = REGULAR_MAP[code];
    return semi === undefined ? null : inRange(base + semi);
  }
  const pos = SCALE_KEY_POS.get(code);
  const notes = state.scale && state.scale.notes;
  if (!pos || !notes || notes.length === 0) return null;
  const len = notes.length;
  const cents = notes[pos.degreeIndex % len].cents;
  // v1 scales are 12-tone (cents are multiples of 100);
  // microtonal cents round to the written semitone, same as
  // the on-screen scale board.
  return inRange(base + pos.octaveOffset * 12 +
    Math.floor(pos.degreeIndex / len) * 12 + Math.round(cents / 100));
}

// is this key part of the active geometry at all (even if its
// note is out of range)? distinguishes "ignore" from
// "fall through to typing".
export function isMappedKey(code, scaleId) {
  return isScaleMode(scaleId)
    ? SCALE_KEY_POS.has(code)
    : REGULAR_MAP[code] !== undefined;
}

const KEYPAD = {
  Numpad2: { type: 'octave', delta: -1 },
  Numpad8: { type: 'octave', delta: 1 },
  Numpad4: { type: 'transpose', delta: -1 },
  Numpad6: { type: 'transpose', delta: 1 },
};

// decide what a keydown means. app.js handles esc/space/
// navigation/delete/inputs before calling this; everything
// else routes through here. input:
//   { code, key, repeat, armed, editMode, colType,
//     scaleId, scale, root, octave, player }
// returns an action or null (fall through, unhandled):
//   { type: 'note', midi, write }  audition; write only rec+note
//   { type: 'off', write }         note OFF; write only rec+note
//   { type: 'octave'|'transpose', delta }
//   { type: 'loop' }               l, disarmed only
//   { type: 'hex' }                typing into a numeric field
//   { type: 'ignore' }             handled, deliberately nothing
export function classifyKey(input) {
  const { code, key, repeat, armed, editMode, colType, player } = input;
  const inNote = colType === 'note';
  const scaleMode = isScaleMode(input.scaleId);
  // audio keys act in the note field always, and everywhere
  // else only while armed. player mode keeps today's reach:
  // note-field audition only, nothing writes, nothing arms.
  const audioActive = !player && (armed || inNote);

  if (player) {
    // l keeps its loop job (it is never armed here); mapped
    // keys audition from the note field as they do today and
    // are swallowed elsewhere so arming cannot leak in.
    if (code === 'KeyL') return { type: 'loop' };
    if (!inNote) {
      return isMappedKey(code, input.scaleId) || KEYPAD[code] ||
        code === 'Backslash' || code === 'Numpad0'
        ? { type: 'ignore' } : null;
    }
    const midi = noteForKey(code, input);
    if (midi !== null) {
      return repeat ? { type: 'ignore' } : { type: 'note', midi, write: false };
    }
    return isMappedKey(code, input.scaleId) || KEYPAD[code] ||
      code === 'Backslash' || code === 'Numpad0'
      ? { type: 'ignore' } : null;
  }

  // keypad octave/transpose + kp0 OFF: armed or note field, so
  // numpad digits still type hex while disarmed. no / and .
  // octave shift — they are scale degrees (oz, dec 13).
  if (audioActive && KEYPAD[code]) return { ...KEYPAD[code] };
  if (audioActive && (code === 'Backslash' || code === 'Numpad0')) {
    return { type: 'off', write: editMode && inNote };
  }
  // legacy OFF keys survive in regular mode's note field only;
  // in scale mode a and 1 are octave roots.
  if (!scaleMode && inNote && (code === 'KeyA' || code === 'Digit1')) {
    return { type: 'off', write: editMode };
  }

  // l is the one mapped key that keeps its typing job while
  // disarmed, note field included; arming is what turns it
  // into a degree/sharp.
  if (code === 'KeyL' && !armed) return { type: 'loop' };

  if (audioActive && isMappedKey(code, input.scaleId)) {
    const write = editMode && inNote;
    // held key sustains an audition; in rec, repeats stamp.
    if (repeat && !write) return { type: 'ignore' };
    const midi = noteForKey(code, input);
    if (midi === null) return { type: 'ignore' }; // out of range
    return { type: 'note', midi, write };
  }

  // typing into numeric fields, exactly as before arming
  // existed. armed note keys never reach here.
  if (!inNote && !armed) {
    const isHex = ['fxNum', 'fxVal'].includes(colType)
      ? /^[0-9a-zA-Z]$/.test(key || '')
      : /^[0-9a-fA-F]$/.test(key || '');
    if (isHex) return { type: 'hex' };
  }
  return null;
}

// footer badge copy, lowercase display typography. rootName
// keeps its sharp spelling (F#); the scale name lowercases.
export function badgeText({ armed, rootName, scaleName, octave }) {
  const mode = armed ? 'audio' : 'typing';
  return `keys: ${mode} · ${rootName} ${String(scaleName).toLowerCase()} · oct ${octave}`;
}
