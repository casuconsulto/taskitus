// test-project-song.js — backend project json -> Song converter
// (oz dec 23: p-<id> frontend loading).
// usage: node tools/test-project-song.js
const path = require('path');
const { pathToFileURL } = require('url');
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra === undefined ? '' : extra); }
}
async function main() {
  const { projectSongToSong, isProjectId, normalizeNote } =
    await import(pathToFileURL(path.resolve(__dirname, '../js/project-song.js')).href);

  check('isProjectId p-/proj- only',
    isProjectId('p-b5a714f73e2555cfd4cc') && isProjectId('proj-abc123') &&
    !isProjectId('carter-dead-feelings') && !isProjectId('AUJwv9Mo'));
  check('normalizeNote shapes',
    normalizeNote('C-4') === 'C-4' && normalizeNote('c#3') === 'C#3' &&
    normalizeNote('Eb2') === 'D#2' && normalizeNote('c4') === 'C-4' &&
    normalizeNote(48) === 'C-4' && normalizeNote('OFF') === 'OFF' &&
    normalizeNote('junk') === '---');

  // the live smoke project shape, verbatim
  const smoke = projectSongToSong({ title: 'smoke phonk loop', song: {
    bpm: 140, tracks: [{ name: 'drums' }, { name: 'cowbell' }],
    patterns: [{ name: 'intro', lines: { '0': { notes: [{ note: 'C-4' }] } } }],
    sequence: [{ pattern: 0 }] } });
  check('smoke: title/bpm', smoke.global.songName === 'smoke phonk loop' &&
    smoke.global.bpm === 140 && smoke.global.lpb === 4);
  check('smoke: tracks + master appended',
    smoke.tracks.length === 3 &&
    smoke.tracks[0].name === 'drums' && smoke.tracks[1].name === 'cowbell' &&
    smoke.tracks[2].type === 'SequencerMasterTrack');
  const note = smoke.patterns[0].tracks[0].lines[0].noteColumns[0];
  check('smoke: C-4 on track 0 line 0, instrument 00',
    note.note === 'C-4' && note.instrument === '00', JSON.stringify(note));
  check('smoke: pattern 64 lines, sequence [0], named',
    smoke.patterns[0].numberOfLines === 64 &&
    smoke.patterns[0].name === 'intro' &&
    smoke.sequence.length === 1 && smoke.sequence[0].pattern === 0);
  check('smoke: one synth saw instrument with sample + warning',
    smoke.instruments.length === 1 &&
    smoke.instruments[0].samples[0].data.length > 0 &&
    /no sample audio/.test(smoke.loadWarnings[0]));

  // fan-out across tracks + explicit track + instrument/volume
  const fan = projectSongToSong({ song: {
    title: 't', artist: 'a', bpm: 90, lpb: 8,
    tracks: [{ name: 'a' }, { name: 'b' }],
    instruments: [{ name: 'bass' }, { name: 'lead' }],
    patterns: [{ lines: { '4': { notes: [
      { note: 'C-2', instrument: 1, volume: 0.5 },
      { note: 'G-2' }] },
      '8': { notes: [{ note: 'OFF', track: 1 }] } } }],
    sequence: [0, 0] } });
  check('fan: second note lands track 1',
    fan.patterns[0].tracks[1].lines[4].noteColumns[0].note === 'G-2');
  const n0 = fan.patterns[0].tracks[0].lines[4].noteColumns[0];
  check('fan: instrument hex + volume float -> hex',
    n0.instrument === '01' && n0.volume === '40', JSON.stringify(n0));
  check('fan: explicit track + OFF',
    fan.patterns[0].tracks[1].lines[8].noteColumns[0].note === 'OFF');
  check('fan: named instruments kept, lpb, sequence repeat',
    fan.instruments.map((i) => i.name).join() === 'bass,lead' &&
    fan.global.lpb === 8 && fan.sequence.length === 2);

  // array lines + per-track pattern tracks + empty song defaults
  const arr = projectSongToSong({ song: { tracks: [{ name: 'x' }],
    patterns: [{ name: 'p', lines: [{ notes: [{ note: 'A-3' }] }, null,
      { notes: ['B-3'] }] }] } });
  check('array lines',
    arr.patterns[0].tracks[0].lines[0].noteColumns[0].note === 'A-3' &&
    arr.patterns[0].tracks[0].lines[2].noteColumns[0].note === 'B-3' &&
    arr.sequence[0].pattern === 0);
  const per = projectSongToSong({ song: {
    tracks: [{ name: 'x' }, { name: 'y' }],
    patterns: [{ tracks: [{ lines: { '0': { notes: [{ note: 'C-3' }] } } },
      { lines: [{ notes: [{ note: 'E-3' }] }] }] }] } });
  check('per-track pattern lines',
    per.patterns[0].tracks[0].lines[0].noteColumns[0].note === 'C-3' &&
    per.patterns[0].tracks[1].lines[0].noteColumns[0].note === 'E-3');
  const empty = projectSongToSong({ title: 'bare', song: {} });
  check('empty song defaults: 1 track + master, 64-line pattern, seq',
    empty.tracks.length === 2 && empty.patterns.length === 1 &&
    empty.patterns[0].numberOfLines === 64 && empty.sequence.length === 1 &&
    empty.global.songName === 'bare');
  const long = projectSongToSong({ song: { tracks: [{ name: 'x' }],
    patterns: [{ lines: { '100': { notes: [{ note: 'C-4' }] } } }] } });
  check('lines past 64 grow pattern',
    long.patterns[0].numberOfLines === 101 &&
    long.patterns[0].tracks[0].lines[100].noteColumns[0].note === 'C-4');

  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
