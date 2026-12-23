// vgm-core.js — clean-room VGM/VGZ player engine core (subset).
// implemented from public documentation only: VGM specification
// v1.71 (vgmrips/smspower), GD3 tag spec, SN76489 + Game Gear
// stereo notes (smspower), YM2612 register references
// (plutiedev). no emulator source/tables copied; libvgm/libgme
// not used. deterministic, dom-free, worklet-ready.
//
// implemented chips: SN76489 psg (+gg stereo) and YM2612 fm
// (+dac, data-block pcm, dac streams) — the genesis pair.
// every other chip in the header is named in
// metadata.unsupportedChips and its writes are parsed/skipped,
// never faked. dual-chip instances likewise named/skipped.
export const VGM_SAMPLE_RATE = 44100;
const MAX_FILE = 64 * 1024 * 1024;
const MAX_DECOMPRESSED = 128 * 1024 * 1024;
const MAX_BANK = 64 * 1024 * 1024;

const err = (msg, code) => Object.assign(new Error(msg), { code });
export function isVgmBytes(b) {
  return !!b && b.length >= 4 && b[0] === 0x56 && b[1] === 0x67 &&
    b[2] === 0x6d && b[3] === 0x20; // "Vgm "
}
export function isVgzBytes(b) {
  return !!b && b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b;
}

// .vgz is gzip. decompress with hard caps on both sides; a
// zip-bomb-shaped file gets a named error, not an oom.
export async function maybeDecompressVgm(bytes, opts = {}) {
  const maxIn = opts.maxCompressed || MAX_FILE;
  const maxOut = opts.maxDecompressed || MAX_DECOMPRESSED;
  if (bytes.length > maxIn) {
    throw err(`vgm file too large (${bytes.length} bytes)`,
      'vgz-too-large');
  }
  if (!isVgzBytes(bytes)) return bytes;
  if (typeof DecompressionStream === 'undefined') {
    throw err('gzip decompression unavailable in this browser',
      'vgz-unsupported');
  }
  try {
    const stream = new Blob([bytes]).stream()
      .pipeThrough(new DecompressionStream('gzip'));
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxOut) {
        try { await reader.cancel(); } catch (e) {}
        throw err('vgz decompressed size exceeds cap',
          'vgz-too-large');
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    if (!isVgmBytes(out)) {
      throw err('vgz did not decompress to a vgm file',
        'vgz-corrupt');
    }
    return out;
  } catch (e) {
    if (e && (e.code === 'vgz-too-large' ||
        e.code === 'vgz-corrupt')) throw e;
    throw err(`corrupt vgz: ${e && e.message || e}`, 'vgz-corrupt');
  }
}

const u32 = (b, o) => (o + 4 <= b.length)
  ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) |
    (b[o + 3] << 24)) >>> 0 : 0;
const u16 = (b, o) => (o + 2 <= b.length)
  ? b[o] | (b[o + 1] << 8) : 0;

// header chip clocks in spec order (stream chip-type order).
const CHIP_CLOCKS = [
  [0x0c, 'sn76489'], [0x10, 'ym2413'], [0x2c, 'ym2612'],
  [0x30, 'ym2151'], [0x38, 'sega pcm'], [0x40, 'rf5c68'],
  [0x44, 'ym2203'], [0x48, 'ym2608'], [0x4c, 'ym2610'],
  [0x50, 'ym3812'], [0x54, 'ym3526'], [0x58, 'y8950'],
  [0x5c, 'ymf262'], [0x60, 'ymf278b'], [0x64, 'ymf271'],
  [0x68, 'ymz280b'], [0x6c, 'rf5c164'], [0x70, 'pwm'],
  [0x74, 'ay8910'], [0x80, 'gameboy dmg'], [0x84, 'nes apu'],
  [0x88, 'multipcm'], [0x8c, 'upd7759'], [0x90, 'okim6258'],
  [0x98, 'okim6295'], [0x9c, 'k051649'], [0xa0, 'k054539'],
  [0xa4, 'huc6280'], [0xa8, 'c140'], [0xac, 'k053260'],
  [0xb0, 'pokey'], [0xb4, 'qsound'], [0xb8, 'scsp'],
  [0xc0, 'wonderswan'], [0xc4, 'vsu'], [0xc8, 'saa1099'],
  [0xcc, 'es5503'], [0xd0, 'es5506'], [0xd8, 'x1-010'],
  [0xdc, 'c352'], [0xe0, 'ga20'],
];
const SUPPORTED = new Set(['sn76489', 'ym2612']);

function parseGd3(bytes, at) {
  const empty = { title: '', game: '', system: '', author: '',
    date: '', ripper: '', notes: '' };
  if (!at || at + 12 > bytes.length ||
      bytes[at] !== 0x47 || bytes[at + 1] !== 0x64 ||
      bytes[at + 2] !== 0x33 || bytes[at + 3] !== 0x20) return empty;
  const len = Math.min(u32(bytes, at + 8), 1024 * 1024,
    bytes.length - at - 12);
  const fields = [];
  let cur = '';
  for (let i = 0; i + 1 < len && fields.length < 11; i += 2) {
    const code = bytes[at + 12 + i] | (bytes[at + 13 + i] << 8);
    if (code === 0) { fields.push(cur.trim()); cur = ''; }
    else if (cur.length < 512) cur += String.fromCharCode(code);
  }
  if (cur && fields.length < 11) fields.push(cur.trim());
  // gd3 order: title en/jp, game en/jp, system en/jp,
  // author en/jp, date, ripper, notes. english first, jp fallback.
  const pick = (i) => fields[i] || fields[i + 1] || '';
  return { title: pick(0), game: pick(2), system: pick(4),
    author: pick(6), date: fields[8] || '',
    ripper: fields[9] || '', notes: fields[10] || '' };
}

export function parseVgmHeader(bytes) {
  if (!isVgmBytes(bytes)) {
    throw err('not a vgm file (bad magic)', 'bad-magic');
  }
  if (bytes.length < 0x40) {
    throw err('truncated vgm header', 'truncated');
  }
  const versionRaw = u32(bytes, 0x08);
  const version = `${(versionRaw >> 8) & 255}.` +
    (versionRaw & 255).toString(16).padStart(2, '0');
  const gd3At = u32(bytes, 0x14) ? 0x14 + u32(bytes, 0x14) : 0;
  const loopAt = u32(bytes, 0x1c) ? 0x1c + u32(bytes, 0x1c) : 0;
  const dataAt = u32(bytes, 0x34) ? 0x34 + u32(bytes, 0x34) : 0x40;
  // v1.01 and earlier: ym2413 clock field may hold ym2612/ym2151.
  let ym2612Clock = u32(bytes, 0x2c) & 0x3fffffff;
  const ym2413Field = u32(bytes, 0x10);
  if (!ym2612Clock && versionRaw <= 0x101 &&
      ym2413Field > 5000000) ym2612Clock = ym2413Field;
  const chips = [];
  const unsupportedChips = [];
  for (const [off, name] of CHIP_CLOCKS) {
    const raw = u32(bytes, off);
    if (!raw) continue;
    if (name === 'ym2413' && versionRaw <= 0x101 &&
        ym2413Field > 5000000) continue; // it was ym2612
    chips.push(name);
    if (!SUPPORTED.has(name)) unsupportedChips.push(name);
    if (raw & 0x40000000) {
      unsupportedChips.push(`second ${name} (dual chip)`);
    }
  }
  const volModByte = bytes[0x7c] || 0;
  const volModSigned = volModByte > 127
    ? volModByte - 256 : volModByte;
  return {
    version, versionRaw,
    snClock: u32(bytes, 0x0c) & 0x3fffffff,
    ym2612Clock,
    totalSamples: u32(bytes, 0x18),
    loopOffset: (loopAt > dataAt && loopAt < bytes.length)
      ? loopAt : 0,
    loopSamples: u32(bytes, 0x20),
    rate: u32(bytes, 0x24),
    snFeedback: u16(bytes, 0x28) || 0x0009,
    snWidth: bytes[0x2a] || 16,
    snFlags: bytes[0x2b] || 0,
    dataOffset: Math.min(Math.max(dataAt, 0x40), bytes.length),
    gd3Offset: gd3At,
    gd3: parseGd3(bytes, gd3At),
    chips, unsupportedChips,
    volumeModifier: Math.pow(2,
      (volModSigned === -63 ? -64 : volModSigned) / 0x20),
    loopBase: (bytes[0x7e] || 0) > 127
      ? bytes[0x7e] - 256 : (bytes[0x7e] || 0),
    loopModifier: bytes[0x7f] || 0,
  };
}

// ---- SN76489 -------------------------------------------------
class Sn76489 {
  constructor(clock, feedback, width, flags) {
    this.clock = clock || 3579545;
    this.feedback = feedback || 0x0009;
    this.width = Math.min(17, Math.max(15, width || 16));
    this.flags = flags || 0;
    this.period = [0, 0, 0];
    this.att = [15, 15, 15, 15];
    this.phase = [0, 0, 0];
    this.noiseCtrl = 0;
    this.lfsr = 1 << (this.width - 1);
    this.noisePhase = 0;
    this.latched = 0;
    this.stereo = 0xff; // gg: bits0-3 right ch0-3, bits4-7 left
  }
  write(v) {
    if (v & 0x80) {
      this.latched = (v >> 4) & 7;
      const data = v & 15;
      if (this.latched < 6 && !(this.latched & 1)) {
        const ch = this.latched >> 1;
        this.period[ch] = (this.period[ch] & 0x3f0) | data;
      } else if (this.latched === 6) {
        this.noiseCtrl = data;
        this.lfsr = 1 << (this.width - 1);
      } else {
        this.att[this.latched >> 1] = data;
      }
    } else if (this.latched < 6 && !(this.latched & 1)) {
      const ch = this.latched >> 1;
      this.period[ch] = (this.period[ch] & 15) | ((v & 63) << 4);
    } else if (this.latched === 6) {
      this.noiseCtrl = v & 15;
      this.lfsr = 1 << (this.width - 1);
    } else {
      this.att[this.latched >> 1] = v & 15;
    }
  }
  amp(ch) {
    return this.att[ch] >= 15 ? 0
      : Math.pow(10, -this.att[ch] * 2 / 20);
  }
  freq(ch) {
    let n = this.period[ch];
    if (n === 0) n = (this.flags & 1) ? 0x400 : 1; // sega vs ti
    return this.clock / (32 * n);
  }
  noiseFreq() {
    const rate = this.noiseCtrl & 3;
    if (rate === 3) return this.freq(2) * 2;
    return this.clock / (512 << rate);
  }
  // returns [l, r] per voice into out[4][2]
  tick(out) {
    for (let ch = 0; ch < 3; ch++) {
      this.phase[ch] += this.freq(ch) / VGM_SAMPLE_RATE;
      if (this.phase[ch] >= 1) this.phase[ch] -= 1;
      const v = (this.phase[ch] < 0.5 ? 1 : -1) * this.amp(ch);
      out[ch][0] = (this.stereo & (0x10 << ch)) ? v : 0;
      out[ch][1] = (this.stereo & (0x01 << ch)) ? v : 0;
    }
    this.noisePhase += this.noiseFreq() / VGM_SAMPLE_RATE;
    while (this.noisePhase >= 1) {
      this.noisePhase -= 1;
      let fb;
      if (this.noiseCtrl & 4) { // white: parity of tapped bits
        let x = this.lfsr & this.feedback;
        fb = 0;
        while (x) { fb ^= x & 1; x >>= 1; }
      } else fb = this.lfsr & 1; // periodic
      this.lfsr = (this.lfsr >> 1) | (fb << (this.width - 1));
    }
    const nv = ((this.lfsr & 1) ? 1 : -1) * this.amp(3);
    out[3][0] = (this.stereo & 0x80) ? nv : 0;
    out[3][1] = (this.stereo & 0x08) ? nv : 0;
  }
}

// ---- YM2612 --------------------------------------------------
// register operator groups are s1,s3,s2,s4: group index
// (reg>>2)&3 maps to algorithm operator [0,2,1,3].
const OP_OF_GROUP = [0, 2, 1, 3];
const LFO_HZ = [3.98, 5.56, 6.02, 6.37, 6.88, 9.63, 48.1, 72.2];
const PMS_CENTS = [0, 3.4, 6.7, 10, 14, 20, 40, 80];
const AMS_DB = [0, 1.4, 5.9, 11.8];

class Ym2612 {
  constructor(clock) {
    this.clock = clock || 7670454;
    this.lfoEn = 0; this.lfoFreq = 0; this.lfoPhase = 0;
    this.ch3Mode = 0;
    this.dacEn = 0; this.dacVal = 128;
    this.ch = Array.from({ length: 6 }, () => ({
      fnum: 0, block: 0, fnumLatch: 0,
      alg: 0, fb: 0, panL: 1, panR: 1, ams: 0, pms: 0,
      fbPrev: [0, 0],
      opFnum: [0, 0, 0, 0], opBlock: [0, 0, 0, 0],
      op: Array.from({ length: 4 }, () => ({
        dt: 0, mul: 1, tl: 127, ks: 0, ar: 0, am: 0, d1r: 0,
        d2r: 0, sl: 0, rr: 0, ssg: 0,
        phase: 0, att: 96, state: 'idle', keyed: false,
        out: 0,
      })),
    }));
  }
  write(port, reg, val) {
    if (port === 0 && reg >= 0x22 && reg <= 0x2b) {
      if (reg === 0x22) {
        this.lfoEn = (val >> 3) & 1; this.lfoFreq = val & 7;
      } else if (reg === 0x27) this.ch3Mode = (val >> 6) & 3;
      else if (reg === 0x28) this.keyOnOff(val);
      else if (reg === 0x2a) this.dacVal = val;
      else if (reg === 0x2b) this.dacEn = (val >> 7) & 1;
      return; // timers/test: no cpu here, nothing to interrupt
    }
    const chIdx = port * 3 + (reg & 3);
    if ((reg & 3) === 3 && reg < 0xa0) return;
    if (reg >= 0x30 && reg < 0xa0) {
      const op = this.ch[chIdx].op[OP_OF_GROUP[(reg >> 2) & 3]];
      const group = reg & 0xf0;
      if (group === 0x30) { op.dt = (val >> 4) & 7; op.mul = val & 15; }
      else if (group === 0x40) op.tl = val & 127;
      else if (group === 0x50) {
        op.ks = (val >> 6) & 3; op.ar = val & 31;
      } else if (group === 0x60) {
        op.am = (val >> 7) & 1; op.d1r = val & 31;
      } else if (group === 0x70) op.d2r = val & 31;
      else if (group === 0x80) {
        op.sl = (val >> 4) & 15; op.rr = val & 15;
      } else if (group === 0x90) op.ssg = val & 15;
      return;
    }
    if (reg >= 0xa0 && reg <= 0xa2) {
      const c = this.ch[chIdx];
      c.fnum = ((c.fnumLatch & 7) << 8) | val;
      c.block = (c.fnumLatch >> 3) & 7;
    } else if (reg >= 0xa4 && reg <= 0xa6) {
      this.ch[chIdx].fnumLatch = val & 0x3f;
    } else if (port === 0 && reg >= 0xa8 && reg <= 0xaa) {
      // ch3 special mode per-operator fnum low (s1,s3,s2 order)
      const opIdx = [0, 2, 1][reg - 0xa8];
      const c = this.ch[2];
      c.opFnum[opIdx] = ((c.opBlock[opIdx] & 7) << 8) | val;
    } else if (port === 0 && reg >= 0xac && reg <= 0xae) {
      const opIdx = [0, 2, 1][reg - 0xac];
      this.ch[2].opBlock[opIdx] = val & 0x3f;
    } else if (reg >= 0xb0 && reg <= 0xb2) {
      const c = this.ch[chIdx];
      c.fb = (val >> 3) & 7; c.alg = val & 7;
    } else if (reg >= 0xb4 && reg <= 0xb6) {
      const c = this.ch[chIdx];
      c.panL = (val >> 7) & 1; c.panR = (val >> 6) & 1;
      c.ams = (val >> 4) & 3; c.pms = val & 7;
    }
  }
  keyOnOff(val) {
    const sel = val & 7;
    if (sel === 3 || sel === 7) return;
    const chIdx = sel < 3 ? sel : sel - 1;
    const c = this.ch[chIdx];
    for (let op = 0; op < 4; op++) {
      const on = !!(val & (0x10 << op)); // algorithm order bits
      const o = c.op[op];
      if (on && !o.keyed) {
        o.keyed = true; o.phase = 0; o.state = 'attack';
        if (o.ar >= 31) { o.att = 0; o.state = 'decay'; }
      } else if (!on && o.keyed) {
        o.keyed = false; o.state = 'release';
      }
    }
  }
  baseFreq(c, opIdx) {
    let fnum = c.fnum, block = c.block;
    if (this.ch3Mode === 1 && c === this.ch[2] && opIdx < 3) {
      fnum = c.opFnum[opIdx] & 0x7ff;
      block = (c.opBlock[opIdx] >> 3) & 7;
    }
    // phase inc per fm sample (clock/144) is fnum*2^block/2^20
    return fnum * Math.pow(2, block) * (this.clock / 144) / 1048576;
  }
  envTick(c, o) {
    const kc = Math.min(31, c.block * 4 + (c.fnum >> 9));
    const ksAdd = [0, kc >> 3, kc >> 2, kc >> 1][o.ks];
    const rate = (r) => Math.min(31, r + ksAdd / 2);
    if (o.state === 'attack') {
      if (o.ar === 0) return;
      const t = 0.0005 * Math.pow(2, (31 - rate(o.ar)) * 0.45);
      o.att -= o.att / (t * VGM_SAMPLE_RATE) +
        96 / (t * VGM_SAMPLE_RATE) * 0.1;
      if (o.att <= 0) { o.att = 0; o.state = 'decay'; }
    } else if (o.state === 'decay' || o.state === 'sustain') {
      const slDb = o.sl === 15 ? 93 : o.sl * 3;
      if (o.state === 'decay' && o.att >= slDb) {
        o.state = 'sustain';
      }
      const r = o.state === 'decay' ? o.d1r : o.d2r;
      if (r > 0) {
        const t = 0.005 * Math.pow(2, (31 - rate(r)) / 2);
        o.att = Math.min(96, o.att + 96 / (t * VGM_SAMPLE_RATE));
      }
      if (o.att >= 96) o.state = 'idle';
    } else if (o.state === 'release') {
      const r = Math.min(31, o.rr * 2 + 1);
      const t = 0.005 * Math.pow(2, (31 - rate(r)) / 2);
      o.att = Math.min(96, o.att + 96 / (t * VGM_SAMPLE_RATE));
      if (o.att >= 96) o.state = 'idle';
    }
  }
  opOut(c, opIdx, modCycles, lfo, amDb) {
    const o = c.op[opIdx];
    this.envTick(c, o);
    const mul = o.mul === 0 ? 0.5 : o.mul;
    let freq = this.baseFreq(c, opIdx) * mul;
    if (o.dt) {
      const sign = o.dt >= 4 ? -1 : 1;
      const mag = (o.dt & 3) * 0.0015 *
        (1 + Math.min(31, c.block * 4 + (c.fnum >> 9)) / 16);
      freq *= 1 + sign * mag;
    }
    if (this.lfoEn && c.pms) {
      freq *= Math.pow(2, lfo * PMS_CENTS[c.pms] / 1200);
    }
    o.phase += freq / VGM_SAMPLE_RATE;
    if (o.phase >= 1) o.phase -= Math.floor(o.phase);
    const attDb = o.tl * 0.75 + o.att +
      (this.lfoEn && o.am ? (lfo * 0.5 + 0.5) * AMS_DB[c.ams] : 0) +
      amDb;
    const amp = attDb >= 96 ? 0 : Math.pow(10, -attDb / 20);
    o.out = Math.sin(2 * Math.PI * (o.phase + modCycles)) * amp;
    return o.out;
  }
  // returns [l, r] per channel into out[6][2]
  tick(out) {
    let lfo = 0;
    if (this.lfoEn) {
      this.lfoPhase += LFO_HZ[this.lfoFreq] / VGM_SAMPLE_RATE;
      if (this.lfoPhase >= 1) this.lfoPhase -= 1;
      lfo = Math.sin(2 * Math.PI * this.lfoPhase);
    }
    for (let i = 0; i < 6; i++) {
      const c = this.ch[i];
      let v = 0;
      if (i === 5 && this.dacEn) {
        v = (this.dacVal - 128) / 128;
        for (const o of c.op) this.envTick(c, o);
      } else {
        const fbAmt = c.fb === 0 ? 0 : Math.pow(2, c.fb - 8);
        const fbMod = (c.fbPrev[0] + c.fbPrev[1]) / 2 * fbAmt;
        const o1 = this.opOut(c, 0, fbMod, lfo, 0);
        c.fbPrev[1] = c.fbPrev[0]; c.fbPrev[0] = o1;
        let o2, o3, o4;
        const M = 0.7; // modulation index scale (approx)
        switch (c.alg) {
          case 0:
            o2 = this.opOut(c, 1, o1 * M, lfo, 0);
            o3 = this.opOut(c, 2, o2 * M, lfo, 0);
            o4 = this.opOut(c, 3, o3 * M, lfo, 0);
            v = o4; break;
          case 1:
            o2 = this.opOut(c, 1, 0, lfo, 0);
            o3 = this.opOut(c, 2, (o1 + o2) * M, lfo, 0);
            o4 = this.opOut(c, 3, o3 * M, lfo, 0);
            v = o4; break;
          case 2:
            o2 = this.opOut(c, 1, 0, lfo, 0);
            o3 = this.opOut(c, 2, o2 * M, lfo, 0);
            o4 = this.opOut(c, 3, (o1 + o3) * M, lfo, 0);
            v = o4; break;
          case 3:
            o2 = this.opOut(c, 1, o1 * M, lfo, 0);
            o3 = this.opOut(c, 2, 0, lfo, 0);
            o4 = this.opOut(c, 3, (o2 + o3) * M, lfo, 0);
            v = o4; break;
          case 4:
            o2 = this.opOut(c, 1, o1 * M, lfo, 0);
            o3 = this.opOut(c, 2, 0, lfo, 0);
            o4 = this.opOut(c, 3, o3 * M, lfo, 0);
            v = o2 + o4; break;
          case 5:
            o2 = this.opOut(c, 1, o1 * M, lfo, 0);
            o3 = this.opOut(c, 2, o1 * M, lfo, 0);
            o4 = this.opOut(c, 3, o1 * M, lfo, 0);
            v = o2 + o3 + o4; break;
          case 6:
            o2 = this.opOut(c, 1, o1 * M, lfo, 0);
            o3 = this.opOut(c, 2, 0, lfo, 0);
            o4 = this.opOut(c, 3, 0, lfo, 0);
            v = o2 + o3 + o4; break;
          default:
            o2 = this.opOut(c, 1, 0, lfo, 0);
            o3 = this.opOut(c, 2, 0, lfo, 0);
            o4 = this.opOut(c, 3, 0, lfo, 0);
            v = o1 + o2 + o3 + o4; break;
        }
        v *= 0.5;
      }
      out[i][0] = c.panL ? v : 0;
      out[i][1] = c.panR ? v : 0;
    }
  }
}

// command operand lengths (spec reserved ranges included).
function operandLength(cmd) {
  if (cmd >= 0x30 && cmd <= 0x3f) return 1;
  if (cmd >= 0x40 && cmd <= 0x4e) return 2;
  if (cmd === 0x4f || cmd === 0x50) return 1;
  if (cmd >= 0x51 && cmd <= 0x5f) return 2;
  if (cmd === 0x61) return 2;
  if (cmd === 0x62 || cmd === 0x63 || cmd === 0x66) return 0;
  if (cmd >= 0x70 && cmd <= 0x8f) return 0;
  if (cmd === 0x90 || cmd === 0x91 || cmd === 0x95) return 4;
  if (cmd === 0x92) return 5;
  if (cmd === 0x93) return 10;
  if (cmd === 0x94) return 1;
  if (cmd >= 0xa0 && cmd <= 0xbf) return 2;
  if (cmd >= 0xc0 && cmd <= 0xdf) return 3;
  if (cmd >= 0xe0 && cmd <= 0xff) return 4;
  return -1; // undefined: spec says stop processing
}

export class VgmEngine {
  constructor() {
    this.sampleRate = VGM_SAMPLE_RATE;
    this.muted = new Set();
    this.solo = new Set();
    this.ended = false;
    this.position = 0;
  }
  load(bytes) {
    if (bytes.length > MAX_FILE) {
      throw err('vgm file too large', 'vgz-too-large');
    }
    this.bytes = bytes;
    this.header = parseVgmHeader(bytes);
    const h = this.header;
    this.sn = new Sn76489(h.snClock, h.snFeedback, h.snWidth,
      h.snFlags);
    this.ym = new Ym2612(h.ym2612Clock);
    this.banks = new Map(); // type -> {data, blocks:[{at,len}]}
    this.tables = new Map(); // decompression tables
    this.prescanBanks();
    this.pos = h.dataOffset;
    this.waitDebt = 0;
    this.loopsDone = 0;
    // policy: intrinsic total + loop section replayed once
    // (loop base/modifier adjust), then ended for the queue.
    let loops = (h.loopOffset && h.loopSamples)
      ? Math.max(0, 1 - h.loopBase) : 0;
    if (h.loopModifier) {
      loops = Math.round(loops * h.loopModifier / 0x10);
    }
    this.loopsExtra = Math.min(4, loops);
    this.dacBankPos = 0;
    this.streams = new Map();
    this.unsupportedOps = new Set();
    this.ended = false;
    this.position = 0;
    this.voiceState = Array.from({ length: 10 }, () => ({
      meter: 0, lastL: 0, lastR: 0,
      histMin: new Float32Array(256),
      histMax: new Float32Array(256), head: 0,
      snapMin: new Float32Array(256),
      snapMax: new Float32Array(256),
      accMin: 1e9, accMax: -1e9, accCount: 0,
    }));
    const total = h.totalSamples +
      (this.loopsExtra * h.loopSamples);
    this.metadata = {
      title: h.gd3.title, game: h.gd3.game,
      system: h.gd3.system, artist: h.gd3.author,
      date: h.gd3.date, ripper: h.gd3.ripper,
      chips: h.chips, unsupportedChips: h.unsupportedChips,
      totalSamples: h.totalSamples, loopSamples: h.loopSamples,
      durationSeconds: total / VGM_SAMPLE_RATE,
      version: h.version,
    };
    return this.metadata;
  }
  bank(type) {
    if (!this.banks.has(type)) {
      this.banks.set(type, { chunks: [], blocks: [], length: 0,
        data: null });
    }
    return this.banks.get(type);
  }
  bankData(type) {
    const b = this.bank(type);
    if (!b.data) {
      b.data = new Uint8Array(b.length);
      let at = 0;
      for (const c of b.chunks) { b.data.set(c, at); at += c.length; }
    }
    return b.data;
  }
  addBlock(type, data) {
    const b = this.bank(type);
    if (b.length + data.length > MAX_BANK) {
      throw err('vgm data bank exceeds cap', 'vgz-too-large');
    }
    b.blocks.push({ at: b.length, len: data.length });
    b.chunks.push(data);
    b.length += data.length;
    b.data = null;
  }
  // walk the stream once collecting data blocks (spec: blocks
  // expand the bank; 0x95 needs block offsets). runtime skips
  // 0x67 bodies. a malformed walk just stops prescan.
  prescanBanks() {
    const b = this.bytes, h = this.header;
    let pos = h.dataOffset;
    const limit = h.gd3Offset && h.gd3Offset > pos
      ? h.gd3Offset : b.length;
    let guard = 0;
    while (pos < limit && guard++ < 4000000) {
      const cmd = b[pos];
      if (cmd === 0x66) break;
      if (cmd === 0x67) {
        if (pos + 7 > b.length) break;
        const type = b[pos + 2];
        const size = u32(b, pos + 3) & 0x7fffffff;
        const start = pos + 7;
        if (start + size > b.length) break;
        const data = b.slice(start, start + size);
        try { this.ingestBlock(type, data); } catch (e) {
          if (e.code === 'vgz-too-large') throw e;
          this.unsupportedOps.add(`data block type ${type}`);
        }
        pos = start + size;
        continue;
      }
      if (cmd === 0x68) { pos += 12; continue; }
      const n = operandLength(cmd);
      if (n < 0) break;
      pos += 1 + n;
    }
  }
  ingestBlock(type, data) {
    if (type <= 0x3f) { this.addBlock(type, data); return; }
    if (type === 0x7f) { this.ingestTable(data); return; }
    if (type >= 0x40 && type <= 0x7e) {
      const out = this.decompressBlock(data);
      if (out) this.addBlock(type - 0x40, out);
      else this.unsupportedOps.add('compressed data block');
      return;
    }
    // rom/ram dumps for unsupported chips: named, skipped.
    this.unsupportedOps.add(`rom/ram dump type ${type}`);
  }
  ingestTable(data) {
    if (data.length < 6) return;
    const [tt, st, bd, bc] = data;
    const count = data[4] | (data[5] << 8);
    const bytesPer = Math.ceil(bd / 8);
    const values = [];
    for (let i = 0; i < count; i++) {
      let v = 0;
      for (let k = 0; k < bytesPer; k++) {
        v |= (data[6 + i * bytesPer + k] || 0) << (8 * k);
      }
      values.push(v);
    }
    this.tables.set(`${tt}:${st}`, { bd, bc, values });
  }
  decompressBlock(data) {
    if (data.length < 10) return null;
    const tt = data[0];
    const outSize = u32(data, 1);
    if (outSize > MAX_BANK) {
      throw err('vgm compressed block exceeds cap', 'vgz-too-large');
    }
    const bd = data[5], bc = data[6], st = data[7];
    const add = data[8] | (data[9] << 8);
    if (!bd || !bc || bc > 32 || bd > 32) return null;
    const bytesPer = Math.ceil(bd / 8);
    const count = Math.floor(outSize / bytesPer);
    const table = this.tables.get(`${tt}:${st}`) ||
      this.tables.get(`${tt}:0`);
    let bitPos = 0;
    const totalBits = (data.length - 10) * 8;
    const readBits = () => {
      let v = 0;
      for (let i = 0; i < bc; i++) {
        const at = 10 + (bitPos >> 3);
        const bit = bitPos < totalBits
          ? (data[at] >> (7 - (bitPos & 7))) & 1 : 0;
        v = (v << 1) | bit;
        bitPos++;
      }
      return v;
    };
    const out = new Uint8Array(count * bytesPer);
    let state = add;
    for (let i = 0; i < count; i++) {
      const raw = readBits();
      let v;
      if (tt === 1) { // dpcm via delta table
        if (!table) return null;
        const delta = table.values[raw] || 0;
        const signBit = 1 << (bd - 1);
        state = (state + (delta & signBit
          ? delta - (1 << bd) : delta)) & ((1 << bd) - 1);
        v = state;
      } else if (st === 2) {
        if (!table) return null;
        v = table.values[raw] || 0;
      } else if (st === 1) {
        v = (raw << Math.max(0, bd - bc)) + add;
      } else v = raw + add;
      for (let k = 0; k < bytesPer; k++) {
        out[i * bytesPer + k] = (v >> (8 * k)) & 255;
      }
    }
    return out;
  }
  voiceCount() { return 10; }
  setVoiceMuted(v, gated) {
    if (gated) this.muted.add(v); else this.muted.delete(v);
  }
  execCommand() {
    const b = this.bytes;
    if (this.pos >= b.length) { this.endOfStream(); return; }
    const cmd = b[this.pos];
    const need = (n) => this.pos + 1 + n <= b.length;
    if (cmd === 0x66) { this.pos++; this.endOfStream(); return; }
    if (cmd === 0x67) { // data block: collected in prescan
      if (!need(6)) { this.endOfStream(); return; }
      const size = u32(b, this.pos + 3) & 0x7fffffff;
      this.pos += 7 + size;
      return;
    }
    if (cmd === 0x68) { // pcm ram write: no pcm-ram chip here
      this.unsupportedOps.add('pcm ram write');
      this.pos += 12;
      return;
    }
    const n = operandLength(cmd);
    if (n < 0 || !need(n)) { this.endOfStream(); return; }
    const a = b[this.pos + 1], d = b[this.pos + 2];
    this.pos += 1 + n;
    if (cmd === 0x4f) this.sn.stereo = a;
    else if (cmd === 0x50) this.sn.write(a);
    else if (cmd === 0x52) this.ym.write(0, a, d);
    else if (cmd === 0x53) this.ym.write(1, a, d);
    else if (cmd === 0x61) this.waitDebt += a | (d << 8);
    else if (cmd === 0x62) this.waitDebt += 735;
    else if (cmd === 0x63) this.waitDebt += 882;
    else if (cmd >= 0x70 && cmd <= 0x7f) {
      this.waitDebt += (cmd & 15) + 1;
    } else if (cmd >= 0x80 && cmd <= 0x8f) {
      const bank = this.bankData(0);
      if (this.dacBankPos < bank.length) {
        this.ym.write(0, 0x2a, bank[this.dacBankPos++]);
      }
      this.waitDebt += cmd & 15;
    } else if (cmd >= 0x90 && cmd <= 0x95) {
      this.streamCommand(cmd, this.pos - 1 - n);
    } else if (cmd === 0xe0) {
      this.dacBankPos = u32(b, this.pos - 4);
    } else {
      // other chips / dual chip / reserved: parsed, named, silent.
      this.unsupportedOps.add(`command 0x${cmd.toString(16)}`);
    }
  }
  streamCommand(cmd, at) {
    const b = this.bytes;
    const id = b[at + 1];
    if (cmd === 0x94) {
      if (id === 0xff) this.streams.clear();
      else {
        const s = this.streams.get(id);
        if (s) s.active = false;
      }
      return;
    }
    if (id === 0xff) return;
    let s = this.streams.get(id);
    if (!s) {
      s = { chip: 0, port: 0, reg: 0, bank: 0, step: 1, base: 0,
        freq: 0, pos: 0, remaining: 0, active: false, loop: false,
        reverse: false, acc: 0, startPos: 0 };
      this.streams.set(id, s);
    }
    if (cmd === 0x90) {
      s.chip = b[at + 2]; s.port = b[at + 3]; s.reg = b[at + 4];
      if (s.chip !== 2) {
        this.unsupportedOps.add(`dac stream chip ${s.chip}`);
      }
    } else if (cmd === 0x91) {
      s.bank = b[at + 2]; s.step = b[at + 3] || 1;
      s.base = b[at + 4];
    } else if (cmd === 0x92) {
      s.freq = u32(b, at + 2);
    } else if (cmd === 0x93) {
      const start = u32(b, at + 2);
      const mode = b[at + 6];
      const len = u32(b, at + 7);
      if (start !== 0xffffffff) s.pos = start + s.base;
      s.startPos = s.pos;
      s.reverse = !!(mode & 0x10);
      s.loop = !!(mode & 0x80);
      const kind = mode & 0x0f;
      if (kind === 0) { s.active = false; return; }
      s.remaining = kind === 1 ? len
        : kind === 2 ? Math.round(s.freq * len / 1000)
        : Infinity;
      s.active = s.freq > 0;
      s.acc = 0;
    } else if (cmd === 0x95) {
      const blockId = b[at + 2] | (b[at + 3] << 8);
      const flags = b[at + 4];
      const bank = this.bank(s.bank);
      const block = bank.blocks[blockId];
      if (!block) { s.active = false; return; }
      s.pos = block.at + s.base;
      s.startPos = s.pos;
      s.remaining = Math.floor(block.len / s.step);
      s.loop = !!(flags & 1);
      s.reverse = !!(flags & 0x10);
      s.active = s.freq > 0;
      s.acc = 0;
    }
  }
  tickStreams() {
    for (const s of this.streams.values()) {
      if (!s.active || !s.freq) continue;
      s.acc += s.freq / VGM_SAMPLE_RATE;
      while (s.acc >= 1) {
        s.acc -= 1;
        const bank = this.bankData(s.bank);
        if (s.pos < 0 || s.pos >= bank.length ||
            s.remaining <= 0) {
          if (s.loop && s.remaining !== Infinity) {
            s.pos = s.startPos;
            s.remaining = Math.max(1,
              Math.floor((bank.length - s.startPos) / s.step));
          } else { s.active = false; break; }
        }
        if (s.chip === 2) {
          this.ym.write(s.port & 1, s.reg, bank[s.pos]);
        }
        s.pos += s.reverse ? -s.step : s.step;
        if (s.remaining !== Infinity) s.remaining--;
      }
    }
  }
  endOfStream() {
    const h = this.header;
    if (h.loopOffset && this.loopsDone < this.loopsExtra) {
      this.loopsDone++;
      this.pos = h.loopOffset;
      return;
    }
    this.ended = true;
    this.waitDebt = 0;
  }
  render(frames) {
    const out = new Float32Array(frames * 2);
    const snOut = [[0, 0], [0, 0], [0, 0], [0, 0]];
    const ymOut = Array.from({ length: 6 }, () => [0, 0]);
    const vol = this.header.volumeModifier;
    let guard = 0;
    for (let i = 0; i < frames; i++) {
      while (!this.ended && this.waitDebt <= 0 &&
             guard++ < 4000000) this.execCommand();
      if (this.waitDebt > 0) this.waitDebt--;
      if (this.ended) {
        for (const st of this.voiceState) {
          st.lastL = 0; st.lastR = 0; st.meter *= 0.99;
        }
        this.position += 1 / VGM_SAMPLE_RATE;
        continue;
      }
      this.tickStreams();
      this.sn.tick(snOut);
      this.ym.tick(ymOut);
      let l = 0, r = 0;
      for (let v = 0; v < 10; v++) {
        const [vl, vr] = v < 4 ? snOut[v] : ymOut[v - 4];
        const scale = v < 4 ? 0.16 : 0.3;
        const st = this.voiceState[v];
        st.lastL = vl * scale; st.lastR = vr * scale;
        const mono = (st.lastL + st.lastR) / 2;
        st.meter = Math.max(Math.abs(mono), st.meter * 0.999);
        if (mono < st.accMin) st.accMin = mono;
        if (mono > st.accMax) st.accMax = mono;
        if (++st.accCount >= 22) {
          st.histMin[st.head] = st.accMin === 1e9 ? 0 : st.accMin;
          st.histMax[st.head] = st.accMax === -1e9 ? 0 : st.accMax;
          st.head = (st.head + 1) & 255;
          st.accMin = 1e9; st.accMax = -1e9; st.accCount = 0;
        }
        if (this.muted.has(v)) continue;
        if (this.solo.size && !this.solo.has(v)) continue;
        l += st.lastL; r += st.lastR;
      }
      out[i * 2] = Math.max(-1, Math.min(1, l * vol));
      out[i * 2 + 1] = Math.max(-1, Math.min(1, r * vol));
      this.position += 1 / VGM_SAMPLE_RATE;
    }
    return out;
  }
  voiceSnapshot() {
    const names = ['psg tone 1', 'psg tone 2', 'psg tone 3',
      'psg noise', 'fm 1', 'fm 2', 'fm 3', 'fm 4', 'fm 5',
      'fm 6'];
    return names.map((name, v) => {
      const st = this.voiceState[v];
      for (let j = 0; j < 256; j++) {
        const at = (st.head + j) & 255;
        st.snapMin[j] = st.histMin[at];
        st.snapMax[j] = st.histMax[at];
      }
      let readout, enabled, pan;
      if (v < 4) {
        const att = this.sn.att[v];
        enabled = att < 15;
        const l = !!(this.sn.stereo & (0x10 << v));
        const r = !!(this.sn.stereo & (0x01 << v));
        pan = l && r ? 0 : l ? -1 : r ? 1 : 0;
        readout = v < 3
          ? `${Math.round(this.sn.freq(v))}hz · att ${att}`
          : `${this.sn.noiseCtrl & 4 ? 'white' : 'periodic'} ` +
            `noise · att ${att}`;
      } else {
        const c = this.ym.ch[v - 4];
        const dac = v === 9 && !!this.ym.dacEn;
        enabled = dac || c.op.some((o) => o.keyed);
        pan = c.panL && c.panR ? 0 : c.panL ? -1 : c.panR ? 1 : 0;
        readout = dac
          ? `dac · val ${this.ym.dacVal}`
          : `alg ${c.alg} · fb ${c.fb} · ` +
            `${Math.round(this.ym.baseFreq(c, 3))}hz`;
      }
      return {
        index: v, name, kind: v < 4 ? 'psg' : 'fm',
        enabled, muted: this.muted.has(v),
        solo: this.solo.has(v),
        level: (st.lastL + st.lastR) / 2,
        meter: st.meter, env: Math.min(1, st.meter * 3),
        pan, readout, dcOffset: false,
        history: st.snapMax, historyMin: st.snapMin,
        historyMax: st.snapMax,
      };
    });
  }
  get voices() {
    return this.voiceState.map((st) => ({ meter: st.meter }));
  }
}
