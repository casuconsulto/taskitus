# player engines — classic game music in trackist

status: draft spec + research, oz approved research 2026-12-21.
no engine implementation yet. seriously silly, precise where it
counts: a hardware register stream is not a pattern grid wearing
a fake moustache.

## 1. decision

trackist has two kinds of format support:

1. **song adapters** — mod/xm/s3m/it/xrns/.tck. editable native
   core song, tracker + player, write-back with loss reports.
2. **player engines** — spc and classic game-music formats.
   hardware/driver emulation for playback only. shared player
   chrome, transport, metadata, subsongs, queue, visualizer,
   mixer, background playback. no fake patterns, no editable
   song model invented from register writes.

editor behavior for player-engine files: refuse editing plainly,
offer explicit metadata/sample extraction where an engine supports
it. extraction creates a new editable song; it never pretends the
original file was editable.

current spc code is not playback: id666 metadata + brr sample
extraction + one empty pattern. it stays labelled extraction
until a real spc700/s-dsp engine lands.

## 2. goals / non-goals

goals:

- play spc first, then broaden by format family, in player mode.
- one engine contract across driver-execution formats (spc, nsf,
  gbs, sid, ay, sap, kss, hes, mdx) and register-log formats
  (vgm/vgz, gym, s98).
- subsongs as first-class queue items with permanent urls.
- per-voice mute/solo/meters where hardware honestly exposes
  voices; master visualizer always.
- deterministic offline rendering for tests and reference checks.
- library growth with provenance, dedupe, metadata, curation.

non-goals:

- editing game-music files as tracker songs.
- converting register logs to patterns as a support claim.
- bundling copyrighted roms, bios, soundfonts, or collections
  without a rights/provenance decision.
- accuracy claims beyond measured reference comparisons.
- midi as a chiptune engine. midi is a score + synth/soundfont
  policy problem; separate spec if wanted.

## 3. format research

execution model matters more than extension:

- **snapshot + driver cpu**: spc. file is cpu registers, 64kb
  ram, dsp registers, optional id666/xid6. playback resumes the
  spc700 program; s-dsp renders 8 brr voices at 32khz, with
  envelopes, noise, pitch modulation, echo/fir. seek = reset +
  fast-forward or state snapshots. duration/loop usually tag
  metadata, not intrinsic termination.
- **driver code + init/play calls**: nsf/nsfe, gbs, sid/psid,
  ay, sap, kss, hes. file carries machine code; player supplies
  cpu, memory map, timers/interrupts, sound chips. subsongs are
  init parameters. duration often external metadata or player
  policy. seek = re-init + fast-forward, snapshot cache optional.
- **register log**: vgm/vgz, gym, s98. timed chip writes, no
  driver cpu. duration and loop point can be intrinsic. seek is
  replay-from-start or indexed snapshots; random access is not
  free because chip state is cumulative.
- **compiled score + known driver**: mdx (x68000 mxdrv, ym2151 +
  adpcm, optional .pdx sample bank). closer to a song format,
  still player-engine first; editable conversion is research,
  not a promise.

| format | hardware | model | subsongs | duration/loop | voices | hard parts |
|---|---|---|---|---|---|---|
| spc | spc700 + s-dsp, 8 brr voices | snapshot/driver | one file, rsn sets are archives | id666/xid6 seconds + fade; loop implicit | 8 dsp voices | gaussian interpolation, envelopes, echo/fir, noise, pitch mod, timers, exact dsp quirks |
| nsf/nsfe | nes 2a03; vrc6/vrc7/fds/mmc5/n163/5b expansions | 6502 init/play | header count; nsfe names/times/playlist | nsfe time/fade; plain nsf policy | 5 apu + expansion channels | dpcm, expansion mixing, pal/ntsc, bankswitching, nsf2 interrupts |
| gbs | game boy apu, 4 channels | sm83 init/play | 1-255 header songs | no intrinsic lengths in base spec | pulse/pulse/wave/noise | wave ram, sweep, length/envelope timing, dmg vs cgb behavior, timer/vblank rates |
| vgm/vgz | many chips by clock fields | register log, 44.1khz sample timing | one track/file normally | total + loop samples intrinsic | per-chip channels | breadth: ym2612/2151/2413, sn76489, ay, huc6280, pcm/dac streams, dual chips, variants |
| sid/psid/rsid | c64 6510 + sid 6581/8580, multi-sid | driver code, psid or real-c64 rsid | 1-256 songs | hvsc songlengths db; psid v5 may embed | 3 voices/chip | analog filter, waveform/dac quirks, pal/ntsc, cia/vbi timing, rsid environment, samples via volume register |
| ay | zx/amstrad z80 + ay-3-8910/ym2149, beeper | emul driver code; amad player-data subtype | per-song names | emul length/fade, 0=unknown; amad loop data | 3 tone + shared noise/envelope | ay vs ym levels/envelope steps, dac timing, stereo wiring, machine clock not standardized |
| sap | atari 8-bit 6502 + pokey, dual pokey/covox variants | driver types b/c/d/s; type r register dump | songs/defsong tags, no subsong titles | repeated time tags, loop marker | 4 pokey channels/chip | polynomial phase, distortion/high-pass, volume dac, timer/antic timing, stereo pokey |
| kss | msx/sega z80; psg, scc/scc+, ym2413, y8950, sn76489 | driver code + banks/mapper | kscc none; kssx first/last song, sparse numbers | external m3u/policy | chip-dependent | widest chip/mapper matrix, fm/adpcm, bios stubs, mix levels |
| hes | pc engine huc6280 + wavetable psg, optional cd adpcm | driver code, own interrupts | starting song only; external m3u | external/policy | 6 wavetable/noise/direct-da channels | page mapping, timer/vdc irq, log volume, noise/lfo, direct-da timing |
| gym | genesis ym2612 + sn76489 | frame register log | one track | gymx loop frame; raw gym weak metadata | 6 fm + dac + 3 tone/noise | dac timing inside frames, ym2612 accuracy, packed variants |
| s98 | pc-98 ym2203/2608 etc + psg | register log + tags | one track | loop command/tag conventions | fm/ssg/adpcm/rhythm | opna rhythm/adpcm rom/sample provenance, analog output stage, shift-jis tags |
| mdx | x68000 ym2151 + adpcm | compiled score/mxdrv | one song, .pdx companion | driver loop semantics | 8 fm + adpcm | mxdrv command semantics, pdx pairing, ym2151 accuracy |

sources, primary where available:

- spc format: https://wiki.superfamicom.org/spc-and-rsn-file-format
  and mirrored spec https://ocremix.org/wiki/index.php?title=SPC_Format_Specification&
- nsfe: http://wiki.nesdev.org/w/index.php/NSFe ;
  nsf structure: https://vgmrips.theclassicgamer.net/NSF_File_Format
- gbs spec: https://www.retrogames.com/music/gbsspec.txt
- vgm spec text: https://modland.com/pub/documents/format_documentation/Video%20Game%20Music%20v1.0-1.71%20(.vgm).txt
  and wiki mirror https://vgmrips.theclassicgamer.net/VGM_Specification
- sid format + hvsc docs:
  https://www.hvsc.de/download/C64Music/DOCUMENTS/SID_file_format.txt
- gym structure: https://fileformats.org/audio/midi-tracker/gym/
- s98 overview/spec links: https://fileformats.archiveteam.org/wiki/S98
- ay format: https://documentation.help/AY-3-8910.12-ZX-Spectrum/ay_e04vt.htm
- sap spec: https://dn711005.ca.archive.org/0/items/Atari_SAP_Music_Archive/Docs/Sap.txt
- kss spec: https://www.purose.net/befis/download/nezplug/kssspec.txt ;
  kssx: https://home.hccnet.nl/s.v.nimwegen/kss/Extra/Tools/msxplug_kssx_spec.txt
- hes spec: https://ocremix.org/info/HES_Format_Specification
- game boy audio details: https://gbdev.io/pandocs/Audio_details.html
- hvsc songlengths: https://www.hvsc.de/download/C64Music/DOCUMENTS/Songlengths.txt

inference, labelled: vgm is the breadth engine after spc because
one log player covers many chips, but chip-core count makes its
accuracy surface much larger than spc. nsf/gbs are narrower and
may be better second engines if library value beats breadth.

## 4. existing engines, licenses, traps

license is a design input, not a footnote. web distribution is
distribution; wasm does not launder copyleft.

- **game music emu (libgme)**: ay/gbs/gym/hes/kss/nsf/sap/spc/vgm
  subset. core lgpl-2.1-or-later; mame ym2612 option makes
  combined library gpl-2.0-or-later. releases observed through
  0.6.6; wasm proven repeatedly. source:
  https://github.com/libgme/game-music-emu
  implication: usable only with lgpl compliance plan: notices,
  source/relinkability analysis for web bundle, build-flag audit,
  no silent vendoring.
- **libvgm**: broad vgm/s98/gym/dro player + chip cores, reference
  for vgm >1.70/s98 behavior. no single license: per-core gpl,
  lgpl, bsd, and some no-license/unfree cores. active but
  unversioned; pin commit. wasm proven. sources:
  https://github.com/ValleyBell/libvgm ,
  https://lists.debian.org/debian-wnpp/2026/11/msg00516.html
  implication: do not adopt wholesale. allowlisted audited cores
  only; some chips simply unavailable.
- **sidplayfp/libsidplayfp/residfp**: gpl-2.0-or-later upstream,
  active releases, wasm proven. no permissive cycle-exact sid
  option found. https://sidplay-residfp.sourceforge.io/docs/index.html
  implication: sid accuracy via dependency means gpl decision for
  combined work. dynamic loading does not magically solve it.
- **ayumi**: ay-3-8910/ym2149, mit, small/stable, wasm trivial.
  https://github.com/true-grue/ayumi
  implication: good dependency candidate for ay chip core; still
  needs z80/driver layer for .ay files.
- **spc cores**: blargg snes_spc/gme lgpl and frozen-ish; ares
  isc but extraction from multi-system framework is real work;
  lakesnes mit but archived/not fully accurate/no .spc loading in
  snapshot; snes9x non-commercial exclude; mesen2 gpl-3.0.
  default: clean-room ts/wasm from hardware docs + tests, or
  ares extraction audit. reference behavior may be studied;
  code/tables copied only under compatible license.
- **mdxmini**: gpl plus unresolved fm-core provenance question.
  clean-room mxdrv sequencer is expensive but ownable; ym2151
  core still needed.

porting/translating source is derivative work; license follows
original. clean-room means spec + black-box behavior, provenance
log per core, no copied tables/coefficients/code structure.

## 5. engine contract

```ts
type EngineId = 'spc' | 'nsf' | 'gbs' | 'vgm' | 'sid' | string;

interface PlayerEngine {
  id: EngineId;
  detect(bytes: Uint8Array, name?: string): DetectResult;
  load(bytes: Uint8Array, opts: LoadOptions): Promise<LoadedTrack>;
}

interface LoadedTrack {
  metadata: TrackMetadata;
  subsongs: Subsong[];
  capabilities: EngineCapabilities;
  voices: VoiceInfo[];
  selectSubsong(index: number): Promise<void>;
  play(): Promise<void>;
  pause(): void;
  stop(): void;
  seek(seconds: number): Promise<SeekResult>;
  setVoiceMuted(voiceId: string, muted: boolean): void;
  setVoiceSolo(voiceId: string, solo: boolean): void;
  snapshot(): EngineSnapshot | null;
  restore(snapshot: EngineSnapshot): Promise<void>;
  dispose(): void;
  onEvent(handler: (event: EngineEvent) => void): () => void;
}
```

capabilities are explicit booleans/values, never implied:
`seek: 'exact'|'fast-forward'|'restart-only'|'none'`,
`duration: 'intrinsic'|'metadata'|'external-db'|'policy'`,
`loop: 'intrinsic'|'metadata'|'driver'|'none'`,
`voiceMute`, `voiceSolo`, `voiceMeters`, `subsongNames`,
`sampleExtraction`, `stateSnapshot`, `offlineRender`.

events: `ready`, `playing`, `paused`, `ended`, `looped`,
`subsong-changed`, `position`, `warning`, `error`. warnings are
user-visible named problems, e.g. missing .pdx, unsupported
expansion chip, unknown duration. never raw exceptions as ui.

## 6. threading and audio

- engine rendering runs in an audioworklet where feasible;
  wasm/js core renders into ring buffers, main thread owns ui,
  library, queue, metadata.
- fallback: worker + sharedarraybuffer only if headers/isolation
  allow; otherwise main-thread chunked rendering with strict
  per-frame budget. solnedgang taught us: main-thread blocks eat
  audio lookahead and oz hears it.
- output graph: engine stereo -> master gain -> analyser ->
  destination or ios media-stream route, same as module player.
  per-voice meters are engine-reported levels, not fake analysers
  per voice unless engine renders stems.
- sample-rate conversion is engine responsibility or one shared
  resampler; document quality per engine. spc native 32khz must
  not be silently treated as 44.1/48khz.
- background playback: mediasession metadata/actions, position
  state from engine clock, next/prev = queue/subsong policy.
  hidden-tab rendering must not depend on raf.
- deterministic offline render api for tests: render(seconds,
  subsong, voice mutes) -> pcm, no realtime clock.

## 7. transport, queue, identity

- queue item identity = collection item + subsong index. repeat
  one repeats subsong, repeat all wraps queue context, shuffle
  shuffles queue items including subsongs as items.
- ended semantics: intrinsic end, metadata duration + fade,
  external songlength db, or policy cap. ui labels which one.
  looping tracks do not end until duration policy says so.
- seek ui only where capability supports it; fast-forward seek
  shows progress and can cancel. restart-only is not seek.
- urls: permanent short id per file, subsong suffix/query pinned
  in url spec before library ingest. slug aliases from
  game/title/composer where metadata is trustworthy.
- og/share: title, game, composer, system/format, subsong name,
  duration source. no copyrighted artwork by default.

## 8. library ingestion

record per file: sha256, size, format/engine, source collection,
source url/path, retrieved date, provenance notes, rights notes,
raw metadata, normalized metadata, subsongs, duration sources,
dedupe group, curation state. same bytes from two collections =
one playable item, multiple provenance rows.

sources to evaluate, no bulk scraping without terms/rate review.
counts drift; recheck live at ingest:

- modules: mod archive keyed xml api, usual 200k requests/month,
  20k downloads/day/ip, torrent for mass download, explicit
  redistribution grant for unmodified files + optional cc.
  https://modarchive.org/index.php?xml-api
  modland: 400k+ modules, ftp/http tree, no blanket license.
- spc: snesmusic sets (rsn = rar of spc tracks), whole-archive
  torrent, rich composer/dumper/tagger/tracklist metadata,
  copyrighted/fair-use claim, not a license.
- vgm: vgmrips packs + sms power sega-8-bit packs; gd3 + pack
  txt metadata high quality; no blanket license/api found.
- sid: hvsc bulk archive + songlengths.md5 + stil; explicit
  private-enjoyment restriction, crew cannot grant licenses.
- sap: asma complete zip, good headers, rights per tune unclear.
- nsf/gbs: no single canonical archive; joshw.info sets,
  portable music history, zophar aggregation. quality lives in
  m3u/nsfe sidecars: titles, order, lengths, sfx flags.
- zophar: breadth/discovery, weak provenance; gap-fill only.

identity layers, keep all three: exact file sha256; payload hash
after tag stripping/decompression; musical identity
(system/game/title/composer/duration) linking variants, never
auto-merging. index rows are (file, subsong): preserve raw
subsong index + base (nsf/gbs/sid 1-based, nsfe/sap defsong
0-based, m3u hex, stil 1-based) plus normalized index and
separate playlist position/is-sfx fields.

ingestion rules: respect robots/terms/api keys/quotas, cache
validators, slow polite fetch, hash before metadata trust,
quarantine corrupt/oversized files, never execute driver code
outside engine sandbox, curated shelves over exhaustive dump.

rights: game music and module files are usually copyrighted even
when freely circulated. hosting/streaming decision is oz's,
recorded per collection; provenance is not permission.

## 9. security and resource limits

untrusted files are programs in driver formats. sandbox rules:

- parser bounds checks before allocation; declared sizes capped.
- cpu instruction budget per render quantum; infinite init/play
  loops time out with named error.
- memory caps per engine; decompression caps for vgz/rsn/zip.
- no network, dom, filesystem, or eval access from engine code.
- companion files (.pdx, songlength db) matched by hash/name
  rules, never arbitrary path traversal.
- fuzz corpus per parser; corrupt file = warning/error, not tab
  freeze.

## 10. conformance

each engine ships with:

- format detection tests, corrupt/truncated fixtures.
- subsong/metadata/duration/loop tests.
- deterministic render hashes for short excerpts + spectral/
  onset checks where exact pcm is implementation-defined.
- reference comparison notes: emulator/hardware render source,
  known divergences, oz ear check owed where relevant.
- performance test: render quantum budget on desktop + phone,
  pattern-change-style main-thread block measurement.
- license file + notices in repo and app credits.

## 11. roadmap

1. **spc proof**: clean-room or audited permissive core,
   audioworklet rendering, 8 voice meters/mute, id666/xid6,
   duration/fade policy, reference renders, oz ear check.
2. **contract extraction**: queue/subsong/url/og/library model
   proven against spc + one register-log format.
3. **breadth**: vgm subset with audited chip cores, or nsf/gbs
   if license/accuracy/library value wins. decision gate with
   evidence, not vibes.
4. **sid/ay/sap/kss/hes/mdx/s98/gym** by library value and
   license-clean cores. ayumi makes ay chip core attractive;
   sid filter accuracy may force gpl decision or long clean-room.
5. **library expansion** only for formats engines can play;
   provenance/dedupe/curation before volume.

## 12. open questions for oz

- gpl/lgpl dependencies acceptable in trackist web bundle, or
  permissive/clean-room only?
- spc accuracy target: good-enough musical, or cycle/dsp-exact
  reference chase?
- second engine after spc: vgm breadth, nsf, or gbs?
- hosting posture for game-music collections: stream hosted
  files, link out, user-supplied only, or curated subset?
- midi in scope later as separate synth player, or out?
- extraction features wanted: spc samples, nsf/gbs register
  traces, sid voice stems, or playback only?
