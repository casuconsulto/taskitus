// trackist scale library — named scales for the on-screen piano.
//
// representation: a scale is a list of notes, each note is
// { degree, cents } — a label plus an offset from the root in
// cents (100 cents = one 12-tone semitone, 1200 = the octave).
//
// v1 ships 12-tone scales only, so every cents value here is a
// multiple of 100 and the compact degree-string definitions below
// ("1 b2 b3 4 5 b6 b7") are parsed into cents objects. the cents
// representation is deliberate groundwork: microtonal scales
// (maqam quarter-tones at 50-cent offsets, just-intonation ratios,
// edo steps, raga shruti inflections) are planned for a later
// pass, and they slot in as notes whose cents are not multiples
// of 100 — no rework of the board, the dropdown, or custom-scale
// storage shape. what that later pass still owes is cents-offset
// note storage in patterns and playback; this file only defines
// scales, it does not store notes.
//
// degree labels are ascii ("b2", "#4"), not ♭/♯ glyphs: most of
// the bundled nerd fonts — and the symbols fallback — have no
// U+266D/U+266F in their cmap (checked Dec 11, 2026), so the
// proper glyphs would render in a mismatched system font or as
// tofu depending on theme. ascii also matches how the app
// already spells notes (F#, C# in model.js NOTE_NAMES).
//
// aliases are folded into one entry name ("Phrygian dominant /
// Spanish / Hijaz" is one scale, not three dropdown rows).

// degree label -> semitones from the root, for parsing the
// 12-tone definitions below. enharmonic spellings that occur in
// the library: b4 (altered, = 3), #2 (= b3), #6 (= b7).
const DEGREE_SEMITONES = {
  '1': 0, 'b2': 1, '2': 2, '#2': 3, 'b3': 3, '3': 4, 'b4': 4,
  '4': 5, '#4': 6, 'b5': 6, '5': 7, '#5': 8, 'b6': 8, '6': 9,
  '#6': 10, 'b7': 10, '7': 11,
};

// the 12 toggleable degrees of a custom scale, root first. a
// custom scale is stored as a list of these labels; its notes
// are derived through the same cents representation.
export const CUSTOM_DEGREES = [
  '1', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7',
].map((degree) => ({ degree, cents: DEGREE_SEMITONES[degree] * 100 }));

function defineScale(id, name, group, degrees) {
  return {
    id, name, group,
    notes: degrees.split(' ').map((degree) => {
      if (!(degree in DEGREE_SEMITONES)) {
        throw new Error(`scale ${id}: unknown degree "${degree}"`);
      }
      return { degree, cents: DEGREE_SEMITONES[degree] * 100 };
    }),
  };
}

const MODES = 'Modes of major';
const MINOR = 'Minor variants and modes';
const HARMONIC = 'Harmonic major / double harmonic';
const PENTA = 'Pentatonic / blues / Japanese / folk';
const SYMMETRIC = 'Symmetric / jazz';

// 'chromatic' is the no-scale selection: the regular piano
// board (classic 13-key layout, handled specially in piano.js)
// and regular piano typing geometry (js/keyboard.js). the id
// stays 'chromatic' so saved selections keep their geometry;
// only the label changed (dec 13 2026) when flat chromatic
// became its own scale below.
export const CHROMATIC = defineScale(
  'chromatic', 'regular piano', 'chromatic',
  '1 b2 2 b3 3 4 b5 5 b6 6 b7 7');

// flat chromatic is a real 12-degree scale: same notes as the
// regular piano, laid out as straight degree rows on the
// typing keyboard (zxcvbnm, = c c# d d# e f f# g g# at root c)
// and as labelled pads on the on-screen board, root live.
export const CHROMATIC_FLAT = defineScale(
  'chromatic-flat', 'chromatic (flat)', 'chromatic',
  '1 b2 2 b3 3 4 b5 5 b6 6 b7 7');

export const SCALES = [
  CHROMATIC,
  CHROMATIC_FLAT,

  // modes of major
  defineScale('ionian', 'Ionian / major', MODES, '1 2 3 4 5 6 7'),
  defineScale('dorian', 'Dorian', MODES, '1 2 b3 4 5 6 b7'),
  defineScale('phrygian', 'Phrygian', MODES, '1 b2 b3 4 5 b6 b7'),
  defineScale('lydian', 'Lydian', MODES, '1 2 3 #4 5 6 7'),
  defineScale('mixolydian', 'Mixolydian', MODES, '1 2 3 4 5 6 b7'),
  defineScale('aeolian', 'Aeolian / natural minor', MODES, '1 2 b3 4 5 b6 b7'),
  defineScale('locrian', 'Locrian', MODES, '1 b2 b3 4 b5 b6 b7'),

  // minor variants and their modes (melodic + harmonic minor)
  defineScale('harmonic-minor', 'Harmonic minor', MINOR, '1 2 b3 4 5 b6 7'),
  defineScale('melodic-minor', 'Melodic minor', MINOR, '1 2 b3 4 5 6 7'),
  defineScale('dorian-b2', 'Dorian b2', MINOR, '1 b2 b3 4 5 6 b7'),
  defineScale('lydian-augmented', 'Lydian augmented', MINOR, '1 2 3 #4 #5 6 7'),
  defineScale('lydian-dominant', 'Lydian dominant', MINOR, '1 2 3 #4 5 6 b7'),
  defineScale('mixolydian-b6', 'Mixolydian b6 / Hindu', MINOR, '1 2 3 4 5 b6 b7'),
  defineScale('locrian-natural-2', 'Locrian natural 2 / half-diminished', MINOR, '1 2 b3 4 b5 b6 b7'),
  defineScale('altered', 'Altered / super Locrian', MINOR, '1 b2 b3 b4 b5 b6 b7'),
  defineScale('locrian-natural-6', 'Locrian natural 6', MINOR, '1 b2 b3 4 b5 6 b7'),
  defineScale('ionian-augmented', 'Ionian augmented', MINOR, '1 2 3 4 #5 6 7'),
  defineScale('ukrainian-dorian', 'Ukrainian Dorian / Romanian minor', MINOR, '1 2 b3 #4 5 6 b7'),
  defineScale('phrygian-dominant', 'Phrygian dominant / Spanish / Hijaz', MINOR, '1 b2 3 4 5 b6 b7'),
  defineScale('lydian-sharp-2', 'Lydian #2', MINOR, '1 #2 3 #4 5 6 7'),

  // harmonic major / double harmonic family
  defineScale('harmonic-major', 'Harmonic major', HARMONIC, '1 2 3 4 5 b6 7'),
  defineScale('double-harmonic', 'Double harmonic / Byzantine', HARMONIC, '1 b2 3 4 5 b6 7'),
  defineScale('hungarian-minor', 'Hungarian minor', HARMONIC, '1 2 b3 #4 5 b6 7'),
  defineScale('hungarian-major', 'Hungarian major', HARMONIC, '1 #2 3 #4 5 6 b7'),
  defineScale('neapolitan-major', 'Neapolitan major', HARMONIC, '1 b2 b3 4 5 6 7'),
  defineScale('neapolitan-minor', 'Neapolitan minor', HARMONIC, '1 b2 b3 4 5 b6 7'),
  defineScale('persian', 'Persian', HARMONIC, '1 b2 3 4 b5 b6 7'),
  // flagged Dec 11, 2026: "Arabian" is more commonly listed as
  // major Locrian, 1 2 3 4 b5 b6 b7. the degree set shipped here
  // is the one oz approved in the scale list (b5, natural 6);
  // kept as approved, discrepancy noted rather than silently
  // changed.
  defineScale('arabian', 'Arabian', HARMONIC, '1 2 3 4 b5 6 b7'),
  defineScale('enigmatic', 'Enigmatic', HARMONIC, '1 b2 3 #4 #5 #6 7'),
  defineScale('prometheus', 'Prometheus', HARMONIC, '1 2 3 #4 6 b7'),

  // pentatonic / blues / Japanese / folk
  defineScale('major-pentatonic', 'Major pentatonic', PENTA, '1 2 3 5 6'),
  defineScale('minor-pentatonic', 'Minor pentatonic', PENTA, '1 b3 4 5 b7'),
  defineScale('minor-blues', 'Minor blues', PENTA, '1 b3 4 b5 5 b7'),
  defineScale('major-blues', 'Major blues', PENTA, '1 2 b3 3 5 6'),
  defineScale('egyptian', 'Egyptian', PENTA, '1 2 4 5 b7'),
  defineScale('hirajoshi', 'Hirajoshi', PENTA, '1 2 b3 5 b6'),
  defineScale('in', 'In / Miyako-bushi', PENTA, '1 b2 4 5 b6'),
  defineScale('yo', 'Yo', PENTA, '1 2 4 5 6'),
  defineScale('iwato', 'Iwato', PENTA, '1 b2 4 b5 b7'),
  defineScale('kumoi', 'Kumoi', PENTA, '1 2 b3 5 6'),

  // symmetric / jazz (bebop scales have 8 notes)
  defineScale('whole-tone', 'Whole tone', SYMMETRIC, '1 2 3 #4 #5 b7'),
  defineScale('diminished-half-whole', 'Diminished half-whole', SYMMETRIC, '1 b2 b3 3 #4 5 6 b7'),
  defineScale('diminished-whole-half', 'Diminished whole-half', SYMMETRIC, '1 2 b3 4 b5 b6 6 7'),
  defineScale('augmented', 'Augmented', SYMMETRIC, '1 b3 3 5 #5 7'),
  defineScale('bebop-dominant', 'Bebop dominant', SYMMETRIC, '1 2 3 4 5 6 b7 7'),
  defineScale('bebop-major', 'Bebop major', SYMMETRIC, '1 2 3 4 5 #5 6 7'),
  defineScale('bebop-minor', 'Bebop minor', SYMMETRIC, '1 2 b3 3 4 5 6 b7'),
  defineScale('tritone', 'Tritone', SYMMETRIC, '1 b2 3 b5 5 b7'),
];

export function scaleById(id) {
  return SCALES.find((s) => s.id === id) || null;
}

// build a scale object from custom degree labels (the toggle
// row). unknown labels are dropped, the root is always present,
// notes come back in cents order.
export function customScale(name, degreeLabels) {
  const wanted = new Set(degreeLabels || []);
  wanted.add('1');
  const notes = CUSTOM_DEGREES
    .filter((n) => wanted.has(n.degree))
    .map((n) => ({ degree: n.degree, cents: n.cents }));
  return { id: `custom:${name}`, name, group: 'Custom', notes };
}
