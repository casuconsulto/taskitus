// test-instrument-schema.js — engine param descriptors are the
// single source; instrument-schema.json (published static) must
// equal them exactly, presets split params/settings, ranges
// sane, preset values inside ranges.
// usage: node tools/test-instrument-schema.js
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra === undefined ? '' : extra); }
}

async function main() {
  const S = await import(pathToFileURL(
    path.resolve(__dirname, '../js/instrument-schema.js')).href);

  // contract: committed json == descriptors, byte-shape exact
  const published = JSON.parse(fs.readFileSync(
    path.resolve(__dirname, '../instrument-schema.json'), 'utf8'));
  const built = S.buildInstrumentSchema();
  check('contract: instrument-schema.json == descriptors',
    JSON.stringify(published) === JSON.stringify(built),
    'rerun node tools/gen-instrument-schema.js');
  check('contract: schema id + six engines + meta',
    published.schema === 'trackist-instrument-schema/1' &&
    Object.keys(published.engines).sort().join() ===
      'additive,basic,drum,fm,sfxr,subtractive' &&
    published.meta.mapping_types.join() === 'kit,layer,split');

  check('live engines are subtractive + drum',
    published.engines.subtractive.live === true &&
    published.engines.drum.live === true &&
    ['additive', 'fm', 'basic', 'sfxr']
      .every((e) => published.engines[e].live === false));

  // descriptor sanity across all engines + meta
  let sane = true, saneWhy = '';
  const allParams = [
    ...Object.entries(published.engines)
      .flatMap(([e, d]) => d.params.map((p) => [e, p])),
    ...published.meta.params.map((p) => ['meta', p]),
  ];
  for (const [engine, p] of allParams) {
    const ok = p.id && p.label && p.min < p.max &&
      p.default >= p.min && p.default <= p.max &&
      ['log', 'linear'].includes(p.curve) &&
      (p.curve !== 'log' || p.min > 0) &&
      ['voice', 'instrument'].includes(p.scope) &&
      typeof p.unit === 'string';
    if (!ok) { sane = false; saneWhy = `${engine}.${p.id}`; }
  }
  check('descriptors: ranges/curves/defaults/scopes sane', sane, saneWhy);

  // ids unique per engine, paramOrder fits P/Q single hex digit
  let unique = true;
  for (const d of Object.values(published.engines)) {
    const ids = d.params.map((p) => p.id);
    if (new Set(ids).size !== ids.length) unique = false;
  }
  check('descriptors: param ids unique per engine', unique);
  check('live schemas fit P/Q hex index (<=16 params)',
    published.engines.subtractive.params.length <= 16 &&
    published.engines.drum.params.length <= 16 &&
    published.meta.params.length <= 16);

  // subtractive schema is the dec 13 prototype, untouched
  check('subtractive ids/order unchanged from prototype',
    published.engines.subtractive.params.map((p) => p.id).join() ===
    'cutoff,resonance,filterEnvAmt,filterDecay,drive,osc2Mix,' +
    'osc2Detune,subLevel,ampAttack,ampDecay,ampSustain,ampRelease');

  // presets: split, values in range, settings in enums
  let presetsOk = true, presetWhy = '';
  let presetCount = 0;
  for (const [engine, d] of Object.entries(published.engines)) {
    const byId = new Map(d.params.map((p) => [p.id, p]));
    for (const preset of d.presets) {
      presetCount++;
      if (!preset.id || !preset.name) { presetsOk = false; presetWhy = engine; }
      for (const [id, v] of Object.entries(preset.params)) {
        const def = byId.get(id);
        if (!def || v < def.min || v > def.max) {
          presetsOk = false; presetWhy = `${engine}/${preset.id}.${id}=${v}`;
        }
      }
      for (const [key, v] of Object.entries(preset.settings)) {
        if (!d.settings[key] || !d.settings[key].includes(v)) {
          presetsOk = false; presetWhy = `${engine}/${preset.id}.${key}=${v}`;
        }
      }
    }
  }
  check(`presets: ${presetCount} published, params in range, settings in enums`,
    presetsOk && presetCount >= 35, presetWhy);

  // drum preset translation: simple vocabulary gone, model is a
  // setting, decay/tone landed in live-vocabulary params
  const hat = S.findPreset('drum', 'closed-hat');
  check('drum preset: closed-hat model setting + decay/tone translated',
    hat.settings.model === 'hihat-closed' &&
    hat.params.toneDecay === 38 && hat.params.noiseDecay === 38 &&
    hat.params.noiseCutoff === 7500 &&
    !('decay' in hat.params) && !('tone' in hat.params),
    JSON.stringify(hat));
  // hats/crash are noise, not tone (oz ear, dec 23 2026):
  // presets + model defaults carry toneMix 0 / noiseMix 1,
  // noise character is white through a highpass.
  const openHat = S.findPreset('drum', 'open-hat');
  const crash = S.findPreset('drum', 'crash-cymbal');
  check('drum preset: hats/crash noise-dominant (toneMix 0, noiseMix 1)',
    hat.params.toneMix === 0 && hat.params.noiseMix === 1 &&
    openHat.params.toneMix === 0 && openHat.params.noiseMix === 1 &&
    openHat.params.noiseCutoff === 7200 &&
    crash.params.toneMix === 0 && crash.params.noiseMix === 1 &&
    crash.params.noiseCutoff === 5500,
    JSON.stringify({ hat: hat.params, openHat: openHat.params,
      crash: crash.params }));
  check('drum defaults: hat/crash models toneMix 0, white hp noise',
    ['hihat-closed', 'hihat-open', 'crash'].every((m) =>
      S.DRUM_MODEL_DEFAULTS[m].toneMix === 0 &&
      S.DRUM_MODEL_DEFAULTS[m].noiseMix === 1 &&
      S.drumModelSettings(m).noiseType === 'white' &&
      S.drumModelSettings(m).noiseFilterType === 'hp') &&
    S.DRUM_MODEL_DEFAULTS['hihat-closed'].noiseDecay === 35 &&
    S.DRUM_MODEL_DEFAULTS['hihat-open'].noiseDecay === 5);
  const tom = S.findPreset('drum', 'low-tom');
  check('drum preset: tom pitchDrop -> startPitch',
    tom.params.startPitch === 98 * 3.2 && !('pitchDrop' in tom.params),
    JSON.stringify(tom.params));
  const acid = S.findPreset('subtractive', 'acid-303');
  check('subtractive preset: osc types are settings, cutoff a param',
    acid.settings.osc1Type === 'saw' && acid.params.cutoff === 650);
  const organ = S.findPreset('additive', 'drawbar-organ');
  check('additive preset: partials -> h1..h8 params',
    organ.params.h1 === 1 && organ.params.h4 === 0.9 &&
    !('partials' in organ.params));
  const coin = S.findPreset('sfxr', 'coin');
  check('sfxr preset: waveType setting, p_* params',
    coin.settings.waveType === 0 && coin.params.p_arp_mod === 0.7);
  check('findPreset unknown id -> null',
    S.findPreset('drum', 'nope') === null &&
    S.findPreset('nope', '808-kick') === null);

  // clamp + validate helpers
  const c = S.clampEngineParams('subtractive',
    { cutoff: 99999, resonance: 2, bogus: 1, drive: 'x' });
  check('clamp: out-of-range clamped + reported, unknown named',
    c.params.cutoff === 12000 && c.params.resonance === 2 &&
    c.clamped.length === 1 && c.clamped[0].param === 'cutoff' &&
    c.clamped[0].given === 99999 &&
    c.unknown.sort().join() === 'bogus,drive');
  const v = S.validateEngineSettings('drum',
    { model: 'kick', toneWave: 'kazoo', nope: 1 });
  check('settings: enum validated, invalid + unknown named',
    v.settings.model === 'kick' && v.invalid.length === 1 &&
    v.invalid[0].setting === 'toneWave' && v.unknown.join() === 'nope');

  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
