// Live synth instruments + parameter commands (prototype,
// oz Dec 13 2026 ~17:01: prototype one live synth + parameter
// commands first, then spec the instrument system informed by
// it — docs/instrument-system-SPEC.md).
//
// the synth lab (js/synth-gen.js) bakes parameters into WAV
// samples; a live synth instrument keeps them alive: typed
// schema, stable string ids, WebAudio voices, and pattern
// commands that drive parameters from inside the tracker.
//
// parameter commands: effect number P<hex index> = set,
// Q<hex index> = slide over the line (tick-stepped), value
// 00-FF normalized through the parameter's curve. the index
// resolves through the instrument's OWN stored paramOrder
// (stable ids), never the current schema position — reordering
// or appending schema parameters cannot silently rewrite old
// songs. P/Q first-char codes collide with nothing in
// js/interop/effects.js (classic codes are 0x/Ex/Zx/1x) and
// are unknown to renoise/other trackers, which instead play
// the baked fallback sample stored in the instrument.
//
// scope: per-voice parameters (cutoff, resonance, filter env,
// amp ADSR) live on the voice; a command on a note line hits
// that note's voice, on an empty line the track's ringing
// voices of that instrument. per-instrument parameters (drive,
// osc mix/detune, sub level — the structural ones) hit every
// ringing voice of the instrument plus runtime state for the
// next notes; playback never mutates song data (runtime
// overrides live in the audio engine, reset on stop/load).

export const SYNTH_SCHEMA_VERSION = 1;

// subtractive engine schema. defaults are the synth-gen
// engine defaults; acid-303 preset values ride in params.
export const SUBTRACTIVE_SCHEMA = [
  { id: 'cutoff',       label: 'cutoff',       min: 40,    max: 12000, curve: 'log',    default: 1800, scope: 'voice',      unit: 'hz' },
  { id: 'resonance',    label: 'resonance',    min: 0.5,   max: 20,    curve: 'log',    default: 3,    scope: 'voice',      unit: 'q' },
  { id: 'filterEnvAmt', label: 'filter env',   min: -1,    max: 1,     curve: 'linear', default: 0.6,  scope: 'voice',      unit: '' },
  { id: 'filterDecay',  label: 'filter decay', min: 0.01,  max: 4,     curve: 'log',    default: 0.6,  scope: 'voice',      unit: 's' },
  { id: 'drive',        label: 'drive',        min: 1,     max: 4,     curve: 'linear', default: 1,    scope: 'instrument', unit: 'x' },
  { id: 'osc2Mix',      label: 'osc2 mix',     min: 0,     max: 1,     curve: 'linear', default: 0.5,  scope: 'instrument', unit: '' },
  { id: 'osc2Detune',   label: 'osc2 detune',  min: -50,   max: 50,    curve: 'linear', default: 12,   scope: 'instrument', unit: 'cents' },
  { id: 'subLevel',     label: 'sub level',    min: 0,     max: 1,     curve: 'linear', default: 0.2,  scope: 'instrument', unit: '' },
  { id: 'ampAttack',    label: 'amp attack',   min: 0.001, max: 2,     curve: 'log',    default: 0.01, scope: 'voice',      unit: 's' },
  { id: 'ampDecay',     label: 'amp decay',    min: 0.01,  max: 4,     curve: 'log',    default: 0.5,  scope: 'voice',      unit: 's' },
  { id: 'ampSustain',   label: 'amp sustain',  min: 0,     max: 1,     curve: 'linear', default: 0.7,  scope: 'voice',      unit: '' },
  { id: 'ampRelease',   label: 'amp release',  min: 0.01,  max: 4,     curve: 'log',    default: 0.3,  scope: 'voice',      unit: 's' },
];

const BY_ID = new Map(SUBTRACTIVE_SCHEMA.map((p) => [p.id, p]));
export function paramById(id) { return BY_ID.get(id) || null; }
export function schemaForEngine(engine) {
  return engine === 'subtractive' ? SUBTRACTIVE_SCHEMA : [];
}

const clamp01 = (n) => Math.max(0, Math.min(1, n));

export function denormalizeValue(def, n) {
  n = clamp01(n);
  if (def.curve === 'log') {
    return def.min * Math.pow(def.max / def.min, n);
  }
  return def.min + (def.max - def.min) * n;
}

export function normalizeValue(def, v) {
  v = Math.max(def.min, Math.min(def.max, v));
  if (def.curve === 'log') {
    return Math.log(v / def.min) / Math.log(def.max / def.min);
  }
  return (v - def.min) / (def.max - def.min);
}

export function normalizedToByte(n) {
  return Math.round(clamp01(n) * 255);
}
export function byteToNormalized(b) {
  return Math.max(0, Math.min(255, b)) / 255;
}

// synth data as stored on instrument.synth (and in the xrns
// TrackistInstrument extension). params keyed by stable id;
// settings are the non-automatable structural choices.
export function makeSynthData(labParams = {}) {
  const params = {};
  for (const def of SUBTRACTIVE_SCHEMA) {
    const v = labParams[def.id];
    params[def.id] = (typeof v === 'number' && isFinite(v))
      ? Math.max(def.min, Math.min(def.max, v)) : def.default;
  }
  return {
    kind: 'synth',
    engine: 'subtractive',
    schemaVersion: SYNTH_SCHEMA_VERSION,
    paramOrder: SUBTRACTIVE_SCHEMA.map((p) => p.id),
    params,
    settings: {
      osc1Type: labParams.osc1Type || 'saw',
      osc2Type: labParams.osc2Type || 'saw',
      filterType: labParams.filterType || 'lp',
      subOctave: labParams.subOctave || 1,
    },
  };
}

export function isSynthInstrument(inst) {
  return !!(inst && inst.kind === 'synth' && inst.synth &&
    inst.synth.engine === 'subtractive');
}

// ---- parameter commands ----

export function encodeParamCommand(paramOrder, paramId, normalized, slide) {
  const idx = (paramOrder || []).indexOf(paramId);
  if (idx < 0 || idx > 15) return null;
  return {
    number: (slide ? 'Q' : 'P') + idx.toString(16).toUpperCase(),
    value: normalizedToByte(normalized).toString(16).toUpperCase().padStart(2, '0'),
  };
}

export function decodeParamCommand(number, value, paramOrder) {
  if (!number || number.length !== 2) return null;
  const head = number[0].toUpperCase();
  if (head !== 'P' && head !== 'Q') return null;
  const idx = parseInt(number[1], 16);
  if (isNaN(idx) || !paramOrder || idx >= paramOrder.length) return null;
  const paramId = paramOrder[idx];
  if (!paramById(paramId)) return null;
  const byte = parseInt(value || '00', 16);
  return {
    paramId,
    normalized: byteToNormalized(isNaN(byte) ? 0 : byte),
    slide: head === 'Q',
  };
}

export function isParamCommand(number) {
  return !!number && number.length === 2 &&
    (number[0] === 'P' || number[0] === 'Q') &&
    !isNaN(parseInt(number[1], 16));
}

// ---- xrns extension ----

export function serializeSynthExtension(inst) {
  if (!isSynthInstrument(inst)) return null;
  return JSON.stringify(inst.synth);
}

export function parseSynthExtension(text) {
  if (!text) return null;
  try {
    const data = JSON.parse(text);
    if (!data || data.kind !== 'synth' ||
        data.engine !== 'subtractive' ||
        !Array.isArray(data.paramOrder) ||
        !data.params || typeof data.params !== 'object') return null;
    // re-fill through makeSynthData so missing/new params get
    // defaults and ranges clamp, but keep the stored order:
    // it is the addressing contract for pattern commands.
    const filled = makeSynthData({ ...data.params, ...(data.settings || {}) });
    filled.paramOrder = data.paramOrder.filter((id) => paramById(id));
    filled.schemaVersion = data.schemaVersion || SYNTH_SCHEMA_VERSION;
    return filled;
  } catch (e) {
    return null;
  }
}

// ---- live voice ----

function driveCurve(drive) {
  const n = 256;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * drive);
  }
  return curve;
}

const OSC_TYPES = { saw: 'sawtooth', square: 'square', sine: 'sine',
  triangle: 'triangle', pulse: 'square' };

// one subtractive voice: osc1 + osc2 + sub -> filter -> drive
// -> amp ADSR -> pan -> destination. voice object is shaped to
// sit in audio.js activeVoices alongside sample voices
// (src/gain/panner/vol/sample/lfoNodes), with isSynth marking
// the places sample assumptions (playbackRate, offset) break.
export function createSynthVoice(ctx, synth, opts = {}) {
  const time = opts.time !== undefined ? opts.time : ctx.currentTime;
  const midiNote = opts.midiNote !== undefined ? opts.midiNote : 48;
  const velocity = opts.velocity !== undefined ? opts.velocity : 1;
  const pan = opts.pan !== undefined ? opts.pan : 0;
  const params = { ...synth.params, ...(opts.paramOverrides || {}) };
  const settings = synth.settings || {};
  const freq = 440 * Math.pow(2, (midiNote - 69) / 12);

  const osc1 = ctx.createOscillator();
  osc1.type = OSC_TYPES[settings.osc1Type] || 'sawtooth';
  osc1.frequency.setValueAtTime(freq, time);
  const osc2 = ctx.createOscillator();
  osc2.type = OSC_TYPES[settings.osc2Type] || 'sawtooth';
  osc2.frequency.setValueAtTime(freq, time);
  osc2.detune.setValueAtTime(params.osc2Detune, time);
  const sub = ctx.createOscillator();
  sub.type = 'square';
  sub.frequency.setValueAtTime(freq / Math.pow(2, settings.subOctave || 1), time);

  const g1 = ctx.createGain();
  g1.gain.setValueAtTime(1 - params.osc2Mix, time);
  const g2 = ctx.createGain();
  g2.gain.setValueAtTime(params.osc2Mix, time);
  const gSub = ctx.createGain();
  gSub.gain.setValueAtTime(params.subLevel, time);

  const filter = ctx.createBiquadFilter();
  filter.type = { lp: 'lowpass', hp: 'highpass', bp: 'bandpass' }[settings.filterType] || 'lowpass';
  filter.Q.setValueAtTime(params.resonance, time);
  // filter env: cutoff * 2^(amt*3.5) decaying exponentially to
  // cutoff over filterDecay (same shape as synth-gen's bake).
  const envPeak = Math.min(18000,
    params.cutoff * Math.pow(2, params.filterEnvAmt * 3.5));
  filter.frequency.setValueAtTime(Math.max(20, envPeak), time);
  filter.frequency.exponentialRampToValueAtTime(
    Math.max(20, params.cutoff), time + Math.max(0.01, params.filterDecay));

  const driveNode = ctx.createWaveShaper();
  driveNode.curve = driveCurve(params.drive);

  const gain = ctx.createGain();
  const peak = Math.max(0.0001, velocity);
  const sustain = Math.max(0.0001, velocity * params.ampSustain);
  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.linearRampToValueAtTime(peak, time + Math.max(0.001, params.ampAttack));
  gain.gain.exponentialRampToValueAtTime(
    sustain, time + Math.max(0.001, params.ampAttack) + Math.max(0.01, params.ampDecay));

  let panner = null;
  if (ctx.createStereoPanner) {
    panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), time);
  }

  osc1.connect(g1); g1.connect(filter);
  osc2.connect(g2); g2.connect(filter);
  sub.connect(gSub); gSub.connect(filter);
  filter.connect(driveNode);
  driveNode.connect(gain);
  if (panner) { gain.connect(panner); panner.connect(opts.destination); }
  else gain.connect(opts.destination);

  const oscs = [osc1, osc2, sub];
  for (const o of oscs) o.start(time);

  const voice = {
    isSynth: true,
    src: osc1, // audio.js compat: stop()/cut paths
    gain, panner, filter, driveNode,
    oscs, oscGains: [g1, g2, gSub],
    params, settings, midiNote, velocity,
    vol: velocity, sample: null, lfoNodes: oscs.slice(1),
    rate: 1, baseRate: 1, stopTime: null,
    released: false, isStopped: false,
    startedAt: time,
  };

  // apply one parameter (normalized) at time; slideSeconds > 0
  // steps through tick-resolution values across the slide.
  voice.applyParam = (paramId, normalized, atTime, slideSeconds = 0, ticks = 12) => {
    const def = paramById(paramId);
    if (!def) return;
    const from = normalizeValue(def, voice.params[paramId]);
    const steps = slideSeconds > 0 ? Math.max(1, ticks) : 1;
    for (let s = 1; s <= steps; s++) {
      const n = from + (normalized - from) * (s / steps);
      const t = slideSeconds > 0
        ? atTime + slideSeconds * (s / steps) : atTime;
      applyValue(voice, def, denormalizeValue(def, n), t, s === 1 && slideSeconds > 0);
    }
    voice.params[paramId] = denormalizeValue(def, normalized);
  };

  voice.release = (atTime) => {
    if (voice.released) return;
    voice.released = true;
    const rel = Math.max(0.01, voice.params.ampRelease);
    try {
      gain.gain.cancelScheduledValues(atTime);
      gain.gain.setTargetAtTime(0.0001, atTime, rel / 3);
    } catch (e) {}
    const stopAt = atTime + rel + 0.05;
    voice.stopTime = stopAt;
    for (const o of oscs) { try { o.stop(stopAt); } catch (e) {} }
  };

  voice.cut = (atTime) => {
    voice.isStopped = true;
    try {
      gain.gain.cancelScheduledValues(atTime);
      gain.gain.setTargetAtTime(0.0001, atTime, 0.003);
    } catch (e) {}
    voice.stopTime = atTime + 0.02;
    for (const o of oscs) { try { o.stop(atTime + 0.02); } catch (e) {} }
  };

  return voice;
}

function applyValue(voice, def, value, t, anchorFirst) {
  // anchorFirst: pin current value at slide start so the first
  // tick step doesn't jump from a stale scheduled value.
  const set = (param, v) => {
    if (anchorFirst) {
      try { param.cancelScheduledValues(t); } catch (e) {}
    }
    param.setValueAtTime(v, t);
  };
  switch (def.id) {
    case 'cutoff':
      // command takes over from the filter env: base cutoff is
      // set directly (env contribution ends). documented in spec.
      set(voice.filter.frequency, Math.max(20, Math.min(18000, value)));
      break;
    case 'resonance':
      set(voice.filter.Q, value);
      break;
    case 'drive':
      voice.driveNode.curve = driveCurve(value);
      break;
    case 'osc2Mix':
      set(voice.oscGains[0].gain, 1 - value);
      set(voice.oscGains[1].gain, value);
      break;
    case 'osc2Detune':
      set(voice.oscs[1].detune, value);
      break;
    case 'subLevel':
      set(voice.oscGains[2].gain, value);
      break;
    case 'ampSustain':
      set(voice.gain.gain, Math.max(0.0001, voice.velocity * value));
      break;
    default:
      // filterEnvAmt/filterDecay/ampAttack/ampDecay/ampRelease:
      // stored on the voice, shape the next envelope phase
      // (release reads ampRelease live). no node to move now.
      break;
  }
}

// ---- acid demo ----

// 16-line acid bassline with cutoff set/slide commands, for
// the one-click demo (new pattern appended, nothing overwritten).
export function acidDemoLines(instIdx) {
  const inst = instIdx.toString(16).toUpperCase().padStart(2, '0');
  const order = SUBTRACTIVE_SCHEMA.map((p) => p.id);
  const set = (n) => encodeParamCommand(order, 'cutoff', n, false);
  const slide = (n) => encodeParamCommand(order, 'cutoff', n, true);
  const notes = ['C-2', null, 'C-2', 'C-3', null, 'C-2', null, 'D#2',
    'C-2', null, 'C-2', 'F-2', null, 'G-2', 'D#2', null];
  const fx = [set(0.25), null, slide(0.85), null, null, set(0.4),
    slide(0.1), null, set(0.55), null, slide(1), null, null,
    set(0.3), slide(0.7), null];
  return notes.map((note, line) => ({
    line,
    note: note || '---',
    instrument: inst,
    effects: fx[line] ? [fx[line]] : [],
  })).filter((d) => d.note !== '---' || d.effects.length);
}
