// trackist spc player engine — clean-room spc700 + s-dsp proof.
//
// provenance: implemented from public hardware documentation only:
// - spc file layout: https://wiki.superfamicom.org/spc-and-rsn-file-format
// - spc700 instruction set/addressing/cycles:
//   https://spcasm.filmroellchen.eu/doc/reference/instructions.html
//   https://snesdev.mesen.ca/wiki/index.php?title=SPC700
// - s-dsp registers/envelopes/echo/pitch-mod/noise:
//   https://snes.nesdev.org/wiki/S-DSP_registers
// - brr blocks/filters: https://sneslab.net/wiki/BRR_Block
// - envelope/noise counter periods+offsets: anomie s-dsp doc
//   (hardware fact table), https://www.romhacking.net/documents/196/
// no emulator source, tables, or coefficients were copied or
// transliterated. the gaussian interpolation kernel is fitted
// here (windowed gaussian, unity-normalized per phase), not the
// chip rom table: close, not bit-exact. see docs/spc-engine.md.

export const SPC_SAMPLE_RATE = 32000;
export const SPC_CLOCK = 1024000; // 32 cycles per output sample

const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
const s8 = (v) => (v & 0x80) ? v - 256 : v;
const s16 = (v) => (v & 0x8000) ? v - 65536 : v;

// envelope/noise counter: period in samples per rate (0 = never),
// phase offsets on the shared 30720-sample counter (anomie doc).
const RATE_PERIOD = [0, 2048, 1536, 1280, 1024, 768, 640, 512,
  384, 320, 256, 192, 160, 128, 96, 80, 64, 48, 40, 32, 24, 20,
  16, 12, 10, 8, 6, 5, 4, 3, 2, 1];
const RATE_OFFSET = [1, 0, 1040, 536, 0, 1040, 536, 0, 1040, 536,
  0, 1040, 536, 0, 1040, 536, 0, 1040, 536, 0, 1040, 536, 0,
  1040, 536, 0, 1040, 536, 0, 1040, 0, 0];

// fitted 4-tap gaussian interpolation weights, 256 phases.
// kernel exp(-((d)/0.55)^2) over tap distances, normalized.
const GAUSS = (() => {
  const table = new Float32Array(256 * 4);
  for (let p = 0; p < 256; p++) {
    const f = p / 256;
    let sum = 0;
    const w = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      const d = (i - 1) - f;
      w[i] = Math.exp(-(d * d) / (0.55 * 0.55));
      sum += w[i];
    }
    for (let i = 0; i < 4; i++) table[p * 4 + i] = w[i] / sum;
  }
  return table;
})();

export function isSpcBytes(buf) {
  if (!buf || buf.length < 0x10200) return false;
  const magic = 'SNES-SPC700 Sound File Data';
  for (let i = 0; i < magic.length; i++) {
    if (buf[i] !== magic.charCodeAt(i)) return false;
  }
  return true;
}

function cleanStr(bytes) {
  let s = '';
  for (const b of bytes) {
    if (b === 0) break;
    s += String.fromCharCode(b);
  }
  return s.trim();
}

export function parseSpcMetadata(buf) {
  const meta = {
    title: '', game: '', artist: '', dumper: '', comments: '',
    durationSeconds: 0, fadeSeconds: 0, introSeconds: 0,
    loopSeconds: 0, loopCount: 0,
  };
  if (buf[0x23] === 26) { // id666 present
    meta.title = cleanStr(buf.subarray(0x2e, 0x4e));
    meta.game = cleanStr(buf.subarray(0x4e, 0x6e));
    meta.dumper = cleanStr(buf.subarray(0x6e, 0x7e));
    meta.comments = cleanStr(buf.subarray(0x7e, 0x9e));
    // text vs binary tag: no discriminator in the spec. text
    // dates contain '/' or digits-as-ascii at 0x9e; binary dates
    // are packed bytes. heuristic: seconds field at 0xa9 is
    // ascii digits in text form.
    const secText = cleanStr(buf.subarray(0xa9, 0xac));
    if (/^\d+$/.test(secText)) {
      meta.durationSeconds = parseInt(secText, 10) || 0;
      const fadeText = cleanStr(buf.subarray(0xac, 0xb1));
      meta.fadeSeconds = (parseInt(fadeText, 10) || 0) / 1000;
      meta.artist = cleanStr(buf.subarray(0xb1, 0xd1));
    } else {
      meta.durationSeconds = buf[0xa9] | (buf[0xaa] << 8) |
        (buf[0xab] << 16);
      meta.fadeSeconds = (buf[0xac] | (buf[0xad] << 8) |
        (buf[0xae] << 16) | (buf[0xaf] << 24)) / 1000;
      meta.artist = cleanStr(buf.subarray(0xb0, 0xd0));
    }
  }
  // xid6 extended tag after the fixed 0x10200 body.
  if (buf.length > 0x10208 &&
      cleanStr(buf.subarray(0x10200, 0x10204)) === 'xid6') {
    const size = buf[0x10204] | (buf[0x10205] << 8) |
      (buf[0x10206] << 16) | (buf[0x10207] << 24);
    let p = 0x10208;
    const end = Math.min(buf.length, p + size);
    while (p + 4 <= end) {
      const id = buf[p], type = buf[p + 1];
      const len = buf[p + 2] | (buf[p + 3] << 8);
      p += 4;
      if (type === 0) {
        if (id === 0x35) meta.loopCount = len;
      } else {
        const data = buf.subarray(p, Math.min(end, p + len));
        const int32 = data.length >= 4
          ? (data[0] | (data[1] << 8) | (data[2] << 16) |
             (data[3] << 24)) : 0;
        if (id === 0x01) meta.title = cleanStr(data) || meta.title;
        else if (id === 0x02) meta.game = cleanStr(data) || meta.game;
        else if (id === 0x03) meta.artist = cleanStr(data) || meta.artist;
        else if (id === 0x30) meta.introSeconds = int32 / 64000;
        else if (id === 0x31) meta.loopSeconds = int32 / 64000;
        else if (id === 0x32) meta.durationSeconds = int32 / 64000;
        else if (id === 0x33) meta.fadeSeconds = int32 / 64000;
        p += (len + 3) & ~3;
      }
    }
  }
  if (!meta.durationSeconds && (meta.introSeconds || meta.loopSeconds)) {
    meta.durationSeconds = meta.introSeconds +
      meta.loopSeconds * (meta.loopCount || 2);
  }
  return meta;
}

// one decoded brr block -> 16 samples, integer filter forms from
// the brr hardware doc. history carries across blocks/loops.
export function decodeBrrBlock(ram, addr, hist) {
  const header = ram[addr & 0xffff];
  const shift = header >> 4;
  const filter = (header >> 2) & 3;
  const out = new Int16Array(16);
  let p1 = hist[0], p2 = hist[1];
  for (let i = 0; i < 16; i++) {
    const byte = ram[(addr + 1 + (i >> 1)) & 0xffff];
    let n = (i & 1) ? (byte & 0x0f) : (byte >> 4);
    if (n >= 8) n -= 16;
    let r;
    if (shift <= 12) r = (n << shift) >> 1;
    else r = (n >> 3) << 11; // shift 13-15: sign only
    let s = r;
    if (filter === 1) s += p1 + ((-p1) >> 4);
    else if (filter === 2) s += (p1 << 1) + ((-((p1 << 1) + p1)) >> 5) - p2 + (p2 >> 4);
    else if (filter === 3) s += (p1 << 1) + ((-(p1 + (p1 << 2) + (p1 << 3))) >> 6) - p2 + (((p2 << 1) + p2) >> 4);
    // clamp 16-bit, then clip 15-bit (hardware overflow shape)
    s = clamp(s, -32768, 32767);
    s = clamp(s, -16384, 16383) << 1;
    out[i] = s;
    p2 = p1; p1 = s >> 1;
  }
  hist[0] = p1; hist[1] = p2;
  return { samples: out, end: !!(header & 1), loop: !!(header & 2) };
}

class Voice {
  constructor() {
    this.env = 0; this.state = 'release';
    this.hist = [0, 0];
    this.decoded = []; this.decodedBase = 0; // absolute sample idx of decoded[0]
    this.pos = 0; // fractional decoded-sample position
    this.brrAddr = 0; this.blockEnd = false; this.blockLoop = false;
    this.ended = false; this.keyDelay = 0;
    this.out = 0; this.muted = false; this.meter = 0;
    // stage view (oz dec 21): decimated output history ring,
    // one point per 16 samples (2khz), 256 points = 128ms.
    // display only; never feeds back into rendering.
    this.history = new Float32Array(256);
    this.historyMin = new Float32Array(256);
    this.historyMax = new Float32Array(256);
    this.historyPos = 0; this.historyPeak = 0;
    this.bucketMin = 0; this.bucketMax = 0;
    this.snapHistory = new Float32Array(256);
    this.snapHistoryMin = new Float32Array(256);
    this.snapHistoryMax = new Float32Array(256);
  }
}

export class SpcEngine {
  constructor() {
    this.ram = new Uint8Array(65536);
    this.dsp = new Uint8Array(128);
    this.voices = Array.from({ length: 8 }, () => new Voice());
    this.metadata = null;
    this.resetCpuState();
  }

  resetCpuState() {
    this.pc = 0; this.a = 0; this.x = 0; this.y = 0;
    this.sp = 0xef; this.psw = 0x02;
    this.control = 0; this.dspAddr = 0;
    this.portsIn = [0, 0, 0, 0]; this.portsOut = [0, 0, 0, 0];
    this.timers = [0, 1, 2].map(() => ({
      target: 0, stage: 0, count: 0, out: 0, enabled: false,
    }));
    this.cycles = 0; this.sampleClock = 0;
    this.counter = 0; // envelope/noise counter, counts down 30719..0
    this.noise = 0x4000;
    this.echoPos = 0;
    this.echoHistL = new Float32Array(8);
    this.echoHistR = new Float32Array(8);
    this.stopped = false;
    this.samplesRendered = 0;
  }

  load(buf) {
    if (!isSpcBytes(buf)) {
      throw new Error('not a valid .spc file (missing SNES-SPC700 header or truncated)');
    }
    this.resetCpuState();
    this.metadata = parseSpcMetadata(buf);
    this.ram.set(buf.subarray(0x100, 0x10100));
    this.dsp.set(buf.subarray(0x10100, 0x10180));
    // extra ram under the ipl rom area
    this.ram.set(buf.subarray(0x101c0, 0x10200), 0xffc0);
    this.pc = buf[0x25] | (buf[0x26] << 8);
    this.a = buf[0x27]; this.x = buf[0x28]; this.y = buf[0x29];
    this.psw = buf[0x2a]; this.sp = buf[0x2b];
    // io page state from snapshot ram where meaningful
    this.dspAddr = this.ram[0xf2];
    for (let i = 0; i < 4; i++) this.portsIn[i] = this.ram[0xf4 + i];
    for (let i = 0; i < 3; i++) {
      this.timers[i].target = this.ram[0xfa + i];
    }
    this.control = this.ram[0xf1];
    this.applyControl(this.control, true);
    // restore voices from dsp snapshot: envelope from envx,
    // decoder at directory start, sounding if env > 0.
    for (let v = 0; v < 8; v++) {
      const voice = this.voices[v];
      voice.env = (this.dsp[v * 16 + 8] & 0x7f) << 4;
      voice.state = voice.env > 0 ? 'sustain' : 'release';
      voice.hist = [0, 0]; voice.decoded = []; voice.decodedBase = 0;
      voice.pos = 0; voice.ended = false; voice.keyDelay = 0;
      voice.brrAddr = this.directoryEntry(v).start;
      voice.blockEnd = false; voice.blockLoop = false;
      voice.out = 0; voice.meter = 0;
    }
    const kon = this.dsp[0x4c];
    if (kon) this.keyOn(kon);
    return this.metadata;
  }

  directoryEntry(v) {
    const dir = this.dsp[0x5d] << 8;
    const srcn = this.dsp[v * 16 + 4];
    const at = (dir + srcn * 4) & 0xffff;
    return {
      start: this.ram[at] | (this.ram[(at + 1) & 0xffff] << 8),
      loop: this.ram[(at + 2) & 0xffff] |
        (this.ram[(at + 3) & 0xffff] << 8),
    };
  }

  // ---- dsp register access ----
  dspRead(addr) {
    addr &= 0x7f;
    if (addr === 0x7c) { // endx
      let bits = 0;
      for (let v = 0; v < 8; v++) {
        if (this.voices[v].blockEnd) bits |= 1 << v;
      }
      return bits;
    }
    const low = addr & 0x0f;
    if (low === 0x08) {
      return (this.voices[addr >> 4].env >> 4) & 0x7f;
    }
    if (low === 0x09) {
      return (this.voices[addr >> 4].out >> 8) & 0xff;
    }
    return this.dsp[addr];
  }

  dspWrite(addr, value) {
    if (addr & 0x80) return; // dspaddr bit7 disables writes
    addr &= 0x7f; value &= 0xff;
    this.dsp[addr] = value;
    if (addr === 0x4c && value) this.keyOn(value);
    else if (addr === 0x5c && value) this.keyOff(value);
    else if (addr === 0x6c && (value & 0x80)) {
      for (const voice of this.voices) {
        voice.state = 'release'; voice.env = 0;
      }
    }
  }

  keyOn(mask) {
    for (let v = 0; v < 8; v++) {
      if (!(mask & (1 << v))) continue;
      const voice = this.voices[v];
      voice.env = 0; voice.state = 'attack';
      voice.hist = [0, 0]; voice.decoded = []; voice.decodedBase = 0;
      voice.pos = 0; voice.ended = false;
      voice.brrAddr = this.directoryEntry(v).start;
      voice.blockEnd = false; voice.blockLoop = false;
      voice.keyDelay = 5; // first-block fetch latency, approx
    }
    // kon+koff both set: key-on then key-off silences
    const koff = this.dsp[0x5c];
    if (koff & mask) this.keyOff(koff & mask);
  }

  keyOff(mask) {
    for (let v = 0; v < 8; v++) {
      if (mask & (1 << v)) this.voices[v].state = 'release';
    }
  }

  setVoiceMuted(v, muted) {
    if (this.voices[v]) this.voices[v].muted = !!muted;
  }

  // stage view snapshot (oz dec 21): honest register state per
  // voice. pitch is the 14-bit pitch register; rateHz is the
  // derived brr playback rate (pitch/4096 * 32khz). no note
  // name: the sample's tuning is the driver's business, a note
  // readout would be invented. history is the decimated output
  // ring, oldest-first copy for canvas drawing.
  voiceSnapshot() {
    const non = this.dsp[0x3d], pmon = this.dsp[0x2d];
    const eon = this.dsp[0x4d];
    return this.voices.map((voice, v) => {
      const base = v * 16;
      const pitch = (this.dsp[base + 2] |
        ((this.dsp[base + 3] & 0x3f) << 8)) & 0x3fff;
      const volL = s8(this.dsp[base + 0]);
      const volR = s8(this.dsp[base + 1]);
      const mag = Math.abs(volL) + Math.abs(volR);
      const history = voice.snapHistory; // reused, stage reads now
      const historyMin = voice.snapHistoryMin;
      const historyMax = voice.snapHistoryMax;
      for (let i = 0; i < history.length; i++) {
        const at = (voice.historyPos + i) % history.length;
        history[i] = voice.history[at];
        historyMin[i] = voice.historyMin[at];
        historyMax[i] = voice.historyMax[at];
      }
      return {
        index: v,
        env: voice.env / 0x7ff,
        state: voice.state,
        pitch,
        rateHz: pitch / 4096 * SPC_SAMPLE_RATE,
        volL, volR,
        pan: mag ? (Math.abs(volR) - Math.abs(volL)) / mag : 0,
        srcn: this.dsp[base + 4],
        adsr: !!(this.dsp[base + 5] & 0x80),
        noise: !!(non & (1 << v)),
        pitchMod: v > 0 && !!(pmon & (1 << v)),
        echoSend: !!(eon & (1 << v)),
        muted: voice.muted,
        meter: voice.meter,
        ended: voice.ended || voice.blockEnd,
        history, historyMin, historyMax,
      };
    });
  }

  // ---- memory / io ----
  read(addr) {
    addr &= 0xffff;
    if (addr >= 0xf0 && addr <= 0xff) {
      switch (addr) {
        case 0xf0: case 0xf1: return 0;
        case 0xf2: return this.dspAddr;
        case 0xf3: return this.dspRead(this.dspAddr);
        case 0xf4: case 0xf5: case 0xf6: case 0xf7:
          return this.portsIn[addr - 0xf4];
        case 0xf8: case 0xf9: return this.ram[addr];
        case 0xfa: case 0xfb: case 0xfc: return 0;
        case 0xfd: case 0xfe: case 0xff: {
          const t = this.timers[addr - 0xfd];
          const out = t.out & 0x0f; t.out = 0; return out;
        }
      }
    }
    return this.ram[addr];
  }

  write(addr, value) {
    addr &= 0xffff; value &= 0xff;
    if (addr >= 0xf0 && addr <= 0xff) {
      switch (addr) {
        case 0xf0: return; // test register: ignored
        case 0xf1: this.applyControl(value); this.ram[addr] = value; return;
        case 0xf2: this.dspAddr = value; this.ram[addr] = value; return;
        case 0xf3: this.dspWrite(this.dspAddr, value); return;
        case 0xf4: case 0xf5: case 0xf6: case 0xf7:
          this.portsOut[addr - 0xf4] = value; return;
        case 0xf8: case 0xf9: this.ram[addr] = value; return;
        case 0xfa: case 0xfb: case 0xfc:
          this.timers[addr - 0xfa].target = value; return;
        default: return; // timer outputs read-only
      }
    }
    this.ram[addr] = value;
  }

  applyControl(value, initial = false) {
    this.control = value;
    if (value & 0x10) this.portsIn[0] = this.portsIn[1] = 0;
    if (value & 0x20) this.portsIn[2] = this.portsIn[3] = 0;
    for (let i = 0; i < 3; i++) {
      const enabled = !!(value & (1 << i));
      const t = this.timers[i];
      // only a 0->1 enable edge resets the timer. drivers rewrite
      // $f1 with the same enable bits every main-loop pass; resetting
      // on rewrite starves timer output and the driver waits forever
      // after one note (oz dec 21, spc-590). snapshot load (initial)
      // adopts enabled state without inventing a reset edge.
      if (enabled && !t.enabled && !initial) {
        t.stage = 0; t.count = 0; t.out = 0;
      }
      if (!enabled) { t.stage = 0; t.count = 0; }
      t.enabled = enabled;
    }
  }

  tickTimers(cycles) {
    for (let i = 0; i < 3; i++) {
      const t = this.timers[i];
      if (!t.enabled) continue;
      const divider = i === 2 ? 16 : 128;
      t.stage += cycles;
      while (t.stage >= divider) {
        t.stage -= divider;
        t.count = (t.count + 1) & 0xff;
        if (t.count === 0 || t.count === t.target) {
          // comparator fires when count reaches target; target 0
          // means 256 ticks. simplified: fire on wrap to target.
        }
        if (((t.count - 1) & 0xff) === ((t.target - 1) & 0xff) &&
            t.target !== 0) {
          t.out = (t.out + 1) & 0x0f; t.count = 0;
        } else if (t.target === 0 && t.count === 0) {
          t.out = (t.out + 1) & 0x0f;
        }
      }
    }
  }

  // ---- cpu ----
  getFlag(bit) { return (this.psw >> bit) & 1; }
  setFlag(bit, on) {
    this.psw = on ? (this.psw | (1 << bit)) : (this.psw & ~(1 << bit));
    this.psw &= 0xff;
  }
  setNZ(v) {
    this.setFlag(7, v & 0x80); this.setFlag(1, (v & 0xff) === 0);
  }
  dpAddr(offset) {
    return ((this.getFlag(5) << 8) | (offset & 0xff)) & 0xffff;
  }
  fetch() { const v = this.read(this.pc); this.pc = (this.pc + 1) & 0xffff; return v; }
  fetch16() { const lo = this.fetch(); return lo | (this.fetch() << 8); }
  push(v) { this.write(0x100 | this.sp, v); this.sp = (this.sp - 1) & 0xff; }
  pop() { this.sp = (this.sp + 1) & 0xff; return this.read(0x100 | this.sp); }

  alu(op, target, source) {
    // op: 0 or, 1 and, 2 eor, 3 cmp, 4 adc, 5 sbc
    let result;
    if (op === 0) result = target | source;
    else if (op === 1) result = target & source;
    else if (op === 2) result = target ^ source;
    else if (op === 3) {
      result = (target - source) & 0xff;
      this.setFlag(0, target >= source);
      this.setNZ(result);
      return target;
    } else if (op === 4) {
      const carry = this.getFlag(0); const sum = target + source + carry;
      result = sum & 0xff;
      this.setFlag(0, sum > 0xff);
      this.setFlag(3, ((target & 0x0f) + (source & 0x0f) + carry) > 0x0f);
      this.setFlag(6, !!((~(target ^ source)) & (target ^ result) & 0x80));
    } else {
      const carry = this.getFlag(0); const diff = target - source - (1 - carry);
      result = diff & 0xff;
      this.setFlag(0, diff >= 0);
      this.setFlag(3, ((target & 0x0f) - (source & 0x0f) -
        (1 - carry)) >= 0);
      this.setFlag(6, !!(((target ^ source)) & (target ^ result) & 0x80));
    }
    this.setNZ(result);
    return result;
  }

  step() {
    if (this.stopped) return 2;
    const op = this.fetch();
    let cycles = 2;
    const hi = op >> 4, lo = op & 0x0f;

    // tcall n: 0x01,0x11,...0xf1
    if (lo === 1) {
      const n = hi;
      const at = (0xffc0 + 2 * (15 - n)) & 0xffff;
      this.push(this.pc >> 8); this.push(this.pc & 0xff);
      this.pc = this.read(at) | (this.read((at + 1) & 0xffff) << 8);
      return 8;
    }
    // set1/clr1 dp.bit: 0x02,0x12,... / 0x22,0x32...
    if (lo === 2) {
      const bit = hi >> 1;
      const addr = this.dpAddr(this.fetch());
      const v = this.read(addr);
      this.write(addr, (hi & 1) ? (v & ~(1 << bit)) : (v | (1 << bit)));
      return 4;
    }
    // bbs/bbc dp.bit,rel
    if (lo === 3) {
      const bit = hi >> 1;
      const addr = this.dpAddr(this.fetch());
      const rel = s8(this.fetch());
      const set = !!(this.read(addr) & (1 << bit));
      if (set !== !!(hi & 1)) {
        this.pc = (this.pc + rel) & 0xffff; return 7;
      }
      return 5;
    }

    // alu families: rows 0/1 or, 2/3 and, 4/5 eor, 6/7 cmp,
    // 8/9 adc, a/b sbc; columns 4-9 addressing, 8 = imm/dp-imm
    if (hi <= 0x0b && lo >= 4 && lo <= 9) {
      const aluOp = hi >> 1;
      const indexed = hi & 1;
      if (lo === 8) {
        if (!indexed) {
          this.a = this.alu(aluOp, this.a, this.fetch());
          return 2;
        }
        const imm = this.fetch();
        const addr = this.dpAddr(this.fetch());
        this.write(addr, this.alu(aluOp, this.read(addr), imm));
        return 5;
      }
      if (lo === 9) {
        if (!indexed) {
          const srcAddr = this.dpAddr(this.fetch());
          const dstAddr = this.dpAddr(this.fetch());
          this.write(dstAddr,
            this.alu(aluOp, this.read(dstAddr), this.read(srcAddr)));
          return 6;
        }
        const dstAddr = this.dpAddr(this.x);
        const srcAddr = this.dpAddr(this.y);
        this.write(dstAddr,
          this.alu(aluOp, this.read(dstAddr), this.read(srcAddr)));
        return 5;
      }
      let addr;
      if (!indexed) {
        if (lo === 4) { addr = this.dpAddr(this.fetch()); cycles = 3; }
        else if (lo === 5) { addr = this.fetch16(); cycles = 4; }
        else if (lo === 6) { addr = this.dpAddr(this.x); cycles = 3; }
        else { // [dp+x]
          const ptr = this.dpAddr((this.fetch() + this.x) & 0xff);
          addr = this.read(ptr) |
            (this.read(this.dpAddr((ptr + 1) & 0xff)) << 8);
          cycles = 6;
        }
      } else {
        if (lo === 4) {
          addr = this.dpAddr((this.fetch() + this.x) & 0xff); cycles = 4;
        } else if (lo === 5) { addr = (this.fetch16() + this.x) & 0xffff; cycles = 5; }
        else if (lo === 6) { addr = (this.fetch16() + this.y) & 0xffff; cycles = 5; }
        else { // [dp]+y
          const ptr = this.dpAddr(this.fetch());
          addr = ((this.read(ptr) |
            (this.read(this.dpAddr((ptr + 1) & 0xff)) << 8)) +
            this.y) & 0xffff;
          cycles = 6;
        }
      }
      this.a = this.alu(aluOp, this.a, this.read(addr));
      return cycles;
    }

    // shifts/inc/dec memory: columns b (dp / dp+x), c (abs),
    // rows select operation pairs
    if (lo === 0x0b && hi <= 0x0b) {
      const addr = this.dpAddr((this.fetch() +
        ((hi & 1) ? this.x : 0)) & 0xff);
      this.write(addr, this.shiftOp([0,2,1,3,4,5][hi >> 1], this.read(addr)));
      return (hi & 1) ? 5 : 4;
    }
    if (lo === 0x0c && hi <= 0x0b && (hi & 1) === 0) {
      const addr = this.fetch16();
      this.write(addr, this.shiftOp([0,2,1,3,4,5][hi >> 1], this.read(addr)));
      return 5;
    }

    switch (op) {
      case 0x00: return 2; // nop
      case 0x0d: this.push(this.psw); return 4;
      case 0x0e: { // tset1 abs
        const addr = this.fetch16(); const v = this.read(addr);
        this.setNZ((this.a - v) & 0xff); this.write(addr, v | this.a); return 6;
      }
      case 0x0f: // brk
        this.push(this.pc >> 8); this.push(this.pc & 0xff);
        this.push(this.psw);
        this.setFlag(4, 1); this.setFlag(2, 0);
        this.pc = this.read(0xffde) | (this.read(0xffdf) << 8);
        return 8;
      case 0x1c: this.a = this.shiftOp(0, this.a); return 2;
      case 0x1d: this.x = (this.x - 1) & 0xff; this.setNZ(this.x); return 2;
      case 0x1e: { const v = this.read(this.fetch16());
        this.alu(3, this.x, v); return 4; }
      case 0x1f: { const base = (this.fetch16() + this.x) & 0xffff;
        this.pc = this.read(base) |
          (this.read((base + 1) & 0xffff) << 8); return 6; }
      case 0x20: this.setFlag(5, 0); return 2; // clrp
      case 0x2d: this.push(this.a); return 4;
      case 0x2e: { const addr = this.dpAddr(this.fetch());
        const rel = s8(this.fetch());
        if (this.a !== this.read(addr)) {
          this.pc = (this.pc + rel) & 0xffff; return 7;
        } return 5; }
      case 0x2f: { const rel = s8(this.fetch());
        this.pc = (this.pc + rel) & 0xffff; return 4; }
      case 0x3c: this.a = this.shiftOp(2, this.a); return 2;
      case 0x3d: this.x = (this.x + 1) & 0xff; this.setNZ(this.x); return 2;
      case 0x3e: { const v = this.read(this.dpAddr(this.fetch()));
        this.alu(3, this.x, v); return 3; }
      case 0x3f: { const addr = this.fetch16();
        this.push(this.pc >> 8); this.push(this.pc & 0xff);
        this.pc = addr; return 8; }
      case 0x40: this.setFlag(5, 1); this.setFlag(2, 0); return 2;
      case 0x4d: this.push(this.x); return 4;
      case 0x4e: { const addr = this.fetch16(); const v = this.read(addr);
        this.setNZ((this.a - v) & 0xff); this.write(addr, v & ~this.a); return 6; }
      case 0x4f: { const addr = 0xff00 | this.fetch();
        this.push(this.pc >> 8); this.push(this.pc & 0xff);
        this.pc = addr; return 6; }
      case 0x5c: this.a = this.shiftOp(1, this.a); return 2;
      case 0x5d: this.x = this.a; this.setNZ(this.x); return 2;
      case 0x5e: { const v = this.read(this.fetch16());
        this.alu(3, this.y, v); return 4; }
      case 0x5f: this.pc = this.fetch16(); return 3;
      case 0x60: this.setFlag(0, 0); return 2;
      case 0x6d: this.push(this.y); return 4;
      case 0x6e: { const addr = this.dpAddr(this.fetch());
        const rel = s8(this.fetch());
        const v = (this.read(addr) - 1) & 0xff;
        this.write(addr, v);
        if (v !== 0) { this.pc = (this.pc + rel) & 0xffff; return 7; }
        return 5; }
      case 0x6f: { const loB = this.pop(); const hiB = this.pop();
        this.pc = loB | (hiB << 8); return 5; }
      case 0x7c: this.a = this.shiftOp(3, this.a); return 2;
      case 0x7d: this.a = this.x; this.setNZ(this.a); return 2;
      case 0x7e: { const v = this.read(this.dpAddr(this.fetch()));
        this.alu(3, this.y, v); return 3; }
      case 0x7f: { this.psw = this.pop();
        const loB = this.pop(); const hiB = this.pop();
        this.pc = loB | (hiB << 8); return 6; }
      case 0x80: this.setFlag(0, 1); return 2;
      case 0x8d: this.y = this.fetch(); this.setNZ(this.y); return 2;
      case 0x8e: this.psw = this.pop(); return 4;
      case 0x8f: { const imm = this.fetch();
        const addr = this.dpAddr(this.fetch());
        this.write(addr, imm); return 5; }
      case 0x9c: this.a = (this.a - 1) & 0xff; this.setNZ(this.a); return 2;
      case 0x9d: this.x = this.sp; this.setNZ(this.x); return 2;
      case 0x9e: { // div ya,x
        const ya = (this.y << 8) | this.a;
        if (this.x === 0) {
          this.a = 0xff; this.y = ya & 0xff;
          this.setFlag(6, 1); this.setFlag(3, 1);
        } else {
          const q = Math.floor(ya / this.x);
          this.y = ya % this.x;
          this.a = q & 0xff;
          this.setFlag(6, q > 0xff);
          this.setFlag(3, (this.y & 0x0f) >= (this.x & 0x0f));
        }
        this.setNZ(this.a); return 12;
      }
      case 0x9f: this.a = ((this.a & 0x0f) << 4) | (this.a >> 4);
        this.setNZ(this.a); return 5;
      case 0xa0: this.setFlag(2, 1); return 3;
      case 0xad: { const v = this.fetch(); this.alu(3, this.y, v); return 2; }
      case 0xae: this.a = this.pop(); return 4;
      case 0xaf: { const addr = this.dpAddr(this.x);
        this.write(addr, this.a); this.x = (this.x + 1) & 0xff; return 4; }
      case 0xbc: this.a = (this.a + 1) & 0xff; this.setNZ(this.a); return 2;
      case 0xbd: this.sp = this.x; return 2;
      case 0xbe: { // das
        let v = this.a;
        if (!this.getFlag(3) || (v & 0x0f) > 9) v -= 6;
        if (!this.getFlag(0) || v > 0x99) v -= 0x60;
        this.a = v & 0xff; this.setNZ(this.a); return 3;
      }
      case 0xbf: { const addr = this.dpAddr(this.x);
        this.a = this.read(addr); this.x = (this.x + 1) & 0xff;
        this.setNZ(this.a); return 4; }
      case 0xc0: this.setFlag(2, 0); return 3;
      case 0xc4: this.write(this.dpAddr(this.fetch()), this.a); return 4;
      case 0xc5: this.write(this.fetch16(), this.a); return 5;
      case 0xc6: this.write(this.dpAddr(this.x), this.a); return 4;
      case 0xc7: { const ptr = this.dpAddr((this.fetch() + this.x) & 0xff);
        const addr = this.read(ptr) |
          (this.read(this.dpAddr((ptr + 1) & 0xff)) << 8);
        this.write(addr, this.a); return 7; }
      case 0xc8: { const v = this.fetch(); this.alu(3, this.x, v); return 2; }
      case 0xc9: this.write(this.fetch16(), this.x); return 5;
      case 0xcb: this.write(this.dpAddr(this.fetch()), this.y); return 4;
      case 0xcc: this.write(this.fetch16(), this.y); return 5;
      case 0xcd: this.x = this.fetch(); this.setNZ(this.x); return 2;
      case 0xce: this.x = this.pop(); return 4;
      case 0xcf: { const ya = this.y * this.a;
        this.a = ya & 0xff; this.y = (ya >> 8) & 0xff;
        this.setNZ(this.y); return 9; }
      case 0xd4: this.write(
        this.dpAddr((this.fetch() + this.x) & 0xff), this.a); return 5;
      case 0xd5: this.write((this.fetch16() + this.x) & 0xffff, this.a);
        return 6;
      case 0xd6: this.write((this.fetch16() + this.y) & 0xffff, this.a);
        return 6;
      case 0xd7: { const ptr = this.dpAddr(this.fetch());
        const addr = ((this.read(ptr) |
          (this.read(this.dpAddr((ptr + 1) & 0xff)) << 8)) +
          this.y) & 0xffff;
        this.write(addr, this.a); return 7; }
      case 0xd8: this.write(this.dpAddr(this.fetch()), this.x); return 4;
      case 0xd9: this.write(
        this.dpAddr((this.fetch() + this.y) & 0xff), this.x); return 5;
      case 0xda: { const addr = this.dpAddr(this.fetch());
        this.write(addr, this.a);
        this.write(this.dpAddr((addr + 1) & 0xff), this.y); return 4; }
      case 0xdb: this.write(
        this.dpAddr((this.fetch() + this.x) & 0xff), this.y); return 5;
      case 0xdc: this.y = (this.y - 1) & 0xff; this.setNZ(this.y); return 2;
      case 0xdd: this.a = this.y; this.setNZ(this.a); return 2;
      case 0xde: { const addr =
          this.dpAddr((this.fetch() + this.x) & 0xff);
        const rel = s8(this.fetch());
        if (this.a !== this.read(addr)) {
          this.pc = (this.pc + rel) & 0xffff; return 8;
        } return 6; }
      case 0xdf: { // daa
        let v = this.a;
        if (this.getFlag(3) || (v & 0x0f) > 9) v += 6;
        if (this.getFlag(0) || v > 0x9f) { v += 0x60; this.setFlag(0, 1); }
        this.a = v & 0xff; this.setNZ(this.a); return 3;
      }
      case 0xe0: this.setFlag(6, 0); this.setFlag(3, 0); return 2;
      case 0xe4: this.a = this.read(this.dpAddr(this.fetch()));
        this.setNZ(this.a); return 3;
      case 0xe5: this.a = this.read(this.fetch16());
        this.setNZ(this.a); return 4;
      case 0xe6: this.a = this.read(this.dpAddr(this.x));
        this.setNZ(this.a); return 3;
      case 0xe7: { const ptr = this.dpAddr((this.fetch() + this.x) & 0xff);
        const addr = this.read(ptr) |
          (this.read(this.dpAddr((ptr + 1) & 0xff)) << 8);
        this.a = this.read(addr); this.setNZ(this.a); return 6; }
      case 0xe8: this.a = this.fetch(); this.setNZ(this.a); return 2;
      case 0xe9: this.x = this.read(this.fetch16());
        this.setNZ(this.x); return 4;
      case 0xeb: this.y = this.read(this.dpAddr(this.fetch()));
        this.setNZ(this.y); return 3;
      case 0xec: this.y = this.read(this.fetch16());
        this.setNZ(this.y); return 4;
      case 0xed: this.setFlag(0, !this.getFlag(0)); return 3;
      case 0xee: this.y = this.pop(); return 4;
      case 0xef: this.stopped = true; return 3; // sleep
      case 0xf4: this.a = this.read(
        this.dpAddr((this.fetch() + this.x) & 0xff));
        this.setNZ(this.a); return 4;
      case 0xf5: this.a = this.read((this.fetch16() + this.x) & 0xffff);
        this.setNZ(this.a); return 5;
      case 0xf6: this.a = this.read((this.fetch16() + this.y) & 0xffff);
        this.setNZ(this.a); return 5;
      case 0xf7: { const ptr = this.dpAddr(this.fetch());
        const addr = ((this.read(ptr) |
          (this.read(this.dpAddr((ptr + 1) & 0xff)) << 8)) +
          this.y) & 0xffff;
        this.a = this.read(addr); this.setNZ(this.a); return 6; }
      case 0xf8: this.x = this.read(this.dpAddr(this.fetch()));
        this.setNZ(this.x); return 3;
      case 0xf9: this.x = this.read(
        this.dpAddr((this.fetch() + this.y) & 0xff));
        this.setNZ(this.x); return 4;
      case 0xfa: { const src = this.dpAddr(this.fetch());
        const dst = this.dpAddr(this.fetch());
        this.write(dst, this.read(src)); return 5; }
      case 0xfb: this.y = this.read(
        this.dpAddr((this.fetch() + this.x) & 0xff));
        this.setNZ(this.y); return 4;
      case 0xfc: this.y = (this.y + 1) & 0xff; this.setNZ(this.y); return 2;
      case 0xfd: this.y = this.a; this.setNZ(this.y); return 2;
      case 0xfe: { const rel = s8(this.fetch());
        this.y = (this.y - 1) & 0xff;
        if (this.y !== 0) { this.pc = (this.pc + rel) & 0xffff; return 6; }
        return 4; }
      case 0xff: this.stopped = true; return 3; // stop
      default: break;
    }

    // branches: 0x10 bpl 0x30 bmi 0x50 bvc 0x70 bvs 0x90 bcc
    // 0xb0 bcs 0xd0 bne 0xf0 beq
    if (lo === 0 && (hi & 1) === 1) {
      const rel = s8(this.fetch());
      const cond = [
        !this.getFlag(7), this.getFlag(7),
        !this.getFlag(6), this.getFlag(6),
        !this.getFlag(0), this.getFlag(0),
        !this.getFlag(1), this.getFlag(1),
      ][hi >> 1];
      if (cond) { this.pc = (this.pc + rel) & 0xffff; return 4; }
      return 2;
    }
    // 16-bit dp ops: 0x1a decw 0x3a incw 0x5a cmpw 0x7a addw
    // 0x9a subw 0xba movw ya,dp
    if (lo === 0x0a && (hi & 1) === 1) {
      const addr = this.dpAddr(this.fetch());
      const loB = this.read(addr);
      const hiB = this.read(this.dpAddr((addr + 1) & 0xff));
      let word = loB | (hiB << 8);
      const ya = (this.y << 8) | this.a;
      if (hi === 0x01 || hi === 0x03) {
        word = (word + (hi === 0x03 ? 1 : -1)) & 0xffff;
        this.write(addr, word & 0xff);
        this.write(this.dpAddr((addr + 1) & 0xff), word >> 8);
        this.setFlag(7, word & 0x8000); this.setFlag(1, word === 0);
        return 6;
      }
      if (hi === 0x0b) {
        this.a = loB; this.y = hiB;
        this.setFlag(7, word & 0x8000); this.setFlag(1, word === 0);
        return 5;
      }
      let result;
      if (hi === 0x05) { // cmpw
        result = (ya - word) & 0xffff;
        this.setFlag(7, result & 0x8000);
        this.setFlag(1, result === 0);
        return 4;
      }
      if (hi === 0x07) result = ya + word;
      else result = ya - word;
      const r16 = result & 0xffff;
      this.a = r16 & 0xff; this.y = r16 >> 8;
      this.setFlag(0, hi === 0x07 ? result > 0xffff : result >= 0);
      this.setFlag(3, ((ya & 0xfff) + (hi === 0x07 ? (word & 0xfff)
        : -(word & 0xfff))) > 0xfff ||
        (hi !== 0x07 && (ya & 0xfff) >= (word & 0xfff)));
      this.setFlag(6, hi === 0x07
        ? !!((~(ya ^ word)) & (ya ^ r16) & 0x8000)
        : !!(((ya ^ word)) & (ya ^ r16) & 0x8000));
      this.setFlag(7, r16 & 0x8000); this.setFlag(1, r16 === 0);
      return 5;
    }
    // bit ops on abs.bit: 0x0a or1 0x2a or1/ 0x4a and1 0x6a and1/
    // 0x8a eor1 0xaa mov1 c,bit 0xca mov1 bit,c 0xea not1
    if (lo === 0x0a && (hi & 1) === 0) {
      const raw = this.fetch16();
      const addr = raw & 0x1fff;
      const bit = raw >> 13;
      const v = this.read(addr);
      const bitVal = (v >> bit) & 1;
      switch (hi) {
        case 0x00: this.setFlag(0, this.getFlag(0) | bitVal); return 5;
        case 0x02: this.setFlag(0, this.getFlag(0) | (bitVal ^ 1)); return 5;
        case 0x04: this.setFlag(0, this.getFlag(0) & bitVal); return 4;
        case 0x06: this.setFlag(0, this.getFlag(0) & (bitVal ^ 1)); return 4;
        case 0x08: this.setFlag(0, this.getFlag(0) ^ bitVal); return 5;
        case 0x0a: this.setFlag(0, bitVal); return 4;
        case 0x0c:
          this.write(addr, this.getFlag(0)
            ? (v | (1 << bit)) : (v & ~(1 << bit)));
          return 6;
        case 0x0e: this.write(addr, v ^ (1 << bit)); return 5;
      }
    }
    // unhandled opcode: treat as nop (all 256 are covered above;
    // this is a safety net, counted for diagnostics)
    this.unknownOpcodes = (this.unknownOpcodes || 0) + 1;
    return 2;
  }

  shiftOp(kind, v) {
    // 0 asl, 1 lsr, 2 rol, 3 ror, 4 dec, 5 inc
    let result;
    if (kind === 0) {
      this.setFlag(0, v & 0x80); result = (v << 1) & 0xff;
    } else if (kind === 1) {
      this.setFlag(0, v & 1); result = v >> 1;
    } else if (kind === 2) {
      const c = this.getFlag(0);
      this.setFlag(0, v & 0x80); result = ((v << 1) | c) & 0xff;
    } else if (kind === 3) {
      const c = this.getFlag(0);
      this.setFlag(0, v & 1); result = (v >> 1) | (c << 7);
    } else if (kind === 4) result = (v - 1) & 0xff;
    else result = (v + 1) & 0xff;
    this.setNZ(result);
    return result;
  }

  // ---- dsp ----
  rateFires(rate) {
    if (rate === 0) return false;
    if (rate >= 31) return true;
    return ((this.counter + RATE_OFFSET[rate]) % RATE_PERIOD[rate]) === 0;
  }

  envelopeStep(v) {
    const voice = this.voices[v];
    const base = v * 16;
    if (voice.state === 'release') {
      voice.env = Math.max(0, voice.env - 8);
      return;
    }
    const adsr1 = this.dsp[base + 5];
    if (adsr1 & 0x80) {
      const adsr2 = this.dsp[base + 6];
      if (voice.state === 'attack') {
        const attack = adsr1 & 0x0f;
        const rate = attack === 15 ? 31 : attack * 2 + 1;
        if (this.rateFires(rate)) {
          voice.env += attack === 15 ? 1024 : 32;
          if (voice.env >= 0x7ff) {
            voice.env = 0x7ff; voice.state = 'decay';
          }
        }
      } else if (voice.state === 'decay') {
        const rate = 16 + ((adsr1 >> 4) & 7) * 2;
        if (this.rateFires(rate)) {
          voice.env -= 1 + ((voice.env - 1) >> 8);
          if (voice.env < 0) voice.env = 0;
          if ((voice.env >> 8) <= (adsr2 >> 5)) {
            voice.state = 'sustain';
          }
        }
      } else { // sustain
        const rate = adsr2 & 0x1f;
        if (rate && this.rateFires(rate) && voice.env > 0) {
          voice.env -= 1 + ((voice.env - 1) >> 8);
          if (voice.env < 0) voice.env = 0;
        }
      }
    } else {
      const gain = this.dsp[base + 7];
      if (!(gain & 0x80)) {
        voice.env = (gain & 0x7f) << 4;
      } else if (this.rateFires(gain & 0x1f)) {
        const mode = (gain >> 5) & 3;
        if (mode === 0) voice.env -= 32;
        else if (mode === 1) {
          if (voice.env > 0) voice.env -= 1 + ((voice.env - 1) >> 8);
        } else if (mode === 2) voice.env += 32;
        else voice.env += voice.env < 0x600 ? 32 : 8;
        voice.env = clamp(voice.env, 0, 0x7ff);
      }
    }
  }

  ensureDecoded(v, upToIndex) {
    const voice = this.voices[v];
    while (!voice.ended &&
           voice.decodedBase + voice.decoded.length <= upToIndex) {
      const block = decodeBrrBlock(this.ram, voice.brrAddr, voice.hist);
      for (const s of block.samples) voice.decoded.push(s);
      voice.blockEnd = block.end;
      voice.blockLoop = block.loop;
      if (block.end) {
        if (block.loop) {
          voice.brrAddr = this.directoryEntry(v).loop;
        } else {
          voice.ended = true;
          voice.state = 'release'; voice.env = 0;
        }
      } else {
        voice.brrAddr = (voice.brrAddr + 9) & 0xffff;
      }
    }
    // trim history older than the interpolation window
    const keepFrom = Math.floor(voice.pos) - 2;
    if (keepFrom > voice.decodedBase + 64) {
      const drop = keepFrom - voice.decodedBase;
      voice.decoded.splice(0, drop);
      voice.decodedBase = keepFrom;
    }
  }

  voiceSample(v) {
    const voice = this.voices[v];
    const base = v * 16;
    const pitch = (this.dsp[base + 2] |
      ((this.dsp[base + 3] & 0x3f) << 8)) & 0x3fff;
    let effectivePitch = pitch;
    if (v > 0 && (this.dsp[0x2d] & (1 << v))) {
      const prev = this.voices[v - 1].out;
      effectivePitch = pitch + (((prev >> 5) * pitch) >> 10);
      effectivePitch = clamp(effectivePitch, 0, 0x7fff);
    }
    let sample;
    if (this.dsp[0x3d] & (1 << v)) {
      sample = (this.noise << 1) - 32768;
      sample = clamp(sample, -32768, 32767);
      // brr still advances underneath; end block kills voice
      this.ensureDecoded(v, Math.floor(voice.pos) + 2);
    } else {
      const idx = Math.floor(voice.pos);
      this.ensureDecoded(v, idx + 2);
      const frac = voice.pos - idx;
      const phase = Math.min(255, Math.floor(frac * 256));
      let acc = 0;
      for (let i = 0; i < 4; i++) {
        const at = idx - 1 + i - voice.decodedBase;
        const s = (at >= 0 && at < voice.decoded.length)
          ? voice.decoded[at] : 0;
        acc += s * GAUSS[phase * 4 + i];
      }
      sample = acc;
    }
    if (voice.keyDelay > 0) {
      voice.keyDelay--;
      voice.out = 0;
    } else {
      voice.out = Math.round(sample * voice.env / 2048);
    }
    voice.pos += effectivePitch / 4096;
    if (voice.ended && voice.pos >
        voice.decodedBase + voice.decoded.length) {
      voice.pos = voice.decodedBase + voice.decoded.length;
    }
    const level = Math.abs(voice.out) / 32768;
    voice.meter = Math.max(level, voice.meter * 0.999);
    const outNorm = voice.out / 32768;
    if (Math.abs(outNorm) > Math.abs(voice.historyPeak)) {
      voice.historyPeak = outNorm;
    }
    if (outNorm < voice.bucketMin) voice.bucketMin = outNorm;
    if (outNorm > voice.bucketMax) voice.bucketMax = outNorm;
    if ((this.samplesRendered & 15) === 0) {
      voice.history[voice.historyPos] = voice.historyPeak;
      voice.historyMin[voice.historyPos] = voice.bucketMin;
      voice.historyMax[voice.historyPos] = voice.bucketMax;
      voice.historyPeak = 0;
      voice.bucketMin = 0; voice.bucketMax = 0;
      voice.historyPos =
        (voice.historyPos + 1) % voice.history.length;
    }
    return voice.out;
  }

  renderSample() {
    // noise generator tick
    const flg = this.dsp[0x6c];
    if (this.rateFires(flg & 0x1f)) {
      const feedback = ((this.noise >> 14) ^ (this.noise >> 13)) & 1;
      this.noise = ((this.noise << 1) | feedback) & 0x7fff;
      if (this.noise === 0) this.noise = 0x4000;
    }
    let mainL = 0, mainR = 0, echoL = 0, echoR = 0;
    const eon = this.dsp[0x4d];
    for (let v = 0; v < 8; v++) {
      this.envelopeStep(v);
      const out = this.voiceSample(v);
      if (this.voices[v].muted) continue;
      const volL = s8(this.dsp[v * 16 + 0]) / 128;
      const volR = s8(this.dsp[v * 16 + 1]) / 128;
      mainL = clamp(mainL + out * volL, -32768, 32767);
      mainR = clamp(mainR + out * volR, -32768, 32767);
      if (eon & (1 << v)) {
        echoL = clamp(echoL + out * volL, -32768, 32767);
        echoR = clamp(echoR + out * volR, -32768, 32767);
      }
    }
    // echo fir over last 8 ring samples
    let firL = 0, firR = 0;
    for (let i = 0; i < 8; i++) {
      const coef = s8(this.dsp[i * 16 + 0x0f]) / 128;
      firL += this.echoHistL[i] * coef;
      firR += this.echoHistR[i] * coef;
    }
    firL = clamp(firL, -32768, 32767);
    firR = clamp(firR, -32768, 32767);
    // read ring frame, shift fir history
    const esa = this.dsp[0x6d] << 8;
    const edl = this.dsp[0x7d] & 0x0f;
    const ringBytes = Math.max(4, edl * 2048);
    const readAt = (esa + this.echoPos) & 0xffff;
    const ringL = s16(this.ram[readAt] |
      (this.ram[(readAt + 1) & 0xffff] << 8));
    const ringR = s16(this.ram[(readAt + 2) & 0xffff] |
      (this.ram[(readAt + 3) & 0xffff] << 8));
    this.echoHistL.copyWithin(1, 0, 7); this.echoHistL[0] = ringL;
    this.echoHistR.copyWithin(1, 0, 7); this.echoHistR[0] = ringR;
    // write feedback frame unless echo-write disabled
    if (!(flg & 0x20)) {
      const efb = s8(this.dsp[0x0d]) / 128;
      const writeL = clamp(echoL + firL * efb, -32768, 32767) & ~1;
      const writeR = clamp(echoR + firR * efb, -32768, 32767) & ~1;
      this.ram[readAt] = writeL & 0xff;
      this.ram[(readAt + 1) & 0xffff] = (writeL >> 8) & 0xff;
      this.ram[(readAt + 2) & 0xffff] = writeR & 0xff;
      this.ram[(readAt + 3) & 0xffff] = (writeR >> 8) & 0xff;
    }
    this.echoPos = (this.echoPos + 4) % ringBytes;
    // main + echo return, master volumes, mute
    const mvolL = s8(this.dsp[0x0c]) / 128;
    const mvolR = s8(this.dsp[0x1c]) / 128;
    const evolL = s8(this.dsp[0x2c]) / 128;
    const evolR = s8(this.dsp[0x3c]) / 128;
    let outL = clamp(mainL * mvolL + firL * evolL, -32768, 32767);
    let outR = clamp(mainR * mvolR + firR * evolR, -32768, 32767);
    if (flg & 0x40) { outL = 0; outR = 0; }
    this.counter = this.counter === 0 ? 30719 : this.counter - 1;
    this.samplesRendered++;
    return [outL / 32768, outR / 32768];
  }

  // render n stereo samples at 32khz into interleaved float32,
  // running the cpu 32 cycles per sample.
  render(samples, out) {
    const result = out || new Float32Array(samples * 2);
    for (let i = 0; i < samples; i++) {
      let budget = 32;
      while (budget > 0) {
        const used = this.step();
        this.tickTimers(used);
        budget -= used;
        this.cycles += used;
      }
      const [l, r] = this.renderSample();
      result[i * 2] = l; result[i * 2 + 1] = r;
    }
    return result;
  }

  renderSeconds(seconds) {
    return this.render(Math.round(seconds * SPC_SAMPLE_RATE));
  }
}
