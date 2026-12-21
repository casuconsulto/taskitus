// ProTracker / Amiga .MOD loader for Renoise Song Model

import { Song, Track, Instrument, Sample, Pattern, PatternTrack, NoteColumn, EffectColumn, midiNoteToString, stringToMidiNote } from '../model.js';
import { pcm8ToWav, wavToPcm } from './wav-helper.js';
import { translateImportEffect } from './effects.js';

// Standard Amiga period table for 3 octaves (fine-tune 0)
const AMIGA_PERIODS = [
  // Octave 1 (C-1 to B-1) -> maps to tracker octave 3/4
  856, 808, 762, 720, 678, 640, 604, 570, 538, 508, 480, 453,
  // Octave 2
  428, 404, 381, 360, 339, 320, 302, 285, 269, 254, 240, 226,
  // Octave 3
  214, 202, 190, 180, 170, 160, 151, 143, 135, 127, 120, 113,
  // Octave 4
  107, 101,  95,  90,  85,  80,  75,  71,  67,  63,  60,  56
];

function periodToMidiNote(period) {
  if (period <= 0) return -1;
  let closestDist = Infinity;
  let closestIdx = -1;
  for (let i = 0; i < AMIGA_PERIODS.length; i++) {
    const dist = Math.abs(AMIGA_PERIODS[i] - period);
    if (dist < closestDist) {
      closestDist = dist;
      closestIdx = i;
    }
  }
  // Period 0 (856) is C-3 (MIDI note 36), period 12 (428) is Amiga middle C (C-4 = MIDI note 48)
  return closestIdx !== -1 ? 36 + closestIdx : -1;
}

export function isModFormat(buf) {
  if (buf.length < 1084) return false;
  const tag = String.fromCharCode(buf[1080], buf[1081], buf[1082], buf[1083]);
  const knownTags = ['M.K.', 'M!K!', '4CHN', '6CHN', '8CHN', 'OCTA', 'FLT4', '2CHN'];
  return knownTags.includes(tag);
}

export function parseMod(uint8Array) {
  const buf = uint8Array instanceof Uint8Array ? uint8Array : new Uint8Array(uint8Array || []);
  if (buf.length < 1084) {
    throw new Error(`invalid MOD file: truncated header (${buf.length} bytes)`);
  }
  const decoder = new TextDecoder('ascii');

  const songName = decoder.decode(buf.subarray(0, 20)).replace(/\0/g, '').trim();
  const tag = String.fromCharCode(buf[1080], buf[1081], buf[1082], buf[1083]);

  let numChannels = 4;
  if (tag === '6CHN') numChannels = 6;
  else if (tag === '8CHN' || tag === 'OCTA') numChannels = 8;
  else if (tag === '2CHN') numChannels = 2;

  const song = new Song();
  song.global.songName = songName || 'MOD Module';
  song.global.artist = 'ProTracker';
  song.global.bpm = 125;
  song.global.speed = 6;
  song.global.tpl = 6;
  song.global.lpb = 4;
  song.global.isTrackerTiming = true;

  // Read 31 Sample headers
  const samplesMeta = [];
  let sampleOffset = 20;

  for (let i = 0; i < 31; i++) {
    const sName = decoder.decode(buf.subarray(sampleOffset, sampleOffset + 22)).replace(/\0/g, '').trim();
    const lengthInBytes = ((buf[sampleOffset + 22] << 8) | buf[sampleOffset + 23]) * 2;
    let finetune = buf[sampleOffset + 24] & 0x0F;
    if (finetune > 7) finetune -= 16;
    const volume = Math.min(64, buf[sampleOffset + 25]) / 64.0;
    const loopStart = ((buf[sampleOffset + 26] << 8) | buf[sampleOffset + 27]) * 2;
    const loopLength = ((buf[sampleOffset + 28] << 8) | buf[sampleOffset + 29]) * 2;

    samplesMeta.push({
      index: i,
      name: sName || `Sample ${i + 1}`,
      length: lengthInBytes,
      finetune,
      volume,
      loopStart,
      loopLength,
      hasLoop: loopLength > 2
    });

    sampleOffset += 30;
  }

  // Song length and order table
  const songLength = Math.min(128, buf[950] || 0);
  const orderTable = [];
  let maxPatternIndex = 0;
  for (let i = 0; i < songLength; i++) {
    const patIdx = buf[952 + i];
    orderTable.push(patIdx);
    if (patIdx > maxPatternIndex) maxPatternIndex = patIdx;
  }
  song.sequence = orderTable;

  // Create tracks: sequencer tracks + master
  for (let c = 0; c < numChannels; c++) {
    const trk = new Track(`Channel ${String(c + 1).padStart(2, '0')}`, 'SequencerTrack');
    trk.panning = (c % 4 === 0 || c % 4 === 3) ? 0.2 : 0.8; // Amiga stereo panning (L R R L)
    song.tracks.push(trk);
  }
  const masterTrack = new Track('Master', 'SequencerMasterTrack');
  song.tracks.push(masterTrack);

  // Read Patterns
  let patternOffset = 1084;
  const numPatterns = maxPatternIndex + 1;
  const patternBytes = 64 * numChannels * 4;

  for (let p = 0; p < numPatterns; p++) {
    const pat = new Pattern(64, p);

    // Create PatternTrack for each song track
    song.tracks.forEach((trk, tIdx) => {
      const type = trk.type === 'SequencerMasterTrack' ? 'PatternMasterTrack' : 'PatternTrack';
      pat.tracks.push(new PatternTrack(tIdx, type));
    });

    for (let row = 0; row < 64; row++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const offset = patternOffset + (row * numChannels + ch) * 4;
        if (offset + 3 >= buf.length) continue;
        const b0 = buf[offset] || 0;
        const b1 = buf[offset + 1] || 0;
        const b2 = buf[offset + 2] || 0;
        const b3 = buf[offset + 3] || 0;

        const sampleNum = (b0 & 0xF0) | (b2 >> 4);
        const period = ((b0 & 0x0F) << 8) | b1;
        const fxNum = b2 & 0x0F;
        const fxVal = b3;

        const midiNote = periodToMidiNote(period);
        const noteStr = midiNote !== -1 ? midiNoteToString(midiNote) : '---';
        const instStr = sampleNum > 0 ? String(sampleNum - 1).padStart(2, '0') : '..';

        const hasEffect = (fxNum !== 0 || fxVal !== 0);
        let fxHex = '00';
        let valHex = '00';
        if (hasEffect) {
          const trans = translateImportEffect('mod', fxNum, fxVal);
          fxHex = trans.number;
          valHex = trans.value;
        }

        if (noteStr !== '---' || instStr !== '..' || hasEffect) {
          const pTrack = pat.tracks[ch];
          const line = pTrack.getOrCreateLine(row);
          line.noteColumns.push(new NoteColumn(noteStr, instStr, '..', '..', '..'));
          if (hasEffect) {
            line.effectColumns.push(new EffectColumn(fxHex, valHex));
          }
        }
      }
    }

    song.patterns.push(pat);
    patternOffset += patternBytes;
  }

  // Read Sample Data following patterns
  let sampleDataOffset = patternOffset;

  samplesMeta.forEach((meta, i) => {
    const inst = new Instrument(meta.name, i);
    const samp = new Sample(meta.name, 0);
    samp.volume = meta.volume / 64.0;
    samp.baseNote = 48; // C-4
    samp.finetune = meta.finetune * 8; // scale to Renoise finetune
    samp.sampleRate = 8287; // Amiga PAL middle C

    if (meta.length > 0 && sampleDataOffset + meta.length > buf.length) {
      samp.loadError = 'sample data truncated';
      song.loadWarnings.push(`sample "${meta.name}" is truncated; skipped`);
    }
    if (meta.length > 0 && sampleDataOffset + meta.length <= buf.length) {
      const rawPcm = new Int8Array(buf.buffer, buf.byteOffset + sampleDataOffset, meta.length);
      samp.data = pcm8ToWav(rawPcm, 8287);

      if (meta.hasLoop && meta.loopLength > 2) {
        samp.loopMode = 'Forward';
        samp.loopStart = meta.loopStart;
        samp.loopEnd = meta.loopStart + meta.loopLength;
      }
    }
    sampleDataOffset += meta.length;

    inst.addSample(samp);
    song.instruments.push(inst);
  });

  return song;
}

export function writeMod(song) {
  const encoder = new TextEncoder();
  const seqTracks = song.sequencerTracks;
  let numChannels = seqTracks.length > 0 ? seqTracks.length : 4;
  if (numChannels <= 4) numChannels = 4;
  else if (numChannels <= 6) numChannels = 6;
  else numChannels = 8;

  let tag = 'M.K.';
  if (numChannels === 6) tag = '6CHN';
  else if (numChannels === 8) tag = '8CHN';

  // Prepare up to 31 samples
  const samplesPcm = [];
  const samplesMeta = [];

  for (let i = 0; i < 31; i++) {
    const inst = song.instruments[i];
    const samp = inst && inst.samples ? inst.samples[0] : null;

    if (samp && samp.data && samp.data.byteLength > 0) {
      const { pcm8 } = wavToPcm(samp.data);
      // MOD sample length must be an even number of bytes (16-bit words)
      let pcmLen = pcm8.length;
      if (pcmLen % 2 !== 0) pcmLen++;
      if (pcmLen > 131070) pcmLen = 131070; // Max MOD sample length (65535 words * 2)

      const padded = new Int8Array(pcmLen);
      padded.set(pcm8.subarray(0, Math.min(pcm8.length, pcmLen)));
      samplesPcm.push(padded);

      const lengthWords = pcmLen / 2;
      const vol = Math.max(0, Math.min(64, Math.round((samp.volume !== undefined ? samp.volume : 1.0) * 64)));
      let finetune = 0;
      if (samp.finetune) {
        finetune = Math.round(samp.finetune / 8);
        if (finetune < -8) finetune = -8;
        if (finetune > 7) finetune = 7;
        if (finetune < 0) finetune += 16;
      }

      let loopStartWords = 0;
      let loopLengthWords = 1;
      if (samp.loopMode === 'Forward' && samp.loopEnd > samp.loopStart) {
        const start = Math.floor(samp.loopStart / 2) * 2;
        const len = Math.floor((samp.loopEnd - samp.loopStart) / 2) * 2;
        if (start + len <= pcmLen && len >= 2) {
          loopStartWords = start / 2;
          loopLengthWords = len / 2;
        }
      }

      samplesMeta.push({
        name: (samp.name || inst.name || `Sample ${i + 1}`).substring(0, 22),
        lengthWords,
        finetune,
        volume: vol,
        loopStartWords,
        loopLengthWords
      });
    } else {
      samplesPcm.push(new Int8Array(0));
      samplesMeta.push({
        name: inst ? (inst.name || `Sample ${i + 1}`).substring(0, 22) : '',
        lengthWords: 0,
        finetune: 0,
        volume: 0,
        loopStartWords: 0,
        loopLengthWords: 1
      });
    }
  }

  // Orders
  const orderList = [];
  for (let i = 0; i < song.sequence.length; i++) {
    const p = song.getSequencePattern(i);
    orderList.push(Math.min(63, p));
  }
  if (orderList.length === 0) orderList.push(0);
  const songLength = Math.min(128, orderList.length);
  const maxPatternIdx = Math.max(...orderList, 0);
  const numPatterns = maxPatternIdx + 1;

  // Calculate total buffer size
  const headerSize = 1084;
  const patternBytes = 64 * numChannels * 4;
  const totalPatternBytes = numPatterns * patternBytes;
  let totalSampleBytes = 0;
  for (const pcm of samplesPcm) {
    totalSampleBytes += pcm.length;
  }

  const out = new Uint8Array(headerSize + totalPatternBytes + totalSampleBytes);
  const view = new DataView(out.buffer);

  // 1. Song Title (20 bytes)
  const titleBytes = encoder.encode((song.global.songName || 'MOD Module').substring(0, 20));
  out.set(titleBytes, 0);

  // 2. 31 Sample Headers (30 bytes each, starting at 20)
  for (let i = 0; i < 31; i++) {
    const offset = 20 + i * 30;
    const meta = samplesMeta[i];
    const nameBytes = encoder.encode(meta.name.substring(0, 22));
    out.set(nameBytes, offset);

    view.setUint16(offset + 22, meta.lengthWords, false); // Big-endian
    out[offset + 24] = meta.finetune & 0x0F;
    out[offset + 25] = meta.volume & 0xFF;
    view.setUint16(offset + 26, meta.loopStartWords, false); // Big-endian
    view.setUint16(offset + 28, meta.loopLengthWords, false); // Big-endian
  }

  // 3. Song length & 127 marker
  out[950] = songLength;
  out[951] = 127;

  // 4. Order table (128 bytes)
  for (let i = 0; i < 128; i++) {
    out[952 + i] = i < songLength ? orderList[i] : 0;
  }

  // 5. Format Tag
  const tagBytes = encoder.encode(tag);
  out.set(tagBytes, 1080);

  // 6. Patterns
  for (let p = 0; p < numPatterns; p++) {
    const pat = song.patterns[p];
    const patBase = headerSize + p * patternBytes;

    for (let row = 0; row < 64; row++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const cellOffset = patBase + (row * numChannels + ch) * 4;
        const pTrack = pat ? pat.tracks[ch] : null;
        const line = pTrack && pTrack.lines ? pTrack.lines[row] : null;

        let sampleNum = 0;
        let period = 0;
        let fxNum = 0;
        let fxVal = 0;

        if (line) {
          const nc = line.noteColumns && line.noteColumns[0] ? line.noteColumns[0] : null;
          if (nc) {
            if (nc.instrument && nc.instrument !== '..') {
              sampleNum = Math.min(31, parseInt(nc.instrument, 10) + 1);
            }
            if (nc.note && nc.note !== '---' && nc.note !== 'OFF') {
              const midi = stringToMidiNote(nc.note);
              if (midi >= 0) {
                const pIdx = Math.max(0, Math.min(AMIGA_PERIODS.length - 1, midi - 48));
                period = AMIGA_PERIODS[pIdx];
              }
            }
            // If note has volume but no effect column, map volume to Cxx
            if (nc.volume && nc.volume !== '..' && (!line.effectColumns || line.effectColumns.length === 0)) {
              fxNum = 0x0C;
              fxVal = Math.round((parseInt(nc.volume, 16) / 128) * 64);
            }
          }

          const ec = line.effectColumns && line.effectColumns[0] ? line.effectColumns[0] : null;
          if (ec && !ec.isEmpty()) {
            const numUpper = ec.number.toUpperCase();
            if (numUpper.startsWith('E') && numUpper.length === 2) {
              fxNum = 0x0E;
              const sub = parseInt(numUpper[1], 16) & 0x0F;
              fxVal = (sub << 4) | (parseInt(ec.value, 16) & 0x0F);
            } else if (numUpper === '0J' || numUpper === 'J') {
              fxNum = 0x00;
              fxVal = parseInt(ec.value, 16) & 0xFF;
            } else if (numUpper === '0R' || numUpper === 'R') {
              fxNum = 0x0E;
              fxVal = 0x90 | (parseInt(ec.value, 16) & 0x0F);
            } else if (numUpper === '14') {
              fxNum = 0x0E;
              fxVal = 0xC0 | (parseInt(ec.value, 16) & 0x0F);
            } else if (numUpper === 'ZL') {
              fxNum = 0x0E;
              fxVal = 0x60 | (parseInt(ec.value, 16) & 0x0F);
            } else if (numUpper === 'ZE') {
              fxNum = 0x0E;
              fxVal = 0xE0 | (parseInt(ec.value, 16) & 0x0F);
            } else {
              fxNum = parseInt(ec.number, 16) & 0x0F;
              fxVal = parseInt(ec.value, 16) & 0xFF;
            }
          }
        }

        out[cellOffset] = ((sampleNum & 0xF0)) | ((period >> 8) & 0x0F);
        out[cellOffset + 1] = period & 0xFF;
        out[cellOffset + 2] = ((sampleNum & 0x0F) << 4) | (fxNum & 0x0F);
        out[cellOffset + 3] = fxVal & 0xFF;
      }
    }
  }

  // 7. Sample Data
  let sampleDataOffset = headerSize + totalPatternBytes;
  for (let i = 0; i < 31; i++) {
    const pcm = samplesPcm[i];
    if (pcm.length > 0) {
      out.set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), sampleDataOffset);
      sampleDataOffset += pcm.length;
    }
  }

  return out;
}
