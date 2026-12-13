// test-keyboard.js — typing -> audio keyboard mapping + key
// classification (js/keyboard.js), translated from
// tests/spec/typing-keyboard.ptest. pure logic only: the DOM
// side (badge, dropdown, board, hints) is covered in
// tools/test-themes.js, and real keypad/feel is oz's device check.
// usage: node tools/test-keyboard.js   (exit 0 = all pass)
const path = require('path');
const { pathToFileURL } = require('url');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra === undefined ? '' : extra); }
}

(async () => {
  const kb = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'keyboard.js')).href);
  const scales = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'scales.js')).href);
  const byId = (id) => scales.SCALES.find((s) => s.id === id);
  const note = (code, over = {}) => kb.noteForKey(code, {
    scaleId: 'phrygian', scale: byId('phrygian'), root: 6, octave: 4, ...over,
  });
  const act = (code, over = {}) => kb.classifyKey({
    code, key: '', repeat: false, armed: false, editMode: false,
    colType: 'note', scaleId: 'phrygian', scale: byId('phrygian'),
    root: 6, octave: 4, player: false, ...over,
  });

  // ---- scale rows: zaq1 roots, degree wrap (F# phrygian, oct 4) ----
  // F#4 = 54; phrygian degrees 0,1,3,5,7,8,10 semitones.
  check('scale rows: z row degrees from root (F# G A B C# D E F# G A)',
    ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash']
      .map((c) => note(c)).join(',') === '54,55,57,59,61,62,64,66,67,69');
  check('scale rows: zaq1 are successive octave roots',
    note('KeyZ') === 54 && note('KeyA') === 66 &&
    note('KeyQ') === 78 && note('Digit1') === 90);
  check('scale rows: a/q/1 rows continue degrees, wrap past scale length',
    note('KeyS') === 67 && note('Quote') === 83 && note('BracketRight') === 97 &&
    note('Equal') === 109);
  check('scale rows: pentatonic wraps every 5 (z row = two octaves)',
    (() => {
      const over = { scaleId: 'minor-pentatonic', scale: byId('minor-pentatonic'), root: 0 };
      return ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash']
        .map((c) => note(c, over)).join(',') === '48,51,53,55,58,60,63,65,67,70';
    })());
  check('scale rows: custom scale degrees drive the rows',
    note('KeyX', { scaleId: 'custom:x', scale: scales.customScale('x', ['1', '5']), root: 0 }) === 55);
  check('scale mode: regular piano accidentals do not apply (s is degree 2, not a sharp)',
    note('KeyS') === 67 && kb.isScaleMode('phrygian') && !kb.isScaleMode('chromatic'));

  // ---- flat chromatic preset ----
  const flat = byId('chromatic-flat');
  check('flat chromatic: preset exists, 12 degrees 1 b2 2 b3 3 4 b5 5 b6 6 b7 7',
    !!flat && flat.notes.map((n) => n.degree).join(' ') === '1 b2 2 b3 3 4 b5 5 b6 6 b7 7' &&
    flat.notes.map((n) => n.cents).join(',') ===
      '0,100,200,300,400,500,600,700,800,900,1000,1100');
  check('flat chromatic: zxcvbnm, = C C# D D# E F F# G G# at root C oct 4',
    ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma']
      .map((c) => note(c, { scaleId: 'chromatic-flat', scale: flat, root: 0 }))
      .join(',') === '48,49,50,51,52,53,54,55');
  check('flat chromatic: q and 1 rows are full 12-semitone octaves',
    note('KeyQ', { scaleId: 'chromatic-flat', scale: flat, root: 0 }) === 72 &&
    note('BracketRight', { scaleId: 'chromatic-flat', scale: flat, root: 0 }) === 83 &&
    note('Digit1', { scaleId: 'chromatic-flat', scale: flat, root: 0 }) === 84 &&
    note('Equal', { scaleId: 'chromatic-flat', scale: flat, root: 0 }) === 95);
  check('regular piano: old chromatic id kept, relabelled, geometry unchanged',
    byId('chromatic').name === 'regular piano' && flat.name === 'chromatic (flat)');

  // ---- regular piano, extended two octaves, shared base ----
  const reg = (code, over = {}) => note(code, { scaleId: 'chromatic', scale: byId('chromatic'), root: 0, ...over });
  check('regular: lower whites zxcvbnm,./ and sharps s d g h j l ;',
    ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash']
      .map((c) => reg(c)).join(',') === '48,50,52,53,55,57,59,60,62,64' &&
    ['KeyS', 'KeyD', 'KeyG', 'KeyH', 'KeyJ', 'KeyL', 'Semicolon']
      .map((c) => reg(c)).join(',') === '49,51,54,56,58,61,63');
  check('regular: upper whites q-p and sharps 2 3 5 6 7 9 0',
    ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP']
      .map((c) => reg(c)).join(',') === '60,62,64,65,67,69,71,72,74,76' &&
    ['Digit2', 'Digit3', 'Digit5', 'Digit6', 'Digit7', 'Digit9', 'Digit0']
      .map((c) => reg(c)).join(',') === '61,63,66,68,70,73,75');
  check('regular: base follows shared root state (root F# -> z = F#4)',
    reg('KeyZ', { root: 6 }) === 54 && reg('KeyQ', { root: 6 }) === 66);
  check('unmapped keys are null in both geometries',
    reg('KeyA') === null && reg('Digit1') === null && note('Backslash') === null &&
    note('F1') === null);

  // ---- range guard: midi 0..119 only, never clamped ----
  check('range: notes past 119 and below 0 are null, boundary 119 plays',
    note('Equal', { octave: 8 }) === null &&
    reg('KeyP', { octave: 8, root: 11 }) === null &&
    note('KeyZ', { octave: 0, root: 0 }) === 0 &&
    reg('KeyM', { octave: 9, root: 0 }) === 119);

  // ---- transpose wrap + octave clamp ----
  check('transpose: B->C bumps octave, C->B drops it, plain steps stay',
    JSON.stringify(kb.transposeRoot(11, 4, 1)) === '{"root":0,"octave":5}' &&
    JSON.stringify(kb.transposeRoot(0, 4, -1)) === '{"root":11,"octave":3}' &&
    JSON.stringify(kb.transposeRoot(6, 4, 1)) === '{"root":7,"octave":4}' &&
    JSON.stringify(kb.transposeRoot(11, 8, 1)) === '{"root":0,"octave":8}' &&
    JSON.stringify(kb.transposeRoot(0, 0, -1)) === '{"root":11,"octave":0}');
  check('octave clamp: 0..8', kb.clampOctave(-1) === 0 && kb.clampOctave(9) === 8 &&
    kb.clampOctave(4) === 4);

  // ---- classification: write rule, arm, yields, keypad, off ----
  check('classify: note field REC on writes, REC off auditions',
    act('KeyZ', { editMode: true }).type === 'note' &&
    act('KeyZ', { editMode: true }).write === true &&
    act('KeyZ').write === false && act('KeyZ').midi === 54);
  check('classify: repeat sustains audition, stamps in REC',
    act('KeyZ', { repeat: true }).type === 'ignore' &&
    act('KeyZ', { repeat: true, editMode: true }).type === 'note');
  check('classify: armed auditions from numeric fields, never writes there',
    (() => {
      const a = act('KeyE', { armed: true, editMode: true, colType: 'vol' });
      return a.type === 'note' && a.write === false;
    })());
  check('classify: disarmed numeric field falls through to hex',
    act('KeyE', { colType: 'vol', key: 'e' }).type === 'hex' &&
    act('Digit5', { colType: 'inst', key: '5' }).type === 'hex' &&
    act('KeyZ', { colType: 'vol', key: 'z' }) === null);
  check('classify: armed hex yields to note keys (e is a degree, not hex e)',
    act('KeyE', { armed: true, colType: 'fxVal', key: 'e' }).type === 'note');
  check('classify: l loops disarmed, plays armed (and in note field armed)',
    act('KeyL', { colType: 'vol', key: 'l' }).type === 'loop' &&
    act('KeyL').type === 'loop' &&
    act('KeyL', { armed: true }).type === 'note' &&
    act('KeyL', { armed: true, colType: 'pan', key: 'l' }).type === 'note');
  check('classify: keypad octave/transpose armed or note field, both modes',
    act('Numpad8').type === 'octave' && act('Numpad8').delta === 1 &&
    act('Numpad2').delta === -1 &&
    act('Numpad6', { armed: true, colType: 'vol' }).type === 'transpose' &&
    act('Numpad4', { scaleId: 'chromatic', scale: byId('chromatic') }).delta === -1);
  check('classify: numpad digits type hex disarmed in numeric fields',
    act('Numpad8', { colType: 'vol', key: '8' }).type === 'hex' &&
    act('Numpad0', { colType: 'inst', key: '0' }).type === 'hex');
  check('classify: / and . are degrees, never octave shift',
    act('Slash').type === 'note' && act('Period').type === 'note');
  check('classify: note OFF backslash + KP0 both modes, write only REC+note',
    act('Backslash', { editMode: true }).type === 'off' &&
    act('Backslash', { editMode: true }).write === true &&
    act('Numpad0').type === 'off' && act('Numpad0').write === false &&
    act('Backslash', { armed: true, editMode: true, colType: 'vol' }).write === false &&
    act('Backslash', { colType: 'vol', key: '\\' }) === null);
  check('classify: legacy a/1 OFF in regular mode only, roots in scale mode',
    act('KeyA', { scaleId: 'chromatic', scale: byId('chromatic'), editMode: true }).type === 'off' &&
    act('Digit1', { scaleId: 'chromatic', scale: byId('chromatic') }).type === 'off' &&
    act('KeyA').type === 'note' && act('Digit1').type === 'note');
  check('classify: out-of-range mapped key is ignore, not a clamped note',
    act('Equal', { octave: 8 }).type === 'ignore');
  check('classify: player auditions note field only, never writes, no arm/kp/off',
    (() => {
      const p = { player: true, editMode: true };
      return act('KeyZ', p).type === 'note' && act('KeyZ', p).write === false &&
        act('KeyZ', { ...p, colType: 'vol', armed: true }).type === 'ignore' &&
        act('Numpad8', p).type === 'ignore' &&
        act('Backslash', p).type === 'ignore' &&
        act('KeyL', p).type === 'ignore';
    })());
  check('classify: unmapped keys fall through (null) disarmed',
    act('F1', { colType: 'vol' }) === null && act('Tab') === null);

  // ---- badge text ----
  check('badge: lowercase armed/typing with root, scale, octave',
    kb.badgeText({ armed: true, rootName: 'F#', scaleName: 'Phrygian', octave: 4 }) ===
      'keys: audio · F# phrygian · oct 4' &&
    kb.badgeText({ armed: false, rootName: 'C', scaleName: 'regular piano', octave: 4 }) ===
      'keys: typing · C regular piano · oct 4');

  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FAIL suite error:', e.message); process.exit(1); });
