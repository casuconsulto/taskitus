// tracks.js — note columns + track groups (oz, dec 23 2026).
//
// the track list stays flat: pattern tracks, audio nodes, the
// cursor, and the player all index song.tracks 1:1, and xrns on
// disk is flat too (a SequencerGroupTrack followed by children
// carrying GroupNestingLevel 1). a group is a track of type
// 'SequencerGroupTrack'; its children are the contiguous
// following tracks whose parentGroup points at it. one nesting
// level: a group cannot contain a group.
//
// note columns: a sequencer track carries 1..12 visible note
// columns, each an independent monophonic lane (audio voices are
// owned per column, js/audio.js). group/master/send lanes hold
// effects, not notes, and show no note columns in the editor.
//
// spec: specs/trackist-note-columns-track-groups.md
import { Track, PatternTrack } from './model.js';

export const MAX_NOTE_COLUMNS = 12;

export function isGroupTrack(track) {
  return !!track && track.type === 'SequencerGroupTrack';
}
export function isNoteTrack(track) {
  return !!track && track.type === 'SequencerTrack';
}

// visible note columns for editor/render: note tracks only.
export function noteColumnCount(track) {
  if (!isNoteTrack(track)) return 0;
  const n = Math.round(Number(track.visibleNoteColumns) || 1);
  return Math.min(MAX_NOTE_COLUMNS, Math.max(1, n));
}
export function fxColumnCount(track) {
  const n = Math.round(Number(track && track.visibleEffectColumns) || 1);
  return Math.min(8, Math.max(1, n));
}

export function parentIndex(song, trackIdx) {
  const track = song && song.tracks[trackIdx];
  if (!track || !Number.isInteger(track.parentGroup)) return -1;
  const parent = song.tracks[track.parentGroup];
  return isGroupTrack(parent) ? track.parentGroup : -1;
}

export function childrenOf(song, groupIdx) {
  if (!song || !isGroupTrack(song.tracks[groupIdx])) return [];
  const out = [];
  song.tracks.forEach((track, i) => {
    if (track.parentGroup === groupIdx) out.push(i);
  });
  return out;
}

// track indices the editor grid/headers/mixer show: children of
// a collapsed group hide; playback is unaffected.
export function visibleTrackIndices(song) {
  if (!song) return [];
  const out = [];
  song.tracks.forEach((track, i) => {
    const p = parentIndex(song, i);
    if (p >= 0 && song.tracks[p].collapsed) return;
    out.push(i);
  });
  return out;
}

// notes (pitched or OFF) sitting in one column of one track,
// across every pattern. column removal refuses while this is
// non-zero — never silent data loss.
export function countColumnNotes(song, trackIdx, colIdx) {
  let count = 0;
  for (const pat of (song && song.patterns) || []) {
    const pTrack = pat.tracks && pat.tracks[trackIdx];
    if (!pTrack) continue;
    for (const line of Object.values(pTrack.lines || {})) {
      const nc = line.noteColumns && line.noteColumns[colIdx];
      if (nc && nc.note && nc.note !== '---') count++;
    }
  }
  return count;
}

export function addNoteColumn(song, trackIdx) {
  const track = song && song.tracks[trackIdx];
  if (!isNoteTrack(track)) {
    return { ok: false, error: 'only a sequencer track takes note columns' };
  }
  const n = noteColumnCount(track);
  if (n >= MAX_NOTE_COLUMNS) {
    return { ok: false,
      error: `"${track.name}" already has ${MAX_NOTE_COLUMNS} note columns (the cap)` };
  }
  track.visibleNoteColumns = n + 1;
  return { ok: true, columns: n + 1 };
}

// removes the last visible column. refuses, naming the note
// count, while that column holds notes anywhere.
export function removeNoteColumn(song, trackIdx) {
  const track = song && song.tracks[trackIdx];
  if (!isNoteTrack(track)) {
    return { ok: false, error: 'only a sequencer track takes note columns' };
  }
  const n = noteColumnCount(track);
  if (n <= 1) {
    return { ok: false,
      error: `"${track.name}" has 1 note column; a track keeps at least one` };
  }
  const notes = countColumnNotes(song, trackIdx, n - 1);
  if (notes > 0) {
    return { ok: false,
      error: `column ${n} of "${track.name}" holds ${notes} note(s) — ` +
        'clear or move them first; nothing was removed' };
  }
  track.visibleNoteColumns = n - 1;
  return { ok: true, columns: n - 1 };
}

// ---- structural edits -------------------------------------------------
// every structural edit permutes song.tracks and each pattern's
// tracks together and rewrites parentGroup pointers, so pattern
// data stays attached to its track. callers re-render + rebuild
// the mixer; cursor remapping is the caller's (order is returned
// as old index -> new index, -1 for removed).

function applyOrder(song, order) {
  // order: array of old indices in new positions; may omit
  // removed tracks. returns map old -> new (-1 removed).
  const map = new Map();
  order.forEach((oldIdx, newIdx) => map.set(oldIdx, newIdx));
  const oldTracks = song.tracks;
  song.tracks = order.map((oldIdx) => oldTracks[oldIdx]);
  song.tracks.forEach((track, newIdx) => {
    if (Number.isInteger(track.parentGroup)) {
      const mapped = map.get(track.parentGroup);
      track.parentGroup = mapped === undefined ? null : mapped;
    }
    void newIdx;
  });
  for (const pat of song.patterns || []) {
    const old = pat.tracks || [];
    pat.tracks = order.map((oldIdx, newIdx) => {
      const pTrack = old[oldIdx] ||
        new PatternTrack(newIdx, patternTrackType(song.tracks[newIdx]));
      pTrack.trackIndex = newIdx;
      pTrack.type = patternTrackType(song.tracks[newIdx]);
      pTrack._dirty = true;
      return pTrack;
    });
  }
  return (oldIdx) => (map.has(oldIdx) ? map.get(oldIdx) : -1);
}

export function patternTrackType(track) {
  switch (track && track.type) {
    case 'SequencerGroupTrack': return 'PatternGroupTrack';
    case 'SequencerMasterTrack': return 'PatternMasterTrack';
    case 'SequencerSendTrack': return 'PatternSendTrack';
    default: return 'PatternTrack';
  }
}

function insertTrack(song, atIdx, track) {
  song.tracks.splice(atIdx, 0, track);
  song.tracks.forEach((t, i) => {
    if (Number.isInteger(t.parentGroup) && t.parentGroup >= atIdx) {
      t.parentGroup++;
    }
    void i;
  });
  for (const pat of song.patterns || []) {
    pat.tracks.splice(atIdx, 0,
      new PatternTrack(atIdx, patternTrackType(track)));
    pat.tracks.forEach((pTrack, i) => { pTrack.trackIndex = i; });
  }
}

function removeTrackAt(song, atIdx) {
  song.tracks.splice(atIdx, 1);
  song.tracks.forEach((t) => {
    if (Number.isInteger(t.parentGroup) && t.parentGroup > atIdx) {
      t.parentGroup--;
    }
  });
  for (const pat of song.patterns || []) {
    pat.tracks.splice(atIdx, 1);
    pat.tracks.forEach((pTrack, i) => { pTrack.trackIndex = i; });
  }
}

// wrap contiguous sequencer tracks in a new group. indices may
// be any order; they must form one contiguous run of plain
// (non-child, non-group) sequencer tracks.
export function makeGroup(song, indices, name) {
  if (!song || !Array.isArray(indices) || !indices.length) {
    return { ok: false, error: 'no tracks to group' };
  }
  const sorted = [...new Set(indices)].sort((a, b) => a - b);
  for (const i of sorted) {
    const track = song.tracks[i];
    if (isGroupTrack(track)) {
      return { ok: false,
        error: `"${track.name}" is a group — groups do not nest` };
    }
    if (!isNoteTrack(track)) {
      return { ok: false,
        error: `"${track ? track.name : i}" is not a sequencer track` };
    }
    if (parentIndex(song, i) >= 0) {
      return { ok: false,
        error: `"${track.name}" is already in a group — ungroup it first` };
    }
  }
  for (let k = 1; k < sorted.length; k++) {
    if (sorted[k] !== sorted[k - 1] + 1) {
      return { ok: false, error: 'grouped tracks must sit next to each other' };
    }
  }
  const group = new Track(name || 'group', 'SequencerGroupTrack');
  group.visibleNoteColumns = 0;
  const at = sorted[0];
  insertTrack(song, at, group);
  for (const i of sorted) song.tracks[i + 1].parentGroup = at;
  return { ok: true, groupIdx: at,
    remap: (oldIdx) => (oldIdx >= at ? oldIdx + 1 : oldIdx) };
}

// dissolve a group: children become plain tracks in place, the
// group lane (and its effect cells) goes away.
export function ungroup(song, groupIdx) {
  if (!song || !isGroupTrack(song.tracks[groupIdx])) {
    return { ok: false, error: 'not a group track' };
  }
  for (const i of childrenOf(song, groupIdx)) {
    song.tracks[i].parentGroup = null;
  }
  removeTrackAt(song, groupIdx);
  return { ok: true,
    remap: (oldIdx) => (oldIdx === groupIdx ? -1
      : oldIdx > groupIdx ? oldIdx - 1 : oldIdx) };
}

// move a plain sequencer track into a group (appended after the
// existing children), or a child out to just after the group.
export function moveTrackToGroup(song, trackIdx, groupIdx) {
  const track = song && song.tracks[trackIdx];
  if (!isNoteTrack(track)) {
    return { ok: false, error: 'only a sequencer track joins a group' };
  }
  if (!isGroupTrack(song.tracks[groupIdx])) {
    return { ok: false, error: 'target is not a group track' };
  }
  if (parentIndex(song, trackIdx) === groupIdx) {
    return { ok: true, trackIdx, remap: (i) => i };
  }
  if (parentIndex(song, trackIdx) >= 0) {
    return { ok: false,
      error: `"${track.name}" is already in a group — take it out first` };
  }
  const kids = childrenOf(song, groupIdx);
  const insertAt = (kids.length ? kids[kids.length - 1] : groupIdx) + 1;
  const order = song.tracks.map((_, i) => i)
    .filter((i) => i !== trackIdx);
  const pos = order.indexOf(insertAt === trackIdx ? insertAt + 1 : insertAt);
  order.splice(pos < 0 ? order.length : pos, 0, trackIdx);
  track.parentGroup = groupIdx;
  const remap = applyOrder(song, order);
  return { ok: true, trackIdx: remap(trackIdx), remap };
}

export function removeTrackFromGroup(song, trackIdx) {
  const track = song && song.tracks[trackIdx];
  const parent = parentIndex(song, trackIdx);
  if (parent < 0) {
    return { ok: false, error: `"${track ? track.name : trackIdx}" is not in a group` };
  }
  const kids = childrenOf(song, parent);
  const afterGroup = kids[kids.length - 1] + 1;
  const order = song.tracks.map((_, i) => i)
    .filter((i) => i !== trackIdx);
  const pos = order.indexOf(afterGroup);
  order.splice(pos < 0 ? order.length : pos, 0, trackIdx);
  track.parentGroup = null;
  const remap = applyOrder(song, order);
  return { ok: true, trackIdx: remap(trackIdx), remap };
}

// repair parent pointers after import/conversion: a child must
// follow its group contiguously; orphans and nested groups lose
// the pointer. returns warning strings.
export function normalizeGroups(song) {
  const warnings = [];
  if (!song) return warnings;
  song.tracks.forEach((track, i) => {
    if (isGroupTrack(track)) {
      if (Number.isInteger(track.parentGroup)) {
        warnings.push(
          `group "${track.name}" was nested in another group; ` +
          'groups nest one level, pointer dropped');
        track.parentGroup = null;
      }
      return;
    }
    if (!Number.isInteger(track.parentGroup)) {
      track.parentGroup = null;
      return;
    }
    const p = track.parentGroup;
    if (!isGroupTrack(song.tracks[p]) || p >= i) {
      warnings.push(
        `track "${track.name}" pointed at a missing group; ` +
        'kept as a plain track');
      track.parentGroup = null;
    }
  });
  // contiguity: pull each group's children directly behind it,
  // preserving relative order of everything else.
  const order = [];
  const placed = new Set();
  song.tracks.forEach((track, i) => {
    if (placed.has(i)) return;
    if (parentIndex(song, i) >= 0) return; // placed with its group
    order.push(i); placed.add(i);
    if (isGroupTrack(track)) {
      for (const kid of childrenOf(song, i)) {
        if (!placed.has(kid)) { order.push(kid); placed.add(kid); }
      }
    }
  });
  song.tracks.forEach((_, i) => {
    if (!placed.has(i)) order.push(i);
  });
  const moved = order.some((oldIdx, newIdx) => oldIdx !== newIdx);
  let remap = (i) => i;
  if (moved) {
    warnings.push('group children were not contiguous; reordered ' +
      'to sit under their group');
    remap = applyOrder(song, order);
  }
  warnings.remap = remap;
  return warnings;
}

// ---- audibility --------------------------------------------------------
// a track sounds when neither it nor its group is muted (song
// state or session mute), and either nothing is soloed or it,
// its group, or (for the group channel itself) any child is
// soloed. session sets hold track indices (player mute/solo).
export function trackAudible(song, trackIdx, sessionMuted, sessionSolo) {
  const track = song && song.tracks[trackIdx];
  if (!track) return false;
  const muted = sessionMuted || new Set();
  const solo = sessionSolo || new Set();
  if (track.state === 'Mute' || muted.has(trackIdx)) return false;
  const parent = parentIndex(song, trackIdx);
  if (parent >= 0) {
    const group = song.tracks[parent];
    if (group.state === 'Mute' || muted.has(parent)) return false;
  }
  const anySolo = solo.size > 0 ||
    song.tracks.some((t) => t.soloed);
  if (!anySolo) return true;
  if (track.soloed || solo.has(trackIdx)) return true;
  if (parent >= 0 &&
      (song.tracks[parent].soloed || solo.has(parent))) return true;
  if (isGroupTrack(track)) {
    return childrenOf(song, trackIdx).some((i) =>
      song.tracks[i].soloed || solo.has(i));
  }
  return false;
}

// ---- export flattening -------------------------------------------------
// mod/xm/s3m channels: one channel per note column of each
// sequencer track; group volume/panning/mute fold into children.
// returns [{trackIdx, colIdx, name, volume, panning, muted}].
export function flattenChannels(song) {
  const out = [];
  if (!song) return out;
  song.tracks.forEach((track, i) => {
    if (!isNoteTrack(track)) return;
    const parent = parentIndex(song, i);
    const group = parent >= 0 ? song.tracks[parent] : null;
    const cols = Math.max(1, noteColumnCount(track));
    for (let c = 0; c < cols; c++) {
      out.push({
        trackIdx: i,
        colIdx: c,
        name: cols > 1 ? `${track.name} ${c + 1}` : track.name,
        volume: (track.volume ?? 1) * (group ? (group.volume ?? 1) : 1),
        panning: group
          ? Math.min(1, Math.max(0,
              (track.panning ?? 0.5) + ((group.panning ?? 0.5) - 0.5)))
          : (track.panning ?? 0.5),
        muted: track.state === 'Mute' ||
          !!(group && group.state === 'Mute'),
      });
    }
  });
  return out;
}

export function hasGroups(song) {
  return !!song && song.tracks.some((t) => isGroupTrack(t));
}
export function hasExtraColumns(song) {
  return !!song && song.tracks.some((t) => noteColumnCount(t) > 1);
}
