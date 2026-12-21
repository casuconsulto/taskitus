// arp timing regression (oz dec 21 2026: dead feelings arps
// offbeat). FT2 plays arpeggio backwards (0,+y,+x at speed 3);
// engine must match for xm, normal order elsewhere. also grid:
// every arp automation lands exactly on the tick grid.
// run: node tools/test-arp-timing.js
import { readFileSync } from 'fs';
import assert from 'assert';
import { parseXm } from '../js/interop/xm.js';
import { AudioEngine, arpSemitone } from '../js/audio.js';

assert.equal(arpSemitone({ x: 3, y: 7 }, 0, 3, 'xm'), 0);
assert.equal(arpSemitone({ x: 3, y: 7 }, 1, 3, 'xm'), 7);
assert.equal(arpSemitone({ x: 3, y: 7 }, 2, 3, 'xm'), 3);
assert.equal(arpSemitone({ x: 3, y: 7 }, 1, 3, 'mod'), 3);
assert.equal(arpSemitone({ x: 3, y: 7 }, 2, 3, 'mod'), 7);

const song = parseXm(new Uint8Array(
  readFileSync(new URL('../chiptunes/XM/CORE - Power ISO 3.1kg.xm',
    import.meta.url))));
assert.equal(song.global.sourceFormat, 'xm');
assert.equal(song.global.speed, 3);
assert.equal(song.global.bpm, 125);

const events = [];
const param = (name) => ({
  value: 1,
  setValueAtTime(v, t) { events.push({ name, v, t }); },
  linearRampToValueAtTime() {},
  cancelScheduledValues() {},
});
let id = 0;
const ctx = {
  currentTime: 0, destination: {},
  createGain: () => ({ gain: param('g'), connect() {}, disconnect() {} }),
  createStereoPanner: () => ({ pan: param('p'), connect() {}, disconnect() {} }),
  createOscillator: () => ({ frequency: param('lfo'), connect() {}, start() {}, stop() {} }),
  createBufferSource: () => {
    const n = 'rate' + (id++);
    return { buffer: null, playbackRate: param(n), connect() {},
      start() {}, stop() {} };
  },
};
for (const inst of song.instruments)
  for (const s of inst.samples)
    if (!s.audioBuffer) s.audioBuffer = { duration: 1, sampleRate: 44100 };
const eng = new AudioEngine();
eng.ctx = ctx; eng.masterGain = ctx.createGain(); eng.song = song;
eng.buildMixer(); eng.isPlaying = true; eng.nextNoteTime = 0;
for (let i = 0; i < 192; i++) {
  eng.scheduleCurrentLine(eng.nextNoteTime);
  eng.advanceLine();
}
const rates = events.filter(e => e.name.startsWith('rate'));
assert.ok(rates.length > 500, 'arp events scheduled');
for (const e of rates) {
  const offMs = Math.abs(e.t / 0.02 - Math.round(e.t / 0.02)) * 20;
  assert.ok(offMs < 0.01, `off grid by ${offMs}ms at ${e.t}`);
}
// first arp voice: 0, +7, +3 semitones (FT2 order), 20ms apart
const first = rates.filter(e => e.name === 'rate0').slice(0, 5);
// [0]=startRate set, [1]=arp tick0 (same), [2]=+7, [3]=+3
assert.ok(Math.abs(first[2].v / first[0].v - Math.pow(2, 7 / 12)) < 1e-9);
assert.ok(Math.abs(first[3].v / first[0].v - Math.pow(2, 3 / 12)) < 1e-9);
console.log(`arp timing ok: ${rates.length} rate events on 20ms grid, FT2 order`);
