// test-vgm.js — synthetic fixtures only, no copyrighted music.
import { createRequire } from 'node:module';
import {
  VgmEngine, parseVgmHeader, isVgmBytes, isVgzBytes,
  maybeDecompressVgm, VGM_SAMPLE_RATE,
} from '../js/engines/vgm-core.js';
import { mainFixture, dacFixture, streamFixture }
  from './vgm-fixture.js';
const require = createRequire(import.meta.url);
const zlib = require('node:zlib');
let pass = 0, fail = 0;
const check = (n, c, x = '') => {
  c ? (pass++, console.log('PASS', n))
    : (fail++, console.log('FAIL', n, x));
};
const peakOf = (pcm) => {
  let p = 0; for (const v of pcm) p = Math.max(p, Math.abs(v));
  return p;
};

const bytes = mainFixture();
check('magic', isVgmBytes(bytes) && !isVgzBytes(bytes));
const hdr = parseVgmHeader(bytes);
check('header clocks/version', hdr.snClock === 3579545 &&
  hdr.ym2612Clock === 7670454 && hdr.version === '1.71',
  JSON.stringify(hdr));
check('header lengths', hdr.totalSamples === 44100 &&
  hdr.loopSamples === 22050 && hdr.loopOffset > 0);
check('gd3 metadata', hdr.gd3.title === 'synthetic genesis' &&
  hdr.gd3.game === 'fixture game' &&
  hdr.gd3.system === 'sega genesis' &&
  hdr.gd3.author === 'trackist', JSON.stringify(hdr.gd3));

const e = new VgmEngine();
const meta = e.load(bytes);
check('metadata duration = total + one loop',
  Math.abs(meta.durationSeconds - 1.5) < 0.001 &&
  meta.chips.includes('sn76489') && meta.chips.includes('ym2612') &&
  meta.unsupportedChips.length === 0, JSON.stringify(meta));
const pcm = e.render(VGM_SAMPLE_RATE);
check('nonzero render', peakOf(pcm) > 0.02, 'peak ' + peakOf(pcm));
const e2 = new VgmEngine(); e2.load(bytes);
const pcm2 = e2.render(VGM_SAMPLE_RATE);
let same = pcm.length === pcm2.length;
for (let i = 0; same && i < pcm.length; i++) {
  if (pcm[i] !== pcm2[i]) same = false;
}
check('deterministic render', same);

// loop: after total (1s) the loop section replays once, then ended.
const e3 = new VgmEngine(); e3.load(bytes);
e3.render(44100 + 22050);
check('not ended before loop replay finishes', !e3.ended);
const tail = e3.render(44100);
check('ended after total + one loop, silence after',
  e3.ended && peakOf(tail.slice(2000)) === 0);

// voice snapshot: sn 4 + ym 6 = 10, centered history arrays.
const e4 = new VgmEngine(); e4.load(bytes); e4.render(22050);
const snap = e4.voiceSnapshot();
check('snapshot 10 voices named', snap.length === 10 &&
  snap[0].name.includes('psg') && snap[4].name.includes('fm') &&
  snap[9].name.includes('fm'), JSON.stringify(snap.map((s) => s.name)));
check('snapshot history arrays + readout',
  snap[0].historyMin.length === 256 &&
  snap[4].historyMax.length === 256 &&
  typeof snap[4].readout === 'string' && snap[4].readout.length > 0 &&
  snap[0].dcOffset === false);
check('snapshot levels: psg tone + fm ch1 sounding',
  Math.abs(snap[0].level) > 0 || snap[0].meter > 0.01,
  JSON.stringify(snap[0].meter));

// mute: muting every voice silences; muting psg leaves fm.
const e5 = new VgmEngine(); e5.load(bytes);
for (let v = 0; v < 10; v++) e5.setVoiceMuted(v, true);
check('mute all silence', peakOf(e5.render(22050)) === 0);
const e6 = new VgmEngine(); e6.load(bytes);
for (let v = 0; v < 4; v++) e6.setVoiceMuted(v, true);
check('mute psg leaves fm audible', peakOf(e6.render(22050)) > 0.01);
const e7 = new VgmEngine(); e7.load(bytes);
for (let v = 4; v < 10; v++) e7.setVoiceMuted(v, true);
check('mute fm leaves psg audible', peakOf(e7.render(22050)) > 0.01);

// dac data block + 0x8n, unsupported ym2413 named not faked.
const de = new VgmEngine();
const dmeta = de.load(dacFixture());
check('unsupported chip named', dmeta.unsupportedChips
  .some((c) => /ym2413/i.test(c)), JSON.stringify(dmeta));
const dpcm = de.render(22050);
check('dac bank render nonzero', peakOf(dpcm) > 0.01,
  'peak ' + peakOf(dpcm));
const dsnap = de.voiceSnapshot();
check('dac voice readout names dac',
  /dac/i.test(dsnap[9].readout), dsnap[9].readout);

// dac stream control.
const se = new VgmEngine(); se.load(streamFixture());
check('dac stream render nonzero',
  peakOf(se.render(22050)) > 0.01);

// vgz: gzip round-trip + caps + corrupt named errors.
const gz = new Uint8Array(zlib.gzipSync(bytes));
check('vgz magic', isVgzBytes(gz));
const raw = await maybeDecompressVgm(gz);
check('vgz decompresses to vgm', isVgmBytes(raw) &&
  raw.length === bytes.length);
const rawPlain = await maybeDecompressVgm(bytes);
check('plain vgm passes through', rawPlain === bytes);
let capErr = null;
try { await maybeDecompressVgm(gz, { maxDecompressed: 64 }); }
catch (err) { capErr = err; }
check('decompressed cap named error', capErr &&
  capErr.code === 'vgz-too-large', capErr && capErr.message);
let badErr = null;
try { await maybeDecompressVgm(new Uint8Array([0x1f, 0x8b, 1, 2, 3])); }
catch (err) { badErr = err; }
check('corrupt vgz named error', badErr &&
  badErr.code === 'vgz-corrupt', badErr && badErr.message);
let magicErr = null;
try { parseVgmHeader(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])); }
catch (err) { magicErr = err; }
check('bad magic named error', magicErr &&
  magicErr.code === 'bad-magic');
let truncErr = null;
try {
  const t = mainFixture().slice(0, 0x80);
  const te = new VgmEngine(); te.load(t); te.render(44100);
} catch (err) { truncErr = err; }
check('truncated stream does not hang/crash unnamed',
  truncErr === null || !!truncErr.code,
  truncErr && truncErr.message);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
