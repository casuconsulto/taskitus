# trackist native core + format adapters — spec draft

status: draft spec, oz approved 2026-12-21 ("all the things and
the research too", at iop). docs only; no code in this change.
lowercase, precise where it counts. seriously silly only where
the silliness is load-bearing.

decision this spec records (oz, dec 21 2026): the core model is
trackist-native. abandon the renoise shape and every other
format's shape as the ontology. other module formats are
inspiration, primarily for the complete effect vocabulary — the
`xxyy` things, subcommands, and volume-column specials — plus
the minimum voice/envelope/timing/state model required to
execute those effects faithfully. trackist custom features sit
in the same core, not bolted on. each foreign format gets an
adapter extension that reads it into core and writes core back
out within what that format can contain; where a feature cannot
be replicated directly, the adapter tries a strategy for
replicating it within the format's constraints, and where no
strategy works, it says so in a loss report. never silent.

this spec supersedes §3 ("song model — verbatim") of
`docs/tck-format.md`. the .tck container, determinism,
extensions, security, and loss-report sections of that spec
stand; what changes is what `song.json` contains: the native
core model defined here, not a field-for-field mirror of
`js/model.js`. §3 of the .tck spec is retained as history until
oz ratifies this draft, then amended to point here.

spc is excluded from core. spc and classic game-music formats
are player engines (`docs/player-engines.md`), not song
adapters: no fake pattern grid, no dsp snapshot pretending to
be a song. extraction (metadata/samples) creates a new editable
song through the normal core; it never claims the original was
editable.

## 1. current state, verified from source (dec 21 2026)

claims below were read out of the tree at `f358d319`, not
remembered. they are the migration starting point (§11).

- `js/model.js` (208 lines) is explicitly "renoise song model
  for .xrns 2.8": `Song.docVersion`, `global` with
  bpm/lpb/tpl/octave/signature/playbackEngineVersion, track
  types `SequencerTrack|SequencerGroupTrack|
  SequencerMasterTrack|SequencerSendTrack`, note columns as
  editor strings (`"C-4"`, `"OFF"`, hex pairs, `".."`), effect
  columns as `{number, value}` strings, and xrns round-trip
  scaffolding on the model itself: `rawNode` on sequence
  entries/tracks/instruments/samples/patterns/pattern-tracks,
  `rawXmlDoc` and `extraZipFiles` on the song.
- `js/interop/effects.js` (851 lines) is a code-string matrix,
  not a semantic catalog: `EFFECT_DEFINITIONS` keyed by
  two-character strings with aliases, per-format
  `{supported, cmd}` entries, `FORMAT_LIMITS`,
  `translateImportEffect`, `translateItVolumeColumn`,
  `validateSongForExport`, `getExportCompatibilityMatrix`.
  collisions prove strings cannot be identity: `0G` is both
  tone portamento and (as alias of `10`) global volume; `14`
  is note cut while xm key-off needs a synthetic `14_XM` key;
  `0D` is pattern break and alias of portamento down. trackist
  parameter commands `P<idx>`/`Q<idx>` are injected into the
  same table from the synth schema.
- import translation is partial and lossy in known places.
  it: `translateImportEffect` returns null (drop) for tempo
  slides, most `Sxx` subcommands (glissando, finetune,
  waveform, envelope, midi), `W` global volume slide, `Y`
  panbrello, `Z` midi macro/filter; `N` channel volume slide
  is approximated as volume slide; `U` fine vibrato as
  vibrato; tremor/pan-slide/global-volume are preserved as
  codes the engine ignores. s3m: only a subset of letters is
  mapped semantically, the rest fall through to letter codes;
  most `Sxx` subcommands collapse to `0E`. mod/xm: raw command
  numbers pass through as hex strings.
- format behaviour leaks into core playback: `js/audio.js`
  keys arpeggio order on `song.global.sourceFormat === 'xm'`,
  timing on `song.global.isTrackerTiming`, speed/tpl fields
  are stamped onto `global` by parsers. effect execution is
  string matching (`f.num === '0R'`, `f.num === 'ED'`, …) with
  memory in ad-hoc maps (`lastTonePortaSpeed`).
- adapters today: xrns read/write (`js/reader.js`,
  `js/writer.js`, outside `interop/`, privileged via raw xml),
  mod/xm/s3m parse+write, it parse only, spc
  metadata/sample extraction only. `js/interop/index.js`
  dispatches by magic bytes; export validates then throws on
  any unsupported effect/channel/instrument/pattern excess —
  strict-only, no transform/approximate/bake strategies, no
  structured loss report. `loadWarnings` on the song is the
  one existing structured-ish channel and the seed of §9.
- instruments: `kind: 'sample'|'synth'` with baked fallback
  sample and xrns extension element; `splitMap` key/velocity
  ranges; no envelopes in the model (xrns automations parsed,
  not played), no adsr, no kit/meta yet
  (`docs/instrument-system-SPEC.md` is the direction).
- tests that exist and must keep passing through migration:
  `tools/test-it.js`, `test-xrns-guards.js`, `test-arp-timing.js`,
  `test-synth.js`, `test-keyboard.js`, `test-panic.js`,
  `test-pattern-perf.js`, `test-themes.js`, `test-browser.js`.

## 2. ontology rules

1. **core is a superset of semantics, not a union of
   encodings.** every musically meaningful operation any
   supported format can express has exactly one native
   representation. two formats' spellings of the same operation
   map to the same core effect; one format's spelling of two
   operations (xm `14` key-off vs note cut, it volume-column
   ranges) maps to two.
2. **identity is a stable namespaced string, never a code.**
   effect ids look like `pitch.arpeggio`, `volume.slide`,
   `voice.retrigger`, `structure.pattern-loop`,
   `param.set`. editor hex/letter codes are a view encoding
   chosen per theme/format-compat display mode. renaming a
   display code never changes a song.
3. **typed values with units.** pitch in cents, time in
   rational ticks, volume/pan as normalized floats with stated
   reference, rates in stated units per tick. a bare `0x40`
   never crosses the adapter boundary; the adapter converts
   units and records the original in provenance (§9.4).
4. **execution semantics are data, not format flags.** tick-0
   policy, rate curve, phase behaviour, memory scope, and
   arp order are fields on the effect invocation or the song's
   semantics profile (§5.3). `sourceFormat` must not steer
   playback; if imported behaviour differs, the adapter writes
   the differing semantics into core explicitly.
5. **provenance is quarantined.** raw foreign payloads (xrns
   xml subtrees, it midi macros, unknown chunks) live in
   namespaced extensions attached to the song/node they came
   from. core playback and editing never read them. stripping
   all extensions yields a song that still plays, possibly
   degraded, with the degradation declared.
6. **promotion rule.** core gets anything musically semantic
   and reusable. format accidents, hardware register dumps,
   container metadata, and one-off macro payloads stay in
   extensions until they earn promotion by being needed by a
   second format or by trackist itself. this is the brake on
   "support all unique things" becoming an infinite ontology;
   the effect vocabulary is exempt from the brake — it is the
   stated point.
7. **the editor is a view.** grid strings, hex pairs, column
   visibility, nano view, piano scales are projections of
   core. nothing exists only as a display string.
8. **no privileged adapter.** xrns is one adapter among
   equals. if core cannot represent something xrns contains,
   that is a core gap to fix or an extension to declare, not a
   reason to keep raw xml on the model.

## 3. core song model

shapes below are the spec; field names are proposals oz can
rename before implementation, semantics are the commitment.
types are written typescript-ish for precision; implementation
language stays plain js modules.

```ts
type Id = string;            // stable, unique within song
type Cents = number;         // integer millicents in files, see §4.1
type Tick = Rational;        // {num, den}, ticks within a line
type Norm = number;          // 0..1 unless stated signed

interface Song {
  coreVersion: 1;
  identity: Identity;        // title, artist, message, origin, ids
  timing: Timing;            // §6
  semantics: SemanticsProfile; // §5.3 defaults for the song
  tracks: Track[];           // §7.1, ordered, includes master/buses
  instruments: Instrument[]; // §8
  patterns: Pattern[];       // §7.2
  sequence: SequenceEntry[]; // §7.3 order list
  automation: AutomationLane[]; // §7.4, song-scoped lanes
  extensions: Record<string, unknown>; // quarantined, §9.4
}
```

every node that an adapter, loss entry, or editor selection may
need to point at carries an `Id`. ids are song-local, assigned
deterministically on import (adapter + ordinal) so diffs and
loss reports are stable; user edits mint fresh ids. positional
indices (track 3, pattern 12) are display/order facts, never
identity — pattern-break targets, group parents, kit members,
and automation targets reference ids.

### 3.1 identity and metadata

title, artist, message/liner notes, created/modified, license,
origin `{format, semanticId, sourceHash}` for share identity
survival, plus free metadata map for format fields that are
genuinely metadata (tracker name/version, etc.). metadata
never steers playback.

## 4. pitch, time, and value types

### 4.1 pitch

pitch is **note + cents**, stored as integer millicents
(thousandths of a cent) relative to a stated reference, or
equivalently absolute millicents from midi note 0. rules:

- a note event carries `pitch: {midi: number, cents: number}`
  where `midi` is the nearest 12-tet note for display/legacy
  export and `cents` ∈ (-60000, +60000] millicents is exact.
  absent cents = 0. microtonal scales (maqam, raga, just
  intonation, edo, gamelan, bohlen-pierce) are just
  note+cents pairs; an optional song scale object is authoring
  metadata only.
- sample/instrument tuning composes additively in cents:
  base note, transpose, finetune (any format's finetune unit
  converts to cents at the adapter boundary), pitch envelope,
  vibrato/porta state. playback rate is `2^(cents/120000)`.
- frequency-domain formats (mod period table, xm amiga vs
  linear frequencies) convert at import: the adapter computes
  the pitch the period denotes under that format's rules and
  stores cents; the period itself is provenance. portamento
  rates defined in period units convert to cents/tick under a
  stated approximation (§10) because period-space slides are
  not constant in cents-space — the conversion choice is part
  of the semantics profile, not a silent fudge.

### 4.2 time

- musical time is lines and ticks. a line has a tick count
  from timing state (§6); positions inside a line are rational
  ticks (`{num, den}`) so note delay, retrigger intervals, and
  delay-column values from any format land exactly (xrns delay
  0–255 of a line, it/ed tick delays, nanoloop steps).
- absolute time (seconds) is derived, never stored, except in
  baked/rendered artifacts. tempo/speed changes are events in
  the sequence (§6), so duration is a computation over the
  song, and seeking/looping are well-defined.
- swing/groove, when added, is a timing transform on tick
  positions, declared in timing, not baked into events.

### 4.3 volume, pan, and rates

- volume is normalized float, 1.0 = format's nominal full
  (xm/it 64, xrns 0x80 column, mod 64). values above 1.0 are
  representable where a format allows (xrns column to 0x80 is
  1.0 by definition here; amplification lives in track/
  instrument gain fields, stated separately).
- pan is signed float, -1 left, 0 centre, +1 right, plus an
  explicit `surround` flag where it exists (it channel pan
  100). coarse pan steps (mod hardware l/r, it s8x) convert to
  the float they denote; quantization is an export concern.
- slide rates are per-tick deltas in the target unit
  (cents/tick, volume/tick, pan/tick) with a curve field
  (§5.2). format units (period/tick, 1/64 volume/tick, xm
  linear pitch units) convert at the boundary.

## 5. effects: the semantic catalog

### 5.1 invocation shape

an effect occurrence in a pattern is:

```ts
interface Effect {
  id: Id;
  kind: EffectKind;          // 'pitch.arpeggio', §5.4 catalog
  params: Record<string, number | string | boolean>;
  scope: 'voice' | 'channel' | 'track' | 'global' | 'structure';
  at: Tick;                  // offset within the line, default 0
  semantics?: Partial<SemanticsProfile>; // overrides song defaults
  provenance?: ProvenanceRef; // adapter + original encoding, §9.4
}
```

combined legacy commands (tone-porta+volume-slide,
vibrato+volume-slide) import as **two core effects** with a
shared `groupId`, because core has no column-count scarcity.
export to a one-effect-column format re-combines where a
combined spelling exists, else applies §10 strategies. the
same applies to volume-column specials: they are effects with
`provenance.column = 'volume'`, not a separate species.

### 5.2 parameters and memory

- every catalog entry declares typed params with units and
  ranges (e.g. arpeggio `{xCents, yCents}`, retrigger
  `{intervalTicks, volumeMod}` where volumeMod is an enum of
  the it/qxx table, not a nibble).
- **memory is explicit.** legacy "parameter 0 recalls last
  value" is an adapter encoding: on import, a zero parameter
  either resolves to the remembered value (written out in
  core, provenance notes the recall) or becomes
  `params: {recall: 'channel:pitch.vibrato'}` where the
  distinction is audible under later edits. default: resolve
  on import, because core songs should mean what they say;
  the recall form exists for exact round-trip mode (§9.5).
  memory scope (per channel, per effect family, shared
  nibble pairs like it h/u vibrato speed) is declared per
  catalog entry.
- waveform selections (vibrato/tremolo/panbrello shape,
  retrigger phase, glissando on/off, finetune set) are
  channel state set by effects, modelled as state effects in
  the catalog, not hidden engine flags.

### 5.3 semantics profile

behaviour that differs between formats for the same operation
is data:

```ts
interface SemanticsProfile {
  tick0: 'apply' | 'skip';        // slides/lfo on tick 0
  arpOrder: 'xy' | 'ft2';         // verified: xm differs, audio.js
  slideCurve: 'linear-cents' | 'linear-period' | 'linear-frequency';
  lfoPhase: 'reset-on-note' | 'continuous' | 'reset-on-effect';
  portaTarget: 'note' | 'note+finetune';
  retriggerEnvelope: 'restart' | 'continue';
  volumeSlideTick0: boolean;
  // extended per catalog entry as differences are found
}
```

song carries the profile its origin format implies; new songs
get trackist defaults. an effect may override per-invocation.
this replaces `sourceFormat`/`isTrackerTiming` branching in
the engine: the engine reads semantics, never provenance.

### 5.4 catalog by family, with format provenance

provenance columns: which formats spell this operation
(mod/xm/s3m/it/xrns; `t` = trackist custom). "today" notes the
verified current-code status where it matters. the catalog is
the completeness contract: an adapter claiming a format must
account for every row that format spells, by mapping,
transform, or declared loss. subcommand families (mod/xm `exy`,
s3m/it `sxy`, xrns two-letter codes) are rows, not footnotes.

#### pitch

| core kind | params | spelled by | notes |
|---|---|---|---|
| `pitch.arpeggio` | xCents, yCents | mod 0, xm 0, s3m j, it j, xrns 0j | order is semantics (§5.3); today xm order keyed on sourceFormat |
| `pitch.porta-up` / `pitch.porta-down` | centsPerTick | mod 1/2, xm 1/2, s3m f/e, it f/e + vol-col e/f, xrns 0u/0d | period-space origin converts per §4.1 |
| `pitch.tone-porta` | centsPerTick, target from note | mod 3, xm 3, s3m g, it g + vol-col g table, xrns 0g | memory; glissando state applies |
| `pitch.fine-porta-up/down` | cents (once) | mod/xm e1/e2, s3m/it f/e fine forms, xrns e1/e2 | tick-0 only semantics |
| `pitch.extra-fine-porta` | cents, direction | xm x (21) | smallest unit; export quantizes |
| `pitch.vibrato` | rate, depthCents, waveform ref | mod 4, xm 4, s3m h, it h/u + vol-col h, xrns 0v | u = fine depth scale; vol-col h borrows remembered speed — memory scope case |
| `pitch.set-finetune` | cents | mod/xm e5, s3m/it s2x, xrns e5 | microtonal export vehicle; 12.5-cent steps legacy |
| `pitch.glissando` | on/off | mod/xm e3, s3m/it s1x | channel state |
| `pitch.vibrato-waveform` | shape, retrigger flag | mod/xm e4, s3m/it s3x | channel state |
| `pitch.auto-vibrato` | rate, depth, sweep | xm instrument, it instrument | instrument property (§8), listed here so it is not lost |

#### volume and gain

| core kind | params | spelled by | notes |
|---|---|---|---|
| `volume.set` | value | mod c, xm c + vol-col, s3m/it vol-col, xrns column | scope voice vs channel is a param, formats differ |
| `volume.slide` | deltaPerTick | mod a, xm a + vol-col, s3m d, it d + vol-col c/d | tick-0 policy differs |
| `volume.fine-slide-up/down` | delta (once) | mod/xm ea/eb, s3m/it d fine forms, it vol-col a/b | |
| `volume.tremolo` | rate, depth | mod 7, xm 7, s3m r, it r, xrns 0t | waveform state e7/s4x |
| `volume.tremor` | onTicks, offTicks | xm t (1d), s3m i, it i | today preserved-but-ignored on it import |
| `volume.channel-set` | value | it m, xrns track gain | today mapped onto 0c; core separates channel from voice |
| `volume.channel-slide` | deltaPerTick | it n | today approximated as volume.slide — must become exact |
| `volume.global-set` | value | xm g (10), s3m v, it v, xrns master | today preserved-but-ignored on it import |
| `volume.global-slide` | deltaPerTick | xm h (11), s3m w, it w | today dropped on it import (code collision) |
| `volume.fade-out` | rate | xm/it instrument fadeout | instrument property, key-off driven |

#### pan

| core kind | params | spelled by | notes |
|---|---|---|---|
| `pan.set` | value, surround? | xm 8, s3m x, it x + vol-col + s8x coarse, xrns column/0p | mod has no pan effect; hardware channel pan is track state (§7.1) |
| `pan.slide` | deltaPerTick | xm p (19), it p | today preserved-but-ignored on it import |
| `pan.panbrello` | rate, depth, waveform | it y | today dropped on it import |
| `pan.coarse-set` | step | mod/xm e8, s3m/it s8x | imports as pan.set with quantized value; distinct row so export can re-quantize honestly |

#### voice and sample

| core kind | params | spelled by | notes |
|---|---|---|---|
| `voice.note-on` | pitch, instrument ref, velocity? | all | the note column itself, typed |
| `voice.note-off` | release mode | xm key-off note + k (14), it note-off/fade, xrns off | distinct from cut; envelope release |
| `voice.note-cut` | atTick | mod/xm ec, s3m/it scx, it cut note, xrns 14 | today 14/xm-k collision, §1 |
| `voice.note-delay` | ticks | mod/xm ed, s3m/it sdx, xrns delay column | rational tick (§4.2) |
| `voice.retrigger` | intervalTicks, volumeMod enum | mod/xm e9, s3m/it q, xm r (1b) | qxx volume table is an enum param |
| `voice.sample-offset` | frames or fraction | mod 9, xm 9, s3m o, it o, xrns 0s | units differ (256-frame units vs fraction); core stores frames + fraction-of-sample, adapter converts; high-offset extensions (it sa x / offset memory) declared per adapter |
| `voice.envelope-position` | position | xm l (15) | today no engine home |
| `voice.invert-loop` | — | mod ef | format accident candidate: extension unless promoted; listed so the decision is explicit |

#### timing and structure

| core kind | params | spelled by | notes |
|---|---|---|---|
| `timing.set-speed` | ticksPerLine | mod/xm f<32, s3m a, it a | split from tempo; legacy fxx conflates them |
| `timing.set-tempo` | bpm | mod/xm f≥32, s3m t, it t≥20 | |
| `timing.tempo-slide` | deltaPerTick | it t0x/t1x | today dropped on it import |
| `structure.jump` | sequence index | mod/xm b, s3m b, it b, xrns zb | target by id + index snapshot |
| `structure.pattern-break` | line | mod/xm d (bcd), s3m c, it c (hex) | bcd vs hex is adapter encoding, core stores line number; today it>99 rows dropped |
| `structure.pattern-loop` | count, loop-start marker | mod/xm e6, s3m/it sbx, xrns zl | start marker is its own row state, not count 0 hack in core |
| `structure.pattern-delay` | lines/ticks | mod/xm ee, s3m/it sex, xrns ze | |
| `structure.row-delay` | ticks | s3m/it s-ex variants per format | declare per adapter where distinct from pattern-delay |

#### filter, device, and parameter

| core kind | params | spelled by | notes |
|---|---|---|---|
| `filter.set-cutoff` / `filter.set-resonance` | normalized, curve ref | it z7x/z8x via midi macros, xrns device params, t synth params | it spelling goes through macro table — adapter resolves macro to semantics, macro payload is provenance |
| `param.set` / `param.slide` | target ref, value/delta, curve | t p/q commands, xrns device/automation params | target is a typed parameter reference (§8.3), never an index into a schema array |
| `device.macro` | macro id | it zxx | extension-backed: core records invocation, payload quarantined unless resolved to filter/param rows above |

#### trackist custom (core-native, no legacy spelling)

cents pitch (§4.1), synth/kit/meta instruments (§8), adsr and
general envelopes (§6.2), automation lanes (§7.4), scale
metadata, parameter commands above, and future generative
commands enter as catalog rows with `t` provenance and export
strategies (§10) from day one. a custom feature without a
declared export strategy does not ship; that is the rule that
keeps "native" from meaning "trapped".

## 6. timing, voices, envelopes, and state

the minimum non-effect model that makes the catalog executable
faithfully. anything beyond this minimum needs its own
justification under the promotion rule (§2.6).

### 6.1 timing

```ts
interface Timing {
  bpm: number;               // initial tempo
  ticksPerLine: number;      // initial speed
  linesPerBeat: number;      // authoring grid, xrns lpb
  signature: {num: number, den: number};
  // tempo/speed changes are structure/timing effects in
  // patterns; timing here is only the initial state.
}
```

legacy speed/tempo conflation (fxx threshold) is resolved by
adapters into `timing.set-speed` vs `timing.set-tempo`.
tracker-timing vs bpm/lpb timing is not a mode flag: line
duration derives from bpm + linesPerBeat, tick duration from
ticksPerLine, and adapters set initial values that reproduce
the source (mod/xm/s3m/it: bpm = tempo, ticksPerLine = speed,
linesPerBeat chosen so line duration matches; the exact
identity is pinned by conformance tests, §12).

### 6.2 envelopes

one envelope type for volume, pan, pitch, and filter, used by
instruments and automation:

```ts
interface Envelope {
  points: {at: Tick | Seconds, value: number, curve: 'lin'|'exp'|'step'}[];
  sustain?: {start: number, end: number};  // point indices
  loop?: {start: number, end: number};
  release: 'continue' | 'jump-to-release' | 'fade';
  fadeRate?: number;         // it/xm fadeout
}
```

xm volume/pan envelopes, it volume/pan/pitch/filter envelopes
(including sustain/loop points and release behaviour), xrns
instrument envelopes and pattern automations, and trackist
adsr (a four-point envelope with named roles) are all this
type with different point counts. envelope position effect
(§5.4) addresses points by index. adsr is authoring sugar over
the same structure, not a second system.

### 6.3 voices and note actions

a channel is a lane; a voice is a sounding instance. core
separates them because it nna and xrns note columns require
it:

```ts
interface VoicePolicy {
  onNewNote: 'cut' | 'continue' | 'off' | 'fade';   // it nna
  duplicateCheck: 'none' | 'note' | 'sample' | 'instrument'; // it dct
  duplicateAction: 'cut' | 'off' | 'fade';          // it dca
  maxVoices?: number;
}
```

policy lives on the instrument (it) with channel override.
note-off, note-cut, and fade are distinct voice terminations
everywhere in core and engine; formats that conflate them
declare the conflation on export. background voices (nna
continue) remain addressable by channel effects only where
the source format says so — that reach is a semantics field,
not an assumption.

### 6.4 channel and global state

state that effects read/write, declared once, owned by the
engine, initialized from song data:

- per channel: volume, pan (+surround), filter cutoff/
  resonance, glissando, waveform selections, effect memory
  slots (per catalog memory scope), pattern-loop start/count,
  last note/instrument for tone-porta and recall.
- global: global volume, tempo, speed, pattern delay/loop
  counters.
- initial channel volume/pan (s3m/it channel defaults, mod
  hardware pan, xrns track volume/pan) are track fields
  (§7.1), so a song's starting state is data, not parser
  side-effects. global volume/mix level (it global/mix,
  s3m global) are song fields.

## 7. tracks, patterns, sequence, automation

### 7.1 tracks

```ts
interface Track {
  id: Id;
  name: string;
  role: 'channel' | 'group' | 'master' | 'send';
  parentId?: Id;             // group membership
  sends?: {targetId: Id, level: Norm}[];
  gain: number; pan: number; // initial state, §6.4
  mute: 'active' | 'mute' | 'off';
  solo: boolean;
  columns: {note: number, effect: number}; // authoring view hint
  devices: Device[];         // §8.3 parameter targets, may be empty
}
```

xrns group/master/send tracks, mod/xm/s3m/it flat channels,
and trackist buses are this one type. column counts are a
view hint; core events are not stored per column (§7.2), so
column scarcity is purely an export constraint.

### 7.2 patterns

```ts
interface Pattern {
  id: Id;
  name: string;
  lines: number;
  lanes: Record<Id /*trackId*/, Lane>;
}
interface Lane {
  events: Event[];           // sparse, sorted by (line, tick)
  aliasOf?: Id;              // xrns pattern-track alias
}
type Event =
  | {line: number, at: Tick, type: 'note', pitch?, instrumentId?,
     velocity?, delay?: Tick}
  | {line: number, at: Tick, type: 'effect', effect: Effect};
```

events, not cells. a legacy cell (note+instrument+volume+
pan+delay+effect) imports as a note event plus zero or more
effect events at the same position, grouped by `groupId`.
the grid editor projects events back into columns; two
effects on one line in one lane is normal core data and only
becomes a problem at a one-column export (§10). unused
patterns are kept; dropping them is an export strategy with a
loss entry, never an import behaviour (today's s3m writer
drops them silently — that becomes a reported strategy).

### 7.3 sequence

ordered entries `{patternId, sectionName?, isSectionStart,
mutedTrackIds[]}`. jump/break/loop effects reference sequence
positions; adapters resolve format order indices (including
it `+++`/`---` skip/end markers and s3m order quirks) into
entries plus declared losses where a marker has no core
meaning. repeat/shuffle/queue are player state, not song data.

### 7.4 automation

song-scoped lanes `{target: ParamRef, points: Envelope,
scope: {patternId} | {sequenceRange} | 'song'}`. xrns pattern
automations import here (today: parsed, not played — playing
them is an engine task this model unblocks). automation and
parameter effects write the same parameter space; precedence
(effect wins within its line, automation resumes after) is
pinned here and tested, not left to implementation weather.

## 8. instruments and samples

```ts
interface Instrument {
  id: Id;
  name: string;
  kind: 'sample' | 'synth' | 'kit' | 'meta';
  voicePolicy: VoicePolicy;          // §6.3
  envelopes: {volume?: Envelope, pan?: Envelope,
              pitch?: Envelope, filter?: Envelope};
  autoVibrato?: {rate: number, depthCents: number, sweepTicks: number};
  fadeRate?: number;
  // kind-specific:
  samples?: Sample[];                // sample kind
  keymap?: KeymapEntry[];            // sample kind
  synth?: SynthParams;               // synth kind, schema'd params
  pads?: {pitch: Pitch, instrumentId: Id}[];   // kit
  members?: Id[];                    // meta
  fallbackSampleId?: Id;             // baked render, §10
}
interface Sample {
  id: Id;
  name: string;
  data: SampleData;          // content-addressed bytes + format
  basePitch: Pitch;          // note+cents the sample sounds at
  gain: number; pan: number;
  loop: {mode: 'off'|'forward'|'backward'|'pingpong'|'release',
         start: number, end: number};  // frames
  defaults: {volume?: number, pan?: number}; // it sample defaults
  beatSync?: {lines: number};
}
interface KeymapEntry {
  sampleId: Id;
  noteRange: [number, number];       // midi, before cents
  velocityRange: [number, number];
  basePitchOverride?: Pitch;         // it note/sample remapping
}
```

- xm multi-sample keymaps, it instrument note/sample tables
  (including per-note sample+base-note remap), xrns split
  maps are `keymap`. it instruments with no sample table
  (sample-mode songs) import as one-sample instruments with
  provenance saying so.
- sample data is bytes + declared format (pcm8/16, float,
  flac, vorbis…); decoding is engine work. compressed it
  samples decode at import (adapter owns its decompression
  bugs — spooky cavern, dec 21, was exactly this) and the
  original bytes may ride in provenance for exact re-export.
- synth parameters are schema'd named values with curves
  (`docs/instrument-system-SPEC.md` §3 stands); kit/meta as
  specified there and in .tck §5.4. cycles are invalid.
- opl/adlib instruments (s3m) and plugin instruments (xrns)
  are `kind: 'synth'` with a named engine schema or
  extension-backed with fallback sample; they are never
  silently flattened to a sample at import.

### 8.3 parameter references

`ParamRef = {ownerId: Id, path: string}` addressing track
gain/pan, device parameters, instrument synth parameters,
global tempo/volume. parameter effects and automation target
refs, so renaming/reordering a schema cannot retarget a song
(today's `P<idx>` index-into-paramOrder is an encoding the
xrns adapter translates, not core identity).

## 9. adapter contract

### 9.1 interface

```ts
interface SongAdapter {
  format: string;                    // 'mod' | 'xm' | 's3m' | 'it' | 'xrns' | 'tck'
  extensions: string[];
  detect(buf: Uint8Array): 'yes' | 'no' | 'maybe';
  capabilities: CapabilityManifest;  // §9.2, static + versioned
  read(buf: Uint8Array, opts: ReadOptions): Promise<ReadResult>;
  write?(song: Song, opts: WriteOptions): Promise<WriteResult>;
}
interface ReadResult {
  song: Song;
  report: ReportEntry[];     // warnings, interpretations, losses
}
interface WriteResult {
  bytes: Uint8Array;
  report: ReportEntry[];     // every degradation applied, §9.3
}
```

read-only adapters (it today) declare `write: undefined` in
the manifest; the ui says "import only" instead of failing at
export time. detection is magic-first, extension as hint,
exactly as `importModule` behaves today; the dispatch table
becomes the adapter registry and spc registers as a player
engine, not here.

### 9.2 capability manifest

static, declarative, versioned with the adapter:

```ts
interface CapabilityManifest {
  format: string; version: number;
  read: boolean; write: boolean;
  limits: {channels, instruments, patterns, linesPerPattern,
           noteColumns, effectColumns, sequenceLength, ...};
  effects: Record<EffectKind, 'exact' | 'transform' |
                             'approximate' | 'bake' | 'none'>;
  features: Record<string, 'exact'|'transform'|'approximate'|
                           'bake'|'none'>; // envelopes, nna, cents, kit…
  sampleFormats: string[];
}
```

the manifest is the contract the export ui, validator, and
conformance suite all read. `FORMAT_LIMITS` and the
supported-flags in `effects.js` are its embryo. a capability
claim without a conformance test (§12) is a lie the suite
must catch; manifest entries and tests land together.

### 9.3 reports and loss entries

one structured type for import warnings, interpretation
notes, and export degradations:

```ts
interface ReportEntry {
  kind: 'loss' | 'approximation' | 'transform' | 'warning' | 'info';
  feature: string;           // effect kind or feature key
  strategy: 'exact'|'transform'|'approximate'|'bake'|'omit';
  locations: {patternId?, trackId?, line?, count: number};
  detail: string;            // human, lowercase, specific
  audible: 'none' | 'minor' | 'major' | 'unknown';
}
```

`loadWarnings` strings migrate into this shape. counts are
aggregated with sample locations, not one entry per cell.
the ui shows the report before/at export and after import;
"never silent" means the report exists even when empty, so
absence of loss is itself a stated fact.

### 9.4 provenance and extensions

each adapter may attach `extensions[format]` payloads at song
or node level: original encodings, unknown chunks, raw xml
subtrees, macro tables, original sample bytes. rules from
.tck §7 stand: namespaced, preserved on round-trip through
.tck, strippable without breaking playback, never read by
core/engine/editor. provenance refs on effects (§5.1) point
into this store; they are evidence, not semantics.

### 9.5 read/write options

read: `strict` (reject recoverable corruption) vs `recover`
(today's loadWarnings behaviour, default), `preserveRaw`
(keep provenance payloads), `resolveMemory` (default true,
§5.2). write: policy (§10.1), `exactRoundTrip` (prefer
provenance encodings where core is unchanged — an
optimization, never a correctness requirement), target
version/variant where formats have dialects (mod channel-count
tags, xm version, it instrument vs sample mode).

## 10. degradation: strategies and policies

### 10.1 ladder and policies

per feature occurrence, in order of preference:

1. **exact** — format contains it directly.
2. **transform** — equivalent construction inside the format:
   split/combine effects across columns, expand patterns,
   duplicate instruments/samples, convert envelopes to effect
   sequences, remap channels.
3. **approximate** — quantize or substitute with bounded,
   stated error: cents→finetune steps, filter→volume/pan
   gestures, nna→extra channels.
4. **bake/render** — render to samples or effect streams:
   synth/meta/kit→samples, automation→effects, extra
   tracks→mixdown stems.
5. **omit** — drop, with a loss entry naming feature,
   locations, and audible consequence.

export policies choose how far down the ladder the adapter
may go without asking: **strict** (exact only, refuse
otherwise — today's throw, but with the full report instead
of first-error), **best-effort** (transform + approximate,
report everything; default), **bake** (all five, for
"make it play in that tracker" exports). policy is per-export
and remembered per format; the report is shown under every
policy.

### 10.2 strategies by feature class

| feature | transform | approximate | bake / omit |
|---|---|---|---|
| cents pitch | e5/s2x finetune per note where column exists | quantize to 12.5-cent steps, report max error | bake detuned samples; omit → nearest note, major if melodic |
| extra effect columns | combine known pairs (05/06), move to volume column, split line across patterns | drop lowest-priority effect per line, stated priority order | render lane to sample |
| extra note columns / voices | extra channels if budget allows | nna continue→cut | mixdown stems |
| envelopes | xm/it envelope points resampled to format grid; xrns automation→envelope | envelope→volume/pan effect sequence per line | bake into sample |
| adsr | xm/it volume envelope approximation | effect sequence | bake |
| synth/kit/meta | kit→member instruments + note remap; meta→members | synth→fallback sample (already the xrns strategy) | bake per-note samples |
| filter/param | it z-macros, xrns device params | cutoff→volume/tremolo gestures (declared crude) | bake |
| automation | parameter effects per line | line-quantized effects | bake |
| channels/instruments/patterns over limit | merge identical patterns/instruments, drop unused (reported) | channel fold by stated rule | mixdown; omit overflow with major loss |
| sample format | convert pcm depth/rate, it compression on write | resample/downmix stereo | — |
| structure (jump/loop/delay) | expand loops/delays into sequence/patterns | clamp break line to format max | flatten sequence |
| global/channel volume | fold into voice volumes per line | static fold at song start | omit, minor/major by use |
| tremor/panbrello/pan-slide | effect-sequence emulation per tick where columns allow | tremolo/pan-set substitution | omit, minor |
| tempo slide | set-tempo per line | set-tempo per pattern | omit |

priority order when something must give (columns, channels):
structure > note events > pitch effects > volume/pan effects
> parameter/filter > metadata. adapters may refine per format
in their manifest; they may not invert silently.

## 11. migration: strangler plan

no big-bang rewrite. each phase ships, keeps the library
playing, and is revertible. current model and core coexist
behind a conversion layer until phase 5.

- **phase 0 — catalog + manifest as data.** extract §5.4 into
  a machine-readable catalog module; generate today's
  `EFFECT_DEFINITIONS`-shaped view from it so nothing changes
  behaviourally. capability manifests for the five adapters
  describing today's truth, including known drops (§1).
  conformance harness (§12) lands here, red where today is
  lossy, so the debt is measured before it is paid.
- **phase 1 — adapter contract wrap.** existing parsers/
  writers behind §9.1 interface; `loadWarnings`→report
  entries; export policies with strict = today's behaviour,
  best-effort initially = strict + report. xrns moves into
  the registry as an equal; raw xml moves to
  `extensions.xrns`.
- **phase 2 — core model beside the old.** `js/core/` model +
  converters old→core and core→old, lossless for everything
  the old model can say (strings parse to typed values;
  unparseable strings are converter errors with locations,
  not silent `..`). editor/player still on old model;
  round-trip property tests over the whole library.
- **phase 3 — engine on core.** playback reads core events +
  semantics profile; `sourceFormat`/`isTrackerTiming`
  branching deleted, replaced by profile fields adapters now
  write. arp-timing, it, panic, synth suites are the gate;
  reference renders (§12) compared before/after.
- **phase 4 — adapters write core natively.** parsers emit
  core directly, filling catalog rows currently dropped
  (it tempo slide/panbrello/w, s3m sxx family, envelopes,
  nna, channel/global state). writers consume core with
  §10 strategies; it writer lands here if oz wants it.
  .tck writer/reader implements the container spec over core
  song.json.
- **phase 5 — editor on core, old model deleted.** grid/nano/
  piano/fields project core events; display-code modes
  (legacy hex, letters, names) are view settings. `model.js`
  and string effect columns are removed; converters deleted.
  dom discipline from dec 21 applies: event projection is
  cached/planned, no per-line scans over huge trees —
  solnedgang's 21,248 nodes are the regression fixture.

each phase: granular commits, tests published, preview-first
deploys, defect fixes ship without re-asking, feature flips
wait for oz's eyeball. phase boundaries are oz checkpoints,
not agent momentum.

## 12. conformance and library tests

1. **catalog completeness**: for each adapter, every catalog
   row its format spells has a manifest entry and at least
   one fixture exercising read (and write, if claimed).
   unknown/undocumented commands in fixtures produce report
   entries, never invented semantics (the it k/m→arpeggio
   bug is the named anti-pattern).
2. **library round-trip**: every loadable library song
   (mod/xm/s3m/it/xrns) reads to core, writes back to its
   format under best-effort, re-reads; core diff is empty or
   exactly the report entries. .tck round-trip is byte-
   deterministic and diff-empty, extensions included.
3. **reference renders**: deterministic offline renders of
   fixture songs per format (arp order, slides tick-0,
   vibrato phase, retrigger volume table, envelope release,
   nna overlap, pattern loop/delay, tempo slide) compared by
   hash/spectral tolerance; external reference (libopenmpt
   renders) where licensing allows test-only use, as with
   spooky cavern.
4. **capability honesty**: manifest claims are generated
   from, or checked against, the fixture results; a claim
   upgrade without a passing fixture fails the suite.
5. **hostile inputs**: existing guard suite
   (`test-xrns-guards.js`) extended per adapter: truncated,
   oversized, lying headers, zip bombs (.tck/xrns), counts
   beyond §10 limits — named errors or recover-with-report,
   never raw engine exceptions, never partial silent songs.
6. **export policy**: strict refuses with full report;
   best-effort/bake reports match actual diffs on re-read;
   no strategy runs unreported (diff-without-report fails).
7. **performance**: pattern-change and load budgets on the
   largest library songs (solnedgang fixture) at throttled
   cpu, per the dec 21 dom rule; core event projection must
   not regress the 52ms max-callback budget.

## 13. open questions for oz

- effect id naming: `pitch.arpeggio` style, or shorter
  (`arp`, `porta-up`)? ids are forever once .tck files exist.
- memory resolution default (§5.2): resolve-on-import, or
  keep recall references for exactness under editing?
- it writer: in scope for phase 4, or import-only forever?
- `.tck` name/mime and preview.png questions carry over from
  tck-format §12, unchanged.
- display-code default in editor once core lands: legacy hex
  (familiar), format-native letters, or semantic names?
- bake policy default per format, and whether baked exports
  embed the core song (.tck-in-zip style) for re-import.
- opl/plugin instruments: synth-schema route, or
  extension+fallback only until a real need shows up?
