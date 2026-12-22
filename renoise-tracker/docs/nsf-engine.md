# nsf engine — nes player proof

status: core + host + player integration built 2026-12-22
(oz said next after gbs). player-only, clean-room,
preview-first. drop/open .nsf/.nsfe, subsong queue rows,
voice stage, editor refuses editing.

## provenance

implemented from public documentation only: nesdev wiki
NSF, NSFe, CPU, APU, VRC6, MMC5, FDS, Namco 163, Sunsoft 5B
pages (https://wiki.nesdev.org/). no emulator source/tables
copied; libgme (lgpl) not used.

## what plays

- header: songs/first song/load/init/play, title/artist/
  copyright, ntsc/pal play rate, bankswitch init, region,
  expansion chip flags. banked 4k windows at $8000-ffff via
  $5ff8-5fff writes, load-address padding honored.
- nsfe container: INFO/DATA/BANK/auth/tlbl/time/fade chunks;
  track titles + durations drive queue + ended. nsf2
  appended chunks after program data also read.
- 6502 cpu: official opcodes, addressing modes, stack,
  branches, jmp indirect page-wrap quirk, no decimal
  arithmetic (2a03). init A=song X=region, play at header
  rate, sentinel return, cpu budget named error.
- apu: pulse x2 (duty/envelope/sweep/length), triangle
  (linear counter), noise (lfsr both taps), dmc (dma from
  program memory, loop, level), frame counter 4/5-step,
  $4015 enable/status.
- expansion: vrc6 pulse x2 + saw, mmc5 pulse x2, fds
  wavetable, n163 wavetable voices, sunsoft 5b squares.
  vrc7 fm is a named silent gap, not faked.
- host: chunked rendering into shared master/analyser/
  background route, voice mute/solo/meters/waveform
  history (min/max envelope, central axis), subsong
  select, seek = restart + fast-forward. ended = nsfe
  duration when present, else 180s policy cap.

## tests

tools/test-nsf.js, synthetic hand-assembled driver only,
no copyrighted music: header/metadata, nonzero +
deterministic render, subsong period change, mute
silence, banked load, expansion voice count + vrc7 gap
named, nsfe metadata/duration/render, corrupt named
error. 14/14.

## accuracy gaps, named

- unofficial 6502 opcodes are nop-ish, not implemented;
  some drivers use them.
- register writes at instruction granularity, apu ticked
  in chunks; no cycle-exact dma/irq timing. nsf2 irq
  features not modelled.
- mixer is linear approximation, not nes nonlinear dac
  curves; dmc output level approximate.
- vrc7 fm silent gap. fds modulation unit, n163 channel
  multiplex timing, mmc5 pcm/irq not modelled.
- no reference-render comparison; no real .nsf ear check
  yet. oz device test owed with a real set.
- stage shows first 8 voices; expansion-heavy files have
  more voices than cards (mute/solo still host-side).
- main-thread chunked rendering, audioworklet is the
  documented path (same as spc/gbs).
