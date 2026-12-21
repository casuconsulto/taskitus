// test-it.js — impulse tracker (.it) import regression
// (oz dec 21 2026: it-578 spooky cavern [lev.5] = ACME -
// BootXPkg.it played as nyquist garbage an octave sharp).
// bugs pinned here: IT214/215 selection is the sample convert
// flag bit 0x04, not cwtv; width-change token ranges are
// bounded (negative deltas above the border are samples);
// IT note 60 = C-5 at c5speed so baseNote=60; Axx speed is
// 0F not 0A; K/M and friends never become 00 arpeggio;
// volume column 0-64 scales to hex/128 and its specials map.
// run: node tools/test-it.js
import { readFileSync } from 'fs';
import { createHash } from 'crypto';
import assert from 'assert';
import { parseIt } from '../js/interop/it.js';
import { wavToPcm } from '../js/interop/wav-helper.js';
import { AudioEngine } from '../js/audio.js';

let pass = 0;
function check(name, fn) {
  fn();
  pass++;
  console.log('PASS', name);
}
const pcm8 = (sample) => [...wavToPcm(sample.data).pcm8];
const pcm16 = (sample) => [...wavToPcm(sample.data).pcm16];

// ---- synthetic .it builder ----
// samples: [{flags,cvt,len,data,vol,gvl,dfp,c5}]
// patterns: [rows], row = [{ch,note,inst,vol,cmd,val}]
// cmd is the IT letter ('A'..'Z') or a raw command byte.
function packBits(tokens) {
  // tokens: [width, value][] packed lsb-first, one block
  const bytes = [];
  let buf = 0, cnt = 0;
  for (const [w, v] of tokens) {
    buf += v * 2 ** cnt;
    cnt += w;
    while (cnt >= 8) {
      bytes.push(buf % 256);
      buf = Math.floor(buf / 256);
      cnt -= 8;
    }
  }
  if (cnt > 0) bytes.push(buf % 256);
  return new Uint8Array([bytes.length & 0xff, bytes.length >> 8, ...bytes]);
}
// width-9 delta: top bit is the width-change marker, so
// deltas live in the low 8 bits (sign-extended from 9)
const delta9 = (d) => [9, d & 0xff];

function makeIt({ cwtv = 0x217, samples, patterns, mapNote = 60,
                  chPan = 32, chVol = 64, speed = 5, tempo = 136 }) {
  const ordNum = patterns.length, insNum = samples.length;
  const smpNum = samples.length, patNum = patterns.length;
  const headerLen = 0xc0 + ordNum + (insNum + smpNum + patNum) * 4;
  const chunks = [];
  let offset = headerLen;
  const place = (bytes) => {
    const at = offset;
    chunks.push([at, bytes]);
    offset += bytes.length;
    return at;
  };
  // sample data first so headers can point at it
  const dataPtrs = samples.map((s) => place(s.data));
  const insOffsets = samples.map((s, i) => {
    const h = new Uint8Array(0x130);
    h.set([0x49, 0x4d, 0x50, 0x49], 0); // IMPI
    h[0x18] = 128; // instrument global volume
    h[0x19] = 160; // default pan disabled
    for (let n = 0; n < 120; n++) {
      h[0x40 + n * 2] = n === 60 ? mapNote : n;
      h[0x40 + n * 2 + 1] = i + 1;
    }
    return place(h);
  });
  const smpOffsets = samples.map((s, i) => {
    const h = new Uint8Array(80);
    const view = new DataView(h.buffer);
    h.set([0x49, 0x4d, 0x50, 0x53], 0); // IMPS
    h[0x11] = s.gvl ?? 64;
    h[0x12] = s.flags;
    h[0x13] = s.vol ?? 64;
    h[0x2e] = s.cvt ?? 1;
    h[0x2f] = s.dfp ?? 32;
    view.setUint32(0x30, s.len, true);
    view.setUint32(0x3c, s.c5 ?? 8363, true);
    view.setUint32(0x48, dataPtrs[i], true);
    return place(h);
  });
  const patOffsets = patterns.map((rows) => {
    const body = [];
    for (const row of rows) {
      for (const ev of row) {
        let mask = 0;
        if (ev.note !== undefined) mask |= 1;
        if (ev.inst !== undefined) mask |= 2;
        if (ev.vol !== undefined) mask |= 4;
        if (ev.cmd !== undefined) mask |= 8;
        body.push(((ev.ch ?? 0) + 1) | 128, mask);
        if (mask & 1) body.push(ev.note);
        if (mask & 2) body.push(ev.inst);
        if (mask & 4) body.push(ev.vol);
        if (mask & 8) {
          body.push(typeof ev.cmd === 'string'
            ? ev.cmd.charCodeAt(0) - 64 : ev.cmd, ev.val ?? 0);
        }
      }
      body.push(0);
    }
    const h = new Uint8Array(8 + body.length);
    const view = new DataView(h.buffer);
    view.setUint16(0, body.length, true);
    view.setUint16(2, rows.length, true);
    h.set(body, 8);
    return place(h);
  });

  const out = new Uint8Array(offset);
  const view = new DataView(out.buffer);
  out.set([0x49, 0x4d, 0x50, 0x4d], 0); // IMPM
  view.setUint16(0x20, ordNum, true);
  view.setUint16(0x22, insNum, true);
  view.setUint16(0x24, smpNum, true);
  view.setUint16(0x26, patNum, true);
  view.setUint16(0x28, cwtv, true);
  view.setUint16(0x2a, 0x214, true);
  view.setUint16(0x2c, 0x0d, true); // stereo + instruments + linear
  out[0x30] = 128; out[0x31] = 48;
  out[0x32] = speed; out[0x33] = tempo;
  for (let c = 0; c < 64; c++) {
    out[0x40 + c] = chPan;
    out[0x80 + c] = chVol;
  }
  for (let i = 0; i < ordNum; i++) out[0xc0 + i] = i;
  let p = 0xc0 + ordNum;
  for (const o of [...insOffsets, ...smpOffsets, ...patOffsets]) {
    view.setUint32(p, o, true);
    p += 4;
  }
  for (const [at, bytes] of chunks) out.set(bytes, at);
  return out;
}
const oneSample = (over = {}) => ({
  flags: 9, cvt: 1, len: 4, data: packBits([delta9(10), delta9(10),
    delta9(10), delta9(-5)]), ...over,
});
const fxOf = (song, pat = 0, track = 0) => {
  const rows = [];
  const lines = song.patterns[pat].tracks[track].lines;
  for (let r = 0; r < song.patterns[pat].numberOfLines; r++) {
    const line = lines[r];
    rows.push(line ? line.effectColumns.map((e) => e.number + e.value) : []);
  }
  return rows;
};

// ---- spooky cavern (it-578), the real file ----
const spooky = parseIt(new Uint8Array(readFileSync(new URL(
  '../chiptunes/IT/ACME - BootXPkg.it', import.meta.url))));

check('spooky header/sequence/timing', () => {
  assert.equal(spooky.global.songName, 'spooky cavern [ lev. 5 ]');
  assert.equal(spooky.global.speed, 5);
  assert.equal(spooky.global.bpm, 136);
  assert.deepEqual(spooky.sequence, [0, 1, 2, 3, 5, 4]);
  assert.equal(spooky.sequencerTracks.length, 4);
  assert.equal(spooky.instruments.length, 5);
});

check('spooky samples decode (single-delta, bounded width tokens)', () => {
  const s1 = spooky.instruments[0].samples[0];
  const pcm = pcm8(s1);
  assert.equal(pcm.length, 2724);
  assert.deepEqual(pcm.slice(0, 8), [0, 0, -128, -128, -128, -128, -128, -128]);
  const sha = createHash('sha256')
    .update(Buffer.from(pcm.map((b) => b & 0xff))).digest('hex');
  assert.equal(sha,
    '65ee59f94d4095d27928881800a90338266ea10e7fe357c0fed875f6ecbbf750');
  // square ~89hz at c5speed 8363: autocorr lag 90..100, not nyquist
  const lagOf = (x) => {
    let best = -1, bestC = -Infinity;
    for (let lag = 20; lag < 500; lag++) {
      let c = 0;
      for (let i = 0; i < 2048 - lag; i++) c += x[i] * x[i + lag];
      if (c > bestC) { bestC = c; best = lag; }
    }
    return best;
  };
  const lag1 = lagOf(pcm);
  assert.ok(lag1 >= 90 && lag1 <= 100, `s1 lag ${lag1}`);
  assert.equal(lagOf(pcm8(spooky.instruments[3].samples[0])), 32); // 261hz
  assert.equal(lagOf(pcm8(spooky.instruments[4].samples[0])), 32); // 261hz
});

check('spooky baseNote 60 + sample default pan', () => {
  for (const inst of spooky.instruments) {
    assert.equal(inst.samples[0].baseNote, 60);
  }
  assert.equal(spooky.instruments[0].samples[0].panning, 0.5); // dfp unused
  assert.equal(spooky.instruments[1].samples[0].panning, 28 / 64);
  assert.equal(spooky.instruments[2].samples[0].panning, 36 / 64);
  assert.equal(spooky.instruments[4].samples[0].panning, 0.5); // dfp 32
});

check('spooky sequence fx counts (A->0F, K->06, M->0C, no fake arp)', () => {
  const counts = {};
  for (const patIdx of spooky.sequence) {
    for (const track of spooky.patterns[patIdx].tracks) {
      for (const line of Object.values(track.lines)) {
        for (const e of line.effectColumns) {
          const k = e.number + e.value;
          counts[k] = (counts[k] || 0) + 1;
        }
      }
    }
  }
  assert.equal(counts['0F08'], 192);
  assert.equal(counts['0F06'], 192);
  assert.equal(counts['0B02'], 1);
  const byNumber = {};
  for (const [k, n] of Object.entries(counts)) {
    byNumber[k.slice(0, 2)] = (byNumber[k.slice(0, 2)] || 0) + n;
  }
  assert.equal(byNumber['06'], 173); // every K
  assert.equal(byNumber['0C'], 7);   // every M
  assert.equal(byNumber['00'] || 0, 0); // no J in sequence, no fake arp
  // volume-column specials, sequence counts:
  // 96 (d1 volslide down) x28, 109 (e4 pitch down 16) joins E10,
  // 116 (f1 pitch up 4) x4, 196 (g3 tone porta 8) x4
  assert.equal(counts['0A01'], 28);
  assert.equal(counts['0210'], 6 + 8);
  assert.equal(counts['0104'], 4);
  assert.equal(counts['0308'], 4);
});

check('spooky volume column scaling (0-64 -> hex/128)', () => {
  const counts = {};
  for (const patIdx of spooky.sequence) {
    for (const track of spooky.patterns[patIdx].tracks) {
      for (const line of Object.values(track.lines)) {
        for (const nc of line.noteColumns) {
          if (nc.volume !== '..') counts[nc.volume] = (counts[nc.volume] || 0) + 1;
        }
      }
    }
  }
  assert.equal(counts['14'], 76); // v10 -> 20/128
  assert.equal(counts['28'], 49); // v20 -> 40/128
  assert.equal(counts['3C'], 23); // v30 -> 60/128
  assert.equal(counts['00'], 6);  // v0
});

// ---- synthetic decompressor cases ----
check('cvt bit 0x04 selects IT215 double-delta, not cwtv', () => {
  const rows = [[{ note: 60, inst: 1 }]];
  const single = parseIt(makeIt({ cwtv: 0x217, samples: [oneSample()],
    patterns: [rows] }));
  assert.deepEqual(pcm8(single.instruments[0].samples[0]), [10, 20, 30, 25]);
  // cwtv says 2.17 but cvt=5: double delta
  const dbl = parseIt(makeIt({ cwtv: 0x217,
    samples: [oneSample({ cvt: 5 })], patterns: [rows] }));
  assert.deepEqual(pcm8(dbl.instruments[0].samples[0]), [10, 30, 60, 85]);
  // cwtv 2.15 with cvt=1 stays single (the spooky shape, inverted)
  const old = parseIt(makeIt({ cwtv: 0x215, samples: [oneSample()],
    patterns: [rows] }));
  assert.deepEqual(pcm8(old.instruments[0].samples[0]), [10, 20, 30, 25]);
});

check('width 7/8 negative deltas above the border are samples', () => {
  // start width 9 -> change to 7 (token 0x106), then deltas
  // -10 (118), -1 (127), +5; width-change token 64 -> width 5;
  // delta -2 at width 5 (30). cumulative: -10,-11,-6,-8
  const data = packBits([[9, 0x106], [7, 118], [7, 127], [7, 5],
    [7, 64], [5, 30]]);
  const song = parseIt(makeIt({
    samples: [oneSample({ len: 4, data })],
    patterns: [[[{ note: 60, inst: 1 }]]],
  }));
  assert.deepEqual(pcm8(song.instruments[0].samples[0]), [-10, -11, -6, -8]);
  // width 8: change token 0x107, delta -56 (200), +8
  const data8 = packBits([[9, 0x107], [8, 200], [8, 8]]);
  const song8 = parseIt(makeIt({
    samples: [oneSample({ len: 2, data: data8 })],
    patterns: [[[{ note: 60, inst: 1 }]]],
  }));
  assert.deepEqual(pcm8(song8.instruments[0].samples[0]), [-56, -48]);
});

check('16-bit width 16 negative delta above the border is a sample', () => {
  // start width 17 -> change to 16 (0x1000f), deltas -1000, +500
  const data = packBits([[17, 0x1000f], [16, 64536], [16, 500]]);
  const song = parseIt(makeIt({
    samples: [oneSample({ flags: 11, len: 2, data })],
    patterns: [[[{ note: 60, inst: 1 }]]],
  }));
  assert.deepEqual(pcm16(song.instruments[0].samples[0]), [-1000, -500]);
});

// ---- synthetic effect / volume-column mapping ----
check('effect letters map, unknown/unimplemented never become 00', () => {
  const cmds = [
    ['A', 0x08], ['B', 0x02], ['C', 0x20], ['D', 0x0a], ['E', 0x10],
    ['F', 0x10], ['G', 0x40], ['H', 0xa8], ['I', 0x22], ['J', 0x37],
    ['K', 0x00], ['L', 0x10], ['M', 0x40], ['N', 0x20], ['O', 0x10],
    ['P', 0x11], ['Q', 0x32], ['R', 0x24], ['S', 0x8f], ['S', 0xc3],
    ['S', 0xd2], ['S', 0xb0], ['S', 0xb2], ['S', 0xe1], ['S', 0x61],
    ['T', 0x88], ['T', 0x08], ['U', 0x45], ['V', 0x40], ['W', 0x11],
    ['X', 0x80], ['Y', 0x11], ['Z', 0x11], [27, 0x11],
  ];
  const rows = cmds.map(([cmd, val]) => [{ cmd, val }]);
  const song = parseIt(makeIt({ samples: [oneSample()], patterns: [rows] }));
  assert.deepEqual(fxOf(song), [
    ['0F08'], ['0B02'], ['0D32'], ['0A0A'], ['0210'],
    ['0110'], ['0340'], ['04A8'], ['1D22'], ['0037'],
    ['0600'], ['0510'], ['0C40'], ['0A20'], ['0910'],
    ['1911'], ['0R32'], ['0724'], ['08FF'], ['0EC3'],
    ['0ED2'], ['ZL00'], ['ZL02'], ['ZE01'], [],
    ['0F88'], [], ['0445'], ['1040'], [],
    ['0880'], [], [], [],
  ]);
});

check('volume column specials map to effect columns', () => {
  const vols = [64, 32, 0, 65, 74, 75, 84, 85, 94, 95, 104, 105,
    114, 115, 124, 193, 202, 212];
  const rows = [
    [{ note: 60, inst: 1, cmd: 'H', val: 0xa8 }],
    ...vols.map((vol) => [{ vol }]),
    [{ vol: 128 }], [{ vol: 160 }], [{ vol: 192 }],
    [{ vol: 96, cmd: 'D', val: 0x20 }], // both columns survive
  ];
  const song = parseIt(makeIt({ samples: [oneSample()], patterns: [rows] }));
  const fx = fxOf(song);
  assert.deepEqual(fx.slice(1, 1 + vols.length), [
    [], [], [], ['EA00'], ['EA09'], ['EB00'], ['EB09'], ['0A00'],
    ['0A90'], ['0A00'], ['0A09'], ['0200'], ['0224'], ['0100'],
    ['0124'], ['0300'], ['03FF'], ['04A9'], // h9 keeps H speed a
  ]);
  const ncOf = (r) => song.patterns[0].tracks[0].lines[r].noteColumns[0];
  assert.equal(ncOf(1).volume, '80'); // v64
  assert.equal(ncOf(2).volume, '40'); // v32
  assert.equal(ncOf(3).volume, '00'); // v0
  assert.equal(ncOf(19).panning, '00'); // p0
  assert.equal(ncOf(20).panning, '40'); // p32 center
  assert.equal(ncOf(21).panning, '7F'); // p64
  assert.deepEqual(fx[22], ['0A20', '0A01']); // effect col + vol col
});

check('instrument keyboard map transpose folds into baseNote', () => {
  const rows = [[{ note: 60, inst: 1 }]];
  const plain = parseIt(makeIt({ samples: [oneSample()], patterns: [rows] }));
  assert.equal(plain.instruments[0].samples[0].baseNote, 60);
  const transposed = parseIt(makeIt({ samples: [oneSample()],
    patterns: [rows], mapNote: 72 }));
  assert.equal(transposed.instruments[0].samples[0].baseNote, 48);
});

check('channel volume header lands on tracks', () => {
  const song = parseIt(makeIt({ samples: [oneSample()],
    patterns: [[[{ note: 60, inst: 1 }]]], chVol: 32, chPan: 48 }));
  assert.equal(song.sequencerTracks[0].volume, 0.5);
  assert.equal(song.sequencerTracks[0].panning, 48 / 64);
});

// ---- engine: K (06) vibrato memory + L (05) glide ----
check('engine 06 vibrato uses remembered 04, 05 glides', () => {
  const rows = [
    [{ note: 60, inst: 1, cmd: 'H', val: 0x48 }],
    [{ note: 62, inst: 1, cmd: 'K', val: 0x02 }],
    [{ note: 64, inst: 1, cmd: 'L', val: 0x10 }],
  ];
  const song = parseIt(makeIt({ samples: [oneSample()], patterns: [rows] }));
  let oscs = 0, sources = 0;
  const param = () => ({
    value: 1,
    setValueAtTime() {}, linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {}, cancelScheduledValues() {},
  });
  const ctx = {
    currentTime: 0, destination: {},
    createGain: () => ({ gain: param(), connect() {}, disconnect() {} }),
    createStereoPanner: () => ({ pan: param(), connect() {}, disconnect() {} }),
    createOscillator: () => {
      oscs++;
      return { frequency: param(), connect() {}, start() {}, stop() {} };
    },
    createBufferSource: () => {
      sources++;
      return { buffer: null, playbackRate: param(), connect() {},
        start() {}, stop() {} };
    },
  };
  for (const inst of song.instruments) {
    for (const s of inst.samples) {
      s.audioBuffer = { duration: 1, sampleRate: 8363 };
    }
  }
  const eng = new AudioEngine();
  eng.ctx = ctx;
  eng.masterGain = ctx.createGain();
  eng.song = song;
  eng.buildMixer();
  eng.isPlaying = true;
  for (let i = 0; i < 3; i++) {
    eng.scheduleCurrentLine(i * 0.1);
    eng.advanceLine();
  }
  // H row: 1 lfo. K row: vibrato from memory = 2nd lfo.
  // L row: glide, no new source (2 sources total).
  assert.equal(oscs, 2);
  assert.equal(sources, 2);
});

console.log(`\n${pass} checks passed`);
