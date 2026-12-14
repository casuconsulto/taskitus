// test-panic.js — panic button engine behavior + audition gate
// (js/audio.js panic/cut paths), translated from
// tests/spec/panic-audition.ptest. mock voices record stop
// calls; real silence is oz's ear check.
// usage: node tools/test-panic.js   (exit 0 = all pass)
const path = require('path');
const { pathToFileURL } = require('url');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra === undefined ? '' : extra); }
}

class MockParam {
  constructor(v = 0) { this.value = v; this.events = []; }
  setValueAtTime(v, t) { this.events.push(['set', v, t]); this.value = v; return this; }
  linearRampToValueAtTime(v, t) { this.events.push(['lin', v, t]); return this; }
  exponentialRampToValueAtTime(v, t) { this.events.push(['exp', v, t]); return this; }
  setTargetAtTime(v, t, tc) { this.events.push(['target', v, t, tc]); return this; }
  cancelScheduledValues(t) { this.events.push(['cancel', t]); return this; }
}
function mockGain() { return { gain: new MockParam(1) }; }
function mockSrc() {
  return { stoppedAt: null, stop(t) { this.stoppedAt = t; } };
}
function sampleVoice(stopTime) {
  return { src: mockSrc(), gain: mockGain(), vol: 0.8, stopTime: stopTime || null, lfoNodes: [mockSrc()] };
}
function synthVoice() {
  const v = {
    isSynth: true, src: mockSrc(), gain: mockGain(), vol: 0.9,
    stopTime: null, isStopped: false, cutAt: null,
    cut(t) { v.isStopped = true; v.cutAt = t; },
  };
  return v;
}

(async () => {
  const audio = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'audio.js')).href);
  const eng = new audio.AudioEngine();
  eng.ctx = { currentTime: 10 };
  eng.song = { sequence: [{}], getSequencePattern: () => 0 };

  // ---- panic while playing, with scheduled-ahead voices ----
  const now = sampleVoice(null);
  const future = sampleVoice(12.5); // scheduled 2.5s ahead (hidden tab)
  const synth = synthVoice();
  eng.activeVoices.set(0, [now, future]);
  eng.activeVoices.set(1, [synth]);
  eng.isPlaying = true;
  eng.scheduledJump = { seq: 1, line: 0, kind: 'position' };
  eng.synthRuntime.set(0, { cutoff: 900 });
  let stateEvents = [];
  eng.onStateChange = (p) => stateEvents.push(p);
  eng.timerId = setTimeout(() => {}, 100000);

  check('panic: engine exposes panic()', typeof eng.panic === 'function');
  if (typeof eng.panic === 'function') eng.panic();

  check('panic: transport stopped + state notified',
    eng.isPlaying === false && stateEvents.join() === 'false');
  check('panic: scheduler timer + scheduled jump cleared',
    eng.timerId === null && eng.scheduledJump === null);
  check('panic: voice registry empty', eng.activeVoices.size === 0);
  check('panic: sounding sample voice stopped now, not at stopTime',
    now.src.stoppedAt !== null && now.src.stoppedAt <= 10.05, now.src.stoppedAt);
  check('panic: scheduled-ahead voice stopped before it can sound',
    future.src.stoppedAt !== null && future.src.stoppedAt <= 10.05, future.src.stoppedAt);
  check('panic: lfo nodes stopped too',
    now.lfoNodes[0].stoppedAt !== null && now.lfoNodes[0].stoppedAt <= 10.05);
  check('panic: synth voice hard-cut (not release tail)',
    synth.isStopped === true && synth.cutAt !== null && synth.cutAt <= 10.05, synth.cutAt);
  check('panic: synth runtime overrides cleared', eng.synthRuntime.size === 0);

  // ---- panic when already stopped (stuck audition case) ----
  const stuck = sampleVoice(null);
  eng.activeVoices.set(2, [stuck]);
  eng.isPlaying = false;
  stateEvents = [];
  if (typeof eng.panic === 'function') eng.panic();
  check('panic: works while transport stopped, still cuts + notifies',
    stuck.src.stoppedAt !== null && stuck.src.stoppedAt <= 10.05 &&
    eng.activeVoices.size === 0 && stateEvents.join() === 'false');

  // ---- cutTrackVoices: synth voices cut, future voices die now ----
  const s2 = synthVoice();
  const f2 = sampleVoice(99);
  eng.activeVoices.set(0, [s2, f2]);
  eng.cutTrackVoices(0, 10);
  check('cut: synth voice uses cut(), sample stops now not stopTime',
    s2.cutAt === 10 && f2.src.stoppedAt <= 10.05,
    JSON.stringify({ cutAt: s2.cutAt, stoppedAt: f2.src.stoppedAt }));

  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
