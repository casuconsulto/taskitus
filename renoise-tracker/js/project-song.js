// project-song.js — backend project json -> Song model (oz dec 23).
//
// server projects (trackist-projects, p-<id> links) store loose
// pattern json written by agents: {title, artist, bpm, lpb,
// tracks:[{name}], patterns:[...], sequence:[...],
// instruments:[{name}]}. no sample audio travels in the json, so
// instruments get a generated synth saw sample and the song
// carries a loadWarning saying so — the grid is the truth, the
// timbre is a placeholder voice until samples land server-side.
//
// loose pattern shapes accepted:
//   {name, lines: {"0": {notes: [{note, instrument?, volume?,
//                                 track?}]}}}   (per-track via
//                                 note.track, default track 0;
//                                 multiple notes on one line fan
//                                 out across tracks in order)
//   {name, lines: [ {notes:[...]}, null, ... ]}  (array form)
//   {name, tracks: [{lines: {...}|[...]}]}      (per-track lines)
// sequence entries: {pattern: n} | n. default 64 lines/pattern.
import { Song, Track, Instrument, Sample, NoteColumn,
  EffectColumn, SequenceEntry, Pattern, PatternTrack }
  from './model.js';
import { generateSampleFromEngine } from './synth-gen.js';

// same-origin (oz ruling dec 23 2026): projects are part of
// trackist, not their own subdomain. the api lives under the
// trackist host — /api/projects/* (+ /api/session, /login) —
// preview host proxies to the backend service, canonical
// host routes via caddy to the same backend (flip dec 23).
// '' on root-shaped hosts (canonical + trackist.preview);
// the prefixed preview shapes keep their prefix so the fetch
// stays under the same mount the page was served from.
export const PROJECT_API_BASE = (() => {
  const path = (typeof location !== 'undefined' &&
    location.pathname) || '';
  const m = path.match(/^\/(?:preview\/)?trackist(?=\/|$)/);
  return m ? m[0] : '';
})();

export function isProjectId(id) {
  return /^(p|proj)-[a-z0-9]+$/i.test(String(id || ''));
}

const clampInt = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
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

// one loose note -> NoteColumn. volume 0..1 float or 0..127 /
// hex string all land as renoise hex (80 = full).
function toNoteColumn(n) {
  const raw = (n && typeof n === 'object') ? n : { note: n };
  let volume = '..';
  if (raw.volume !== undefined && raw.volume !== null) {
    volume = (typeof raw.volume === 'number' && raw.volume <= 1)
      ? hex2(Math.round(raw.volume * 0x80), '..')
      : hex2(raw.volume, '..');
  }
  return new NoteColumn(
    normalizeNote(raw.note),
    hex2(raw.instrument, '00'),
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

export function projectSongToSong(project) {
  const src = (project && project.song) || project || {};
  const song = new Song();
  song.global.songName =
    String(src.title || (project && project.title) || 'untitled');
  song.global.artist = String(src.artist || 'agent');
  song.global.bpm = clampInt(src.bpm, 32, 999, 126);
  song.global.lpb = clampInt(src.lpb, 1, 64, 4);
  song.global.octave = clampInt(src.octave, 0, 9, 4);

  const trackDefs = (Array.isArray(src.tracks) && src.tracks.length)
    ? src.tracks : [{ name: 'track 01' }];
  for (const [i, t] of trackDefs.entries()) {
    const name = (t && typeof t === 'object')
      ? String(t.name || `track ${String(i + 1).padStart(2, '0')}`)
      : String(t);
    song.tracks.push(new Track(name, 'SequencerTrack'));
  }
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
          const t = (n && typeof n === 'object' &&
              Number.isFinite(Number(n.track)))
            ? clampInt(n.track, 0, nTracks - 1, 0)
            : (fixedTrack !== null ? fixedTrack
               : Math.min(j, nTracks - 1));
          perTrack.push([t, lineIdx, n]);
        });
        const fx = line && !Array.isArray(line) ? line.effects : null;
        if (Array.isArray(fx)) {
          fx.forEach((e, j) => perTrack.push(
            [fixedTrack !== null ? fixedTrack
               : Math.min(j, nTracks - 1), lineIdx, { __fx: e }]));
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
        trk.type === 'SequencerMasterTrack'
          ? 'PatternMasterTrack' : 'PatternTrack'));
    });
    for (const [tIdx, lineIdx, n] of perTrack) {
      if (lineIdx >= nLines) continue;
      const line = pat.tracks[tIdx].getOrCreateLine(lineIdx);
      if (n && n.__fx) {
        const e = n.__fx;
        line.effectColumns.push(new EffectColumn(
          hex2(e.number ?? e.type, '00'), hex2(e.value, '00')));
      } else {
        line.noteColumns.push(toNoteColumn(n));
        const track = song.tracks[tIdx];
        track.visibleNoteColumns = Math.max(
          track.visibleNoteColumns || 1, line.noteColumns.length);
      }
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

  // instruments: names from json when present, else one synth
  // saw. either way the sample is generated — json carries no
  // audio yet, and the warning says exactly that.
  const instDefs = (Array.isArray(src.instruments) &&
      src.instruments.length)
    ? src.instruments : [{ name: 'synth saw' }];
  instDefs.forEach((idef, i) => {
    const name = (idef && typeof idef === 'object')
      ? String(idef.name || `instrument ${i}`) : String(idef);
    const inst = new Instrument(name, i);
    const synth = generateSampleFromEngine('subtractive',
      { osc1Type: 'saw', cutoff: 2400 });
    const samp = new Sample(name, 0);
    samp.data = synth.wavBytes;
    samp.baseNote = synth.baseNote;
    samp.loopMode = synth.loopMode;
    samp.loopStart = synth.loopStart;
    samp.loopEnd = synth.loopEnd;
    inst.addSample(samp);
    song.instruments.push(inst);
  });
  song.loadWarnings.push(
    'project json has no sample audio — instruments play a ' +
    'generated synth saw');
  return song;
}
