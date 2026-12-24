// instrument-schema.js — single source of truth for instrument
// engine parameter descriptors (trackist project instruments,
// phase 1-1d). every synth-gen engine (drum, subtractive,
// additive, fm, basic, sfxr) plus meta parameters get typed
// descriptors: {id, label, min, max, curve, default, scope,
// unit} — the js/synth.js shape, extended to all engines.
// settings are the non-automatable structural choices (osc/wave
// types, drum model, filter type) as allowed-value enums.
//
// tools/gen-instrument-schema.js publishes these descriptors +
// presets as instrument-schema.json at the repo root (served
// static on the trackist host); the mcp validator and schema
// tool read that artifact, the converter reads these
// descriptors directly. no hand-copied param tables elsewhere:
// tools/test-instrument-schema.js asserts json == descriptors.
//
// preset params/settings split: numeric knobs are params,
// model/osc/wave/filter types are settings. drum presets in
// synth-gen speak the simple-model vocabulary (decay, tone,
// pitchDrop); the live drum schema speaks the advanced-drum
// vocabulary (toneDecay/noiseDecay/bodyDecay, noiseCutoff,
// startPitch), so drum preset conversion translates — decay
// sets all three decay rates, tone is the noise cutoff,
// pitchDrop sets startPitch = basePitch * (1 + pitchDrop).
// makeSynthData (js/synth.js) accepts the same aliases in
// authored params.
import { SYNTH_PRESETS } from './synth-gen.js';

export const LIVE_ENGINES = ['subtractive', 'drum'];
export const ENGINE_NAMES =
  ['drum', 'subtractive', 'additive', 'fm', 'basic', 'sfxr'];

const P = (id, label, min, max, curve, def, scope, unit) =>
  ({ id, label, min, max, curve, default: def, scope, unit });

// subtractive: the original live schema (oz dec 13), unchanged
// ids/order/ranges — P/Q command indices in existing songs
// resolve through stored paramOrder, and this order is what
// new instruments store.
const SUBTRACTIVE_PARAMS = [
  P('cutoff', 'cutoff', 40, 12000, 'log', 1800, 'voice', 'hz'),
  P('resonance', 'resonance', 0.5, 20, 'log', 3, 'voice', 'q'),
  P('filterEnvAmt', 'filter env', -1, 1, 'linear', 0.6, 'voice', ''),
  P('filterDecay', 'filter decay', 0.01, 4, 'log', 0.6, 'voice', 's'),
  P('drive', 'drive', 1, 4, 'linear', 1, 'instrument', 'x'),
  P('osc2Mix', 'osc2 mix', 0, 1, 'linear', 0.5, 'instrument', ''),
  P('osc2Detune', 'osc2 detune', -50, 50, 'linear', 12, 'instrument', 'cents'),
  P('subLevel', 'sub level', 0, 1, 'linear', 0.2, 'instrument', ''),
  P('ampAttack', 'amp attack', 0.001, 2, 'log', 0.01, 'voice', 's'),
  P('ampDecay', 'amp decay', 0.01, 4, 'log', 0.5, 'voice', 's'),
  P('ampSustain', 'amp sustain', 0, 1, 'linear', 0.7, 'voice', ''),
  P('ampRelease', 'amp release', 0.01, 4, 'log', 0.3, 'voice', 's'),
];

// drum: advanced-drum vocabulary from synth-gen. decay rates
// are exponential rates (amp *= exp(-t * rate)), matching the
// bake. one instrument = one drum voice; settings.model picks
// the voice shape, params shape it.
const DRUM_PARAMS = [
  P('basePitch', 'base pitch', 20, 2000, 'log', 48, 'voice', 'hz'),
  P('startPitch', 'start pitch', 20, 4000, 'log', 180, 'voice', 'hz'),
  P('pitchDecay', 'pitch decay', 1, 200, 'log', 28, 'voice', '/s'),
  P('toneDecay', 'tone decay', 0.5, 120, 'log', 4, 'voice', '/s'),
  P('toneMix', 'tone mix', 0, 1, 'linear', 0.8, 'voice', ''),
  P('noiseCutoff', 'noise cutoff', 100, 16000, 'log', 3200, 'voice', 'hz'),
  P('noiseReso', 'noise reso', 0.5, 20, 'log', 1.5, 'voice', 'q'),
  P('noiseDecay', 'noise decay', 0.5, 160, 'log', 14, 'voice', '/s'),
  P('noiseMix', 'noise mix', 0, 1, 'linear', 0.5, 'voice', ''),
  P('clickLevel', 'click', 0, 1, 'linear', 0.4, 'voice', ''),
  P('snap', 'snap', 0, 1, 'linear', 0.5, 'voice', ''),
  P('drive', 'drive', 1, 4, 'linear', 1.3, 'instrument', 'x'),
  P('bodyDecay', 'body decay', 0.5, 120, 'log', 3.5, 'voice', '/s'),
];

export const DRUM_MODELS = ['kick', 'snare', 'hihat-closed',
  'hihat-open', 'clap', 'tom', 'rimshot', 'crash'];

// per-model param defaults, from the synth-gen model code:
// a bare {engine:'drum', settings:{model:'snare'}} sounds like
// a snare before any param is authored. explicit params and
// preset params win over these; schema defaults fill the rest.
export const DRUM_MODEL_DEFAULTS = {
  kick: { basePitch: 48, startRatio: 3.75, pitchDecay: 25,
    toneDecay: 3.5, toneMix: 0.9, noiseMix: 0.1, clickLevel: 0.6,
    bodyDecay: 3.5 },
  snare: { basePitch: 190, startRatio: 1.4, pitchDecay: 22,
    toneDecay: 18, toneMix: 0.65, noiseCutoff: 2800,
    noiseDecay: 12, noiseMix: 0.9, clickLevel: 0.3, bodyDecay: 12 },
  // hats/crash are noise, not tone (oz ear, dec 23 2026):
  // toneMix 0 by default, highpassed white noise carries the
  // whole voice. toneWave stays metallic so dialing toneMix
  // up by hand still gets the cluster character.
  'hihat-closed': { basePitch: 200, startRatio: 1, toneDecay: 35,
    toneMix: 0, noiseCutoff: 7500, noiseDecay: 35, noiseMix: 1,
    clickLevel: 0.1, bodyDecay: 35 },
  'hihat-open': { basePitch: 200, startRatio: 1, toneDecay: 5,
    toneMix: 0, noiseCutoff: 7500, noiseDecay: 5, noiseMix: 1,
    clickLevel: 0.1, bodyDecay: 5 },
  clap: { basePitch: 200, startRatio: 1, toneDecay: 8, toneMix: 0,
    noiseCutoff: 1400, noiseDecay: 8, noiseMix: 1, clickLevel: 0.2,
    bodyDecay: 8 },
  tom: { basePitch: 110, startRatio: 3, pitchDecay: 20,
    toneDecay: 5, toneMix: 0.9, noiseMix: 0.1, clickLevel: 0.2,
    bodyDecay: 5 },
  rimshot: { basePitch: 1650, startRatio: 1, toneDecay: 45,
    toneMix: 0.9, noiseDecay: 60, noiseMix: 0.2, clickLevel: 0.4,
    bodyDecay: 45 },
  crash: { basePitch: 200, startRatio: 1, toneDecay: 2,
    toneMix: 0, noiseCutoff: 5500, noiseDecay: 2, noiseMix: 1,
    clickLevel: 0.1, bodyDecay: 2 },
};

const ADDITIVE_PARAMS = [
  P('h1', 'partial 1', 0, 1, 'linear', 1, 'voice', ''),
  P('h2', 'partial 2', 0, 1, 'linear', 0.5, 'voice', ''),
  P('h3', 'partial 3', 0, 1, 'linear', 0.25, 'voice', ''),
  P('h4', 'partial 4', 0, 1, 'linear', 0.15, 'voice', ''),
  P('h5', 'partial 5', 0, 1, 'linear', 0.1, 'voice', ''),
  P('h6', 'partial 6', 0, 1, 'linear', 0.05, 'voice', ''),
  P('h7', 'partial 7', 0, 1, 'linear', 0.02, 'voice', ''),
  P('h8', 'partial 8', 0, 1, 'linear', 0.01, 'voice', ''),
  P('inharmonicity', 'inharmonicity', 0, 1, 'linear', 0, 'voice', ''),
  P('damping', 'damping', 0, 1, 'linear', 0.25, 'voice', ''),
  P('decay', 'decay', 0.05, 4, 'log', 1.2, 'voice', 's'),
  P('sustain', 'sustain', 0, 1, 'linear', 0.4, 'voice', ''),
];

const FM_PARAMS = [
  P('ratio', 'mod ratio', 0.25, 16, 'log', 1, 'voice', 'x'),
  P('modIndex', 'mod index', 0, 12, 'linear', 3.5, 'voice', ''),
  P('modDecay', 'mod decay', 0.01, 4, 'log', 0.8, 'voice', 's'),
  P('feedback', 'feedback', 0, 1, 'linear', 0, 'voice', ''),
  P('ampAttack', 'amp attack', 0.001, 2, 'log', 0.005, 'voice', 's'),
  P('ampDecay', 'amp decay', 0.01, 4, 'log', 0.8, 'voice', 's'),
  P('ampSustain', 'amp sustain', 0, 1, 'linear', 0.3, 'voice', ''),
];

const BASIC_PARAMS = [
  P('pulseWidth', 'pulse width', 0.05, 0.95, 'linear', 0.5, 'voice', ''),
  P('pitchModSt', 'pitch mod', -36, 36, 'linear', 0, 'voice', 'st'),
  P('pitchModSpeed', 'pitch mod speed', 1, 100, 'log', 20, 'voice', '/s'),
  P('ampAttack', 'amp attack', 0.001, 2, 'log', 0.005, 'voice', 's'),
  P('ampDecay', 'amp decay', 0.01, 4, 'log', 0.6, 'voice', 's'),
  P('ampSustain', 'amp sustain', 0, 1, 'linear', 0.5, 'voice', ''),
];

// sfxr params are the classic jsfxr 0..1-ish knobs, ids kept
// verbatim from synth-gen so authored values mean the same
// thing in the lab, the bake, and song json.
const SFXR_PARAMS = [
  P('p_base_freq', 'base freq', 0, 1, 'linear', 0.3, 'voice', ''),
  P('p_freq_limit', 'freq limit', 0, 1, 'linear', 0, 'voice', ''),
  P('p_freq_ramp', 'freq ramp', -1, 1, 'linear', 0, 'voice', ''),
  P('p_freq_dramp', 'freq dramp', -1, 1, 'linear', 0, 'voice', ''),
  P('p_duty', 'duty', 0, 1, 'linear', 0, 'voice', ''),
  P('p_duty_ramp', 'duty ramp', -1, 1, 'linear', 0, 'voice', ''),
  P('p_vib_strength', 'vib strength', 0, 1, 'linear', 0, 'voice', ''),
  P('p_vib_speed', 'vib speed', 0, 1, 'linear', 0, 'voice', ''),
  P('p_env_attack', 'env attack', 0, 1, 'linear', 0, 'voice', ''),
  P('p_env_sustain', 'env sustain', 0, 1, 'linear', 0.25, 'voice', ''),
  P('p_env_decay', 'env decay', 0, 1, 'linear', 0.35, 'voice', ''),
  P('p_env_punch', 'env punch', 0, 1, 'linear', 0, 'voice', ''),
  P('p_lpf_resonance', 'lpf resonance', 0, 1, 'linear', 0, 'voice', ''),
  P('p_lpf_freq', 'lpf freq', 0, 1, 'linear', 1, 'voice', ''),
  P('p_lpf_ramp', 'lpf ramp', -1, 1, 'linear', 0, 'voice', ''),
  P('p_hpf_freq', 'hpf freq', 0, 1, 'linear', 0, 'voice', ''),
  P('p_hpf_ramp', 'hpf ramp', -1, 1, 'linear', 0, 'voice', ''),
  P('p_pha_offset', 'pha offset', -1, 1, 'linear', 0, 'voice', ''),
  P('p_pha_ramp', 'pha ramp', -1, 1, 'linear', 0, 'voice', ''),
  P('p_repeat_speed', 'repeat speed', 0, 1, 'linear', 0, 'voice', ''),
  P('p_arp_speed', 'arp speed', 0, 1, 'linear', 0, 'voice', ''),
  P('p_arp_mod', 'arp mod', -1, 1, 'linear', 0, 'voice', ''),
];

// meta parameters: P/Q-addressable like any engine's.
// velocityCurve 0.5 = linear; below = softer response to low
// velocities, above = harder. layerMix scales layer children.
export const META_PARAMS = [
  P('velocityCurve', 'velocity curve', 0, 1, 'linear', 0.5, 'instrument', ''),
  P('layerMix', 'layer mix', 0, 1, 'linear', 1, 'instrument', ''),
];
export const META_MAPPING_TYPES = ['kit', 'layer', 'split'];

const OSC_TYPES = ['saw', 'square', 'sine', 'triangle', 'pulse'];

export const ENGINE_DESCRIPTORS = {
  drum: {
    live: true,
    params: DRUM_PARAMS,
    settings: {
      model: DRUM_MODELS,
      toneWave: ['sine', 'triangle', 'square', 'saw', 'metallic', 'fm'],
      noiseType: ['white', 'pink', 'metallic'],
      noiseFilterType: ['lp', 'bp', 'hp'],
    },
  },
  subtractive: {
    live: true,
    params: SUBTRACTIVE_PARAMS,
    settings: {
      osc1Type: OSC_TYPES,
      osc2Type: OSC_TYPES,
      filterType: ['lp', 'hp', 'bp'],
      subOctave: [1, 2],
    },
  },
  additive: { live: false, params: ADDITIVE_PARAMS, settings: {} },
  fm: { live: false, params: FM_PARAMS, settings: {} },
  basic: {
    live: false,
    params: BASIC_PARAMS,
    settings: { wave: ['sine', 'saw', 'square', 'pulse', 'triangle', 'noise'] },
  },
  sfxr: {
    live: false,
    params: SFXR_PARAMS,
    // waveType keeps the synth-gen numeric ids:
    // 0 square, 1 saw, 2 sine, 3 noise, 4 triangle.
    settings: { waveType: [0, 1, 2, 3, 4] },
  },
};

// default setting values when a song/lab entry omits them.
// drum toneWave/noiseType/noiseFilterType derive from the
// model when omitted (see drumModelSettings).
export const SETTING_DEFAULTS = {
  drum: { model: 'kick' },
  subtractive: { osc1Type: 'saw', osc2Type: 'saw',
    filterType: 'lp', subOctave: 1 },
  additive: {},
  fm: {},
  basic: { wave: 'saw' },
  sfxr: { waveType: 0 },
};

export function drumModelSettings(model) {
  switch (model) {
    case 'hihat-closed': case 'hihat-open': case 'crash':
      // noise voice: white noise through a highpass, no
      // pitched cluster under it (toneMix defaults to 0 and
      // the noise itself is white, matching the bake).
      return { toneWave: 'metallic', noiseType: 'white',
        noiseFilterType: 'hp' };
    case 'snare': case 'clap':
      return { toneWave: 'sine', noiseType: 'white',
        noiseFilterType: 'bp' };
    default:
      return { toneWave: 'sine', noiseType: 'white',
        noiseFilterType: 'lp' };
  }
}

export function paramDescriptor(engine, id) {
  const desc = ENGINE_DESCRIPTORS[engine];
  if (!desc) return null;
  return desc.params.find((p) => p.id === id) || null;
}

// clamp authored params against descriptors. returns
// {params, clamped:[{param,given,clamped}], unknown:[ids]} —
// params holds only known numeric ids, clamped into range.
// missing params are NOT filled here; callers layer preset /
// model / schema defaults in their own order.
export function clampEngineParams(engine, authored = {}) {
  const desc = ENGINE_DESCRIPTORS[engine];
  const params = {};
  const clamped = [];
  const unknown = [];
  if (!desc) return { params, clamped, unknown: Object.keys(authored) };
  const byId = new Map(desc.params.map((p) => [p.id, p]));
  for (const [id, v] of Object.entries(authored || {})) {
    const def = byId.get(id);
    if (!def) { unknown.push(id); continue; }
    const n = Number(v);
    if (!Number.isFinite(n)) { unknown.push(id); continue; }
    const c = Math.max(def.min, Math.min(def.max, n));
    if (c !== n) clamped.push({ param: id, given: n, clamped: c });
    params[id] = c;
  }
  return { params, clamped, unknown };
}

// validate authored settings against enums. returns
// {settings, invalid:[{setting,given}], unknown:[keys]}.
export function validateEngineSettings(engine, authored = {}) {
  const desc = ENGINE_DESCRIPTORS[engine];
  const settings = {};
  const invalid = [];
  const unknown = [];
  if (!desc) return { settings, invalid, unknown: Object.keys(authored) };
  for (const [key, v] of Object.entries(authored || {})) {
    const allowed = desc.settings[key];
    if (!allowed) { unknown.push(key); continue; }
    if (!allowed.includes(v)) {
      invalid.push({ setting: key, given: v });
      continue;
    }
    settings[key] = v;
  }
  return { settings, invalid, unknown };
}

// ---- presets: params/settings split ----

// drum simple-model vocabulary -> live drum vocabulary.
export function translateDrumParams(raw = {}) {
  const out = { ...raw };
  if (out.decay !== undefined) {
    if (out.toneDecay === undefined) out.toneDecay = out.decay;
    if (out.noiseDecay === undefined) out.noiseDecay = out.decay;
    if (out.bodyDecay === undefined) out.bodyDecay = out.decay;
    delete out.decay;
  }
  if (out.tone !== undefined) {
    if (out.noiseCutoff === undefined) out.noiseCutoff = out.tone;
    delete out.tone;
  }
  if (out.pitchDrop !== undefined) {
    if (out.startPitch === undefined && out.basePitch !== undefined) {
      out.startPitch = out.basePitch * (1 + out.pitchDrop);
    }
    delete out.pitchDrop;
  }
  return out;
}

function splitPreset(engine, raw) {
  const desc = ENGINE_DESCRIPTORS[engine];
  let src = { ...raw };
  delete src.id;
  delete src.name;
  if (engine === 'drum') src = translateDrumParams(src);
  if (engine === 'subtractive' && src.osc2DetuneCents !== undefined) {
    // lab/bake name -> schema id
    if (src.osc2Detune === undefined) src.osc2Detune = src.osc2DetuneCents;
    delete src.osc2DetuneCents;
  }
  if (engine === 'additive' && Array.isArray(src.partials)) {
    src.partials.forEach((v, i) => { src[`h${i + 1}`] = v; });
    delete src.partials;
  }
  const params = {};
  const settings = {};
  const paramIds = new Set(desc.params.map((p) => p.id));
  for (const [key, v] of Object.entries(src)) {
    if (paramIds.has(key)) params[key] = v;
    else if (desc.settings[key]) settings[key] = v;
    // anything else (filterAttack, duration, ...) is a bake-only
    // knob with no schema id; it stays out of the published
    // preset rather than inventing a param for it.
  }
  return { id: raw.id, name: raw.name, params, settings };
}

// sfxr presets are randomized generators in synth-gen; the
// published preset is one fixed representative draw (midpoints
// of each generator's ranges) so a preset id means the same
// sound every load. the lab buttons keep randomizing.
const SFXR_PUBLISHED_PRESETS = [
  { id: 'coin', name: 'SFXR Coin', waveType: 0, p_base_freq: 0.5,
    p_duty: 0.3, p_env_sustain: 0.08, p_env_decay: 0.275,
    p_arp_speed: 0.575, p_arp_mod: 0.7 },
  { id: 'laser', name: 'SFXR Laser', waveType: 1, p_base_freq: 0.725,
    p_freq_limit: 0.15, p_freq_ramp: -0.475, p_duty: 0.25,
    p_env_sustain: 0.12, p_env_decay: 0.17 },
  { id: 'explosion', name: 'SFXR Explosion', waveType: 3,
    p_base_freq: 0.25, p_freq_ramp: 0, p_env_sustain: 0.195,
    p_env_punch: 0.6, p_env_decay: 0.525, p_lpf_freq: 0.7,
    p_lpf_ramp: -0.25 },
  { id: 'powerup', name: 'SFXR Powerup', waveType: 0,
    p_base_freq: 0.345, p_freq_ramp: 0.46, p_duty: 0.2,
    p_env_sustain: 0.255, p_env_decay: 0.225 },
  { id: 'hit', name: 'SFXR Hit', waveType: 3, p_base_freq: 0.6,
    p_freq_ramp: -0.5, p_duty: 0.1, p_env_sustain: 0.075,
    p_env_punch: 0.2, p_env_decay: 0.14 },
  { id: 'jump', name: 'SFXR Jump', waveType: 0, p_base_freq: 0.45,
    p_freq_ramp: 0.45, p_duty: 0.3, p_env_sustain: 0.15,
    p_env_decay: 0.225 },
  { id: 'blip', name: 'SFXR Blip', waveType: 0, p_base_freq: 0.525,
    p_duty: 0.2, p_env_sustain: 0.075, p_env_decay: 0.09 },
];

export function enginePresets(engine) {
  if (engine === 'sfxr') {
    return SFXR_PUBLISHED_PRESETS.map((p) => splitPreset('sfxr', p));
  }
  return (SYNTH_PRESETS[engine] || []).map((p) => splitPreset(engine, p));
}

export function findPreset(engine, presetId) {
  if (!presetId) return null;
  return enginePresets(engine).find((p) => p.id === presetId) || null;
}

// the published artifact shape (contracts): generated by
// tools/gen-instrument-schema.js into instrument-schema.json.
export function buildInstrumentSchema() {
  const engines = {};
  for (const name of ENGINE_NAMES) {
    const desc = ENGINE_DESCRIPTORS[name];
    engines[name] = {
      live: desc.live,
      params: desc.params.map((p) => ({ ...p })),
      settings: Object.fromEntries(
        Object.entries(desc.settings).map(([k, v]) => [k, [...v]])),
      presets: enginePresets(name),
    };
  }
  return {
    schema: 'trackist-instrument-schema/1',
    engines,
    meta: {
      params: META_PARAMS.map((p) => ({ ...p })),
      mapping_types: [...META_MAPPING_TYPES],
    },
    // sub-instrument pool (oz dec 23 2026): meta children are
    // pool members, not top-level instruments.
    pool: {
      song_field: 'instrumentPool',
      entry: 'full instrument definition (synth/sample/meta) ' +
        'with a stable string id; no instrument number, not in ' +
        'the main instrument list, cannot be written into ' +
        'pattern columns directly',
      reference: 'meta mapping pads/layers/zones child: ' +
        '"<pool-id>"; two metas may reference the same id ' +
        '(membership, not ownership); dangling ids are rejected',
      legacy: 'mapping child as a top-level index (and ' +
        'children:[indices]) is accepted and normalized into ' +
        'the pool on load',
      nesting: 'pool entries may themselves be meta, depth cap 4',
    },
  };
}
