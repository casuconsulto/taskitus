# trackist instrument system — spec

status: prototype-informed draft, dec 13 2026. lowercase display
typography per house style; identifiers keep their code casing.

how to read this: every claim is labelled.

- **[oz]** — oz's decision, in his words or ruled by him.
- **[tacitus]** — tacitus proposal/design choice, unruled unless
  oz says otherwise. the prototype's choices are tacitus choices
  oz has not yet ratified by ear.
- **[open]** — open question, needs oz or an experiment.
- **[proved]** — the dec 13 prototype actually demonstrated it,
  with the proof level named.
- **[unproved]** — designed or assumed, not demonstrated.

## 0. provenance

- **[oz]** dec 11 2026, parked for a later design pass: actual
  synthesis instruments and drum kits, touch drum pads (pads as
  notes/samples of one kit instrument, or each pad a specific
  instrument in instrument view), consolidated into one
  instrument row in the ui but several single instruments plus
  one meta instrument in the file format, backwards compatible
  with other trackers. adsr parked with it.
- **[oz]** dec 13 2026 ~16:42: expand the synthesis environment
  to actual automatable instruments with parameters driven
  directly from inside the tracker using commands; several
  classes of instruments — a performance instrument that
  produces sound (synths), a meta instrument like drum pads that
  triggers other instruments in a predefined way, an automation
  instrument for automating parameters of certain instruments.
- **[oz]** dec 13 ~17:01: prototype one live synth + parameter
  commands first, then spec the system informed by the
  prototype. this document is that spec.
- **[oz]** dec 13 ~18:13: besides setting parameters directly,
  record automation while the song is playing (section 6.3,
  amendment same day).
- **[proved]** prototype shipped to dev/preview dec 13 evening
  (commits 5e1037a6..638717e4 on trackist-themes, cache
  live-synth-1): one live subtractive synth instrument, P/Q
  parameter commands, sampler sliders, acid demo, xrns
  extension + baked fallback. proof levels: unit suite
  tools/test-synth.js 27/27 (mock AudioContext), jsdom
  test-themes 292/292, material 131/131, keyboard 30/30,
  headless chromium boot + acid demo + playback with cutoff
  command moving a ringing voice 650hz -> 2192hz, no page
  errors. **[unproved]** sound quality/feel (oz's ear), real
  renoise loading the file, phone layout of the slider section,
  cpu under many voices.

## 1. the three classes are roles, not types

**[tacitus]** underneath, an instrument is a graph node with
three kinds of ports:

- **note in / note out** — note on/off, velocity, pan, delay.
- **param in / param out** — normalized parameter values with
  stable ids (section 3).
- **audio out** — sound into a track channel.

oz's three classes are the three port shapes that matter:

| class | ports | examples |
|---|---|---|
| performance | note in, param in, audio out | sample, live synth (subtractive/fm/additive/drum/basic), later: external/midi |
| meta | note in, note out, param in | drum kit/pads, layer, split, chord/strum/arp generator, round-robin |
| automation | param out, note in (trigger/retrigger), param in | macro, lfo, step sequencer, envelope follower, envelope |

**[tacitus]** the classes are not disjoint, and the design must
not pretend they are: a meta instrument has parameters (pad
velocity curves, arp rate), an automation instrument can target
a meta instrument's parameters, and a performance instrument can
modulate another (envelope follower, sidechain). ui presents
the class; the engine sees nodes and ports. any feature that
only works for one class should be suspected of being a port
feature in disguise.

**[open]** does the graph ever become user-visible as a graph
(patch cables), or does it stay implicit behind class-shaped
ui? tacitus leans implicit-first: bindings are lists, not
cables, until a use case demands cables.

## 2. performance instruments

### 2.1 sample (existing)

unchanged. **[tacitus]** sample instruments gain a parameter
schema too (volume, pan, transpose, finetune, loop points,
filter if/when a per-voice filter exists) so P/Q commands and
automation bindings work uniformly. **[unproved]** — prototype
did not do this; P/Q on a sample instrument is currently
ignored.

### 2.2 live synth (prototype: subtractive)

**[proved]** one engine live: osc1 + osc2 (detune, mix) + sub
-> biquad filter with env on cutoff -> waveshaper drive -> amp
adsr -> stereo pan -> track. note on/off (OFF releases), volume
column = velocity, panning column, tone portamento glides,
audition from piano/typing keyboard/nano/fields through the
same startAudition path as samples.

**[tacitus]** remaining synth-lab engines become live in this
order, each reusing its synth-gen parameter names so presets
carry over: fm (ratio/modIndex/modDecay/feedback), basic
(wave/pulseWidth), additive (partials as 8 params), drum
(models as settings, tone/decay/snap as params), sfxr last if
ever (its parameter space is a different animal).

**[open]** voice architecture per engine: native WebAudio nodes
(prototype) vs AudioWorklet dsp. nodes proved adequate for
subtractive and keep the graph inspectable; worklet buys
sample-accurate modulation and identical offline render at the
cost of a second dsp implementation to keep honest. decision
point: when fm feedback or audio-rate modulation is wanted.

**[tacitus]** structural choices (osc type, filter type, sub
octave, drum model) are *settings*, not parameters: stored,
editable in ui, not command-addressable. if a setting later
wants automation (filter type morph), it graduates to a
parameter with an enum curve — schema version bump, paramOrder
append, old songs unaffected (section 3.2).

## 3. parameter schema contract

### 3.1 definition

**[proved]** each parameter declares:

```
{ id, label, min, max, curve, default, scope, unit }
```

- `id` — stable string, camelCase, never renamed, never reused
  for a different meaning. identity is the id, full stop.
- `curve` — `linear` or `log` in the prototype (cutoff and all
  times log). **[tacitus]** add `exp` (inverse-log, for
  resonance-like feels if log proves wrong by ear) and `enum`
  only when a real parameter needs them.
- `scope` — `voice` or `instrument` (section 4.2).
- normalized space is always 0..1 through the curve; commands,
  sliders, automation bindings, and envelopes all speak
  normalized. **[proved]** byte <-> normalized <-> value
  round-trips in unit tests.

prototype schema (subtractive, in paramOrder):

| idx | id | range | curve | scope |
|---|---|---|---|---|
| 0 | cutoff | 40–12000 hz | log | voice |
| 1 | resonance | 0.5–20 q | log | voice |
| 2 | filterEnvAmt | -1..1 | linear | voice |
| 3 | filterDecay | 0.01–4 s | log | voice |
| 4 | drive | 1–4 x | linear | instrument |
| 5 | osc2Mix | 0–1 | linear | instrument |
| 6 | osc2Detune | -50..50 cents | linear | instrument |
| 7 | subLevel | 0–1 | linear | instrument |
| 8 | ampAttack | 0.001–2 s | log | voice |
| 9 | ampDecay | 0.01–4 s | log | voice |
| A | ampSustain | 0–1 | linear | voice |
| B | ampRelease | 0.01–4 s | log | voice |

**[tacitus]** scope rationale: things that shape *this note*
(filter, envelopes) are per-voice; structural mix/drive choices
are per-instrument. **[open]** oz's ear may disagree on drive
(per-voice drive is an acid staple in some rigs) — scope is a
schema field, changing it is a one-line experiment, but songs
written under one scope mean something different under the
other, so ratify before songs accumulate.

### 3.2 addressing stability

**[proved]** pattern commands carry a hex index, but the index
resolves through the *instrument's own stored `paramOrder`*
(list of stable ids saved in the file), never the current
schema position. consequences:

- reordering the schema in code: old songs unchanged.
- appending a parameter: new instruments get it in their order;
  old instruments simply don't address it until edited.
- removing a parameter from the schema: its id stays in stored
  orders, decode returns null, command is inert. no silent
  remapping to a different parameter, ever.
- max 16 addressable parameters per instrument (one hex digit).
  **[open]** if an engine outgrows 16 (additive partials +
  adsr + filter = 8+4+4 = 16 exactly, suspiciously), options:
  two-page addressing (a page-select command), or parameters
  beyond 16 are slider/automation-only. tacitus leans
  automation-only overflow; pattern commands are for the
  performable subset.

### 3.3 values in the file

**[proved]** instrument params stored by id in the extension
JSON (section 7), clamped to schema range on load, missing ids
filled from defaults. settings stored alongside.

## 4. parameter commands

### 4.1 codes

**[proved]** `P<hex idx>` set, `Q<hex idx>` slide, value
00–FF normalized. P0/Q0 = cutoff in the default order.
collision check: classic internal codes are 0x/Ex/Zx/1x first
char; P/Q first-char was unused in the effect matrix, nano,
fields, and importers. definitions generated into
js/interop/effects.js from the schema, so nano/fields pickers
and export validation name them (cutoff set/slide, ...) and
flag them unsupported for mod/xm/s3m/it export.

**[unproved]** renoise's reaction to `P0` as an effect number
in Song.xml: expected ignored/dropped (unknown effect), notes
still play the fallback sample. must be verified in real
renoise before anyone ships a song relying on graceful
degradation. if renoise errors or mangles, fallback plan:
write P/Q as a renoise-legal no-op-ish code on export with the
real commands preserved in the extension, restored on import.

### 4.2 semantics

**[proved]**

- commands apply after note columns on the line, so a command
  on a note line hits the voice that line started.
- per-voice scope, empty line: ringing (unreleased) voices of
  that instrument on that track.
- per-instrument scope: every ringing voice of the instrument
  on any track, plus runtime state applied to next notes.
  runtime state is performance state in the audio engine,
  reset on stop/load; **playback never mutates song data**
  (autosave during playback cannot bake a performance into the
  instrument).
- set: value lands at line time. slide: stepped at tick
  resolution across the line (tpl steps, normalized-domain
  interpolation, so log params sweep perceptually evenly).
- which instrument: the new voice's, else the track's last
  instrument. non-synth instrument: inert.
- cutoff set/slide takes over from the filter envelope (env
  contribution ends at the command). **[tacitus]** acceptable
  prototype semantics; the alternative (command moves the base
  the env decays to) is arguably more musical for acid lines
  where every note retriggers the env. **[open]** oz's ear:
  demo pattern retriggers notes constantly, so judge there.

**[tacitus]** not yet, deliberately: relative commands
(+/- delta), randomize, command memory (00 = repeat last, the
classic tracker convention — slide-to with memory is the
obvious candidate: Q0 00 continues last slide target/rate).
add only when a song asks.

### 4.3 interaction with classic effects

**[proved]** volume/pan/set-volume/note-cut work on ringing
synth voices; tone portamento glides. **[unproved/open]**
arpeggio, vibrato, pitch slides, retrigger, sample offset on
synth voices: currently skipped (they are playbackRate-shaped).
spec answer: pitch effects operate on osc frequency ratio —
arpeggio and vibrato are easy, retrigger means voice restart,
sample offset is meaningless and stays inert. schedule with
the second engine, not before.

## 5. meta instruments

**[oz]** drum pads triggering other instruments in a predefined
way; consolidated ui row, child instruments + meta in file
(dec 11). **[tacitus]** design:

- a meta instrument owns: kind `meta`, a list of child
  instrument indices, a mapping table, and its own parameters.
  children are ordinary instruments in the song's instrument
  list (visible, editable, playable directly); the meta row in
  the ui collapses them under one entry with expand.
- mapping shapes, in build order:
  1. **kit/pads**: note -> child (+ transpose, velocity scale,
     choke group). pads ui is a view over the mapping.
  2. **layer**: note -> several children at once (detune/
     velocity offsets per layer).
  3. **split**: note range -> child (generalizes sample
     splitMap to instruments).
  4. **generator**: chord/strum/arp — note in, timed notes out;
     parameters: pattern, rate (ticks), gate, direction.
     generator timing must be scheduler-native (events placed
     on the tick grid), not setTimeout.
- meta parameters (pad velocity curve, arp rate, layer mix)
  are schema parameters like any other: P/Q-addressable,
  automation-bindable.
- file: extension JSON on the meta instrument (kind meta,
  children, mapping, params) + fallback: **[tacitus]** meta
  instruments bake a fallback sample per mapped note region
  only if cheap; otherwise other trackers see the child
  instruments and pattern notes pointing at an instrument with
  no samples — silence where the kit was. **[open]** is silent
  degradation acceptable for meta, or is per-pad fallback
  required before meta ships? kit fallback = one sample per
  pad in a split-mapped instrument is actually the classic
  tracker drumkit shape, so probably cheap and worth it.
- recursion: meta child may be meta, depth cap 4, cycle check
  on edit and load. **[open]** does anyone actually want nested
  kits, or is depth 1 honest?

## 6. automation instruments

**[oz]** an instrument class for automating parameters of
certain instruments. **[tacitus]** it earns its existence only
as a *reusable, named, cross-track* modulator — pattern
commands already automate one parameter on one line. design:

- kind `automation`, no audio out. a modulator source plus
  bindings: list of {instrument, paramId, depth, offset,
  invert}. output = offset + depth * source, clamped 0..1
  normalized, applied at tick resolution through the same
  applyParam path as commands (one code path, three drivers:
  commands, automation, sliders).
- sources, build order: **macro** (one parameter, many
  bindings — the manual knob, P/Q on its own lines drives it),
  **lfo** (rate in ticks/beats/hz, shape, phase), **step
  sequencer** (16 steps, per-step value, length, direction),
  **envelope** (adsr triggered by notes on its track),
  **envelope follower** (audio in from a track — the sidechain
  case; needs analyser tap, exists for meters already).
- triggering: notes on the automation instrument's track
  retrigger envelope/step phase; OFF releases envelope.
  free-running lfo ignores notes. **[open]** retrigger
  semantics per source type, and whether automation tracks
  show in the pattern as ordinary tracks (tacitus: yes,
  they're tracks; the instrument is what's special).
- conflict rule when commands, automation, and sliders all
  drive one parameter: **[tacitus]** last-writer-wins per tick
  is a bug farm; instead automation output *offsets* the base
  value (instrument param or last command value), sliders edit
  base. **[open]** ratify by experiment: macro + cutoff command
  on the same line should feel predictable.
- file: extension JSON (kind automation, source, bindings,
  params). other trackers: instrument with no samples, notes
  inert. degradation is silence, which is honest.

### 6.1 xrns automation envelopes

**[proved ground truth]** reader already parses pattern-track
automation envelopes (parameterPath + raw points), playback
ignores them. **[tacitus]** playback support maps renoise
parameter paths onto trackist parameters where a counterpart
exists (track volume/pan first, then device params if/when
track devices exist), points interpolated per tick. writing
trackist automation back as renoise envelopes: only for
bindings renoise can express; the extension remains canonical.
**[open]** priority vs automation instruments — envelopes are
compatibility, automation instruments are expression; tacitus
says expression first.

### 6.2 adsr as parameters

**[proved]** amp adsr is four schema parameters on the live
synth; release reads ampRelease live at OFF. **[tacitus]**
sample instruments get the same four (per-voice gain envelope)
in the sample-schema pass, mapping to xrns modulation
envelopes / xm-it instrument envelopes on export where the
format has them, dropped-with-warning on mod/s3m. filter adsr
generalizes filterEnvAmt/filterDecay into full adsr only if
oz's ear asks; env amount + decay proved expressive enough for
the acid demo shape.

### 6.3 automation recording

**[oz]** dec 13 2026 ~18:13: besides setting parameters
directly (commands typed into the pattern), you should be
able to record automation while the song is playing.
**[tacitus]** design, unbuilt:

- **capture**: while transport plays and REC is on, moving a
  parameter slider/knob (sampler live-synth sliders first;
  later any bound control, incl. an automation instrument's
  macro) writes parameter commands into the pattern at the
  playhead. the gesture is heard live exactly as today —
  recording only adds the writing. REC off or transport
  stopped: sliders behave as now (edit base value, autosave),
  nothing is written to the pattern.
- **what gets written**: `P<idx>` set commands quantized to
  the line grid, thinned — at most one command per parameter
  per line, value = the slider position at that line (last
  sample in the line wins). a continuous sweep therefore
  becomes a staircase of sets; **[open]** whether a sweep
  should instead write one `Q<idx>` slide per line toward the
  line-end value (smoother, but slide semantics are
  tick-stepped from the previous value, so the recorded
  curve and the heard curve differ subtly). tacitus leans
  P-sets first: what you see in the pattern is what plays,
  and thinning keeps patterns readable. effect column: first
  free effect column on the instrument's track — **[open]**
  which track when the instrument plays on several (the
  track of the most recent note of that instrument? the
  cursor track?); a command on a track where the instrument
  isn't ringing still applies per scope rules (section 4.2),
  so any is correct, but predictability argues cursor track
  if it carries the instrument, else most-recent-note track.
- **overwrite vs merge**: recording over existing commands
  for the same parameter replaces them on the lines the
  gesture touches (punch-in); other parameters' commands and
  classic effects on those lines are untouched. **[open]**
  merge/offset mode (recorded value offsets existing curve)
  — deferred until punch-in proves insufficient.
- **undo**: one recording pass (playhead start to transport
  stop, or loop wrap) is one undo unit, restoring the exact
  prior effect columns. **[proved ground truth]** trackist
  has no general undo today, so this needs at least a
  scoped snapshot: effect columns of touched lines before
  first write, restored on undo. **[open]** whether that
  scoped undo ships alone or waits for general undo.
- **automation-instrument capture**: the same path records a
  macro knob's movement as P/Q commands on the automation
  instrument's own track (its parameter is the macro value),
  so a performed macro sweep becomes pattern data and the
  bindings replay it. lfo/step/envelope sources are not
  recorded — they are already data.
- **loop recording**: with pattern/range loop on, each pass
  overwrites the same lines (last pass wins), matching
  punch-in; **[open]** take-keeping (keep best pass) is out
  of scope until asked.
- **feedback**: lines written during recording flash/mark in
  the grid as the playhead passes, and the slider shows a
  recording indicator while REC + playing, so it is never
  ambiguous whether a gesture is being captured. panic
  (shift+esc) stops transport and ends the pass, keeping
  what was written.

## 7. file format and compatibility

**[proved]** prototype format, xrns:

- `TrackistInstrument` element inside the xrns `Instrument`
  element, text content JSON:
  `{kind, engine, schemaVersion, paramOrder, params, settings}`.
  unknown element to renoise (expected ignored, **[unproved]**
  in real renoise).
- baked fallback sample as samples[0], re-baked from current
  parameters at every save (writer), loop points from the
  synth-gen bake. other trackers play notes approximately;
  P/Q commands and live parameters don't exist there.
- pattern effect columns carry P/Q verbatim.
- plain xrns (no extension) imports exactly as before.
  **[proved]** round-trip unit tests both directions.
- autosave is xrns bytes in IndexedDB, so autosave round-trip
  is the same proof.

**[tacitus]** format rules going forward:

- extension JSON is versioned (`schemaVersion` per engine kind);
  readers fill defaults for missing fields, ignore unknown
  fields, never reject a song over extension content.
- meta/automation extensions follow the same element, kind
  discriminates. one extension element per instrument.
- export to mod/xm/s3m/it: synth/meta/automation instruments
  export as their fallback samples; P/Q commands flagged
  unsupported by export validation (already true) and dropped
  or converted only with user-visible warning. **[open]**
  convert cutoff commands to volume/filter-ish approximations
  per format, or drop clean? tacitus: drop clean, warn loud.
- deterministic render/export (wav bounce): same voice code
  path offline. **[unproved]** — WebAudio OfflineAudioContext
  with the prototype voice graph should work; noise-based
  engines need seeded noise for bit-determinism, or bounce is
  documented non-deterministic. **[open]** does oz care about
  bit-identical bounces? (probably not; say so in ui.)

## 8. voices, cpu, scheduling

**[proved]** mono per track (new note cuts previous voice on
the track, synth or sample), polyphony across tracks and
audition, global synth voice cap 32 with oldest-first stealing
(cut, 3ms fade). scheduler is the existing lookahead loop;
commands and slides are scheduled on AudioParam timelines at
line/tick times, so background-tab schedule-ahead (2.5s) keeps
automation sample-timed even when timers throttle.

**[tacitus]** budgets: a subtractive voice is 3 osc + 3 gain +
filter + shaper + gain + panner ≈ 10 nodes; 32 voices ≈ 320
nodes, fine on desktop, watch phones. meta generators multiply
voices — cap applies after expansion, stealing oldest across
the whole song, and the cap is a setting if oz hits it.
automation tick updates: bindings evaluated per tick in the
scheduler, not per animation frame; a binding write is one
AudioParam setValueAtTime per tick per target voice — count
bindings before adding follower-rate (audio-rate) modulation.

**[open]** per-voice vs shared filter for polyphonic synth
playing from piano (chords): prototype is per-voice filter,
correct and pricier. paraphonic shared-filter mode is a
setting candidate, not a default change.

## 9. ui surfaces

**[proved]** prototype: synth lab COMMIT AS LIVE SYNTH
(subtractive only; other engines switch tab rather than
silently bake), sampler-view slider section generated from
schema (normalized through curves, live to ringing voices,
autosave on change), [synth] tag in instrument list, ACID DEMO
button (new instrument + appended pattern, transport jumps
there), nano/fields effect lists name all 24 param commands.

**[tacitus]** next ui, in order:

1. instrument view grows a kind-aware panel: synth (sliders +
   settings), meta (mapping table / pads), automation
   (source + bindings list). sampler panel remains for sample
   kind and fallback inspection.
2. pads view for kit meta: touch-first grid, velocity by
   position/pressure where available, writes notes with the
   meta instrument when REC on (same write rules as piano).
3. nano param modes: nano already drags effect type/value;
   add param-value mode that shows the parameter name and
   normalized value for the step's P/Q command, drag adjusts
   value with the parameter's curve. **[open]** nano showing
   only params of the lane's instrument vs full list — full
   list is 41 entries now and growing; filtering by lane
   instrument is probably right.
4. pattern editor: P/Q columns render as-is (hex); tooltip/
   status line naming the parameter for the cursor's effect
   column. **[open]** inline name rendering in the grid
   (width cost) vs status line only.

mobile: slider section at phone width **[unproved]**, owed
check. drag-and-drop and theme tokens apply to new surfaces
per standing rules.

## 10. phasing

**[tacitus]** proposed order, each phase preview-first,
prod batched on oz's say:

1. **[proved]** prototype: subtractive live + P/Q + sliders +
   demo + extension/fallback. (dec 13)
2. ratify by ear: scope choices, cutoff-vs-env semantics,
   command codes. fix what oz's ear rejects while songs are
   few.
3. sample instrument schema + adsr; pitch effects on synth
   voices; fm engine live.
4. meta kit/pads (mapping + pads ui + per-pad fallback).
5. automation macro + lfo + bindings; conflict rule experiment.
6. additive/drum engines live; generator meta (arp/chord);
   step/envelope automation sources.
7. xrns envelope playback; export warnings polish; offline
   bounce.

**[open]** phase order is tacitus's guess at oz's appetite;
meta pads may outrank fm. oz reorders freely — the schema/
command/binding core is shared, so reordering is cheap.

## 11. open questions, collected

1. scope ratification: drive per-instrument vs per-voice?
   osc mix/detune/sub likewise.
2. cutoff command vs filter env: takeover (prototype) or move
   the base the env decays to?
3. real renoise: unknown extension element + P/Q effect
   numbers — ignored gracefully? (needs a renoise install
   check; fallback plan in 4.1.)
4. >16 parameters: page-select addressing or
   automation-only overflow?
5. meta silent degradation vs per-pad fallback required?
   nested meta depth?
6. automation conflict rule: offset-vs-base (proposed) vs
   last-writer-wins? retrigger semantics per source?
7. graph visibility: implicit bindings vs patch cables ever?
8. offline bounce determinism: seeded noise or documented
   non-deterministic?
9. nano param list filtering by lane instrument?
10. phase order: meta pads vs fm vs automation first?
11. automation recording (6.3): P-set staircase vs Q-slide
    per line? which track receives commands when the
    instrument plays on several? scoped undo alone or wait
    for general undo? merge/offset mode ever?

## 12. what the prototype did not prove

- sound: whether the live voice sounds like the bake, whether
  cutoff sweeps feel right, whether adsr release feels musical.
  oz's ear, on his keyboard, is the check.
- renoise compatibility in reality (only format-level
  reasoning + our own reader round-trip).
- phone: slider section layout, cpu with many voices, pads
  don't exist yet.
- long-song behavior: runtime state across pattern jumps,
  loop wraps, song-end; commands at sequence boundaries.
- export to classic formats with synth instruments present
  (validation flags P/Q; the drop/warn path is unbuilt).
- multi-instrument interplay: two synths, automation binding
  targets, meta expansion — all spec, no code.
