# browser .rsn decoder — license audit + design

oz, dec 21 2026 (~20:xx cst): "decoder seems like a sensible
thing to have" — reversing the nov 28 decision (unpack .rsn
at build time, no browser rar decoder) because people should
be able to drop in their own .rsn sets. this doc is the
audit that decision required, and the record of what shipped.

## what .rsn files actually are

- snesmusic.org sets: "all archives are rar files (version 3)
  renamed to rsn" (snesmusic.org/v2/players.php). rar version
  3 = the rar4 container family (signature
  `52 61 72 21 1a 07 00`), compression method 0x31-0x35
  (lzss+huffman, ppmD text blocks, rarvm filters).
- traditionally **solid**-packed: spc snapshots in a set
  share driver code/samples, so solid archiving saves ~90%
  (wiibrew talk:dragonmedia player, 2010; caitsith2 spc2
  spec: "rar was traditionally used because it did solid
  archiving"). solid is the make-or-break feature: a decoder
  without solid rar4 does not open real .rsn sets.
- user-made sets may also be rar5 (winrar >= 5 default,
  signature `...07 01 00`), stored, or non-solid. all must
  work or fail with a named error.

## options audited

| option | license | solid rar4 | verdict |
| --- | --- | --- | --- |
| rarlab unrar source / wasm builds (node-unrar-js etc) | unrar freeware license: use in any software to handle rar archives free of charge, but **cannot be used to re-create the rar compression algorithm**; distribution must carry that notice. not osi, gpl-incompatible (fedora: "this license is bad") | yes | rejected: restrictive use clause travels with the binary; the mit wrapper in node-unrar-js does not cure the decoder underneath |
| 7-zip / 7z-wasm | lgpl + unrar restriction on the rar codec files | yes | rejected: same unrar restriction, plus lgpl obligations in a wasm bundle |
| libarchive (bsd-2-clause) via libarchive.js (mit wrapper, wasm of libarchive 3.7.2, ~1.0mb) | clean | **no** — libarchive reads rar4/rar5 but does not extract solid rar4, and cannot decrypt password rar | rejected on capability, not license: it would fail the actual .rsn shape while looking like support |
| unarr (lgplv3) | copyleft | rar4 incl. solid | rejected: lgpl in the web bundle for a worse-maintained reader |
| clean-room js rar4/rar5 reader | ours | would need lzss+huffman+ppmD+rarvm filters+solid state | rejected: the compression algorithm is only fully described by the unrar source; a "clean-room" port would either read it (not clean) or be a multi-week reverse-engineering project with silent-corruption risk |
| **rardecode (go, nicholas waples)** | **bsd-2-clause** | **yes** — sequential reader designed for solid; rar 1.5-4.x + rar5, ppmD, filters, encryption detection | **chosen** |

rardecode provenance: independent implementation, in fedora
and widely vendored (gitea, mholt/archives). version pinned
v2.4.6 (>= 2.2.0 carries the max-dictionary-size cap added
after cve-2025-11579). license text ships beside the binary
(`js/rsn/LICENSE-rardecode.txt`); go runtime is bsd-3
(`js/rsn/LICENSE-go.txt`).

## what shipped

- `tools/rsn-wasm/main.go` — decoder program: streams entries
  through rardecode, enforces caps on actual bytes, returns
  only `.spc` entries, names skipped non-spc entries.
  `tools/build-rsn-wasm.sh` rebuilds the vendored artifacts
  (`js/rsn/rsn.wasm` 2.85mb raw / ~812kb gzip,
  `js/rsn/wasm_exec.js`). deploys need no go toolchain.
- `js/rsn.js` — dynamic-imported only when an .rsn/.rar is
  opened or dropped. header pre-scan (rar4 + rar5 container
  parse) enforces caps and names password/multi-volume/
  truncated/not-rar before the decoder is even fetched.
- `js/rsn-worker.js` — classic web worker, spawned per
  decode and terminated after: wasm cost and hostile-archive
  hang risk stay out of the main thread (30s timeout, worker
  killed). no bundle weight for anyone who never opens .rsn.
- set -> tracks: explorer section "your .rsn sets (memory
  only)", container group via `js/library-groups.js`
  (containerId/containerTitle), id666 game = set title,
  filename fallback. tracks are in-memory `item.bytes`,
  playable through the existing spc path; queue/next/prev/
  shuffle/repeat operate on the set while one of its tracks
  is loaded; explorer search narrows set tracks and queue.
  nothing is uploaded or persisted.
- editor mode lists the set; each track keeps the existing
  spc sample/metadata extraction offer. player mode loads
  the first track.

## caps (js/rsn.js RSN_CAPS, enforced twice)

pre-scan on declared sizes, decoder on actual bytes:

- archive <= 64mb, entries <= 2000
- per-track <= 1mb (an .spc is ~66kb + xid6)
- total decompressed <= 64mb (non-spc entries decode through
  under the same budget — solid streams require it)
- declared ratio <= 100x (solid spc sets run ~10x)
- decompression dictionary <= 64mb (rardecode option)
- path traversal is moot: memory only, no writes, entry
  names are display strings

## named errors, never raw exceptions

`empty`, `not-rar`, `corrupt` (incl. truncated, checksum),
`password`, `multi-volume`, `archive-too-large`,
`too-many-entries`, `entry-too-large`, `total-too-large`,
`ratio`, `dictionary-too-large`, `no-spc-tracks` (names what
was found), `timeout`, `decoder-load`. invalid `.spc`
payloads are skipped by name; the rest of the set still opens.

## known limits

- password-protected sets: named error, no password prompt
  (rardecode could decrypt; deliberately not wired).
- multi-volume sets: named error (single dropped file only).
- rar 1.5/2.0-era compression, exotic rarvm filter programs,
  and rar7 large-dictionary archives may fail as `corrupt`/
  `dictionary-too-large` rather than play.
- sets live in memory only: reload loses them, reopening the
  file re-decodes. no permanent urls for set tracks (share
  says so, same as other local files).
- decoder wasm is 812kb gzip on first .rsn open (then http
  cached); go wasm is not small, laziness is the mitigation.

## proof level

- `node tools/test-rsn.js` (30 checks): synthetic stored
  rar4 + rar5 sets through the real vendored wasm, solid-flag
  set, grouping/search, hostile cases (truncated, declared
  bomb, password flag, empty, non-spc-only, caps, lying
  header -> checksum).
- `node tools/test-rsn-browser.js` (9 checks): headless
  chromium, real drop in player mode, explorer group, spc
  panel, queue context, search narrowing, 390px overflow.
- external fixtures, local verification only (not shipped):
  libarchive 3.7.2 bsd test archives — compressed rar4,
  compressed rar5, solid rar5 all decode; unrar-promise (mit)
  test archives — rar4 compressed, cp932 names, and a real
  password-protected rar4 -> named `password` error.
- **not yet proven**: a real compressed **solid rar4** .rsn
  set end-to-end. no license-clean fixture exists to ship
  (creating one needs the proprietary compressor; upstream
  rardecode ships no test archives), and no .rsn sample was
  in the worktree. rardecode's sequential-solid design is
  the basis, oz dropping a real snesmusic set on preview is
  the proof that closes it.
