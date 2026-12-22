# spc player engine — proof status

oz approved 2026-12-21: accuracy desirable, clean-room better.
this is the player-only engine from `player-engines.md` §11.1.
no fake pattern grid: the spc700 driver program inside the
snapshot runs, the s-dsp renders.

## what exists

- `js/engines/spc-core.js` — deterministic, dom-free core:
  - spc loader: header, cpu registers, 64kb ram, dsp registers,
    extra ram under ipl area, id666 text/binary heuristic,
    xid6 title/game/artist/intro/loop/duration/fade.
  - spc700 cpu: all 256 opcodes (alu families by addressing
    pattern, bit ops, 16-bit dp ops, mul/div, daa/das, tcall/
    pcall/brk/reti, branches, cbne/dbnz), direct page flag,
    stack, psW flags incl. half-carry/overflow.
  - timers 0/1 (8khz) + 2 (64khz), control register, ports,
    dspaddr/dspdata with bit7 write-disable.
  - s-dsp: 8 voices, brr decode (shift 0-15 incl. sign-only
    13-15, 4 prediction filters, history across blocks/loops,
    end/loop/endx), sample directory, pitch 2.12, fitted
    gaussian interpolation, adsr + all gain modes on the shared
    30720-sample counter with documented periods/offsets,
    release -8/sample, key on/off, noise lfsr + non, pitch
    modulation, echo ring in aram (esa/edl, edl=0 clobber,
    flg echo-write disable), 8-tap fir, feedback, evol/mvol,
    signed volumes, mute, envx/outx readback, per-voice mute
    + meters for the ui.
  - offline render api: `render(samples)` / `renderSeconds(s)`
    at 32khz stereo, cpu 32 cycles/sample.
- `js/engines/spc-player.js` — host: chunked rendering into the
  shared master gain (analyser/visualizer + background media
  route reuse), duration/fade policy from tag, seek =
  restart + fast-forward, pause position honest via seek.
- app integration: player mode loads `.spc` into the engine
  with an 8-voice mute panel; editor refuses editing and
  offers the pre-existing sample/metadata extraction.

## clean-room provenance

implemented from public hardware documentation only, cited in
the core file header: spc file format wiki, spcasm instruction
reference, snesdev wiki spc700 + s-dsp registers, sneslab brr,
anomie s-dsp doc for the envelope counter table (hardware
fact). no emulator source/tables/coefficients copied or
transliterated. gaussian kernel is fitted here (windowed
gaussian, unity-normalized), not the chip rom table.

## tests

`node tools/test-spc.js` — 20 checks, synthetic fixture only
(no copyrighted rom/music): detection, metadata, brr vectors
(shift/filter/sign-only), cpu adc/dp/loop/call/ret, mul/div/
bit ops, timer count + clear-on-read, full render nonzero +
deterministic hash, voice mute, endx/envx, adsr attack,
release slope, echo ring write + render, noise render.

real-file proof: the chiptune library already carries 258
spc files (previously filtered out of the browser/queue/urls);
they are now unhidden with an SPC filter pill. rendering the
first 40 library spcs for 3s each in node: 37/40 nonzero peak
> 0.01. the three quiet ones (spc-593 title, spc-620 sunsoft
logo, spc-622 halken logo) stay near-silent at 10s too —
short logos/intros or snapshot-restore gaps, named not hidden.

## accuracy gaps, named

- gaussian interpolation fitted, not bit-exact rom kernel.
- register write polling latency (kon/koff every 2nd sample,
  per-register pipeline points) approximated per-sample;
  key-on delay approximated at 5 samples.
- snapshot restore: envelope state, brr position, echo ring
  position, timer phase are not in the file; voices restore
  from envx at directory start. first seconds of some files
  may differ from a reference player until the driver retriggers.
- ipl rom not bundled (copyrighted code): extra ram is mapped;
  drivers that jump into ipl handshake behavior are not
  emulated. most spc drivers never do.
- timer comparator phase simplified; test register ignored;
  dsp soft-reset/mute approximated; fir overflow wrap quirk
  clamped cleanly; brr overflow clamped 16-bit then 15-bit.
- host rendering is main-thread chunked (0.25s chunks, 0.6s
  ahead, 2.5s hidden). audioworklet is the documented path
  (player-engines.md §6); core is already worklet-ready.
- browser resamples 32khz buffers; no custom polyphase yet.
- no reference-render comparison against hardware/emulator
  yet: accuracy claim is "documented behavior + synthetic
  tests", oz ear check owed on real files.

## oz test steps

1. open trackist player (preview link in report), hard refresh.
2. hamburger → open a `.spc` file from the lenovo/phone.
3. panel appears with game/duration + 8 voice buttons; press
   play. visualizer should move; tap voices to mute.
4. try a few known files: one echo-heavy, one noise-heavy,
   one with pitch modulation if known. note wrong pitch,
   missing voices, tempo drift, clicks.
5. editor mode: opening `.spc` offers extraction, never edits
   the snapshot as a song.


## library sets (.rsn) — dec 21 2026

hierarchy is game set (.rsn) -> individual .spc tracks (oz).
standing decision (nov 28): unpack .rsn at build/ingest time,
never a browser rar decoder. source was drive
`other-staging/Chiptunes` RSN folder: 263 .rsn + 1 .spc
(sample `Super Mario RPG [smr].rsn`, rar archive). bundled
library yielded only 258 spc tracks across 257 games — set
identity/track lists were lost in that build and 6 files are
unexplained (263+1 source vs 258 bundled); do not invent a
reason. browser therefore reconstructs set->tracks from game
metadata now (mostly singleton groups, honest), and future
ingestion must preserve set identity + every track, never
one-per-set.

update, same day: oz reversed the nov 28 decision ("decoder
seems like a sensible thing to have", people should drop in
their own sets). browser .rsn decoder shipped preview:
rardecode (bsd-2) wasm in a lazy worker, solid rar4 + rar5,
caps + named errors, set -> tracks in the explorer, queue
within the set. license audit (unrar restrictive, libarchive
cannot extract solid rar4), caps, limits, proof level:
docs/rsn-decoder.md. real compressed solid rar4 set on oz's
device is the remaining proof.

timer fix same slice: drivers rewrite $f1 control with same
enable bits every main-loop pass; only 0->1 enable edge resets a
timer. resetting on rewrite starved timer output (spc-590 one
tone then silence, engine bug, not ios).

## full-stage voice view — dec 21 2026

oz: spc/rsn playback should not waste the pattern grid's
screen real estate. player stage for spc (`data-engine="spc"`)
hides pattern workspace, field toggles, liner notes and the
module mixer; the 8 dsp voices fill the stage as cards
(js/spc-stage.js, dom built once/reused, canvas per voice):
decimated output waveform history (core ring, 2khz points),
envelope bar + state (atk/dec/sus/rel), pitch register +
derived brr playback rate (no invented note name — sample
tuning is the driver's), pan from signed vol l/r, srcn,
adsr/gain, noise/pitch-mod/echo-send indicators with text
labels (never color alone), mute/solo (host-owned, survives
seek). master visualizer stays in the bottom band. draw
~30fps, reduced-motion 2fps, mobile 2x4 / desktop 4x2.
module player unchanged; editor extraction unchanged.

spc->module translation remains future research only: a
snapshot has no score, and this view does not fake one.
