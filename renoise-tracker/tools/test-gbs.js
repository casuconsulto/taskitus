// test-gbs.js — clean-room gbs engine, synthetic fixtures only.
// usage: node tools/test-gbs.js
import { GbsEngine, parseGbsHeader, isGbsBytes, GBS_SAMPLE_RATE }
  from '../js/engines/gbs-core.js';

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra); }
}

function buildGbs({ songs = 2, first = 1, tac = 0, tma = 0,
  code, extraPages = 0 }) {
  const header = new Uint8Array(0x70);
  header.set([0x47, 0x42, 0x53, 1, songs, first]);
  const put16 = (o, v) => { header[o] = v & 0xff; header[o + 1] = v >> 8; };
  put16(6, 0x4000); // load
  put16(8, 0x4000); // init
  put16(10, 0x4000 + code.init.length); // play
  put16(12, 0xdfff); // stack
  header[14] = tma; header[15] = tac;
  const putStr = (o, s) => {
    for (let i = 0; i < Math.min(32, s.length); i++) {
      header[o + i] = s.charCodeAt(i);
    }
  };
  putStr(0x10, 'synthetic quest');
  putStr(0x30, 'tacitus');
  putStr(0x50, '2026 synthetic');
  const body = new Uint8Array(code.init.length + code.play.length +
    extraPages * 0x4000);
  body.set(code.init, 0);
  body.set(code.play, code.init.length);
  const out = new Uint8Array(0x70 + body.length);
  out.set(header); out.set(body, 0x70);
  return out;
}

// tiny assembler helpers
const ldA = (n) => [0x3e, n];
const ldhA = (n) => [0xe0, n];
const ret = [0xc9];

function mainFixture() {
  const init = [];
  const emit = (...bs) => init.push(...bs.flat());
  emit([0xea, 0x00, 0xc0]); // ld (c000),a  ; song index
  emit(ldA(0x80), ldhA(0x26)); // apu on
  emit(ldA(0x77), ldhA(0x24)); // nr50
  emit(ldA(0xff), ldhA(0x25)); // nr51 all both
  // wave ram ramp
  for (let i = 0; i < 16; i++) {
    emit(ldA((i << 4) | (15 - i)), ldhA(0x30 + i));
  }
  // pulse1: duty 50%, vol 12 decay slow, period 0x700 (~440hz)
  emit(ldA(0x00), ldhA(0x10));
  emit(ldA(0x80), ldhA(0x11));
  emit(ldA(0xc3), ldhA(0x12));
  emit(ldA(0x00), ldhA(0x13));
  emit(ldA(0x87), ldhA(0x14));
  // pulse2 period depends on song: read c000, cp 0
  emit([0xfa, 0x00, 0xc0, 0xfe, 0x00]);
  const jrPos = init.length;
  emit([0x28, 0x00]); // jr z,+n patched below
  emit(ldA(0x00), ldhA(0x18)); // song>0 low byte 00
  emit([0x18, 0x04]); // jr +4
  const song0 = init.length;
  emit(ldA(0x83), ldhA(0x18)); // song0 low byte 83
  init[jrPos + 1] = song0 - (jrPos + 2);
  emit(ldA(0x40), ldhA(0x16));
  emit(ldA(0xa2), ldhA(0x17));
  emit(ldA(0x86), ldhA(0x19));
  // wave: on, level 100%, period 0x600
  emit(ldA(0x80), ldhA(0x1a));
  emit(ldA(0x20), ldhA(0x1c));
  emit(ldA(0x00), ldhA(0x1d));
  emit(ldA(0x86), ldhA(0x1e));
  // noise
  emit(ldA(0x84), ldhA(0x21));
  emit(ldA(0x33), ldhA(0x22));
  emit(ldA(0x80), ldhA(0x23));
  // bank switch routine must live in ram: switching bank 1
  // changes the code under pc if it runs from rom bank 1.
  const bankRoutine = [
    0x3e, 0x02, 0xea, 0x00, 0x20, // ld a,2; ld (2000),a
    0xfa, 0x00, 0x40, // ld a,(4000) marker
    0xea, 0x01, 0xc0, // ld (c001),a
    0x3e, 0x01, 0xea, 0x00, 0x20, // restore page 1
    0xc9,
  ];
  bankRoutine.forEach((byte, i) => {
    emit(ldA(byte), [0xea, 0x00 + i, 0xc1]);
  });
  emit([0xcd, 0x00, 0xc1]); // call c100
  emit(ret);
  const play = [
    0xfa, 0x02, 0xc0, // ld a,(c002)
    0x3c, // inc a
    0xea, 0x02, 0xc0, // ld (c002),a
    0xc9,
  ];
  const bytes = buildGbs({
    code: { init: new Uint8Array(init), play: new Uint8Array(play) },
    extraPages: 1,
  });
  // page 2 marker: virtual 0x8000 -> file offset 0x70+0x4000
  bytes[0x70 + 0x4000] = 0x5a;
  return bytes;
}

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
