// project-song.js — backend project json -> Song model (oz dec 23;
// instruments phase 1-1d dec 23).
//
// server projects (trackist-projects, p-<id> links) store song
// json: schema "trackist-project-song/1", or the loose v0 shape
// (absence of schema) which keeps loading indefinitely.
// instruments carry their sound: synth entries (live
// subtractive/drum, other engines baked from params), sample
// entries referencing content-addressed assets
// (sha256:<hex>, fetched same-origin from /api/assets/<hex>),
// meta entries triggering sub-instruments from the shared
// pool (instrumentPool[] with stable ids; mapping rows
// reference pool ids, legacy index references normalize into
// the pool). only an
// instrument that actually falls back (v0 name-only, unknown
// engine/kind, missing asset, invalid meta) plays the
// generated synth saw, and the load warning names it and why.
// a fully specified song loads with no warning.
//
// warnings are structured {code, message} on
// song.projectWarnings; messages also land on song.loadWarnings
// (the string list the ui surfaces).
//
// loose pattern shapes accepted:
//   {name, lines: {"0": {notes: [{note, instrument?, volume?,
//                                 track?, effects?}]}}}
//   {name, lines: [ {notes:[...]}, null, ... ]}  (array form)
//   {name, tracks: [{lines: {...}|[...]}]}      (per-track lines)
// note without instrument -> track.defaultInstrument -> 0.
// sequence entries: {pattern: n} | n. default 64 lines/pattern.
import { Song, Track, Instrument, Sample, NoteColumn,
  EffectColumn, SequenceEntry, Pattern, PatternTrack }
  from './model.js';
import { generateSampleFromEngine } from './synth-gen.js';
import { makeSynthData, isLiveEngine, synthGenParams }
  from './synth.js';
import {
  ENGINE_DESCRIPTORS, findPreset, clampEngineParams,
  validateEngineSettings, translateDrumParams,
} from './instrument-schema.js';
import { makeMetaData, validateMetaGraph, mappingChildren,
  poolIdForName, isMetaInstrument, isPoolInstrument,
  owningMetaIndex } from './meta.js';
import { MAX_NOTE_COLUMNS, isGroupTrack, normalizeGroups,
  patternTrackType } from './tracks.js';

// same-origin (oz ruling dec 23 2026): projects are part of
// trackist, not their own subdomain. the api lives under the
// trackist host — /api/projects/* (+ /api/templates,
// /api/assets/*, /api/session, /login) — preview host proxies
// to the backend service, canonical host routes via caddy to
// the same backend (flip dec 23; templates/assets canonical
// routing is oz's flip call). '' on root-shaped hosts
// (canonical + trackist.preview); the prefixed preview shapes
// keep their prefix so the fetch stays under the same mount
// the page was served from.
export const PROJECT_API_BASE = (() => {
  const path = (typeof location !== 'undefined' &&
    location.pathname) || '';
  const m = path.match(/^\/(?:preview\/)?trackist(?=\/|$)/);
  return m ? m[0] : '';
})();

// instrument to select when a project opens: the cursor
// track's defaultInstrument, so a kit template opens with the
// kit selected (pads in the bottom sheet) instead of whatever
// index a previous song left behind — index 0 is usually a kit
// child, and piano notes on it are one drum transposed.
// returns null when the track declares no usable default;
// callers fall back to 0 for projects, leave library loads
// untouched.
export function loadInstrumentIndex(song, trackIdx = 0) {
  if (!song || !Array.isArray(song.instruments)) return null;
  const track = (song.tracks || [])[trackIdx];
  const di = track ? track.defaultInstrument : null;
  if (Number.isInteger(di) && di >= 0 &&
      di < song.instruments.length) return di;
  return null;
}

export function isProjectId(id) {
  return /^(p|proj)-[a-z0-9]+$/i.test(String(id || ''));
}

const clampInt = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const clamp01 = (v, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : dflt;
};

// note names: 'C-4' / 'C#4' / 'c4' / 'OFF' / midi number.
export function normalizeNote(note) {
  if (typeof note === 'number' && Number.isFinite(note)) {
    if (note === 120) return 'OFF';
    const names = ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#',
      'G-', 'G#', 'A-', 'A#', 'B-'];
    const m = Math.round(note);
    return (m >= 0 && m <= 119)
      ? names[m % 12] + Math.floor(m / 12) : '---';
  }
  const s = String(note || '').trim().toUpperCase();
  if (s === 'OFF' || s === '---') return s;
  const m = s.match(/^([A-G])(#|B|-)?(-?\d)$/);
  if (!m) return '---';
  const flat = { DB: 'C#', EB: 'D#', GB: 'F#', AB: 'G#', BB: 'A#' };
  const name = m[2] === '#' ? m[1] + '#'
    : m[2] === 'B' ? (flat[m[1] + 'B'] || m[1] + '-')
    : m[1] + '-';
  return name + m[3];
}

function hex2(v, dflt) {
  if (v === undefined || v === null || v === '' || v === '..') {
    return dflt;
  }
  if (typeof v === 'number' && Number.isFinite(v)) {
    return Math.min(255, Math.max(0, Math.round(v)))
      .toString(16).toUpperCase().padStart(2, '0');
  }
  const s = String(v).trim().toUpperCase();
  return /^[0-9A-F]{1,2}$/.test(s) ? s.padStart(2, '0') : dflt;
}

// effect number: hex codes plus P/Q parameter commands
// (P<hex idx> set / Q<hex idx> slide) pass through verbatim.
function effectNumber(v) {
  if (typeof v === 'string') {
    const s = v.trim().toUpperCase();
    if (/^[0-9A-Z]{1,2}$/.test(s)) return s.padStart(2, '0');
  }
  return hex2(v, '00');
}

// one loose note -> NoteColumn. volume 0..1 float or 0..127 /
// hex string all land as renoise hex (80 = full). instrument:
// explicit index wins, else the track's defaultInstrument,
// else 0.
function toNoteColumn(n, defaultInstrument, poolRef) {
  const raw = (n && typeof n === 'object') ? n : { note: n };
  // pattern columns address top-level instruments only: a
  // pool-id reference normalizes to the owning meta, named.
  if (typeof raw.instrument === 'string' && poolRef &&
      poolRef.has(raw.instrument)) {
    const metaIdx = poolRef.get(raw.instrument);
    poolRef.warn(raw.instrument, metaIdx);
    raw.instrument = metaIdx === null ? 0 : metaIdx;
  }
  let volume = '..';
  if (raw.volume !== undefined && raw.volume !== null) {
    volume = (typeof raw.volume === 'number' && raw.volume <= 1)
      ? hex2(Math.round(raw.volume * 0x80), '..')
      : hex2(raw.volume, '..');
  }
  const instIdx = (raw.instrument !== undefined &&
      raw.instrument !== null)
    ? raw.instrument
    : (defaultInstrument !== null && defaultInstrument !== undefined
        ? defaultInstrument : 0);
  return new NoteColumn(
    normalizeNote(raw.note),
    hex2(instIdx, '00'),
    volume,
    hex2(raw.panning, '..'),
    hex2(raw.delay, '..'));
}

// lines object|array -> [[lineIdx, notesArray], ...]
function lineEntries(lines) {
  if (Array.isArray(lines)) {
    return lines.map((l, i) => [i, l]).filter(([, l]) => l);
  }
  if (lines && typeof lines === 'object') {
    return Object.entries(lines)
      .map(([k, l]) => [parseInt(k, 10), l])
      .filter(([i, l]) => Number.isFinite(i) && i >= 0 && l);
  }
  return [];
}

function notesOf(line) {
  if (Array.isArray(line)) return line;
  if (line && Array.isArray(line.notes)) return line.notes;
  if (line && (line.note !== undefined)) return [line];
  if (typeof line === 'string') return [{ note: line }];
  return [];
}

const TOP_FIELDS = new Set(['schema', 'title', 'artist', 'bpm',
  'lpb', 'octave', 'tracks', 'instruments', 'instrumentPool',
  'patterns', 'sequence', 'template', 'templateNotes',
  'derived_from']);
const TRACK_FIELDS = new Set(['name', 'volume', 'panning',
  'mute', 'solo', 'color', 'defaultInstrument', 'noteColumns',
  'group', 'parent', 'parentIndex', 'collapsed']);
const INSTRUMENT_FIELDS = new Set(['name', 'id', 'kind', 'engine',
  'params', 'settings', 'preset', 'volume', 'panning', 'bake',
  'asset', 'baseNote', 'transpose', 'finetune', 'loop',
  'baked_from', 'children', 'mapping']);

export function projectSongToSong(project, opts = {}) {
  const src = (project && project.song) || project || {};
  const song = new Song();
  song.projectWarnings = [];
  const warn = (code, message) => {
    song.projectWarnings.push({ code, message });
    song.loadWarnings.push(message);
  };
  song.global.songName =
    String(src.title || (project && project.title) || 'untitled');
  song.global.artist = String(src.artist || 'agent');
  song.global.bpm = clampInt(src.bpm, 32, 999, 126);
  song.global.lpb = clampInt(src.lpb, 1, 64, 4);
  song.global.octave = clampInt(src.octave, 0, 9, 4);
  if (src.template) song.template = true;
  if (src.templateNotes) song.templateNotes = String(src.templateNotes);
  if (src.derived_from) song.derivedFrom = src.derived_from;
  for (const key of Object.keys(src)) {
    if (!TOP_FIELDS.has(key)) {
      warn('unknown-field', `unknown song field "${key}" ignored`);
    }
  }

  const instDefs = (Array.isArray(src.instruments) &&
      src.instruments.length)
    ? src.instruments : [{ name: 'synth saw' }];

  const poolDefs = Array.isArray(src.instrumentPool)
    ? src.instrumentPool : [];
  // pool-id -> owning meta top-level index (first meta whose
  // mapping references it), for pattern/default normalization.
  const poolOwner = new Map();
  instDefs.forEach((idef, i) => {
    if (!idef || idef.kind !== 'meta' || !idef.mapping) return;
    const rows = idef.mapping.pads || idef.mapping.layers ||
      idef.mapping.zones || [];
    for (const row of rows) {
      if (row && typeof row.child === 'string' &&
          !poolOwner.has(row.child)) poolOwner.set(row.child, i);
    }
  });
  const poolRefWarned = new Set();
  const poolRef = new Map(poolDefs
    .filter((d) => d && typeof d.id === 'string')
    .map((d) => [d.id, poolOwner.has(d.id)
      ? poolOwner.get(d.id) : null]));
  poolRef.warn = (poolId, metaIdx) => {
    if (poolRefWarned.has(poolId)) return;
    poolRefWarned.add(poolId);
    warn('pool-pattern-ref',
      `pattern references pool instrument "${poolId}" directly; ` +
      (metaIdx === null
        ? 'no kit owns it, normalized to instrument 00'
        : `normalized to its kit (instrument ${metaIdx})`));
  };

  const trackDefs = (Array.isArray(src.tracks) && src.tracks.length)
    ? src.tracks : [{ name: 'track 01' }];
  for (const [i, t] of trackDefs.entries()) {
    const def = (t && typeof t === 'object') ? t : { name: t };
    const name = String(def.name ||
      `track ${String(i + 1).padStart(2, '0')}`);
    const track = new Track(name,
      def.group ? 'SequencerGroupTrack' : 'SequencerTrack');
    if (def.group) track.visibleNoteColumns = 0;
    if (def.noteColumns !== undefined && !def.group) {
      const nc = Math.round(Number(def.noteColumns));
      if (Number.isFinite(nc) && nc >= 1 &&
          nc <= MAX_NOTE_COLUMNS) {
        track.visibleNoteColumns = nc;
      } else {
        warn('unknown-field',
          `track "${name}" noteColumns ` +
          `${JSON.stringify(def.noteColumns)} outside ` +
          `1..${MAX_NOTE_COLUMNS}; clamped`);
        track.visibleNoteColumns = Number.isFinite(nc)
          ? Math.min(MAX_NOTE_COLUMNS, Math.max(1, nc)) : 1;
      }
    }
    if (def.collapsed) track.collapsed = true;
    if (def.volume !== undefined) track.volume = clamp01(def.volume, 1);
    if (def.panning !== undefined) {
      track.panning = clamp01(def.panning, 0.5);
    }
    if (def.mute) track.state = 'Mute';
    if (def.solo) track.soloed = true;
    if (def.color) track.color = String(def.color);
    if (def.defaultInstrument !== undefined &&
        def.defaultInstrument !== null) {
      if (typeof def.defaultInstrument === 'string' &&
          poolRef.has(def.defaultInstrument)) {
        const metaIdx = poolRef.get(def.defaultInstrument);
        warn('pool-pattern-ref',
          `track "${name}" defaultInstrument is pool instrument ` +
          `"${def.defaultInstrument}"; normalized to its kit`);
        if (metaIdx !== null) track.defaultInstrument = metaIdx;
      } else {
      const di = Math.round(Number(def.defaultInstrument));
      if (Number.isFinite(di) && di >= 0 && di < instDefs.length) {
        track.defaultInstrument = di;
      } else {
        warn('unknown-field',
          `track "${name}" defaultInstrument ` +
          `${JSON.stringify(def.defaultInstrument)} out of range; ignored`);
      }
      }
    }
    for (const key of Object.keys(def)) {
      if (!TRACK_FIELDS.has(key)) {
        warn('unknown-field',
          `track "${name}" unknown field "${key}" ignored`);
      }
    }
    song.tracks.push(track);
  }
  // group parents: parentIndex (flat index) or parent (group
  // track name). resolved before patterns so note addressing
  // can remap through any contiguity reorder.
  trackDefs.forEach((t, i) => {
    const def = (t && typeof t === 'object') ? t : {};
    let parent = null;
    if (Number.isInteger(def.parentIndex)) parent = def.parentIndex;
    else if (typeof def.parent === 'string') {
      const found = song.tracks.findIndex(
        (trk) => trk.name === def.parent && isGroupTrack(trk));
      if (found >= 0) parent = found;
      else warn('unknown-field',
        `track "${song.tracks[i].name}" parent ` +
        `${JSON.stringify(def.parent)} is not a group track; ` +
        'kept as a plain track');
    }
    if (parent !== null) song.tracks[i].parentGroup = parent;
  });
  const groupWarnings = normalizeGroups(song);
  for (const message of groupWarnings) {
    warn('group-normalized', message);
  }
  const trackRemap = groupWarnings.remap || ((i) => i);
  song.tracks.push(new Track('Master', 'SequencerMasterTrack'));
  const nTracks = trackDefs.length;

  const patDefs = (Array.isArray(src.patterns) && src.patterns.length)
    ? src.patterns : [{ name: 'pattern 01', lines: {} }];
  patDefs.forEach((pd, pIdx) => {
    const def = (pd && typeof pd === 'object') ? pd : {};
    // line count: explicit, else past the highest written line,
    // else the tracker default 64.
    let maxLine = -1;
    const perTrack = []; // [trackIdx, lineIdx, notes]
    const collect = (lines, fixedTrack) => {
      for (const [lineIdx, line] of lineEntries(lines)) {
        maxLine = Math.max(maxLine, lineIdx);
        const notes = notesOf(line);
        notes.forEach((n, j) => {
          const authored = (n && typeof n === 'object' &&
              Number.isFinite(Number(n.track)))
            ? clampInt(n.track, 0, nTracks - 1, 0)
            : (fixedTrack !== null ? fixedTrack
               : Math.min(j, nTracks - 1));
          const t = trackRemap(authored);
          perTrack.push([t, lineIdx, n]);
          // note-level effects ride the same line/track
          if (n && typeof n === 'object' && Array.isArray(n.effects)) {
            n.effects.forEach((e) =>
              perTrack.push([t, lineIdx, { __fx: e }]));
          }
        });
        const fx = line && !Array.isArray(line) ? line.effects : null;
        if (Array.isArray(fx)) {
          fx.forEach((e, j) => perTrack.push(
            [trackRemap(fixedTrack !== null ? fixedTrack
               : Math.min(j, nTracks - 1)), lineIdx, { __fx: e }]));
        }
      }
    };
    if (Array.isArray(def.tracks)) {
      def.tracks.forEach((td, tIdx) => {
        if (tIdx < nTracks && td) collect(td.lines, tIdx);
      });
    } else {
      collect(def.lines, null);
    }
    const nLines = clampInt(
      def.numberOfLines ?? def.lines_count ?? def.length,
      1, 512, maxLine >= 64 ? maxLine + 1 : 64);
    const pat = new Pattern(nLines, pIdx);
    pat.name = String(def.name || `pattern ${String(pIdx + 1).padStart(2, '0')}`);
    song.tracks.forEach((trk, tIdx) => {
      pat.tracks.push(new PatternTrack(tIdx,
        patternTrackType(trk)));
    });
    const groupNoteWarned = new Set();
    for (const [tIdx, lineIdx, n] of perTrack) {
      if (lineIdx >= nLines) continue;
      const line = pat.tracks[tIdx].getOrCreateLine(lineIdx);
      if (n && n.__fx) {
        const e = n.__fx;
        line.effectColumns.push(new EffectColumn(
          effectNumber(e.number ?? e.type), hex2(e.value, '00')));
        continue;
      }
      const track = song.tracks[tIdx];
      if (isGroupTrack(track)) {
        // group lanes hold effects, not notes.
        if (!groupNoteWarned.has(tIdx)) {
          groupNoteWarned.add(tIdx);
          warn('group-note',
            `pattern ${pIdx} addresses notes to group track ` +
            `"${track.name}"; group lanes hold effects, ` +
            'notes dropped (address a child track)');
        }
        continue;
      }
      // column addressing: an explicit column lands exactly
      // there; a note without one takes the smallest free
      // column, which for legacy songs is arrival order.
      let col = null;
      if (n && typeof n === 'object' && n.column !== undefined &&
          n.column !== null) {
        const given = Math.round(Number(n.column));
        if (Number.isFinite(given) && given >= 0) {
          col = Math.min(MAX_NOTE_COLUMNS - 1, given);
          if (given > MAX_NOTE_COLUMNS - 1) {
            warn('unknown-field',
              `note column ${given} on track "${track.name}" ` +
              `past the ${MAX_NOTE_COLUMNS}-column cap; clamped`);
          }
        } else {
          warn('unknown-field',
            `note column ${JSON.stringify(n.column)} on track ` +
            `"${track.name}" is not a column index; ` +
            'placed in the first free column');
        }
      }
      if (col === null) {
        col = 0;
        while (line.noteColumns[col] &&
            !line.noteColumns[col].isEmpty()) col++;
        if (col >= MAX_NOTE_COLUMNS) {
          warn('unknown-field',
            `line ${lineIdx} on track "${track.name}" has more ` +
            `than ${MAX_NOTE_COLUMNS} notes; extra dropped`);
          continue;
        }
      }
      while (line.noteColumns.length <= col) {
        line.noteColumns.push(new NoteColumn());
      }
      if (!line.noteColumns[col].isEmpty()) {
        warn('column-collision',
          `two notes addressed to track "${track.name}" ` +
          `column ${col} line ${lineIdx} in pattern ${pIdx}; ` +
          'last one wins');
      }
      line.noteColumns[col] = toNoteColumn(n,
        track.defaultInstrument, poolRef);
      track.visibleNoteColumns = Math.max(
        track.visibleNoteColumns || 1, col + 1);
    }
    song.patterns.push(pat);
  });

  const seqDefs = (Array.isArray(src.sequence) && src.sequence.length)
    ? src.sequence : song.patterns.map((_, i) => i);
  for (const entry of seqDefs) {
    const p = (entry && typeof entry === 'object')
      ? clampInt(entry.pattern, 0, song.patterns.length - 1, 0)
      : clampInt(entry, 0, song.patterns.length - 1, 0);
    const name = (entry && typeof entry === 'object' && entry.name)
      ? String(entry.name) : song.patterns[p].name;
    song.sequence.push(new SequenceEntry(p, false, name));
  }

  // instruments: honor kind/engine/params/preset/asset/mapping.
  // opts.assetBytes: Map/object hex -> Uint8Array pre-fetched
  // sample assets; without it sample instruments carry
  // pendingAsset for loadProjectAssets to fetch same-origin.
  instDefs.forEach((idef, i) => {
    song.instruments.push(convertInstrument(idef, i, warn, opts));
  });

  // pool sub-instruments: full definitions, flagged, no number.
  const takenIds = new Set();
  poolDefs.forEach((pdef) => {
    const def = (pdef && typeof pdef === 'object') ? pdef : {};
    let id = typeof def.id === 'string' && def.id.trim()
      ? def.id.trim() : null;
    if (!id) {
      id = poolIdForName(def.name, takenIds);
      warn('pool-id-assigned',
        `pool instrument "${def.name || 'sub'}" has no id; ` +
        `assigned "${id}"`);
    } else if (takenIds.has(id)) {
      const renamed = poolIdForName(id, takenIds);
      warn('pool-id-assigned',
        `duplicate pool id "${id}"; renamed "${renamed}"`);
      id = renamed;
    }
    takenIds.add(id);
    const inst = convertInstrument(def, song.instruments.length,
      warn, opts);
    inst.pool = true;
    inst.poolId = id;
    song.instruments.push(inst);
  });

  // legacy normalization: meta mapping rows referencing
  // top-level indices move those instruments into the pool
  // (flagged, id from name) and rewrite the reference to the
  // pool id. pattern notes / track defaults that pointed at a
  // moved child normalize to the owning kit, named.
  const legacyMoved = new Map(); // old index -> {poolId, metaIdx}
  song.instruments.forEach((inst, i) => {
    if (!isMetaInstrument(inst)) return;
    const rows = inst.meta.mapping.pads ||
      inst.meta.mapping.layers || inst.meta.mapping.zones || [];
    for (const row of rows) {
      if (!Number.isInteger(row.child)) continue;
      const child = song.instruments[row.child];
      if (!child || row.child === i) continue;
      if (!child.poolId) {
        child.poolId = poolIdForName(child.name, takenIds);
        takenIds.add(child.poolId);
      }
      child.pool = true;
      if (!legacyMoved.has(row.child)) {
        legacyMoved.set(row.child, { poolId: child.poolId, metaIdx: i });
      }
      row.child = child.poolId;
    }
    if (Array.isArray(inst.meta.children)) {
      inst.meta.children = inst.meta.children.map((c) =>
        Number.isInteger(c) && legacyMoved.has(c)
          ? legacyMoved.get(c).poolId : c);
    }
  });
  if (legacyMoved.size) {
    for (const pat of song.patterns) {
      for (const pTrack of pat.tracks) {
        for (const line of Object.values(pTrack.lines || {})) {
          for (const nc of line.noteColumns || []) {
            const v = parseInt(nc.instrument, 16);
            if (legacyMoved.has(v)) {
              const { poolId, metaIdx } = legacyMoved.get(v);
              poolRef.warn(poolId, metaIdx);
              nc.instrument = metaIdx.toString(16)
                .toUpperCase().padStart(2, '0');
            }
          }
        }
      }
    }
    for (const track of song.tracks) {
      if (legacyMoved.has(track.defaultInstrument)) {
        const { poolId, metaIdx } =
          legacyMoved.get(track.defaultInstrument);
        warn('pool-pattern-ref',
          `track "${track.name}" defaultInstrument was pool ` +
          `instrument "${poolId}"; normalized to its kit`);
        track.defaultInstrument = metaIdx;
      }
    }
  }

  // meta graph validation on load: invalid meta degrades to
  // the fallback saw, named; the rest of the song loads.
  const problems = validateMetaGraph(song.instruments);
  for (const [i, msgs] of problems.entries()) {
    const inst = song.instruments[i];
    for (const msg of msgs) {
      warn('fallback-saw',
        `instrument "${inst.name}" (${i}): meta ${msg} — ` +
        'generated synth saw');
    }
    inst.kind = 'sample';
    inst.meta = null;
    inst.samples = [];
    inst.addSample(fallbackSawSample(inst.name));
  }
  return song;
}

function fallbackSawSample(name) {
  const synth = generateSampleFromEngine('subtractive',
    { osc1Type: 'saw', cutoff: 2400 });
  const samp = new Sample(name, 0);
  samp.data = synth.wavBytes;
  samp.baseNote = synth.baseNote;
  samp.loopMode = synth.loopMode;
  samp.loopStart = synth.loopStart;
  samp.loopEnd = synth.loopEnd;
  return samp;
}

function convertInstrument(idef, i, warn, opts) {
  const def = (idef && typeof idef === 'object') ? idef : { name: idef };
  const name = String(def.name || `instrument ${i}`);
  const inst = new Instrument(name, i);
  inst.volume = clamp01(def.volume, 1);
  inst.panning = clamp01(def.panning, 0.5);
  for (const key of Object.keys(def)) {
    if (!INSTRUMENT_FIELDS.has(key)) {
      warn('unknown-field',
        `instrument "${name}" (${i}) unknown field "${key}" ignored`);
    }
  }
  const fallback = (why) => {
    warn('fallback-saw',
      `instrument "${name}" (${i}): no sample audio — ` +
      `generated synth saw (${why})`);
    const samp = fallbackSawSample(name);
    samp.volume = inst.volume;
    samp.panning = inst.panning;
    inst.addSample(samp);
    return inst;
  };

  if (def.kind === 'meta') {
    const { data, errors } = makeMetaData(def);
    if (errors.length) {
      return fallback(`invalid meta mapping: ${errors.join('; ')}`);
    }
    inst.kind = 'meta';
    inst.meta = data;
    return inst;
  }

  if (def.kind === 'sample') {
    const m = /^sha256:([0-9a-f]{64})$/i.exec(String(def.asset || '')) ||
      /^([0-9a-f]{64})$/i.exec(String(def.asset || ''));
    if (!m) {
      return fallback(
        `sample asset ${JSON.stringify(def.asset)} is not a sha256 reference`);
    }
    const hex = m[1].toLowerCase();
    const samp = new Sample(name, 0);
    samp.baseNote = clampInt(def.baseNote, 0, 119, 48);
    samp.transpose = clampInt(def.transpose, -120, 120, 0);
    samp.finetune = clampInt(def.finetune, -128, 128, 0);
    samp.volume = inst.volume;
    samp.panning = inst.panning;
    if (def.loop && typeof def.loop === 'object') {
      const modes = ['Off', 'Forward', 'Backward', 'PingPong'];
      samp.loopMode = modes.includes(def.loop.mode)
        ? def.loop.mode : 'Off';
      samp.loopStart = clampInt(def.loop.start, 0, 1e9, 0);
      samp.loopEnd = clampInt(def.loop.end, 0, 1e9, 0);
    }
    if (def.baked_from) inst.bakedFrom = def.baked_from;
    inst.asset = `sha256:${hex}`;
    const bytes = opts.assetBytes &&
      (opts.assetBytes instanceof Map
        ? opts.assetBytes.get(hex) : opts.assetBytes[hex]);
    if (bytes) {
      samp.data = bytes;
    } else {
      // fetched by loadProjectAssets before audio decode;
      // failure there degrades this instrument only.
      inst.pendingAsset = hex;
    }
    inst.addSample(samp);
    return inst;
  }

  if (def.kind === 'synth' || def.engine || def.preset) {
    const engine = def.engine;
    if (!engine || !ENGINE_DESCRIPTORS[engine]) {
      return fallback(engine
        ? `unknown engine ${JSON.stringify(engine)}`
        : 'synth instrument without an engine');
    }
    // preset inheritance: preset params/settings under authored
    let presetParams = {};
    let presetSettings = {};
    if (def.preset) {
      const preset = findPreset(engine, def.preset);
      if (preset) {
        presetParams = preset.params;
        presetSettings = preset.settings;
      } else {
        warn('unknown-preset',
          `instrument "${name}" (${i}): unknown ${engine} preset ` +
          `${JSON.stringify(def.preset)}; using authored params`);
      }
    }
    let authoredParams = { ...presetParams, ...(def.params || {}) };
    // accepted alias vocabulary (drum decay/tone/pitchDrop,
    // subtractive osc2DetuneCents) translates before clamping,
    // so it is honored rather than warned as unknown.
    if (engine === 'drum') authoredParams = translateDrumParams(authoredParams);
    if (engine === 'subtractive' &&
        authoredParams.osc2Detune === undefined &&
        authoredParams.osc2DetuneCents !== undefined) {
      authoredParams.osc2Detune = authoredParams.osc2DetuneCents;
      delete authoredParams.osc2DetuneCents;
    }
    const authoredSettings =
      { ...presetSettings, ...(def.settings || {}) };
    const { params, clamped, unknown } =
      clampEngineParams(engine, authoredParams);
    for (const c of clamped) {
      warn('param-clamped',
        `instrument "${name}" (${i}) param ${c.param}: ` +
        `${c.given} clamped to ${c.clamped}`);
    }
    for (const id of unknown) {
      warn('unknown-field',
        `instrument "${name}" (${i}) unknown ${engine} param ` +
        `"${id}" ignored`);
    }
    const { settings, invalid, unknown: unknownSettings } =
      validateEngineSettings(engine, authoredSettings);
    for (const inv of invalid) {
      warn('unknown-field',
        `instrument "${name}" (${i}) setting ${inv.setting} ` +
        `${JSON.stringify(inv.given)} not allowed; using default`);
    }
    for (const key of unknownSettings) {
      warn('unknown-field',
        `instrument "${name}" (${i}) unknown ${engine} setting ` +
        `"${key}" ignored`);
    }

    if (def.preset) inst.presetName = def.preset;
    if (isLiveEngine(engine)) {
      // live synth: params stay editable, P/Q commands drive
      // them; baked fallback sample retained for export.
      inst.kind = 'synth';
      inst.synth = makeSynthData(engine, { ...params, ...settings });
      const baked = generateSampleFromEngine(engine,
        { ...synthGenParams(inst.synth), name: `${name} (fallback)` });
      const samp = new Sample(`${name} (fallback)`, 0);
      samp.data = baked.wavBytes;
      samp.baseNote = baked.baseNote;
      samp.loopMode = baked.loopMode;
      samp.loopStart = baked.loopStart;
      samp.loopEnd = baked.loopEnd;
      samp.volume = inst.volume;
      samp.panning = inst.panning;
      inst.addSample(samp);
      return inst;
    }

    // bake-from-params engines: specified params produce the
    // specified sample; baseNote/loop land on the sample.
    const bakeParams = { ...params, ...settings, name };
    if (engine === 'additive') {
      bakeParams.partials = [1, 2, 3, 4, 5, 6, 7, 8]
        .map((h) => params[`h${h}`] !== undefined
          ? params[`h${h}`]
          : ENGINE_DESCRIPTORS.additive.params[h - 1].default);
    }
    try {
      const baked = generateSampleFromEngine(engine, bakeParams);
      const samp = new Sample(name, 0);
      samp.data = baked.wavBytes;
      samp.baseNote = baked.baseNote;
      samp.loopMode = baked.loopMode;
      samp.loopStart = baked.loopStart;
      samp.loopEnd = baked.loopEnd;
      samp.volume = inst.volume;
      samp.panning = inst.panning;
      inst.addSample(samp);
      inst.bakedFrom = { engine, params, settings,
        ...(def.preset ? { preset: def.preset } : {}) };
      return inst;
    } catch (e) {
      return fallback(`${engine} bake failed: ${e.message}`);
    }
  }

  // v0 name-only entry (or unknown kind): the one case the
  // old blanket warning described, now named per instrument.
  return fallback(def.kind
    ? `unknown kind ${JSON.stringify(def.kind)}`
    : 'no kind/engine specified');
}

// fetch pending sample assets same-origin and populate sample
// data before audio decode. a missing/undecodable asset
// degrades that one instrument to the fallback saw with a
// named warning; the rest of the song loads. fetchFn is
// injectable for tests; defaults to global fetch.
export async function loadProjectAssets(song, fetchFn) {
  const doFetch = fetchFn ||
    ((url) => fetch(url, { credentials: 'include' }));
  if (!song.projectWarnings) song.projectWarnings = [];
  const warn = (code, message) => {
    song.projectWarnings.push({ code, message });
    song.loadWarnings.push(message);
  };
  for (const inst of song.instruments) {
    if (!inst.pendingAsset) continue;
    const hex = inst.pendingAsset;
    delete inst.pendingAsset;
    try {
      const resp = await doFetch(`${PROJECT_API_BASE}/api/assets/${hex}`);
      if (!resp || !resp.ok) {
        throw new Error(`http ${resp ? resp.status : 'no response'}`);
      }
      const bytes = new Uint8Array(await resp.arrayBuffer());
      if (!bytes.length) throw new Error('empty asset');
      const samp = inst.samples[0] || inst.addSample(
        new Sample(inst.name, 0));
      samp.data = bytes;
    } catch (e) {
      warn('asset-missing',
        `instrument "${inst.name}" (${inst.index}): sample asset ` +
        `sha256:${hex.slice(0, 12)}… unavailable (${e.message}) — ` +
        'generated synth saw');
      const samp = fallbackSawSample(inst.name);
      samp.volume = inst.volume;
      samp.panning = inst.panning;
      inst.samples = [];
      inst.addSample(samp);
    }
  }
  return song;
}

// ---- serializer: Song model -> project song json ----------------------
// editor save-back (oz, dec 23 2026): the whole song as a direct
// new version under oz's session. canonical form: tracks with
// groups/columns/defaults, instruments + instrumentPool, patterns
// in per-track form with column-addressed notes, sequence.
// a sample instrument with no asset reference and no authored
// params cannot serialize — refuse naming it rather than
// silently dropping its audio (user sample upload is its own
// slice). returns {ok, song, errors:[named strings]}.
export function songToProjectSong(song) {
  const errors = [];
  if (!song) return { ok: false, song: null, errors: ['no song'] };

  // serialized tracks: sequencer + group, flat order kept.
  // parentIndex addresses this list.
  const serTracks = [];
  const trackIndexMap = new Map(); // internal -> serialized
  song.tracks.forEach((track, i) => {
    if (track.type !== 'SequencerTrack' &&
        track.type !== 'SequencerGroupTrack') return;
    trackIndexMap.set(i, serTracks.length);
    serTracks.push(track);
  });
  const tracks = serTracks.map((track) => {
    const out = {
      name: track.name,
      volume: track.volume ?? 1,
      panning: track.panning ?? 0.5,
    };
    if (track.state === 'Mute') out.mute = true;
    if (track.soloed) out.solo = true;
    if (track.color) out.color = track.color;
    if (isGroupTrack(track)) {
      out.group = true;
      if (track.collapsed) out.collapsed = true;
    } else {
      out.noteColumns = Math.min(MAX_NOTE_COLUMNS,
        Math.max(1, track.visibleNoteColumns || 1));
      if (Number.isInteger(track.parentGroup) &&
          trackIndexMap.has(track.parentGroup)) {
        out.parentIndex = trackIndexMap.get(track.parentGroup);
      }
      if (Number.isInteger(track.defaultInstrument)) {
        out.defaultInstrument = track.defaultInstrument;
      }
    }
    return out;
  });

  // instruments: top-level keep their relative order (pattern
  // indices remap), pool subs go to instrumentPool with ids.
  const topLevel = [];
  const pool = [];
  const instIndexMap = new Map(); // internal -> top-level index
  song.instruments.forEach((inst, i) => {
    if (isPoolInstrument(inst)) pool.push(inst);
    else {
      instIndexMap.set(i, topLevel.length);
      topLevel.push(inst);
    }
  });
  // defaultInstrument remap (internal index -> top-level)
  tracks.forEach((out, si) => {
    if (out.defaultInstrument === undefined) return;
    const mapped = instIndexMap.get(out.defaultInstrument);
    if (mapped === undefined) delete out.defaultInstrument;
    else out.defaultInstrument = mapped;
  });

  const childRefOut = (ref) => {
    if (typeof ref === 'string') return ref;
    const child = song.instruments[ref];
    if (child && child.poolId) return child.poolId;
    return instIndexMap.has(ref) ? instIndexMap.get(ref) : ref;
  };
  const serializeInstrument = (inst) => {
    const out = { name: inst.name };
    if (inst.volume !== undefined && inst.volume !== 1) {
      out.volume = inst.volume;
    }
    if (inst.panning !== undefined && inst.panning !== 0.5) {
      out.panning = inst.panning;
    }
    if (isMetaInstrument(inst)) {
      out.kind = 'meta';
      const mapping = inst.meta.mapping;
      out.children = (inst.meta.children || []).map(childRefOut);
      if (mapping.type === 'kit') {
        out.mapping = { type: 'kit', pads: (mapping.pads || [])
          .map((pad) => ({
            note: pad.note, child: childRefOut(pad.child),
            ...(pad.transpose ? { transpose: pad.transpose } : {}),
            ...(pad.velocity !== 1
              ? { velocity: pad.velocity } : {}),
            ...(pad.choke ? { choke: pad.choke } : {}),
          })) };
      } else if (mapping.type === 'layer') {
        out.mapping = { type: 'layer', layers: (mapping.layers || [])
          .map((layer) => ({
            child: childRefOut(layer.child),
            ...(layer.transpose
              ? { transpose: layer.transpose } : {}),
            ...(layer.detuneCents
              ? { detuneCents: layer.detuneCents } : {}),
            ...(layer.velocity !== 1
              ? { velocity: layer.velocity } : {}),
          })) };
      } else {
        out.mapping = { type: 'split', zones: (mapping.zones || [])
          .map((zone) => ({
            from: zone.from, to: zone.to,
            child: childRefOut(zone.child),
            ...(zone.transpose
              ? { transpose: zone.transpose } : {}),
            ...(zone.velocity !== 1
              ? { velocity: zone.velocity } : {}),
          })) };
      }
      out.params = { ...(inst.meta.params || {}) };
      return out;
    }
    if (inst.kind === 'synth' && inst.synth) {
      out.kind = 'synth';
      out.engine = inst.synth.engine;
      out.params = { ...inst.synth.params };
      out.settings = { ...inst.synth.settings };
      if (inst.presetName) out.preset = inst.presetName;
      return out;
    }
    if (inst.bakedFrom && inst.bakedFrom.engine) {
      out.kind = 'synth';
      out.engine = inst.bakedFrom.engine;
      out.params = { ...(inst.bakedFrom.params || {}) };
      out.settings = { ...(inst.bakedFrom.settings || {}) };
      if (inst.bakedFrom.preset) out.preset = inst.bakedFrom.preset;
      return out;
    }
    if (inst.asset) {
      const samp = inst.samples && inst.samples[0];
      out.kind = 'sample';
      out.asset = inst.asset;
      if (samp) {
        out.baseNote = samp.baseNote;
        out.transpose = samp.transpose;
        out.finetune = samp.finetune;
        out.loop = { mode: samp.loopMode,
          start: samp.loopStart, end: samp.loopEnd };
      }
      if (inst.bakedFrom) out.baked_from = inst.bakedFrom;
      return out;
    }
    errors.push(
      `instrument "${inst.name}" is a sample with no asset ` +
      'reference and no authored params; save-back cannot ' +
      'carry its audio yet');
    return null;
  };
  const instruments = topLevel.map(serializeInstrument);
  const instrumentPool = pool.map((inst) => {
    const out = serializeInstrument(inst);
    return out ? { id: inst.poolId, ...out } : null;
  });

  const patterns = (song.patterns || []).map((pat) => {
    const patTracks = serTracks.map((track, si) => {
      const internalIdx = song.tracks.indexOf(track);
      const pTrack = pat.tracks && pat.tracks[internalIdx];
      const lines = {};
      if (pTrack) {
        for (const [lineKey, line] of
            Object.entries(pTrack.lines || {})) {
          const notes = [];
          (line.noteColumns || []).forEach((nc, colIdx) => {
            if (!nc || nc.isEmpty()) return;
            const note = { note: nc.note, column: colIdx };
            const instIdx = parseInt(nc.instrument, 16);
            if (!Number.isNaN(instIdx) &&
                nc.instrument !== '..') {
              if (instIndexMap.has(instIdx)) {
                note.instrument = instIndexMap.get(instIdx);
              } else {
                const owner = owningMetaIndex(
                  song.instruments, instIdx);
                if (owner >= 0 && instIndexMap.has(owner)) {
                  note.instrument = instIndexMap.get(owner);
                }
              }
            }
            if (nc.volume && nc.volume !== '..') {
              note.volume = nc.volume;
            }
            if (nc.panning && nc.panning !== '..') {
              note.panning = nc.panning;
            }
            if (nc.delay && nc.delay !== '..') {
              note.delay = nc.delay;
            }
            notes.push(note);
          });
          const effects = (line.effectColumns || [])
            .filter((ec) => ec && !ec.isEmpty())
            .map((ec) => ({ number: ec.number, value: ec.value }));
          if (notes.length || effects.length) {
            lines[lineKey] = {
              ...(notes.length ? { notes } : {}),
              ...(effects.length ? { effects } : {}),
            };
          }
        }
      }
      void si;
      return { lines };
    });
    return {
      name: pat.name || 'pattern',
      numberOfLines: pat.numberOfLines,
      tracks: patTracks,
    };
  });

  const out = {
    schema: 'trackist-project-song/1',
    title: song.global.songName,
    artist: song.global.artist,
    bpm: song.global.bpm,
    lpb: song.global.lpb,
    octave: song.global.octave,
    tracks,
    instruments,
    ...(instrumentPool.length ? { instrumentPool } : {}),
    patterns,
    sequence: (song.sequence || []).map((entry) => ({
      pattern: typeof entry === 'number' ? entry : entry.pattern,
      ...(entry && entry.sectionName
        ? { name: entry.sectionName } : {}),
    })),
  };
  if (song.template) out.template = true;
  if (song.templateNotes) out.templateNotes = song.templateNotes;
  if (song.derivedFrom) out.derived_from = song.derivedFrom;
  return { ok: errors.length === 0, song: out, errors };
}
