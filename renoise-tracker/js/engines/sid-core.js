// sid-core.js — clean-room SID/PSID/RSID player engine core.
// implemented from public documentation only: HVSC SID file
// format description (psid/rsid v1-v5), MOS 6581/8580 register
// documentation, C64 memory map / CIA / VIC register docs,
// 6502/6510 instruction references. no emulator source/tables
// copied; sidplayfp/resid (gpl) not used. deterministic,
// dom-free, worklet-ready.
export const SID_SAMPLE_RATE = 44100;
const CPU_PAL = 985248, CPU_NTSC = 1022727;
const FRAME_PAL = 312 * 63, FRAME_NTSC = 263 * 65;
const SENTINEL = 0xfff1;
// envelope rate periods in cpu cycles, attack/decay/release
// register value 0-15 (hardware documentation values).
const ENV_RATES = [9, 32, 63, 95, 149, 220, 267, 313, 392,
  977, 1954, 3126, 3907, 11720, 19531, 31251];

export function isSidBytes(b) {
  if (!b || b.length < 4) return false;
  const m = String.fromCharCode(b[0], b[1], b[2], b[3]);
  return m === 'PSID' || m === 'RSID';
}
const be16 = (b, o) => (b[o] << 8) | b[o + 1];
const err = (msg, code) => Object.assign(new Error(msg), { code });
function win1252(b, o, n) {
  let end = o;
  while (end < o + n && end < b.length && b[end]) end++;
  return new TextDecoder('windows-1252')
    .decode(b.slice(o, end)).trim();
}
function sidAddress(byte) {
  const ok = byte && !(byte & 1) &&
    ((byte >= 0x42 && byte <= 0x7e) ||
     (byte >= 0xe0 && byte <= 0xfe));
  return ok ? 0xd000 + (byte << 4) : 0;
}
const MODEL = ['unknown', '6581', '8580', '6581/8580'];

export function parseSidHeader(bytes) {
  if (!isSidBytes(bytes)) throw err('not a sid file', 'bad-magic');
  if (bytes.length < 0x76) throw err('truncated sid header',
    'truncated');
  const magic = String.fromCharCode(...bytes.slice(0, 4));
  const version = be16(bytes, 4);
  if (version < 1 || version > 5)
    throw err(`unsupported sid version ${version}`, 'bad-version');
  const dataOffset = be16(bytes, 6) ||
    (version === 1 ? 0x76 : 0x7c);
  if (dataOffset >= bytes.length)
    throw err('truncated sid data', 'truncated');
  const songs = Math.max(1, Math.min(256, be16(bytes, 14) || 1));
  const startSong = Math.max(1,
    Math.min(songs, be16(bytes, 16) || 1));
  const speed = ((bytes[18] << 24) | (bytes[19] << 16) |
    (bytes[20] << 8) | bytes[21]) >>> 0;
  // metadata: v5 variable-length strings in the 96-byte area,
  // falling back to fixed 32-byte fields (spec rule).
  let title = win1252(bytes, 22, 32);
  let artist = win1252(bytes, 54, 32);
  let released = win1252(bytes, 86, 32);
  if (version >= 5) {
    const area = bytes.slice(22, 118);
    const fields = [];
    let i = 0;
    while (i < area.length && fields.length < 3) {
      while (i < area.length && !area[i]) i++;
      if (i >= area.length) break;
      let j = i;
      while (j < area.length && area[j]) j++;
      fields.push(new TextDecoder('windows-1252')
        .decode(area.slice(i, j)).trim());
      i = j + 1;
    }
    if (fields.length === 3 && fields.every(Boolean))
      [title, artist, released] = fields;
  }
  const flags = version >= 2 ? be16(bytes, 0x76) : 0;
  const clockFlag = (flags >> 2) & 3;
  const clock = clockFlag === 2 ? 'ntsc' : 'pal';
  const modelFlag = (flags >> 4) & 3;
  const model = modelFlag === 2 ? '8580' : '6581';
  const rsid = magic === 'RSID';
  const loadField = be16(bytes, 8);
  const initAddress = be16(bytes, 10);
  const playAddress = be16(bytes, 12);
  if (rsid && (loadField !== 0 || playAddress !== 0 || speed !== 0))
    throw err('invalid rsid header (load/play/speed must be 0)',
      'bad-rsid');
  // v5 embedded song lengths: final songs*4 bytes, bcd.
  let payloadEnd = bytes.length;
  const durations = new Array(songs).fill(0);
  if (version >= 5 && (flags & 0x400)) {
    payloadEnd -= songs * 4;
    const bcd = (v) => (v >> 4) * 10 + (v & 15);
    for (let s = 0; s < songs; s++) {
      const o = payloadEnd + s * 4;
      if (o + 4 > bytes.length) break;
      const mm = bcd(bytes[o]), ss = bcd(bytes[o + 1]);
      const ms = bcd(bytes[o + 2]) * 100 + bcd(bytes[o + 3]);
      durations[s] = (mm * 60 + ss) * 1000 + ms;
    }
  }
  let payload = bytes.slice(dataOffset, payloadEnd);
  let loadAddress = loadField;
  if (loadAddress === 0) {
    if (payload.length < 2)
      throw err('truncated sid data', 'truncated');
    loadAddress = payload[0] | (payload[1] << 8);
    payload = payload.slice(2);
  }
  if (rsid && loadAddress < 0x07e8)
    throw err('invalid rsid load address', 'bad-rsid');
  // chips: primary + multi-sid v3/v4 addresses, v5 config.
  const chips = [{ address: 0xd400, model }];
  const warnings = [];
  if (version === 3 || version === 4) {
    const a2 = sidAddress(bytes[0x7a]);
    if (a2) chips.push({ address: a2,
      model: MODEL[(flags >> 6) & 3] === '8580' ? '8580' : model });
    if (version === 4) {
      const a3 = sidAddress(bytes[0x7b]);
      if (a3 && a3 !== a2) chips.push({ address: a3,
        model: MODEL[(flags >> 8) & 3] === '8580' ? '8580' : model });
    }
  } else if (version >= 5 && bytes[0x7a]) {
    const count = bytes[0x7a] & 15;
    const config = bytes[0x7a] >> 4;
    const steps = [[0x20], [0x40], [0x80], [0x100],
      [0x20, 0x60], [0x20, 0xe0], [0x100, 0x300]][config] || [0x20];
    let addr = sidAddress(bytes[0x7b]) ||
      (0xd400 + steps[0] > 0xd7e0 ? 0xde00 : 0xd400 + steps[0]);
    let stepIdx = sidAddress(bytes[0x7b]) ? 0 : 1;
    for (let c = 1; c < count && c < 15; c++) {
      if (addr > 0xdfe0) break;
      chips.push({ address: addr, model });
      let next = addr + steps[stepIdx % steps.length];
      stepIdx++;
      if (next > 0xd7e0 && next < 0xde00)
        next = 0xde00 + (next - 0xd7e0 - 0x20);
      addr = next;
    }
    if (count > 3) warnings.push(
      `multi-sid x${count}: first 3 chips sound, rest named gap`);
  }
  if (flags & 0x800) warnings.push('fm opl required (silent gap)');
  if (rsid) warnings.push('rsid: real c64 environment emulation');
  const playSidSpecific = !!(flags & 2);
  const speedFor = (i) => {
    if (rsid) return 'irq';
    const bit = (version === 1 || playSidSpecific)
      ? i % 32 : Math.min(i, 31);
    return (speed >>> bit) & 1 ? 'cia' : 'vbi';
  };
  return {
    magic, rsid, version, dataOffset, loadAddress,
    initAddress: initAddress || loadAddress,
    playAddress, songs, startSong: startSong - 1, speed,
    title, artist, released, flags, clock, clockFlag,
    model, modelFlag, chips: chips.slice(0, 3),
    chipCount: chips.length, warnings,
    musPlayer: !!(flags & 1),
    c64Basic: rsid && !!(flags & 2),
    playSidSpecific, payload,
    subsongs: Array.from({ length: songs }, (_, i) => ({
      index: i, title: '', durationMs: durations[i],
      speed: speedFor(i) })),
  };
}

class SidVoice {
  constructor() { this.reset(); }
  reset() {
    this.phase = 0; this.env = 0; this.envState = 'release';
    this.rateCounter = 0; this.expCounter = 0;
    this.lfsr = 0x7ffff8; this.gate = false;
  }
}
class SidChip {
  constructor(model) {
    this.model = model;
    this.regs = new Uint8Array(25);
    this.voices = [new SidVoice(), new SidVoice(), new SidVoice()];
    this.lp = 0; this.bp = 0;
  }
  reset() {
    this.regs.fill(0);
    this.voices.forEach((v) => v.reset());
    this.lp = 0; this.bp = 0;
  }
  write(reg, v) {
    reg &= 31;
    if (reg >= 25) return;
    this.regs[reg] = v;
    if (reg % 7 === 4 && reg < 21) {
      const voice = this.voices[reg / 7 | 0];
      const gate = !!(v & 1);
      if (gate && !voice.gate) voice.envState = 'attack';
      if (!gate && voice.gate) voice.envState = 'release';
      voice.gate = gate;
      if (v & 8) { voice.phase = 0; voice.lfsr = 0x7ffff8; }
    }
  }
  read(reg) {
    reg &= 31;
    if (reg === 27) return this.waveform(2) >> 4;
    if (reg === 28) return this.voices[2].env;
    if (reg >= 25) return 0xff; // pot x/y unconnected
    return this.regs[reg];
  }
  freq(v) { return this.regs[v * 7] | (this.regs[v * 7 + 1] << 8); }
  freqHz(v, cpuHz) { return cpuHz * this.freq(v) / 16777216; }
  waveform(v) {
    const voice = this.voices[v];
    const ctrl = this.regs[v * 7 + 4];
    if (ctrl & 8) return 0;
    const top = voice.phase >> 12;
    const prev = this.voices[(v + 2) % 3];
    let out = 0xfff, any = false, count = 0;
    if (ctrl & 0x10) { // triangle (+ ring mod)
      let tri = (voice.phase & 0x800000) ? top ^ 0xfff : top;
      if ((ctrl & 4) && (prev.phase & 0x800000)) tri ^= 0xfff;
      out &= tri; any = true; count++;
    }
    if (ctrl & 0x20) { out &= top; any = true; count++; }
    if (ctrl & 0x40) {
      const pw = this.regs[v * 7 + 2] |
        ((this.regs[v * 7 + 3] & 15) << 8);
      out &= top >= pw ? 0xfff : 0; any = true; count++;
    }
    if (ctrl & 0x80) {
      const l = voice.lfsr;
      out &= ((l >> 22) & 1) << 11 | ((l >> 20) & 1) << 10 |
        ((l >> 16) & 1) << 9 | ((l >> 13) & 1) << 8 |
        ((l >> 11) & 1) << 7 | ((l >> 7) & 1) << 6 |
        ((l >> 4) & 1) << 5 | ((l >> 0) & 1) << 4;
      any = true; count++;
    }
    if (!any) return 0;
    // combined waveforms: dac and-ing; 6581 combinations are
    // much quieter than 8580 (documented model difference).
    if (count > 1) out *= this.model === '8580' ? 0.9 : 0.55;
    return out;
  }
  voiceOut(v) {
    const voice = this.voices[v];
    return ((this.waveform(v) / 4095) - 0.5) * 2 *
      (voice.env / 255);
  }
  tickEnvelope(v, cycles) {
    const voice = this.voices[v];
    const ad = this.regs[v * 7 + 5], sr = this.regs[v * 7 + 6];
    let left = cycles;
    while (left > 0) {
      const rate = voice.envState === 'attack'
        ? ENV_RATES[ad >> 4]
        : voice.envState === 'decay'
          ? ENV_RATES[ad & 15] : ENV_RATES[sr & 15];
      const expDiv = voice.envState === 'attack' ? 1
        : voice.env > 128 ? 1 : voice.env > 64 ? 2
        : voice.env > 32 ? 4 : voice.env > 16 ? 8
        : voice.env > 8 ? 16 : 30;
      const period = rate * expDiv;
      const step = Math.min(left, period - voice.rateCounter);
      voice.rateCounter += step; left -= step;
      if (voice.rateCounter < period) break;
      voice.rateCounter = 0;
      if (voice.envState === 'attack') {
        if (voice.env < 255) voice.env++;
        if (voice.env >= 255) voice.envState = 'decay';
      } else if (voice.envState === 'decay') {
        const sustain = (sr >> 4) * 17;
        if (voice.env > sustain) voice.env--;
        else voice.envState = 'sustain';
      } else if (voice.envState === 'release') {
        if (voice.env > 0) voice.env--;
      }
    }
  }
  // advance one output sample; returns mono chip output.
  // audibleMask gates user mute/solo (incl. volume dc).
  sample(cycles, sampleRate, audibleMask) {
    const overflow = [false, false, false];
    for (let v = 0; v < 3; v++) {
      const voice = this.voices[v];
      const inc = (this.freq(v) << 8) * cycles;
      overflow[v] = voice.phase + inc >= 0x1000000;
      // noise lfsr clocked on phase bit19 rising edges
      let edges = Math.floor((voice.phase + inc) / 0x80000) -
        Math.floor(voice.phase / 0x80000);
      edges = Math.min(edges, 128);
      for (let k = 0; k < edges; k++) {
        const fb = ((voice.lfsr >> 22) ^ (voice.lfsr >> 17)) & 1;
        voice.lfsr = ((voice.lfsr << 1) | fb) & 0x7fffff;
      }
      voice.phase = (voice.phase + inc) & 0xffffff;
      this.tickEnvelope(v, cycles);
    }
    for (let v = 0; v < 3; v++) {
      if ((this.regs[v * 7 + 4] & 2) &&
          overflow[(v + 2) % 3])
        this.voices[v].phase = 0; // hard sync
    }
    const route = this.regs[23] & 15;
    const mode = this.regs[24];
    let direct = 0, filteredIn = 0;
    for (let v = 0; v < 3; v++) {
      if (!(audibleMask & (1 << v))) continue;
      if (v === 2 && (mode & 0x80) && !(route & 4)) continue;
      const out = this.voiceOut(v);
      if (route & (1 << v)) filteredIn += out;
      else direct += out;
    }
    // state-variable filter, cutoff curve per model (approx;
    // analog filter is the named accuracy gap).
    const cutoff = ((this.regs[22] << 3) | (this.regs[21] & 7)) /
      2047;
    const maxHz = this.model === '8580' ? 18000 : 12000;
    const fc = 30 * Math.exp(Math.pow(cutoff,
      this.model === '8580' ? 1.2 : 1.6) * Math.log(maxHz / 30));
    const f = Math.min(0.9,
      2 * Math.sin(Math.PI * fc / sampleRate));
    const q = 2 - 1.85 * ((this.regs[23] >> 4) / 15);
    const hp = filteredIn - this.lp - q * this.bp;
    this.bp += f * hp;
    this.lp += f * this.bp;
    let filtered = 0;
    if (mode & 0x10) filtered += this.lp;
    if (mode & 0x20) filtered += this.bp;
    if (mode & 0x40) filtered += hp;
    if (!(mode & 0x70)) filtered = filteredIn;
    const vol = (mode & 15) / 15;
    // volume-register dc: strong on 6581 (digi samples),
    // weak on 8580. engine high-passes the constant part.
    const dc = audibleMask
      ? (vol - 0.5) * (this.model === '8580' ? 0.02 : 0.16) : 0;
    return (direct + filtered) * vol * 0.5 + dc;
  }
}

class Cia {
  constructor() { this.reset(); }
  reset() {
    this.regs = new Uint8Array(16);
    this.latch = [0xffff, 0xffff];
    this.counter = [0xffff, 0xffff];
    this.control = [0, 0];
    this.icrMask = 0; this.icrFlags = 0;
  }
  read(reg) {
    reg &= 15;
    if (reg === 4) return this.counter[0] & 255;
    if (reg === 5) return this.counter[0] >> 8;
    if (reg === 6) return this.counter[1] & 255;
    if (reg === 7) return this.counter[1] >> 8;
    if (reg === 13) {
      const v = this.icrFlags |
        (this.icrFlags & this.icrMask ? 0x80 : 0);
      this.icrFlags = 0;
      return v;
    }
    if (reg === 14) return this.control[0];
    if (reg === 15) return this.control[1];
    return this.regs[reg];
  }
  write(reg, v) {
    reg &= 15;
    this.regs[reg] = v;
    if (reg === 4) this.latch[0] = (this.latch[0] & 0xff00) | v;
    else if (reg === 5) {
      this.latch[0] = (this.latch[0] & 255) | (v << 8);
      if (!(this.control[0] & 1)) this.counter[0] = this.latch[0];
    } else if (reg === 6) this.latch[1] = (this.latch[1] & 0xff00) | v;
    else if (reg === 7) {
      this.latch[1] = (this.latch[1] & 255) | (v << 8);
      if (!(this.control[1] & 1)) this.counter[1] = this.latch[1];
    } else if (reg === 13) {
      if (v & 0x80) this.icrMask |= v & 0x1f;
      else this.icrMask &= ~(v & 0x1f);
    } else if (reg === 14 || reg === 15) {
      const t = reg - 14;
      this.control[t] = v;
      if (v & 0x10) this.counter[t] = this.latch[t];
    }
  }
  tick(cycles) {
    for (let t = 0; t < 2; t++) {
      if (!(this.control[t] & 1)) continue;
      if (t === 1 && (this.control[1] & 0x60)) continue; // counts A
      let left = cycles;
      while (left > 0) {
        const step = Math.min(left, this.counter[t] + 1);
        this.counter[t] -= step; left -= step;
        if (this.counter[t] < 0) {
          this.counter[t] = this.latch[t];
          this.icrFlags |= 1 << t;
          if (this.control[t] & 8) this.control[t] &= ~1;
          if (t === 0 && (this.control[1] & 1) &&
              (this.control[1] & 0x60)) {
            if (--this.counter[1] < 0) {
              this.counter[1] = this.latch[1];
              this.icrFlags |= 2;
              if (this.control[1] & 8) this.control[1] &= ~1;
            }
          }
        }
      }
    }
  }
  get irqPending() { return !!(this.icrFlags & this.icrMask); }
}

export class SidEngine {
  constructor() {
    this.sampleRate = SID_SAMPLE_RATE;
    this.muted = new Set(); this.solo = new Set();
    this.history = []; this.histAcc = null;
  }
  load(bytes, songIndex = null) {
    this.bytes = bytes;
    this.header = parseSidHeader(bytes);
    const h = this.header;
    if (h.musPlayer)
      throw err('compute! mus data needs external player (gap)',
        'mus-player');
    if (h.c64Basic)
      throw err('rsid c64 basic program (no basic rom, gap)',
        'c64-basic');
    this.cpuHz = h.clock === 'pal' ? CPU_PAL : CPU_NTSC;
    this.metadata = {
      title: h.title, artist: h.artist, released: h.released,
      songs: h.songs, startSong: h.startSong,
      subsongs: h.subsongs, clock: h.clock, model: h.model,
      rsid: h.rsid, version: h.version, chips: h.chips,
      chipCount: h.chipCount, warnings: h.warnings,
      game: 'commodore 64',
    };
    this.selectSong(songIndex ?? h.startSong);
    return this.metadata;
  }
  voiceCount() { return this.header.chips.length * 3; }
  selectSong(i) {
    const h = this.header;
    this.songIndex = Math.max(0, Math.min(h.songs - 1, i | 0));
    this.ram = new Uint8Array(0x10000);
    this.ram.set(h.payload.subarray(0,
      Math.min(h.payload.length, 0x10000 - h.loadAddress)),
      h.loadAddress);
    this.chips = h.chips.map((c) => new SidChip(c.model));
    this.cia1 = new Cia(); this.cia2 = new Cia();
    this.vic = new Uint8Array(0x40);
    this.vicIrqStatus = 0; this.vicIrqEnable = 0;
    this.raster = 0; this.rasterCycle = 0;
    this.colorRam = new Uint8Array(0x400);
    this.bank = 0x37;
    this.ram[0] = 0x2f; this.ram[1] = 0x37;
    this.ram[0x02a6] = h.clock === 'pal' ? 1 : 0;
    this.ram[0x0314] = 0x31; this.ram[0x0315] = 0xea;
    this.ram[0x0318] = 0x47; this.ram[0x0319] = 0xfe;
    // psid environment: cia1 timer a at 60hz running.
    const latch = h.clock === 'pal' ? 0x4025 : 0x4295;
    this.cia1.latch[0] = latch; this.cia1.counter[0] = latch;
    this.cia1.control[0] = 1;
    this.a = this.songIndex; this.x = 0; this.y = 0;
    this.sp = 0xfd; this.p = 0x24; this.jammed = false;
    this.continuous = h.rsid || h.playAddress === 0;
    this.idle = false;
    const returned = this.callRoutine(h.initAddress, 5000000);
    if (!returned && !this.continuous)
      throw err('sid init cpu budget exceeded (driver never ' +
        'returns)', 'cpu-budget');
    if (!returned) this.idle = false; // rsid main loop keeps cpu
    else if (this.continuous) this.idle = true;
    // play scheduling for psid with play address.
    this.playTimer = 0;
    const speed = h.subsongs[this.songIndex].speed;
    this.playPeriod = speed === 'cia'
      ? Math.max(256, this.cia1.latch[0] + 1)
      : (h.clock === 'pal' ? FRAME_PAL : FRAME_NTSC);
    this.position = 0; this.ended = false;
    this.hpL = 0; this.hpR = 0; this.prevL = 0; this.prevR = 0;
    this.history = Array.from({ length: this.voiceCount() },
      () => ({ min: new Float32Array(256),
        max: new Float32Array(256), head: 0 }));
    this.histAcc = null;
  }
  bankFor(addr) {
    return addr < 0xa000 ? 0x37 : addr < 0xd000 ? 0x36
      : addr >= 0xe000 ? 0x35 : 0x34;
  }
  callRoutine(addr, budget) {
    this.bank = this.bankFor(addr);
    this.ram[1] = this.bank;
    this.sp = 0xfd;
    this.push16(SENTINEL - 1);
    this.pc = addr;
    let used = 0;
    while (used < budget) {
      if (this.pc === SENTINEL) return true;
      used += this.step();
      if (this.jammed) return false;
    }
    return this.pc === SENTINEL;
  }
  // ---- memory map ----
  chipAt(addr) {
    for (let i = 0; i < this.header.chips.length; i++) {
      const base = this.header.chips[i].address;
      if (addr >= base && addr < base + 0x20) return i;
      // primary sid mirrors through $d400-$d7ff
      if (i === 0 && addr >= 0xd400 && addr < 0xd800 &&
          !this.header.chips.some((c) => c.address ===
            (addr & 0xffe0)))
        return 0;
    }
    return -1;
  }
  read(addr) {
    addr &= 0xffff;
    if (addr === 0) return 0x2f;
    if (addr === 1) return this.bank;
    const ioVisible = this.bank & 4;
    if (addr >= 0xd000 && addr < 0xe000 && ioVisible) {
      const chip = this.chipAt(addr);
      if (chip >= 0) return this.chips[chip].read(addr & 31);
      if (addr < 0xd400) {
        const r = addr & 0x3f;
        if (r === 0x12) return this.raster & 255;
        if (r === 0x11) return (this.vic[r] & 0x7f) |
          ((this.raster >> 1) & 0x80);
        if (r === 0x19) return this.vicIrqStatus | 0x70;
        if (r === 0x1a) return this.vicIrqEnable | 0xf0;
        return this.vic[r];
      }
      if (addr >= 0xd800 && addr < 0xdc00)
        return this.colorRam[addr & 0x3ff] | 0xf0;
      if (addr >= 0xdc00 && addr < 0xdd00)
        return this.cia1.read(addr & 15);
      if (addr >= 0xdd00 && addr < 0xde00)
        return this.cia2.read(addr & 15);
      return 0xff;
    }
    return this.ram[addr];
  }
  write(addr, v) {
    addr &= 0xffff; v &= 255;
    if (addr === 1) { this.bank = v; this.ram[1] = v; return; }
    const ioVisible = this.bank & 4;
    if (addr >= 0xd000 && addr < 0xe000 && ioVisible) {
      const chip = this.chipAt(addr);
      if (chip >= 0) { this.chips[chip].write(addr & 31, v); return; }
      if (addr < 0xd400) {
        const r = addr & 0x3f;
        this.vic[r] = v;
        if (r === 0x19) this.vicIrqStatus &= ~v;
        if (r === 0x1a) this.vicIrqEnable = v & 15;
        return;
      }
      if (addr >= 0xd800 && addr < 0xdc00) {
        this.colorRam[addr & 0x3ff] = v & 15; return;
      }
      if (addr >= 0xdc00 && addr < 0xdd00) {
        this.cia1.write(addr & 15, v); return;
      }
      if (addr >= 0xdd00 && addr < 0xde00) {
        this.cia2.write(addr & 15, v); return;
      }
      return;
    }
    this.ram[addr] = v;
  }
  read16(addr) {
    return this.read(addr) | (this.read((addr + 1) & 0xffff) << 8);
  }
  // ---- hardware advance + interrupts ----
  advanceHardware(cycles) {
    this.cia1.tick(cycles); this.cia2.tick(cycles);
    const cyclesPerLine = this.header.clock === 'pal' ? 63 : 65;
    const lines = this.header.clock === 'pal' ? 312 : 263;
    this.rasterCycle += cycles;
    while (this.rasterCycle >= cyclesPerLine) {
      this.rasterCycle -= cyclesPerLine;
      this.raster = (this.raster + 1) % lines;
      const compare = this.vic[0x12] | ((this.vic[0x11] & 0x80) << 1);
      if (this.raster === compare) this.vicIrqStatus |= 1;
    }
  }
  interruptPending() {
    if (this.p & 4) return false;
    return (this.vicIrqStatus & this.vicIrqEnable & 1) ||
      this.cia1.irqPending;
  }
  dispatchIrq() {
    this.push16(this.pc);
    this.push((this.p & ~0x10) | 0x20);
    this.p |= 4;
    this.idle = false;
    this.pc = (this.bank & 2)
      ? this.ram[0x0314] | (this.ram[0x0315] << 8)
      : this.ram[0xfffe] | (this.ram[0xffff] << 8);
  }
  render(frames) {
    const out = new Float32Array(frames * 2);
    const cyclesPerSample = this.cpuHz / this.sampleRate;
    const pans = this.chips.length === 1 ? [0]
      : this.chips.length === 2 ? [-0.8, 0.8] : [-0.8, 0, 0.8];
    for (let i = 0; i < frames; i++) {
      const cycles = cyclesPerSample;
      this.advanceHardware(cycles);
      if (this.continuous) {
        let left = cycles;
        while (left > 0) {
          if (this.interruptPending()) this.dispatchIrq();
          if (this.idle || this.jammed || this.pc === SENTINEL) {
            this.idle = true; break;
          }
          left -= this.step();
        }
      } else {
        this.playTimer += cycles;
        if (this.playTimer >= this.playPeriod) {
          this.playTimer -= this.playPeriod;
          const a = this.a, x = this.x, y = this.y;
          this.a = 0;
          if (!this.callRoutine(this.header.playAddress, 2000000))
            throw err('sid play cpu budget exceeded',
              'cpu-budget');
          this.a = a; this.x = x; this.y = y;
        }
      }
      let left = 0, right = 0;
      for (let c = 0; c < this.chips.length; c++) {
        let mask = 0;
        for (let v = 0; v < 3; v++) {
          const idx = c * 3 + v;
          if (!this.muted.has(idx) &&
              (!this.solo.size || this.solo.has(idx)))
            mask |= 1 << v;
        }
        const s = this.chips[c].sample(cycles, this.sampleRate,
          mask);
        const pan = pans[c] || 0;
        left += s * (pan <= 0 ? 1 : 1 - pan);
        right += s * (pan >= 0 ? 1 : 1 + pan);
      }
      // master high-pass ~20hz: removes volume dc pedestal,
      // keeps digi volume-register steps.
      const k = 0.997;
      this.hpL = k * (this.hpL + left - this.prevL);
      this.hpR = k * (this.hpR + right - this.prevR);
      this.prevL = left; this.prevR = right;
      out[i * 2] = Math.max(-1, Math.min(1, this.hpL * 1.4));
      out[i * 2 + 1] = Math.max(-1, Math.min(1, this.hpR * 1.4));
      this.pushHistory();
      this.position += 1 / this.sampleRate;
    }
    return out;
  }
  pushHistory() {
    const n = this.voiceCount();
    if (!this.histAcc) this.histAcc = Array.from({ length: n },
      () => ({ min: 1e9, max: -1e9, count: 0 }));
    const bucket = Math.round(this.sampleRate / 2000);
    for (let i = 0; i < n; i++) {
      const chip = this.chips[i / 3 | 0];
      const v = chip.voiceOut(i % 3) *
        ((chip.regs[24] & 15) / 15);
      const a = this.histAcc[i];
      if (v < a.min) a.min = v;
      if (v > a.max) a.max = v;
      if (++a.count >= bucket) {
        const h = this.history[i];
        h.min[h.head] = a.min === 1e9 ? 0 : a.min;
        h.max[h.head] = a.max === -1e9 ? 0 : a.max;
        h.head = (h.head + 1) & 255;
        a.min = 1e9; a.max = -1e9; a.count = 0;
      }
    }
  }
  snapshot() {
    const waveName = (ctrl) => ['—', 'tri', 'saw', 'tri+saw',
      'pulse', 'tri+pulse', 'saw+pulse', 'tri+saw+pulse',
      'noise'][ctrl >> 4] || 'combo';
    const pans = this.chips.length === 1 ? [0]
      : this.chips.length === 2 ? [-0.8, 0.8] : [-0.8, 0, 0.8];
    const out = [];
    for (let c = 0; c < this.chips.length; c++) {
      const chip = this.chips[c];
      for (let v = 0; v < 3; v++) {
        const idx = c * 3 + v;
        const ctrl = chip.regs[v * 7 + 4];
        const hz = Math.round(chip.freqHz(v, this.cpuHz));
        out.push({
          name: this.chips.length > 1
            ? `sid${c + 1} voice ${v + 1}` : `voice ${v + 1}`,
          kind: 'sid',
          readout: `${hz}hz ${waveName(ctrl)}` +
            `${ctrl & 4 ? ' ring' : ''}${ctrl & 2 ? ' sync' : ''}` +
            `${(chip.regs[23] >> v) & 1 ? ' filt' : ''} ` +
            `${chip.model}`,
          state: chip.voices[v].envState,
          env: chip.voices[v].env / 255,
          meter: Math.abs(chip.voiceOut(v)),
          level: Math.abs(chip.voiceOut(v)),
          pan: pans[c] || 0,
          muted: this.muted.has(idx),
          solo: this.solo.has(idx),
          dcOffset: false,
          history: this.history[idx],
        });
      }
    }
    return out;
  }
  setVoiceMuted(v, gated) {
    if (gated) this.muted.add(v); else this.muted.delete(v);
  }
  voiceSnapshot() { return this.snapshot(); }
  get voices() { return this.snapshot().map((v) => ({ meter: v.meter })); }

  // ---- 6510 cpu: official opcodes, decimal mode, common
  // illegal opcodes (lax/sax/dcp/isc/slo/rla/sre/rra/anc/alr/
  // arr/sbx/las + multi-byte nops; jam halts, sha/shx/shy/tas
  // approximated). kernal/basic roms are not bundled: jsr into
  // rom space returns, kernal irq entry $ea31 does rti.
  push(v) { this.write(0x100 + this.sp, v); this.sp = (this.sp - 1) & 255; }
  pull() { this.sp = (this.sp + 1) & 255; return this.read(0x100 + this.sp); }
  push16(v) { this.push(v >> 8); this.push(v & 255); }
  pull16() { const lo = this.pull(); return lo | (this.pull() << 8); }
  setZN(v) { this.p = (this.p & ~0x82) | (v === 0 ? 2 : 0) | (v & 0x80); }
  adc(v) {
    const c = this.p & 1;
    if (this.p & 8) { // decimal
      let lo = (this.a & 15) + (v & 15) + c;
      let hi = (this.a >> 4) + (v >> 4);
      if (lo > 9) { lo += 6; hi++; }
      const bin = this.a + v + c;
      this.p = (this.p & ~0x41) |
        (((this.a ^ bin) & (v ^ bin) & 0x80) ? 0x40 : 0);
      if (hi > 9) { hi += 6; this.p |= 1; }
      this.a = ((hi << 4) | (lo & 15)) & 255;
      this.setZN(this.a);
      return;
    }
    const s = this.a + v + c;
    this.p = (this.p & ~0x41) |
      (((this.a ^ s) & (v ^ s) & 0x80) ? 0x40 : 0) |
      (s > 255 ? 1 : 0);
    this.a = s & 255; this.setZN(this.a);
  }
  sbc(v) {
    const c = this.p & 1;
    if (this.p & 8) {
      let lo = (this.a & 15) - (v & 15) - (1 - c);
      let hi = (this.a >> 4) - (v >> 4);
      if (lo < 0) { lo -= 6; hi--; }
      if (hi < 0) hi -= 6;
      const bin = this.a - v - (1 - c);
      this.p = (this.p & ~0x41) | (bin >= 0 ? 1 : 0) |
        (((this.a ^ bin) & (~v ^ bin) & 0x80) ? 0x40 : 0);
      this.a = ((hi << 4) | (lo & 15)) & 255;
      this.setZN(this.a);
      return;
    }
    this.adc(v ^ 255);
  }
  cmp(reg, v) {
    const r = (this[reg] - v) & 255;
    this.p = (this.p & ~1) | (this[reg] >= v ? 1 : 0);
    this.setZN(r);
  }
  step() {
    // rom intercepts (no bundled roms)
    if ((this.bank & 2) && this.pc >= 0xe000) {
      if (this.pc === 0xea31 || this.pc === 0xea81 ||
          this.pc === 0xeb15) {
        this.p = (this.pull() & ~0x10) | 0x20;
        this.pc = this.pull16();
        return 6;
      }
      this.pc = (this.pull16() + 1) & 0xffff; // rts
      return 6;
    }
    if ((this.bank & 3) === 3 && this.pc >= 0xa000 &&
        this.pc < 0xc000) {
      this.pc = (this.pull16() + 1) & 0xffff;
      return 6;
    }
    const op = this.read(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    const imm = () => {
      const v = this.read(this.pc);
      this.pc = (this.pc + 1) & 0xffff; return v;
    };
    const addr = {
      zp: () => imm(),
      zpx: () => (imm() + this.x) & 255,
      zpy: () => (imm() + this.y) & 255,
      abs: () => imm() | (imm() << 8),
      abx: () => (imm() | (imm() << 8)) + this.x & 0xffff,
      aby: () => (imm() | (imm() << 8)) + this.y & 0xffff,
      izx: () => { const z = (imm() + this.x) & 255;
        return this.read(z) | (this.read((z + 1) & 255) << 8); },
      izy: () => { const z = imm();
        return ((this.read(z) |
          (this.read((z + 1) & 255) << 8)) + this.y) & 0xffff; },
    };
    const MODES = ['izx', 'zp', 'imm', 'abs', 'izy', 'zpx',
      'aby', 'abx'];
    const operand = (mode) => mode === 'imm'
      ? { v: imm(), a: null }
      : { a: addr[mode](), v: null };
    const val = (o) => o.v !== null ? o.v : this.read(o.a);
    const shift = (kind, v) => {
      const c = this.p & 1; let r;
      if (kind === 0) { this.p = (this.p & ~1) | (v >> 7); r = (v << 1) & 255; }
      else if (kind === 1) { const nc = v >> 7; r = ((v << 1) | c) & 255; this.p = (this.p & ~1) | nc; }
      else if (kind === 2) { this.p = (this.p & ~1) | (v & 1); r = v >> 1; }
      else { const nc = v & 1; r = (v >> 1) | (c << 7); this.p = (this.p & ~1) | nc; }
      this.setZN(r);
      return r;
    };
    // illegal opcodes first (they collide with group decode)
    const ILLEGAL = {
      0xa7: ['lax', 'zp'], 0xb7: ['lax', 'zpy'], 0xaf: ['lax', 'abs'],
      0xbf: ['lax', 'aby'], 0xa3: ['lax', 'izx'], 0xb3: ['lax', 'izy'],
      0xab: ['lax', 'imm'],
      0x87: ['sax', 'zp'], 0x97: ['sax', 'zpy'], 0x8f: ['sax', 'abs'],
      0x83: ['sax', 'izx'],
      0xc7: ['dcp', 'zp'], 0xd7: ['dcp', 'zpx'], 0xcf: ['dcp', 'abs'],
      0xdf: ['dcp', 'abx'], 0xdb: ['dcp', 'aby'], 0xc3: ['dcp', 'izx'],
      0xd3: ['dcp', 'izy'],
      0xe7: ['isc', 'zp'], 0xf7: ['isc', 'zpx'], 0xef: ['isc', 'abs'],
      0xff: ['isc', 'abx'], 0xfb: ['isc', 'aby'], 0xe3: ['isc', 'izx'],
      0xf3: ['isc', 'izy'],
      0x07: ['slo', 'zp'], 0x17: ['slo', 'zpx'], 0x0f: ['slo', 'abs'],
      0x1f: ['slo', 'abx'], 0x1b: ['slo', 'aby'], 0x03: ['slo', 'izx'],
      0x13: ['slo', 'izy'],
      0x27: ['rla', 'zp'], 0x37: ['rla', 'zpx'], 0x2f: ['rla', 'abs'],
      0x3f: ['rla', 'abx'], 0x3b: ['rla', 'aby'], 0x23: ['rla', 'izx'],
      0x33: ['rla', 'izy'],
      0x47: ['sre', 'zp'], 0x57: ['sre', 'zpx'], 0x4f: ['sre', 'abs'],
      0x5f: ['sre', 'abx'], 0x5b: ['sre', 'aby'], 0x43: ['sre', 'izx'],
      0x53: ['sre', 'izy'],
      0x67: ['rra', 'zp'], 0x77: ['rra', 'zpx'], 0x6f: ['rra', 'abs'],
      0x7f: ['rra', 'abx'], 0x7b: ['rra', 'aby'], 0x63: ['rra', 'izx'],
      0x73: ['rra', 'izy'],
    };
    if (ILLEGAL[op]) {
      const [kind, mode] = ILLEGAL[op];
      const o = operand(mode);
      if (kind === 'lax') {
        this.a = this.x = val(o); this.setZN(this.a);
      } else if (kind === 'sax') {
        this.write(o.a, this.a & this.x);
      } else {
        let v = this.read(o.a);
        if (kind === 'dcp') { v = (v - 1) & 255; this.write(o.a, v); this.cmp('a', v); }
        else if (kind === 'isc') { v = (v + 1) & 255; this.write(o.a, v); this.sbc(v); }
        else if (kind === 'slo') { v = shift(0, v); this.write(o.a, v); this.a |= v; this.setZN(this.a); }
        else if (kind === 'rla') { v = shift(1, v); this.write(o.a, v); this.a &= v; this.setZN(this.a); }
        else if (kind === 'sre') { v = shift(2, v); this.write(o.a, v); this.a ^= v; this.setZN(this.a); }
        else if (kind === 'rra') { v = shift(3, v); this.write(o.a, v); this.adc(v); }
      }
      return 5;
    }
    if ([0x02, 0x12, 0x22, 0x32, 0x42, 0x52, 0x62, 0x72,
         0x92, 0xb2, 0xd2, 0xf2].includes(op)) {
      this.jammed = true; this.pc = (this.pc - 1) & 0xffff;
      return 2;
    }
    if ([0x04, 0x44, 0x64].includes(op)) { imm(); return 3; }
    if ([0x14, 0x34, 0x54, 0x74, 0xd4, 0xf4].includes(op)) {
      imm(); return 4;
    }
    if (op === 0x0c) { imm(); imm(); return 4; }
    if ([0x1c, 0x3c, 0x5c, 0x7c, 0xdc, 0xfc].includes(op)) {
      imm(); imm(); return 4;
    }
    if ([0x80, 0x82, 0x89, 0xc2, 0xe2].includes(op)) {
      imm(); return 2;
    }
    if (op === 0x0b || op === 0x2b) { // anc
      this.a &= imm(); this.setZN(this.a);
      this.p = (this.p & ~1) | (this.a >> 7); return 2;
    }
    if (op === 0x4b) { this.a = shift(2, this.a & imm()); return 2; }
    if (op === 0x6b) { // arr (approx flags)
      this.a = shift(3, this.a & imm());
      this.p = (this.p & ~0x41) | ((this.a >> 6) & 1) |
        (((this.a >> 6) ^ (this.a >> 5)) & 1 ? 0x40 : 0);
      return 2;
    }
    if (op === 0xcb) { // sbx
      const v = imm();
      const r = (this.a & this.x) - v;
      this.p = (this.p & ~1) | (r >= 0 ? 1 : 0);
      this.x = r & 255; this.setZN(this.x); return 2;
    }
    if (op === 0xbb) { // las
      const v = this.read(addr.aby()) & this.sp;
      this.a = this.x = this.sp = v; this.setZN(v); return 4;
    }
    if ([0x93, 0x9f, 0x9c, 0x9e, 0x9b].includes(op)) {
      // sha/shx/shy/tas: unstable, approximated store
      const a = op === 0x93 ? addr.izy() : addr.aby();
      this.write(a, this.a & this.x & ((a >> 8) + 1));
      return 5;
    }
    // branches
    if ((op & 0x1f) === 0x10) {
      const off = imm();
      const cond = [0x80, 0x40, 1, 2][op >> 6];
      const want = (op >> 5) & 1;
      if (((this.p & cond) ? 1 : 0) === want)
        this.pc = (this.pc + (off < 128 ? off : off - 256)) & 0xffff;
      return 3;
    }
    // single-byte
    switch (op) {
      case 0x00: // brk -> irq vector
        this.push16((this.pc + 1) & 0xffff);
        this.push(this.p | 0x30); this.p |= 4;
        this.pc = this.ram[0xfffe] | (this.ram[0xffff] << 8);
        if (!this.pc) this.pc = SENTINEL;
        return 7;
      case 0x08: this.push(this.p | 0x30); return 3;
      case 0x18: this.p &= ~1; return 2;
      case 0x28: this.p = (this.pull() & ~0x10) | 0x20; return 4;
      case 0x38: this.p |= 1; return 2;
      case 0x40:
        this.p = (this.pull() & ~0x10) | 0x20;
        this.pc = this.pull16(); return 6;
      case 0x48: this.push(this.a); return 3;
      case 0x58: this.p &= ~4; return 2;
      case 0x60: this.pc = (this.pull16() + 1) & 0xffff; return 6;
      case 0x68: this.a = this.pull(); this.setZN(this.a); return 4;
      case 0x78: this.p |= 4; return 2;
      case 0x88: this.y = (this.y - 1) & 255; this.setZN(this.y); return 2;
      case 0x8a: this.a = this.x; this.setZN(this.a); return 2;
      case 0x98: this.a = this.y; this.setZN(this.a); return 2;
      case 0x9a: this.sp = this.x; return 2;
      case 0xa8: this.y = this.a; this.setZN(this.y); return 2;
      case 0xaa: this.x = this.a; this.setZN(this.x); return 2;
      case 0xb8: this.p &= ~0x40; return 2;
      case 0xba: this.x = this.sp; this.setZN(this.x); return 2;
      case 0xc8: this.y = (this.y + 1) & 255; this.setZN(this.y); return 2;
      case 0xca: this.x = (this.x - 1) & 255; this.setZN(this.x); return 2;
      case 0xd8: this.p &= ~8; return 2;
      case 0xe8: this.x = (this.x + 1) & 255; this.setZN(this.x); return 2;
      case 0xea: case 0x1a: case 0x3a: case 0x5a: case 0x7a:
      case 0xda: case 0xfa: return 2;
      case 0xf8: this.p |= 8; return 2;
      case 0x20: { const a = addr.abs();
        this.push16((this.pc - 1) & 0xffff); this.pc = a; return 6; }
      case 0x4c: this.pc = addr.abs(); return 3;
      case 0x6c: { const a = addr.abs();
        this.pc = this.read(a) |
          (this.read((a & 0xff00) | ((a + 1) & 255)) << 8);
        return 5; }
    }
    const kind = op >> 5, modeIdx = (op >> 2) & 7;
    if ((op & 3) === 1) { // alu group
      const o = operand(MODES[modeIdx]);
      const v = val(o);
      switch (kind) {
        case 0: this.a |= v; this.setZN(this.a); break;
        case 1: this.a &= v; this.setZN(this.a); break;
        case 2: this.a ^= v; this.setZN(this.a); break;
        case 3: this.adc(v); break;
        case 4: if (o.a !== null) this.write(o.a, this.a); break;
        case 5: this.a = v; this.setZN(v); break;
        case 6: this.cmp('a', v); break;
        case 7: this.sbc(v); break;
      }
      return 4;
    }
    if ((op & 3) === 2) { // shift/load group
      if (kind === 4) { // stx
        const a = modeIdx === 1 ? addr.zp()
          : modeIdx === 5 ? addr.zpy() : addr.abs();
        this.write(a, this.x); return 4;
      }
      if (kind === 5) { // ldx
        const v = modeIdx === 0 ? imm() : this.read(
          modeIdx === 1 ? addr.zp() : modeIdx === 5 ? addr.zpy()
          : modeIdx === 3 ? addr.abs() : addr.aby());
        this.x = v; this.setZN(v); return 4;
      }
      if (kind === 6 || kind === 7) { // dec/inc
        const a = modeIdx === 1 ? addr.zp()
          : modeIdx === 5 ? addr.zpx()
          : modeIdx === 3 ? addr.abs() : addr.abx();
        const v = (this.read(a) + (kind === 7 ? 1 : -1)) & 255;
        this.write(a, v); this.setZN(v); return 6;
      }
      if (modeIdx === 2) { this.a = shift(kind, this.a); return 2; }
      const a = modeIdx === 1 ? addr.zp()
        : modeIdx === 5 ? addr.zpx()
        : modeIdx === 3 ? addr.abs() : addr.abx();
      this.write(a, shift(kind, this.read(a)));
      return 6;
    }
    // group 00: bit/sty/ldy/cpy/cpx
    if (kind === 1) {
      const v = this.read(modeIdx === 1 ? addr.zp() : addr.abs());
      this.p = (this.p & ~0xc2) | ((this.a & v) === 0 ? 2 : 0) |
        (v & 0xc0);
      return 4;
    }
    if (kind === 4) {
      const a = modeIdx === 1 ? addr.zp()
        : modeIdx === 5 ? addr.zpx() : addr.abs();
      this.write(a, this.y); return 4;
    }
    if (kind === 5) {
      const v = modeIdx === 0 ? imm() : this.read(
        modeIdx === 1 ? addr.zp() : modeIdx === 5 ? addr.zpx()
        : modeIdx === 3 ? addr.abs() : addr.abx());
      this.y = v; this.setZN(v); return 4;
    }
    if (kind === 6 || kind === 7) {
      const v = modeIdx === 0 ? imm()
        : this.read(modeIdx === 1 ? addr.zp() : addr.abs());
      this.cmp(kind === 6 ? 'y' : 'x', v);
      return 4;
    }
    return 2;
  }
}
