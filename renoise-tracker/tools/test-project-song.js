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
  const { projectSongToSong, isProjectId, normalizeNote,
    loadProjectAssets, loadInstrumentIndex } =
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

  // ---- phase 1: synth instruments honored per engine ----
  const specified = projectSongToSong({ song: {
    schema: 'trackist-project-song/1', title: 'specified',
    bpm: 132, lpb: 4,
    tracks: [
      { name: 'drums', volume: 0.8, panning: 0.4, defaultInstrument: 2 },
      { name: 'bass', mute: true, solo: false, defaultInstrument: 0 },
      { name: 'lead', solo: true },
    ],
    instruments: [
      { name: 'acid bass', kind: 'synth', engine: 'subtractive',
        preset: 'acid-303', params: { cutoff: 900 } },
      { name: 'kick', kind: 'synth', engine: 'drum',
        preset: '808-kick' },
      { name: 'kit', kind: 'meta', children: [1, 3],
        mapping: { type: 'kit', pads: [
          { note: 'C-4', child: 1 },
          { note: 'D-4', child: 3, choke: 'hat' } ] },
        params: { velocityCurve: 0.5 } },
      { name: 'hat', kind: 'synth', engine: 'drum',
        settings: { model: 'hihat-closed' },
        params: { decay: 40, tone: 8000 } },
      { name: 'bell', kind: 'synth', engine: 'fm',
        preset: 'fm-bell', volume: 0.7 },
      { name: 'organ', kind: 'synth', engine: 'additive',
        params: { h1: 1, h2: 0.5, sustain: 0.8 } },
      { name: 'lead saw', kind: 'synth', engine: 'basic',
        settings: { wave: 'saw' }, params: { ampSustain: 0.6 } },
      { name: 'coin', kind: 'synth', engine: 'sfxr',
        preset: 'coin' },
    ],
    patterns: [{ name: 'main', tracks: [
      { lines: { '0': { notes: [{ note: 'C-4' }],
          effects: [{ number: 'P5', value: '40' }] },
        '4': { notes: [{ note: 'D-4', volume: 0.5 }] } } },
      { lines: { '0': { notes: [{ note: 'C-2', instrument: 0,
          effects: [{ number: 'Q0', value: 'FF' }] }] } } },
      { lines: { '0': { notes: [{ note: 'E-4', instrument: 4 }] } } },
    ] }],
    sequence: [0],
  } });
  check('specified: loads with no warning',
    specified.loadWarnings.length === 0,
    JSON.stringify(specified.loadWarnings));
  check('specified: subtractive live, preset inherited + override',
    specified.instruments[0].kind === 'synth' &&
    specified.instruments[0].synth.engine === 'subtractive' &&
    specified.instruments[0].synth.params.cutoff === 900 &&
    specified.instruments[0].synth.params.resonance === 6 &&
    specified.instruments[0].samples[0].data.length > 1000);
  check('specified: drum preset live drum instrument',
    specified.instruments[1].kind === 'synth' &&
    specified.instruments[1].synth.engine === 'drum' &&
    specified.instruments[1].synth.settings.model === 'kick' &&
    specified.instruments[1].synth.params.basePitch === 48);
  check('specified: drum aliases in authored params translate',
    specified.instruments[3].synth.params.noiseDecay === 40 &&
    specified.instruments[3].synth.params.noiseCutoff === 8000 &&
    specified.instruments[3].synth.settings.model === 'hihat-closed');
  check('specified: legacy kit children normalize into pool',
    specified.instruments[2].kind === 'meta' &&
    specified.instruments[2].meta.children.join() === 'kick,hat' &&
    specified.instruments[2].meta.mapping.pads.length === 2 &&
    specified.instruments[2].meta.mapping.pads[0].child === 'kick' &&
    specified.instruments[2].meta.mapping.pads[1].choke === 'hat' &&
    specified.instruments[1].pool === true &&
    specified.instruments[1].poolId === 'kick' &&
    specified.instruments[3].pool === true);
  check('specified: fm/additive/basic/sfxr bake to samples',
    [4, 5, 6, 7].every((i) =>
      specified.instruments[i].kind === 'sample' &&
      specified.instruments[i].samples[0].data.length > 1000 &&
      specified.instruments[i].samples[0].baseNote === 48));
  check('specified: baked provenance + volume land',
    specified.instruments[4].bakedFrom.engine === 'fm' &&
    specified.instruments[4].bakedFrom.preset === 'fm-bell' &&
    specified.instruments[4].samples[0].volume === 0.7);
  check('specified: track volume/panning/mute/solo/defaultInstrument',
    specified.tracks[0].volume === 0.8 &&
    specified.tracks[0].panning === 0.4 &&
    specified.tracks[0].defaultInstrument === 2 &&
    specified.tracks[1].state === 'Mute' &&
    specified.tracks[2].soloed === true);
  const drumNote = specified.patterns[0].tracks[0].lines[0]
    .noteColumns[0];
  check('specified: note without instrument -> track default (kit)',
    drumNote.instrument === '02', JSON.stringify(drumNote));
  check('specified: P/Q effect commands survive conversion',
    specified.patterns[0].tracks[0].lines[0]
      .effectColumns[0].number === 'P5' &&
    specified.patterns[0].tracks[1].lines[0]
      .effectColumns[0].number === 'Q0');

  // fallback warning only on actual fallback, naming instruments
  const mixed = projectSongToSong({ song: {
    schema: 'trackist-project-song/1', title: 'mixed',
    tracks: [{ name: 't' }],
    instruments: [
      { name: 'good bass', kind: 'synth', engine: 'subtractive' },
      { name: 'mystery', kind: 'synth', engine: 'theremin' },
      { name: 'name only' },
      { name: 'bad preset', kind: 'synth', engine: 'drum',
        preset: 'nope-9000', settings: { model: 'snare' } },
      { name: 'clamped', kind: 'synth', engine: 'subtractive',
        params: { cutoff: 99999, bogus: 3 } },
    ],
    patterns: [{ lines: { '0': { notes: [{ note: 'C-4' }] } } }],
    sequence: [0],
  } });
  const codes = mixed.projectWarnings.map((w) => w.code);
  check('fallback: warning per fallen instrument, named with why',
    mixed.loadWarnings.some((w) =>
      /"mystery".*unknown engine "theremin"/.test(w)) &&
    mixed.loadWarnings.some((w) =>
      /"name only".*no kind\/engine/.test(w)) &&
    !mixed.loadWarnings.some((w) => /good bass/.test(w)),
    JSON.stringify(mixed.loadWarnings));
  check('fallback: structured warning codes',
    codes.includes('fallback-saw') && codes.includes('unknown-preset') &&
    codes.includes('param-clamped') && codes.includes('unknown-field'),
    codes.join());
  check('fallback: unknown preset still builds from params/settings',
    mixed.instruments[3].kind === 'synth' &&
    mixed.instruments[3].synth.settings.model === 'snare');
  check('fallback: clamped param lands at range max',
    mixed.instruments[4].synth.params.cutoff === 12000);
  check('fallback: fallen instruments play generated saw sample',
    mixed.instruments[1].kind === 'sample' &&
    mixed.instruments[1].samples[0].data.length > 1000);

  // sample instruments: asset fetch + decode population,
  // failure degrades that instrument only
  const hex = 'a'.repeat(64);
  const wav = specified.instruments[4].samples[0].data;
  const sampleSong = projectSongToSong({ song: {
    schema: 'trackist-project-song/1', title: 'baked',
    tracks: [{ name: 't', defaultInstrument: 0 }],
    instruments: [
      { name: 'baked kick', kind: 'sample', asset: `sha256:${hex}`,
        baseNote: 48, transpose: 2, finetune: -10, volume: 0.9,
        panning: 0.25, loop: { mode: 'Forward', start: 100, end: 900 },
        baked_from: { engine: 'drum', preset: '808-kick' } },
      { name: 'bass', kind: 'synth', engine: 'subtractive' },
    ],
    patterns: [{ lines: { '0': { notes: [{ note: 'C-4' }] } } }],
    sequence: [0],
  } });
  check('sample: pending asset, fields land on Sample model',
    sampleSong.instruments[0].pendingAsset === hex &&
    sampleSong.instruments[0].samples[0].transpose === 2 &&
    sampleSong.instruments[0].samples[0].loopMode === 'Forward' &&
    sampleSong.instruments[0].samples[0].loopEnd === 900 &&
    sampleSong.instruments[0].bakedFrom.preset === '808-kick' &&
    sampleSong.loadWarnings.length === 0);
  let fetchedUrl = null;
  await loadProjectAssets(sampleSong, async (url) => {
    fetchedUrl = url;
    return { ok: true, status: 200,
      arrayBuffer: async () => wav.buffer.slice(
        wav.byteOffset, wav.byteOffset + wav.byteLength) };
  });
  check('sample: fetched same-origin /api/assets/<hex>, data set',
    fetchedUrl.endsWith(`/api/assets/${hex}`) &&
    sampleSong.instruments[0].samples[0].data.length === wav.length &&
    !sampleSong.instruments[0].pendingAsset &&
    sampleSong.loadWarnings.length === 0, fetchedUrl);

  const missingSong = projectSongToSong({ song: {
    schema: 'trackist-project-song/1', title: 'missing asset',
    tracks: [{ name: 't' }],
    instruments: [
      { name: 'gone', kind: 'sample', asset: `sha256:${hex}` },
      { name: 'bass', kind: 'synth', engine: 'subtractive' },
    ],
    patterns: [{ lines: { '0': { notes: [{ note: 'C-4' }] } } }],
    sequence: [0],
  } });
  await loadProjectAssets(missingSong, async () =>
    ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }));
  check('sample: missing asset -> fallback saw + named warning, rest loads',
    missingSong.instruments[0].samples[0].data.length > 1000 &&
    missingSong.instruments[1].kind === 'synth' &&
    missingSong.projectWarnings.some((w) =>
      w.code === 'asset-missing' && /"gone"/.test(w.message)),
    JSON.stringify(missingSong.loadWarnings));

  // invalid meta degrades, valid meta in same song survives
  const metaBad = projectSongToSong({ song: {
    schema: 'trackist-project-song/1', title: 'meta bad',
    tracks: [{ name: 't' }],
    instruments: [
      { name: 'kick', kind: 'synth', engine: 'drum',
        settings: { model: 'kick' } },
      { name: 'loop kit', kind: 'meta', children: [1],
        mapping: { type: 'kit', pads: [{ note: 'C-4', child: 1 }] } },
      { name: 'ghost kit', kind: 'meta', children: [9],
        mapping: { type: 'kit', pads: [{ note: 'C-4', child: 9 }] } },
    ],
    patterns: [{ lines: { '0': { notes: [{ note: 'C-4' }] } } }],
    sequence: [0],
  } });
  check('meta: self/cycle + missing child degrade to fallback, named',
    metaBad.instruments[1].kind === 'sample' &&
    metaBad.instruments[2].kind === 'sample' &&
    metaBad.loadWarnings.some((w) => /"loop kit".*itself|cycle/.test(w)) &&
    metaBad.loadWarnings.some((w) => /"ghost kit".*does not exist/.test(w)),
    JSON.stringify(metaBad.loadWarnings));

  // template flag passthrough
  const tpl = projectSongToSong({ song: {
    schema: 'trackist-project-song/1', title: 'acid template',
    template: true, templateNotes: 'bass + kit, sections named',
    tracks: [{ name: 'drums' }],
    instruments: [{ name: 'kick', kind: 'synth', engine: 'drum',
      preset: '808-kick' }],
    patterns: [{ name: 'intro', lines: {} }],
    sequence: [0],
  } });
  check('template: flag + notes passthrough, no warning',
    tpl.template === true && /sections/.test(tpl.templateNotes) &&
    tpl.loadWarnings.length === 0);

  // load selection: cursor track defaultInstrument wins, so a
  // kit template opens on the kit, not child index 0
  const kitSong = projectSongToSong({ song: {
    schema: 'trackist-project-song/1', title: 'kit load',
    tracks: [{ name: 'drums', defaultInstrument: 1 },
      { name: 'bass', defaultInstrument: 2 }, { name: 'bare' }],
    instruments: [
      { name: 'kick', kind: 'synth', engine: 'drum', preset: '808-kick' },
      { name: 'kit', kind: 'meta', children: [0],
        mapping: { type: 'kit', pads: [{ note: 'C-4', child: 0 }] } },
      { name: 'bass', kind: 'synth', engine: 'subtractive',
        preset: 'acid-303' } ],
    patterns: [{ lines: {} }], sequence: [0],
  } });
  check('loadInstrumentIndex: track default selected on open',
    loadInstrumentIndex(kitSong, 0) === 1 &&
    loadInstrumentIndex(kitSong, 1) === 2);
  check('loadInstrumentIndex: no default -> null (unchanged)',
    loadInstrumentIndex(kitSong, 2) === null &&
    loadInstrumentIndex(smoke, 0) === null &&
    loadInstrumentIndex(null, 0) === null &&
    loadInstrumentIndex({ instruments: [{}],
      tracks: [{ defaultInstrument: 9 }] }, 0) === null);

  // ---- sub-instrument pool (canonical form) ----
  const pooled = projectSongToSong({ song: {
    schema: 'trackist-project-song/1', title: 'pooled',
    tracks: [{ name: 'drums', defaultInstrument: 0 },
      { name: 'drums2', defaultInstrument: 1 }],
    instruments: [
      { name: 'acid kit', kind: 'meta', mapping: { type: 'kit',
        pads: [{ note: 'C-4', child: 'kick' },
          { note: 'D-4', child: 'snare' }] } },
      { name: 'phonk kit', kind: 'meta', mapping: { type: 'kit',
        pads: [{ note: 'C-4', child: 'kick' },
          { note: 'E-4', child: 'cowbell' }] } },
      { name: 'bass', kind: 'synth', engine: 'subtractive',
        preset: 'acid-303' } ],
    instrumentPool: [
      { id: 'kick', name: 'kick', kind: 'synth', engine: 'drum',
        preset: '808-kick' },
      { id: 'snare', name: 'snare', kind: 'synth', engine: 'drum',
        preset: '808-snare' },
      { id: 'cowbell', name: 'cowbell', kind: 'synth',
        engine: 'fm', preset: 'fm-bell' },
      { id: 'orphan', name: 'orphan sub', kind: 'synth',
        engine: 'drum', settings: { model: 'clap' } } ],
    patterns: [{ tracks: [
      { lines: { '0': { notes: [{ note: 'C-4' }] },
        '4': { notes: [{ note: 'D-4', instrument: 'snare' }] } } },
      { lines: { '0': { notes: [{ note: 'C-4' }] } } } ] }],
    sequence: [0],
  } });
  const poolInsts = pooled.instruments.filter((i) => i.pool);
  check('pool: subs flagged with ids, top-level unflagged',
    poolInsts.length === 4 &&
    poolInsts.map((i) => i.poolId).join() ===
      'kick,snare,cowbell,orphan' &&
    pooled.instruments.slice(0, 3).every((i) => !i.pool));
  check('pool: shared kick resolves for both kits, orphan survives',
    pooled.instruments[0].meta.mapping.pads[0].child === 'kick' &&
    pooled.instruments[1].meta.mapping.pads[0].child === 'kick' &&
    poolInsts.some((i) => i.poolId === 'orphan'));
  const poolNote = pooled.patterns[0].tracks[0].lines[4]
    .noteColumns[0];
  check('pool: pattern pool-id ref normalized to kit, named',
    poolNote.instrument === '00' &&
    pooled.loadWarnings.some((w) =>
      /pool instrument "snare" directly/.test(w)),
    JSON.stringify(pooled.loadWarnings));
  check('pool: no other warnings on pool-form song',
    pooled.loadWarnings.length === 1,
    JSON.stringify(pooled.loadWarnings));

  const dangling = projectSongToSong({ song: {
    schema: 'trackist-project-song/1', title: 'dangling',
    tracks: [{ name: 'drums', defaultInstrument: 0 }],
    instruments: [
      { name: 'kit', kind: 'meta', mapping: { type: 'kit',
        pads: [{ note: 'C-4', child: 'ghost' }] } } ],
    instrumentPool: [],
    patterns: [{ lines: { '0': { notes: [{ note: 'C-4' }] } } }],
    sequence: [0],
  } });
  check('pool: dangling ref degrades meta, named',
    dangling.instruments[0].kind === 'sample' &&
    dangling.loadWarnings.some((w) =>
      /pool instrument "ghost" does not exist/.test(w)),
    JSON.stringify(dangling.loadWarnings));

  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
