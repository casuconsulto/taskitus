# sid engine — commodore 64 player proof

status: core + host + player integration built 2026-12-23
(oz said naxt after vgm). player-only, clean-room,
preview-first. drop/open .sid, subsong queue rows,
voice stage, editor refuses editing.

## provenance

implemented from public documentation only: HVSC SID file
format description (psid/rsid v1-v5), MOS 6581/8580 register
documentation, c64 memory map / cia / vic register docs,
6502/6510 instruction references. no emulator source/tables
copied; sidplayfp/resid (gpl) not used.

## what plays

- header: psid v1-v5 + rsid, big-endian fields, windows-1252
  title/author/released (v5 variable-length strings with
  fixed-field fallback), songs/start song, speed bits
  (vbi/cia per song, repeat vs clamp rules), clock pal/ntsc,
  sid model 6581/8580, load-address prefix, reloc fields
  parsed. v5 embedded bcd song lengths drive ended.
- multi-sid: v3 second / v4 third chip addresses + models,
  v5 config address generation; first 3 chips sound
  (9 voices, panned l/c/r), further chips named gap.
- 6510 cpu: official opcodes, decimal adc/sbc, common
  illegals (lax/sax/dcp/isc/slo/rla/sre/rra/anc/alr/arr/
  sbx/las, multi-byte nops, jam halts, sha/shx/shy/tas
  approximated), jmp-indirect wrap quirk.
- environment: 64k ram + payload, $01 banking, vic raster +
  irq status/enable, cia1/cia2 timers a/b + icr (timer b
  counting a), color ram, sid mirrors, $02a6 pal flag,
  kernal/basic roms not bundled (jsr into rom returns,
  kernal irq entry $ea31 does rti).
- psid: init A=song-1, play called at vbi frame rate or
  cia1 timer a rate (driver-set latch honored, default
  60hz). play=0 and rsid: cpu runs continuously, vic/cia
  interrupts dispatch through $0314 (kernal banked) or
  $fffe; rsid init that never returns keeps the cpu.
- sid chip: 3 voices/chip, triangle/saw/pulse/noise +
  combined waveforms (6581 quieter than 8580), ring mod,
  hard sync, test bit, adsr envelopes, state-variable
  lp/bp/hp filter with resonance/routing/voice3-off,
  volume register dc (strong 6581 digi, weak 8580) through
  master high-pass, osc3/env3 readback.
- host: chunked rendering into shared master/analyser/
  background route, voice mute/solo/meters/waveform
  history (min/max envelope, central axis), subsong
  select, seek = restart + fast-forward. ended = v5
  embedded length when present, else 180s policy cap
  (hvsc songlengths sidecar not bundled).

## named gaps, not faked

- compute! mus data and rsid c64 basic programs reject
  with named errors (external player / basic rom absent).
- fm opl (v5 flag) silent, named in stage warnings.
- analog filter is a state-variable approximation with
  model cutoff curves, not measured 6581/8580 behavior;
  combined-waveform dac levels approximated; envelope
  exponential decay approximated; no cycle-exact bus/
  raster timing, register writes at sample granularity.
- no reference-render comparison; no real .sid ear check
  yet. oz device test owed with a real hvsc file.
- main-thread chunked rendering, audioworklet is the
  documented path (same as spc/gbs/nsf/vgm).

## tests

tools/test-sid.js (18/18) + tools/test-sid-browser.js,
synthetic hand-assembled fixtures only, no copyrighted
music: header v1/v2/v5, deterministic nonzero render,
subsong freq, mute, cia play rate, multi-sid v3, rsid
vic-irq playback, illegal lax/sax, mus/basic named
rejects, embedded lengths, corrupt named error; browser
drop -> explorer/stage/queue, stream-route
next-while-playing audible, mute/search, 390px + desktop.
