// test-drum-synth.js — live drum synth instrument (phase 1b):
// per-engine synth data, one-shot drum voice per model, P/Q
// commands, fallback bake round-trip through xrns.
// mock AudioContext like test-synth. real sound is oz's ear.
// usage: node tools/test-drum-synth.js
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
    this.loop = false;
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
      length: len, sampleRate: rate,
      getChannelData: () => new Float32Array(len),
    }),
  };
}

(async () => {
  const imp = (p) => import(pathToFileURL(path.join(__dirname, '..', p)).href);
  const synth = await imp('js/synth.js');
  const schema = await imp('js/instrument-schema.js');
  const model = await imp('js/model.js');
  const writer = await imp('js/writer.js');
  const reader = await imp('js/reader.js');
  const synthGen = await imp('js/synth-gen.js');

  // ---- synth data per engine ----
  const kickPreset = schema.findPreset('drum', '808-kick');
  const kick = synth.makeSynthData('drum',
    { ...kickPreset.params, ...kickPreset.settings });
  check('data: drum kind/engine/order/settings from preset',
    kick.kind === 'synth' && kick.engine === 'drum' &&
    kick.paramOrder.join() ===
      synth.DRUM_SCHEMA.map((p) => p.id).join() &&
    kick.settings.model === 'kick' &&
    kick.params.basePitch === 48 && kick.params.drive === 1.4);
  check('data: model character derived (kick sine/lp, hat white-noise/hp)',
    kick.settings.toneWave === 'sine' &&
    kick.settings.noiseFilterType === 'lp' &&
    synth.makeSynthData('drum', { model: 'hihat-open' })
      .settings.noiseType === 'white' &&
    synth.makeSynthData('drum', { model: 'hihat-open' })
      .settings.noiseFilterType === 'hp');
  // hats/crash are noise, not tone (oz ear, dec 23 2026)
  check('data: hat/crash defaults toneMix 0, noiseMix 1, decay split kept',
    ['hihat-closed', 'hihat-open', 'crash'].every((m) => {
      const d = synth.makeSynthData('drum', { model: m });
      return d.params.toneMix === 0 && d.params.noiseMix === 1;
    }) &&
    synth.makeSynthData('drum', { model: 'hihat-closed' })
      .params.noiseDecay === 35 &&
    synth.makeSynthData('drum', { model: 'hihat-open' })
      .params.noiseDecay === 5);
  const bareSnare = synth.makeSynthData('drum', { model: 'snare' });
  check('data: bare model gets model defaults (snare 190hz, bp noise)',
    bareSnare.params.basePitch === 190 &&
    bareSnare.params.noiseCutoff === 2800 &&
    bareSnare.settings.noiseFilterType === 'bp');
  const alias = synth.makeSynthData('drum',
    { model: 'hihat-closed', decay: 38, tone: 7500 });
  check('data: simple-vocabulary aliases translate (decay/tone)',
    alias.params.toneDecay === 38 && alias.params.noiseDecay === 38 &&
    alias.params.bodyDecay === 38 && alias.params.noiseCutoff === 7500);
  check('data: startPitch defaults from model ratio',
    near(synth.makeSynthData('drum', { model: 'kick' }).params.startPitch,
      48 * 3.75, 0.01));
  let threw = false;
  try { synth.makeSynthData('fm', {}); } catch (e) { threw = true; }
  check('data: non-live engine rejected by makeSynthData', threw);
  check('data: subtractive prototype call shape unchanged',
    synth.makeSynthData({ cutoff: 650 }).engine === 'subtractive' &&
    synth.makeSynthData({ osc2DetuneCents: 18 }).params.osc2Detune === 18);

  const inst = new model.Instrument('808 Sub Kick', 0);
  inst.kind = 'synth'; inst.synth = kick;
  check('isSynthInstrument: drum counts, sample does not',
    synth.isSynthInstrument(inst) &&
    !synth.isSynthInstrument(new model.Instrument('x', 1)));

  // ---- commands ----
  const order = kick.paramOrder;
  const decayIdx = order.indexOf('bodyDecay');
  const cmd = synth.encodeParamCommand(order, 'bodyDecay', 0.25, false);
  check('command: drum param encodes P<idx> from stored order',
    cmd.number === 'P' + decayIdx.toString(16).toUpperCase());
  const dec = synth.decodeParamCommand(cmd.number, cmd.value, order, 'drum');
  check('command: decode with engine resolves drum param',
    dec.paramId === 'bodyDecay' && near(dec.normalized, 0.25, 1 / 255));
  check('command: drive id resolves per engine (overlap-safe)',
    synth.paramById('drive', 'drum').default === 1.3 &&
    synth.paramById('drive', 'subtractive').default === 1);
  check('command: schemaForEngine live only',
    synth.schemaForEngine('drum').length === 13 &&
    synth.schemaForEngine('fm').length === 0 &&
    synth.schemaForEngine('meta').length === 2);

  // ---- voices per model ----
  const dest = new MockNode('track');
  for (const m of schema.DRUM_MODELS) {
    const data = synth.makeSynthData('drum', { model: m });
    const v = synth.createSynthVoice(mockCtx(), data,
      { midiNote: 48, velocity: 0.8, time: 10, destination: dest });
    check(`voice ${m}: one-shot, sources started+stopped, gain env`,
      v.isSynth && v.isDrum && v.model === m &&
      v.sources.length >= 1 &&
      v.sources.every((s) => s.started === 10 && s.stopped > 10) &&
      v.gain.gain.events.some((e) => e[0] === 'target') &&
      v.stopTime > 10 && v.stopTime <= 14);
  }

  // kick pitch envelope + transpose + velocity
  const ctx = mockCtx();
  const kv = synth.createSynthVoice(ctx, kick,
    { midiNote: 48, velocity: 0.5, time: 10, destination: dest });
  const toneOsc = kv.oscs[0];
  check('voice kick: pitch env start->base at pitchDecay rate',
    near(toneOsc.frequency.events[0][1], kick.params.startPitch, 0.01) &&
    toneOsc.frequency.events.some((e) => e[0] === 'target' &&
      near(e[1], kick.params.basePitch, 0.01) &&
      near(e[3], 1 / kick.params.pitchDecay, 0.001)),
    JSON.stringify(toneOsc.frequency.events));
  check('voice kick: velocity scales peak (with snap punch)',
    near(kv.gain.gain.events[0][1],
      0.5 * (1 + kick.params.snap), 0.001));
  const kvUp = synth.createSynthVoice(mockCtx(), kick,
    { midiNote: 60, velocity: 1, time: 10, destination: dest });
  check('voice kick: note pitch transposes (C-5 = octave up)',
    near(kvUp.oscs[0].frequency.events[0][1],
      kick.params.startPitch * 2, 0.01) && near(kvUp.rate, 2, 0.001));
  const kvDown = synth.createSynthVoice(mockCtx(), kick,
    { midiNote: 36, velocity: 1, time: 10, destination: dest });
  check('voice kick: C-3 transposes down an octave',
    near(kvDown.rate, 0.5, 0.001));

  // hat: noise only — no tone oscillators at all, hp noise
  const hat = synth.makeSynthData('drum',
    { ...schema.findPreset('drum', 'open-hat').params,
      model: 'hihat-open' });
  const hv = synth.createSynthVoice(mockCtx(), hat,
    { midiNote: 48, velocity: 1, time: 10, destination: dest });
  check('voice hat: no tone oscs, highpass noise at preset cutoff',
    hv.oscs.length === 0 && hv.filter.type === 'highpass' &&
    near(hv.filter.frequency.value, 7200, 1) &&
    hv.params.toneMix === 0 && hv.params.noiseMix === 1 &&
    hv.sources.length >= 1);
  const crashData = synth.makeSynthData('drum',
    { ...schema.findPreset('drum', 'crash-cymbal').params,
      model: 'crash' });
  const crashVoice = synth.createSynthVoice(mockCtx(), crashData,
    { midiNote: 48, velocity: 1, time: 10, destination: dest });
  check('voice crash: no tone oscs, highpass noise',
    crashVoice.oscs.length === 0 &&
    crashVoice.filter.type === 'highpass' &&
    near(crashVoice.filter.frequency.value, 5500, 1));

  // clap bursts
  const clap = synth.makeSynthData('drum', { model: 'clap' });
  const cv = synth.createSynthVoice(mockCtx(), clap,
    { midiNote: 48, velocity: 1, time: 10, destination: dest });
  const burstSets = cv.noiseGain.gain.events
    .filter((e) => e[0] === 'set').map((e) => e[2]);
  check('voice clap: multi-burst noise envelope 0/12/24/36ms',
    burstSets.length === 4 &&
    near(burstSets[1], 10.012, 0.001) && near(burstSets[3], 10.036, 0.001),
    JSON.stringify(burstSets));

  // param commands on a ringing voice
  const before = kv.filter.frequency.events.length;
  kv.applyParam('noiseCutoff', 1, 11, 0, 12);
  check('voice: P noiseCutoff moves filter, params copy not song data',
    kv.filter.frequency.events.length > before &&
    kv.params.noiseCutoff ===
      synth.paramById('noiseCutoff', 'drum').max &&
    kick.params.noiseCutoff !== kv.params.noiseCutoff);
  kv.applyParam('bodyDecay', 0, 11, 0.125, 12);
  check('voice: Q bodyDecay slide re-aims decay at tick steps',
    kv.gain.gain.events.filter((e) => e[0] === 'target').length >= 12 &&
    near(kv.params.bodyDecay,
      synth.paramById('bodyDecay', 'drum').min, 0.01));

  // release/cut are fast (one-shot, choke-able)
  kv.release(12);
  check('voice: release fades fast and stops sources',
    kv.released && kv.stopTime <= 12.06 &&
    kv.sources.every((s) => s.stopped <= 12.06));
  const kv2 = synth.createSynthVoice(mockCtx(), kick,
    { midiNote: 48, velocity: 1, time: 10, destination: dest });
  kv2.cut(10.5);
  check('voice: cut (choke) stops within 20ms',
    kv2.isStopped && kv2.stopTime <= 10.52);

  // ---- fallback bake + xrns round-trip ----
  const bakeParams = synth.synthGenParams(kick);
  const baked = synthGen.generateSampleFromEngine('drum', bakeParams);
  check('bake: drum fallback renders wav via advanced engine',
    baked.wavBytes.length > 1000 && baked.baseNote === 48 &&
    String.fromCharCode(...baked.wavBytes.slice(0, 4)) === 'RIFF');
  // bake path voicing matches live: hat/crash presets carry
  // toneMix 0 / noiseMix 1 into both the simple bake and the
  // advanced fallback params, closed decays faster than open.
  const hatBakeParams = synth.synthGenParams(hat);
  check('bake: hat fallback params noise-only like the live voice',
    hatBakeParams.toneMix === 0 && hatBakeParams.noiseMix === 1 &&
    hatBakeParams.noiseType === 'white' &&
    hatBakeParams.noiseFilterType === 'hp');
  const wavRms = (bytes, fromS, toS) => {
    let off = 12;
    const dv0 = new DataView(bytes.buffer, bytes.byteOffset);
    while (off < bytes.length) {
      const id = String.fromCharCode(...bytes.slice(off, off + 4));
      if (id === 'data') { off += 8; break; }
      off += 8 + dv0.getUint32(off + 4, true);
    }
    const dv = new DataView(bytes.buffer, bytes.byteOffset + off);
    const a = Math.floor(fromS * 44100), b = Math.floor(toS * 44100);
    let sum = 0;
    for (let i = a; i < b; i++) {
      const v = dv.getInt16(i * 2, true) / 32768;
      sum += v * v;
    }
    return Math.sqrt(sum / (b - a));
  };
  const presetBake = (id) => synthGen.generateSampleFromEngine(
    'drum', synthGen.SYNTH_PRESETS.drum.find((p) => p.id === id));
  const closedBake = presetBake('closed-hat');
  const openBake = presetBake('open-hat');
  const crashBake = presetBake('crash-cymbal');
  check('bake: closed hat short, open hat + crash ring longer',
    wavRms(closedBake.wavBytes, 0, 0.05) > 0.05 &&
    wavRms(closedBake.wavBytes, 0.25, 0.35) <
      wavRms(openBake.wavBytes, 0.25, 0.35) * 0.3 &&
    wavRms(crashBake.wavBytes, 0.25, 0.35) > 0.02,
    JSON.stringify({
      closedLate: wavRms(closedBake.wavBytes, 0.25, 0.35),
      openLate: wavRms(openBake.wavBytes, 0.25, 0.35),
      crashLate: wavRms(crashBake.wavBytes, 0.25, 0.35),
    }));

  const song = new model.Song();
  song.global.songName = 'drum test';
  song.tracks.push(new model.Track('drums', 'SequencerTrack'));
  song.tracks.push(new model.Track('Master', 'SequencerMasterTrack'));
  inst.addSample(new model.Sample('fallback', 0));
  song.instruments.push(inst);
  const pat = new model.Pattern(16, 0);
  const pt = new model.PatternTrack(0, 'PatternTrack');
  const l0 = pt.getOrCreateLine(0);
  l0.noteColumns.push(new model.NoteColumn('C-4', '00', '..', '..', '..'));
  l0.effectColumns.push(new model.EffectColumn(cmd.number, cmd.value));
  pt._dirty = true;
  pat.tracks.push(pt, new model.PatternTrack(1, 'PatternMasterTrack'));
  song.patterns.push(pat);
  song.sequence.push(new model.SequenceEntry(0));

  const bytes = await writer.writeXrns(song);
  const back = await reader.readXrns(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const binst = back.instruments[0];
  check('xrns: drum synth kind/engine/model/params round-trip',
    binst.kind === 'synth' && binst.synth.engine === 'drum' &&
    binst.synth.settings.model === 'kick' &&
    binst.synth.params.basePitch === 48 &&
    binst.synth.paramOrder.join() === order.join(),
    JSON.stringify(binst.synth));
  check('xrns: drum fallback sample re-baked at save (wav present)',
    binst.samples[0].data && binst.samples[0].data.length > 1000 &&
    String.fromCharCode(...binst.samples[0].data.slice(0, 4)) === 'RIFF');
  check('xrns: drum P command round-trips verbatim',
    back.patterns[0].tracks[0].lines[0]
      .effectColumns[0].number === cmd.number);

  // extension parse rejects non-live engines
  check('extension: fm engine parse -> null (not live)',
    synth.parseSynthExtension(JSON.stringify(
      { kind: 'synth', engine: 'fm', paramOrder: [], params: {} })) === null);

  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FAIL harness', e); process.exit(1); });
