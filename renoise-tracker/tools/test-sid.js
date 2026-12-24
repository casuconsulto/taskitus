// test-sid.js — synthetic hand-assembled fixtures only,
// no copyrighted music.
import { SidEngine, parseSidHeader, isSidBytes }
  from '../js/engines/sid-core.js';
let pass = 0, fail = 0;
const check = (n, c, x = '') => { c ? (pass++, console.log('PASS', n))
  : (fail++, console.log('FAIL', n, x)); };

// program at $1000. init: A=song-1. voice1 saw, freq lo
// depends on song; adsr fast/sustain; volume 15; rts.
// play $1030: inc $02; rts.
function program() {
  const p = new Uint8Array(0x40);
  p.set([
    0x85, 0x02,                    // sta $02
    0xa9, 0x0f, 0x8d, 0x18, 0xd4,  // vol 15
    0xa5, 0x02, 0x0a, 0x0a, 0x0a, 0x0a, 0x18, 0x69, 0x40,
    0x8d, 0x00, 0xd4,              // freq lo
    0xa9, 0x11, 0x8d, 0x01, 0xd4,  // freq hi
    0xa9, 0x00, 0x8d, 0x05, 0xd4,  // attack/decay
    0xa9, 0xf0, 0x8d, 0x06, 0xd4,  // sustain/release
    0xa9, 0x21, 0x8d, 0x04, 0xd4,  // saw + gate
    0x60], 0);
  p.set([0xe6, 0x02, 0x60], 0x30);
  return p;
}
function makeSid({ version = 2, magic = 'PSID', songs = 2,
  startSong = 1, speed = 0, flags = 0x14, // pal + 6581
  load = 0x1000, init = 0x1000, play = 0x1030,
  prog = program(), extra = [] } = {}) {
  const dataOffset = version === 1 ? 0x76 : 0x7c;
  const h = new Uint8Array(dataOffset);
  const put = (o, s) => { for (let i = 0; i < s.length; i++)
    h[o + i] = s.charCodeAt(i); };
  const w = (o, v) => { h[o] = v >> 8; h[o + 1] = v & 255; };
  put(0, magic); w(4, version); w(6, dataOffset);
  w(8, load); w(10, init); w(12, play); w(14, songs);
  w(16, startSong);
  h[18] = speed >>> 24; h[19] = speed >>> 16;
  h[20] = speed >>> 8; h[21] = speed;
  put(22, 'synthetic sid'); put(54, 'tacitus');
  put(86, '2026 test');
  if (version >= 2) w(0x76, flags);
  const body = load === 0
    ? [0x00, 0x10, ...prog] : [...prog];
  return new Uint8Array([...h, ...body, ...extra]);
}

const bytes = makeSid();
check('magic', isSidBytes(bytes));
const hdr = parseSidHeader(bytes);
check('header v2', hdr.version === 2 && hdr.songs === 2 &&
  hdr.title === 'synthetic sid' && hdr.clock === 'pal' &&
  hdr.model === '6581' && hdr.loadAddress === 0x1000,
  JSON.stringify(hdr));
const e = new SidEngine(); const meta = e.load(bytes, 0);
check('metadata', meta.artist === 'tacitus' &&
  meta.subsongs.length === 2 && meta.startSong === 0);
const pcm = e.render(44100);
let peak = 0; for (const v of pcm) peak = Math.max(peak, Math.abs(v));
check('nonzero render', peak > 0.01, 'peak ' + peak);
const e2 = new SidEngine(); e2.load(bytes, 0);
const pcm2 = e2.render(44100);
check('deterministic', pcm.every((v, i) => v === pcm2[i]));
const e3 = new SidEngine(); e3.load(bytes, 1); e3.render(4410);
check('subsong freq differs',
  e3.snapshot()[0].readout !== e.snapshot()[0].readout,
  e3.snapshot()[0].readout + ' vs ' + e.snapshot()[0].readout);
e.setVoiceMuted(0, true);
check('mute silence',
  e.render(4410).every((v) => Math.abs(v) < 0.02));
check('snapshot 3 voices centered history',
  e.snapshot().length === 3 &&
  e.snapshot()[0].history.min.length === 256 &&
  !e.snapshot()[0].dcOffset);
// v1 header + load-address prefix
const v1 = makeSid({ version: 1, load: 0 });
check('v1 prefix load', parseSidHeader(v1).loadAddress === 0x1000 &&
  new SidEngine().load(v1, 0).title === 'synthetic sid');
// cia speed bit: play called ~60hz, counter $02 advances
const cia = new SidEngine(); cia.load(makeSid({ speed: 1 }), 0);
cia.render(44100);
check('cia play calls', cia.ram[2] > 40, String(cia.ram[2]));
// v3 second sid at $d420
const prog2 = new Uint8Array(0x60);
prog2.set(program());
prog2.set([0xa9, 0x0f, 0x8d, 0x38, 0xd4, // 2nd sid vol
  0xa9, 0x80, 0x8d, 0x20, 0xd4, 0xa9, 0x22, 0x8d, 0x21, 0xd4,
  0xa9, 0x00, 0x8d, 0x25, 0xd4, 0xa9, 0xf0, 0x8d, 0x26, 0xd4,
  0xa9, 0x41, 0x8d, 0x24, 0xd4, 0x60], 0x30); // pulse+gate, play=init tail
const multi = makeSid({ version: 3, play: 0x1030, prog: prog2 });
multi[0x7a] = 0x42;
const em = new SidEngine(); const mm = em.load(multi, 0);
check('multi-sid v3', mm.chips.length === 2 &&
  mm.chips[1].address === 0xd420 && em.snapshot().length === 6,
  JSON.stringify(mm.chips));
check('multi renders', em.render(22050).some((v) => v !== 0));
// rsid: play=0, init installs irq handler at $0314, enables
// vic raster irq, returns. handler bumps freq + ack + jmp $ea81.
const rprog = new Uint8Array(0x80);
rprog.set([
  0x78,                          // sei
  0xa9, 0x40, 0x8d, 0x14, 0x03,  // $0314 = $1040
  0xa9, 0x10, 0x8d, 0x15, 0x03,
  0xa9, 0x0f, 0x8d, 0x18, 0xd4,
  0xa9, 0x40, 0x8d, 0x00, 0xd4,
  0xa9, 0x11, 0x8d, 0x01, 0xd4,
  0xa9, 0x00, 0x8d, 0x05, 0xd4,
  0xa9, 0xf0, 0x8d, 0x06, 0xd4,
  0xa9, 0x21, 0x8d, 0x04, 0xd4,
  0xa9, 0x01, 0x8d, 0x1a, 0xd0,  // vic irq enable raster
  0xa9, 0x7f, 0x8d, 0x0d, 0xdc,  // cia1 irq off
  0x58, 0x60], 0);               // cli; rts
rprog.set([
  0xee, 0x00, 0xd4,              // inc $d400
  0xa9, 0xff, 0x8d, 0x19, 0xd0,  // ack vic irq
  0x4c, 0x81, 0xea], 0x40);      // jmp $ea81
const rsid = makeSid({ magic: 'RSID', load: 0, init: 0x1000,
  play: 0, speed: 0, prog: rprog });
const er = new SidEngine(); const mr = er.load(rsid, 0);
const rpcm = er.render(44100);
check('rsid irq playback', mr.rsid === true &&
  rpcm.some((v) => Math.abs(v) > 0.01) &&
  er.chips[0].regs[0] !== 0x40,
  'reg0=' + er.chips[0].regs[0]);
// illegal opcodes: lax $10 / sax $11 in init, no crash
const iprog = program();
iprog.set([0xa9, 0x5a, 0x85, 0x10, 0xa7, 0x10, 0x87, 0x11,
  0x60], 0x30);
const ei = new SidEngine();
ei.load(makeSid({ init: 0x1030, play: 0x1030, prog: iprog }), 0);
check('illegal lax/sax', ei.ram[0x11] === 0x5a,
  String(ei.ram[0x11]));
// mus + basic named rejects
let code = '';
try { new SidEngine().load(makeSid({ flags: 0x15 }), 0); }
catch (err) { code = err.code; }
check('mus named reject', code === 'mus-player', code);
code = '';
try { new SidEngine().load(makeSid({ magic: 'RSID', load: 0,
  init: 0, play: 0, flags: 0x16 }), 0); }
catch (err) { code = err.code; }
check('basic named reject', code === 'c64-basic', code);
// v5 embedded song lengths (bcd mm:ss + ms)
const v5 = makeSid({ version: 5, flags: 0x14 | 0x400,
  extra: [0x01, 0x23, 0x04, 0x56, 0x00, 0x30, 0x00, 0x00] });
const m5 = parseSidHeader(v5);
check('v5 embedded lengths',
  m5.subsongs[0].durationMs === 83456 &&
  m5.subsongs[1].durationMs === 30000,
  JSON.stringify(m5.subsongs));
// corrupt
code = '';
try { new SidEngine().load(new Uint8Array([1, 2, 3])); }
catch (err) { code = err.code; }
check('corrupt named error', code === 'bad-magic', code);
console.log(`\n${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
