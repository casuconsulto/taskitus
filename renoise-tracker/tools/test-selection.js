// test-selection.js — rectangular multi-lane selection + undo
// (job 2): geometry, ctrl+a escalation, batch ops, paste
// clipping, undo as one step.
// usage: node tools/test-selection.js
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
  const sel = await imp('../js/selection.js');
  const { projectSongToSong } = await imp('../js/project-song.js');

  const make = () => projectSongToSong({ title: 'sel', song: {
    tracks: [
      { name: 'drums', noteColumns: 2 },
      { name: 'bass' },
    ],
    instruments: [
      { name: 'a', engine: 'basic', params: {} },
      { name: 'b', engine: 'basic', params: {} },
    ],
    patterns: [{ numberOfLines: 16, tracks: [
      { lines: {
        '0': { notes: [
          { note: 'C-4', column: 0, volume: '40' },
          { note: 'E-4', column: 1 }] },
        '1': { notes: [{ note: 'D-4', column: 0 }],
          effects: [{ number: '0C', value: '20' }] },
        '2': { notes: [{ note: 'OFF', column: 0 }] },
      } },
      { lines: { '0': { notes: [{ note: 'C-2' }] } } },
    ] }],
    sequence: [{ pattern: 0 }] } });

  const cell = (song, t, l, c) =>
    song.patterns[0].tracks[t].lines[l].noteColumns[c];

  // geometry + covers
  const song = make();
  const rect = sel.makeSelection(0,
    { trackIdx: 0, lineIdx: 2, colIndex: 1, colKind: 'note' },
    { trackIdx: 1, lineIdx: 0, colIndex: 0, colKind: 'note' });
  check('geometry: normalized rectangle',
    rect.t0 === 0 && rect.t1 === 1 && rect.l0 === 0 &&
    rect.l1 === 2 && rect.col0 === 0 && rect.col1 === 1);
  check('covers: inside/outside',
    sel.selectionCovers(rect, 0, 1, 'note', 1) &&
    sel.selectionCovers(rect, 1, 0, 'note', 0) &&
    !sel.selectionCovers(rect, 0, 3, 'note', 0) &&
    !sel.selectionCovers(rect, 0, 0, 'fx', 0));
  check('label names the rectangle',
    /2 tracks/.test(sel.selectionLabel(rect)),
    sel.selectionLabel(rect));

  // ctrl+a escalation column -> track -> pattern -> pattern
  const cursor = { trackIdx: 0, lineIdx: 0, colIndex: 1,
    colKind: 'note' };
  const e1 = sel.escalateSelection(song, 0, cursor, null);
  check('escalate 1: whole column',
    e1.level === 'column' && e1.col0 === 1 && e1.col1 === 1 &&
    e1.l0 === 0 && e1.l1 === 15 && e1.t0 === 0 && e1.t1 === 0);
  const e2 = sel.escalateSelection(song, 0, cursor, e1);
  check('escalate 2: whole track incl fx',
    e2.level === 'track' && e2.col0 === 0 && e2.col1 === 1 &&
    e2.fx === true && e2.t1 === 0);
  const e3 = sel.escalateSelection(song, 0, cursor, e2);
  check('escalate 3: whole pattern (master fx lane included)',
    e3.level === 'pattern' && e3.t0 === 0 &&
    e3.t1 === song.tracks.length - 1 && e3.l1 === 15);
  const e4 = sel.escalateSelection(song, 0, cursor, e3);
  check('escalate 4: stays pattern', e4.level === 'pattern');

  // transpose with clamp, OFF untouched
  const s2 = make();
  const r2 = sel.makeSelection(0,
    { trackIdx: 0, lineIdx: 0, colIndex: 0, colKind: 'note' },
    { trackIdx: 0, lineIdx: 2, colIndex: 1, colKind: 'note' });
  const tr = sel.transposeSelection(s2, r2, 12);
  check('transpose +12 across columns',
    cell(s2, 0, 0, 0).note === 'C-5' &&
    cell(s2, 0, 0, 1).note === 'E-5' &&
    cell(s2, 0, 1, 0).note === 'D-5' && tr.changed === 3);
  check('transpose leaves OFF alone',
    cell(s2, 0, 2, 0).note === 'OFF');

  // instrument / field set / scale
  const s3 = make();
  sel.setSelectionInstrument(s3, r2, 1);
  check('instrument set on notes only',
    cell(s3, 0, 0, 0).instrument === '01' &&
    cell(s3, 0, 0, 1).instrument === '01');
  sel.setSelectionField(s3, r2, 'volume', '80');
  check('volume set', cell(s3, 0, 0, 0).volume === '80' &&
    cell(s3, 0, 1, 0).volume === '80');
  sel.scaleSelectionField(s3, r2, 'volume', 0.5);
  check('volume scale halves',
    cell(s3, 0, 0, 0).volume === '40',
    cell(s3, 0, 0, 0).volume);

  // effect set/clear
  const s4 = make();
  const fxRect = { ...r2, fx: true };
  sel.setSelectionEffect(s4, fxRect, { number: '0C', value: '33' });
  check('effect set across lines',
    s4.patterns[0].tracks[0].lines[0]
      .effectColumns[0].value === '33' &&
    s4.patterns[0].tracks[0].lines[2]
      .effectColumns[0].number === '0C');
  sel.clearSelectionEffects(s4, fxRect);
  check('effect clear',
    s4.patterns[0].tracks[0].lines[1]
      .effectColumns[0].number === '00');

  // copy/paste with clipping counted, empty stamp overwrites
  const s5 = make();
  const clip = sel.copySelection(s5, r2);
  const paste = sel.pasteClipboard(s5, 0,
    { trackIdx: 1, lineIdx: 14, colIndex: 0, colKind: 'note' },
    clip);
  check('paste clips at pattern/track edges, counted',
    paste.clipped > 0 && paste.changed > 0,
    JSON.stringify(paste));
  check('paste landed at anchor',
    cell(s5, 1, 14, 0).note === 'C-4',
    cell(s5, 1, 14, 0).note);
  const s6 = make();
  sel.pasteClipboard(s6, 0,
    { trackIdx: 0, lineIdx: 0, colIndex: 0, colKind: 'note' },
    clip);
  check('paste overwrites incl empty cells',
    cell(s6, 0, 0, 0).note === 'C-4' &&
    cell(s6, 0, 1, 1).note === '---');

  // clear
  const s7 = make();
  const cleared = sel.clearSelection(s7, r2);
  check('clear empties rectangle',
    cleared.changed >= 3 &&
    cell(s7, 0, 0, 0).note === '---' &&
    cell(s7, 1, 0, 0).note === 'C-2');

  // undo: batch is one step; structural snapshot restores
  const s8 = make();
  const stack = new sel.UndoStack();
  stack.push('batch', sel.snapshotEdit(s8, 0));
  sel.transposeSelection(s8, r2, 12);
  sel.clearSelection(s8, r2);
  const entry = stack.undo(sel.snapshotEdit(s8, 0));
  sel.restoreEdit(s8, entry.snapshot);
  check('undo restores pre-batch state in one step',
    cell(s8, 0, 0, 0).note === 'C-4' &&
    cell(s8, 0, 0, 1).note === 'E-4');
  const redoEntry = stack.redo(sel.snapshotEdit(s8, 0));
  sel.restoreEdit(s8, redoEntry.snapshot);
  check('redo reapplies batch',
    cell(s8, 0, 0, 0).note === '---');

  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
