// rsn-fixture.js — synthetic .rsn (rar container) builder for
// tests. store method only: writing compressed rar needs the
// proprietary compressor, which is exactly what the license
// audit avoids (docs/rsn-decoder.md). container layout from
// rarlab's published technote (rar5) and the long-documented
// rar 1.5-4.x block layout. no copyrighted music: callers pass
// synthetic .spc bytes (tools/test-spc.js makeSpc shape).

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function concat(parts) {
  const len = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}
const u16 = (v) => new Uint8Array([v & 0xff, (v >> 8) & 0xff]);
const u32 = (v) => new Uint8Array(
  [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff]);
const ascii = (s) => new TextEncoder().encode(s);

function vint(v) {
  const out = [];
  let n = v;
  do {
    let b = n & 0x7f;
    n = Math.floor(n / 128);
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return new Uint8Array(out);
}

// entries: [{name, data:Uint8Array, method?, declaredSize?,
//            solid?, encrypted?}] — method/declaredSize/flags
// overrides exist for hostile-fixture tests; data is always
// stored verbatim after the header.
export function buildRar4(entries, { solid = false } = {}) {
  const parts = [new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00])];
  const block = (type, flags, body) => {
    const head = concat([new Uint8Array([type]), u16(flags),
      u16(7 + body.length), body]);
    return concat([u16(crc32(head) & 0xffff), head]);
  };
  parts.push(block(0x73, solid ? 0x0008 : 0x0000,
    concat([u16(0), u32(0)])));
  for (const e of entries) {
    const name = ascii(e.name);
    const flags = 0x8000 | (e.solid ? 0x0010 : 0) |
      (e.encrypted ? 0x0004 : 0);
    const body = concat([
      u32(e.data.length), // pack size
      u32(e.declaredSize ?? e.data.length), // unpacked size
      new Uint8Array([3]), // host os unix
      u32(crc32(e.data)),
      u32(0), // dos time
      new Uint8Array([29, e.method ?? 0x30]),
      u16(name.length),
      u32(0o100644), // attr
      name,
    ]);
    parts.push(block(0x74, flags, body));
    parts.push(e.data);
  }
  parts.push(block(0x7b, 0x0000, new Uint8Array(0)));
  return concat(parts);
}

export function buildRar5(entries, { solid = false } = {}) {
  const parts = [new Uint8Array(
    [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])];
  const header = (type, flags, body, dataSize = null) => {
    const inner = concat([
      vint(type), vint(flags),
      ...(dataSize === null ? [] : [vint(dataSize)]),
      body,
    ]);
    const sized = concat([vint(inner.length), inner]);
    return concat([u32(crc32(sized)), sized]);
  };
  parts.push(header(1, 0, vint(solid ? 0x0004 : 0)));
  for (const e of entries) {
    const name = ascii(e.name);
    const compInfo = (e.method ?? 0) << 7 | (e.solid ? 0x40 : 0);
    const body = concat([
      vint(0x0004), // file flags: data crc present
      vint(e.declaredSize ?? e.data.length),
      vint(0o100644), // attributes
      u32(crc32(e.data)),
      vint(compInfo),
      vint(1), // host os unix
      vint(name.length),
      name,
    ]);
    parts.push(header(2, 0x0002, body, e.data.length));
    parts.push(e.data);
  }
  parts.push(header(5, 0, vint(0)));
  return concat(parts);
}

// synthetic .spc: valid header + id666, silent ram. enough for
// detection/metadata/grouping; audible fixture lives in
// tools/test-spc.js.
export function makeSyntheticSpc(title, game, artist) {
  const buf = new Uint8Array(0x10200);
  const magic = 'SNES-SPC700 Sound File Data v0.30';
  for (let i = 0; i < magic.length; i++) buf[i] = magic.charCodeAt(i);
  buf[0x21] = 26; buf[0x22] = 26; buf[0x23] = 26; buf[0x24] = 30;
  const put = (off, str) => {
    for (let i = 0; i < str.length && i < 32; i++) {
      buf[off + i] = str.charCodeAt(i);
    }
  };
  put(0x2e, title); put(0x4e, game);
  put(0xa9, '010'); put(0xac, '01000'); put(0xb1, artist);
  return buf;
}
