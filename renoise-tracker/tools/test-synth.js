// test-synth.js — live subtractive synth instrument + parameter
// commands (js/synth.js, js/audio.js wiring, writer/reader
// extension), translated from tests/spec/live-synth.ptest.
// mock AudioContext: node graph + AudioParam event recording.
// real sound/feel is oz's ear check.
// usage: node tools/test-synth.js   (exit 0 = all pass)
const path = require('path');
const { pathToFileURL } = require('url');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra === undefined ? '' : extra); }
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---- mock WebAudio ----
class MockParam {
  constructor(v = 0) { this.value = v; this.events = []; }
  setValueAtTime(v, t) { this.events.push(['set', v, t]); this.value = v; return this; }
  linearRampToValueAtTime(v, t) { this.events.push(['lin', v, t]); return this; }
  exponentialRampToValueAtTime(v, t) { this.events.push(['exp', v, t]); return this; }
  setTargetAtTime(v, t, tc) { this.events.push(['target', v, t, tc]); return this; }
  cancelScheduledValues(t) { this.events.push(['cancel', t]); return this; }
  cancelAndHoldAtTime(t) { this.events.push(['hold', t]); return this; }
}
class MockNode {
  constructor(kind) {
    this.kind = kind; this.connections = []; this.started = null;
    this.stopped = null; this.type = '';
    this.frequency = new MockParam(440); this.detune = new MockParam(0);
    this.Q = new MockParam(1); this.gain = new MockParam(1);
    this.pan = new MockParam(0); this.curve = null;
  }
  connect(n) { this.connections.push(n); return n; }
  disconnect() {}
  start(t) { this.started = t; }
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
  };
}

(async () => {
  const synth = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'synth.js')).href);
  const effects = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'interop', 'effects.js')).href);
  const model = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'model.js')).href);
  const writer = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'writer.js')).href);
  const reader = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'reader.js')).href);

  // ---- schema ----
  const schema = synth.SUBTRACTIVE_SCHEMA;
  const ids = schema.map((p) => p.id);
  check('schema: stable ids in order',
    ids.join(',') === 'cutoff,resonance,filterEnvAmt,filterDecay,drive,osc2Mix,osc2Detune,subLevel,ampAttack,ampDecay,ampSustain,ampRelease',
    ids.join(','));
  check('schema: every param has range/curve/default/scope',
    schema.every((p) => p.min < p.max && p.curve && p.default >= p.min &&
      p.default <= p.max && ['voice', 'instrument'].includes(p.scope)));
  const cutoff = synth.paramById('cutoff');
  check('schema: cutoff log hz, per-voice; drive/osc mix per-instrument',
    cutoff.curve === 'log' && cutoff.scope === 'voice' &&
    synth.paramById('drive').scope === 'instrument' &&
    synth.paramById('osc2Mix').scope === 'instrument' &&
    synth.paramById('ampRelease').scope === 'voice');

  // ---- curves ----
  check('curve: normalized endpoints + midpoint (log cutoff geometric mean)',
    near(synth.denormalizeValue(cutoff, 0), cutoff.min) &&
    near(synth.denormalizeValue(cutoff, 1), cutoff.max) &&
    near(synth.denormalizeValue(cutoff, 0.5), Math.sqrt(cutoff.min * cutoff.max), 0.01));
  check('curve: value->normalized->value round-trips',
    schema.every((p) => [p.min, p.default, p.max].every((v) =>
      near(synth.denormalizeValue(p, synth.normalizeValue(p, v)), v, Math.max(1e-6, v * 1e-6)))));
  check('curve: byte round-trip within one step',
    near(synth.byteToNormalized(synth.normalizedToByte(0.5)), 0.5, 1 / 255) &&
    synth.normalizedToByte(0) === 0 && synth.normalizedToByte(1) === 255);

  // ---- synth data from acid preset ----
  const acid = synth.makeSynthData({
    osc1Type: 'saw', osc2Type: 'saw', osc2Mix: 0, subLevel: 0,
    cutoff: 650, resonance: 6, filterEnvAmt: 0.9, filterDecay: 0.35,
    ampSustain: 0.4, drive: 1.8,
  });
  check('data: kind/engine/schemaVersion/paramOrder/params/settings',
    acid.kind === 'synth' && acid.engine === 'subtractive' &&
    acid.schemaVersion === 1 && acid.paramOrder.join(',') === ids.join(',') &&
    acid.params.cutoff === 650 && acid.settings.osc1Type === 'saw');
  check('data: missing params filled from schema defaults',
    synth.makeSynthData({}).params.cutoff === cutoff.default);

  // ---- commands ----
  const set = synth.encodeParamCommand(acid.paramOrder, 'cutoff', 0.5, false);
  const slide = synth.encodeParamCommand(acid.paramOrder, 'cutoff', 1, true);
  check('command: P<idx> set / Q<idx> slide, value byte normalized',
    set.number === 'P0' && set.value === '80' &&
    slide.number === 'Q0' && slide.value === 'FF', JSON.stringify({ set, slide }));
  const dec = synth.decodeParamCommand('P0', '80', acid.paramOrder);
  check('command: decode resolves param id + normalized + slide flag',
    dec.paramId === 'cutoff' && near(dec.normalized, 0.5, 1 / 255) && dec.slide === false &&
    synth.decodeParamCommand('Q0', 'FF', acid.paramOrder).slide === true);
  check('command: index resolves through stored paramOrder (reorder-safe)',
    synth.decodeParamCommand('P0', '80', ['resonance', 'cutoff']).paramId === 'resonance' &&
    synth.encodeParamCommand(['resonance', 'cutoff'], 'cutoff', 0, false).number === 'P1');
  check('command: unknown codes / out-of-order index decode to null',
    synth.decodeParamCommand('0A', '80', acid.paramOrder) === null &&
    synth.decodeParamCommand('PF', '80', acid.paramOrder) === null &&
    synth.decodeParamCommand('P0', '80', []) === null);
  check('command: P/Q definitions exist, no collision, xrns-only',
    !!effects.resolveEffect('P0') && !!effects.resolveEffect('Q0') &&
    /cutoff/i.test(effects.resolveEffect('P0').name) &&
    effects.isEffectSupportedByFormat('xm', 'P0').supported === false &&
    effects.isEffectSupportedByFormat('xrns', 'P0').supported === true);

  // ---- voice ----
  const ctx = mockCtx();
  const dest = new MockNode('track');
  const voice = synth.createSynthVoice(ctx, acid, {
    midiNote: 36, velocity: 0.5, pan: -0.5, time: 10, destination: dest,
  });
  check('voice: osc1+osc2+sub -> filter -> drive -> gain -> pan -> dest',
    voice.isSynth && voice.oscs.length === 3 &&
    voice.filter.connections.includes(voice.driveNode) &&
    voice.driveNode.connections.includes(voice.gain) &&
    voice.gain.connections.includes(voice.panner) &&
    voice.panner.connections.includes(dest));
  check('voice: osc freq from midi, sub octave down, started at time',
    near(voice.oscs[0].frequency.value, 65.41, 0.01) &&
    near(voice.oscs[2].frequency.value, 32.7, 0.01) &&
    voice.oscs.every((o) => o.started === 10));
  check('voice: filter env scheduled from cutoff*2^(amt*3.5) decaying to cutoff',
    voice.filter.frequency.events.some((e) => e[0] === 'set' && near(e[1], 650 * Math.pow(2, 0.9 * 3.5), 1)) &&
    voice.filter.frequency.events.some((e) => e[0] === 'exp' && near(e[1], 650, 1)));
  check('voice: amp ADSR attack->sustain scaled by velocity, pan set',
    voice.gain.gain.events.some((e) => e[0] === 'lin' && near(e[1], 0.5, 0.01)) &&
    voice.gain.gain.events.some((e) => e[0] === 'exp' && near(e[1], 0.5 * 0.4, 0.01)) &&
    near(voice.panner.pan.value, -0.5));

  // param apply: set cutoff mid-voice
  voice.applyParam('cutoff', 1, 11, 0, 12);
  check('voice: set cutoff applies denormalized hz at time, voice-local',
    voice.filter.frequency.events.some((e) => e[0] === 'set' && near(e[1], cutoff.max, 1) && e[2] === 11) &&
    voice.params.cutoff === cutoff.max && acid.params.cutoff === 650);
  // slide resonance over a line at tick resolution
  const qBefore = voice.filter.Q.events.length;
  voice.applyParam('resonance', 0, 12, 0.125, 12);
  const qEvents = voice.filter.Q.events.slice(qBefore);
  check('voice: slide steps at tick resolution ending at target',
    qEvents.length >= 12 && near(qEvents[qEvents.length - 1][1], synth.paramById('resonance').min, 0.01),
    JSON.stringify(qEvents));
  // release
  voice.release(13);
  check('voice: release ramps gain over ampRelease and stops oscs after',
    voice.gain.gain.events.some((e) => e[0] === 'target' && e[1] < 0.001 && e[2] === 13) &&
    voice.oscs.every((o) => o.stopped > 13) && voice.released === true);

  // ---- extension serialize/parse ----
  const inst = new model.Instrument('Acid 303 Saw', 0);
  inst.kind = 'synth'; inst.synth = acid;
  const ext = synth.serializeSynthExtension(inst);
  const parsed = synth.parseSynthExtension(ext);
  check('extension: JSON round-trips kind/engine/order/params/settings',
    parsed && parsed.kind === 'synth' && parsed.params.cutoff === 650 &&
    parsed.paramOrder.join(',') === ids.join(',') && parsed.settings.osc1Type === 'saw');
  check('extension: garbage / sample instrument parse to null',
    synth.parseSynthExtension('not json') === null &&
    synth.serializeSynthExtension(new model.Instrument('x', 0)) === null);

  // ---- xrns round-trip with fallback + commands ----
  const song = new model.Song();
  song.global.songName = 'acid test';
  song.tracks.push(new model.Track('Track 01', 'SequencerTrack'));
  song.tracks.push(new model.Track('Master', 'SequencerMasterTrack'));
  const samp = new model.Sample('fallback', 0);
  inst.addSample(samp);
  song.instruments.push(inst);
  const pat = new model.Pattern(16, 0);
  const pt = new model.PatternTrack(0, 'PatternTrack');
  const line0 = pt.getOrCreateLine(0);
  line0.noteColumns.push(new model.NoteColumn('C-2', '00', '..', '..', '..'));
  line0.effectColumns.push(new model.EffectColumn('P0', '40'));
  const line4 = pt.getOrCreateLine(4);
  line4.noteColumns.push(new model.NoteColumn('---', '..', '..', '..', '..'));
  line4.effectColumns.push(new model.EffectColumn('Q0', 'FF'));
  pt._dirty = true;
  pat.tracks.push(pt, new model.PatternTrack(1, 'PatternMasterTrack'));
  song.patterns.push(pat);
  song.sequence.push(new model.SequenceEntry(0));

  const bytes = await writer.writeXrns(song);
  const back = await reader.readXrns(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const binst = back.instruments[0];
  check('xrns: synth kind/params/order round-trip',
    binst.kind === 'synth' && binst.synth && binst.synth.params.cutoff === 650 &&
    binst.synth.paramOrder.join(',') === ids.join(','),
    JSON.stringify(binst.synth));
  check('xrns: fallback sample baked at save (wav bytes present)',
    binst.samples.length >= 1 && binst.samples[0].data &&
    binst.samples[0].data.length > 1000 &&
    String.fromCharCode(...binst.samples[0].data.slice(0, 4)) === 'RIFF');
  const blines = back.patterns[0].tracks[0].lines;
  check('xrns: P/Q commands round-trip verbatim',
    blines[0].effectColumns[0].number === 'P0' &&
    blines[4].effectColumns[0].number === 'Q0' &&
    blines[4].effectColumns[0].value === 'FF');

  // plain xrns unaffected: strip extension by writing sample-only song
  const plain = new model.Song();
  plain.tracks.push(new model.Track('Track 01', 'SequencerTrack'));
  const pinst = new model.Instrument('plain', 0);
  pinst.addSample(new model.Sample('s', 0));
  plain.instruments.push(pinst);
  const ppat = new model.Pattern(16, 0);
  ppat.tracks.push(new model.PatternTrack(0, 'PatternTrack'));
  plain.patterns.push(ppat);
  plain.sequence.push(new model.SequenceEntry(0));
  const pbytes = await writer.writeXrns(plain);
  const pback = await reader.readXrns(pbytes.buffer.slice(pbytes.byteOffset, pbytes.byteOffset + pbytes.byteLength));
  check('xrns: plain song instruments stay sample kind',
    pback.instruments[0].kind !== 'synth' && !pback.instruments[0].synth);

  // ---- acid demo lines ----
  const demo = synth.acidDemoLines(2);
  check('demo: bassline notes + cutoff set/slide commands, inst addressed',
    demo.length >= 8 && demo.every((d) => d.instrument === '02') &&
    demo.some((d) => d.effects.some((e) => e.number === 'P0')) &&
    demo.some((d) => d.effects.some((e) => e.number === 'Q0')) &&
    demo.some((d) => d.note !== '---' && d.note !== 'OFF'));

  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FAIL harness', e); process.exit(1); });
