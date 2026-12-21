// Pure JS ZIP reader & writer for Node.js and modern browsers
// Zero external dependencies.

// Precomputed CRC32 table
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = ((c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1));
  }
  crcTable[i] = c >>> 0;
}

export function crc32(uint8Array) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < uint8Array.length; i++) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ uint8Array[i]) & 0xFF];
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

// In Node.js, we use node:zlib
let nodeZlib = null;
if (typeof process !== 'undefined' && process.versions && process.versions.node) {
  try {
    const req = typeof require !== 'undefined' ? require : (await import('module')).createRequire(import.meta.url);
    nodeZlib = req('zlib');
  } catch (e) {
    // Will import dynamically if needed
  }
}

export async function inflateRaw(data) {
  if (nodeZlib) {
    return nodeZlib.inflateRawSync(data);
  }
  // Browser DecompressionStream
  if (typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(data);
    writer.close();
    const chunks = [];
    const reader = ds.readable.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
    const result = new Uint8Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      result.set(c, offset);
      offset += c.length;
    }
    return result;
  }
  throw new Error('No deflate decompressor available in this environment');
}

export async function deflateRaw(data) {
  if (nodeZlib) {
    return nodeZlib.deflateRawSync(data);
  }
  // Browser CompressionStream
  if (typeof CompressionStream !== 'undefined') {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    writer.write(data);
    writer.close();
    const chunks = [];
    const reader = cs.readable.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
    const result = new Uint8Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      result.set(c, offset);
      offset += c.length;
    }
    return result;
  }
  throw new Error('No deflate compressor available in this environment');
}

// Guarded ZIP reader: every offset/length from the archive is
// validated before use, so a truncated/corrupt container yields
// a named error (entry + part) instead of a raw DataView
// RangeError. Options:
//   recoverable(name) -> bool: entry-level corruption in such
//     entries is collected into `errors` and the entry skipped
//     (e.g. .xrns SampleData/*: song loads, sample reported).
// Returns { files, errors } when options.collectErrors, else
// the plain files map (historic shape).
export async function readZip(inputBuffer, options = {}) {
  const buf = inputBuffer instanceof Uint8Array ? inputBuffer : new Uint8Array(inputBuffer || []);
  const errors = [];
  const fail = (msg) => { throw new Error(`corrupt ZIP archive: ${msg}`); };
  if (buf.byteLength === 0) fail('file is empty');
  if (buf.byteLength < 22) fail(`file is truncated (${buf.byteLength} bytes, no end-of-central-directory)`);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  // Find End of Central Directory Record (0x06054b50). A real
  // EOCD ends exactly at EOF (plus its comment); signature
  // bytes inside entry data/comments must not win.
  let eocdOffset = -1;
  const scanFloor = Math.max(0, buf.byteLength - 22 - 0xFFFF);
  for (let i = buf.byteLength - 22; i >= scanFloor; i--) {
    if (view.getUint32(i, true) !== 0x06054b50) continue;
    const commentLen = view.getUint16(i + 20, true);
    if (i + 22 + commentLen === buf.byteLength) { eocdOffset = i; break; }
  }
  if (eocdOffset === -1) {
    fail('end of central directory not found (truncated or not a ZIP archive)');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (totalEntries === 0xFFFF || cdSize === 0xFFFFFFFF || cdOffset === 0xFFFFFFFF) {
    fail('ZIP64 archives are not supported');
  }
  if (cdOffset > eocdOffset || cdSize > eocdOffset - cdOffset) {
    fail(`central directory at offset ${cdOffset} (${cdSize} bytes) runs past end of file (${buf.byteLength} bytes)`);
  }
  const cdEnd = cdOffset + cdSize;

  const decoder = new TextDecoder('utf-8');
  const files = {};
  let cur = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (cur + 46 > cdEnd) {
      fail(`central directory entry ${i + 1} of ${totalEntries} is truncated at offset ${cur}`);
    }
    if (view.getUint32(cur, true) !== 0x02014b50) {
      fail(`central directory entry ${i + 1} has a bad signature at offset ${cur}`);
    }
    const flags = view.getUint16(cur + 8, true);
    const method = view.getUint16(cur + 10, true);
    const expectedCrc = view.getUint32(cur + 16, true);
    const compSize = view.getUint32(cur + 20, true);
    const uncompSize = view.getUint32(cur + 24, true);
    const nameLen = view.getUint16(cur + 28, true);
    const extraLen = view.getUint16(cur + 30, true);
    const commentLen = view.getUint16(cur + 32, true);
    const localHeaderOffset = view.getUint32(cur + 42, true);
    if (cur + 46 + nameLen + extraLen + commentLen > cdEnd) {
      fail(`central directory entry ${i + 1} name/extra/comment runs past the central directory`);
    }
    const fileName = decoder.decode(buf.subarray(cur + 46, cur + 46 + nameLen));
    cur += 46 + nameLen + extraLen + commentLen;

    try {
      if (compSize === 0xFFFFFFFF || uncompSize === 0xFFFFFFFF || localHeaderOffset === 0xFFFFFFFF) {
        throw new Error('ZIP64 entry is not supported');
      }
      if (flags & 0x1) throw new Error('entry is encrypted');
      if (localHeaderOffset + 30 > buf.byteLength) {
        throw new Error(`local header offset ${localHeaderOffset} is past end of file (${buf.byteLength} bytes)`);
      }
      if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
        throw new Error(`local header at offset ${localHeaderOffset} has a bad signature`);
      }
      const localNameLen = view.getUint16(localHeaderOffset + 26, true);
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataOffset = localHeaderOffset + 30 + localNameLen + localExtraLen;
      if (dataOffset > buf.byteLength || compSize > buf.byteLength - dataOffset) {
        throw new Error(`entry data (${compSize} bytes at offset ${dataOffset}) runs past end of file (${buf.byteLength} bytes)`);
      }
      const rawData = buf.subarray(dataOffset, dataOffset + compSize);
      let fileData;
      if (method === 0) {
        fileData = rawData;
      } else if (method === 8) {
        try {
          fileData = await inflateRaw(rawData);
        } catch (e) {
          throw new Error(`deflate stream is corrupt (${e.message})`);
        }
      } else {
        throw new Error(`unsupported ZIP compression method ${method}`);
      }
      if (fileData.byteLength !== uncompSize) {
        throw new Error(`entry size mismatch: directory says ${uncompSize} bytes, decoded ${fileData.byteLength}`);
      }
      if (crc32(fileData) !== expectedCrc) {
        throw new Error('entry CRC mismatch (data is corrupt)');
      }
      files[fileName] = fileData;
    } catch (e) {
      const named = `entry "${fileName}": ${e.message}`;
      if (options.recoverable && options.recoverable(fileName)) {
        errors.push({ name: fileName, message: named });
      } else {
        fail(named);
      }
    }
  }

  return options.collectErrors ? { files, errors } : files;
}

export async function writeZip(files) {
  const encoder = new TextEncoder();
  const entries = [];
  let offset = 0;

  for (const [name, rawData] of Object.entries(files)) {
    const data = rawData instanceof Uint8Array ? rawData : (typeof rawData === 'string' ? encoder.encode(rawData) : new Uint8Array(rawData));
    const nameBytes = encoder.encode(name);
    const crc = crc32(data);
    const uncompSize = data.byteLength;
    let compData = null;
    let method = 8; // Deflate
    try {
      compData = await deflateRaw(data);
    } catch (e) {
      compData = null;
    }
    if (!compData) {
      compData = data;
      method = 0; // Stored
    }
    const compSize = compData.byteLength;

    // Local Header (30 bytes + nameLen)
    const lh = new Uint8Array(30 + nameBytes.length);
    const lhView = new DataView(lh.buffer);
    lhView.setUint32(0, 0x04034b50, true); // magic
    lhView.setUint16(4, 20, true);         // version needed
    lhView.setUint16(6, 0, true);          // flags
    lhView.setUint16(8, method, true);     // method
    lhView.setUint16(10, 0, true);         // time
    lhView.setUint16(12, 0, true);         // date
    lhView.setUint32(14, crc, true);       // crc
    lhView.setUint32(18, compSize, true);  // comp size
    lhView.setUint32(22, uncompSize, true);// uncomp size
    lhView.setUint16(26, nameBytes.length, true); // name length
    lhView.setUint16(28, 0, true);         // extra length
    lh.set(nameBytes, 30);

    // Central Directory Header (46 bytes + nameLen)
    const ch = new Uint8Array(46 + nameBytes.length);
    const chView = new DataView(ch.buffer);
    chView.setUint32(0, 0x02014b50, true); // magic
    chView.setUint16(4, 20, true);         // version made by
    chView.setUint16(6, 20, true);         // version needed
    chView.setUint16(8, 0, true);          // flags
    chView.setUint16(10, method, true);    // method
    chView.setUint16(12, 0, true);         // time
    chView.setUint16(14, 0, true);         // date
    chView.setUint32(16, crc, true);       // crc
    chView.setUint32(20, compSize, true);  // comp size
    chView.setUint32(24, uncompSize, true);// uncomp size
    chView.setUint16(28, nameBytes.length, true); // name length
    chView.setUint16(30, 0, true);         // extra length
    chView.setUint16(32, 0, true);         // comment length
    chView.setUint16(34, 0, true);         // disk number start
    chView.setUint16(36, 0, true);         // internal attributes
    chView.setUint32(38, 0, true);         // external attributes
    chView.setUint32(42, offset, true);    // local header relative offset
    ch.set(nameBytes, 46);

    entries.push({
      lh,
      compData,
      ch,
      entrySize: lh.byteLength + compData.byteLength
    });

    offset += lh.byteLength + compData.byteLength;
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const e of entries) cdSize += e.ch.byteLength;

  // End of Central Directory (22 bytes)
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(4, 0, true);                    // disk number
  eocdView.setUint16(6, 0, true);                    // disk with CD
  eocdView.setUint16(8, entries.length, true);       // entries on this disk
  eocdView.setUint16(10, entries.length, true);      // total entries
  eocdView.setUint32(12, cdSize, true);              // CD size
  eocdView.setUint32(16, cdOffset, true);            // CD offset
  eocdView.setUint16(20, 0, true);                   // comment length

  // Assemble full archive
  const totalLength = cdOffset + cdSize + 22;
  const out = new Uint8Array(totalLength);
  let writePos = 0;

  for (const e of entries) {
    out.set(e.lh, writePos);
    writePos += e.lh.byteLength;
    out.set(e.compData, writePos);
    writePos += e.compData.byteLength;
  }
  for (const e of entries) {
    out.set(e.ch, writePos);
    writePos += e.ch.byteLength;
  }
  out.set(eocd, writePos);

  return out;
}
