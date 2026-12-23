# vgm engine — genesis-pair player subset

status: core + host + player integration built 2026-12-23
(oz said next after nsf). player-only, clean-room,
preview-first. drop/open .vgm/.vgz, one track per file,
10-voice stage, editor refuses editing.

## provenance

implemented from public documentation only: VGM specification
v1.71 + GD3 tag spec (vgmrips/smspower), SN76489 + Game Gear
stereo notes (smspower), YM2612 register references
(plutiedev). no emulator source/tables copied; libvgm/libgme
not used.

## what plays

- container: .vgm header (version, chip clocks, total/loop
  samples, rate, sn feedback/width/flags, volume modifier,
  loop base/modifier), GD3 metadata (title/game/system/
  author/date/ripper/notes, english with japanese fallback).
  .vgz gzip via DecompressionStream with hard caps
  (64mb compressed / 128mb decompressed / 64mb data bank),
  named errors (`vgz-too-large`, `vgz-corrupt`, `bad-magic`,
  `truncated`). either extension accepted for either content.
- command stream at 44.1khz: waits (0x61/62/63/7n), end,
  data blocks anywhere (prescanned into banks, 0x95 block
  offsets kept), compressed blocks (bit-packing + dpcm with
  0x7f tables), pcm ram writes parsed/named, dac stream
  control 0x90-0x95 (ym2612 target), 0x8n dac bank writes +
  0xe0 seek, reserved/dual-chip/other-chip commands skipped
  at spec operand lengths so the stream never desyncs.
- sn76489: 3 square tones (sega period-0 = 1, ti flag =
  0x400), noise (white/periodic, header feedback/width,
  tone-3 clocked rate), 2db attenuation steps, game gear
  stereo register (bits 0-3 right, 4-7 left).
- ym2612: 6 fm channels x 4 operators, register operator
  order s1,s3,s2,s4, key bits in algorithm order, all 8
  algorithms, feedback, dt/mul, tl, ks/ar/d1r/d2r/sl/rr
  envelopes (rate approximations, see gaps), lfo ams/pms,
  pan, ch3 special per-operator frequency, dac channel 6
  (register, data-bank, and stream fed).
- host: chunked rendering into shared master/analyser/
  background route, voice mute/solo/meters/waveform history
  (min/max envelope, central axis), seek = restart +
  fast-forward. ended = intrinsic total samples + loop
  section replayed once (loop base/modifier adjust), then
  queue advance; repeat-one restarts. no header length =
  180s policy cap.
- every other chip named in `metadata.unsupportedChips`
  (ym2413, ym2151, ay8910, rf5c68, ...) and on the stage
  note; its writes are parsed and silent, never faked.
  dual-chip second instances likewise.

## tests

tools/test-vgm.js (26/26) + tools/test-vgm-browser.js
(10/10), synthetic hand-built fixtures only
(tools/vgm-fixture.js), no copyrighted music: header/gd3,
deterministic nonzero render, loop replay + ended silence,
10-voice snapshot, mute psg/fm separation, dac bank +
stream, unsupported chip named, vgz round-trip/caps/corrupt,
browser drop .vgz -> explorer/stage/queue, stream-route
next-while-playing audible, mute/search, 390px + desktop.

## accuracy gaps, named

- ym2612 envelope rates, detune amounts, lfo depths,
  feedback/modulation index, and mixer levels are calibrated
  approximations, not the hardware tables; sine is ideal
  (no quarter-sine log/exponent distortion, no ladder dac
  distortion).
- ssg-eg modes stored but not modelled; ch3 csm mode and
  timers not modelled (no cpu to interrupt); register writes
  land at sample granularity, not fm-cycle granularity.
- sn76489 output is centered square/noise (hardware is
  unipolar with dc offset; master chain would high-pass it).
- only sn76489 + ym2612 sound. sms fm (ym2413), arcade and
  computer chips in vgm files are silent until their engines
  land; the stage note names them per file.
- no reference-render comparison; no real .vgm ear check
  yet. oz device test owed with a real genesis/sms set.
- main-thread chunked rendering, audioworklet is the
  documented path (same as spc/gbs/nsf).
