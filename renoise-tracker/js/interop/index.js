// Universal Tracker Module Importer & Exporter
// Supports: .xrns (Renoise), .mod (ProTracker/Amiga), .xm (FastTracker II), .s3m (Scream Tracker 3)

import { readXrns } from '../reader.js';
import { writeXrns } from '../writer.js';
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
      return writeMod(song);
    case 's3m':
      return writeS3m(song);
    case 'xm':
      return writeXm(song);
    default:
      throw new Error(`Unsupported export format: ${format}`);
  }
}

export async function importModule(uint8Array, fileName = '') {
  const buf = uint8Array;

  // 1. Check Renoise XRNS (ZIP archive containing Song.xml)
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4B && buf[2] === 0x03 && buf[3] === 0x04) {
    return await readXrns(buf);
  }

  // 2. Check FastTracker II XM
  if (isXmFormat(buf) || fileName.toLowerCase().endsWith('.xm')) {
    return parseXm(buf);
  }

  // 3. Check Scream Tracker 3 S3M
  if (isS3mFormat(buf) || fileName.toLowerCase().endsWith('.s3m')) {
    return parseS3m(buf);
  }

  // 4. Check Impulse Tracker IT
  if (isItFormat(buf) || fileName.toLowerCase().endsWith('.it')) {
    return parseIt(buf);
  }

  // 5. Check ProTracker MOD
  if (isModFormat(buf) || fileName.toLowerCase().endsWith('.mod')) {
    return parseMod(buf);
  }

  // 6. Check Super Nintendo SPC
  if (isSpcFormat(buf) || fileName.toLowerCase().endsWith('.spc')) {
    return parseSpc(buf);
  }

  // Fallback: try Renoise reader, then XM, then MOD
  try {
    return await readXrns(buf);
  } catch (e1) {
    try {
      return parseXm(buf);
    } catch (e2) {
      return parseMod(buf);
    }
  }
}
