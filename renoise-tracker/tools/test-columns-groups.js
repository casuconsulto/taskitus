// test-columns-groups.js — note columns + track groups
// (jobs 2+3): converter column addressing, serializer
// round-trip, structural ops, audibility, flattening, xrns
// round-trip, export losses, phonk fixture shape.
// usage: node tools/test-columns-groups.js
const path = require('path');
const { pathToFileURL } = require('url');
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else {
    fail++;
    console.log('FAIL', name, extra === undefined ? '' : extra);
  }
}
const imp = (p) => import(pathToFileURL(
  path.resolve(__dirname, p)).href);

async function main() {
  const { projectSongToSong, songToProjectSong } =
    await imp('../js/project-song.js');
  const tracks = await imp('../js/tracks.js');
  const { Song, Track, Pattern, PatternTrack, Instrument } =
    await imp('../js/model.js');
  const { writeXrns, flattenForExport } =
    await imp('../js/writer.js');
  const { readXrns } = await imp('../js/reader.js');
  const { validateSongForExport } =
    await imp('../js/interop/effects.js');

  // phonk loop p-96cba6c913405c4bd55e shape, rewritten:
  // drums/hats/cowbell -> one drums track, 3 note columns.
  const phonk = {
    title: 'phonk loop 01',
    song: {
      bpm: 140, lpb: 4,
      tracks: [
        { name: 'drums', noteColumns: 3, volume: 0.95,
          panning: 0.5, defaultInstrument: 0 },
        { name: 'sub bass', volume: 0.9, defaultInstrument: 1 },
        { name: 'bell lead', volume: 0.65, defaultInstrument: 2 },
      ],
      instruments: [
        { name: 'phonk kit', kind: 'meta', mapping: {
          type: 'kit', pads: [
            { note: 36, child: 'kick' },
            { note: 38, child: 'snare' },
            { note: 42, child: 'closed-hat' },
            { note: 46, child: 'open-hat' },
            { note: 56, child: 'cowbell' },
          ] } },
        { name: 'reese bass', engine: 'subtractive',
          preset: 'reese' },
        { name: 'fm bell', engine: 'fm', params: {} },
      ],
      instrumentPool: [
        { id: 'kick', name: 'kick', engine: 'drum',
          preset: 'kick-808' },
        { id: 'snare', name: 'snare', engine: 'drum',
          preset: 'snare' },
        { id: 'closed-hat', name: 'closed hat',
          engine: 'drum', preset: 'hat-closed' },
        { id: 'open-hat', name: 'open hat', engine: 'drum',
          preset: 'hat-open' },
        { id: 'cowbell', name: 'cowbell', engine: 'drum',
          preset: 'cowbell' },
      ],
      patterns: [{ name: 'loop', numberOfLines: 16, tracks: [
        { lines: {
          '0': { notes: [
            { note: 'C-3', column: 0 },
            { note: 'F#3', column: 1 },
            { note: 'G#4', column: 2 },
          ] },
          '4': { notes: [
            { note: 'D-3', column: 0 },
            { note: 'F#3', column: 1 },
          ] },
        } },
        { lines: { '0': { notes: [{ note: 'C-2' }] } } },
        { lines: { '8': { notes: [{ note: 'C-5' }] } } },
      ] }],
      sequence: [{ pattern: 0 }],
    },
  };
  const song = projectSongToSong(phonk);
  const drums = song.tracks[0];
  check('phonk: drums track has 3 note columns',
    tracks.noteColumnCount(drums) === 3);
  const line0 = song.patterns[0].tracks[0].lines[0];
  check('phonk: kick/hat/cowbell same line, columns 0/1/2',
    line0.noteColumns[0].note === 'C-3' &&
    line0.noteColumns[1].note === 'F#3' &&
    line0.noteColumns[2].note === 'G#4',
    JSON.stringify(line0.noteColumns.map((c) => c.note)));

  const ser = songToProjectSong(song);
  check('serializer: ok', ser.ok, JSON.stringify(ser.errors));
  check('serializer: noteColumns carried',
    ser.song.tracks[0].noteColumns === 3);
  const serNotes = ser.song.patterns[0].tracks[0].lines['0'].notes;
  check('serializer: column fields carried',
    serNotes.length === 3 &&
    serNotes[0].column === 0 && serNotes[1].column === 1 &&
    serNotes[2].column === 2, JSON.stringify(serNotes));
  const round = projectSongToSong({ title: ser.song.title,
    song: ser.song });
  const rLine0 = round.patterns[0].tracks[0].lines[0];
  check('round-trip: columns survive save/load',
    tracks.noteColumnCount(round.tracks[0]) === 3 &&
    rLine0.noteColumns[2].note === 'G#4');

  // legacy notes without column: arrival order, unchanged
  const legacy = projectSongToSong({ title: 'legacy', song: {
    tracks: [{ name: 'a' }],
    instruments: [{ name: 'x', engine: 'basic', params: {} }],
    patterns: [{ tracks: [{ lines: { '0': { notes: [
      { note: 'C-4' }, { note: 'E-4' }] } } }] }],
    sequence: [{ pattern: 0 }] } });
  const l0 = legacy.patterns[0].tracks[0].lines[0];
  check('legacy: arrival order fills columns, widens',
    l0.noteColumns[0].note === 'C-4' &&
    l0.noteColumns[1].note === 'E-4' &&
    tracks.noteColumnCount(legacy.tracks[0]) === 2);

  // collision: last wins, named warning
  const collide = projectSongToSong({ title: 'c', song: {
    tracks: [{ name: 'a', noteColumns: 2 }],
    instruments: [{ name: 'x', engine: 'basic', params: {} }],
    patterns: [{ tracks: [{ lines: { '0': { notes: [
      { note: 'C-4', column: 1 },
      { note: 'E-4', column: 1 }] } } }] }],
    sequence: [{ pattern: 0 }] } });
  check('collision: last wins + named warning',
    collide.patterns[0].tracks[0].lines[0]
      .noteColumns[1].note === 'E-4' &&
    collide.projectWarnings.some(
      (w) => w.code === 'column-collision'));

  // groups in song json: parent by index and by name, collapse
  const grouped = projectSongToSong({ title: 'g', song: {
    tracks: [
      { name: 'drums bus', group: true, collapsed: true,
        volume: 0.8 },
      { name: 'kick', parentIndex: 0 },
      { name: 'hats', parent: 'drums bus', noteColumns: 2 },
      { name: 'bass' },
    ],
    instruments: [{ name: 'x', engine: 'basic', params: {} }],
    patterns: [{ tracks: [
      { lines: { '0': { notes: [{ note: 'C-4' }],
        effects: [{ number: '0C', value: '40' }] } } },
      { lines: { '0': { notes: [{ note: 'C-3' }] } } },
      { lines: { '0': { notes: [
        { note: 'F#3', column: 1 }] } } },
      { lines: { '0': { notes: [{ note: 'C-2' }] } } },
    ] }],
    sequence: [{ pattern: 0 }] } });
  check('group: type + collapsed + children',
    tracks.isGroupTrack(grouped.tracks[0]) &&
    grouped.tracks[0].collapsed === true &&
    tracks.childrenOf(grouped, 0).join() === '1,2');
  check('group: note on group lane dropped + named, fx kept',
    grouped.projectWarnings.some(
      (w) => w.code === 'group-note') &&
    grouped.patterns[0].tracks[0].lines[0]
      .effectColumns[0].number === '0C');
  check('group: collapsed hides children in grid list',
    tracks.visibleTrackIndices(grouped).join() ===
      '0,3,' + (grouped.tracks.length - 1));
  const gSer = songToProjectSong(grouped);
  check('group serializer: group/collapsed/parentIndex',
    gSer.ok && gSer.song.tracks[0].group === true &&
    gSer.song.tracks[0].collapsed === true &&
    gSer.song.tracks[1].parentIndex === 0 &&
    gSer.song.tracks[2].parentIndex === 0 &&
    gSer.song.tracks[2].noteColumns === 2,
    JSON.stringify(gSer.song.tracks));

  // add/remove column rules
  const s2 = projectSongToSong(phonk);
  check('add column', tracks.addNoteColumn(s2, 0).ok &&
    tracks.noteColumnCount(s2.tracks[0]) === 4);
  const refuse = tracks.removeNoteColumn(s2, 0);
  check('remove empty last column ok', refuse.ok);
  const refuse2 = tracks.removeNoteColumn(s2, 0);
  check('remove column with notes refused, named',
    !refuse2.ok && /cowbell|holds|note/.test(refuse2.error),
    refuse2.error);
  check('column count unchanged after refusal',
    tracks.noteColumnCount(s2.tracks[0]) === 3);

  // structural ops keep pattern data attached
  const s3 = projectSongToSong({ title: 's', song: {
    tracks: [{ name: 'a' }, { name: 'b' }, { name: 'c' }],
    instruments: [{ name: 'x', engine: 'basic', params: {} }],
    patterns: [{ tracks: [
      { lines: { '0': { notes: [{ note: 'C-4' }] } } },
      { lines: { '0': { notes: [{ note: 'D-4' }] } } },
      { lines: { '0': { notes: [{ note: 'E-4' }] } } },
    ] }],
    sequence: [{ pattern: 0 }] } });
  const made = tracks.makeGroup(s3, [0, 1], 'ab bus');
  check('makeGroup: group + contiguous children',
    made.ok && tracks.isGroupTrack(s3.tracks[0]) &&
    tracks.childrenOf(s3, 0).join() === '1,2' &&
    s3.tracks[3].name === 'c');
  check('makeGroup: pattern data followed tracks',
    s3.patterns[0].tracks[1].lines[0].noteColumns[0].note ===
      'C-4' &&
    s3.patterns[0].tracks[2].lines[0].noteColumns[0].note ===
      'D-4' &&
    s3.patterns[0].tracks[3].lines[0].noteColumns[0].note ===
      'E-4');
  const nested = tracks.makeGroup(s3, [0, 3], 'nope');
  check('makeGroup: group inside group refused',
    !nested.ok && /nest/.test(nested.error), nested.error);
  const un = tracks.ungroup(s3, 0);
  check('ungroup: children plain again',
    un.ok && !tracks.hasGroups(s3) &&
    s3.tracks[0].name === 'a' && s3.tracks[1].name === 'b');

  // audibility matrix
  const s4 = projectSongToSong({ title: 'aud', song: {
    tracks: [
      { name: 'bus', group: true },
      { name: 'kick', parentIndex: 0 },
      { name: 'hats', parentIndex: 0 },
      { name: 'bass' },
    ],
    instruments: [{ name: 'x', engine: 'basic', params: {} }],
    patterns: [{ tracks: [{}, {}, {}, {}] }],
    sequence: [{ pattern: 0 }] } });
  const aud = (i) => tracks.trackAudible(s4, i);
  check('audible: all on by default',
    aud(0) && aud(1) && aud(2) && aud(3));
  s4.tracks[0].state = 'Mute';
  check('audible: group mute silences children',
    !aud(0) && !aud(1) && !aud(2) && aud(3));
  s4.tracks[0].state = 'Active';
  s4.tracks[1].soloed = true;
  check('audible: child solo keeps group path, silences bass',
    aud(0) && aud(1) && !aud(3));
  s4.tracks[1].soloed = false;
  s4.tracks[0].soloed = true;
  check('audible: group solo silences outside',
    aud(0) && aud(1) && aud(2) && !aud(3));
  s4.tracks[0].soloed = false;
  check('audible: session mute/solo sets honored',
    !tracks.trackAudible(s4, 1, new Set([0]), new Set()) &&
    tracks.trackAudible(s4, 1, new Set(), new Set([1])) &&
    !tracks.trackAudible(s4, 3, new Set(), new Set([1])));

  // flattening: channels per column, group folded
  s4.tracks[1].visibleNoteColumns = 3;
  s4.tracks[0].volume = 0.5;
  s4.tracks[1].volume = 0.8;
  const chans = tracks.flattenChannels(s4);
  check('flatten: one channel per note column',
    chans.length === 3 + 1 + 1, String(chans.length));
  check('flatten: group volume folded into child',
    Math.abs(chans[0].volume - 0.4) < 1e-9,
    String(chans[0].volume));

  // export losses + channel-limit validation name flattening
  const losses = validateSongForExport(s4, 'mod').losses;
  check('export losses name columns + groups',
    losses.some((l) => /note columns flatten/.test(l)) &&
    losses.some((l) => /group/.test(l)),
    JSON.stringify(losses));
  const flat = flattenForExport(s4);
  check('flattenForExport: plain channels + master',
    flat.tracks.filter((t) => t.type === 'SequencerTrack')
      .length === 5 &&
    !tracks.hasGroups(flat) && !tracks.hasExtraColumns(flat));

  // xrns round-trip: group + columns + collapsed + defaults
  const s5 = projectSongToSong({ title: 'xrns', song: {
    tracks: [
      { name: 'bus', group: true, collapsed: true,
        volume: 0.7, panning: 0.4 },
      { name: 'drums', parentIndex: 0, noteColumns: 3,
        volume: 0.9, defaultInstrument: 0 },
      { name: 'bass', defaultInstrument: 0 },
    ],
    instruments: [{ name: 'x', engine: 'basic', params: {} }],
    patterns: [{ tracks: [
      {},
      { lines: { '0': { notes: [
        { note: 'C-3', column: 0 },
        { note: 'F#3', column: 2 }] } } },
      { lines: { '0': { notes: [{ note: 'C-2' }] } } },
    ] }],
    sequence: [{ pattern: 0 }] } });
  const zip = await writeXrns(s5);
  const back = await readXrns(zip);
  check('xrns read: group/child/collapsed/columns preserved',
    tracks.isGroupTrack(back.tracks[0]) &&
    back.tracks[0].collapsed === true &&
    tracks.parentIndex(back, 1) === 0 &&
    tracks.noteColumnCount(back.tracks[1]) === 3,
    JSON.stringify(back.tracks.map((t) => t.type)));
  check('xrns read: notes in their columns',
    back.patterns[0].tracks[1].lines[0]
      .noteColumns[0].note === 'C-3' &&
    back.patterns[0].tracks[1].lines[0]
      .noteColumns[2].note === 'F#3');
  check('xrns read: volume/panning/defaultInstrument',
    Math.abs(back.tracks[0].volume - 0.7) < 0.01 &&
    Math.abs(back.tracks[0].panning - 0.4) < 0.01 &&
    back.tracks[1].defaultInstrument === 0,
    `${back.tracks[0].volume}/${back.tracks[0].panning}/` +
    back.tracks[1].defaultInstrument);

  // serializer refuses sample with no asset/params, named
  const s6 = new Song();
  const t6 = new Track('t', 'SequencerTrack');
  const master = new Track('Master', 'MasterTrack');
  s6.tracks = [t6, master];
  const inst6 = new Instrument('mystery sample', 0);
  s6.instruments = [inst6];
  const pat6 = new Pattern(0, 'p', 16);
  pat6.tracks = [new PatternTrack('PatternTrack'),
    new PatternTrack('PatternMasterTrack')];
  s6.patterns = [pat6];
  const refused = songToProjectSong(s6);
  check('serializer refuses unserializable sample, named',
    !refused.ok &&
    refused.errors.some((e) => e.includes('mystery sample')),
    JSON.stringify(refused.errors));

  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
