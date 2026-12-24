// Live synth instruments + parameter commands (prototype,
// oz Dec 13 2026 ~17:01: prototype one live synth + parameter
// commands first, then spec the instrument system informed by
// it — docs/instrument-system-SPEC.md; live drum engine added
// phase 1b, oz dec 23).
//
// the synth lab (js/synth-gen.js) bakes parameters into WAV
// samples; a live synth instrument keeps them alive: typed
// schema, stable string ids, WebAudio voices, and pattern
// commands that drive parameters from inside the tracker.
// live engines: subtractive (pitched voice, amp ADSR) and drum
// (one-shot voice per hit). other engines bake in the
// converter/lab until a song wants them live.
//
// parameter descriptors live in js/instrument-schema.js (single
// source, published as instrument-schema.json); this module
// owns synth data construction, voices, and commands.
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
// scope: per-voice parameters live on the voice; a command on
// a note line hits that note's voice, on an empty line the
// track's ringing voices of that instrument. per-instrument
// parameters hit every ringing voice of the instrument plus
// runtime state for the next notes; playback never mutates
// song data (runtime overrides live in the audio engine,
// reset on stop/load).

import {
  ENGINE_DESCRIPTORS, LIVE_ENGINES, META_PARAMS,
  DRUM_MODEL_DEFAULTS, SETTING_DEFAULTS, drumModelSettings,
  translateDrumParams, clampEngineParams, validateEngineSettings,
} from './instrument-schema.js';

export const SYNTH_SCHEMA_VERSION = 1;

export const SUBTRACTIVE_SCHEMA = ENGINE_DESCRIPTORS.subtractive.params;
export const DRUM_SCHEMA = ENGINE_DESCRIPTORS.drum.params;

export function schemaForEngine(engine) {
  if (engine === 'meta') return META_PARAMS;
  const desc = ENGINE_DESCRIPTORS[engine];
  return desc && desc.live ? desc.params : [];
}

export function isLiveEngine(engine) {
  return LIVE_ENGINES.includes(engine);
}

// param lookup by id. engine given: that engine's descriptor
// (ids overlap across engines — drive exists in both live
// schemas). no engine: subtractive first (prototype callers),
// then drum, then meta.
export function paramById(id, engine) {
  if (engine) {
    return schemaForEngine(engine).find((p) => p.id === id) || null;
  }
  for (const e of ['subtractive', 'drum', 'meta']) {
    const hit = schemaForEngine(e).find((p) => p.id === id);
    if (hit) return hit;
  }
  return null;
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
//
// makeSynthData(labParams) — subtractive, prototype shape
// (lab params + settings merged in one object).
// makeSynthData(engine, merged) — any live engine, params and
// settings merged; drum simple-vocabulary aliases (decay, tone,
// pitchDrop) and subtractive osc2DetuneCents are translated.
// layering: schema defaults <- drum model defaults <-
// authored. preset inheritance happens in the converter before
// this call (preset params merged under authored params).
export function makeSynthData(engineOrParams = {}, maybeParams) {
  const engine = typeof engineOrParams === 'string'
    ? engineOrParams : 'subtractive';
  let merged = { ...(typeof engineOrParams === 'string'
    ? (maybeParams || {}) : engineOrParams) };
  if (!isLiveEngine(engine)) {
    throw new Error(`engine ${engine} is not a live engine`);
  }
  if (engine === 'drum') merged = translateDrumParams(merged);
  if (engine === 'subtractive' &&
      merged.osc2Detune === undefined &&
      merged.osc2DetuneCents !== undefined) {
    merged.osc2Detune = merged.osc2DetuneCents;
  }
  const desc = ENGINE_DESCRIPTORS[engine];
  const { settings: authoredSettings } =
    validateEngineSettings(engine, merged);
  const settings = { ...SETTING_DEFAULTS[engine], ...authoredSettings };
  if (engine === 'drum') {
    // tone/noise character derives from the model unless the
    // author (or the lab's full mode) set it explicitly.
    const derived = drumModelSettings(settings.model);
    for (const [k, v] of Object.entries(derived)) {
      if (settings[k] === undefined) settings[k] = v;
    }
  }
  const { params: authored } = clampEngineParams(engine, merged);
  const params = {};
  const modelDefaults = engine === 'drum'
    ? (DRUM_MODEL_DEFAULTS[settings.model] || {}) : {};
  for (const def of desc.params) {
    if (authored[def.id] !== undefined) params[def.id] = authored[def.id];
    else if (modelDefaults[def.id] !== undefined) {
      params[def.id] = Math.max(def.min,
        Math.min(def.max, modelDefaults[def.id]));
    } else params[def.id] = def.default;
  }
  if (engine === 'drum' && authored.startPitch === undefined &&
      modelDefaults.startRatio) {
    const def = desc.params.find((p) => p.id === 'startPitch');
    params.startPitch = Math.max(def.min, Math.min(def.max,
      params.basePitch * modelDefaults.startRatio));
  }
  return {
    kind: 'synth',
    engine,
    schemaVersion: SYNTH_SCHEMA_VERSION,
    paramOrder: desc.params.map((p) => p.id),
    params,
    settings,
  };
}

export function isSynthInstrument(inst) {
  return !!(inst && inst.kind === 'synth' && inst.synth &&
    isLiveEngine(inst.synth.engine));
}

// synth-gen bake params for a live instrument's fallback
// sample: generateSampleFromEngine(engine, synthGenParams(data)).
// subtractive maps osc2Detune back to the bake name; drum
// bakes through the advanced drum engine (same vocabulary the
// live voice speaks), model character in settings.
export function synthGenParams(data) {
  if (!data) return {};
  if (data.engine === 'drum') {
    return {
      mode: 'full',
      ...data.params,
      toneWave: data.settings.toneWave,
      noiseType: data.settings.noiseType,
      noiseFilterType: data.settings.noiseFilterType,
    };
  }
  return {
    ...data.params,
    ...data.settings,
    osc2DetuneCents: data.params.osc2Detune,
  };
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

export function decodeParamCommand(number, value, paramOrder, engine) {
  if (!number || number.length !== 2) return null;
  const head = number[0].toUpperCase();
  if (head !== 'P' && head !== 'Q') return null;
  const idx = parseInt(number[1], 16);
  if (isNaN(idx) || !paramOrder || idx >= paramOrder.length) return null;
  const paramId = paramOrder[idx];
  if (!paramById(paramId, engine)) return null;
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
        !isLiveEngine(data.engine) ||
        !Array.isArray(data.paramOrder) ||
        !data.params || typeof data.params !== 'object') return null;
    // re-fill through makeSynthData so missing/new params get
    // defaults and ranges clamp, but keep the stored order:
    // it is the addressing contract for pattern commands.
    const filled = makeSynthData(data.engine,
      { ...data.params, ...(data.settings || {}) });
    filled.paramOrder = data.paramOrder
      .filter((id) => paramById(id, data.engine));
    filled.schemaVersion = data.schemaVersion || SYNTH_SCHEMA_VERSION;
    return filled;
  } catch (e) {
    return null;
  }
}

// ---- live voices ----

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

// dispatch on engine. opts: {midiNote, velocity, pan, time,
// destination, paramOverrides, detuneCents}.
export function createSynthVoice(ctx, synth, opts = {}) {
  if (synth && synth.engine === 'drum') {
    return createDrumVoice(ctx, synth, opts);
  }
  return createSubtractiveVoice(ctx, synth, opts);
}

// one subtractive voice: osc1 + osc2 + sub -> filter -> drive
// -> amp ADSR -> pan -> destination. voice object is shaped to
// sit in audio.js activeVoices alongside sample voices
// (src/gain/panner/vol/sample/lfoNodes), with isSynth marking
// the places sample assumptions (playbackRate, offset) break.
export function createSubtractiveVoice(ctx, synth, opts = {}) {
  const time = opts.time !== undefined ? opts.time : ctx.currentTime;
  const midiNote = opts.midiNote !== undefined ? opts.midiNote : 48;
  const velocity = opts.velocity !== undefined ? opts.velocity : 1;
  const pan = opts.pan !== undefined ? opts.pan : 0;
  const detuneCents = opts.detuneCents || 0;
  const params = { ...synth.params, ...(opts.paramOverrides || {}) };
  const settings = synth.settings || {};
  const freq = 440 * Math.pow(2, (midiNote - 69) / 12);

  const osc1 = ctx.createOscillator();
  osc1.type = OSC_TYPES[settings.osc1Type] || 'sawtooth';
  osc1.frequency.setValueAtTime(freq, time);
  if (detuneCents) osc1.detune.setValueAtTime(detuneCents, time);
  const osc2 = ctx.createOscillator();
  osc2.type = OSC_TYPES[settings.osc2Type] || 'sawtooth';
  osc2.frequency.setValueAtTime(freq, time);
  osc2.detune.setValueAtTime(params.osc2Detune + detuneCents, time);
  const sub = ctx.createOscillator();
  sub.type = 'square';
  sub.frequency.setValueAtTime(freq / Math.pow(2, settings.subOctave || 1), time);
  if (detuneCents) sub.detune.setValueAtTime(detuneCents, time);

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
    engine: 'subtractive',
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
    const def = paramById(paramId, 'subtractive');
    if (!def) return;
    const from = normalizeValue(def, voice.params[paramId]);
    const steps = slideSeconds > 0 ? Math.max(1, ticks) : 1;
    for (let s = 1; s <= steps; s++) {
      const n = from + (normalized - from) * (s / steps);
      const t = slideSeconds > 0
        ? atTime + slideSeconds * (s / steps) : atTime;
      applySubtractiveValue(voice, def, denormalizeValue(def, n), t, s === 1 && slideSeconds > 0);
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

function applySubtractiveValue(voice, def, value, t, anchorFirst) {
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

// ---- drum voice ----

// shared 1s white-noise buffer per context (hats/snare/clap
// all read it at random offsets).
const noiseBuffers = new WeakMap();
function noiseBuffer(ctx) {
  let buf = noiseBuffers.get(ctx);
  if (buf) return buf;
  const rate = ctx.sampleRate || 44100;
  buf = ctx.createBuffer(1, rate, rate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  noiseBuffers.set(ctx, buf);
  return buf;
}

// metallic cluster ratios, scaled so basePitch 200 = the
// classic cluster. only sounds when toneMix is dialed up by
// hand — hat/crash model defaults are toneMix 0 (noise only).
const METALLIC_FREQS = [205.3, 304.4, 369.6, 522.7, 540.0, 800.0];

// one drum voice, one shot: tone oscillator(s) with pitch
// envelope + filtered noise with its own envelope + click
// transient, through drive into a body-decay master gain.
// note pitch transposes from base note 48 (C-4 = as authored),
// velocity scales the hit. models: kick, snare, hihat-closed,
// hihat-open, clap, tom, rimshot, crash — model picks the
// shape (clap bursts, hat/crash highpassed noise), params
// shape it.
// OFF/choke cut it; there is no sustain to release.
export function createDrumVoice(ctx, synth, opts = {}) {
  const time = opts.time !== undefined ? opts.time : ctx.currentTime;
  const midiNote = opts.midiNote !== undefined ? opts.midiNote : 48;
  const velocity = opts.velocity !== undefined ? opts.velocity : 1;
  const pan = opts.pan !== undefined ? opts.pan : 0;
  const params = { ...synth.params, ...(opts.paramOverrides || {}) };
  const settings = synth.settings || {};
  const model = settings.model || 'kick';
  // transpose from C-4, plus any meta-layer detune
  const ratio = Math.pow(2,
    ((midiNote - 48) + (opts.detuneCents || 0) / 100) / 12);

  const driveNode = ctx.createWaveShaper();
  driveNode.curve = driveCurve(params.drive);
  const gain = ctx.createGain();
  // body decay + snap punch, mirroring the advanced bake:
  // peak velocity*(1+snap), exponential fall at bodyDecay rate.
  const peak = Math.max(0.0001, velocity * (1 + params.snap));
  gain.gain.setValueAtTime(peak, time);
  gain.gain.setTargetAtTime(0.0001, time,
    1 / Math.max(0.5, params.bodyDecay));

  let panner = null;
  if (ctx.createStereoPanner) {
    panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), time);
  }
  driveNode.connect(gain);
  if (panner) { gain.connect(panner); panner.connect(opts.destination); }
  else gain.connect(opts.destination);

  const sources = [];
  const oscs = [];

  // tone component
  const toneGain = ctx.createGain();
  toneGain.gain.setValueAtTime(Math.max(0.0001, params.toneMix), time);
  toneGain.gain.setTargetAtTime(0.0001, time,
    1 / Math.max(0.5, params.toneDecay));
  toneGain.connect(driveNode);
  if (params.toneMix > 0.001) {
    if (settings.toneWave === 'metallic') {
      const scale = ratio * (params.basePitch / 200);
      for (const f of METALLIC_FREQS) {
        const osc = ctx.createOscillator();
        osc.type = 'square';
        osc.frequency.setValueAtTime(Math.max(20, f * scale), time);
        const g = ctx.createGain();
        g.gain.setValueAtTime(1 / METALLIC_FREQS.length, time);
        osc.connect(g); g.connect(toneGain);
        osc.start(time);
        oscs.push(osc); sources.push(osc);
      }
    } else {
      const osc = ctx.createOscillator();
      osc.type = OSC_TYPES[settings.toneWave] || 'sine';
      const startF = Math.max(20, params.startPitch * ratio);
      const baseF = Math.max(20, params.basePitch * ratio);
      osc.frequency.setValueAtTime(startF, time);
      // pitch envelope: exponential fall start -> base at
      // pitchDecay rate (bake: base + (start-base)*exp(-t*rate))
      osc.frequency.setTargetAtTime(baseF, time,
        1 / Math.max(1, params.pitchDecay));
      if (settings.toneWave === 'fm') {
        const mod = ctx.createOscillator();
        mod.type = 'sine';
        mod.frequency.setValueAtTime(baseF * 1.5, time);
        const modGain = ctx.createGain();
        modGain.gain.setValueAtTime(baseF * 2, time);
        modGain.gain.setTargetAtTime(0.0001, time,
          1 / Math.max(0.5, params.toneDecay * 1.5));
        mod.connect(modGain);
        modGain.connect(osc.frequency);
        mod.start(time);
        oscs.push(mod); sources.push(mod);
      }
      osc.connect(toneGain);
      osc.start(time);
      oscs.push(osc); sources.push(osc);
    }
  }

  // noise component
  const noiseFilter = ctx.createBiquadFilter();
  noiseFilter.type = { lp: 'lowpass', bp: 'bandpass', hp: 'highpass' }
    [settings.noiseFilterType] || 'bandpass';
  noiseFilter.frequency.setValueAtTime(
    Math.max(40, Math.min(18000, params.noiseCutoff * ratio)), time);
  noiseFilter.Q.setValueAtTime(params.noiseReso, time);
  const noiseGain = ctx.createGain();
  noiseGain.connect(driveNode);
  noiseFilter.connect(noiseGain);
  if (model === 'clap') {
    // multi-burst: three micro hits then the tail (bake shape)
    const lvl = Math.max(0.0001, params.noiseMix);
    noiseGain.gain.setValueAtTime(lvl, time);
    noiseGain.gain.setTargetAtTime(0.0001, time, 1 / 120);
    noiseGain.gain.setValueAtTime(lvl, time + 0.012);
    noiseGain.gain.setTargetAtTime(0.0001, time + 0.012, 1 / 110);
    noiseGain.gain.setValueAtTime(lvl, time + 0.024);
    noiseGain.gain.setTargetAtTime(0.0001, time + 0.024, 1 / 90);
    noiseGain.gain.setValueAtTime(lvl, time + 0.036);
    noiseGain.gain.setTargetAtTime(0.0001, time + 0.036,
      1 / Math.max(0.5, params.noiseDecay));
  } else {
    noiseGain.gain.setValueAtTime(
      Math.max(0.0001, params.noiseMix), time);
    noiseGain.gain.setTargetAtTime(0.0001, time,
      1 / Math.max(0.5, params.noiseDecay));
  }
  if (params.noiseMix > 0.001 && ctx.createBufferSource) {
    try {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer(ctx);
      src.loop = true;
      src.connect(noiseFilter);
      src.start(time, Math.random() * 0.5);
      sources.push(src);
    } catch (e) { /* no buffer support: tone+click still play */ }
  }

  // click transient: short highpassed noise burst
  const clickGain = ctx.createGain();
  clickGain.gain.setValueAtTime(
    Math.max(0.0001, params.clickLevel), time);
  clickGain.gain.setTargetAtTime(0.0001, time, 1 / 140);
  clickGain.connect(driveNode);
  if (params.clickLevel > 0.001 && ctx.createBufferSource) {
    try {
      const clickFilter = ctx.createBiquadFilter();
      clickFilter.type = 'highpass';
      clickFilter.frequency.setValueAtTime(1500, time);
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer(ctx);
      src.loop = true;
      src.connect(clickFilter);
      clickFilter.connect(clickGain);
      src.start(time, Math.random() * 0.5);
      sources.push(src);
    } catch (e) { /* as above */ }
  }

  // longest audible tail bounds the voice lifetime
  const tail = Math.min(4, Math.max(0.1,
    7 / Math.max(0.5, Math.min(params.toneDecay,
      params.noiseDecay, params.bodyDecay))));
  const stopAt = time + tail;
  for (const s of sources) { try { s.stop(stopAt); } catch (e) {} }

  const voice = {
    isSynth: true,
    isDrum: true,
    engine: 'drum',
    model,
    src: sources[0] || gain, // audio.js compat: stop()/cut paths
    gain, panner, driveNode,
    filter: noiseFilter,
    toneGain, noiseGain, clickGain,
    oscs, sources,
    params, settings, midiNote, velocity,
    vol: velocity, sample: null, lfoNodes: [],
    rate: ratio, baseRate: ratio, stopTime: stopAt,
    released: false, isStopped: false,
    startedAt: time,
  };

  voice.applyParam = (paramId, normalized, atTime, slideSeconds = 0, ticks = 12) => {
    const def = paramById(paramId, 'drum');
    if (!def) return;
    const from = normalizeValue(def, voice.params[paramId]);
    const steps = slideSeconds > 0 ? Math.max(1, ticks) : 1;
    for (let s = 1; s <= steps; s++) {
      const n = from + (normalized - from) * (s / steps);
      const t = slideSeconds > 0
        ? atTime + slideSeconds * (s / steps) : atTime;
      applyDrumValue(voice, def, denormalizeValue(def, n), t);
    }
    voice.params[paramId] = denormalizeValue(def, normalized);
  };

  // one-shot: OFF/choke fade it out fast, no release tail
  voice.release = (atTime) => {
    if (voice.released) return;
    voice.released = true;
    try {
      gain.gain.cancelScheduledValues(atTime);
      gain.gain.setTargetAtTime(0.0001, atTime, 0.01);
    } catch (e) {}
    voice.stopTime = atTime + 0.05;
    for (const s of sources) { try { s.stop(atTime + 0.05); } catch (e) {} }
  };

  voice.cut = (atTime) => {
    voice.isStopped = true;
    try {
      gain.gain.cancelScheduledValues(atTime);
      gain.gain.setTargetAtTime(0.0001, atTime, 0.003);
    } catch (e) {}
    voice.stopTime = atTime + 0.02;
    for (const s of sources) { try { s.stop(atTime + 0.02); } catch (e) {} }
  };

  return voice;
}

function applyDrumValue(voice, def, value, t) {
  switch (def.id) {
    case 'noiseCutoff':
      voice.filter.frequency.setValueAtTime(
        Math.max(40, Math.min(18000, value)), t);
      break;
    case 'noiseReso':
      voice.filter.Q.setValueAtTime(value, t);
      break;
    case 'drive':
      voice.driveNode.curve = driveCurve(value);
      break;
    case 'toneMix':
      voice.toneGain.gain.setValueAtTime(Math.max(0.0001, value), t);
      break;
    case 'noiseMix':
      voice.noiseGain.gain.setValueAtTime(Math.max(0.0001, value), t);
      break;
    case 'clickLevel':
      voice.clickGain.gain.setValueAtTime(Math.max(0.0001, value), t);
      break;
    case 'toneDecay':
      // re-aim the decay: ringing tone falls at the new rate
      voice.toneGain.gain.setTargetAtTime(0.0001, t,
        1 / Math.max(0.5, value));
      break;
    case 'noiseDecay':
      voice.noiseGain.gain.setTargetAtTime(0.0001, t,
        1 / Math.max(0.5, value));
      break;
    case 'bodyDecay':
      voice.gain.gain.setTargetAtTime(0.0001, t,
        1 / Math.max(0.5, value));
      break;
    default:
      // basePitch/startPitch/pitchDecay/snap: stored on the
      // voice; shape the next hit via runtime state when the
      // command scope carries them there.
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
