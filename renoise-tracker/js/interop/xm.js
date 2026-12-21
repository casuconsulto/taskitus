// FastTracker II .XM loader for Renoise Song Model

import { Song, Track, Instrument, Sample, Pattern, PatternTrack, NoteColumn, EffectColumn, midiNoteToString, stringToMidiNote } from '../model.js';
import { pcm8ToWav, pcm16ToWav, wavToPcm } from './wav-helper.js';
import { translateImportEffect } from './effects.js';

export function isXmFormat(buf) {
  if (buf.length < 60) return false;
  const magic = String.fromCharCode(...buf.subarray(0, 17));
  return magic === 'Extended Module: ';
}

export function parseXm(uint8Array) {
  const buf = uint8Array instanceof Uint8Array ? uint8Array : new Uint8Array(uint8Array || []);
  // Every offset/length below is validated: truncated or
  // corrupt XM yields a named error or a partial load with
  // loadWarnings, never a raw DataView RangeError. (64 library
  // files declare more instruments than they write, ending in
  // 2 trailing bytes — that was oz's next-track crash.)
  if (buf.length < 80) {
    throw new Error(`invalid XM file: truncated header (${buf.length} bytes)`);
  }
  if (!isXmFormat(buf)) {
    throw new Error('invalid XM file: missing "Extended Module:" magic');
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const decoder = new TextDecoder('ascii');

  const songName = decoder.decode(buf.subarray(17, 37)).replace(/\0/g, '').trim();
  const headerSize = view.getUint32(60, true);
  if (headerSize < 20 || 60 + headerSize > buf.length) {
    throw new Error(`invalid XM file: header size ${headerSize} runs past end of file (${buf.length} bytes)`);
  }
  const songLength = Math.min(256, view.getUint16(64, true));
  const restartPos = view.getUint16(66, true);
  const numChannels = view.getUint16(68, true);
  const numPatterns = view.getUint16(70, true);
  const numInstruments = view.getUint16(72, true);
  const flags = view.getUint16(74, true);
  const defaultSpeed = Math.min(31, view.getUint16(76, true) || 6);
  const defaultBpm = Math.min(512, view.getUint16(78, true) || 125);
  if (numChannels < 1 || numChannels > 64) {
    throw new Error(`invalid XM file: implausible channel count ${numChannels}`);
  }
  if (numPatterns > 1024 || numInstruments > 256) {
    throw new Error(`invalid XM file: implausible pattern/instrument counts (${numPatterns}/${numInstruments})`);
  }

  const song = new Song();
  song.global.songName = songName || 'XM Module';
  song.global.artist = 'FastTracker II';
  song.global.bpm = defaultBpm || 125;
  song.global.speed = defaultSpeed || 6;
  song.global.tpl = defaultSpeed || 6;
  song.global.lpb = Math.max(1, Math.round(24 / (defaultSpeed || 6)));
  song.global.isTrackerTiming = true;
  song.global.sourceFormat = 'xm'; // FT2 quirks (arp order) key on this

  // Pattern order table
  const orderTable = [];
  const orderAvail = Math.max(0, Math.min(songLength, 60 + headerSize - 80));
  for (let i = 0; i < orderAvail; i++) {
    const patIdx = buf[80 + i];
    if (numPatterns > 0 && patIdx >= numPatterns) {
      song.loadWarnings.push(`order entry ${i} points at missing pattern ${patIdx}; using pattern 0`);
      orderTable.push(0);
    } else {
      orderTable.push(patIdx);
    }
  }
  song.sequence = orderTable.length ? orderTable : [0];

  // Create sequencer tracks + master track
  for (let c = 0; c < numChannels; c++) {
    const trk = new Track(`Channel ${String(c + 1).padStart(2, '0')}`, 'SequencerTrack');
    trk.panning = (c % 2 === 0) ? 0.35 : 0.65;
    song.tracks.push(trk);
  }
  song.tracks.push(new Track('Master', 'SequencerMasterTrack'));

  let curOffset = 60 + headerSize;

  // Read Patterns
  for (let p = 0; p < numPatterns; p++) {
    if (curOffset + 9 > buf.length) {
      song.loadWarnings.push(`pattern ${p} is truncated (missing header); loaded as empty`);
      const pat = new Pattern(64, p);
      song.tracks.forEach((trk, tIdx) => {
        pat.tracks.push(new PatternTrack(tIdx,
          trk.type === 'SequencerMasterTrack' ? 'PatternMasterTrack' : 'PatternTrack'));
      });
      song.patterns.push(pat);
      curOffset = buf.length;
      continue;
    }
    const patHeaderLen = Math.max(9, view.getUint32(curOffset, true));
    const numRows = Math.min(1024, Math.max(1, view.getUint16(curOffset + 5, true) || 64));
    const packedSize = view.getUint16(curOffset + 7, true);

    const pat = new Pattern(numRows, p);
    song.tracks.forEach((trk, tIdx) => {
      const type = trk.type === 'SequencerMasterTrack' ? 'PatternMasterTrack' : 'PatternTrack';
      pat.tracks.push(new PatternTrack(tIdx, type));
    });

    let dataPos = curOffset + patHeaderLen;
    const dataEnd = Math.min(buf.length, dataPos + packedSize);
    if (dataPos > buf.length || dataPos + packedSize > buf.length) {
      song.loadWarnings.push(`pattern ${p} data is truncated; loaded what is present`);
    }

    if (packedSize > 0) {
      for (let row = 0; row < numRows; row++) {
        for (let ch = 0; ch < numChannels; ch++) {
          if (dataPos >= dataEnd) break;

          let noteByte = 0;
          let instByte = 0;
          let volByte = 0;
          let fxType = 0;
          let fxParam = 0;

          const nextByte = () => (dataPos < dataEnd ? buf[dataPos++] : 0);
          const firstByte = nextByte();
          if (firstByte & 0x80) {
            // Compressed
            if (firstByte & 0x01) noteByte = nextByte();
            if (firstByte & 0x02) instByte = nextByte();
            if (firstByte & 0x04) volByte = nextByte();
            if (firstByte & 0x08) fxType = nextByte();
            if (firstByte & 0x10) fxParam = nextByte();
          } else {
            // Uncompressed
            noteByte = firstByte;
            instByte = nextByte();
            volByte = nextByte();
            fxType = nextByte();
            fxParam = nextByte();
          }

          let noteStr = '---';
          if (noteByte === 97) {
            noteStr = 'OFF';
          } else if (noteByte >= 1 && noteByte <= 96) {
            // XM note 1 = C-0 (MIDI note 0)
            noteStr = midiNoteToString(noteByte - 1);
          }

          const instStr = instByte > 0 ? String(instByte - 1).padStart(2, '0') : '..';

          let volStr = '..';
          let panStr = '..';
          if (volByte >= 0x10 && volByte <= 0x50) {
            // Volume 0..64 -> hex 00..80 in Renoise
            const v = Math.round(((volByte - 0x10) / 64) * 0x80);
            volStr = v.toString(16).toUpperCase().padStart(2, '0');
          } else if (volByte >= 0xC0 && volByte <= 0xCF) {
            // Panning 0..15 -> hex 00..80 in Renoise
            const p = Math.round(((volByte - 0xC0) / 15) * 0x80);
            panStr = p.toString(16).toUpperCase().padStart(2, '0');
          }

          const hasEffect = (fxType !== 0 || fxParam !== 0);
          let fxHex = '00';
          let valHex = '00';
          if (hasEffect) {
            const trans = translateImportEffect('xm', fxType, fxParam);
            fxHex = trans.number;
            valHex = trans.value;
          }

          if (noteStr !== '---' || instStr !== '..' || volStr !== '..' || panStr !== '..' || hasEffect) {
            const pTrack = pat.tracks[ch];
            const line = pTrack.getOrCreateLine(row);
            line.noteColumns.push(new NoteColumn(noteStr, instStr, volStr, panStr, '..'));
            if (hasEffect) {
              line.effectColumns.push(new EffectColumn(fxHex, valHex));
            }
          }
        }
      }
    }

    song.patterns.push(pat);
    curOffset += patHeaderLen + packedSize;
  }

  // Read Instruments. Declared count can exceed what's
  // written (some trackers pad it; file ends with a couple of
  // trailing bytes): pad the rest as empty instruments so
  // pattern instrument indices still line up, and warn.
  let missingInstruments = 0;
  for (let i = 0; i < numInstruments; i++) {
    if (curOffset + 29 > buf.length) {
      missingInstruments = numInstruments - i;
      for (; i < numInstruments; i++) {
        song.instruments.push(new Instrument(`Instrument ${String(i + 1).padStart(2, '0')}`, i));
      }
      break;
    }

    const instHeaderSize = view.getUint32(curOffset, true);
    const instName = decoder.decode(buf.subarray(curOffset + 4, curOffset + 26)).replace(/\0/g, '').trim();
    const numSamples = Math.min(32, view.getUint16(curOffset + 27, true));
    if (instHeaderSize < 29) {
      song.loadWarnings.push(`instrument ${i + 1} has a corrupt header size ${instHeaderSize}; skipped`);
      song.instruments.push(new Instrument(instName || `Instrument ${String(i + 1).padStart(2, '0')}`, i));
      curOffset = buf.length;
      continue;
    }

    const instrument = new Instrument(instName || `Instrument ${String(i + 1).padStart(2, '0')}`, i);

    if (numSamples > 0 && curOffset + 33 <= buf.length) {
      const sampleHeaderSize = Math.max(40, view.getUint32(curOffset + 29, true));

      // Read keymap (96 bytes from curOffset + 33)
      const keymap = [];
      for (let k = 0; k < 96; k++) {
        keymap.push(buf[curOffset + 33 + k] || 0);
      }

      // Sample headers start at curOffset + instHeaderSize
      let sampHeaderOffset = curOffset + instHeaderSize;
      const sampleMetas = [];

      for (let s = 0; s < numSamples; s++) {
        if (sampHeaderOffset + 40 > buf.length) {
          song.loadWarnings.push(
            `instrument ${i + 1} sample ${s + 1} header is truncated; sample skipped`);
          sampleMetas.push({ index: s, name: `Sample ${s}`, length: 0, loopStart: 0,
            loopLength: 0, volume: 64, finetune: 0, panning: 128, relativeNote: 0,
            is16Bit: false, loopMode: 'Off', truncated: true });
          sampHeaderOffset += sampleHeaderSize;
          continue;
        }
        const sLen = view.getUint32(sampHeaderOffset, true);
        const sLoopStart = view.getUint32(sampHeaderOffset + 4, true);
        const sLoopLen = view.getUint32(sampHeaderOffset + 8, true);
        const sVol = buf[sampHeaderOffset + 12];
        const sFine = (buf[sampHeaderOffset + 13] << 24) >> 24; // signed int8
        const sType = buf[sampHeaderOffset + 14];
        const sPan = buf[sampHeaderOffset + 15];
        const sRelNote = (buf[sampHeaderOffset + 16] << 24) >> 24;
        const sName = decoder.decode(buf.subarray(sampHeaderOffset + 18, sampHeaderOffset + 40)).replace(/\0/g, '').trim();

        const is16Bit = (sType & 0x10) !== 0;
        const loopModeVal = sType & 0x03; // 0=none, 1=forward, 2=ping-pong

        sampleMetas.push({
          index: s,
          name: sName || `Sample ${s}`,
          length: sLen,
          loopStart: sLoopStart,
          loopLength: sLoopLen,
          volume: sVol,
          finetune: sFine,
          panning: sPan,
          relativeNote: sRelNote,
          is16Bit,
          loopMode: loopModeVal === 1 ? 'Forward' : (loopModeVal === 2 ? 'PingPong' : 'Off')
        });

        sampHeaderOffset += sampleHeaderSize;
      }

      // Sample audio data follows sample headers
      let sampDataOffset = sampHeaderOffset;

      for (const meta of sampleMetas) {
        const samp = new Sample(meta.name, meta.index);
        samp.volume = meta.volume / 64.0;
        samp.panning = meta.panning / 255.0;
        samp.baseNote = 48 - meta.relativeNote;
        samp.finetune = meta.finetune;
        samp.loopMode = meta.loopMode;
        samp.sampleRate = 8363;

        const avail = Math.max(0, Math.min(meta.length, buf.length - sampDataOffset));
        if (meta.length > 0 && avail < meta.length) {
          samp.loadError = 'sample data truncated';
          song.loadWarnings.push(
            `instrument ${i + 1} sample "${meta.name}" is truncated (${avail} of ${meta.length} bytes); skipped`);
        }
        if (avail > 0 && avail === meta.length) {
          if (meta.is16Bit) {
            const numWords = Math.floor(meta.length / 2);
            const pcm16 = new Int16Array(numWords);
            let val = 0;
            for (let w = 0; w < numWords; w++) {
              const delta = view.getInt16(sampDataOffset + w * 2, true);
              val = (val + delta) & 0xFFFF;
              pcm16[w] = (val << 16) >> 16;
            }
            samp.data = pcm16ToWav(pcm16, 8363);
            samp.loopStart = meta.loopStart / 2;
            samp.loopEnd = (meta.loopStart + meta.loopLength) / 2;
          } else {
            const pcm8 = new Int8Array(meta.length);
            let val = 0;
            for (let b = 0; b < meta.length; b++) {
              const delta = (buf[sampDataOffset + b] << 24) >> 24;
              val = (val + delta) & 0xFF;
              pcm8[b] = (val << 24) >> 24;
            }
            samp.data = pcm8ToWav(pcm8, 8363);
            samp.loopStart = meta.loopStart;
            samp.loopEnd = meta.loopStart + meta.loopLength;
          }
        }
        // Always advance by the declared length so following
        // instruments stay aligned even if this sample is bad.
        sampDataOffset += meta.length;

        instrument.addSample(samp);
      }

      // Build split map from keymap
      for (let k = 0; k < 96; k++) {
        const sampIdx = Math.min(keymap[k] || 0, Math.max(0, instrument.samples.length - 1));
        instrument.splitMap.push({
          sampleIndex: sampIdx,
          noteStart: k,
          noteEnd: k,
          velocityStart: 0,
          velocityEnd: 127,
          baseNote: instrument.samples[sampIdx] ? instrument.samples[sampIdx].baseNote : 48
        });
      }

      curOffset = sampDataOffset;
    } else {
      if (numSamples > 0) {
        song.loadWarnings.push(`instrument ${i + 1} header is truncated; samples skipped`);
      }
      curOffset += instHeaderSize;
    }

    song.instruments.push(instrument);
  }
  if (missingInstruments > 0) {
    song.loadWarnings.push(
      `file declares ${numInstruments} instruments but ends after ${numInstruments - missingInstruments}; ` +
      `${missingInstruments} empty instrument(s) padded`);
  }

  return song;
}

export function writeXm(song) {
  const encoder = new TextEncoder();
  const seqTracks = song.sequencerTracks;
  const numChannels = Math.max(1, Math.min(32, seqTracks.length));

  // Orders
  const orderList = [];
  for (let i = 0; i < song.sequence.length; i++) {
    orderList.push(song.getSequencePattern(i));
  }
  if (orderList.length === 0) orderList.push(0);
  const songLength = Math.min(256, orderList.length);
  const maxPatIdx = Math.max(...orderList, 0);
  const numPatterns = maxPatIdx + 1;
  const numInstruments = Math.max(1, Math.min(128, song.instruments.length));

  // 1. Pack Patterns
  const packedPatterns = [];
  for (let p = 0; p < numPatterns; p++) {
    const pat = song.patterns[p];
    const numRows = pat ? pat.numberOfLines : 64;
    const bytes = [];

    for (let row = 0; row < numRows; row++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const pTrack = pat ? pat.tracks[ch] : null;
        const line = pTrack && pTrack.lines ? pTrack.lines[row] : null;

        let noteByte = 0;
        let instByte = 0;
        let volByte = 0;
        let fxType = 0;
        let fxParam = 0;

        if (line) {
          const nc = line.noteColumns && line.noteColumns[0] ? line.noteColumns[0] : null;
          const ec = line.effectColumns && line.effectColumns[0] ? line.effectColumns[0] : null;

          if (nc) {
            if (nc.note && nc.note !== '---') {
              if (nc.note === 'OFF') {
                noteByte = 97;
              } else {
                const midi = stringToMidiNote(nc.note);
                if (midi >= 0 && midi <= 95) {
                  // XM note 1 = C-0 (MIDI 0)
                  noteByte = midi + 1;
                }
              }
            }
            if (nc.instrument && nc.instrument !== '..') {
              instByte = Math.min(numInstruments, parseInt(nc.instrument, 10) + 1);
            }
            if (nc.volume && nc.volume !== '..') {
              const v = Math.min(64, Math.round((parseInt(nc.volume, 16) / 128) * 64));
              volByte = 0x10 + v;
            }
          }

          if (ec && !ec.isEmpty()) {
            const numUpper = ec.number.toUpperCase();
            if (numUpper.startsWith('E') && numUpper.length === 2) {
              fxType = 0x0E;
              const sub = parseInt(numUpper[1], 16) & 0x0F;
              fxParam = (sub << 4) | (parseInt(ec.value, 16) & 0x0F);
            } else if (numUpper === '0J' || numUpper === 'J') {
              fxType = 0x00;
              fxParam = parseInt(ec.value, 16) || 0;
            } else if (numUpper === '0R' || numUpper === 'R') {
              fxType = 0x0E;
              fxParam = 0x90 | (parseInt(ec.value, 16) & 0x0F);
            } else if (numUpper === '14') {
              fxType = 0x0E;
              fxParam = 0xC0 | (parseInt(ec.value, 16) & 0x0F);
            } else if (numUpper === 'ZL') {
              fxType = 0x0E;
              fxParam = 0x60 | (parseInt(ec.value, 16) & 0x0F);
            } else if (numUpper === 'ZE') {
              fxType = 0x0E;
              fxParam = 0xE0 | (parseInt(ec.value, 16) & 0x0F);
            } else {
              fxType = parseInt(ec.number, 16) || 0;
              fxParam = parseInt(ec.value, 16) || 0;
            }
          }
        }

        let mask = 0x80;
        if (noteByte > 0) mask |= 0x01;
        if (instByte > 0) mask |= 0x02;
        if (volByte > 0) mask |= 0x04;
        if (fxType > 0 || fxParam > 0) {
          mask |= 0x08;
          mask |= 0x10;
        }

        bytes.push(mask);
        if (mask & 0x01) bytes.push(noteByte);
        if (mask & 0x02) bytes.push(instByte);
        if (mask & 0x04) bytes.push(volByte);
        if (mask & 0x08) bytes.push(fxType);
        if (mask & 0x10) bytes.push(fxParam);
      }
    }

    packedPatterns.push({ numRows, data: new Uint8Array(bytes) });
  }

  // 2. Prepare Instruments
  const instBlocks = [];
  for (let i = 0; i < numInstruments; i++) {
    const inst = song.instruments[i];
    const samp = inst && inst.samples ? inst.samples[0] : null;

    if (samp && samp.data && samp.data.byteLength > 0) {
      const { pcm16 } = wavToPcm(samp.data);
      const is16Bit = true;
      const lengthBytes = pcm16.length * 2;

      let loopType = 0;
      let loopStartBytes = 0;
      let loopLengthBytes = 0;

      if (samp.loopMode === 'Forward' && samp.loopEnd > samp.loopStart) {
        loopType = 1;
        loopStartBytes = Math.min(pcm16.length - 1, samp.loopStart || 0) * 2;
        loopLengthBytes = Math.min(lengthBytes - loopStartBytes, (samp.loopEnd - samp.loopStart) * 2);
      }

      const vol = Math.max(0, Math.min(64, Math.round((samp.volume !== undefined ? samp.volume : 1.0) * 64)));
      const pan = Math.max(0, Math.min(255, Math.round((samp.panning !== undefined ? samp.panning : 0.5) * 255)));
      const relNote = 48 - (samp.baseNote || 48); // Relative to C-4
      const finetune = Math.max(-128, Math.min(127, samp.finetune || 0));

      // Delta encode 16-bit PCM
      const deltaBytes = new Uint8Array(lengthBytes);
      const dView = new DataView(deltaBytes.buffer);
      let lastVal = 0;
      for (let w = 0; w < pcm16.length; w++) {
        const cur = pcm16[w];
        const delta = (cur - lastVal) & 0xFFFF;
        dView.setInt16(w * 2, (delta << 16) >> 16, true);
        lastVal = cur;
      }

      instBlocks.push({
        name: (inst.name || `Instrument ${i + 1}`).substring(0, 22),
        hasSamples: true,
        sample: {
          name: (samp.name || `Sample 0`).substring(0, 22),
          lengthBytes,
          loopStartBytes,
          loopLengthBytes,
          volume: vol,
          finetune,
          type: loopType | (is16Bit ? 0x10 : 0x00),
          panning: pan,
          relativeNote: relNote,
          deltaData: deltaBytes
        }
      });
    } else {
      instBlocks.push({
        name: inst ? (inst.name || `Instrument ${i + 1}`).substring(0, 22) : '',
        hasSamples: false
      });
    }
  }

  // Calculate total buffer size
  const headerSize = 336; // 60 header + 20 name + 1 EOF + 20 tracker name + 2 version + 256 order table
  let totalSize = headerSize;

  for (const pat of packedPatterns) {
    totalSize += 9 + pat.data.length; // 9 bytes pattern header + data
  }

  for (const ib of instBlocks) {
    if (ib.hasSamples) {
      totalSize += 263 + 40 + ib.sample.deltaData.length;
    } else {
      totalSize += 29;
    }
  }

  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  // 1. Header
  out.set(encoder.encode('Extended Module: '), 0);
  const nameBytes = encoder.encode((song.global.songName || 'XM Module').substring(0, 20));
  out.set(nameBytes, 17);
  out[37] = 0x1A;
  out.set(encoder.encode('FastTracker v2.00  '), 38);
  view.setUint16(58, 0x0104, true); // Version 1.04

  view.setUint32(60, 276, true); // Header size (from offset 60 to end of order table: 4+2+2+2+2+2+2+2+2+256 = 276)
  view.setUint16(64, songLength, true);
  view.setUint16(66, 0, true); // Restart pos
  view.setUint16(68, numChannels, true);
  view.setUint16(70, numPatterns, true);
  view.setUint16(72, numInstruments, true);
  view.setUint16(74, 1, true); // Flags: linear frequency table
  view.setUint16(76, song.global.tpl || 6, true); // Default speed
  view.setUint16(78, song.global.bpm || 125, true); // Default tempo

  // Order table (256 bytes)
  for (let i = 0; i < 256; i++) {
    out[80 + i] = i < songLength ? orderList[i] : 0;
  }

  // 2. Patterns
  let curOffset = headerSize;
  for (let p = 0; p < numPatterns; p++) {
    const pat = packedPatterns[p];
    view.setUint32(curOffset, 9, true); // Pattern header length
    out[curOffset + 4] = 0; // Packing type
    view.setUint16(curOffset + 5, pat.numRows, true);
    view.setUint16(curOffset + 7, pat.data.length, true);
    out.set(pat.data, curOffset + 9);
    curOffset += 9 + pat.data.length;
  }

  // 3. Instruments
  for (let i = 0; i < numInstruments; i++) {
    const ib = instBlocks[i];
    if (ib.hasSamples) {
      view.setUint32(curOffset, 263, true); // Inst header size
      out.set(encoder.encode(ib.name.substring(0, 22)), curOffset + 4);
      out[curOffset + 26] = 0; // Inst type
      view.setUint16(curOffset + 27, 1, true); // 1 sample
      view.setUint32(curOffset + 29, 40, true); // Sample header size

      // Keymap: 96 bytes all pointing to sample 0
      for (let k = 0; k < 96; k++) {
        out[curOffset + 33 + k] = 0;
      }

      // Sample header (40 bytes at curOffset + 263)
      const s = ib.sample;
      const shOff = curOffset + 263;
      view.setUint32(shOff, s.lengthBytes, true);
      view.setUint32(shOff + 4, s.loopStartBytes, true);
      view.setUint32(shOff + 8, s.loopLengthBytes, true);
      out[shOff + 12] = s.volume;
      out[shOff + 13] = s.finetune & 0xFF;
      out[shOff + 14] = s.type;
      out[shOff + 15] = s.panning;
      out[shOff + 16] = s.relativeNote & 0xFF;
      out.set(encoder.encode(s.name.substring(0, 22)), shOff + 18);

      // Sample audio data (delta-encoded)
      out.set(s.deltaData, shOff + 40);
      curOffset += 263 + 40 + s.deltaData.length;
    } else {
      view.setUint32(curOffset, 29, true); // Header size for empty instrument
      out.set(encoder.encode(ib.name.substring(0, 22)), curOffset + 4);
      out[curOffset + 26] = 0;
      view.setUint16(curOffset + 27, 0, true); // 0 samples
      curOffset += 29;
    }
  }

  return out;
}
