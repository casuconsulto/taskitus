// Impulse Tracker .IT loader for Renoise Song Model
// Supports IT 2.00 - 2.17 formats, 8-bit/16-bit uncompressed and IT compressed samples

import { Song, Track, Instrument, Sample, Pattern, PatternTrack, NoteColumn, EffectColumn, midiNoteToString } from '../model.js';
import { pcm8ToWav, pcm16ToWav } from './wav-helper.js';
import { translateImportEffect, translateItVolumeColumn } from './effects.js';

// IT note 60 is C-5 and C5Speed is the rate at that note, so
// every IT sample's base note is 60 (model default 48 played
// everything an octave sharp).
function itSample(name) {
  const sample = new Sample(name);
  sample.baseNote = 60;
  return sample;
}

export function isItFormat(buf) {
  if (buf.length < 4) return false;
  return buf[0] === 0x49 && buf[1] === 0x4D && buf[2] === 0x50 && buf[3] === 0x4D; // 'IMPM'
}

export function parseIt(uint8Array) {
  const buf = uint8Array instanceof Uint8Array ? uint8Array : new Uint8Array(uint8Array || []);
  if (buf.length < 0xC0) {
    throw new Error(`invalid IT file: truncated header (${buf.length} bytes)`);
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  if (!isItFormat(buf)) {
    throw new Error('Not a valid Impulse Tracker (.IT) file (missing IMPM magic).');
  }

  // 1. Header parsing
  let songName = '';
  for (let i = 4; i < 30; i++) {
    const ch = buf[i];
    if (ch === 0) break;
    songName += String.fromCharCode(ch);
  }
  songName = songName.trim();

  const ordNum = Math.min(256, view.getUint16(0x20, true));
  const insNum = Math.min(256, view.getUint16(0x22, true));
  const smpNum = Math.min(256, view.getUint16(0x24, true));
  const patNum = Math.min(256, view.getUint16(0x26, true));
  const cwtv = view.getUint16(0x28, true);
  const flags = view.getUint16(0x2C, true);
  const initialSpeed = buf[0x32] || 6;
  const initialTempo = buf[0x33] || 125;
  const useInstruments = (flags & 4) !== 0;

  const song = new Song();
  song.global.songName = songName || 'Impulse Tracker Module';
  song.global.artist = 'Impulse Tracker';
  song.global.bpm = initialTempo;
  song.global.speed = initialSpeed;
  song.global.tpl = initialSpeed;
  song.global.lpb = Math.max(1, Math.round(24 / initialSpeed));
  song.global.isTrackerTiming = true;
  song.global.sourceFormat = 'it';

  // 2. Orders list
  let orderOffset = 0xC0;
  const rawOrders = [];
  for (let i = 0; i < ordNum; i++) {
    const ord = buf[orderOffset + i];
    if (ord === 255) break; // 255 = End of song
    if (ord < 254) {
      rawOrders.push(ord);
    }
  }
  song.sequence = rawOrders.length > 0 ? rawOrders : [0];

  // 3. Offset tables
  const ptrBase = 0xC0 + ordNum;
  const insOffsets = [];
  for (let i = 0; i < insNum; i++) {
    const at = ptrBase + i * 4;
    insOffsets.push(at + 4 <= buf.length ? view.getUint32(at, true) : 0);
  }

  const smpBase = ptrBase + insNum * 4;
  const smpOffsets = [];
  for (let i = 0; i < smpNum; i++) {
    const at = smpBase + i * 4;
    smpOffsets.push(at + 4 <= buf.length ? view.getUint32(at, true) : 0);
  }

  const patBase = smpBase + smpNum * 4;
  const patOffsets = [];
  for (let i = 0; i < patNum; i++) {
    const at = patBase + i * 4;
    patOffsets.push(at + 4 <= buf.length ? view.getUint32(at, true) : 0);
  }

  // 4. Samples parsing
  const loadedSamples = []; // Array of Sample objects (0-indexed)
  for (let s = 0; s < smpNum; s++) {
    const sOffset = smpOffsets[s];
    if (!sOffset || sOffset + 0x4C > buf.length) {
      loadedSamples.push(itSample(`Sample ${String(s + 1).padStart(2, '0')}`));
      continue;
    }

    const sMagic = String.fromCharCode(buf[sOffset], buf[sOffset + 1], buf[sOffset + 2], buf[sOffset + 3]);
    if (sMagic !== 'IMPS') {
      loadedSamples.push(itSample(`Sample ${String(s + 1).padStart(2, '0')}`));
      continue;
    }

    let smpName = '';
    for (let i = 0x14; i < 0x2E; i++) {
      const ch = buf[sOffset + i];
      if (ch === 0) break;
      smpName += String.fromCharCode(ch);
    }
    smpName = smpName.trim() || `Sample ${String(s + 1).padStart(2, '0')}`;

    const sGlobalVol = Math.min(64, buf[sOffset + 0x11]) / 64.0;
    const sFlags = buf[sOffset + 0x12];
    const defaultVol = Math.min(64, buf[sOffset + 0x13]) / 64.0;
    const sCvt = buf[sOffset + 0x2E];
    const sDefaultPan = buf[sOffset + 0x2F];
    const smpLen = Math.min(view.getUint32(sOffset + 0x30, true),
      Math.max(0, buf.length)); // allocation guard; reads clamp below
    const loopStart = view.getUint32(sOffset + 0x34, true);
    const loopEnd = view.getUint32(sOffset + 0x38, true);
    const c5Speed = view.getUint32(sOffset + 0x3C, true) || 8363;
    const dataPtr = view.getUint32(sOffset + 0x48, true);

    const hasSample = (sFlags & 1) !== 0 && smpLen > 0 && dataPtr > 0 && dataPtr < buf.length;
    const is16Bit = (sFlags & 2) !== 0;
    const isCompressed = (sFlags & 8) !== 0;
    const loopOn = (sFlags & 16) !== 0;
    const pingPong = (sFlags & 64) !== 0;

    const sample = itSample(smpName);
    sample.volume = Math.max(0, Math.min(1, defaultVol * sGlobalVol));
    sample.sampleRate = c5Speed;
    // sample default pan: bit 7 set = use bits 0-6 (0-64).
    // (instrument DfP is the opposite sense; not applied —
    // a shared sample can't carry per-instrument pan.)
    if (sDefaultPan & 0x80) {
      sample.panning = Math.min(64, sDefaultPan & 0x7F) / 64.0;
    }

    if (loopOn && loopEnd > loopStart) {
      sample.loopMode = pingPong ? 'PingPong' : 'Forward';
      sample.loopStart = loopStart;
      sample.loopEnd = loopEnd;
    } else {
      sample.loopMode = 'Off';
    }

    if (hasSample) {
      try {
        let pcmData;
        if (isCompressed) {
          // IT215 double-delta is marked per sample by convert
          // flag bit 0x04, not by cwtv: a 2.17-written file
          // (spooky cavern) still holds IT214 single-delta
          // samples with cvt=1.
          const doubleDelta = (sCvt & 4) !== 0;
          pcmData = is16Bit
            ? decompress16(buf, dataPtr, smpLen, doubleDelta)
            : decompress8(buf, dataPtr, smpLen, doubleDelta);
        } else {
          // Uncompressed sample data
          const isDelta = (sCvt & 4) !== 0;
          const isSigned = (sCvt & 1) !== 0;
          if (is16Bit) {
            pcmData = new Int16Array(smpLen);
            let d = 0;
            for (let i = 0; i < smpLen; i++) {
              const byteOffset = dataPtr + i * 2;
              if (byteOffset + 1 >= buf.length) break;
              let val = view.getInt16(byteOffset, true);
              if (!isSigned) val = (val - 32768) | 0;
              if (isDelta) {
                d = (d + val) | 0;
                pcmData[i] = d;
              } else {
                pcmData[i] = val;
              }
            }
          } else {
            pcmData = new Int8Array(smpLen);
            let d = 0;
            for (let i = 0; i < smpLen; i++) {
              const byteOffset = dataPtr + i;
              if (byteOffset >= buf.length) break;
              let val = buf[byteOffset];
              if (!isSigned) val = (val - 128) | 0;
              else val = (val << 24) >> 24; // sign extend
              if (isDelta) {
                d = (d + val) | 0;
                pcmData[i] = d;
              } else {
                pcmData[i] = val;
              }
            }
          }
        }

        const wavBytes = is16Bit ? pcm16ToWav(pcmData, c5Speed) : pcm8ToWav(pcmData, c5Speed);
        sample.data = wavBytes;
        sample.audioData = wavBytes;
      } catch (err) {
        console.warn(`Failed to decode IT sample ${s + 1} (${smpName}):`, err.message);
      }
    }

    loadedSamples.push(sample);
  }

  // 5. Instruments parsing
  if (useInstruments && insNum > 0) {
    for (let i = 0; i < insNum; i++) {
      const iOffset = insOffsets[i];
      if (!iOffset || iOffset >= buf.length - 0x40) {
        const inst = new Instrument(`Instrument ${String(i + 1).padStart(2, '0')}`);
        inst.addSample(itSample(`Sample ${String(i + 1).padStart(2, '0')}`));
        song.instruments.push(inst);
        continue;
      }

      let instName = '';
      for (let k = 0x20; k < 0x3A; k++) {
        const ch = buf[iOffset + k];
        if (ch === 0) break;
        instName += String.fromCharCode(ch);
      }
      instName = instName.trim() || `Instrument ${String(i + 1).padStart(2, '0')}`;
      const inst = new Instrument(instName);

      // Note-sample keyboard map at +0x40: 120 (note, sample)
      // pairs. only the primary sample is carried (multi-sample
      // splits deferred); a transposed mapping at C-5 folds
      // into baseNote so pitch stays right for that sample.
      let targetSampleIdx = 0;
      let baseNote = 60;
      if (iOffset + 0x40 + 120 * 2 <= buf.length) {
        const mapAt = (key) => ({
          note: buf[iOffset + 0x40 + key * 2],
          smpId: buf[iOffset + 0x40 + key * 2 + 1],
        });
        let key = 60;
        let entry = mapAt(key);
        if (!(entry.smpId > 0 && entry.smpId <= loadedSamples.length)) {
          entry = null;
          for (let n = 0; n < 120; n++) {
            const e = mapAt(n);
            if (e.smpId > 0 && e.smpId <= loadedSamples.length) {
              key = n;
              entry = e;
              break;
            }
          }
        }
        if (entry) {
          targetSampleIdx = entry.smpId;
          if (entry.note <= 119) baseNote = key - entry.note + 60;
        }
      }

      if (targetSampleIdx > 0 && targetSampleIdx <= loadedSamples.length) {
        let samp = loadedSamples[targetSampleIdx - 1];
        if (samp.baseNote !== baseNote) {
          // don't mutate a sample another instrument may share
          samp = Object.assign(Object.create(Object.getPrototypeOf(samp)), samp);
          samp.baseNote = baseNote;
        }
        inst.addSample(samp);
      } else if (loadedSamples.length > i) {
        inst.addSample(loadedSamples[i]);
      } else if (loadedSamples.length > 0) {
        inst.addSample(loadedSamples[0]);
      } else {
        inst.addSample(itSample('Empty'));
      }

      song.instruments.push(inst);
    }
  } else {
    // Classic 1:1 instrument-to-sample mode
    if (loadedSamples.length === 0) {
      const inst = new Instrument('Default');
      inst.addSample(itSample('Default'));
      song.instruments.push(inst);
    } else {
      loadedSamples.forEach((samp, idx) => {
        const inst = new Instrument(samp.name || `Instrument ${String(idx + 1).padStart(2, '0')}`);
        inst.addSample(samp);
        song.instruments.push(inst);
      });
    }
  }

  // 6. Pattern decoding
  // First pass: determine max channels used across all patterns
  let maxChannelUsed = 3; // Minimum 4 channels
  const decodedPatterns = [];

  for (let p = 0; p < patNum; p++) {
    const pOffset = patOffsets[p];
    if (!pOffset || pOffset >= buf.length - 8) {
      decodedPatterns.push({ rows: 64, rowsData: [] });
      continue;
    }

    const packLen = view.getUint16(pOffset, true);
    const numRows = Math.min(1024, view.getUint16(pOffset + 2, true) || 64);
    let pos = pOffset + 8;
    const patEnd = Math.min(buf.length, pOffset + 8 + packLen);

    const channelMasks = new Uint8Array(64);
    const lastNote = new Uint8Array(64);
    const lastInst = new Uint8Array(64);
    const lastVol = new Uint8Array(64);
    const lastCmd = new Uint8Array(64);
    const lastVal = new Uint8Array(64);

    const rowsData = [];
    for (let r = 0; r < numRows; r++) {
      const rowEvents = {};
      while (pos < patEnd) {
        const chVar = buf[pos++];
        if (chVar === 0) break; // Row ended

        const ch = (chVar - 1) & 63;
        if (ch > maxChannelUsed) maxChannelUsed = ch;

        let mask = channelMasks[ch];
        if (chVar & 128) {
          mask = buf[pos++];
          channelMasks[ch] = mask;
        }

        let note = null, inst = null, vol = null, cmd = null, val = null;
        if (mask & 1) { note = buf[pos++]; lastNote[ch] = note; }
        if (mask & 2) { inst = buf[pos++]; lastInst[ch] = inst; }
        if (mask & 4) { vol = buf[pos++]; lastVol[ch] = vol; }
        if (mask & 8) { cmd = buf[pos++]; val = buf[pos++]; lastCmd[ch] = cmd; lastVal[ch] = val; }

        if (mask & 16) note = lastNote[ch];
        if (mask & 32) inst = lastInst[ch];
        if (mask & 64) vol = lastVol[ch];
        if (mask & 128) { cmd = lastCmd[ch]; val = lastVal[ch]; }

        rowEvents[ch] = { note, inst, vol, cmd, val };
      }
      rowsData.push(rowEvents);
    }
    decodedPatterns.push({ rows: numRows, rowsData });
  }

  // Create sequencer tracks based on max channels used (up to 64)
  const numTracks = Math.min(64, maxChannelUsed + 1);
  for (let c = 0; c < numTracks; c++) {
    const trk = new Track(`Channel ${String(c + 1).padStart(2, '0')}`, 'SequencerTrack');
    // initial channel panning (0x40, 0-64; 100=surround,
    // 128+=disabled) and volume (0x80, 0-64)
    const chPan = buf[0x40 + c];
    if (chPan !== undefined && chPan <= 64) {
      trk.panning = chPan / 64.0;
    }
    const chVol = buf[0x80 + c];
    if (chVol !== undefined && chVol <= 64) {
      trk.volume = chVol / 64.0;
    }
    song.tracks.push(trk);
  }
  song.tracks.push(new Track('Master', 'SequencerMasterTrack'));

  // Build pattern model instances. lastVibSpeed tracks each
  // channel's H/U speed nibble in pattern order for volume-
  // column h (vibrato depth, no speed of its own).
  const lastVibSpeed = new Uint8Array(64);
  song.patterns = [];
  decodedPatterns.forEach((pData, pIdx) => {
    const pat = new Pattern(pData.rows);
    song.tracks.forEach((track, tIdx) => {
      const pTrack = new PatternTrack();
      pTrack.numberOfLines = pData.rows;
      if (track.type === 'SequencerTrack') {
        const ch = tIdx;
        for (let r = 0; r < pData.rows; r++) {
          const ev = pData.rowsData[r] ? pData.rowsData[r][ch] : null;
          if (ev && (ev.note !== null || ev.inst !== null || ev.vol !== null || ev.cmd !== null)) {
            const line = { noteColumns: [], effectColumns: [] };
            const nc = new NoteColumn();

            // IT Note: 0..119 (C-0 = 0, C-5 = 60), 253 fade,
            // 254 cut, 255 off. fade has no envelope to release
            // here, so it cuts like 254.
            if (ev.note !== null && ev.note !== undefined) {
              if (ev.note >= 253) {
                nc.note = 'OFF';
              } else if (ev.note <= 119) {
                nc.note = midiNoteToString(ev.note);
              }
            }

            if (ev.inst !== null && ev.inst !== undefined && ev.inst > 0) {
              nc.instrument = String(ev.inst - 1).padStart(2, '0');
            }

            line.noteColumns.push(nc);

            // Effect column first (H/U speed feeds vol-column h);
            // unimplemented commands drop, never become 00 arp.
            if (ev.cmd !== null && ev.cmd !== undefined && ev.cmd > 0) {
              const param = ev.val || 0;
              if ((ev.cmd === 8 || ev.cmd === 21) && (param >> 4) !== 0) {
                lastVibSpeed[ch] = param >> 4;
              }
              const trans = translateImportEffect('it', ev.cmd, param);
              if (trans) {
                line.effectColumns.push(new EffectColumn(trans.number, trans.value));
              }
            }

            // Volume column: volume/pan land on the note column,
            // specials become a second effect column.
            if (ev.vol !== null && ev.vol !== undefined) {
              const vc = translateItVolumeColumn(ev.vol, lastVibSpeed[ch]);
              if (vc.volume) nc.volume = vc.volume;
              if (vc.panning) nc.panning = vc.panning;
              if (vc.effect) {
                line.effectColumns.push(
                  new EffectColumn(vc.effect.number, vc.effect.value));
              }
            }

            pTrack.lines[r] = line;
          }
        }
      }
      pat.tracks.push(pTrack);
    });
    song.patterns.push(pat);
  });

  return song;
}

// IT compressed sample decompressor (IT214 single-delta /
// IT215 double-delta, selected per sample by convert flag
// bit 0x04 at the call site). blocks of at most 0x8000
// (8-bit) / 0x4000 (16-bit) samples, each starting at width
// 9 / 17 with running values reset. a token is either a
// width change or a signed delta:
//   width 1-6:        v == top bit alone, then 3 (8-bit) /
//                     4 (16-bit) selector bits
//   width 7..start-1: v in top-4..top+3 (8-bit) or
//                     top-8..top+7 (16-bit) ONLY — values
//                     above that range are negative deltas,
//                     not width changes (unbounded, they
//                     decoded as nyquist garbage)
//   width == start:   top bit set, new width = low bits + 1
// selector widths skip the current width (never stay).
function decompressIt(buf, dataPtr, destLen, doubleDelta, is16Bit) {
  const startWidth = is16Bit ? 17 : 9;
  const selectorBits = is16Bit ? 4 : 3;
  const borderSpan = is16Bit ? 16 : 8;
  const dest = is16Bit ? new Int16Array(destLen) : new Int8Array(destLen);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let srcPos = dataPtr;
  let destPos = 0;

  while (destPos < destLen && srcPos < buf.length - 2) {
    const blockCompressedSize = view.getUint16(srcPos, true);
    srcPos += 2;
    const blockEnd = Math.min(buf.length, srcPos + blockCompressedSize);

    let bitBuf = 0;
    let bitCount = 0;
    function readBits(n) {
      while (bitCount < n && srcPos < blockEnd) {
        bitBuf += buf[srcPos++] * Math.pow(2, bitCount);
        bitCount += 8;
      }
      const val = Math.floor(bitBuf % Math.pow(2, n));
      bitBuf = Math.floor(bitBuf / Math.pow(2, n));
      bitCount -= n;
      return val;
    }

    let bitwidth = startWidth;
    let v1 = 0, v2 = 0;
    const blkSamples = Math.min(is16Bit ? 0x4000 : 0x8000, destLen - destPos);
    let sCount = 0;

    while (sCount < blkSamples && destPos < destLen && (srcPos < blockEnd || bitCount > 0)) {
      const v = readBits(bitwidth);
      let isWidth = false;

      if (bitwidth <= 6) {
        if (v === (1 << (bitwidth - 1))) {
          const w = readBits(selectorBits) + 1;
          bitwidth = (w < bitwidth) ? w : w + 1;
          isWidth = true;
        }
      } else if (bitwidth < startWidth) {
        const border = ((is16Bit ? 0xFFFF : 0xFF) >> (startWidth - bitwidth))
          - borderSpan / 2;
        if (v > border && v <= border + borderSpan) {
          const w = v - border;
          bitwidth = (w < bitwidth) ? w : w + 1;
          isWidth = true;
        }
      } else if (v & (1 << (startWidth - 1))) {
        const w = (v & ((1 << (startWidth - 1)) - 1)) + 1;
        if (w > startWidth) break; // damaged block
        bitwidth = w;
        isWidth = true;
      }

      if (isWidth) continue;

      const shift = 32 - bitwidth;
      const sample = (v << shift) >> shift;
      v1 = (v1 + sample) | 0;
      v2 = (v2 + v1) | 0;
      dest[destPos++] = doubleDelta ? v2 : v1;
      sCount++;
    }
    srcPos = blockEnd;
  }
  return dest;
}

function decompress8(buf, dataPtr, destLen, doubleDelta) {
  return decompressIt(buf, dataPtr, destLen, doubleDelta, false);
}

function decompress16(buf, dataPtr, destLen, doubleDelta) {
  return decompressIt(buf, dataPtr, destLen, doubleDelta, true);
}
