// test-gbs.js — clean-room gbs engine, synthetic fixtures only.
// usage: node tools/test-gbs.js
import { GbsEngine, parseGbsHeader, isGbsBytes, GBS_SAMPLE_RATE }
  from '../js/engines/gbs-core.js';

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra); }
}

import { mainFixture, buildGbs } from './gbs-fixture.js';
import { dcOffsetFor } from '../js/spc-stage.js';

const fixture = mainFixture();
check('detect gbs bytes', isGbsBytes(fixture));
const header = parseGbsHeader(fixture);
check('header metadata', header.title === 'synthetic quest' &&
  header.artist === 'tacitus' && header.songCount === 2 &&
  header.loadAddr === 0x4000);

const engine = new GbsEngine();
const meta = engine.load(fixture);
check('metadata + subsongs', meta.songCount === 2 &&
  meta.subsongs.length === 2 && meta.firstSong === 0 &&
  meta.durationSeconds === 0);
check('init received song 0', engine.read(0xc000) === 0);
check('bank switching reads page 2 marker',
  engine.read(0xc001) === 0x5a, String(engine.read(0xc001)));

const pcm1 = engine.render(GBS_SAMPLE_RATE);
let peak = 0, energy = 0;
for (const s of pcm1) {
  peak = Math.max(peak, Math.abs(s));
  energy += s * s;
}
check('render nonzero', peak > 0.01 && energy > 0.001,
  `peak=${peak} energy=${energy}`);
check('play called at vblank rate',
  engine.read(0xc002) > 50 && engine.read(0xc002) < 70,
  String(engine.read(0xc002)));

const snap = engine.voiceSnapshot();
check('voice snapshot 4 channels', snap.length === 4 &&
  snap[0].enabled && snap[2].enabled && snap[3].enabled &&
  snap[0].frequency === 512 && snap[2].frequency === 128,
  JSON.stringify(snap.map((v) => [v.enabled, v.frequency])));

// stage history window (oz dec 21 chunky viz): ~128ms at
// ~2khz decimation like spc, not 128 raw samples (2.9ms).
check('voice history is 256pt decimated window',
  snap.every((v) => v.waveform.length === 256) &&
  snap[0].waveform.some((x) => x !== 0),
  JSON.stringify(snap.map((v) => v.waveform.length)));

// waveform origin (oz dec 21): gb dac is unipolar, history
// carries min/max envelope + dcOffset flag; dc-removed
// envelope straddles the central axis, flat dc sits on it.
check('gbs voices flag dc offset + envelope present',
  snap.every((v) => v.dcOffset === true &&
    v.historyMin.length === 256 && v.historyMax.length === 256 &&
    [...v.historyMin].every((x, i) => x <= v.historyMax[i])));
{
  // unipolar pulse: buckets span +1 (digital 0) to ~-0.07
  // (volume 8); midpoint mean is the pedestal, removed
  // envelope must cross zero both ways, not pin to top.
  const mn = new Float32Array(256).fill(-0.07);
  const mx = new Float32Array(256).fill(1);
  const off = dcOffsetFor(mn, mx);
  check('unipolar pulse centers around axis',
    Math.abs(off - 0.465) < 0.01 &&
    mx[0] - off > 0.4 && mn[0] - off < -0.4,
    `off=${off}`);
  const flatMin = new Float32Array(256).fill(1);
  const flatMax = new Float32Array(256).fill(1);
  check('flat dc collapses to axis',
    Math.abs(1 - dcOffsetFor(flatMin, flatMax)) < 1e-9);
  // live voices: dc-removed envelope not all one side
  const v0 = snap[0];
  const lo = Math.min(...v0.historyMin);
  const hi = Math.max(...v0.historyMax);
  const liveOff = dcOffsetFor(v0.historyMin, v0.historyMax);
  check('live pulse envelope straddles axis',
    hi - liveOff > 0.05 && lo - liveOff < -0.05,
    `lo=${lo} hi=${hi} off=${liveOff}`);
}

// determinism
const e2 = new GbsEngine();
e2.load(fixture);
const pcm2 = e2.render(GBS_SAMPLE_RATE);
let hash1 = 0, hash2 = 0;
for (let i = 0; i < pcm1.length; i++) {
  hash1 = (hash1 * 31 + Math.round(pcm1[i] * 1e6)) >>> 0;
  hash2 = (hash2 * 31 + Math.round(pcm2[i] * 1e6)) >>> 0;
}
check('deterministic render', hash1 === hash2, `${hash1} ${hash2}`);

// subsong 1: different pulse2 period
const e3 = new GbsEngine();
e3.load(fixture, 1);
check('subsong 1 init + period', e3.read(0xc000) === 1 &&
  e3.voices[1].period === 0x600,
  String(e3.voices[1].period.toString(16)));

// mute all voices -> silence (after high-pass settles)
const e4 = new GbsEngine();
e4.load(fixture);
for (let v = 0; v < 4; v++) e4.setVoiceMuted(v, true);
e4.render(GBS_SAMPLE_RATE / 2);
const muted = e4.render(GBS_SAMPLE_RATE / 2);
let mutedPeak = 0;
for (const s of muted) mutedPeak = Math.max(mutedPeak, Math.abs(s));
check('voice mute silences', mutedPeak < 0.001, String(mutedPeak));

// timer-rate play calls: tac enable + 262144hz, tma 0 -> 1024hz
const timerFixture = buildGbs({
  tac: 0x05, tma: 0,
  code: {
    init: new Uint8Array([0x3e, 0x80, 0xe0, 0x26, 0xc9]),
    play: new Uint8Array([
      0xfa, 0x02, 0xc0, 0x3c, 0xea, 0x02, 0xc0, 0xc9]),
  },
});
const e5 = new GbsEngine();
e5.load(timerFixture);
check('timer play rate derived', Math.abs(e5.playRateHz - 1024) < 1,
  String(e5.playRateHz));
e5.render(Math.round(GBS_SAMPLE_RATE * 0.1));
check('timer play calls ~102 in 0.1s',
  e5.read(0xc002) > 90 && e5.read(0xc002) < 115,
  String(e5.read(0xc002)));

// corrupt inputs named errors
for (const [name, bytes, code] of [
  ['bad magic', new Uint8Array(0x80), 'not-gbs'],
  ['truncated', fixture.subarray(0, 0x70), 'gbs-truncated'],
]) {
  try {
    new GbsEngine().load(bytes);
    check(`corrupt ${name} rejected`, false, 'loaded');
  } catch (e) {
    check(`corrupt ${name} rejected`, e.code === code, e.code);
  }
}

// cpu budget: init infinite loop
const loopFixture = buildGbs({
  code: {
    init: new Uint8Array([0x18, 0xfe]), // jr -2
    play: new Uint8Array([0xc9]),
  },
});
try {
  new GbsEngine().load(loopFixture);
  check('infinite init budget', false, 'loaded');
} catch (e) {
  check('infinite init budget', e.code === 'gbs-cpu-budget', e.code);
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
