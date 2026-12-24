// test-meta.js — meta instruments (phase 1c): kit/layer/split
// resolution, choke groups, velocity curve, cycle/depth
// validation, audio-path scheduling (one-track kit plays
// distinct children, closed hat chokes open hat), pads
// write/audition logic, xrns export fallback shape.
// usage: node tools/test-meta.js
const path = require('path');
const { pathToFileURL } = require('url');
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra === undefined ? '' : extra); }
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

class MockParam {
  constructor(v = 0) { this.value = v; this.events = []; }
  setValueAtTime(v, t) { this.events.push(['set', v, t]); this.value = v; return this; }
  linearRampToValueAtTime(v, t) { this.events.push(['lin', v, t]); return this; }
  exponentialRampToValueAtTime(v, t) { this.events.push(['exp', v, t]); return this; }
  setTargetAtTime(v, t, tc) { this.events.push(['target', v, t, tc]); return this; }
  cancelScheduledValues(t) { this.events.push(['cancel', t]); return this; }
}
class MockNode {
  constructor(kind) {
    this.kind = kind; this.connections = []; this.started = null;
    this.stopped = null; this.type = ''; this.buffer = null;
    this.loop = false; this.playbackRate = new MockParam(1);
    this.frequency = new MockParam(440); this.detune = new MockParam(0);
    this.Q = new MockParam(1); this.gain = new MockParam(1);
    this.pan = new MockParam(0); this.curve = null;
  }
  connect(n) { this.connections.push(n); return n; }
  disconnect() {}
  start(t, offset) { this.started = t; this.offset = offset; }
  stop(t) { this.stopped = t; }
}
function mockCtx() {
  return {
    currentTime: 10, sampleRate: 44100, destination: new MockNode('dest'),
    createOscillator: () => new MockNode('osc'),
    createGain: () => new MockNode('gain'),
    createBiquadFilter: () => new MockNode('filter'),
    createWaveShaper: () => new MockNode('shaper'),
    createStereoPanner: () => new MockNode('panner'),
    createBufferSource: () => new MockNode('buffer'),
    createBuffer: (ch, len, rate) => ({
      length: len, sampleRate: rate, duration: len / rate,
      getChannelData: () => new Float32Array(len),
    }),
  };
}

(async () => {
  const imp = (p) => import(pathToFileURL(path.join(__dirname, '..', p)).href);
  const meta = await imp('js/meta.js');
  const model = await imp('js/model.js');
  const { projectSongToSong } = await imp('js/project-song.js');
  const { AudioEngine } = await imp('js/audio.js');
  const writer = await imp('js/writer.js');
  const reader = await imp('js/reader.js');

  const kitSong = () => projectSongToSong({ song: {
    schema: 'trackist-project-song/1', title: 'kit test',
    bpm: 140, lpb: 4,
    tracks: [{ name: 'drums', defaultInstrument: 3 },
      { name: 'bass', defaultInstrument: 4 }],
    instruments: [
      { name: 'kick', kind: 'synth', engine: 'drum', preset: '808-kick' },
      { name: 'open hat', kind: 'synth', engine: 'drum',
        preset: 'open-hat' },
      { name: 'closed hat', kind: 'synth', engine: 'drum',
        preset: 'closed-hat' },
      { name: 'kit', kind: 'meta', children: [0, 1, 2],
        mapping: { type: 'kit', pads: [
          { note: 'C-4', child: 0 },
          { note: 'D-4', child: 1, choke: 'hat' },
          { note: 'E-4', child: 2, choke: 'hat', velocity: 0.8 },
          { note: 'F-4', child: 0, transpose: 12 },
        ] } },
      { name: 'bass', kind: 'synth', engine: 'subtractive',
        preset: 'acid-303' },
    ],
    patterns: [{ name: 'main', tracks: [
      { lines: {
        '0': { notes: [{ note: 'C-4' }] },
        '4': { notes: [{ note: 'D-4' }] },
        '8': { notes: [{ note: 'E-4', volume: 0.5 }] },
        '12': { notes: [{ note: 'G-4' }] },
      } },
      { lines: { '0': { notes: [{ note: 'C-2' }] } } },
    ] }],
    sequence: [0],
  } });

  const song = kitSong();
  check('kit: converter builds meta + children, no warnings',
    song.instruments[3].kind === 'meta' &&
    song.loadWarnings.length === 0, JSON.stringify(song.loadWarnings));

  // resolution per shape
  let hits = meta.resolveMetaNote(song.instruments, 3, 48, 1);
  check('kit: C-4 -> kick child at C-4 full velocity',
    hits.length === 1 && hits[0].child === 0 && hits[0].midi === 48 &&
    hits[0].velocity === 1 && !hits[0].chokeKey);
  hits = meta.resolveMetaNote(song.instruments, 3, 52, 0.5);
  check('kit: E-4 -> closed hat, velocity scales, choke key set',
    hits.length === 1 && hits[0].child === 2 &&
    near(hits[0].velocity, 0.4, 0.001) && hits[0].chokeKey === '3:hat');
  hits = meta.resolveMetaNote(song.instruments, 3, 53, 1);
  check('kit: pad transpose shifts child note',
    hits.length === 1 && hits[0].child === 0 && hits[0].midi === 65);
  check('kit: unmapped pad is silent',
    meta.resolveMetaNote(song.instruments, 3, 55, 1).length === 0);

  // layer + split via direct model construction
  const layerSong = projectSongToSong({ song: {
    schema: 'trackist-project-song/1', title: 'layer/split',
    tracks: [{ name: 't' }],
    instruments: [
      { name: 'saw a', kind: 'synth', engine: 'subtractive' },
      { name: 'saw b', kind: 'synth', engine: 'subtractive' },
      { name: 'stack', kind: 'meta', children: [0, 1],
        mapping: { type: 'layer', layers: [
          { child: 0, detuneCents: -7, velocity: 0.9 },
          { child: 1, detuneCents: 7, transpose: 12 } ] },
        params: { layerMix: 0.5 } },
      { name: 'split', kind: 'meta', children: [0, 1],
        mapping: { type: 'split', zones: [
          { from: 'C-0', to: 'B-2', child: 0 },
          { from: 'C-3', to: 'B-9', child: 1, velocity: 0.7 } ] } },
    ],
    patterns: [{ lines: { '0': { notes: [{ note: 'C-4' }] } } }],
    sequence: [0],
  } });
  hits = meta.resolveMetaNote(layerSong.instruments, 2, 48, 1);
  check('layer: note -> both children, detune/transpose/layerMix',
    hits.length === 2 && hits[0].detuneCents === -7 &&
    near(hits[0].velocity, 0.45, 0.001) &&
    hits[1].midi === 60 && near(hits[1].velocity, 0.5, 0.001),
    JSON.stringify(hits));
  check('split: below C-3 -> child 0, above -> child 1 scaled',
    meta.resolveMetaNote(layerSong.instruments, 3, 35, 1)[0].child === 0 &&
    near(meta.resolveMetaNote(layerSong.instruments, 3, 36, 1)[0]
      .velocity, 0.7, 0.001));

  // velocity curve
  check('velocity curve: 0.5 linear, 0 softer, 1 harder',
    near(meta.applyVelocityCurve(0.25, 0.5), 0.25) &&
    near(meta.applyVelocityCurve(0.25, 0), 0.0625) &&
    near(meta.applyVelocityCurve(0.25, 1), 0.5));

  // nested meta resolves through
  const nested = projectSongToSong({ song: {
    schema: 'trackist-project-song/1', title: 'nested',
    tracks: [{ name: 't' }],
    instruments: [
      { name: 'kick', kind: 'synth', engine: 'drum',
        settings: { model: 'kick' } },
      { name: 'inner', kind: 'meta', children: [0],
        mapping: { type: 'kit', pads: [{ note: 'C-4', child: 0 }] } },
      { name: 'outer', kind: 'meta', children: [1],
        mapping: { type: 'layer', layers: [{ child: 1 }] } },
    ],
    patterns: [{ lines: { '0': { notes: [{ note: 'C-4' }] } } }],
    sequence: [0],
  } });
  check('nested meta: outer layer -> inner kit -> kick',
    nested.instruments[2].kind === 'meta' &&
    meta.resolveMetaNote(nested.instruments, 2, 48, 1)[0].child === 0);

  // cycle/depth validation
  const cyc = [0, 1].map((i) => {
    const inst = new model.Instrument(`m${i}`, i);
    inst.kind = 'meta';
    inst.meta = meta.makeMetaData({ children: [1 - i],
      mapping: { type: 'layer', layers: [{ child: 1 - i }] } }).data;
    return inst;
  });
  const cycProblems = meta.validateMetaGraph(cyc);
  check('validation: two-meta cycle rejected for both',
    cycProblems.size === 2 &&
    [...cycProblems.values()].flat().some((m) => /cycle/.test(m)));
  const deep = [];
  for (let i = 0; i < 6; i++) {
    const inst = new model.Instrument(`d${i}`, i);
    if (i < 5) {
      inst.kind = 'meta';
      inst.meta = meta.makeMetaData({ children: [i + 1],
        mapping: { type: 'layer', layers: [{ child: i + 1 }] } }).data;
    }
    deep.push(inst);
  }
  const deepProblems = meta.validateMetaGraph(deep);
  check('validation: depth over cap 4 rejected, within cap ok',
    deepProblems.has(0) && !deepProblems.has(2),
    JSON.stringify([...deepProblems.entries()]));

  // pads list labels
  const pads = meta.metaPads(song.instruments, 3);
  check('pads: kit pads labelled note + child + choke',
    pads.length === 4 && pads[0].label === 'kick' &&
    pads[1].choke === 'hat' && pads[2].note === 'E-4');

  // ---- audio path: one-track kit, choke ----
  const engine = new AudioEngine();
  engine.ctx = mockCtx();
  engine.song = kitSong();
  engine.trackNodes = engine.song.tracks.map(() => ({
    input: new MockNode('track-in'), gain: new MockNode('gain'),
    panner: null, analyser: null,
  }));
  engine.currentSeqIndex = 0;
  const lineVoices = (line) => {
    engine.currentLineIndex = line;
    const before = new Set(
      [...engine.activeVoices.values()].flat());
    engine.scheduleCurrentLine(10 + line * 0.1);
    return [...engine.activeVoices.values()].flat()
      .filter((v) => !before.has(v));
  };
  let voices = lineVoices(0);
  check('audio: kit C-4 plays kick child (drum voice, inst 0)',
    voices.some((v) => v.isDrum && v.model === 'kick' &&
      v.instIdx === 0), JSON.stringify(voices.map((v) => v.model)));
  check('audio: bass track plays subtractive child same line',
    voices.some((v) => v.isSynth && v.engine === 'subtractive'));
  voices = lineVoices(4);
  const openHat = voices.find((v) => v.model === 'hihat-open');
  check('audio: kit D-4 plays open hat with choke key',
    !!openHat && openHat.chokeKey === '3:hat');
  voices = lineVoices(8);
  check('audio: closed hat hit chokes ringing open hat',
    voices.some((v) => v.model === 'hihat-closed') &&
    openHat.isStopped === true);
  voices = lineVoices(12);
  check('audio: unmapped pad G-4 silent (no new voices)',
    voices.length === 0, JSON.stringify(voices.map((v) => v.model)));

  // meta P/Q: velocityCurve runtime override
  engine.applyParamCommands(0,
    [{ num: 'P0', valStr: '00', val: 0 }], 11, 0.1, 6, [], 3);
  check('audio: P0 on meta stores velocityCurve runtime override',
    engine.synthRuntime.get(3) &&
    engine.synthRuntime.get(3).velocityCurve === 0);
  hits = meta.resolveMetaNote(engine.song.instruments, 3, 48, 0.5,
    engine.synthRuntime.get(3));
  check('audio: runtime curve shapes next hit velocity',
    near(hits[0].velocity, 0.25, 0.001));

  // layer audio: both children sound, neither cuts the other
  const engine2 = new AudioEngine();
  engine2.ctx = mockCtx();
  engine2.song = layerSong;
  // point the pattern note at the stack instrument
  engine2.song.patterns[0].tracks[0].lines[0]
    .noteColumns[0].instrument = '02';
  engine2.trackNodes = engine2.song.tracks.map(() => ({
    input: new MockNode('track-in'), gain: new MockNode('gain'),
    panner: null, analyser: null,
  }));
  engine2.currentSeqIndex = 0;
  engine2.currentLineIndex = 0;
  engine2.scheduleCurrentLine(10);
  const layerVoices = [...engine2.activeVoices.values()].flat()
    .filter((v) => v.isSynth);
  check('audio: layer note sounds both children',
    layerVoices.length === 2 &&
    layerVoices.every((v) => !v.isStopped),
    JSON.stringify(layerVoices.map((v) => v.instIdx)));

  // ---- xrns export: extension + per-pad fallback ----
  const exportSong = kitSong();
  const bytes = await writer.writeXrns(exportSong);
  const back = await reader.readXrns(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const bkit = back.instruments[3];
  check('xrns: meta kind/mapping/children round-trip',
    bkit.kind === 'meta' && bkit.meta.mapping.type === 'kit' &&
    bkit.meta.mapping.pads.length === 4 &&
    bkit.meta.mapping.pads[1].choke === 'hat',
    JSON.stringify(bkit.meta));
  check('xrns: per-pad baked fallback samples + split map',
    bkit.samples.length === 4 &&
    bkit.samples.every((s) => s.data && s.data.length > 1000 &&
      String.fromCharCode(...s.data.slice(0, 4)) === 'RIFF') &&
    bkit.splitMap.length === 4 &&
    bkit.splitMap[0].noteStart === 48 &&
    bkit.splitMap[0].noteEnd === 48 &&
    bkit.splitMap[3].sampleIndex === 3,
    JSON.stringify(bkit.splitMap));
  check('xrns: pad transpose/velocity land on fallback sample',
    bkit.samples[3].transpose === 12 &&
    near(bkit.samples[2].volume, 0.8, 0.001));
  check('xrns: children stay ordinary live drum instruments',
    back.instruments[0].kind === 'synth' &&
    back.instruments[0].synth.engine === 'drum');

  // ---- sheet pads write/audition logic (js/piano.js modality) ----
  const writes = [];
  const auditions = [];
  const fakeApp = {
    song, editMode: true, cursor: { colType: 'note' },
    currentInstrumentIdx: 3, activeSidebarTab: 'inst',
    setCellData: (col, val) => writes.push([col, val]),
    advanceEditCursor: () => writes.push(['advance']),
    startAudition: (code, instIdx, midi) =>
      auditions.push([code, instIdx, midi]),
  };
  globalThis.window = { trackerApp: fakeApp };
  const pianoMod = await imp('js/piano.js');
  check('modality: meta kit selected -> pads, child -> piano',
    pianoMod.inputModality() === 'pads' &&
    (fakeApp.currentInstrumentIdx = 0,
     pianoMod.inputModality() === 'piano') &&
    (fakeApp.currentInstrumentIdx = 3, true));
  let result = pianoMod.pressPad(pads[1], 'pad-3-50');
  check('pads: rec on + note cursor writes pad note + meta inst, advances',
    result === 'pattern' &&
    JSON.stringify(writes) ===
      JSON.stringify([['note', 'D-4'], ['inst', '03'], ['advance']]) &&
    JSON.stringify(auditions) ===
      JSON.stringify([['pad-3-50', 3, 50]]),
    JSON.stringify({ writes, auditions }));
  writes.length = 0;
  fakeApp.editMode = false;
  result = pianoMod.pressPad(pads[0], 'pad-3-48');
  check('pads: rec off is audition only, writes nothing',
    result === 'audition' && writes.length === 0 &&
    auditions.length === 2);
  fakeApp.editMode = true;
  fakeApp.cursor = { colType: 'vol' };
  result = pianoMod.pressPad(pads[0], 'pad-3-48');
  check('pads: cursor off note column is audition only',
    result === 'audition' && writes.length === 0);
  fakeApp.cursor = { colType: 'note' };
  check('pads: hint names the write state in words',
    /REC on: pads write/.test(pianoMod.pianoHintText()) &&
    (fakeApp.editMode = false,
     /Audition only/.test(pianoMod.pianoHintText())));
  check('pads: hint documents pad order + typing rows + nearest + remap',
    /pad order: 1 kick c-4/.test(pianoMod.pianoHintText()) &&
    /typing rows z\/a\/q\/1 play pads in order/.test(
      pianoMod.pianoHintText()) &&
    /unmapped notes audition the nearest pad/.test(
      pianoMod.pianoHintText()) &&
    /written pattern notes are not rewritten/.test(
      pianoMod.pianoHintText()),
    pianoMod.pianoHintText());
  delete globalThis.window;

  // ---- kit typing / nearest pad / pad remap (oz dec 23) ----
  // gm-map kit: kick C-4, snare D-4, closed hat F#4, open A#4
  const gmSong = () => projectSongToSong({ song: {
    schema: 'trackist-project-song/1', title: 'gm kit',
    tracks: [{ name: 'drums', defaultInstrument: 4 },
      { name: 'bass', defaultInstrument: 5 }],
    instruments: [
      { name: 'kick', kind: 'synth', engine: 'drum', preset: '808-kick' },
      { name: 'snare', kind: 'synth', engine: 'drum', preset: '808-snare' },
      { name: 'closed hat', kind: 'synth', engine: 'drum',
        preset: 'closed-hat' },
      { name: 'open hat', kind: 'synth', engine: 'drum',
        preset: 'open-hat' },
      { name: 'kit', kind: 'meta', mapping: { type: 'kit', pads: [
        { note: 'C-4', child: 0 },
        { note: 'D-4', child: 1 },
        { note: 'F#4', child: 2, choke: 'hat' },
        { note: 'A#4', child: 3, choke: 'hat' },
      ] } },
      { name: 'bass', kind: 'synth', engine: 'subtractive',
        preset: 'acid-303' },
    ],
    patterns: [{ tracks: [
      { lines: { '0': { notes: [{ note: 'F#4' }] } } },
      { lines: { '0': { notes: [{ note: 'C-2' }] } } },
    ] }],
    sequence: [0],
  } });
  const gm = gmSong();
  check('gm kit: template pad notes C/D/F#/A# kept, hats noise-only',
    meta.metaPads(gm.instruments, 4).map((p) => p.note).join() ===
      'C-4,D-4,F#4,A#4' &&
    gm.instruments[2].synth.params.toneMix === 0 &&
    gm.instruments[3].synth.params.toneMix === 0 &&
    gm.instruments[2].synth.params.noiseMix === 1);
  // literal unmapped E-4: exact resolution silent, nearest
  // pad (tie snare/hat -> higher) is the closed hat
  check('nearest: unmapped E-4 auditions closed hat pad, playback exact',
    meta.resolveMetaNote(gm.instruments, 4, 52, 1).length === 0 &&
    meta.nearestKitPad(gm.instruments, 4, 52).label === 'closed hat' &&
    meta.nearestKitPad(gm.instruments, 4, 52).midi === 54 &&
    meta.nearestKitPad(gm.instruments, 4, 49).midi === 50 &&
    meta.nearestKitPad(gm.instruments, 5, 52) === null);
  // remap closed hat F#4 -> E-4: E entry now hits it exactly,
  // written F#4 pattern note is not rewritten
  const remap = meta.remapPadNote(gm.instruments, 4, 2, 52);
  check('remap: hat F#4 -> E-4, E entry auditions hat, pattern untouched',
    remap.ok && remap.from === 'F#4' && remap.note === 'E-4' &&
    meta.resolveMetaNote(gm.instruments, 4, 52, 1)[0].child === 2 &&
    meta.resolveMetaNote(gm.instruments, 4, 54, 1).length === 0 &&
    meta.metaPads(gm.instruments, 4)[2].note === 'E-4' &&
    gm.patterns[0].tracks[0].lines[0].noteColumns[0].note === 'F#4');
  // typing layout follows the remap (pad order unchanged)
  const kb = await imp('js/keyboard.js');
  const typed = kb.classifyKey({
    code: 'KeyE', key: 'e', repeat: false, editMode: true,
    colType: 'note', scaleId: 'chromatic', scale: null,
    root: 0, octave: 4, player: false,
    kitPads: meta.metaPads(gm.instruments, 4).map((p) => p.midi),
  });
  check('remap: typing e writes the remapped pad note E-4',
    typed.type === 'note' && typed.midi === 52 &&
    typed.padIndex === 2 && typed.write === true);
  // duplicate pad note refused naming the owner, no overwrite
  const dup = meta.remapPadNote(gm.instruments, 4, 2, 50);
  check('remap: duplicate note refused naming snare, mapping unchanged',
    dup.ok === false && /D-4 is already the snare pad/.test(dup.error) &&
    meta.metaPads(gm.instruments, 4)[2].note === 'E-4' &&
    meta.remapPadNote(gm.instruments, 4, 2, 52).unchanged === true &&
    meta.remapPadNote(gm.instruments, 4, 2, 200).ok === false);
  // save/load round-trip: xrns extension carries the remap
  const gmBytes = await writer.writeXrns(gm);
  const gmBack = await reader.readXrns(gmBytes.buffer.slice(
    gmBytes.byteOffset, gmBytes.byteOffset + gmBytes.byteLength));
  check('remap: xrns save/load round-trip keeps E-4 hat pad',
    gmBack.instruments[4].meta.mapping.pads[2].note === 'E-4' &&
    meta.resolveMetaNote(gmBack.instruments, 4, 52, 1).length === 1,
    JSON.stringify(gmBack.instruments[4].meta.mapping.pads));
  // converter load of a project authored with the remapped note
  const gmAuthored = gmSong();
  check('remap: converter accepts authored pad notes verbatim',
    meta.metaPads(gmAuthored.instruments, 4)[2].note === 'F#4');

  // ---- sub-instrument pool ----
  const pooled = projectSongToSong({ song: {
    schema: 'trackist-project-song/1', title: 'pooled',
    tracks: [{ name: 'drums', defaultInstrument: 0 }],
    instruments: [
      { name: 'acid kit', kind: 'meta', mapping: { type: 'kit',
        pads: [{ note: 'C-4', child: 'kick' },
          { note: 'D-4', child: 'snare', choke: 'hat' }] } },
      { name: 'phonk kit', kind: 'meta', mapping: { type: 'kit',
        pads: [{ note: 'C-4', child: 'kick' }] } },
      { name: 'bass', kind: 'synth', engine: 'subtractive',
        preset: 'acid-303' } ],
    instrumentPool: [
      { id: 'kick', name: 'kick', kind: 'synth', engine: 'drum',
        preset: '808-kick' },
      { id: 'snare', name: 'snare', kind: 'synth', engine: 'drum',
        preset: '808-snare' },
      { id: 'orphan', name: 'orphan', kind: 'synth', engine: 'drum',
        settings: { model: 'clap' } } ],
    patterns: [{ tracks: [{ lines: {
      '0': { notes: [{ note: 'C-4', instrument: 0 }] },
      '4': { notes: [{ note: 'D-4', instrument: 0 }] } } }] }],
    sequence: [0],
  } });
  const kickIdx = meta.poolIndexById(pooled.instruments, 'kick');
  check('pool: shared sub membership names both kits',
    meta.membershipLabel(pooled.instruments, 'kick') ===
      'in acid kit, phonk kit' &&
    /orphan/.test(meta.membershipLabel(pooled.instruments, 'orphan')));
  hits = meta.resolveMetaNote(pooled.instruments, 0, 48, 1);
  const hits2 = meta.resolveMetaNote(pooled.instruments, 1, 48, 1);
  check('pool: both kits resolve to the same shared sub',
    hits[0].child === kickIdx && hits2[0].child === kickIdx &&
    hits[0].poolId === 'kick');
  // edit once, both resolve edited
  pooled.instruments[kickIdx].synth.params.decay = 123;
  check('pool: edit once affects both kits (same object)',
    pooled.instruments[meta.resolveMetaNote(
      pooled.instruments, 1, 48, 1)[0].child]
      .synth.params.decay === 123);
  check('pool: delete in-use refused naming kits',
    meta.deletePoolInstrument(pooled, kickIdx).ok === false &&
    /acid kit, phonk kit/.test(
      meta.deletePoolInstrument(pooled, kickIdx).error));
  check('pool: demote referenced top-level refused named',
    meta.demoteToPool(pooled, 0).ok === false &&
    /pattern note/.test(meta.demoteToPool(pooled, 0).error));
  const orphanIdx = meta.poolIndexById(pooled.instruments, 'orphan');
  check('pool: promote orphan to top-level, demote back',
    meta.promotePoolInstrument(pooled, orphanIdx).ok &&
    !pooled.instruments[orphanIdx].pool &&
    meta.demoteToPool(pooled, orphanIdx).ok &&
    pooled.instruments[orphanIdx].pool &&
    pooled.instruments[orphanIdx].poolId === 'orphan');
  check('pool: orphan delete splices, indices remap',
    meta.deletePoolInstrument(pooled, orphanIdx).ok &&
    pooled.instruments.length === 5 &&
    meta.poolIndexById(pooled.instruments, 'kick') === kickIdx);

  // xrns round-trip: pool subs export once, membership restores
  const pbytes = await writer.writeXrns(pooled);
  const pback = await reader.readXrns(pbytes.buffer.slice(
    pbytes.byteOffset, pbytes.byteOffset + pbytes.byteLength));
  const backKick = pback.instruments.filter(
    (i) => i.poolId === 'kick');
  check('xrns pool: shared sub exports once, re-imports as pool',
    backKick.length === 1 && backKick[0].pool === true &&
    pback.instruments[0].kind === 'meta' &&
    pback.instruments[0].meta.mapping.pads[0].child === 'kick' &&
    meta.membershipLabel(pback.instruments, 'kick') ===
      'in acid kit, phonk kit',
    JSON.stringify(pback.instruments.map(
      (i) => [i.name, i.kind, i.poolId || null])));
  check('xrns pool: kit fallback split map still baked',
    pback.instruments[0].splitMap.length === 2);

  // split-map fold on import: plain split instrument -> kit+pool
  const foldSong = projectSongToSong({ song: {
    schema: 'trackist-project-song/1', title: 'fold',
    tracks: [{ name: 'drums', defaultInstrument: 0 }],
    instruments: [
      { name: 'kit', kind: 'meta', mapping: { type: 'kit',
        pads: [{ note: 'C-4', child: 'kick' },
          { note: 'D-4', child: 'snare' }] } } ],
    instrumentPool: [
      { id: 'kick', name: 'kick', kind: 'synth', engine: 'drum',
        preset: '808-kick' },
      { id: 'snare', name: 'snare', kind: 'synth', engine: 'drum',
        preset: '808-snare' } ],
    patterns: [{ lines: { '0': { notes: [{ note: 'C-4' }] } } }],
    sequence: [0],
  } });
  // strip extensions by hand: simulate a foreign xrns whose kit
  // is only a split-mapped instrument
  const fbytes = await writer.writeXrns(foldSong);
  const { readZip, writeZip } = await imp('js/zip.js');
  const files = await readZip(fbytes, {});
  let xml = new TextDecoder().decode(files['Song.xml']);
  xml = xml.replace(/<TrackistInstrument>[\s\S]*?<\/TrackistInstrument>/g, '');
  files['Song.xml'] = new TextEncoder().encode(xml);
  const stripped = await writeZip(files);
  const folded = await reader.readXrns(stripped.buffer.slice(
    stripped.byteOffset, stripped.byteOffset + stripped.byteLength));
  const fkit = folded.instruments[0];
  check('import fold: split-map instrument becomes meta kit + pool',
    fkit.kind === 'meta' && fkit.meta.mapping.type === 'kit' &&
    fkit.meta.mapping.pads.length === 2 &&
    folded.instruments.filter((i) => i.pool).length >= 2,
    JSON.stringify(folded.instruments.map(
      (i) => [i.name, i.kind, i.poolId || null])));

  // flatten for single-sample formats + loss naming
  const flat = writer.flattenForExport(pooled);
  const flatNote = flat.patterns[0].tracks[0].lines[4]
    .noteColumns[0];
  check('flatten: meta note rewrites to sub instrument',
    parseInt(flatNote.instrument, 16) ===
      meta.poolIndexById(pooled.instruments, 'snare') &&
    pooled.patterns[0].tracks[0].lines[4].noteColumns[0]
      .instrument === '00');
  const { validateSongForExport } = await imp('js/interop/effects.js');
  const lossCheck = validateSongForExport(pooled, 'mod');
  check('export losses: choke + flatten + pool named, not blocking',
    lossCheck.losses.some((l) => /choke/.test(l)) &&
    lossCheck.losses.some((l) => /pool sub-instrument/.test(l)));

  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FAIL harness', e); process.exit(1); });
