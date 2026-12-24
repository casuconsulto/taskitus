# trackist feature inventory + adapter mapping matrix

reference for writing format adapters. companion to
`native-core-adapters.md` (ontology, adapter contract §9,
degradation ladder §10) and `tck-format.md` (container spec,
unimplemented). verified against code at `7386195a`
(2026-12-24) plus the dec 23-24 instrument/columns/groups
batch; where a verdict rests on format knowledge instead of
trackist code it is labelled.

## how to read

verdict per feature x format, using the native-core §10.1
ladder:

- **exact** — format contains it directly.
- **transform** — equivalent construction inside the format;
  the mapping is stated.
- **approximate** — quantized/substituted, error stated.
- **bake** — rendered to sample/stem; what is lost is stated.
- **omit** — dropped; loss entry required.

evidence labels: `[code]` verified in trackist reader/writer/
converter code, `[fmt]` format knowledge, no trackist code
path yet, `[unv]` unverified (notably real-renoise tolerance
of trackist extensions).

current adapter status `[code]`: xrns read+write
(`js/reader.js`, `js/writer.js`), mod/xm/s3m read+write
(`js/interop/{mod,xm,s3m}.js`), it read-only
(`js/interop/it.js`, no writer, export throws), spc/nsf/gbs/
vgm/sid are player engines, not song adapters. .tck is spec
only. export today is strict-validate-then-throw for blocking
issues plus a non-blocking loss list in the save dialog
(`js/app.js` save dialog, `js/interop/effects.js`
validateSongForExport); there is no capability manifest, no
structured ReportEntry (native-core §9.2/§9.3), and no
export policy selection yet.

## 1. feature inventory

### 1.1 song / structure (song-json `trackist-project-song/1`, model.js)

- song: title, artist, bpm, lpb, octave; tpl and time
  signature exist in the internal model (xrns) but not in
  song-json.
- tracks: flat ordered list; name, volume 0-1, panning 0-1,
  mute, solo, color, `defaultInstrument` (top-level index),
  `noteColumns` 1-12.
- track groups: `group:true` track + contiguous children
  (`parent` name / `parentIndex`), one nesting level,
  `collapsed`; group volume/pan/mute/solo act on summed
  children; group is the post-fx insertion point (no devices
  yet). master/send tracks exist in the model (xrns import)
  but not in song-json; converter appends master itself.
- patterns: name, `numberOfLines` 1-512; per-track lines
  (canonical) or loose lines with per-note `track`.
- sequence: ordered pattern indices + optional section name
  per entry. model also has section-start flag and
  per-entry muted tracks (xrns); song-json drops both.
- templates: `template:true`, `templateNotes`,
  `derived_from` (instantiating project id). project-level
  metadata, not song semantics.

### 1.2 pattern data

- note columns: up to 12 per track, each an independent
  monophonic lane; note cell = note (midi 0-119 or OFF),
  instrument (hex index), volume, panning, delay (hex).
  song-json note: `note`, `instrument?`, `column` 0-11,
  `volume`, `panning`, `delay`, `effects[]`.
- effect columns: 1-8 visible per track in model/xrns; no
  song-json field for the count, effects ride notes/lines.
- effect commands: internal renoise-style codes; playback
  implements arpeggio 00/0J, porta 01/02/03/05, vibrato
  04/06, tremolo 07, panning 08, offset 09/0S, volume slide
  0A, jump 0B/ZB, volume 0C, break 0D/ZD, speed/bpm 0F,
  loop ZL/E6, pattern delay ZE/EE, note delay ED, note cut
  EC/14, fine porta E1/E2, fine volume EA/EB, retrigger
  E9/0R, and P/Q parameter commands (below). renoise alias
  spellings 0U/0G/0V/0L/0K/0T/0P/0H, global volume 10,
  envelope position 15, pan slide 19, multi-retrigger 1B,
  tremor 1D, extra-fine porta 21, glissando E3, waveforms
  E4/E7, finetune E5 are preserved in the model, not played.
- P/Q parameter commands: `P<hex idx>` set / `Q<hex idx>`
  slide, value byte normalized through the parameter curve;
  idx (one hex digit, max 16 params) resolves through the
  target instrument's stored `paramOrder`, never schema
  position. voice-scope params hit ringing voices on the
  line/track, instrument-scope hit all voices + runtime
  state. playback never mutates song data. inert on
  sample/baked instruments.

### 1.3 instruments

- kinds: `sample`, `synth`, `meta`. no separate kit kind;
  kit is a meta mapping type.
- synth engines (schema single-sourced in
  `js/instrument-schema.js`, published
  `instrument-schema.json`, 38 presets): drum (live, 13
  params, 8 models kick/snare/hihat-closed/hihat-open/clap/
  tom/rimshot/crash, 11 presets), subtractive (live, 12
  params, 5 presets), additive (bake-only, 5), fm
  (bake-only, 5), basic (bake-only, 5), sfxr (bake-only,
  22 params, 7 presets). entry: `engine`, `params` by
  stable id, `settings` enums, `preset` id inherited under
  authored values, `volume`, `panning`. live engines keep
  editable params + P/Q + baked fallback sample; bake-only
  engines materialize as sample + `baked_from` provenance.
- meta: `mapping` kit (pads: note, child, transpose,
  velocity, choke group), layer (children with transpose/
  detuneCents/velocity, all sound), split (note zones);
  params velocityCurve + layerMix, P/Q-addressable; nested
  meta depth cap 4, cycles rejected; unmapped kit note is
  silent in playback/export. generator mappings
  (arp/chord/strum) designed, not built.
- instrumentPool: shared sub-instrument definitions with
  stable string ids; meta children reference pool ids;
  membership not ownership (one sub in several metas, edit
  affects all); pool subs have no instrument number, are
  not in the main list, cannot be addressed from pattern
  columns; orphans allowed; promote/demote pool<->top-level.
  legacy integer child references normalize into the pool.
- sample: `asset:"sha256:..."` content-addressed audio,
  baseNote, transpose, finetune (1/128 semitone), volume,
  panning, loop mode Off/Forward/Backward/PingPong +
  start/end frames; `baked_from:{engine,params,settings,
  preset?}` provenance on baked entries. multi-sample split
  maps/keyzones exist in the internal model (xrns/xm import)
  but not in song-json sample entries.
- bake-instrument: server render of synth/meta-pad/pool-sub
  to content-addressed wav sample entry; `bake:true`
  create-time directive. backend operation, result is a
  sample entry (format-visible), the operation is not.

### 1.4 non-format features (no adapter concern)

- backend: proposals + base_version guard, accept/reject,
  template instantiation, asset store, save-back endpoint.
- editor: typing keyboard (piano/scale/pad-per-key), pads
  sheet, nano view + wheel, selection + batch ops,
  inspector pane, themes/palettes, player mode. these edit
  or view the features above; they add no song data except
  where noted (pad note remap edits mapping, inspector
  edits params).

## 2. mapping matrix

### 2.1 structure

| feature | xrns | mod | xm | s3m | it | .tck |
|---|---|---|---|---|---|---|
| title/artist | exact [code] | title exact, artist omit [code] | name exact, artist omit [code] | name exact, artist omit [code] | exact [fmt] (reader: name only [code]) | exact (spec) |
| bpm/lpb | exact [code] | approximate: Fxx speed/tempo; today omitted entirely, defect D11 [code] | exact bpm, lpb via tpl derivation [code] | exact tempo, lpb via tpl [code] | exact [fmt] | exact (spec) |
| tpl / time signature | exact [code] | omit [fmt] | omit [fmt] | omit [fmt] | omit [fmt] | exact (spec, core timing) |
| track name | exact [code] | omit (no channel names) [fmt] | omit [fmt] | omit [fmt] | exact channel names [fmt] (reader drops [code]) | exact |
| track volume/pan | exact, first device only [code] | omit today; transform via channel volume/pan effects at pattern start possible [fmt] | omit today; transform via global/channel effects possible [fmt] | omit today (alternating pan constants written) [code]; channel pan settings exact-ish [fmt] | exact channel vol/pan [fmt] (reader partial [code]) | exact |
| track mute/solo | exact state/soloed [code] | transform: erase notes / volume 0; today exported audible, defect D1 [code] | same as mod [code] | same as mod [code] | exact channel mute [fmt] | exact |
| track color | exact on rebuild; in-place sync drops edits, defect D13 [code] | omit | omit | omit | omit | exact |
| defaultInstrument | transform: TrackistTrack extension json [code][unv] | omit (notes carry instrument) | omit | omit | omit | exact |
| note columns >1 | exact, 0-12 visible [code] | transform: column -> extra channel, cap 8 channels total [code] | transform -> channels, cap 32 [code] | transform -> channels, cap 32 [code] | transform -> channels, cap 64 [fmt] | exact |
| effect columns >1 | exact, 0-8 visible [code] | transform: merge into 1 column, collisions omit; today columns 2+ dropped, defect D2 [code] | same [code] | same [code] | transform: 1 effect column [fmt] | exact |
| track groups | exact SequencerGroupTrack + nesting [code] | transform: dissolve, fold group vol/pan/mute into channels — fold computed then discarded by writers, defect D1 [code] | same [code] | same [code] | transform: dissolve (no groups) [fmt] | exact |
| group collapsed | exact [code] | omit | omit | omit | omit | exact |
| master/send tracks | exact [code] | omit; send dropped whole, defect D3 [code] | omit [code] | omit [code] | omit [fmt] | exact (roles in core spec) |
| pattern name | read, not written, defect D13 [code] | omit | omit | omit | exact [fmt] | exact |
| pattern lines != 64 | exact [code] | transform: split/pad to 64; today truncate/pad silent, defect D8 [code] | exact row counts [code] | 64 only, same defect [code] | exact [fmt] | exact |
| sequence + section names | exact [code] | orders exact, names omit [code] | orders exact, names omit [code] | orders exact, names omit [code] | orders exact [fmt] | exact |
| sequence muted tracks | model only, never read/written [code] | transform: duplicate patterns per mute set [fmt] | transform [fmt] | transform [fmt] | transform [fmt] | exact (core spec) |
| unreferenced patterns | exact [code] | omit, silent, defect D8 [code] | omit [code] | omit [code] | exact [fmt] | exact |
| template/templateNotes/derived_from | omit (project metadata) | omit | omit | omit | omit | transform: identity/extensions (spec) |

### 2.2 pattern data

| feature | xrns | mod | xm | s3m | it | .tck |
|---|---|---|---|---|---|---|
| note + instrument | exact [code] | exact within period table; octave bug + clamp, defect D9 [code] | exact, OFF=97 [code] | exact, OFF=254 [code] | exact incl note cut/fade distinctions trackist collapses to OFF [fmt][code] | exact |
| note volume | exact hex [code] | transform: Cxx effect, dropped when effect present, defect D4 [code] | exact volume column [code] | exact volume column [code] | exact volume column [code] | exact |
| note panning | exact [code] | omit today, defect D4 [code]; transform 8xx/E8x [fmt] | read volume-column pan, never written [code] | omit [code]; transform Xxx [fmt] | exact volume-column pan [code] | exact |
| note delay | exact [code] | omit [code]; transform EDx [fmt] | omit [code]; transform EDx [fmt] | omit [code]; transform SDx [fmt] | exact volume-column delay range [fmt] | exact (rational ticks in core) |
| core effects 00-0F, E1-EE | exact verbatim [code] | exact-ish; alias spellings collapse to arpeggio, defect D10 [code] | exact; 10/11/15/19/1B/1D/21 encode, aliases collapse [code] | letter map mostly exact; 0D shadowed by porta-down, 10/11/1B/1D mis-encoded, defect D10 [code] | exact letter map [fmt]; reader drops W/Y/Z, tempo slides, most S-subs [code] | exact (semantic ids) |
| renoise alias codes 0U/0G/0V/0L/0K/0T/0P/0H | exact storage, not played in trackist [code] | transform to canonical codes; today arpeggio, defect D10 | same | transform in writer map [code] | transform [fmt] | transform to semantic id |
| P/Q parameter commands | exact storage verbatim + extension paramOrder [code][unv]; renoise itself will not interpret them | omit (validation blocks export) [code]; bake: render automation into samples/stems | omit, blocks [code] | omit, blocks [code] | omit [fmt]; transform: midi macros/Zxx filter only, not general params | exact (param.set/slide) |
| cents/microtonal pitch | approximate: finetune per sample, E5 effect unplayed [code] | approximate finetune steps [fmt] | approximate finetune [fmt] | approximate c2spd [fmt] | approximate finetune [fmt] | exact (spec; unit cents vs core millicents unresolved) |

### 2.3 instruments

| feature | xrns | mod | xm | s3m | it | .tck |
|---|---|---|---|---|---|---|
| sample instrument (single) | exact [code] | approximate: 8-bit pcm, 131070-byte cap, Forward loop only [code] | approximate: 16-bit delta, Forward loop only [code] | approximate: 8-bit unsigned, Forward loop [code] | exact-ish [fmt] | exact, content-addressed |
| sample loop PingPong/Backward | exact [code] | omit loop, defect D7 [code] | PingPong read, not written [code] | omit [code] | PingPong exact, Backward omit [fmt] | exact |
| baseNote/transpose/finetune | exact [code] | finetune coarse, baseNote/transpose dropped [code] | relativeNote folds baseNote, transpose dropped [code] | dropped, c2spd only [code] | exact [fmt] | exact |
| sample volume/panning | exact [code] | volume exact (read double-divide bug), panning dropped [code] | exact [code] | volume exact, panning dropped [code] | exact [fmt] | exact |
| multi-sample split map | exact NoteOnMappings; velocity range + useEnvelopes dropped on write, defect D13 [code] | transform: one instrument per sample + note rewrite; today samples[0] only, defect D5 [code] | transform: keymap native; today zero keymap + samples[0], defect D5 [code] | transform as mod [code] | exact keyboard map [fmt]; reader keeps primary sample only [code] | exact |
| envelopes (vol/pan/pitch/filter) | preserved only via raw-doc sync; not in model, lost on rebuild [code] | omit [fmt] | zeroed on write, never read [code] | omit [fmt] | exact [fmt]; reader drops [code] | exact (spec) |
| synth instrument (live drum/subtractive) | transform: TrackistInstrument extension json + baked fallback sample re-baked per save [code][unv]; renoise plays fallback only | bake: samples[0] pcm8 [code]; params/P/Q lost | bake pcm16 [code] | bake pcm8 [code] | bake [fmt] | exact (spec) + fallback |
| synth instrument (bake-only engines) | bake + extension provenance [code][unv] | bake [code] | bake [code] | bake [code] | bake [fmt] | exact (spec) |
| preset id / params / settings | exact inside extension [code][unv] | omit after bake | omit | omit | omit | exact |
| paramOrder | exact inside extension [code][unv] | omit | omit | omit | omit | transform: ParamRef paths (core spec) |
| meta kit | transform: extension json + per-pad baked split-mapped fallback; children as real instruments [code][unv] | transform: notes rewrite to child instrument+note, first hit only; choke/velocity/detune dropped, unmapped notes erased, defect D12 [code] | same [code] | same [code] | transform: keyboard map + samples, choke approximate via NNA/DCT [fmt] | exact (spec, shape stale vs pool) |
| meta layer | extension + first-layer-only fallback [code][unv] | approximate: first layer only, named loss [code]; transform: duplicate notes across channels possible [fmt] | same [code] | same [code] | transform: duplicate channels [fmt] | exact |
| meta split | extension + per-zone fallback [code][unv] | transform: note rewrite per zone [code] | transform: keymap [fmt], today note rewrite [code] | transform [code] | exact-ish keyboard map [fmt] | exact |
| choke groups | exact in extension; fallback split map does not choke [code][unv] | omit, named loss [code]; approximate: note cut on choking line [fmt] | omit, named [code]; approximate ECx [fmt] | omit, named [code]; approximate SCx [fmt] | approximate: NNA/DCT note cut [fmt] | exact |
| pool membership/sharing | transform: subs as real instruments + poolId in extension, deduped [code][unv] | transform: subs as instruments, deduped; membership omit, named [code] | same [code] | same [code] | transform [fmt] | exact (spec update needed) |
| pool orphan subs | exact via poolId marker [code] | transform: exported as unused instrument, counts against cap [code] | same [code] | same [code] | transform [fmt] | exact |
| sample asset sha256 / baked_from | transform: bytes embedded, hash/provenance omit (baked_from only via extension when synth) [code] | bake/omit provenance | same | same | same | exact: content-addressed samples/ (spec) |
| instrument count caps | 256 validate [code] | 31, pool subs counted [code] | 128 [code] | 99 [code] | 99 instruments/100 samples [fmt] | 1024 (spec limits) |

## 3. export-loss reporting: coverage and silent-loss defects

named today `[code]`: blocking reasons (channel/instrument/
pattern caps, unsupported effect codes with per-effect
strings) and non-blocking losses (meta choke, layer
first-sub, kit flatten, columns->channels, groups dissolve,
pool subs as instruments) in the save dialog. gaps in the
reporting itself: losses hidden when any blocking reason
exists; choke/layer/pool losses over-reported for xrns
where the extension preserves them; validation scans effect
columns the writer drops, so a dropped column can block
export.

silent-loss defects (export unless noted), each needs a
loss entry or a mapping, in adapter terms:

- D1 muted/solo/track+group volume+panning folded then
  discarded by mod/xm/s3m writers; muted tracks export
  audible while the loss string claims mute folded in.
- D2 effect columns beyond the first dropped (mod/xm/s3m).
- D3 group/master/send pattern effect cells and automations
  dropped; send tracks dropped whole.
- D4 note panning/delay dropped (mod/xm/s3m); mod note
  volume dropped when an effect shares the cell.
- D5 plain split-map instruments export samples[0] only
  (mod/xm/s3m); xm keymap zeroed.
- D6 non-wav sample data exports as empty sample; stereo
  downmixed unnamed; mod sample truncation unnamed.
- D7 PingPong/Backward loops, baseNote/transpose, sample
  panning, s3m finetune dropped unnamed.
- D8 pattern rows != 64 truncated/padded (mod/s3m);
  unreferenced patterns dropped (mod/xm/s3m); sequence and
  name truncation unnamed.
- D9 instrument index hex/decimal mismatch: indices >= 10
  mangled in mod/xm/s3m export; mod period octave bug
  (round-trip drops an octave) and mod sample-volume
  double-divide on import.
- D10 effect alias mangling in writers (renoise aliases ->
  arpeggio in mod/xm; s3m 0D shadowed, 10/11/1B/1D
  mis-encoded) despite validation declaring support.
- D11 mod tempo/bpm never emitted; xm/s3m bpm clamps and
  lpb-via-tpl derivation unnamed.
- D12 meta note rewrite discards pad velocity/detune;
  unmapped kit notes erased; pad with no child data absent
  from xrns fallback.
- D13 xrns write losses: split-map velocity/useEnvelopes
  (every save), pattern name, sample fileName/beatSync,
  automations + device chains on rebuild, track color edit
  in-place, sequence mutedTracks, per-column mute states;
  synth/meta extension parse failure degrades silently
  (meta graph failure does warn).
- D14 import-side silent drops: it envelopes/NNA/fadeout/
  multi-sample splits/message/tempo slides; xm envelopes +
  volume-column specials; s3m adlib instruments, 16-bit/
  stereo flags, unmapped effect letters (V global volume
  becomes vibrato); it W/Y/Z and most S-subs. loadWarnings
  surface as one notice line, first warning + count.

## 4. conformance fixture: phonk orchestra 01

project `p-0496d71c5de2269f2b85`, one 64-line pattern,
140bpm lpb 4, created 2026-12-24. features exercised,
verified from stored song-json:

- 2 track groups (drums bus, melodic bus) with group
  volume; 6 child tracks with volume/panning/
  defaultInstrument.
- note columns: drums 3 columns (kick/snare, hats,
  cowbell; 40 notes), strings 3 (chord tones), brass 2.
- meta kit over instrumentPool: 5 pool drum subs
  (808-kick, snare, closed-hat, open-hat, cowbell presets),
  gm pad notes, hats choke group.
- synth instruments: subtractive reese (preset only),
  subtractive strings + brass (preset + authored params),
  fm bell (bake-only engine), basic noise vinyl (settings
  wave=noise + params).
- pattern data: 92 notes, 20 OFF, 64 note volumes, no
  note pan/delay, no explicit instrument column (defaults
  carry it), 3x P0 cutoff-set commands on the bass line.
- sequence: single entry, no section name.

adapter conformance use: export to each format, re-import,
diff against this inventory. expected verdicts: xrns exact
modulo extension tolerance [unv]; mod/xm/s3m transform
(columns->9 channels: over mod 8 cap, so mod export blocks
today), bake (fm/basic/synth voices), omit (choke, P0,
groups, defaults) with D1/D4/D12 defects audible; it has
no writer. a second fixture should add layer/split metas,
sample assets, note pan/delay, section names, and a shared
pool sub across two kits — none of which this loop covers.

## 5. adapter work queue (ordered)

1. structured loss report (native-core §9.3) replacing
   save-dialog strings; every D1-D14 becomes an entry or a
   mapping. unblocks honest verdicts everywhere else.
2. capability manifests per format (§9.2) generated from
   this matrix + conformance tests (§12); declared effect
   support must match writer encoding (D10).
3. fix silent-corruption defects before new mappings:
   D9 (index/octave/volume), D1 (mute/vol/pan), D10
   (aliases), D11 (mod tempo).
4. classic-format transforms already half-built: effect
   column merge (D2), note pan/delay effect encoding (D4),
   split-map export (D5, xm keymap first), layer
   duplication across channels, choke via note cut.
5. xrns write completeness: D13 list; decide extension
   versioning before more payloads ride it; real-renoise
   tolerance test is the gate for calling xrns exact.
6. it writer (import exists; envelopes/NNA/keyboard map
   are the features classic formats lack) + it import
   completeness (D14).
7. .tck container over song-json/core model (spec exists;
   update §5 instrument shapes to pool/meta reality, resolve
   cents vs millicents).
8. bake policy: P/Q and live-synth automation to stems/
   samples per format (native-core §10 policies), instead
   of validation-blocking P/Q on classic export.

## 6. open questions for oz

carried from native-core §13, still open: effect id naming;
memory resolution default; it writer scope; .tck name/mime
+ preview.png; editor display-code default; bake policy
default + embed core song in baked exports; opl/plugin
route. new from this inventory:

- mod channel cap: phonk orchestra needs 9 channels after
  column flattening and blocks. merge columns, drop
  lowest-priority lane, or refuse — which default?
- P/Q on classic export: block (today), omit with loss
  entry, or bake automation into samples?
- xrns extension tolerance: is a real-renoise test
  available, or does xrns stay [unv] indefinitely?
- pool orphans on classic export: keep (counts against
  instrument cap) or drop with loss entry?
