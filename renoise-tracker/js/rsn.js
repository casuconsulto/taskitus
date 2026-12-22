// rsn.js — browser .rsn set support (oz, dec 21 2026:
// "decoder seems like a sensible thing to have", reversing the
// nov 28 build-time-only decision; people should be able to
// drop in their own .rsn sets).
//
// .rsn = rar archive of .spc tracks (one game set; snesmusic
// sets are rar version 3, traditionally solid-packed because
// spc snapshots share most of their 64kb). decoding happens
// in a lazy-loaded web worker running a wasm build of
// rardecode (bsd-2-clause, independent rar reader — not rarlab
// unrar, not 7-zip, not libarchive: libarchive cannot extract
// solid rar4, which is the actual .rsn shape). full license
// audit + provenance: docs/rsn-decoder.md.
//
// nothing here uploads anything: tracks live in memory as
// item.bytes and play through the existing spc load path.
// this module is dynamic-imported only when an .rsn/.rar is
// opened or dropped, so the decoder costs everyone else zero.

import { isSpcBytes, parseSpcMetadata }
  from './engines/spc-core.js?v=wave-center-1';

export const RSN_CAPS = {
  maxArchiveBytes: 64 * 1024 * 1024,
  maxEntries: 2000,
  maxEntryBytes: 1024 * 1024, // an .spc is ~66kb + xid6
  maxTotalBytes: 64 * 1024 * 1024,
  maxDictBytes: 64 * 1024 * 1024,
  maxRatio: 100, // solid spc sets run ~10x; 100x is a bomb
};

export class RsnError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RsnError';
    this.code = code;
  }
}

const fail = (code, message) => { throw new RsnError(code, message); };

export function isRarBytes(bytes) {
  return !!bytes && bytes.length >= 7 &&
    bytes[0] === 0x52 && bytes[1] === 0x61 && bytes[2] === 0x72 &&
    bytes[3] === 0x21 && bytes[4] === 0x1a && bytes[5] === 0x07 &&
    (bytes[6] === 0x00 || bytes[6] === 0x01);
}

const u16le = (b, o) => b[o] | (b[o + 1] << 8);
const u32le = (b, o) =>
  (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

// header pre-scan: version, solid/encrypted flags, entry
// names + declared sizes, caps — before the wasm decoder is
// even fetched, so hostile or wrong files get a named error
// for free. the decoder re-enforces caps on actual bytes.
export function inspectRsn(bytes, caps = RSN_CAPS) {
  if (!bytes || bytes.length === 0) {
    fail('empty', 'this .rsn file is empty');
  }
  if (bytes.length > caps.maxArchiveBytes) {
    fail('archive-too-large',
      'this .rsn file is larger than the trackist archive cap');
  }
  if (!isRarBytes(bytes)) {
    fail('not-rar',
      'this file is not a rar archive, so it is not an .rsn set');
  }
  const info = bytes[6] === 0x01
    ? inspectRar5(bytes) : inspectRar4(bytes);
  if (info.encrypted) {
    fail('password',
      'this .rsn set is password-protected; trackist cannot ' +
      'open password-protected sets');
  }
  if (info.entries.length > caps.maxEntries) {
    fail('too-many-entries',
      'this .rsn set has more entries than the trackist cap');
  }
  let total = 0;
  for (const e of info.entries) {
    if (/\.spc$/i.test(e.name) && e.declaredSize > caps.maxEntryBytes) {
      fail('entry-too-large',
        'a track in this .rsn set declares a size over the ' +
        'trackist per-track cap');
    }
    total += e.declaredSize;
    if (total > caps.maxTotalBytes) {
      fail('total-too-large',
        'this .rsn set declares a decompressed size over the ' +
        'trackist total cap');
    }
  }
  if (total > 0 && total / bytes.length > caps.maxRatio) {
    fail('ratio',
      'this .rsn set declares an implausible compression ' +
      'ratio; refusing it as a possible archive bomb');
  }
  info.declaredTotal = total;
  return info;
}

function inspectRar4(bytes) {
  const info = { version: 4, solid: false, encrypted: false, entries: [] };
  let off = 7;
  while (off + 7 <= bytes.length) {
    const type = bytes[off + 2];
    const flags = u16le(bytes, off + 3);
    const headSize = u16le(bytes, off + 5);
    if (headSize < 7 || off + headSize > bytes.length) {
      fail('corrupt',
        'this .rsn set has a damaged header; it may be truncated');
    }
    const addSize = (flags & 0x8000) && headSize >= 11
      ? u32le(bytes, off + 7) : 0;
    if (type === 0x73) { // main header
      info.solid = !!(flags & 0x0008);
      if (flags & 0x0080) info.encrypted = true;
      if (flags & 0x0001) {
        fail('multi-volume',
          'this .rsn set is one volume of a multi-volume ' +
          'archive; trackist opens single-file sets only');
      }
    } else if (type === 0x74) { // file header
      if (headSize < 32) {
        fail('corrupt', 'this .rsn set has a damaged file header');
      }
      const packSize = u32le(bytes, off + 7);
      let unpSize = u32le(bytes, off + 11);
      const method = bytes[off + 25];
      const nameSize = u16le(bytes, off + 26);
      const large = !!(flags & 0x0100);
      if (large && headSize >= 40) {
        unpSize += u32le(bytes, off + 36) * 0x100000000;
      }
      const nameOff = off + 32 + (large ? 8 : 0);
      if (nameOff + nameSize > off + headSize) {
        fail('corrupt', 'this .rsn set has a damaged file name');
      }
      let name = '';
      for (let i = 0; i < nameSize; i++) {
        const c = bytes[nameOff + i];
        if (c === 0) break; // unicode-encoded tail follows
        name += String.fromCharCode(c);
      }
      if (off + headSize + packSize > bytes.length) {
        fail('corrupt',
          'this .rsn set is truncated inside a track');
      }
      if (flags & 0x0004) info.encrypted = true;
      const isDir = (flags & 0xe000) === 0xe000;
      if (!isDir) {
        info.entries.push({
          name: name.replace(/\\/g, '/'),
          declaredSize: unpSize, method,
          solid: !!(flags & 0x0010),
        });
      }
      off += headSize + packSize +
        (large ? u32le(bytes, off + 32) * 0x100000000 : 0);
      continue;
    } else if (type === 0x7b) { // end of archive
      return info;
    }
    off += headSize + addSize;
  }
  if (info.entries.length === 0 && off >= bytes.length) {
    // signature + main header only, or truncated before any file
    if (bytes.length <= 20) return info; // empty set, named later
    fail('corrupt',
      'this .rsn set ends before any track header; it may be truncated');
  }
  return info;
}

function inspectRar5(bytes) {
  const info = { version: 5, solid: false, encrypted: false, entries: [] };
  let off = 8;
  const vint = (pos, end) => {
    let value = 0, shift = 0, p = pos;
    while (p < end && shift < 63) {
      const b = bytes[p++];
      value += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) return [value, p];
      shift += 7;
    }
    fail('corrupt', 'this .rsn set has a damaged header field');
  };
  while (off + 5 <= bytes.length) {
    let p = off + 4; // header crc32
    const [headSize, afterSize] = vint(p, bytes.length);
    p = afterSize;
    const headEnd = p + headSize;
    if (headSize < 2 || headEnd > bytes.length) {
      fail('corrupt',
        'this .rsn set has a damaged header; it may be truncated');
    }
    let type, flags, dataSize = 0;
    [type, p] = vint(p, headEnd);
    [flags, p] = vint(p, headEnd);
    if (flags & 0x0001) [, p] = vint(p, headEnd); // extra size
    if (flags & 0x0002) [dataSize, p] = vint(p, headEnd);
    if (type === 1) { // main header
      let archiveFlags;
      [archiveFlags, p] = vint(p, headEnd);
      info.solid = !!(archiveFlags & 0x0004);
      if (archiveFlags & 0x0001) {
        fail('multi-volume',
          'this .rsn set is one volume of a multi-volume ' +
          'archive; trackist opens single-file sets only');
      }
    } else if (type === 4) { // archive encryption header
      info.encrypted = true;
    } else if (type === 2) { // file header
      let fileFlags, unpSize, compInfo, nameLen;
      [fileFlags, p] = vint(p, headEnd);
      [unpSize, p] = vint(p, headEnd);
      [, p] = vint(p, headEnd); // attributes
      if (fileFlags & 0x0002) p += 4; // mtime
      if (fileFlags & 0x0004) p += 4; // data crc
      [compInfo, p] = vint(p, headEnd);
      [, p] = vint(p, headEnd); // host os
      [nameLen, p] = vint(p, headEnd);
      if (p + nameLen > headEnd) {
        fail('corrupt', 'this .rsn set has a damaged file name');
      }
      const name = new TextDecoder().decode(
        bytes.subarray(p, p + nameLen));
      p += nameLen;
      // extra records: type 0x01 = file encryption
      while (p < headEnd) {
        let recSize, recType;
        [recSize, p] = vint(p, headEnd);
        const recEnd = p + recSize;
        if (recSize < 1 || recEnd > headEnd) break;
        [recType, p] = vint(p, recEnd);
        if (recType === 0x01) info.encrypted = true;
        p = recEnd;
      }
      if (!(fileFlags & 0x0001)) { // not a directory
        info.entries.push({
          name, declaredSize: unpSize,
          method: (compInfo >> 7) & 0x7,
          solid: !!(compInfo & 0x40),
        });
      }
    } else if (type === 5) { // end header
      return info;
    }
    if (headEnd + dataSize > bytes.length) {
      fail('corrupt', 'this .rsn set is truncated inside a track');
    }
    off = headEnd + dataSize;
  }
  return info;
}

function setIdFor(fileName, entries) {
  let h = 2166136261;
  const s = `${fileName}|${entries.map((e) => e.name).join('|')}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `rsn-${(h >>> 0).toString(36)}`;
}

// decoded entries -> library-shaped track items grouped under
// one container (js/library-groups.js containerId/containerTitle
// hierarchy). invalid .spc payloads are named as skipped, never
// queued as fake tracks.
export function buildRsnSet(decoded, fileName) {
  const base = String(fileName || 'set.rsn')
    .replace(/\.(rsn|rar)$/i, '');
  const skipped = [...(decoded.skipped || [])];
  const valid = [];
  for (const entry of decoded.entries || []) {
    const data = entry.data instanceof Uint8Array
      ? entry.data : new Uint8Array(entry.data);
    if (!isSpcBytes(data)) {
      skipped.push(`${entry.name} (not a valid .spc)`);
      continue;
    }
    valid.push({ entry, data, meta: parseSpcMetadata(data) });
  }
  if (!valid.length) {
    fail('no-spc-tracks',
      `"${fileName}" contains no playable .spc tracks` +
      (skipped.length ? ` (skipped: ${skipped.join(', ')})` : ''));
  }
  const game = (valid.find((v) => v.meta.game) || {}).meta?.game || '';
  const containerTitle = game || base;
  const setId = setIdFor(fileName, valid.map((v) => v.entry));
  const tracks = valid.map(({ entry, data, meta }, i) => {
    const name = entry.name.split('/').pop();
    return {
      id: `${setId}:${i}`,
      source: 'rsn',
      format: 'spc',
      name,
      title: meta.title || name.replace(/\.spc$/i, ''),
      game: meta.game || containerTitle,
      artist: meta.artist || '',
      size: data.length,
      path: `rsn://${setId}/${i}`,
      containerId: setId,
      containerTitle,
      subsongIndex: i,
      bytes: data,
    };
  });
  return { setId, containerTitle, fileName, tracks, skipped };
}

let workerSeq = 0;
function decodeInWorker(bytes, caps) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL('./rsn-worker.js?v=wave-center-1', import.meta.url));
    const id = ++workerSeq;
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new RsnError('timeout',
        'decoding this .rsn set took too long; it may be ' +
        'damaged or hostile'));
    }, 30000);
    worker.onmessage = (e) => {
      if (!e.data || e.data.id !== id) return;
      clearTimeout(timer);
      worker.terminate(); // frees wasm memory, kills hangs
      if (e.data.ok) resolve(e.data.result);
      else reject(new RsnError(
        e.data.error?.code || 'corrupt',
        e.data.error?.message ||
          'this .rsn set could not be decoded'));
    };
    worker.onerror = () => {
      clearTimeout(timer);
      worker.terminate();
      reject(new RsnError('decoder-load',
        'the .rsn decoder could not start in this browser'));
    };
    const copy = bytes.slice();
    worker.postMessage(
      { id, bytes: copy.buffer, caps }, [copy.buffer]);
  });
}

// full path: pre-scan (caps/named errors, no decoder fetch),
// then worker decode (caps re-enforced on actual bytes), then
// set/track items. `decode` is injectable for node tests.
export async function decodeRsnSet(bytes, fileName, opts = {}) {
  const caps = { ...RSN_CAPS, ...(opts.caps || {}) };
  const info = inspectRsn(bytes, caps);
  if (!info.entries.some((e) => /\.spc$/i.test(e.name))) {
    fail('no-spc-tracks',
      `"${fileName}" contains no .spc tracks` +
      (info.entries.length
        ? ` (found: ${info.entries.map((e) => e.name).join(', ')})`
        : ''));
  }
  const decode = opts.decode || decodeInWorker;
  const result = await decode(bytes, caps);
  if (!result || result.ok !== true) {
    const err = (result && result.error) || {};
    fail(err.code || 'corrupt',
      err.message || 'this .rsn set could not be decoded');
  }
  const set = buildRsnSet(result, fileName);
  set.version = info.version;
  set.solid = info.solid ||
    info.entries.some((e) => e.solid);
  return set;
}
