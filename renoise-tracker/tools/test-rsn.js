// test-rsn.js — browser .rsn decoder (oz dec 21 2026).
// synthetic fixtures only (tools/rsn-fixture.js, store method;
// compressed/solid rar4 cannot be fixture-built without the
// proprietary compressor — see docs/rsn-decoder.md for what
// was proven against external bsd/mit test archives and what
// oz's device retest still owes). the real vendored wasm
// decoder runs here in node, same bytes the worker loads.
// usage: node tools/test-rsn.js
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildRar4, buildRar5, makeSyntheticSpc }
  from './rsn-fixture.js';
import { inspectRsn, decodeRsnSet, buildRsnSet, RSN_CAPS }
  from '../js/rsn.js';
import { groupLibraryTracks, buildLibrarySearchIndex,
  searchLibraryIndex } from '../js/library-groups.js';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra); }
}
async function checkRejects(name, promise, code) {
  try {
    await promise;
    check(name, false, 'resolved, expected rejection');
  } catch (e) {
    check(name, e.code === code, `${e.code}: ${e.message}`);
  }
}

// boot the vendored wasm decoder exactly as the worker does
globalThis.self = globalThis;
eval(fs.readFileSync(path.join(DIR, 'js/rsn/wasm_exec.js'), 'utf8'));
const go = new Go();
const { instance } = await WebAssembly.instantiate(
  fs.readFileSync(path.join(DIR, 'js/rsn/rsn.wasm')), go.importObject);
go.run(instance);
for (let i = 0; i < 200 &&
     typeof globalThis.trackistRsnDecode !== 'function'; i++) {
  await new Promise((r) => setTimeout(r, 10));
}
check('wasm decoder registers', typeof globalThis.trackistRsnDecode === 'function');
const decode = async (bytes, caps) =>
  globalThis.trackistRsnDecode(bytes, caps);

const spc1 = makeSyntheticSpc('title theme', 'synthetic game', 'tacitus');
const spc2 = makeSyntheticSpc('boss theme', 'synthetic game', 'tacitus');
const readme = new TextEncoder().encode('set notes');

for (const [label, build] of [['rar4', buildRar4], ['rar5', buildRar5]]) {
  const arc = build([
    { name: '01 title.spc', data: spc1 },
    { name: 'readme.txt', data: readme },
    { name: '02 boss.spc', data: spc2 },
  ]);
  const info = inspectRsn(arc);
  check(`${label}: pre-scan version/entries`,
    info.entries.length === 3 && info.solid === false);
  const set = await decodeRsnSet(arc, 'synthetic.rsn', { decode });
  check(`${label}: set title from id666 game`,
    set.containerTitle === 'synthetic game', set.containerTitle);
  check(`${label}: two tracks, readme skipped by name`,
    set.tracks.length === 2 && set.skipped.join() === 'readme.txt',
    JSON.stringify(set.skipped));
  check(`${label}: track metadata + order`,
    set.tracks[0].title === 'title theme' &&
    set.tracks[1].title === 'boss theme' &&
    set.tracks[0].subsongIndex === 0 &&
    set.tracks[1].subsongIndex === 1);
  check(`${label}: track bytes round-trip`,
    Buffer.from(set.tracks[0].bytes).equals(Buffer.from(spc1)));
  // grouping + search reuse the library hierarchy
  const groups = groupLibraryTracks(set.tracks);
  check(`${label}: one container group -> tracks`,
    groups.length === 1 && groups[0].label === 'synthetic game' &&
    groups[0].tracks.length === 2);
  const index = buildLibrarySearchIndex(set.tracks);
  check(`${label}: search within set`,
    searchLibraryIndex(index, 'boss').length === 1 &&
    searchLibraryIndex(index, 'synthetic').length === 2);
}

// solid flag is read, not refused (solid is the .rsn shape)
{
  const arc = buildRar4(
    [{ name: '01 title.spc', data: spc1, solid: true }],
    { solid: true });
  const set = await decodeRsnSet(arc, 'solid.rsn', { decode });
  check('rar4 solid-flagged set decodes, solid reported',
    set.solid === true && set.tracks.length === 1);
}

// hostile / named errors, never raw exceptions
await checkRejects('empty file named',
  decodeRsnSet(new Uint8Array(0), 'x.rsn', { decode }), 'empty');
await checkRejects('not rar named',
  decodeRsnSet(new TextEncoder().encode('hello world, not rar'),
    'x.rsn', { decode }), 'not-rar');
await checkRejects('truncated named corrupt',
  decodeRsnSet(buildRar4([{ name: 'a.spc', data: spc1 }]).slice(0, 60),
    'x.rsn', { decode }), 'corrupt');
await checkRejects('declared-size bomb named before decode',
  decodeRsnSet(buildRar4(
    [{ name: 'a.spc', data: spc1, declaredSize: 999999999 }]),
    'x.rsn', { decode }), 'entry-too-large');
await checkRejects('password-protected named',
  decodeRsnSet(buildRar4(
    [{ name: 'a.spc', data: spc1, encrypted: true }]),
    'x.rsn', { decode }), 'password');
await checkRejects('empty archive named no-spc-tracks',
  decodeRsnSet(buildRar4([]), 'x.rsn', { decode }), 'no-spc-tracks');
await checkRejects('non-spc-only archive names what it found',
  decodeRsnSet(buildRar5([{ name: 'readme.txt', data: readme }]),
    'x.rsn', { decode }), 'no-spc-tracks');
await checkRejects('entry-count cap',
  decodeRsnSet(buildRar4([
    { name: 'a.spc', data: spc1 }, { name: 'b.spc', data: spc2 },
    { name: 'c.spc', data: spc1 }]),
    'x.rsn', { decode, caps: { maxEntries: 2 } }),
  'too-many-entries');
await checkRejects('total cap on declared sizes',
  decodeRsnSet(buildRar4([
    { name: 'a.spc', data: spc1 }, { name: 'b.spc', data: spc2 }]),
    'x.rsn', { decode, caps: { maxTotalBytes: 100000 } }),
  'total-too-large');
await checkRejects('archive-size cap',
  decodeRsnSet(buildRar4([{ name: 'a.spc', data: spc1 }]),
    'x.rsn', { decode, caps: { maxArchiveBytes: 1000 } }),
  'archive-too-large');

// invalid .spc payload: skipped by name, valid tracks still play
{
  const arc = buildRar4([
    { name: 'good.spc', data: spc1 },
    { name: 'fake.spc', data: new Uint8Array(66048) },
  ]);
  const set = await decodeRsnSet(arc, 'mixed.rsn', { decode });
  check('invalid .spc skipped by name, set still opens',
    set.tracks.length === 1 &&
    set.skipped.some((s) => s.includes('fake.spc')),
    JSON.stringify(set.skipped));
}

// decoder-side caps (pre-scan bypassed by calling wasm direct)
{
  const res = await decode(
    buildRar4([{ name: 'a.spc', data: spc1 }]),
    { ...RSN_CAPS, maxEntryBytes: 1000 });
  check('wasm enforces per-entry cap',
    res.ok === false && res.error.code === 'entry-too-large',
    JSON.stringify(res.error));
  // lying header (declared smaller than actual): the reader
  // stops at the declared size and the crc catches it — a
  // named checksum error, never silent truncated playback.
  const lying = await decode(
    buildRar4([{ name: 'a.spc', data: spc1, declaredSize: 10 }]),
    RSN_CAPS);
  check('lying declared size named checksum error',
    lying.ok === false && lying.error.code === 'checksum',
    JSON.stringify(lying.error));
}

// buildRsnSet: filename fallback when id666 has no game
{
  const bare = makeSyntheticSpc('', '', '');
  const set = buildRsnSet(
    { entries: [{ name: 'x.spc', data: bare }], skipped: [] },
    'my set.rsn');
  check('container title falls back to filename',
    set.containerTitle === 'my set' && set.tracks[0].title === 'x');
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
