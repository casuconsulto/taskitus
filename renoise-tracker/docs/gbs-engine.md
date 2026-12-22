# gbs engine — game boy player proof

status: core + host + player integration built 2026-12-21
(oz chose game boy after spc). player-only, clean-room,
preview-first. drop/open .gbs, subsong queue rows, 4-voice
stage, editor refuses editing.

## provenance

implemented from public documentation only:

- gbs layout/load/init/play/banks/timing:
  https://www.retrogames.com/music/gbsspec.txt
- apu behavior: https://gbdev.io/pandocs/Audio_details.html
- sm83 cpu: https://gbdev.io/pandocs/CPU_Instruction_Set.html

no emulator source/tables copied. libgme (lgpl) not used.

## what plays

- header: version/songs/first song/load/init/play/stack/timer,
  title/author/copyright. subsongs = init parameter, 1-255.
- sm83 cpu: full opcode map incl. cb group, alu/flags, daa,
  stack, calls/rst, ei/di/halt, interrupt dispatch
  (vblank/timer/serial/joypad vectors), cycle counts.
- memory: rom page 0 + switchable bank 1 (pages aligned
  relative to load address per spec), ext ram banks a000-bfff,
  echo ram, io page, wave ram.
- timing: play called at vblank rate when tac bit 2 clear,
  else timer rate counter/(256-tma); rate re-derived after
  every play call because drivers rewrite tma/tac. ly/stat/
  div/tima/tma/tac readable for polling drivers.
- apu: 4 channels pulse+sweep / pulse / wave / noise.
  duty, sweep shadow/overflow/negate-used disable, envelopes,
  length timers, div-apu frame sequencer (length 256hz,
  sweep 128hz, envelope 64hz), wave ram + level shift,
  noise lfsr 15/7-bit, dac on/off rules, nr50/nr51 mix,
  nr52 power + channel status, dmg high-pass capacitor.
- host: chunked rendering into shared master/analyser/
  background route, voice mute/solo/meters/waveform history,
  subsong select, seek = restart + fast-forward.
- duration: none intrinsic in base gbs. host policy cap only;
  m3u sidecar lengths are library-ingest metadata, not engine.

## library state

no .gbs files in current chiptunes bundle (inventoried
2026-12-21). acquisition order per library-acquisition.md:
pmh timed/tagged sets + joshw are permission-first, robots
disallow crawling. user-dropped .gbs works without library.

## tests

tools/test-gbs.js, synthetic fixtures only, no copyrighted
music: header/metadata, init song parameter, bank switching
(routine in ram, as real drivers do), vblank + timer play
rates, nonzero deterministic render, voice snapshot, subsong
period change, mute silence, corrupt named errors, infinite
init cpu budget.

## accuracy gaps, named

- register writes apply at instruction end, not cycle-exact
  within the instruction; apu ticked in cycle chunks between
  cpu bursts.
- frame sequencer phase vs div writes approximated; extra
  length clocking quirks and zombie-mode envelope writes not
  modelled.
- duty phase / wave sample buffer startup quirks approximated;
  dmg wave-ram corruption on retrigger not modelled.
- cgb double-speed and cgb-only registers not modelled;
  dmg behavior is the target.
- high-pass coefficient adapted to 44.1khz render, not
  measured against hardware.
- no reference-render comparison yet; no real .gbs ear check
  yet. oz device test owed once integrated + a set is at hand.
- main-thread chunked rendering, same proof-stage scheduling
  as spc; audioworklet is the documented path.

## integration (landed dec 21)

- app.js engine slot (`enginePlayer`/`engineKind`, spcPlayer
  legacy alias): .gbs sniff/drop/open/accept routing to
  GbsPlayer in player mode; editor lists subsongs/metadata
  and refuses editing plainly.
- explorer: user .gbs file -> subsong rows (memory only),
  GBS pill, ALL formats includes GBS for future library items.
- queue: subsongs are queue rows; next/prev/shuffle/repeat
  walk subsongs, search narrows. ended = 180s policy cap
  (no intrinsic duration), repeat-one restarts at cap.
- stage: spc voice stage adapter, 4 apu voices
  (pulse 1/2, wave, noise), data-engine=gbs css.
- urls: library file short id + subsong suffix per
  player-engines §7 still owed with library ingestion;
  user-dropped sets are memory-only, no permanent url.
- cache gbs-next-1; preview deploy + token verify per release.
