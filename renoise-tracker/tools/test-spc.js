// synthetic spc engine tests: no copyrighted rom/music.
// run: node tools/test-spc.js
import { SpcEngine, decodeBrrBlock, parseSpcMetadata, isSpcBytes }
  from '../js/engines/spc-core.js';

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`ok ${name}`); }
  else { fail++; console.log(`FAIL ${name} ${extra}`); }
}
function hashPcm(pcm) {
  let h = 2166136261;
  for (const s of pcm) {
    const q = Math.round(s * 32767) & 0xffff;
    h ^= q & 0xff; h = Math.imul(h, 16777619);
    h ^= q >> 8; h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

// build a synthetic .spc: driver at $0200 sets up voice 0 with a
// looping brr square-ish block, then loops forever.
function makeSpc() {
  const buf = new Uint8Array(0x10200);
  const magic = 'SNES-SPC700 Sound File Data v0.30';
  for (let i = 0; i < magic.length; i++) buf[i] = magic.charCodeAt(i);
  buf[0x21] = 26; buf[0x22] = 26; buf[0x23] = 26; buf[0x24] = 30;
  buf[0x25] = 0x00; buf[0x26] = 0x02; // pc $0200
  buf[0x2b] = 0xef; // sp
  const put = (off, str) => {
    for (let i = 0; i < str.length; i++) buf[off + i] = str.charCodeAt(i);
  };
  put(0x2e, 'synthetic tone');
  put(0x4e, 'trackist test');
  put(0xa9, '010'); put(0xac, '01000');
  put(0xb1, 'tacitus');
  const ram = buf.subarray(0x100, 0x10100);
  // sample directory at $2000, entry 0 -> start/loop $2100
  ram[0x2000] = 0x00; ram[0x2001] = 0x21;
  ram[0x2002] = 0x00; ram[0x2003] = 0x21;
  // brr block: shift 12, filter 0, loop+end; nibbles +7/-8
  ram[0x2100] = 0xc3;
  for (let i = 0; i < 8; i++) ram[0x2101 + i] = 0x78;
  // driver: write dsp regs via $f2/$f3 pairs, then bra $
  const prog = [];
  const dsp = (reg, val) => {
    prog.push(0xe8, reg, 0xc4, 0xf2, 0xe8, val, 0xc4, 0xf3);
  };
  dsp(0x5d, 0x20); // dir
  dsp(0x00, 0x7f); dsp(0x01, 0x7f); // vol l/r
  dsp(0x02, 0x00); dsp(0x03, 0x10); // pitch $1000
  dsp(0x04, 0x00); // srcn
  dsp(0x05, 0x00); // adsr off
  dsp(0x07, 0x7f); // gain direct full
  dsp(0x0c, 0x7f); dsp(0x1c, 0x7f); // mvol
  dsp(0x6c, 0x20); // flg: echo write off
  dsp(0x4c, 0x01); // kon voice 0
  prog.push(0x2f, 0xfe); // bra $
  ram.set(prog, 0x0200);
  return buf;
}

const spc = makeSpc();
check('detect synthetic spc', isSpcBytes(spc));
check('reject truncated', !isSpcBytes(spc.subarray(0, 1000)));
const meta = parseSpcMetadata(spc);
check('metadata title/artist/duration',
  meta.title === 'synthetic tone' && meta.artist === 'tacitus' &&
  meta.durationSeconds === 10 && meta.fadeSeconds === 1,
  JSON.stringify(meta));

// brr vectors
{
  const ram = new Uint8Array(65536);
  ram[0x1000] = 0xc3;
  for (let i = 0; i < 8; i++) ram[0x1001 + i] = 0x78;
  const hist = [0, 0];
  const block = decodeBrrBlock(ram, 0x1000, hist);
  check('brr shift12 filter0 values',
    block.samples[0] === 28672 && block.samples[1] === -32768 &&
    block.end && block.loop,
    `${block.samples[0]} ${block.samples[1]}`);
  ram[0x1000] = 0xd0; // shift 13 sign-only
  const sign = decodeBrrBlock(ram, 0x1000, [0, 0]);
  check('brr shift13 sign-only',
    sign.samples[0] === 0 && sign.samples[1] === -4096,
    `${sign.samples[0]} ${sign.samples[1]}`);
  ram[0x1000] = 0x04; // shift0 filter1, nibble 7 -> residual 3
  for (let i = 0; i < 8; i++) ram[0x1001 + i] = 0x77;
  const f1 = decodeBrrBlock(ram, 0x1000, [0, 0]);
  check('brr filter1 prediction grows',
    f1.samples[15] > f1.samples[0] && f1.samples[0] === 6,
    `${f1.samples[0]} ${f1.samples[15]}`);
}

// cpu: arithmetic, addressing, branch, call/ret, timers, bit ops
{
  const e = new SpcEngine();
  e.load(spc);
  e.ram.fill(0, 0x0200, 0x0300);
  e.pc = 0x0200; e.a = 0; e.x = 0; e.y = 0; e.psw = 0x02;
  // mov a,#$10; clrc; adc a,#$22; mov $10,a; mov x,#3;
  // loop: dec x; bne loop; call sub; bra done; sub: inc a; ret
  const prog = [0xe8, 0x10, 0x60, 0x88, 0x22, 0xc4, 0x10,
    0xcd, 0x03, 0x1d, 0xd0, 0xfd, 0x3f, 0x11, 0x02, 0x2f, 0x02,
    0xbc, 0x6f, 0x00];
  e.ram.set(prog, 0x0200);
  for (let i = 0; i < 40 && e.pc !== 0x0213; i++) e.step();
  check('cpu adc/dp/loop/call/ret',
    e.a === 0x33 && e.ram[0x10] === 0x32 && e.x === 0,
    `a=${e.a.toString(16)} ram10=${e.ram[0x10].toString(16)} x=${e.x}`);
  // 16-bit + mul/div + bit ops
  e.pc = 0x0200; e.psw = 0x02;
  e.ram.set([0xe8, 0x06, 0x8d, 0x07, 0xcf, // a=6 y=7 mul -> ya=42
    0xcd, 0x05, 0x9e, // x=5 div -> a=8 y=2
    0x02, 0x20, // set1 $20.0
    0xaa, 0x20, 0x00, // mov1 c,$0020.0
    0x00], 0x0200);
  for (let i = 0; i < 10; i++) e.step();
  check('cpu mul/div/bit ops',
    e.a === 8 && e.y === 2 && e.ram[0x20] === 1 &&
    e.getFlag(0) === 1,
    `a=${e.a} y=${e.y} ram20=${e.ram[0x20]} c=${e.getFlag(0)}`);
  // timer 2 at 64khz: target 1, enable via control
  const t = new SpcEngine(); t.load(spc);
  t.write(0xfc, 1); t.write(0xf1, 0x04);
  t.tickTimers(16 * 4);
  check('timer2 counts', t.read(0xff) >= 3, `out seen`);
  check('timer out clears on read', t.read(0xff) === 0);
  // oz dec 21 one-tone bug: drivers rewrite $f1 control with the
  // same enable bits every main-loop pass (spc-590 does). only a
  // 0->1 enable edge resets a timer; rewriting 1 must not starve
  // timer output or the driver waits forever after one note.
  const rw = new SpcEngine(); rw.load(spc);
  rw.write(0xfa, 2); rw.write(0xf1, 0x01); // timer0 target 2
  for (let i = 0; i < 40; i++) { rw.tickTimers(128); rw.write(0xf1, 0x01); }
  check('timer control rewrite does not reset timer', rw.read(0xfd) > 0,
    `out=${rw.timers[0].out} count=${rw.timers[0].count}`);
}

// full render: nonzero, stereo, deterministic, voice mute works
{
  const e = new SpcEngine(); e.load(spc);
  const pcm = e.renderSeconds(0.5);
  let peak = 0, energy = 0;
  for (const s of pcm) { peak = Math.max(peak, Math.abs(s)); energy += s * s; }
  check('render nonzero', peak > 0.05 && energy > 0,
    `peak=${peak}`);
  const h1 = hashPcm(pcm);
  const e2 = new SpcEngine(); e2.load(spc);
  const h2 = hashPcm(e2.renderSeconds(0.5));
  check('render deterministic', h1 === h2, `${h1} ${h2}`);
  console.log(`synthetic render hash ${h1} peak ${peak.toFixed(3)}`);
  const e3 = new SpcEngine(); e3.load(spc);
  e3.setVoiceMuted(0, true);
  const muted = e3.renderSeconds(0.25);
  let mPeak = 0;
  for (const s of muted) mPeak = Math.max(mPeak, Math.abs(s));
  check('voice mute silences', mPeak < 0.001, `peak=${mPeak}`);
  check('endx set on looping end block',
    (e.dspRead(0x7c) & 1) === 1);
  check('envx full with direct gain',
    e.dspRead(0x08) >= 0x70, `envx=${e.dspRead(0x08)}`);
}

// adsr attack + release, gain modes, echo, noise, pitch mod
{
  const e = new SpcEngine(); e.load(spc);
  e.dspWrite(0x05, 0x8f); // adsr on, attack 15
  e.dspWrite(0x06, 0xe0); // sustain level 7 rate 0
  e.keyOn(1);
  e.renderSeconds(0.05);
  check('adsr attack reaches high env', e.voices[0].env > 0x700,
    `env=${e.voices[0].env}`);
  e.keyOff(1);
  const before = e.voices[0].env;
  e.renderSeconds(0.01);
  check('release falls', e.voices[0].env < before - 100,
    `${before} -> ${e.voices[0].env}`);
  // echo: enable send, identity fir, feedback, evol
  const echo = new SpcEngine(); echo.load(spc);
  echo.renderSeconds(0.05); // driver setup + kon
  echo.dspWrite(0x6d, 0x40); echo.dspWrite(0x7d, 0x01);
  echo.dspWrite(0x0f, 0x7f);
  for (let i = 1; i < 8; i++) echo.dspWrite(i * 16 + 0x0f, 0);
  echo.dspWrite(0x0d, 0x40); echo.dspWrite(0x2c, 0x7f);
  echo.dspWrite(0x3c, 0x7f); echo.dspWrite(0x4d, 0x01);
  echo.dspWrite(0x6c, 0x00);
  const ep = echo.renderSeconds(0.2);
  let ePeak = 0;
  for (const s of ep) ePeak = Math.max(ePeak, Math.abs(s));
  check('echo path renders nonzero', ePeak > 0.05, `peak=${ePeak}`);
  check('echo ring written in ram',
    echo.ram.subarray(0x4000, 0x4800).some((b) => b !== 0));
  // noise voice
  const noise = new SpcEngine(); noise.load(spc);
  noise.renderSeconds(0.02);
  noise.dspWrite(0x3d, 0x01); noise.dspWrite(0x6c, 0x3f);
  const np = noise.renderSeconds(0.1);
  let nPeak = 0;
  for (const s of np) nPeak = Math.max(nPeak, Math.abs(s));
  check('noise renders nonzero', nPeak > 0.01, `peak=${nPeak}`);
}

console.log(`spc tests: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
