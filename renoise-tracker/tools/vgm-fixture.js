// vgm-fixture.js — synthetic hand-built .vgm files for tests.
// no copyrighted music: a psg square + one fm channel, gd3 tag,
// loop point, optional dac data block / stream / unsupported chip.
const u32 = (a, o, v) => {
  a[o] = v & 255; a[o + 1] = (v >> 8) & 255;
  a[o + 2] = (v >> 16) & 255; a[o + 3] = (v >> 24) & 255;
};
const wait = (n) => [0x61, n & 255, (n >> 8) & 255];
const ym = (port, reg, val) => [port ? 0x53 : 0x52, reg, val];
const sn = (v) => [0x50, v];

function gd3(title, game, system, author) {
  const fields = [title, '', game, '', system, '', author, '',
    '2026-12-23', 'trackist tests', 'synthetic fixture'];
  const body = [];
  for (const f of fields) {
    for (const ch of f) { body.push(ch.charCodeAt(0), 0); }
    body.push(0, 0);
  }
  const out = new Uint8Array(12 + body.length);
  out.set([0x47, 0x64, 0x33, 0x20]); // "Gd3 "
  u32(out, 4, 0x100); u32(out, 8, body.length);
  out.set(body, 12);
  return out;
}

// fm channel 1: algorithm 7, only op4 audible (tl 0), others tl 127.
// register operator offsets are s1,s2,s3,s4 = +0,+8,+4,+12.
function fmNote(fnum, block) {
  const cmds = [];
  for (const off of [0, 8, 4, 12]) {
    cmds.push(...ym(0, 0x30 + off, 0x01)); // dt0 mul1
    cmds.push(...ym(0, 0x40 + off, off === 12 ? 0x00 : 0x7f)); // tl
    cmds.push(...ym(0, 0x50 + off, 0x1f)); // ks0 ar31
    cmds.push(...ym(0, 0x60 + off, 0x00)); // am0 d1r0
    cmds.push(...ym(0, 0x70 + off, 0x00)); // d2r0
    cmds.push(...ym(0, 0x80 + off, 0x0f)); // sl0 rr15
    cmds.push(...ym(0, 0x90 + off, 0x00)); // ssg-eg off
  }
  cmds.push(...ym(0, 0xb0, 0x07)); // fb0 alg7
  cmds.push(...ym(0, 0xb4, 0xc0)); // pan l+r
  cmds.push(...ym(0, 0xa4, (block << 3) | (fnum >> 8)));
  cmds.push(...ym(0, 0xa0, fnum & 255));
  cmds.push(...ym(0, 0x28, 0xf0)); // key on all ops ch1
  return cmds;
}
function snTone(period, att = 0) {
  return [...sn(0x80 | (period & 15)), ...sn((period >> 4) & 63),
    ...sn(0x90 | att), ...sn(0xbf), ...sn(0xdf), ...sn(0xff)];
}

export function buildVgm({ commands, loopAt = null, totalSamples,
  loopSamples = 0, snClock = 3579545, ymClock = 7670454,
  extraClocks = {}, tag = null }) {
  const headerSize = 0x100;
  const tagBytes = tag || gd3('synthetic genesis', 'fixture game',
    'sega genesis', 'trackist');
  const eof = headerSize + commands.length + tagBytes.length;
  const out = new Uint8Array(eof);
  out.set([0x56, 0x67, 0x6d, 0x20]); // "Vgm "
  u32(out, 0x04, eof - 4);
  u32(out, 0x08, 0x171); // version 1.71 bcd
  u32(out, 0x0c, snClock);
  u32(out, 0x14, headerSize + commands.length - 0x14); // gd3 offset
  u32(out, 0x18, totalSamples);
  if (loopAt !== null) u32(out, 0x1c, headerSize + loopAt - 0x1c);
  u32(out, 0x20, loopSamples);
  u32(out, 0x24, 60);
  out[0x28] = 0x09; out[0x29] = 0x00; // sn feedback 0x0009
  out[0x2a] = 16; // sn shift width
  u32(out, 0x2c, ymClock);
  u32(out, 0x34, headerSize - 0x34); // data offset
  for (const [off, clock] of Object.entries(extraClocks)) {
    u32(out, Number(off), clock);
  }
  out.set(commands, headerSize);
  out.set(tagBytes, headerSize + commands.length);
  return out;
}

export function mainFixture() {
  const intro = [...snTone(254), ...fmNote(541, 4), ...wait(22050)];
  const loop = [...snTone(190), ...ym(0, 0xa4, (4 << 3) | (723 >> 8)),
    ...ym(0, 0xa0, 723 & 255), ...wait(22050), 0x66];
  return buildVgm({
    commands: [...intro, ...loop], loopAt: intro.length,
    totalSamples: 44100, loopSamples: 22050,
  });
}

export function dacFixture() {
  // ym2612 dac via data block type 0 + 0x8n writes, plus an
  // unsupported ym2413 clock/write that must be named, not faked.
  const pcm = Array.from({ length: 512 },
    (_, i) => 128 + Math.round(100 * Math.sin(i / 8)));
  const block = [0x67, 0x66, 0x00, pcm.length & 255,
    (pcm.length >> 8) & 255, 0, 0, ...pcm];
  const cmds = [...block,
    0x51, 0x30, 0x00, // ym2413 write (unsupported chip)
    ...ym(1, 0xb6, 0xc0), // ch6 pan l+r (port1 ch3)
    ...ym(0, 0x2b, 0x80), // dac enable
    0xe0, 0, 0, 0, 0, // seek pcm bank 0
    ...Array.from({ length: 64 }, () => 0x8f), // dac write + wait15
    ...wait(44100 - 64 * 15), 0x66];
  return buildVgm({
    commands: cmds, totalSamples: 44100,
    extraClocks: { 0x10: 3579545 }, // ym2413 clock
    tag: gd3('dac fixture', 'fixture game', 'sega genesis', 'trackist'),
  });
}

export function streamFixture() {
  // dac stream control: stream 0 -> ym2612 (chip type 2) reg 0x2a,
  // data bank 0, step 1, 8000hz, start fast block 0 looped.
  const pcm = Array.from({ length: 256 },
    (_, i) => 128 + Math.round(110 * Math.sin(i / 4)));
  const block = [0x67, 0x66, 0x00, pcm.length & 255,
    (pcm.length >> 8) & 255, 0, 0, ...pcm];
  const cmds = [...block,
    ...ym(1, 0xb6, 0xc0), ...ym(0, 0x2b, 0x80),
    0x90, 0x00, 0x02, 0x00, 0x2a,
    0x91, 0x00, 0x00, 0x01, 0x00,
    0x92, 0x00, 0x40, 0x1f, 0x00, 0x00, // 8000 hz
    0x95, 0x00, 0x00, 0x00, 0x01, // start block 0, loop
    ...wait(22050), 0x94, 0x00, ...wait(100), 0x66];
  return buildVgm({
    commands: cmds, totalSamples: 22150,
    tag: gd3('stream fixture', 'fixture game', 'sega genesis',
      'trackist'),
  });
}

export function longFixture() {
  const intro = [...snTone(254), ...fmNote(541, 4), ...wait(44100),
    ...wait(44100)];
  const loop = [...snTone(190), ...wait(44100), ...wait(44100), 0x66];
  return buildVgm({
    commands: [...intro, ...loop], loopAt: intro.length,
    totalSamples: 176400, loopSamples: 88200,
  });
}
