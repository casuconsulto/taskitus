// trackist gbs player engine — clean-room game boy proof.
//
// provenance: implemented from public hardware/format docs only:
// - gbs file layout, load/init/play, bank + timer model:
//   https://www.retrogames.com/music/gbsspec.txt
// - game boy apu behavior (dac, sweep, envelope, length, lfsr,
//   div-apu frame sequencer, high-pass): pan docs audio details
//   https://gbdev.io/pandocs/Audio_details.html
// - sm83 instruction set / registers / interrupts: pan docs cpu
//   https://gbdev.io/pandocs/CPU_Instruction_Set.html
// no emulator source, tables, or coefficients were copied or
// transliterated. see docs/gbs-engine.md for gaps.

export const GBS_SAMPLE_RATE = 44100;
export const GB_CLOCK = 4194304;
const FRAME_CYCLES = 70224; // dmg frame, vblank ~59.7275 hz

export class GbsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function isGbsBytes(buf) {
  return !!buf && buf.length >= 0x70 &&
    buf[0] === 0x47 && buf[1] === 0x42 && buf[2] === 0x53; // "GBS"
}

function cleanStr(bytes) {
  let s = '';
  for (const b of bytes) {
    if (b === 0) break;
    s += String.fromCharCode(b);
  }
  s = s.trim();
  return s === '?' ? '' : s;
}

export function parseGbsHeader(buf) {
  if (!isGbsBytes(buf)) {
    throw new GbsError('not-gbs', 'not a gbs file (missing GBS header)');
  }
  const u16 = (o) => buf[o] | (buf[o + 1] << 8); // little-endian
  const header = {
    version: buf[3],
    songCount: buf[4],
    firstSong: buf[5],
    loadAddr: u16(6),
    initAddr: u16(8),
    playAddr: u16(10),
    stackPtr: u16(12),
    timerModulo: buf[14],
    timerControl: buf[15],
    title: cleanStr(buf.subarray(0x10, 0x30)),
    artist: cleanStr(buf.subarray(0x30, 0x50)),
    copyright: cleanStr(buf.subarray(0x50, 0x70)),
  };
  if (header.version !== 1) {
    throw new GbsError('gbs-version',
      `unsupported gbs version ${header.version}`);
  }
  if (header.songCount < 1) {
    throw new GbsError('gbs-songs', 'gbs header declares no songs');
  }
  if (header.loadAddr < 0x400 || header.loadAddr > 0x7fff ||
      header.initAddr < 0x400 || header.initAddr > 0x7fff ||
      header.playAddr < 0x400 || header.playAddr > 0x7fff) {
    throw new GbsError('gbs-address',
      'gbs load/init/play address outside $400-$7fff');
  }
  if (buf.length <= 0x70) {
    throw new GbsError('gbs-truncated', 'gbs file has no code/data');
  }
  return header;
}

const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
const s8 = (v) => (v & 0x80) ? v - 256 : v;

// duty waveforms, one byte per step, bit = output high.
// 12.5% / 25% / 50% / 75% high.
const DUTY = [
  [0, 0, 0, 0, 0, 0, 0, 1],
  [1, 0, 0, 0, 0, 0, 0, 1],
  [1, 0, 0, 0, 0, 1, 1, 1],
  [0, 1, 1, 1, 1, 1, 1, 0],
];
const NOISE_DIVISORS = [8, 16, 32, 48, 64, 80, 96, 112];
const TIMER_RATES = [4096, 262144, 65536, 16384];
// apu register read masks (write-only bits read back as 1)
const NR_READ_MASK = {
  0x10: 0x80, 0x11: 0x3f, 0x12: 0x00, 0x13: 0xff, 0x14: 0xbf,
  0x16: 0x3f, 0x17: 0x00, 0x18: 0xff, 0x19: 0xbf,
  0x1a: 0x7f, 0x1b: 0xff, 0x1c: 0x9f, 0x1d: 0xff, 0x1e: 0xbf,
  0x20: 0xff, 0x21: 0x00, 0x22: 0x00, 0x23: 0xbf,
  0x24: 0x00, 0x25: 0x00, 0x26: 0x70,
};

function makeChannel(kind) {
  return {
    kind, enabled: false, dac: false, muted: false,
    period: 0, timer: 0, duty: 0, dutyPos: 0,
    volume: 0, envTimer: 0, envPeriod: 0, envDir: 0,
    length: 0, lengthEnable: false,
    sweepPace: 0, sweepNegate: false, sweepShift: 0,
    sweepTimer: 0, sweepEnabled: false, sweepShadow: 0,
    sweepNegateUsed: false,
    waveLevel: 0, wavePos: 0, waveBuffer: 0,
    lfsr: 0x7fff, noiseShift: 0, noiseWidth: false, noiseDiv: 0,
    digital: 0, meter: 0, history: new Float32Array(256),
    historyMin: new Float32Array(256),
    historyMax: new Float32Array(256),
    historyPos: 0, historyPeak: 0, bucketMin: 0, bucketMax: 0,
    snapHistory: new Float32Array(256),
    snapHistoryMin: new Float32Array(256),
    snapHistoryMax: new Float32Array(256),
  };
}

export class GbsEngine {
  constructor() {
    this.bytes = null;
    this.header = null;
    this.metadata = null;
    this.songIndex = 0;
    this.cycles = 0;
    this.nextPlayCycle = 0;
    this.playRateHz = GB_CLOCK / FRAME_CYCLES;
    this.samplesRendered = 0;
    this.voices = [makeChannel('pulse-sweep'), makeChannel('pulse'),
      makeChannel('wave'), makeChannel('noise')];
  }

  load(bytes, songIndex = null) {
    this.bytes = bytes instanceof Uint8Array
      ? bytes : new Uint8Array(bytes);
    this.header = parseGbsHeader(this.bytes);
    const h = this.header;
    const first = clamp((h.firstSong || 1) - 1, 0, h.songCount - 1);
    this.metadata = {
      title: h.title, artist: h.artist, copyright: h.copyright,
      game: h.title, format: 'gbs',
      songCount: h.songCount, firstSong: first,
      durationSeconds: 0, fadeSeconds: 0, // no intrinsic lengths
      subsongs: Array.from({ length: h.songCount }, (_, i) => ({
        index: i, title: `${h.title || 'gbs'} #${i + 1}`,
      })),
    };
    this.selectSong(songIndex === null ? first : songIndex);
    return this.metadata;
  }

  selectSong(index) {
    const h = this.header;
    this.songIndex = clamp(index | 0, 0, h.songCount - 1);
    this.resetMachine();
    // init: A = zero-based song number, SP from header, RET ends.
    this.a = this.songIndex;
    this.sp = h.stackPtr;
    this.pc = h.initAddr;
    this.callSentinel();
    this.runCpu(20_000_000, 'init');
    this.updatePlayRate();
    this.nextPlayCycle = this.cycles +
      Math.round(GB_CLOCK / this.playRateHz);
  }

  resetMachine() {
    this.ram = new Uint8Array(0x10000);
    this.extRam = new Uint8Array(0x8000); // 4 x 8k banks, a000-bfff
    this.romBank = 1;
    this.ramBank = 0;
    this.a = 0; this.f = 0; this.b = 0; this.c = 0;
    this.d = 0; this.e = 0; this.h = 0; this.l = 0;
    this.sp = 0xfffe; this.pc = 0;
    this.ime = false; this.imeDelay = 0; this.halted = false;
    this.cycles = 0;
    this.divCounter = 0;
    this.tima = 0; this.tma = this.header.timerModulo;
    this.tac = this.header.timerControl;
    this.timerCounter = 0;
    this.ifReg = 0; this.ieReg = 0;
    this.frameCycle = 0;
    this.apuRegs = new Uint8Array(0x30);
    this.waveRam = new Uint8Array(16);
    this.apuPower = false;
    this.frameSeqStep = 0;
    this.frameSeqCounter = 0;
    this.hpCapL = 0; this.hpCapR = 0;
    this.voices = [makeChannel('pulse-sweep'), makeChannel('pulse'),
      makeChannel('wave'), makeChannel('noise')];
    // drivers commonly assume apu on; header has no power field.
    this.writeApu(0x26, 0x80);
  }

  // ---- memory -------------------------------------------------
  romByte(virtualAddr) {
    const off = virtualAddr - this.header.loadAddr + 0x70;
    if (off < 0x70 || off >= this.bytes.length) return 0;
    return this.bytes[off];
  }

  read(addr) {
    addr &= 0xffff;
    if (addr < 0x4000) return this.romByte(addr);
    if (addr < 0x8000) {
      return this.romByte(this.romBank * 0x4000 + (addr - 0x4000));
    }
    if (addr >= 0xa000 && addr < 0xc000) {
      return this.extRam[this.ramBank * 0x2000 + (addr - 0xa000)];
    }
    if (addr >= 0xff00 && addr < 0xff80) return this.readIo(addr);
    if (addr === 0xffff) return this.ieReg;
    return this.ram[addr];
  }

  write(addr, value) {
    addr &= 0xffff; value &= 0xff;
    if (addr < 0x2000) return; // ram enable, ignored
    if (addr < 0x4000) { this.romBank = value & 0x7f; return; }
    if (addr < 0x6000) { this.ramBank = value & 0x03; return; }
    if (addr < 0x8000) return; // banking mode, ignored
    if (addr >= 0xa000 && addr < 0xc000) {
      this.extRam[this.ramBank * 0x2000 + (addr - 0xa000)] = value;
      return;
    }
    if (addr >= 0xff00 && addr < 0xff80) {
      this.writeIo(addr, value); return;
    }
    if (addr === 0xffff) { this.ieReg = value; return; }
    this.ram[addr] = value;
    if (addr >= 0xe000 && addr < 0xfe00) {
      this.ram[addr - 0x2000] = value; // echo ram
    }
  }

  readIo(addr) {
    const r = addr - 0xff00;
    if (r === 0x00) return 0xff; // joypad: nothing pressed
    if (r === 0x04) return (this.divCounter >> 8) & 0xff;
    if (r === 0x05) return this.tima;
    if (r === 0x06) return this.tma;
    if (r === 0x07) return 0xf8 | this.tac;
    if (r === 0x0f) return 0xe0 | this.ifReg;
    if (r === 0x40) return 0x91; // lcdc on
    if (r === 0x41) {
      const ly = this.ly();
      const mode = ly >= 144 ? 1 : 2;
      return 0x80 | mode;
    }
    if (r === 0x44) return this.ly();
    if (r >= 0x10 && r <= 0x26) {
      if (r === 0x26) {
        let v = 0x70 | (this.apuPower ? 0x80 : 0);
        this.voices.forEach((ch, i) => {
          if (ch.enabled) v |= (1 << i);
        });
        return v;
      }
      return this.apuRegs[r] | (NR_READ_MASK[r] ?? 0xff);
    }
    if (r >= 0x30 && r <= 0x3f) return this.waveRam[r - 0x30];
    return 0xff;
  }

  writeIo(addr, value) {
    const r = addr - 0xff00;
    if (r === 0x04) { this.divCounter = 0; return; }
    if (r === 0x05) { this.tima = value; return; }
    if (r === 0x06) { this.tma = value; return; }
    if (r === 0x07) { this.tac = value & 0x07; this.updatePlayRate(); return; }
    if (r === 0x0f) { this.ifReg = value & 0x1f; return; }
    if (r >= 0x10 && r <= 0x26) { this.writeApu(r, value); return; }
    if (r >= 0x30 && r <= 0x3f) {
      this.waveRam[r - 0x30] = value; return;
    }
    this.ram[addr] = value;
  }

  ly() {
    return Math.floor(this.frameCycle / 456) % 154;
  }

  updatePlayRate() {
    if (this.tac & 0x04) {
      const rate = TIMER_RATES[this.tac & 0x03];
      this.playRateHz = rate / (256 - this.tma);
    } else {
      this.playRateHz = GB_CLOCK / FRAME_CYCLES;
    this.samplesRendered = 0;
    }
  }

  // ---- apu ----------------------------------------------------
  writeApu(r, value) {
    if (r === 0x26) {
      const power = !!(value & 0x80);
      if (!power && this.apuPower) {
        this.apuRegs.fill(0);
        for (const ch of this.voices) {
          const muted = ch.muted;
          Object.assign(ch, makeChannel(ch.kind));
          ch.muted = muted;
        }
      }
      this.apuPower = power;
      return;
    }
    if (!this.apuPower) return;
    this.apuRegs[r] = value;
    const [c1, c2, c3, c4] = this.voices;
    switch (r) {
      case 0x10: { // nr10 sweep
        const negate = !!(value & 0x08);
        if (!negate && c1.sweepNegateUsed) c1.enabled = false;
        c1.sweepPace = (value >> 4) & 0x07;
        c1.sweepNegate = negate;
        c1.sweepShift = value & 0x07;
        break;
      }
      case 0x11: c1.duty = value >> 6; c1.length = 64 - (value & 0x3f); break;
      case 0x12: this.writeEnvelope(c1, value); break;
      case 0x13: c1.period = (c1.period & 0x700) | value; break;
      case 0x14:
        c1.period = (c1.period & 0xff) | ((value & 0x07) << 8);
        c1.lengthEnable = !!(value & 0x40);
        if (value & 0x80) this.triggerPulse(c1, true);
        break;
      case 0x16: c2.duty = value >> 6; c2.length = 64 - (value & 0x3f); break;
      case 0x17: this.writeEnvelope(c2, value); break;
      case 0x18: c2.period = (c2.period & 0x700) | value; break;
      case 0x19:
        c2.period = (c2.period & 0xff) | ((value & 0x07) << 8);
        c2.lengthEnable = !!(value & 0x40);
        if (value & 0x80) this.triggerPulse(c2, false);
        break;
      case 0x1a:
        c3.dac = !!(value & 0x80);
        if (!c3.dac) c3.enabled = false;
        break;
      case 0x1b: c3.length = 256 - value; break;
      case 0x1c: c3.waveLevel = (value >> 5) & 0x03; break;
      case 0x1d: c3.period = (c3.period & 0x700) | value; break;
      case 0x1e:
        c3.period = (c3.period & 0xff) | ((value & 0x07) << 8);
        c3.lengthEnable = !!(value & 0x40);
        if (value & 0x80) this.triggerWave(c3);
        break;
      case 0x20: c4.length = 64 - (value & 0x3f); break;
      case 0x21: this.writeEnvelope(c4, value); break;
      case 0x22:
        c4.noiseShift = value >> 4;
        c4.noiseWidth = !!(value & 0x08);
        c4.noiseDiv = value & 0x07;
        break;
      case 0x23:
        c4.lengthEnable = !!(value & 0x40);
        if (value & 0x80) this.triggerNoise(c4);
        break;
      default: break; // nr50/nr51 stored in apuRegs
    }
  }

  writeEnvelope(ch, value) {
    ch.volume = value >> 4;
    ch.envDir = (value & 0x08) ? 1 : -1;
    ch.envPeriod = value & 0x07;
    ch.dac = (value & 0xf8) !== 0;
    if (!ch.dac) ch.enabled = false;
  }

  triggerPulse(ch, isSweep) {
    ch.enabled = ch.dac;
    if (ch.length === 0) ch.length = 64;
    ch.timer = (2048 - ch.period) * 4;
    ch.envTimer = ch.envPeriod || 8;
    ch.volume = this.apuRegs[isSweep ? 0x12 : 0x17] >> 4;
    if (isSweep) {
      ch.sweepShadow = ch.period;
      ch.sweepTimer = ch.sweepPace || 8;
      ch.sweepEnabled = ch.sweepPace !== 0 || ch.sweepShift !== 0;
      ch.sweepNegateUsed = false;
      if (ch.sweepShift !== 0) this.sweepCalculate(ch, false);
    }
  }

  triggerWave(ch) {
    ch.enabled = ch.dac;
    if (ch.length === 0) ch.length = 256;
    ch.timer = (2048 - ch.period) * 2;
    ch.wavePos = 0;
  }

  triggerNoise(ch) {
    ch.enabled = ch.dac;
    if (ch.length === 0) ch.length = 64;
    ch.timer = NOISE_DIVISORS[ch.noiseDiv] << ch.noiseShift;
    ch.envTimer = ch.envPeriod || 8;
    ch.volume = this.apuRegs[0x21] >> 4;
    ch.lfsr = 0x7fff;
  }

  sweepCalculate(ch, writeBack) {
    let delta = ch.sweepShadow >> ch.sweepShift;
    if (ch.sweepNegate) {
      delta = -delta;
      ch.sweepNegateUsed = true;
    }
    const next = ch.sweepShadow + delta;
    if (next > 2047) {
      ch.enabled = false;
      return next;
    }
    if (writeBack && ch.sweepShift !== 0) {
      ch.sweepShadow = clamp(next, 0, 2047);
      ch.period = ch.sweepShadow;
    }
    return next;
  }

  clockLength() {
    for (const ch of this.voices) {
      if (ch.lengthEnable && ch.length > 0) {
        ch.length--;
        if (ch.length === 0) ch.enabled = false;
      }
    }
  }

  clockEnvelope() {
    for (const ch of [this.voices[0], this.voices[1], this.voices[3]]) {
      if (ch.envPeriod === 0) continue;
      if (--ch.envTimer <= 0) {
        ch.envTimer = ch.envPeriod;
        const next = ch.volume + ch.envDir;
        if (next >= 0 && next <= 15) ch.volume = next;
      }
    }
  }

  clockSweep() {
    const ch = this.voices[0];
    if (--ch.sweepTimer <= 0) {
      ch.sweepTimer = ch.sweepPace || 8;
      if (ch.sweepEnabled && ch.sweepPace !== 0) {
        this.sweepCalculate(ch, true);
        if (ch.enabled) this.sweepCalculate(ch, false);
      }
    }
  }

  // advance apu + timers by cpu cycles
  tick(cycles) {
    this.cycles += cycles;
    this.divCounter = (this.divCounter + cycles) & 0xffff;
    // timer interrupt source
    if (this.tac & 0x04) {
      const period = GB_CLOCK / TIMER_RATES[this.tac & 0x03];
      this.timerCounter += cycles;
      while (this.timerCounter >= period) {
        this.timerCounter -= period;
        this.tima = (this.tima + 1) & 0xff;
        if (this.tima === 0) {
          this.tima = this.tma;
          this.ifReg |= 0x04;
        }
      }
    }
    // frame / vblank
    this.frameCycle += cycles;
    while (this.frameCycle >= FRAME_CYCLES) {
      this.frameCycle -= FRAME_CYCLES;
      this.ifReg |= 0x01;
    }
    // div-apu frame sequencer at 512 hz
    this.frameSeqCounter += cycles;
    while (this.frameSeqCounter >= GB_CLOCK / 512) {
      this.frameSeqCounter -= GB_CLOCK / 512;
      const step = this.frameSeqStep;
      if (step % 2 === 0) this.clockLength();
      if (step === 2 || step === 6) this.clockSweep();
      if (step === 7) this.clockEnvelope();
      this.frameSeqStep = (step + 1) & 7;
    }
    // channel generation timers
    for (let i = 0; i < 4; i++) {
      const ch = this.voices[i];
      if (!ch.enabled) { ch.digital = 0; continue; }
      ch.timer -= cycles;
      let guard = 0;
      while (ch.timer <= 0 && guard++ < 4096) {
        if (i < 2) {
          ch.timer += Math.max(4, (2048 - ch.period) * 4);
          ch.dutyPos = (ch.dutyPos + 1) & 7;
        } else if (i === 2) {
          ch.timer += Math.max(2, (2048 - ch.period) * 2);
          ch.wavePos = (ch.wavePos + 1) & 31;
          const byte = this.waveRam[ch.wavePos >> 1];
          ch.waveBuffer = (ch.wavePos & 1) ? (byte & 0x0f) : (byte >> 4);
        } else {
          const period = NOISE_DIVISORS[ch.noiseDiv] << ch.noiseShift;
          if (period <= 0 || ch.noiseShift >= 14) {
            ch.timer = GB_CLOCK; break; // lfsr receives no clocks
          }
          ch.timer += period;
          const bit = ((ch.lfsr & 1) ^ ((ch.lfsr >> 1) & 1)) ^ 1;
          ch.lfsr = (ch.lfsr >> 1) | (bit << 14);
          if (ch.noiseWidth) {
            ch.lfsr = (ch.lfsr & ~(1 << 6)) | (bit << 6);
          }
        }
      }
      if (i < 2) {
        ch.digital = DUTY[ch.duty][ch.dutyPos] ? ch.volume : 0;
      } else if (i === 2) {
        const shift = [4, 0, 1, 2][ch.waveLevel];
        ch.digital = ch.waveBuffer >> shift;
      } else {
        ch.digital = (ch.lfsr & 1) === 0 ? ch.volume : 0;
      }
    }
  }

  sample() {
    if (!this.apuPower) return [0, 0];
    const nr50 = this.apuRegs[0x24];
    const nr51 = this.apuRegs[0x25];
    const volL = ((nr50 >> 4) & 0x07) + 1;
    const volR = (nr50 & 0x07) + 1;
    let left = 0, right = 0, anyDac = false;
    for (let i = 0; i < 4; i++) {
      const ch = this.voices[i];
      if (ch.dac) anyDac = true;
      const analog = ch.dac && !ch.muted
        ? (7.5 - ch.digital) / 7.5 : 0;
      ch.meter = Math.max(Math.abs(analog), ch.meter * 0.995);
      // stage history: peak-bucket decimation to ~2khz, 256pt
      // = ~128ms window like spc. raw 128 samples was 2.9ms of
      // aliased square wave jumping per chunk (oz chunky viz).
      if (Math.abs(analog) > Math.abs(ch.historyPeak)) {
        ch.historyPeak = analog;
      }
      // min/max envelope per bucket: gb dac output is
      // unipolar with dc offset (digital 0 = +1), peak-abs
      // alone pinned the stage baseline to the top (oz dec
      // 21). envelope lets the stage dc-remove honestly.
      if (analog < ch.bucketMin) ch.bucketMin = analog;
      if (analog > ch.bucketMax) ch.bucketMax = analog;
      if (nr51 & (1 << (i + 4))) left += analog;
      if (nr51 & (1 << i)) right += analog;
    }
    this.samplesRendered++;
    if (this.samplesRendered % 22 === 0) {
      for (const ch of this.voices) {
        ch.history[ch.historyPos] = ch.historyPeak;
        ch.historyMin[ch.historyPos] = ch.bucketMin;
        ch.historyMax[ch.historyPos] = ch.bucketMax;
        ch.historyPeak = 0; ch.bucketMin = 0; ch.bucketMax = 0;
        ch.historyPos = (ch.historyPos + 1) & 255;
      }
    }
    left = left / 4 * (volL / 8);
    right = right / 4 * (volR / 8);
    // dmg high-pass, capacitor form from pan docs, adapted rate
    if (anyDac) {
      const k = 0.996;
      const outL = left - this.hpCapL;
      this.hpCapL = left - outL * k;
      const outR = right - this.hpCapR;
      this.hpCapR = right - outR * k;
      return [outL, outR];
    }
    this.hpCapL = 0; this.hpCapR = 0;
    return [0, 0];
  }

  // ---- cpu ----------------------------------------------------
  get af() { return (this.a << 8) | this.f; }
  set af(v) { this.a = (v >> 8) & 0xff; this.f = v & 0xf0; }
  get bc() { return (this.b << 8) | this.c; }
  set bc(v) { this.b = (v >> 8) & 0xff; this.c = v & 0xff; }
  get de() { return (this.d << 8) | this.e; }
  set de(v) { this.d = (v >> 8) & 0xff; this.e = v & 0xff; }
  get hl() { return (this.h << 8) | this.l; }
  set hl(v) { this.h = (v >> 8) & 0xff; this.l = v & 0xff; }

  fetch() {
    const v = this.read(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    return v;
  }
  fetch16() {
    const lo = this.fetch();
    return lo | (this.fetch() << 8);
  }
  push(v) {
    this.sp = (this.sp - 1) & 0xffff;
    this.write(this.sp, (v >> 8) & 0xff);
    this.sp = (this.sp - 1) & 0xffff;
    this.write(this.sp, v & 0xff);
  }
  pop() {
    const lo = this.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    const hi = this.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    return lo | (hi << 8);
  }

  callSentinel() {
    this.sentinelSp = this.sp;
    this.push(0x0000);
  }

  runCpu(budget, label) {
    let spent = 0;
    while (spent < budget) {
      if (this.pc === 0x0000 && this.sp === this.sentinelSp) return;
      const cycles = this.stepCpu();
      spent += cycles;
      this.tick(cycles);
    }
    throw new GbsError('gbs-cpu-budget',
      `gbs ${label} routine did not return (cpu budget exceeded)`);
  }

  setFlags(z, n, h, c) {
    this.f = (z ? 0x80 : 0) | (n ? 0x40 : 0) |
      (h ? 0x20 : 0) | (c ? 0x10 : 0);
  }
  get flagZ() { return !!(this.f & 0x80); }
  get flagC() { return !!(this.f & 0x10); }

  alu(op, value) {
    const a = this.a;
    switch (op) {
      case 0: { // add
        const r = a + value;
        this.setFlags((r & 0xff) === 0, 0,
          ((a & 0xf) + (value & 0xf)) > 0xf, r > 0xff);
        this.a = r & 0xff; break;
      }
      case 1: { // adc
        const carry = this.flagC ? 1 : 0;
        const r = a + value + carry;
        this.setFlags((r & 0xff) === 0, 0,
          ((a & 0xf) + (value & 0xf) + carry) > 0xf, r > 0xff);
        this.a = r & 0xff; break;
      }
      case 2: { // sub
        const r = a - value;
        this.setFlags((r & 0xff) === 0, 1,
          (a & 0xf) < (value & 0xf), r < 0);
        this.a = r & 0xff; break;
      }
      case 3: { // sbc
        const carry = this.flagC ? 1 : 0;
        const r = a - value - carry;
        this.setFlags((r & 0xff) === 0, 1,
          (a & 0xf) < (value & 0xf) + carry, r < 0);
        this.a = r & 0xff; break;
      }
      case 4: // and
        this.a = a & value;
        this.setFlags(this.a === 0, 0, 1, 0); break;
      case 5: // xor
        this.a = a ^ value;
        this.setFlags(this.a === 0, 0, 0, 0); break;
      case 6: // or
        this.a = a | value;
        this.setFlags(this.a === 0, 0, 0, 0); break;
      case 7: { // cp
        const r = a - value;
        this.setFlags((r & 0xff) === 0, 1,
          (a & 0xf) < (value & 0xf), r < 0);
        break;
      }
    }
  }

  inc8(v) {
    const r = (v + 1) & 0xff;
    this.f = (this.f & 0x10) | (r === 0 ? 0x80 : 0) |
      ((v & 0xf) === 0xf ? 0x20 : 0);
    return r;
  }
  dec8(v) {
    const r = (v - 1) & 0xff;
    this.f = (this.f & 0x10) | 0x40 | (r === 0 ? 0x80 : 0) |
      ((v & 0xf) === 0 ? 0x20 : 0);
    return r;
  }
  addHl(v) {
    const hl = this.hl;
    const r = hl + v;
    this.f = (this.f & 0x80) |
      (((hl & 0xfff) + (v & 0xfff)) > 0xfff ? 0x20 : 0) |
      (r > 0xffff ? 0x10 : 0);
    this.hl = r & 0xffff;
  }
  addSpE(e) {
    const sp = this.sp;
    const r = (sp + e) & 0xffff;
    this.setFlags(0, 0,
      ((sp & 0xf) + (e & 0xf)) > 0xf,
      ((sp & 0xff) + (e & 0xff)) > 0xff);
    return r;
  }

  regGet(i) {
    switch (i) {
      case 0: return this.b; case 1: return this.c;
      case 2: return this.d; case 3: return this.e;
      case 4: return this.h; case 5: return this.l;
      case 6: return this.read(this.hl);
      default: return this.a;
    }
  }
  regSet(i, v) {
    v &= 0xff;
    switch (i) {
      case 0: this.b = v; break; case 1: this.c = v; break;
      case 2: this.d = v; break; case 3: this.e = v; break;
      case 4: this.h = v; break; case 5: this.l = v; break;
      case 6: this.write(this.hl, v); break;
      default: this.a = v; break;
    }
  }
  pairGet(i) {
    return [this.bc, this.de, this.hl, this.sp][i];
  }
  pairSet(i, v) {
    v &= 0xffff;
    if (i === 0) this.bc = v;
    else if (i === 1) this.de = v;
    else if (i === 2) this.hl = v;
    else this.sp = v;
  }
  stackPairGet(i) {
    return [this.bc, this.de, this.hl, this.af][i];
  }
  stackPairSet(i, v) {
    if (i === 0) this.bc = v;
    else if (i === 1) this.de = v;
    else if (i === 2) this.hl = v;
    else this.af = v;
  }
  cond(i) {
    return [!this.flagZ, this.flagZ, !this.flagC, this.flagC][i];
  }

  serviceInterrupts() {
    const pending = this.ieReg & this.ifReg & 0x1f;
    if (!pending) return 0;
    if (this.halted) this.halted = false;
    if (!this.ime) return 0;
    for (let i = 0; i < 5; i++) {
      if (pending & (1 << i)) {
        this.ifReg &= ~(1 << i);
        this.ime = false;
        this.push(this.pc);
        this.pc = 0x40 + i * 8;
        return 20;
      }
    }
    return 0;
  }

  stepCpu() {
    const irq = this.serviceInterrupts();
    if (irq) return irq;
    if (this.halted) return 4;
    if (this.imeDelay > 0 && --this.imeDelay === 0) this.ime = true;
    const op = this.fetch();

    // ld r,r' and halt
    if (op >= 0x40 && op <= 0x7f) {
      if (op === 0x76) { this.halted = true; return 4; }
      const dst = (op >> 3) & 7, src = op & 7;
      this.regSet(dst, this.regGet(src));
      return (dst === 6 || src === 6) ? 8 : 4;
    }
    // alu a,r
    if (op >= 0x80 && op <= 0xbf) {
      const src = op & 7;
      this.alu((op >> 3) & 7, this.regGet(src));
      return src === 6 ? 8 : 4;
    }
    // ld r,n / inc r / dec r
    if ((op & 0xc7) === 0x06) {
      const r = (op >> 3) & 7;
      this.regSet(r, this.fetch());
      return r === 6 ? 12 : 8;
    }
    if ((op & 0xc7) === 0x04) {
      const r = (op >> 3) & 7;
      this.regSet(r, this.inc8(this.regGet(r)));
      return r === 6 ? 12 : 4;
    }
    if ((op & 0xc7) === 0x05) {
      const r = (op >> 3) & 7;
      this.regSet(r, this.dec8(this.regGet(r)));
      return r === 6 ? 12 : 4;
    }
    // 16-bit loads / inc / dec / add hl
    if ((op & 0xcf) === 0x01) {
      this.pairSet((op >> 4) & 3, this.fetch16()); return 12;
    }
    if ((op & 0xcf) === 0x03) {
      const i = (op >> 4) & 3;
      this.pairSet(i, (this.pairGet(i) + 1) & 0xffff); return 8;
    }
    if ((op & 0xcf) === 0x0b) {
      const i = (op >> 4) & 3;
      this.pairSet(i, (this.pairGet(i) - 1) & 0xffff); return 8;
    }
    if ((op & 0xcf) === 0x09) {
      this.addHl(this.pairGet((op >> 4) & 3)); return 8;
    }
    // ret cc / jp cc / call cc / alu n / rst
    if ((op & 0xe7) === 0xc0) {
      if (this.cond((op >> 3) & 3)) {
        this.pc = this.pop(); return 20;
      }
      return 8;
    }
    if ((op & 0xe7) === 0xc2) {
      const addr = this.fetch16();
      if (this.cond((op >> 3) & 3)) { this.pc = addr; return 16; }
      return 12;
    }
    if ((op & 0xe7) === 0xc4) {
      const addr = this.fetch16();
      if (this.cond((op >> 3) & 3)) {
        this.push(this.pc); this.pc = addr; return 24;
      }
      return 12;
    }
    if ((op & 0xc7) === 0xc6) {
      this.alu((op >> 3) & 7, this.fetch()); return 8;
    }
    if ((op & 0xc7) === 0xc7) {
      this.push(this.pc);
      this.pc = op & 0x38;
      return 16;
    }
    if ((op & 0xcf) === 0xc1) {
      this.stackPairSet((op >> 4) & 3, this.pop()); return 12;
    }
    if ((op & 0xcf) === 0xc5) {
      this.push(this.stackPairGet((op >> 4) & 3)); return 16;
    }
    // jr cc,e
    if (op === 0x18 || (op & 0xe7) === 0x20) {
      const e = s8(this.fetch());
      if (op === 0x18 || this.cond((op >> 3) & 3)) {
        this.pc = (this.pc + e) & 0xffff; return 12;
      }
      return 8;
    }

    switch (op) {
      case 0x00: return 4; // nop
      case 0x10: this.fetch(); return 4; // stop
      case 0x02: this.write(this.bc, this.a); return 8;
      case 0x12: this.write(this.de, this.a); return 8;
      case 0x0a: this.a = this.read(this.bc); return 8;
      case 0x1a: this.a = this.read(this.de); return 8;
      case 0x22: this.write(this.hl, this.a);
        this.hl = (this.hl + 1) & 0xffff; return 8;
      case 0x2a: this.a = this.read(this.hl);
        this.hl = (this.hl + 1) & 0xffff; return 8;
      case 0x32: this.write(this.hl, this.a);
        this.hl = (this.hl - 1) & 0xffff; return 8;
      case 0x3a: this.a = this.read(this.hl);
        this.hl = (this.hl - 1) & 0xffff; return 8;
      case 0x08: { // ld (nn),sp
        const addr = this.fetch16();
        this.write(addr, this.sp & 0xff);
        this.write((addr + 1) & 0xffff, this.sp >> 8);
        return 20;
      }
      case 0x07: { // rlca
        const c = this.a >> 7;
        this.a = ((this.a << 1) | c) & 0xff;
        this.setFlags(0, 0, 0, c); return 4;
      }
      case 0x0f: { // rrca
        const c = this.a & 1;
        this.a = (this.a >> 1) | (c << 7);
        this.setFlags(0, 0, 0, c); return 4;
      }
      case 0x17: { // rla
        const c = this.a >> 7;
        this.a = ((this.a << 1) | (this.flagC ? 1 : 0)) & 0xff;
        this.setFlags(0, 0, 0, c); return 4;
      }
      case 0x1f: { // rra
        const c = this.a & 1;
        this.a = (this.a >> 1) | (this.flagC ? 0x80 : 0);
        this.setFlags(0, 0, 0, c); return 4;
      }
      case 0x27: { // daa
        let a = this.a;
        if (!(this.f & 0x40)) {
          if (this.flagC || a > 0x99) { a += 0x60; this.f |= 0x10; }
          if ((this.f & 0x20) || (a & 0x0f) > 0x09) a += 0x06;
        } else {
          if (this.flagC) a -= 0x60;
          if (this.f & 0x20) a -= 0x06;
        }
        this.a = a & 0xff;
        this.f = (this.f & 0x50) | (this.a === 0 ? 0x80 : 0);
        return 4;
      }
      case 0x2f: this.a ^= 0xff; this.f |= 0x60; return 4; // cpl
      case 0x37: this.f = (this.f & 0x80) | 0x10; return 4; // scf
      case 0x3f: // ccf
        this.f = (this.f & 0x80) | (this.flagC ? 0 : 0x10); return 4;
      case 0xc3: this.pc = this.fetch16(); return 16; // jp nn
      case 0xe9: this.pc = this.hl; return 4; // jp hl
      case 0xcd: { // call nn
        const addr = this.fetch16();
        this.push(this.pc); this.pc = addr; return 24;
      }
      case 0xc9: this.pc = this.pop(); return 16; // ret
      case 0xd9: this.pc = this.pop(); this.ime = true; return 16; // reti
      case 0xe0: this.write(0xff00 + this.fetch(), this.a); return 12;
      case 0xf0: this.a = this.read(0xff00 + this.fetch()); return 12;
      case 0xe2: this.write(0xff00 + this.c, this.a); return 8;
      case 0xf2: this.a = this.read(0xff00 + this.c); return 8;
      case 0xea: this.write(this.fetch16(), this.a); return 16;
      case 0xfa: this.a = this.read(this.fetch16()); return 16;
      case 0xe8: this.sp = this.addSpE(s8(this.fetch())); return 16;
      case 0xf8: this.hl = this.addSpE(s8(this.fetch())); return 12;
      case 0xf9: this.sp = this.hl; return 8;
      case 0xf3: this.ime = false; this.imeDelay = 0; return 4; // di
      case 0xfb: this.imeDelay = 2; return 4; // ei
      case 0xcb: return this.stepCb();
      default:
        throw new GbsError('gbs-opcode',
          `invalid sm83 opcode $${op.toString(16).padStart(2, '0')}`);
    }
  }

  stepCb() {
    const op = this.fetch();
    const r = op & 7;
    const group = op >> 6;
    const bit = (op >> 3) & 7;
    let v = this.regGet(r);
    if (group === 1) { // bit
      this.f = (this.f & 0x10) | 0x20 |
        ((v & (1 << bit)) === 0 ? 0x80 : 0);
      return r === 6 ? 12 : 8;
    }
    if (group === 2) { // res
      v &= ~(1 << bit);
    } else if (group === 3) { // set
      v |= (1 << bit);
    } else {
      let carry = 0;
      switch (bit) {
        case 0: carry = v >> 7; v = ((v << 1) | carry) & 0xff; break; // rlc
        case 1: carry = v & 1; v = (v >> 1) | (carry << 7); break; // rrc
        case 2: carry = v >> 7;
          v = ((v << 1) | (this.flagC ? 1 : 0)) & 0xff; break; // rl
        case 3: carry = v & 1;
          v = (v >> 1) | (this.flagC ? 0x80 : 0); break; // rr
        case 4: carry = v >> 7; v = (v << 1) & 0xff; break; // sla
        case 5: carry = v & 1; v = (v >> 1) | (v & 0x80); break; // sra
        case 6: v = ((v & 0x0f) << 4) | (v >> 4); carry = 0; break; // swap
        case 7: carry = v & 1; v = v >> 1; break; // srl
      }
      this.setFlags(v === 0, 0, 0, carry);
    }
    this.regSet(r, v);
    return r === 6 ? 16 : 8;
  }

  // ---- rendering ----------------------------------------------
  callPlay() {
    this.sp = this.header.stackPtr;
    this.pc = this.header.playAddr;
    this.callSentinel();
    this.runCpu(2_000_000, 'play');
    this.updatePlayRate();
  }

  render(frames) {
    const out = new Float32Array(frames * 2);
    const cyclesPerSample = GB_CLOCK / GBS_SAMPLE_RATE;
    let cycleDebt = 0;
    for (let i = 0; i < frames; i++) {
      cycleDebt += cyclesPerSample;
      let advance = Math.floor(cycleDebt);
      cycleDebt -= advance;
      while (advance > 0) {
        if (this.cycles >= this.nextPlayCycle) {
          this.callPlay();
          this.nextPlayCycle = this.cycles +
            Math.round(GB_CLOCK / this.playRateHz);
          continue;
        }
        const step = Math.min(advance,
          Math.max(1, this.nextPlayCycle - this.cycles));
        this.tick(step);
        advance -= step;
      }
      const [l, r] = this.sample();
      out[i * 2] = l;
      out[i * 2 + 1] = r;
    }
    return out;
  }

  setVoiceMuted(index, muted) {
    if (this.voices[index]) this.voices[index].muted = !!muted;
  }

  voiceSnapshot() {
    const nr51 = this.apuRegs[0x25];
    const names = ['pulse 1 · sweep', 'pulse 2', 'wave', 'noise'];
    return this.voices.map((ch, i) => {
      const history = ch.snapHistory; // reused, stage reads now
      const historyMin = ch.snapHistoryMin;
      const historyMax = ch.snapHistoryMax;
      for (let j = 0; j < 256; j++) {
        const at = (ch.historyPos + j) & 255;
        history[j] = ch.history[at];
        historyMin[j] = ch.historyMin[at];
        historyMax[j] = ch.historyMax[at];
      }
      return {
        index: i, name: names[i], kind: ch.kind,
        enabled: ch.enabled, dac: ch.dac, muted: ch.muted,
        volume: ch.volume, period: ch.period,
        frequency: i < 3 && ch.period < 2048
          ? (i === 2 ? 65536 : 131072) / (2048 - ch.period) : 0,
        duty: ch.duty, waveLevel: ch.waveLevel,
        panLeft: !!(nr51 & (1 << (i + 4))),
        panRight: !!(nr51 & (1 << i)),
        meter: ch.meter, waveform: history, historyMin, historyMax,
        dcOffset: true,
      };
    });
  }
}
