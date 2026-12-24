// Renoise Song Model for .xrns 2.8 (doc_version 37)

export class SequenceEntry {
  constructor(pattern = 0, isSectionStart = false, sectionName = 'Untitled Section') {
    this.pattern = pattern;
    this.isSectionStart = isSectionStart;
    this.sectionName = sectionName;
    this.mutedTracks = [];
    this.rawNode = null;
  }
}

export class Song {
  constructor() {
    this.docVersion = 37;
    this.global = {
      songName: 'Untitled',
      artist: 'Unknown',
      bpm: 120,
      lpb: 4,
      tpl: 12,
      octave: 4,
      signatureNumerator: 4,
      signatureDenominator: 4,
      playbackEngineVersion: 5
    };
    this.tracks = [];
    this.instruments = [];
    this.patterns = [];
    this.sequence = []; // Array of SequenceEntry
    this._sequenceDirty = false;
    this.rawXmlDoc = null;
    this.extraZipFiles = {}; // Any unparsed files in the zip archive
    // Recoverable load problems (missing/corrupt sample, padded
    // instruments, clamped values): song loaded, these parts
    // were skipped. Surfaced to the user after load.
    this.loadWarnings = [];
  }

  getSequencePattern(seqIdx) {
    const entry = this.sequence[seqIdx];
    if (entry === undefined || entry === null) return 0;
    return typeof entry === 'number' ? entry : (entry.pattern !== undefined ? entry.pattern : 0);
  }

  get sequencerTracks() {
    return this.tracks.filter(t => t.type === 'SequencerTrack');
  }

  get masterTrack() {
    return this.tracks.find(t => t.type === 'SequencerMasterTrack') || null;
  }

  get sendTracks() {
    return this.tracks.filter(t => t.type === 'SequencerSendTrack');
  }

  get masterTrackIndex() {
    return this.tracks.findIndex(t => t.type === 'SequencerMasterTrack');
  }
}

export class Track {
  constructor(name = 'Track 01', type = 'SequencerTrack') {
    this.name = name;
    this.type = type; // 'SequencerTrack' | 'SequencerGroupTrack' | 'SequencerMasterTrack' | 'SequencerSendTrack'
    this.color = '152,229,137';
    this.state = 'Active'; // 'Active' | 'Mute' | 'Off'
    this.soloed = false;
    this.visibleNoteColumns = 1;
    this.visibleEffectColumns = 1;
    this.volume = 1.0;
    this.panning = 0.5;
    // project songs: note without instrument resolves here,
    // then instrument 0. null = no default authored.
    this.defaultInstrument = null;
    // track groups (js/tracks.js): a SequencerGroupTrack owns
    // the contiguous following tracks whose parentGroup points
    // at it; collapsed hides children in grid/mixer only.
    this.parentGroup = null;
    this.collapsed = false;
    this.rawNode = null;
  }
}

export class Instrument {
  constructor(name = 'Instrument', index = 0) {
    this.index = index;
    this.name = name;
    this.samples = [];
    this.splitMap = [];
    // live instruments (js/synth.js): kind 'sample' (default,
    // classic), 'synth' with synth data {engine, paramOrder,
    // params, settings}, or 'meta' (js/meta.js) with meta data
    // {children, mapping, params, paramOrder}. a synth
    // instrument still carries a baked fallback sample in
    // samples[0] for other trackers; a meta instrument's
    // samples are its per-pad baked fallback (xrns export).
    this.kind = 'sample';
    this.synth = null;
    this.meta = null;
    // authored instrument volume/panning defaults (project
    // songs); sample instruments also carry them on the sample.
    this.volume = 1.0;
    this.panning = 0.5;
    this.rawNode = null;
  }

  addSample(sample) {
    sample.index = this.samples.length;
    this.samples.push(sample);
    return sample;
  }
}

export class Sample {
  constructor(name = 'Sample', index = 0) {
    this.index = index;
    this.name = name;
    this.fileName = '';
    this.volume = 1.0;
    this.panning = 0.5;
    this.baseNote = 48; // C-4
    this.transpose = 0;
    this.finetune = 0;
    this.loopMode = 'Off'; // 'Off' | 'Forward' | 'Backward' | 'PingPong'
    this.loopStart = 0;
    this.loopEnd = 0;
    this.beatSyncIsActive = false;
    this.beatSyncLines = 16;
    this.data = null; // Uint8Array of raw audio file (flac, wav, ogg, etc.)
    this.audioBuffer = null; // Decoded AudioBuffer for Web Audio playback
    this.filePathInZip = '';
    this.rawNode = null;
  }
}

export class Pattern {
  constructor(numberOfLines = 64, index = 0) {
    this.index = index;
    this.name = '';
    this.numberOfLines = numberOfLines;
    this.tracks = []; // Array of PatternTrack matching song.tracks
    this.rawNode = null;
  }
}

export class PatternTrack {
  constructor(trackIndex = 0, type = 'PatternTrack') {
    this.trackIndex = trackIndex;
    this.type = type; // 'PatternTrack' | 'PatternGroupTrack' | 'PatternMasterTrack' | 'PatternSendTrack'
    this.aliasPatternIndex = -1;
    this.lines = {}; // Keyed by lineIndex: PatternLine
    this.automations = [];
    this.rawNode = null;
  }

  getOrCreateLine(lineIndex) {
    if (!this.lines[lineIndex]) {
      this.lines[lineIndex] = new PatternLine(lineIndex);
    }
    return this.lines[lineIndex];
  }
}

export class PatternLine {
  constructor(lineIndex = 0) {
    this.lineIndex = lineIndex;
    this.noteColumns = [];
    this.effectColumns = [];
  }
}

export class NoteColumn {
  constructor(note = '---', instrument = '..', volume = '..', panning = '..', delay = '..') {
    this.note = note; // e.g. 'C-4', 'F#3', 'OFF', '---'
    this.instrument = instrument; // hex string e.g. '00', '01' or '..'
    this.volume = volume; // hex e.g. '80' or '..'
    this.panning = panning; // hex e.g. '40' or '..'
    this.delay = delay; // hex e.g. '20' or '..'
  }

  isEmpty() {
    return (this.note === '---' || !this.note) &&
           (this.instrument === '..' || !this.instrument) &&
           (this.volume === '..' || !this.volume) &&
           (this.panning === '..' || !this.panning) &&
           (this.delay === '..' || !this.delay);
  }
}

export class EffectColumn {
  constructor(number = '00', value = '00') {
    this.number = number; // hex/letters e.g. '0B', '09', '00'
    this.value = value;   // hex e.g. '04', '80', '00'
  }

  isEmpty() {
    return (this.number === '00' || this.number === '..') &&
           (this.value === '00' || this.value === '..');
  }
}

// Helpers for note conversions
export const NOTE_NAMES = ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#', 'G-', 'G#', 'A-', 'A#', 'B-'];

export function midiNoteToString(midiNote) {
  if (midiNote === 120) return 'OFF';
  if (midiNote < 0 || midiNote > 119) return '---';
  const octave = Math.floor(midiNote / 12);
  const noteIndex = midiNote % 12;
  return NOTE_NAMES[noteIndex] + octave;
}

export function stringToMidiNote(str) {
  if (!str || str === '---') return -1;
  if (str === 'OFF') return 120;
  if (str.length < 3) return -1;
  const name = str.substring(0, 2);
  const octave = parseInt(str.substring(2), 10);
  const noteIndex = NOTE_NAMES.indexOf(name);
  if (noteIndex === -1 || isNaN(octave)) return -1;
  return octave * 12 + noteIndex;
}
