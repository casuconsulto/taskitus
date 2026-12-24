// Universal Tracker Module Importer & Exporter
// Supports: .xrns (Renoise), .mod (ProTracker/Amiga), .xm (FastTracker II), .s3m (Scream Tracker 3)

import { readXrns } from '../reader.js';
import { writeXrns, flattenForExport } from '../writer.js';
import { isModFormat, parseMod, writeMod } from './mod.js';
import { isXmFormat, parseXm, writeXm } from './xm.js';
import { isS3mFormat, parseS3m, writeS3m } from './s3m.js';
import { isItFormat, parseIt } from './it.js';
import { isSpcFormat, parseSpc } from './spc.js';
import {
  EFFECT_DEFINITIONS,
  resolveEffect,
  isEffectSupportedByFormat,
  translateImportEffect,
  translateItVolumeColumn,
  validateSongForExport,
  getExportCompatibilityMatrix
} from './effects.js';

export {
  writeXrns,
  writeMod,
  writeXm,
  writeS3m,
  isItFormat,
  parseIt,
  isSpcFormat,
  parseSpc,
  EFFECT_DEFINITIONS,
  resolveEffect,
  isEffectSupportedByFormat,
  translateImportEffect,
  translateItVolumeColumn,
  validateSongForExport,
  getExportCompatibilityMatrix
};

export async function exportModule(song, format = 'xrns') {
  const fmt = format.toLowerCase();
  const validation = validateSongForExport(song, fmt);
  if (!validation.valid) {
    throw new Error(`Cannot export to ${fmt.toUpperCase()}:\n• ${validation.reasons.join('\n• ')}`);
  }

  switch (fmt) {
    case 'xrns':
      return await writeXrns(song);
    case 'mod':
      return writeMod(flattenForExport(song));
    case 's3m':
      return writeS3m(flattenForExport(song));
    case 'xm':
      return writeXm(flattenForExport(song));
    default:
      throw new Error(`Unsupported export format: ${format}`);
  }
}

// User-facing load error: always names the file, never leaks
// a raw engine exception ("Offset is outside the bounds of
// the DataView" told oz nothing — not even which song, and
// the old alert mislabeled every format as .xrns).
export function formatLoadError(err, fileName = '') {
  const name = fileName || 'song file';
  const msg = (err && err.message) || String(err || 'unknown error');
  if (/DataView|outside the bounds|out of bounds|Invalid typed array|byte length/i.test(msg)) {
    return `could not load "${name}": the file appears corrupt or truncated (a parser ran past its end)`;
  }
  return msg.includes(name) ? msg : `could not load "${name}": ${msg}`;
}

export async function importModule(uint8Array, fileName = '') {
  const buf = uint8Array instanceof Uint8Array ? uint8Array : new Uint8Array(uint8Array || []);
  const lower = (fileName || '').toLowerCase();
  try {
    if (buf.length === 0) throw new Error('file is empty');

    // Magic bytes win over the extension; a known extension
    // with the wrong magic is a corrupt/mislabeled file, not
    // a reason to try every parser and report garbage.
    const isZip = buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4B &&
      ((buf[2] === 0x03 && buf[3] === 0x04) || (buf[2] === 0x05 && buf[3] === 0x06));
    if (isZip) return await readXrns(buf);
    if (isXmFormat(buf)) return parseXm(buf);
    if (isS3mFormat(buf)) return parseS3m(buf);
    if (isItFormat(buf)) return parseIt(buf);
    if (isModFormat(buf)) return parseMod(buf);
    if (isSpcFormat(buf)) return parseSpc(buf);

    if (lower.endsWith('.xrns')) {
      throw new Error('not a valid .xrns file (missing ZIP archive header; corrupt or truncated)');
    }
    if (lower.endsWith('.xm')) return parseXm(buf); // throws named magic/truncation error
    if (lower.endsWith('.s3m')) return parseS3m(buf);
    if (lower.endsWith('.it')) return parseIt(buf);
    if (lower.endsWith('.mod')) return parseMod(buf);
    if (lower.endsWith('.spc')) return parseSpc(buf);
    throw new Error('unrecognized module format (expected .xrns, .xm, .s3m, .it, .mod or .spc)');
  } catch (err) {
    throw new Error(formatLoadError(err, fileName));
  }
}
