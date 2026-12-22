// test-spc-stage.js — spc full-stage voice view data contract
// (oz dec 21 2026): core snapshot + per-voice sample history,
// host mute/solo surviving seek. synthetic spc only.
// usage: node tools/test-spc-stage.js
import { SpcEngine } from '../js/engines/spc-core.js';
import { SpcPlayer } from '../js/engines/spc-player.js';
import { makeSyntheticSpc } from './rsn-fixture.js';

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra); }
}

const bytes = makeSyntheticSpc('stage test', 'synthetic game', 'tacitus');
const engine = new SpcEngine();
engine.load(bytes);
// voice 0: vol l/r, pitch 0x1000 (=32khz rate), srcn 0, adsr on;
// noise on v1, pitch-mod on v2, echo-send on v3.
engine.dspWrite(0x00, 0x40); engine.dspWrite(0x01, 0x20);
engine.dspWrite(0x02, 0x00); engine.dspWrite(0x03, 0x10);
engine.dspWrite(0x05, 0x8f); engine.dspWrite(0x06, 0x00);
engine.dspWrite(0x3d, 0x02); // non: v1 noise
engine.dspWrite(0x2d, 0x04); // pmon: v2 pitch mod
engine.dspWrite(0x4d, 0x08); // eon: v3 echo send
engine.dspWrite(0x4c, 0x01); // kon v0
engine.render(32000);

check('voiceSnapshot exists', typeof engine.voiceSnapshot === 'function');
const snap = engine.voiceSnapshot ? engine.voiceSnapshot() : [];
check('snapshot has 8 voices', snap.length === 8);
const v0 = snap[0] || {};
check('v0 pitch register + rate honest',
  v0.pitch === 0x1000 && Math.abs(v0.rateHz - 32000) < 1,
  JSON.stringify(v0));
check('v0 env/state/vol/pan/srcn',
  v0.env > 0 && typeof v0.state === 'string' &&
  v0.volL === 0x40 && v0.volR === 0x20 && v0.srcn === 0 &&
  v0.pan > -1 && v0.pan < 0, JSON.stringify(v0));
check('flags noise/pmod/echo per voice',
  snap[1] && snap[1].noise === true &&
  snap[2] && snap[2].pitchMod === true &&
  snap[3] && snap[3].echoSend === true &&
  snap[0].noise === false, JSON.stringify(snap.slice(0, 4)));
check('per-voice sample history ring present',
  v0.history && v0.history.length >= 128 &&
  [...v0.history].every((x) => Number.isFinite(x) && Math.abs(x) <= 1));
check('spc envelope signed, no dc flag (unshifted)',
  !v0.dcOffset && v0.historyMin.length === 256 &&
  [...v0.historyMin].every((x, i) =>
    x <= v0.history[i] && v0.history[i] <= v0.historyMax[i]));

// host mute/solo: solo isolates, mute wins, seek reapplies.
const fakeAudio = { init: async () => {}, ctx: null, masterGain: null };
const player = new SpcPlayer(fakeAudio, bytes, 'stage.spc');
check('host solo api', typeof player.setVoiceSolo === 'function');
player.setVoiceSolo(2, true);
check('solo isolates other voices',
  player.engine.voices[2].muted === false &&
  player.engine.voices[0].muted === true &&
  player.engine.voices[7].muted === true);
player.setVoiceMuted(2, true);
check('mute wins over solo', player.engine.voices[2].muted === true);
player.seek(0);
check('mute/solo survive seek (engine recreated)',
  player.engine.voices[2].muted === true &&
  player.engine.voices[0].muted === true &&
  player.voiceSoloed(2) === true && player.voiceMuted(2) === true);
player.setVoiceSolo(2, false);
player.setVoiceMuted(2, false);
check('clearing solo+mute restores all',
  player.engine.voices.every((v) => !v.muted));

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
