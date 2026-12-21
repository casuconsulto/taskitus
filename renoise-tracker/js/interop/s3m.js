// Scream Tracker 3 .S3M loader for Renoise Song Model

import { Song, Track, Instrument, Sample, Pattern, PatternTrack, NoteColumn, EffectColumn, midiNoteToString, stringToMidiNote } from '../model.js';
import { pcm8ToWav, wavToPcm } from './wav-helper.js';
import { translateImportEffect } from './effects.js';

export function isS3mFormat(buf) {
  if (buf.length < 48) return false;
  const tag = String.fromCharCode(buf[44], buf[45], buf[46], buf[47]);
  return tag === 'SCRM';
}

export function parseS3m(uint8Array) {
  const buf = uint8Array instanceof Uint8Array ? uint8Array : new Uint8Array(uint8Array || []);
  if (buf.length < 96) {
    throw new Error(`invalid S3M file: truncated header (${buf.length} bytes)`);
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const decoder = new TextDecoder('ascii');

  const songName = decoder.decode(buf.subarray(0, 28)).replace(/\0/g, '').trim();
  const songLength = Math.min(256, view.getUint16(32, true));
  const numInstruments = Math.min(256, view.getUint16(34, true));
  const numPatterns = Math.min(256, view.getUint16(36, true));
  const initialSpeed = buf[49] || 6;
  const initialTempo = buf[50] || 125;

  const song = new Song();
  song.global.songName = songName || 'S3M Module';
  song.global.artist = 'Scream Tracker 3';
  song.global.bpm = initialTempo;
  song.global.speed = initialSpeed;
  song.global.tpl = initialSpeed;
  song.global.lpb = Math.max(1, Math.round(24 / initialSpeed));
  song.global.isTrackerTiming = true;

  // Active channel map
  const activeChannels = [];
  for (let c = 0; c < 32; c++) {
    const chSetting = buf[64 + c];
    if (chSetting !== 255) {
      activeChannels.push(c);
      const trk = new Track(`Channel ${String(c + 1).padStart(2, '0')}`, 'SequencerTrack');
      trk.panning = (chSetting & 8) ? 0.8 : 0.2;
      song.tracks.push(trk);
    }
  }
  song.tracks.push(new Track('Master', 'SequencerMasterTrack'));

  // Sequence orders
  const orderTable = [];
  for (let i = 0; i < songLength; i++) {
    const order = buf[96 + i];
    if (order < 254) {
      orderTable.push(order);
    }
  }
  song.sequence = orderTable;

  // Parapointers
  let ptrOffset = 96 + songLength;
  const instParaptrs = [];
  for (let i = 0; i < numInstruments; i++) {
    instParaptrs.push(ptrOffset + 2 <= buf.length ? view.getUint16(ptrOffset, true) : 0);
    ptrOffset += 2;
  }
  const patParaptrs = [];
  for (let i = 0; i < numPatterns; i++) {
    patParaptrs.push(ptrOffset + 2 <= buf.length ? view.getUint16(ptrOffset, true) : 0);
    ptrOffset += 2;
  }

  // Read Instruments & Samples
  instParaptrs.forEach((paraptr, i) => {
    const instOffset = paraptr * 16;
    if (instOffset + 80 > buf.length) return;

    const instType = buf[instOffset];
    const instName = decoder.decode(buf.subarray(instOffset + 48, instOffset + 76)).replace(/\0/g, '').trim();
    const instrument = new Instrument(instName || `Instrument ${String(i + 1).padStart(2, '0')}`, i);

    if (instType === 1) { // PCM Sample
      const samplePtrHigh = buf[instOffset + 13];
      const samplePtrLow = view.getUint16(instOffset + 14, true);
      const dataOffset = ((samplePtrHigh << 16) | samplePtrLow) * 16;
      const length = view.getUint32(instOffset + 16, true);
      const loopStart = view.getUint32(instOffset + 20, true);
      const loopEnd = view.getUint32(instOffset + 24, true);
      const volume = Math.min(64, buf[instOffset + 28]) / 64.0;
      const flags = buf[instOffset + 31];
      const c2Spd = view.getUint32(instOffset + 32, true) || 8363;

      const samp = new Sample(instName || `Sample ${i + 1}`, 0);
      samp.volume = volume;
      samp.baseNote = 48; // C-4
      samp.sampleRate = c2Spd;

      if (flags & 1) {
        samp.loopMode = 'Forward';
        samp.loopStart = loopStart;
        samp.loopEnd = loopEnd;
      }

      if (length > 0 && dataOffset + length > buf.length) {
        samp.loadError = 'sample data truncated';
        song.loadWarnings.push(`sample "${samp.name}" is truncated; skipped`);
      }
      if (length > 0 && dataOffset + length <= buf.length) {
        // S3M 8-bit unsigned PCM
        const rawBytes = buf.subarray(dataOffset, dataOffset + length);
        const signedPcm = new Int8Array(length);
        for (let b = 0; b < length; b++) {
          signedPcm[b] = rawBytes[b] - 128;
        }
        samp.data = pcm8ToWav(signedPcm, c2Spd);
      }

      instrument.addSample(samp);
    }

    song.instruments.push(instrument);
  });

  // Read Patterns
  patParaptrs.forEach((paraptr, pIdx) => {
    const pat = new Pattern(64, pIdx);
    song.tracks.forEach((trk, tIdx) => {
      const type = trk.type === 'SequencerMasterTrack' ? 'PatternMasterTrack' : 'PatternTrack';
      pat.tracks.push(new PatternTrack(tIdx, type));
    });

    if (paraptr > 0 && paraptr * 16 + 2 <= buf.length) {
      let offset = paraptr * 16;
      const patLen = view.getUint16(offset, true);
      offset += 2;
      const patEnd = Math.min(buf.length, offset + patLen);

      let row = 0;
      while (row < 64 && offset < patEnd && offset < buf.length) {
        const nextByte = () => (offset < patEnd ? buf[offset++] : 0);
        const b = nextByte();
        if (b === 0) {
          row++;
          continue;
        }

        const ch = b & 31;
        const trackIdx = activeChannels.indexOf(ch);

        let noteStr = '---';
        let instStr = '..';
        let volStr = '..';
        let fxHex = '00';
        let valHex = '00';

        if (b & 32) {
          const noteByte = nextByte();
          const instByte = nextByte();
          if (noteByte === 254) {
            noteStr = 'OFF';
          } else if (noteByte < 254) {
            const oct = (noteByte >> 4);
            const noteIdx = (noteByte & 0x0F);
            // S3M octave 0 is MIDI note 12
            const midiNote = 12 + oct * 12 + noteIdx;
            noteStr = midiNoteToString(midiNote);
          }
          if (instByte > 0) {
            instStr = String(instByte - 1).padStart(2, '0');
          }
        }

        if (b & 64) {
          const v = Math.min(64, nextByte());
          volStr = Math.round((v / 64) * 0x80).toString(16).toUpperCase().padStart(2, '0');
        }

        if (b & 128) {
          const cmd = nextByte();
          const val = nextByte();
          const trans = translateImportEffect('s3m', cmd, val);
          fxHex = trans.number;
          valHex = trans.value;
        }

        if (trackIdx !== -1 && (noteStr !== '---' || instStr !== '..' || volStr !== '..' || fxHex !== '00')) {
          const pTrack = pat.tracks[trackIdx];
          const line = pTrack.getOrCreateLine(row);
          line.noteColumns.push(new NoteColumn(noteStr, instStr, volStr, '..', '..'));
          if (fxHex !== '00') {
            line.effectColumns.push(new EffectColumn(fxHex, valHex));
          }
        }
      }
    }

    song.patterns.push(pat);
  });

  return song;
}

export function writeS3m(song) {
  const encoder = new TextEncoder();
  const seqTracks = song.sequencerTracks;
  const numChannels = Math.max(1, Math.min(32, seqTracks.length));

  // Orders
  const orderList = [];
  for (let i = 0; i < song.sequence.length; i++) {
    orderList.push(song.getSequencePattern(i));
  }
  if (orderList.length === 0) orderList.push(0);
  const songLength = Math.min(255, orderList.length);
  const maxPatIdx = Math.max(...orderList, 0);
  const numPatterns = maxPatIdx + 1;

  // Instruments & Samples
  const numInstruments = Math.max(1, Math.min(99, song.instruments.length));
  const sampleDataList = [];
  const instMetaList = [];

  for (let i = 0; i < numInstruments; i++) {
    const inst = song.instruments[i];
    const samp = inst && inst.samples ? inst.samples[0] : null;

    if (samp && samp.data && samp.data.byteLength > 0) {
      const { pcm8, sampleRate } = wavToPcm(samp.data);
      const u8 = new Uint8Array(pcm8.length);
      for (let b = 0; b < pcm8.length; b++) {
        u8[b] = (pcm8[b] + 128) & 0xFF;
      }
      sampleDataList.push(u8);

      const vol = Math.max(0, Math.min(64, Math.round((samp.volume !== undefined ? samp.volume : 1.0) * 64)));
      const loop = (samp.loopMode === 'Forward' && samp.loopEnd > samp.loopStart);

      instMetaList.push({
        name: (samp.name || inst.name || `Instrument ${i + 1}`).substring(0, 28),
        length: u8.length,
        loopStart: loop ? Math.min(u8.length - 1, samp.loopStart || 0) : 0,
        loopEnd: loop ? Math.min(u8.length, samp.loopEnd || u8.length) : 0,
        volume: vol,
        hasLoop: loop,
        c2spd: sampleRate || 8363
      });
    } else {
      sampleDataList.push(new Uint8Array(0));
      instMetaList.push({
        name: inst ? (inst.name || `Instrument ${i + 1}`).substring(0, 28) : '',
        length: 0,
        loopStart: 0,
        loopEnd: 0,
        volume: 0,
        hasLoop: false,
        c2spd: 8363
      });
    }
  }

  // Pack Patterns
  const packedPatterns = [];
  for (let p = 0; p < numPatterns; p++) {
    const pat = song.patterns[p];
    const bytes = [];

    for (let row = 0; row < 64; row++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const pTrack = pat ? pat.tracks[ch] : null;
        const line = pTrack && pTrack.lines ? pTrack.lines[row] : null;

        if (line) {
          const nc = line.noteColumns && line.noteColumns[0] ? line.noteColumns[0] : null;
          const ec = line.effectColumns && line.effectColumns[0] ? line.effectColumns[0] : null;

          let hasNote = false;
          let noteByte = 255;
          let instByte = 0;
          let hasVol = false;
          let volByte = 0;
          let hasFx = false;
          let fxCmd = 0;
          let fxVal = 0;

          if (nc) {
            if (nc.note && nc.note !== '---') {
              hasNote = true;
              if (nc.note === 'OFF') {
                noteByte = 254;
              } else {
                const midi = stringToMidiNote(nc.note);
                if (midi >= 0) {
                  const oct = Math.max(0, Math.min(9, Math.floor(midi / 12) - 1));
                  const semi = midi % 12;
                  noteByte = (oct << 4) | (semi & 0x0F);
                }
              }
            }
            if (nc.instrument && nc.instrument !== '..') {
              hasNote = true;
              instByte = Math.min(numInstruments, parseInt(nc.instrument, 10) + 1);
            }
            if (nc.volume && nc.volume !== '..') {
              hasVol = true;
              volByte = Math.min(64, Math.round((parseInt(nc.volume, 16) / 128) * 64));
            }
          }

          if (ec && !ec.isEmpty()) {
            hasFx = true;
            const numUpper = ec.number.toUpperCase();
            if (numUpper === '0J' || numUpper === 'J' || numUpper === '00') {
              fxCmd = 10; // J
              fxVal = parseInt(ec.value, 16) || 0;
            } else if (numUpper === '01' || numUpper === '0U') {
              fxCmd = 6; // F
              fxVal = parseInt(ec.value, 16) || 0;
            } else if (numUpper === '02' || numUpper === '0D') {
              fxCmd = 5; // E
              fxVal = parseInt(ec.value, 16) || 0;
            } else if (numUpper === '03' || numUpper === '0G') {
              fxCmd = 7; // G
              fxVal = parseInt(ec.value, 16) || 0;
            } else if (numUpper === '04' || numUpper === '0V') {
              fxCmd = 8; // H
              fxVal = parseInt(ec.value, 16) || 0;
            } else if (numUpper === '05' || numUpper === '0L') {
              fxCmd = 12; // L
              fxVal = parseInt(ec.value, 16) || 0;
            } else if (numUpper === '06' || numUpper === '0K') {
              fxCmd = 11; // K
              fxVal = parseInt(ec.value, 16) || 0;
            } else if (numUpper === '07' || numUpper === '0T') {
              fxCmd = 18; // R
              fxVal = parseInt(ec.value, 16) || 0;
            } else if (numUpper === '08' || numUpper === '0P') {
              fxCmd = 24; // X
              fxVal = parseInt(ec.value, 16) || 0;
            } else if (numUpper === '09' || numUpper === '0S') {
              fxCmd = 15; // O
              fxVal = parseInt(ec.value, 16) || 0;
            } else if (numUpper === '0A') {
              fxCmd = 4; // D
              fxVal = parseInt(ec.value, 16) || 0;
            } else if (numUpper === '0B' || numUpper === 'ZB') {
              fxCmd = 2; // B
              fxVal = parseInt(ec.value, 16) || 0;
            } else if (numUpper === '0D' || numUpper === 'ZD') {
              fxCmd = 3; // C
              fxVal = parseInt(ec.value, 16) || 0;
            } else if (numUpper === '0R' || numUpper === 'E9') {
              fxCmd = 17; // Q
              fxVal = parseInt(ec.value, 16) || 0;
            } else if (numUpper === 'ZL' || numUpper === 'E6') {
              fxCmd = 19; // S
              fxVal = 0xB0 | (parseInt(ec.value, 16) & 0x0F);
            } else if (numUpper === 'ZE' || numUpper === 'EE') {
              fxCmd = 19; // S
              fxVal = 0xE0 | (parseInt(ec.value, 16) & 0x0F);
            } else if (numUpper === '14' || numUpper === 'EC') {
              fxCmd = 19; // S
              fxVal = 0xC0 | (parseInt(ec.value, 16) & 0x0F);
            } else if (numUpper === 'ED') {
              fxCmd = 19; // S
              fxVal = 0xD0 | (parseInt(ec.value, 16) & 0x0F);
            } else if (numUpper === '0F') {
              fxVal = parseInt(ec.value, 16) || 0;
              fxCmd = (fxVal <= 32) ? 1 : 20; // A or T
            } else {
              fxCmd = parseInt(ec.number, 16) || 0;
              fxVal = parseInt(ec.value, 16) || 0;
            }
          }

          if (hasNote || hasVol || hasFx) {
            let flag = ch & 31;
            if (hasNote) flag |= 32;
            if (hasVol) flag |= 64;
            if (hasFx) flag |= 128;

            bytes.push(flag);
            if (hasNote) {
              bytes.push(noteByte);
              bytes.push(instByte);
            }
            if (hasVol) {
              bytes.push(volByte);
            }
            if (hasFx) {
              bytes.push(fxCmd);
              bytes.push(fxVal);
            }
          }
        }
      }
      bytes.push(0); // End of row
    }

    packedPatterns.push(new Uint8Array(bytes));
  }

  // Calculate layout with 16-byte parapointers
  const align16 = (n) => (n + 15) & ~15;

  let offset = 96 + songLength;
  const paraptrsSize = (numInstruments + numPatterns) * 2;
  offset += paraptrsSize;

  const instHeadersOffset = align16(offset);
  offset = instHeadersOffset + numInstruments * 80;

  const patOffsets = [];
  offset = align16(offset);
  for (let p = 0; p < numPatterns; p++) {
    patOffsets.push(offset);
    offset += 2 + packedPatterns[p].length; // 2 bytes length + data
    offset = align16(offset);
  }

  const sampleOffsets = [];
  for (let i = 0; i < numInstruments; i++) {
    sampleOffsets.push(offset);
    offset += sampleDataList[i].length;
    offset = align16(offset);
  }

  const out = new Uint8Array(offset);
  const view = new DataView(out.buffer);

  // 1. Header (96 bytes)
  const titleBytes = encoder.encode((song.global.songName || 'S3M Module').substring(0, 28));
  out.set(titleBytes, 0);
  out[28] = 0x1A;
  out[29] = 16; // ST3 module type
  view.setUint16(32, songLength, true);
  view.setUint16(34, numInstruments, true);
  view.setUint16(36, numPatterns, true);
  view.setUint16(38, 0, true); // Flags
  view.setUint16(40, 0x1320, true); // Tracker version (ST 3.20)
  view.setUint16(42, 0x0001, true); // Format version (1 = signed, 2 = unsigned)
  out.set(encoder.encode('SCRM'), 44);
  out[48] = 64; // Global volume
  out[49] = song.global.tpl || 6;
  out[50] = Math.max(32, Math.min(255, song.global.bpm || 125));
  out[51] = 128 | 32; // Master vol (stereo)
  out[52] = 0;
  out[53] = 252; // Default pan

  // Channel settings
  for (let c = 0; c < 32; c++) {
    if (c < numChannels) {
      // 0..7 left, 8..15 right
      out[64 + c] = (c % 2 === 0) ? 0 : 8;
    } else {
      out[64 + c] = 255; // Unused
    }
  }

  // Order table
  for (let i = 0; i < songLength; i++) {
    out[96 + i] = orderList[i];
  }

  // Parapointers
  let ptrPos = 96 + songLength;
  for (let i = 0; i < numInstruments; i++) {
    view.setUint16(ptrPos, (instHeadersOffset + i * 80) / 16, true);
    ptrPos += 2;
  }
  for (let p = 0; p < numPatterns; p++) {
    view.setUint16(ptrPos, patOffsets[p] / 16, true);
    ptrPos += 2;
  }

  // 2. Instrument Headers (80 bytes each)
  for (let i = 0; i < numInstruments; i++) {
    const iOff = instHeadersOffset + i * 80;
    const meta = instMetaList[i];
    const sDataOff = sampleOffsets[i];
    const memSeg = sDataOff / 16;

    out[iOff] = 1; // PCM sample type
    out[iOff + 13] = (memSeg >> 16) & 0xFF;
    view.setUint16(iOff + 14, memSeg & 0xFFFF, true);
    view.setUint32(iOff + 16, meta.length, true);
    view.setUint32(iOff + 20, meta.loopStart, true);
    view.setUint32(iOff + 24, meta.loopEnd, true);
    out[iOff + 28] = meta.volume;
    out[iOff + 31] = meta.hasLoop ? 1 : 0; // Flags: bit 0 = loop
    view.setUint32(iOff + 32, meta.c2spd, true);

    const nameBytes = encoder.encode(meta.name.substring(0, 28));
    out.set(nameBytes, iOff + 48);
    out.set(encoder.encode('SCRS'), iOff + 76);
  }

  // 3. Patterns
  for (let p = 0; p < numPatterns; p++) {
    const pOff = patOffsets[p];
    const data = packedPatterns[p];
    view.setUint16(pOff, data.length, true);
    out.set(data, pOff + 2);
  }

  // 4. Sample Data
  for (let i = 0; i < numInstruments; i++) {
    const sData = sampleDataList[i];
    if (sData.length > 0) {
      out.set(sData, sampleOffsets[i]);
    }
  }

  return out;
}
