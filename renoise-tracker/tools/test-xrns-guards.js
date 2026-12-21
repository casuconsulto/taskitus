// Regression suite: xrns/zip/wav guards + the library-next
// DataView crash (oz, dec 21: next from an ORiON xm landed on
// xm-320 "orion keygens"; 64 library xm files threw the raw
// "Offset is outside the bounds of the DataView" alert, which
// also mislabels every format as .xrns).
// run: node tools/test-xrns-guards.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readZip, writeZip } from '../js/zip.js';
import { readXrns } from '../js/reader.js';
import { writeXrns } from '../js/writer.js';
import { importModule, formatLoadError } from '../js/interop/index.js';
import { parseXm } from '../js/interop/xm.js';
import { wavToPcm, detectAudioFormat, decodeSampleToBuffer } from '../js/interop/wav-helper.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`ok - ${name}`); }
  else { fail++; console.log(`FAIL - ${name} ${extra}`); }
}
async function throwsNamed(name, fn, re) {
  try { await fn(); check(name, false, '(did not throw)'); }
  catch (e) {
    check(name, re.test(e.message) && !/DataView|outside the bounds/.test(e.message),
      `(threw: ${e.constructor.name}: ${e.message})`);
  }
}
const noRaw = (e) => !/DataView|outside the bounds/.test(e.message);

// ---- wav builder ----
function makeWav({ format = 1, channels = 1, sampleRate = 44100, bits = 16,
                   frames = [[0], [16384], [-16384], [32767]], extraChunks = [],
                   dataSizeOverride = null, fmtSize = 16 } = {}) {
  const bytesPer = bits / 8;
  const data = [];
  for (const frame of frames) for (let c = 0; c < channels; c++) {
    const v = frame[Math.min(c, frame.length - 1)];
    if (format === 3 && bits === 32) {
      const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true); data.push(...b);
    } else if (bits === 8) data.push(v & 0xFF);
    else if (bits === 16) data.push(v & 0xFF, (v >> 8) & 0xFF);
    else if (bits === 24) data.push(v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF);
    else if (bits === 32) data.push(v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF, (v >> 24) & 0xFF);
  }
  const chunks = [];
  const chunk = (id, body, sizeOverride = null) => {
    const size = sizeOverride ?? body.length;
    const head = [...id].map(ch => ch.charCodeAt(0));
    head.push(size & 0xFF, (size >> 8) & 0xFF, (size >> 16) & 0xFF, (size >> 24) & 0xFF);
    const out = [...head, ...body];
    if (body.length % 2) out.push(0); // RIFF pad byte
    return out;
  };
  const fmt = new Uint8Array(Math.max(16, fmtSize));
  const fv = new DataView(fmt.buffer);
  fv.setUint16(0, format, true); fv.setUint16(2, channels, true);
  fv.setUint32(4, sampleRate, true);
  fv.setUint32(8, sampleRate * channels * bytesPer, true);
  fv.setUint16(12, channels * bytesPer, true); fv.setUint16(14, bits, true);
  chunks.push(...chunk('fmt ', [...fmt]));
  for (const [id, body] of extraChunks) chunks.push(...chunk(id, body));
  chunks.push(...chunk('data', data, dataSizeOverride));
  const riffSize = 4 + chunks.length;
  return new Uint8Array([
    0x52, 0x49, 0x46, 0x46, riffSize & 0xFF, (riffSize >> 8) & 0xFF,
    (riffSize >> 16) & 0xFF, (riffSize >> 24) & 0xFF,
    0x57, 0x41, 0x56, 0x45, ...chunks]);
}

// ---- demo.xrns: loads, FLAC sample is not wav garbage ----
const demoBytes = new Uint8Array(fs.readFileSync(path.join(DIR, 'demo.xrns')));
const demo = await readXrns(demoBytes);
check('demo.xrns loads (title/tracks/patterns)',
  demo.global.songName === 'I Understand Now' && demo.tracks.length === 3 && demo.patterns.length === 36);
const pad = demo.instruments[0].samples[0];
check('demo pad sample is the flac entry', /Juno12\.wav\)\.flac$/.test(pad.filePathInZip || ''));
check('detectAudioFormat(flac)', detectAudioFormat(pad.data) === 'flac');
check('detectAudioFormat(wav)', detectAudioFormat(makeWav()) === 'wav');
{
  const r = wavToPcm(pad.data);
  check('wavToPcm(flac) returns empty + named format, not noise',
    r.pcm16.length === 0 && r.format === 'flac' && !!r.error, JSON.stringify({ len: r.pcm16.length, format: r.format }));
}
check('demo has no spurious load warnings', (demo.loadWarnings || []).length === 0,
  JSON.stringify(demo.loadWarnings));

// FLAC goes to decodeAudioData; wav stays on the PCM path.
{
  const seen = [];
  const fakeCtx = {
    createBuffer: (ch, len, rate) => ({ numberOfChannels: ch, length: len, sampleRate: rate,
      getChannelData: () => new Float32Array(len) }),
    decodeAudioData: async (buf) => { seen.push(String.fromCharCode(...new Uint8Array(buf).slice(0, 4)));
      return { numberOfChannels: 1, length: 97831, sampleRate: 44100, duration: 97831 / 44100 }; },
  };
  const out = await decodeSampleToBuffer({ name: 'Juno12.wav', data: pad.data }, fakeCtx);
  check('flac sample decodes via decodeAudioData', seen[0] === 'fLaC' && out.sampleRate === 44100 && out.format === 'flac');
  const wavOut = await decodeSampleToBuffer({ name: 'x.wav', data: makeWav() }, fakeCtx);
  check('wav sample decodes via pcm path (no decodeAudioData)', seen.length === 1 && wavOut.format === 'wav');
  await throwsNamed('undecodable sample -> named unsupported error', () =>
    decodeSampleToBuffer({ name: 'mystery.bin', data: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]) },
      { createBuffer: fakeCtx.createBuffer, decodeAudioData: async () => { throw new Error('EncodingError'); } }),
    /mystery\.bin/);
}

// demo roundtrip preserves sample bytes + title
{
  const out = await writeXrns(demo);
  const again = await readXrns(out);
  const pad2 = again.instruments[0].samples[0];
  check('demo roundtrip: title + flac bytes identical',
    again.global.songName === 'I Understand Now' &&
    pad2.data.length === pad.data.length && pad2.data.every((b, i) => b === pad.data[i]));
}

// ---- wav guards ----
{
  const odd = makeWav({ extraChunks: [['LIST', [1, 2, 3]]] }); // odd size + pad
  const r = wavToPcm(odd);
  check('wav odd chunk padding: data still found', r.pcm16.length === 4 && r.pcm16[1] === 16384,
    JSON.stringify([...r.pcm16]));
  const huge = makeWav({ extraChunks: [] });
  const v = new DataView(huge.buffer); v.setUint32(40, 0xFFFFFFF0, true); // data size past EOF
  const r2 = wavToPcm(huge);
  check('wav data size past EOF clamps to file', r2.pcm16.length === 4 && !!r2.warning);
  const truncFmt = makeWav().slice(0, 30); // fmt chunk cut
  const r3 = wavToPcm(truncFmt);
  check('wav truncated fmt -> empty + error, no throw', r3.pcm16.length === 0 && !!r3.error);
  const noData = makeWav().slice(0, 36);
  check('wav no data chunk -> empty + error', wavToPcm(noData).pcm16.length === 0 && !!wavToPcm(noData).error);
  const w24 = wavToPcm(makeWav({ bits: 24, frames: [[0], [0x400000], [-0x400000]] }));
  check('wav 24-bit decodes', w24.pcm16.length === 3 && Math.abs(w24.pcm16[1] - 16384) <= 1 && Math.abs(w24.pcm16[2] + 16384) <= 1,
    JSON.stringify([...w24.pcm16]));
  const w32 = wavToPcm(makeWav({ bits: 32, frames: [[0], [0x40000000], [-0x40000000]] }));
  check('wav 32-bit int decodes', Math.abs(w32.pcm16[1] - 16384) <= 1, JSON.stringify([...w32.pcm16]));
  const wf = wavToPcm(makeWav({ format: 3, bits: 32, frames: [[0], [0.5], [-1]] }));
  check('wav float32 decodes', Math.abs(wf.pcm16[1] - 16384) <= 1 && wf.pcm16[2] === -32768,
    JSON.stringify([...wf.pcm16]));
  const st = wavToPcm(makeWav({ channels: 2, frames: [[16384, -16384], [8192, 8192]] }));
  check('wav stereo: frames + per-channel data',
    st.pcm16.length === 2 && st.channels === 2 && st.channelData?.length === 2 &&
    st.channelData[0][0] > 0.49 && st.channelData[1][0] < -0.49,
    JSON.stringify({ len: st.pcm16.length, ch: st.channels }));
  const mono = wavToPcm(makeWav());
  check('wav mono unchanged (exact pcm16)', [...mono.pcm16].join() === '0,16384,-16384,32767');
  check('wav empty/tiny input', wavToPcm(new Uint8Array(0)).pcm16.length === 0 &&
    wavToPcm(null).pcm16.length === 0);
}

// ---- zip guards ----
const songXml = (extra = '') => `<?xml version="1.0"?><RenoiseSong doc_version="37">
<GlobalSongData><SongName>T</SongName><Artist>A</Artist><BeatsPerMin>120</BeatsPerMin></GlobalSongData>
<Tracks><SequencerTrack><Name>Trk</Name></SequencerTrack></Tracks>
<Instruments><Instrument><Name>Inst</Name><Samples><Sample><Name>Smp</Name><FileName>s.wav</FileName></Sample></Samples></Instrument></Instruments>
<PatternSequence><SequenceEntries><SequenceEntry><Pattern>0</Pattern></SequenceEntry></SequenceEntries></PatternSequence>
<PatternPool><Patterns><Pattern><NumberOfLines>64</NumberOfLines><Tracks><PatternTrack><Lines/></PatternTrack></Tracks></Pattern></Patterns></PatternPool>
${extra}</RenoiseSong>`;
const wavBytes = makeWav();
async function xrnsZip(xml = songXml(), sample = wavBytes) {
  const files = { 'Song.xml': new TextEncoder().encode(xml) };
  if (sample) files['SampleData/Instrument00 (Inst)/Sample00 (Smp).wav'] = sample;
  return writeZip(files);
}
{
  const good = await xrnsZip();
  const song = await readXrns(good);
  check('synthetic xrns loads with sample', song.instruments[0].samples[0].data?.length === wavBytes.length);

  await throwsNamed('zip truncated (no eocd)', () => readZip(good.slice(0, good.length - 30)), /zip|archive|truncat/i);
  await throwsNamed('zip empty', () => readZip(new Uint8Array(0)), /zip|archive|empty/i);
  await throwsNamed('zip not a zip', () => readZip(new TextEncoder().encode('hello world, not a zip at all......')), /zip|archive/i);

  const eocdAt = good.length - 22;
  const badCd = new Uint8Array(good);
  new DataView(badCd.buffer).setUint32(eocdAt + 16, 0xFFFFFFF0, true);
  await throwsNamed('zip cd offset past EOF', () => readZip(badCd), /central directory|corrupt|truncat/i);

  const badCount = new Uint8Array(good);
  new DataView(badCount.buffer).setUint16(eocdAt + 10, 0xFFFE, true);
  await throwsNamed('zip entry count lies', () => readZip(badCount), /central directory|corrupt|truncat|entries/i);

  // central header: find signature, corrupt local-header offset / comp size
  let cdAt = -1;
  for (let i = good.length - 22; i >= 0; i--) {
    if (good[i] === 0x50 && good[i + 1] === 0x4B && good[i + 2] === 0x01 && good[i + 3] === 0x02) cdAt = i;
  }
  const badLocal = new Uint8Array(good);
  new DataView(badLocal.buffer).setUint32(cdAt + 42, 0xFFFFFFF0, true);
  await throwsNamed('zip local header offset past EOF', () => readZip(badLocal), /Song\.xml|local header|corrupt/i);

  const badComp = new Uint8Array(good);
  new DataView(badComp.buffer).setUint32(cdAt + 20, 0xFFFFFFF0, true);
  await throwsNamed('zip compressed size past EOF', () => readZip(badComp), /Song\.xml|corrupt|truncat|size/i);

  const badMethod = new Uint8Array(good);
  new DataView(badMethod.buffer).setUint16(cdAt + 10, 99, true);
  await throwsNamed('zip unsupported method named', () => readZip(badMethod), /method.*99|unsupported/i);
}

// ---- xrns recoverable vs corrupt ----
{
  const missing = await readXrns(await xrnsZip(songXml(), null));
  check('xrns missing sample entry: song loads + warning names sample',
    missing.global.songName === 'T' && (missing.loadWarnings || []).some(w => /Smp|sample/i.test(w)),
    JSON.stringify(missing.loadWarnings));
  check('xrns missing sample marked skipped', !!missing.instruments[0].samples[0].loadError);

  const corruptWav = new Uint8Array(wavBytes); corruptWav[12] = 0x58; // break fmt id
  const cw = await readXrns(await xrnsZip(songXml(), corruptWav));
  check('xrns corrupt wav sample: song loads + warning',
    cw.global.songName === 'T' && (cw.loadWarnings || []).length > 0, JSON.stringify(cw.loadWarnings));

  await throwsNamed('xrns missing Song.xml', async () =>
    readXrns(await writeZip({ 'readme.txt': new TextEncoder().encode('hi') })), /Song\.xml/);
  await throwsNamed('xrns bad xml (no root)', async () =>
    readXrns(await xrnsZip('this is not xml at all')), /Song\.xml|RenoiseSong|xml/i);
  await throwsNamed('xrns xml parsererror doc', async () =>
    readXrns(await xrnsZip('<parsererror>junk</parsererror>')), /Song\.xml|RenoiseSong|xml/i);

  const hugeLines = songXml().replace('<NumberOfLines>64</NumberOfLines>', '<NumberOfLines>99999999</NumberOfLines>');
  const hl = await readXrns(await xrnsZip(hugeLines));
  check('xrns huge NumberOfLines clamped', hl.patterns[0].numberOfLines <= 1024,
    String(hl.patterns[0].numberOfLines));
  const nanBpm = songXml().replace('<BeatsPerMin>120</BeatsPerMin>', '<BeatsPerMin>banana</BeatsPerMin>');
  const nb = await readXrns(await xrnsZip(nanBpm));
  check('xrns NaN bpm falls back finite', Number.isFinite(nb.global.bpm), String(nb.global.bpm));
}

// ---- xm: the actual crash class ----
function makeXm({ declaredInst = 3, writtenInst = 1, trailing = 2, sampleLen = 0 } = {}) {
  const header = new Uint8Array(336);
  header.set(new TextEncoder().encode('Extended Module: '), 0);
  header.set(new TextEncoder().encode('test'), 17);
  const hv = new DataView(header.buffer);
  hv.setUint32(60, 276, true); hv.setUint16(64, 1, true); hv.setUint16(68, 4, true);
  hv.setUint16(70, 1, true); hv.setUint16(72, declaredInst, true);
  hv.setUint16(76, 6, true); hv.setUint16(78, 125, true);
  const pat = new Uint8Array(9);
  new DataView(pat.buffer).setUint32(0, 9, true);
  new DataView(pat.buffer).setUint16(5, 64, true);
  const parts = [header, pat];
  for (let i = 0; i < writtenInst; i++) {
    if (sampleLen > 0) {
      const inst = new Uint8Array(263 + 40 + sampleLen);
      const iv = new DataView(inst.buffer);
      iv.setUint32(0, 263, true); iv.setUint16(27, 1, true); iv.setUint32(29, 40, true);
      iv.setUint32(263, sampleLen, true);
      parts.push(inst);
    } else {
      const inst = new Uint8Array(33);
      new DataView(inst.buffer).setUint32(0, 33, true);
      parts.push(inst);
    }
  }
  parts.push(new Uint8Array(trailing));
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total); let pos = 0;
  for (const p of parts) { out.set(p, pos); pos += p.length; }
  return out;
}
{
  // declared 3 instruments, 1 written, 2 trailing bytes (xm-320 shape)
  const song = parseXm(makeXm());
  check('xm trailing/missing instruments: loads, padded to declared count',
    song.instruments.length === 3, `got ${song.instruments.length}`);
  check('xm missing instruments warned', (song.loadWarnings || []).length > 0,
    JSON.stringify(song.loadWarnings));
  const truncSample = parseXm(makeXm({ declaredInst: 2, writtenInst: 1, sampleLen: 100000, trailing: 0 }));
  check('xm sample length past EOF: loads + warning, no raw throw',
    truncSample.instruments.length === 2 && (truncSample.loadWarnings || []).length > 0);
  await throwsNamed('xm tiny buffer', () => parseXm(new Uint8Array(10)), /xm|truncat|too small/i);
  await throwsNamed('xm header size past EOF', () => {
    const b = makeXm(); new DataView(b.buffer).setUint32(60, 0xFFFFFFF0, true); parseXm(b);
  }, /xm|header|truncat|corrupt/i);
}

// ---- importModule dispatch + error naming ----
{
  await throwsNamed('import empty file named', () => importModule(new Uint8Array(0), 'empty.xrns'), /empty\.xrns/);
  await throwsNamed('import .xrns that is not a zip', () =>
    importModule(new TextEncoder().encode('nope nope nope nope nope'), 'fake.xrns'), /fake\.xrns/);
  const msg = formatLoadError(new RangeError('Offset is outside the bounds of the DataView'), 'ORiON - GetRight 4.5 Kg.xm');
  check('formatLoadError sanitizes raw DataView + names file',
    /GetRight/.test(msg) && !/DataView|outside the bounds/.test(msg), msg);
  const msg2 = formatLoadError(new Error('Invalid .xrns file: Song.xml not found in archive'), 'song.xrns');
  check('formatLoadError keeps named error + file', /Song\.xml/.test(msg2) && /song\.xrns/.test(msg2), msg2);
}

// ---- next-context + whole library sweep (the oz repro) ----
{
  const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'chiptunes.json'), 'utf8'));
  const items = (manifest.items || manifest).filter(i => (i.format || '').toUpperCase() !== 'SPC');
  const idx319 = items.findIndex(i => i.id === 'xm-319');
  check('ALL context: xm-320 is sequential next after xm-319 (orion)',
    items[idx319 + 1]?.id === 'xm-320', items[idx319 + 1]?.id);
  check('ALL context: demo-xrns appended after library (shuffle/demo next only)',
    items.every(i => i.format !== 'xrns'));
  let ok = 0; const fails = [];
  for (const it of items) {
    const p = path.join(DIR, 'chiptunes', it.subpath || it.name);
    if (!fs.existsSync(p)) continue;
    try { await importModule(new Uint8Array(fs.readFileSync(p)), it.name); ok++; }
    catch (e) { fails.push(`${it.id} ${it.title}: ${e.message}`); }
  }
  check(`library sweep: all ${ok} non-spc modules load`, fails.length === 0, fails.slice(0, 5).join(' ;; '));
  const demoSong = await importModule(demoBytes, 'DemoSong - Sunjammer - I Understand Now.xrns');
  check('next into demo-xrns loads', demoSong.global.songName === 'I Understand Now');
}

// fuzz: truncations/corruptions never surface a raw DataView error
{
  let raw = 0, total = 0;
  const seeds = [demoBytes, makeXm({ declaredInst: 2, writtenInst: 1, sampleLen: 64 })];
  for (const seed of seeds) {
    for (let cut = 0; cut < seed.length; cut += Math.max(1, Math.floor(seed.length / 60))) {
      total++;
      try { await importModule(seed.slice(0, cut), 'fuzz.xrns'); }
      catch (e) { if (!noRaw(e)) raw++; }
    }
    for (let i = 0; i < 40; i++) {
      const m = new Uint8Array(seed);
      const at = Math.floor((i / 40) * m.length);
      m[at] ^= 0xFF; m[Math.min(m.length - 1, at + 3)] = 0xFF;
      total++;
      try { await importModule(m, 'fuzz.xrns'); }
      catch (e) { if (!noRaw(e)) raw++; }
    }
  }
  check(`fuzz truncations/corruptions: no raw DataView (${total} cases)`, raw === 0, `${raw} raw`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
