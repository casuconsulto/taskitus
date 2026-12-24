// selection.js — multi-lane rectangular selection + batch ops
// + undo snapshots (oz, dec 23 2026).
//
// a selection is a rectangle over tracks × note columns ×
// lines in one pattern, plus effect columns when the rectangle
// reaches them: {patIdx, t0, t1, l0, l1, col0, col1, fx,
// level}. col0..col1 are note-column indices applied per track
// (clamped to each track's visible count); fx includes every
// effect column of each covered track. level records ctrl+a
// escalation: 'column' -> 'track' -> 'pattern'.
//
// batch semantics are single-cell semantics applied to every
// cell in the rectangle; the caller wraps a batch in one undo
// step. paste clips at pattern/track/column edges and counts
// the clipped cells — never wraps, never auto-widens columns.
//
// spec: specs/trackist-note-columns-track-groups.md
import { NoteColumn, EffectColumn, midiNoteToString,
  stringToMidiNote } from './model.js';
import { isNoteTrack, noteColumnCount, fxColumnCount }
  from './tracks.js';

export function makeSelection(patIdx, a, b) {
  // a/b: {trackIdx, lineIdx, colIndex, colKind}
  const fx = a.colKind === 'fx' || b.colKind === 'fx';
  return {
    patIdx,
    t0: Math.min(a.trackIdx, b.trackIdx),
    t1: Math.max(a.trackIdx, b.trackIdx),
    l0: Math.min(a.lineIdx, b.lineIdx),
    l1: Math.max(a.lineIdx, b.lineIdx),
    col0: Math.min(a.colIndex || 0, b.colIndex || 0),
    col1: Math.max(a.colIndex || 0, b.colIndex || 0),
    fx,
    level: 'rect',
  };
}

// ctrl+a escalation from the cursor cell. current level in,
// next selection out: column -> track -> pattern -> pattern.
export function escalateSelection(song, patIdx, cursor, current) {
  const pat = song.patterns[patIdx];
  const lines = pat ? pat.numberOfLines : 64;
  const level = current && current.patIdx === patIdx
    ? current.level : null;
  if (level === 'column' || level === 'track') {
    if (level === 'column') {
      const track = song.tracks[cursor.trackIdx];
      return {
        patIdx, t0: cursor.trackIdx, t1: cursor.trackIdx,
        l0: 0, l1: lines - 1, col0: 0,
        col1: Math.max(0, noteColumnCount(track) - 1),
        fx: true, level: 'track',
      };
    }
    return {
      patIdx, t0: 0, t1: song.tracks.length - 1,
      l0: 0, l1: lines - 1, col0: 0, col1: 11,
      fx: true, level: 'pattern',
    };
  }
  if (level === 'pattern') return current;
  return {
    patIdx, t0: cursor.trackIdx, t1: cursor.trackIdx,
    l0: 0, l1: lines - 1,
    col0: cursor.colKind === 'fx' ? 0 : (cursor.colIndex || 0),
    col1: cursor.colKind === 'fx' ? -1 : (cursor.colIndex || 0),
    fx: cursor.colKind === 'fx',
    level: 'column',
  };
}

export function selectionLabel(sel) {
  if (!sel) return '';
  const tracks = sel.t1 - sel.t0 + 1;
  const cols = Math.max(0, sel.col1 - sel.col0 + 1);
  const lines = sel.l1 - sel.l0 + 1;
  return `sel ${tracks} track${tracks === 1 ? '' : 's'} × ` +
    `${cols} col${cols === 1 ? '' : 's'}${sel.fx ? ' + fx' : ''}` +
    ` × ${lines} line${lines === 1 ? '' : 's'}`;
}

// does the rectangle cover this cell? colKind 'note'|'fx'.
export function selectionCovers(sel, trackIdx, lineIdx,
    colKind, colIndex) {
  if (!sel) return false;
  if (trackIdx < sel.t0 || trackIdx > sel.t1) return false;
  if (lineIdx < sel.l0 || lineIdx > sel.l1) return false;
  if (colKind === 'fx') return !!sel.fx;
  return colIndex >= sel.col0 && colIndex <= sel.col1;
}

function patternOf(song, sel) {
  return song && song.patterns[sel.patIdx];
}

// iterate note cells in the rectangle. write=true creates
// lines/columns as needed; otherwise missing cells are skipped
// (reads and clears of empty space stay free).
function eachNoteCell(song, sel, write, fn) {
  const pat = patternOf(song, sel);
  if (!pat) return 0;
  let count = 0;
  for (let t = sel.t0; t <= sel.t1; t++) {
    const track = song.tracks[t];
    if (!isNoteTrack(track)) continue;
    const pTrack = pat.tracks[t];
    if (!pTrack) continue;
    const maxCol = Math.min(sel.col1, noteColumnCount(track) - 1);
    for (let lineIdx = sel.l0; lineIdx <= sel.l1; lineIdx++) {
      if (lineIdx >= pat.numberOfLines) break;
      for (let c = sel.col0; c <= maxCol; c++) {
        let line = pTrack.lines[lineIdx];
        if (!line) {
          if (!write) continue;
          line = pTrack.getOrCreateLine(lineIdx);
        }
        let nc = line.noteColumns[c];
        if (!nc) {
          if (!write) continue;
          while (line.noteColumns.length <= c) {
            line.noteColumns.push(new NoteColumn());
          }
          nc = line.noteColumns[c];
        }
        fn(nc, t, lineIdx, c, pTrack);
        count++;
      }
    }
    if (write) pTrack._dirty = true;
  }
  return count;
}

function eachFxCell(song, sel, write, fn) {
  if (!sel.fx) return 0;
  const pat = patternOf(song, sel);
  if (!pat) return 0;
  let count = 0;
  for (let t = sel.t0; t <= sel.t1; t++) {
    const track = song.tracks[t];
    if (!track) continue;
    const pTrack = pat.tracks[t];
    if (!pTrack) continue;
    const fxCols = fxColumnCount(track);
    for (let lineIdx = sel.l0; lineIdx <= sel.l1; lineIdx++) {
      if (lineIdx >= pat.numberOfLines) break;
      for (let c = 0; c < fxCols; c++) {
        let line = pTrack.lines[lineIdx];
        if (!line) {
          if (!write) continue;
          line = pTrack.getOrCreateLine(lineIdx);
        }
        let ec = line.effectColumns[c];
        if (!ec) {
          if (!write) continue;
          while (line.effectColumns.length <= c) {
            line.effectColumns.push(new EffectColumn());
          }
          ec = line.effectColumns[c];
        }
        fn(ec, t, lineIdx, c, pTrack);
        count++;
      }
    }
    if (write) pTrack._dirty = true;
  }
  return count;
}

export function clearSelection(song, sel) {
  let changed = 0;
  eachNoteCell(song, sel, false, (nc) => {
    if (!nc.isEmpty()) changed++;
    nc.note = '---'; nc.instrument = '..'; nc.volume = '..';
    nc.panning = '..'; nc.delay = '..';
  });
  eachFxCell(song, sel, false, (ec) => {
    if (!ec.isEmpty()) changed++;
    ec.number = '00'; ec.value = '00';
  });
  markDirty(song, sel);
  return { changed };
}

function markDirty(song, sel) {
  const pat = patternOf(song, sel);
  if (!pat) return;
  for (let t = sel.t0; t <= sel.t1; t++) {
    if (pat.tracks[t]) pat.tracks[t]._dirty = true;
  }
}

export function transposeSelection(song, sel, semitones) {
  let changed = 0;
  let clamped = 0;
  eachNoteCell(song, sel, false, (nc) => {
    const midi = stringToMidiNote(nc.note);
    if (midi < 0 || midi > 119) return; // OFF/empty untouched
    const next = midi + semitones;
    const bounded = Math.max(0, Math.min(119, next));
    if (bounded !== next) clamped++;
    if (bounded !== midi) {
      nc.note = midiNoteToString(bounded);
      changed++;
    }
  });
  markDirty(song, sel);
  return { changed, clamped };
}

export function setSelectionInstrument(song, sel, instIdx) {
  const val = instIdx.toString(16).toUpperCase().padStart(2, '0');
  let changed = 0;
  eachNoteCell(song, sel, true, (nc) => {
    if (nc.note && nc.note !== '---' && nc.instrument !== val) {
      nc.instrument = val;
      changed++;
    }
  });
  return { changed };
}

// field: 'volume' | 'panning' | 'delay'. set writes value into
// every note cell that holds a note; empty cells stay empty.
export function setSelectionField(song, sel, field, value) {
  let changed = 0;
  eachNoteCell(song, sel, false, (nc) => {
    if (!nc.note || nc.note === '---') return;
    if (nc[field] !== value) { nc[field] = value; changed++; }
  });
  markDirty(song, sel);
  return { changed };
}

// scale multiplies existing hex values; '..' stays '..'.
export function scaleSelectionField(song, sel, field, factor) {
  let changed = 0;
  eachNoteCell(song, sel, false, (nc) => {
    const raw = nc[field];
    if (!raw || raw === '..') return;
    const v = parseInt(raw, 16);
    if (Number.isNaN(v)) return;
    const next = Math.max(0, Math.min(255,
      Math.round(v * factor)))
      .toString(16).toUpperCase().padStart(2, '0');
    if (next !== raw) { nc[field] = next; changed++; }
  });
  markDirty(song, sel);
  return { changed };
}

export function setSelectionEffect(song, sel, effect) {
  let changed = 0;
  eachFxCell(song, sel, true, (ec) => {
    if (ec.number !== effect.number || ec.value !== effect.value) {
      ec.number = effect.number;
      ec.value = effect.value;
      changed++;
    }
  });
  return { changed };
}

export function clearSelectionEffects(song, sel) {
  let changed = 0;
  eachFxCell(song, sel, false, (ec) => {
    if (!ec.isEmpty()) changed++;
    ec.number = '00'; ec.value = '00';
  });
  markDirty(song, sel);
  return { changed };
}

// clipboard: lanes relative to the rectangle's top-left.
// {tracks, lines, col0, noteLanes: [[{...cell}|null...]...],
//  fxLanes: [...]} — noteLanes[trackOffset] is an array over
// columns col0..col1 of per-line cell arrays.
export function copySelection(song, sel) {
  const pat = patternOf(song, sel);
  const lines = sel.l1 - sel.l0 + 1;
  const noteLanes = [];
  const fxLanes = [];
  for (let t = sel.t0; t <= sel.t1; t++) {
    const track = song.tracks[t];
    const pTrack = pat && pat.tracks[t];
    const cols = [];
    for (let c = sel.col0; c <= sel.col1; c++) {
      const cells = [];
      for (let l = 0; l < lines; l++) {
        const line = pTrack && pTrack.lines[sel.l0 + l];
        const nc = line && line.noteColumns[c];
        cells.push(nc && !nc.isEmpty() ? { ...nc } : null);
      }
      cols.push(cells);
    }
    noteLanes.push(cols);
    const fxs = [];
    if (sel.fx) {
      const fxCols = track ? fxColumnCount(track) : 0;
      for (let c = 0; c < fxCols; c++) {
        const cells = [];
        for (let l = 0; l < lines; l++) {
          const line = pTrack && pTrack.lines[sel.l0 + l];
          const ec = line && line.effectColumns[c];
          cells.push(ec && !ec.isEmpty() ? { ...ec } : null);
        }
        fxs.push(cells);
      }
    }
    fxLanes.push(fxs);
  }
  return { tracks: sel.t1 - sel.t0 + 1, lines, col0: sel.col0,
    noteLanes, fxLanes };
}

// paste anchors at the cursor cell, overwrites, clips at
// pattern/track/column edges. clipped counts cells (note and
// fx) that fell outside; empty clipboard cells overwrite with
// empty (a paste is a rectangle stamp, not a merge).
export function pasteClipboard(song, patIdx, cursor, clip) {
  const pat = song && song.patterns[patIdx];
  if (!pat || !clip) return { changed: 0, clipped: 0 };
  let changed = 0;
  let clipped = 0;
  clip.noteLanes.forEach((cols, trackOffset) => {
    const t = cursor.trackIdx + trackOffset;
    const track = song.tracks[t];
    cols.forEach((cells, colOffset) => {
      const c = (cursor.colIndex || 0) + colOffset;
      cells.forEach((cell, l) => {
        const lineIdx = cursor.lineIdx + l;
        if (!isNoteTrack(track) || lineIdx >= pat.numberOfLines ||
            c >= noteColumnCount(track)) {
          if (cell) clipped++;
          return;
        }
        const pTrack = pat.tracks[t];
        if (!pTrack) { if (cell) clipped++; return; }
        const line = pTrack.getOrCreateLine(lineIdx);
        while (line.noteColumns.length <= c) {
          line.noteColumns.push(new NoteColumn());
        }
        const nc = line.noteColumns[c];
        const next = cell || { note: '---', instrument: '..',
          volume: '..', panning: '..', delay: '..' };
        if (nc.note !== next.note ||
            nc.instrument !== next.instrument ||
            nc.volume !== next.volume ||
            nc.panning !== next.panning ||
            nc.delay !== next.delay) changed++;
        Object.assign(nc, next);
        pTrack._dirty = true;
      });
    });
  });
  clip.fxLanes.forEach((cols, trackOffset) => {
    const t = cursor.trackIdx + trackOffset;
    const track = song.tracks[t];
    cols.forEach((cells, colOffset) => {
      cells.forEach((cell, l) => {
        const lineIdx = cursor.lineIdx + l;
        if (!track || lineIdx >= pat.numberOfLines ||
            colOffset >= fxColumnCount(track)) {
          if (cell) clipped++;
          return;
        }
        const pTrack = pat.tracks[t];
        if (!pTrack) { if (cell) clipped++; return; }
        const line = pTrack.getOrCreateLine(lineIdx);
        while (line.effectColumns.length <= colOffset) {
          line.effectColumns.push(new EffectColumn());
        }
        const ec = line.effectColumns[colOffset];
        const next = cell || { number: '00', value: '00' };
        if (ec.number !== next.number || ec.value !== next.value) {
          changed++;
        }
        ec.number = next.number;
        ec.value = next.value;
        pTrack._dirty = true;
      });
    });
  });
  return { changed, clipped };
}

// ---- undo --------------------------------------------------------------
// snapshot: track structure fields + one pattern's cells (the
// pattern an edit touched; structural edits snapshot all
// patterns' track alignment via trackFields + every pattern
// when patIdx is null). instrument edits are out of scope.
const TRACK_SNAPSHOT_FIELDS = ['name', 'type', 'color', 'state',
  'soloed', 'visibleNoteColumns', 'visibleEffectColumns',
  'volume', 'panning', 'defaultInstrument', 'parentGroup',
  'collapsed'];

function cloneLines(lines) {
  const out = {};
  for (const [k, line] of Object.entries(lines || {})) {
    out[k] = {
      noteColumns: (line.noteColumns || []).map((nc) => ({ ...nc })),
      effectColumns: (line.effectColumns || [])
        .map((ec) => ({ ...ec })),
    };
  }
  return out;
}

export function snapshotEdit(song, patIdx) {
  return {
    patIdx,
    tracks: song.tracks.map((track) => {
      const out = {};
      for (const f of TRACK_SNAPSHOT_FIELDS) out[f] = track[f];
      return out;
    }),
    patterns: (patIdx === null || patIdx === undefined
      ? song.patterns.map((_, i) => i) : [patIdx])
      .map((i) => ({
        index: i,
        tracks: (song.patterns[i].tracks || []).map((pTrack) => ({
          type: pTrack.type,
          lines: cloneLines(pTrack.lines),
        })),
      })),
  };
}

export function restoreEdit(song, snapshot) {
  if (!song || !snapshot) return false;
  // track count may differ after group edits: rebuild track
  // objects from the snapshot fields, preserving rawNode by
  // position where the type still matches.
  const oldTracks = song.tracks;
  song.tracks = snapshot.tracks.map((fields, i) => {
    const track = oldTracks[i] &&
        oldTracks[i].type === fields.type
      ? oldTracks[i] : { rawNode: null };
    Object.assign(track, fields);
    return track;
  });
  for (const patSnap of snapshot.patterns) {
    const pat = song.patterns[patSnap.index];
    if (!pat) continue;
    pat.tracks = patSnap.tracks.map((pTrackSnap, tIdx) => {
      const lines = {};
      for (const [k, line] of Object.entries(pTrackSnap.lines)) {
        lines[k] = {
          lineIndex: Number(k),
          noteColumns: line.noteColumns.map((nc) =>
            Object.assign(new NoteColumn(), nc)),
          effectColumns: line.effectColumns.map((ec) =>
            Object.assign(new EffectColumn(), ec)),
        };
      }
      return {
        trackIndex: tIdx, type: pTrackSnap.type,
        aliasPatternIndex: -1, lines, automations: [],
        rawNode: null, _dirty: true,
        getOrCreateLine(lineIndex) {
          if (!this.lines[lineIndex]) {
            this.lines[lineIndex] = {
              lineIndex, noteColumns: [], effectColumns: [],
            };
          }
          return this.lines[lineIndex];
        },
      };
    });
  }
  // patterns not in the snapshot still need track alignment
  // after a structural change.
  for (const pat of song.patterns) {
    while (pat.tracks.length < song.tracks.length) {
      pat.tracks.push({
        trackIndex: pat.tracks.length, type: 'PatternTrack',
        aliasPatternIndex: -1, lines: {}, automations: [],
        rawNode: null, _dirty: true,
        getOrCreateLine(lineIndex) {
          if (!this.lines[lineIndex]) {
            this.lines[lineIndex] = {
              lineIndex, noteColumns: [], effectColumns: [],
            };
          }
          return this.lines[lineIndex];
        },
      });
    }
    if (pat.tracks.length > song.tracks.length) {
      pat.tracks.length = song.tracks.length;
    }
    pat.tracks.forEach((pTrack, i) => { pTrack.trackIndex = i; });
  }
  return true;
}

export class UndoStack {
  constructor(cap = 100) {
    this.cap = cap;
    this.undoEntries = [];
    this.redoEntries = [];
  }
  // call before mutating; snapshot is the pre-edit state.
  push(label, snapshot) {
    this.undoEntries.push({ label, snapshot });
    if (this.undoEntries.length > this.cap) {
      this.undoEntries.shift();
    }
    this.redoEntries = [];
  }
  canUndo() { return this.undoEntries.length > 0; }
  canRedo() { return this.redoEntries.length > 0; }
  // currentSnapshot: state before undoing (goes to redo).
  undo(currentSnapshot) {
    const entry = this.undoEntries.pop();
    if (!entry) return null;
    this.redoEntries.push(
      { label: entry.label, snapshot: currentSnapshot });
    return entry;
  }
  redo(currentSnapshot) {
    const entry = this.redoEntries.pop();
    if (!entry) return null;
    this.undoEntries.push(
      { label: entry.label, snapshot: currentSnapshot });
    return entry;
  }
  clear() {
    this.undoEntries = [];
    this.redoEntries = [];
  }
}
