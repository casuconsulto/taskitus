# Trackist

Browser tracker + player. Live: https://trackist.casuconsulto.click/
(player: https://trackist.casuconsulto.click/player)

## Permanent song URLs

Every library/demo song links directly in both modes. The
canonical id is the la.playa-pattern short id: deterministic
8-character base62 from SHA-256 of the semantic `chiptunes.json`
id (first 6 bytes mod 62^8, zero-padded), precomputed in
`js/short-ids.js` by `tools/gen-short-ids.py` (849 ids incl.
`demo-xrns`, uniqueness asserted):

- player: `/player/AUJwv9Mo` (dead feelings, semantic `xm-138`)
- editor: `/AUJwv9Mo`

Aliases resolve and canonicalize to the short form: semantic
`/player/xm-138`, `/xm-138`, `/tracker/xm-138`; artist-title slug
`/player/carter-dead-feelings`, `/carter-dead-feelings` (slug
collisions and single-word titles get the semantic id as suffix);
legacy `?song=`, `#xm-138`, `#song=xm-138`. Share/clipboard URLs
are always the short canonical. The root `/:id` rewrite in
`vercel.json` is constrained to 8-char short ids and hyphenated
lowercase ids, so it cannot swallow assets, `/player`, or
manifests. Local/user/new songs are device-local and have no
permanent URL.

Reserved namespace: `p-<id>` / `proj-<id>` are reserved for future
server-side project storage (projects people made, stored beyond
IndexedDB/local — e.g. on EC2). Those will resolve through the same
URLs, so today's links do not break when that lands. No backend yet;
reserved ids currently report "not found" gracefully.

Per-song OpenGraph cards are server-rendered by the Vercel
function `api/song.js`: rewrites route `/player/:id`, `/:id`
and `/tracker/:id` (short, slug and semantic aliases) to it,
and it serves the app html with lowercase
`<title> — <artist> · trackist player/editor` plus a
description built from available `chiptunes.json` metadata
(format, channels, patterns, instruments, size, game, sanitized
message excerpt; emails/urls stripped). `og:url` is always the
canonical short; unknown/reserved ids serve the generic card.
Metadata is distilled into `api/song-data.json` by
`tools/gen-song-og-data.py` (regenerate after chiptunes or
short-id changes). Deploy staging: project rootDirectory is
`dist`, so copy the whole `api/` dir into `dist/api/` alongside
the site files, `vercel.json` in both `dist/` and deploy root.

## Shuffle / repeat (player)

Context is the explorer filter pill (DEMO = six demos, ALL = library
+ demo.xrns, format pill = that format, USER = user files), narrowed
by search. Repeat off plays through the context then stops; repeat
all wraps; repeat one loops the song (same as tracker LOOP: SONG,
which repeat replaces in player mode). Shuffle picks random from the
context, never the current song when alternatives exist; shuffle +
repeat off plays each context song once, shuffle + repeat all is
endless. Preferences persist in localStorage.

## Playback smoothness

The audio scheduler runs 0.2s ahead of the audio clock
(2.5s in a hidden tab). If the main thread stalls past
that — a heavy pattern transition, another program
saturating the machine — the ahead temporarily grows by
up to 0.4s and decays back over a few seconds, so a busy
machine rides out the next stall instead of gapping;
a quiet machine keeps the short ahead and live edits
stay immediate. Player meters/visualizer draw at ~30fps
with cached strip parts and observer-driven visibility
(no per-frame geometry reads), and meter fills move by
transform so they never dirty layout. Pattern DOM is
reused across pattern changes; `tools/test-pattern-perf.js`
drives every solnedgang transition at 4x cpu throttle
and checks callback budget, token reuse, AUTO updates,
and that the scheduler stays ahead of the audio clock.

## Player engines (game formats)

Player mode also plays hardware-format files dropped/opened
from disk (memory only, never uploaded; editor refuses editing
plainly): `.spc` + `.rsn` sets (snes), `.gbs` (game boy),
`.nsf`/`.nsfe` (nes), `.vgm`/`.vgz` (sega genesis pair
sn76489+ym2612 subset; other vgm chips named silent on the
stage), `.sid` psid/rsid (commodore 64, multi-sid up to 3
chips; mus/basic/fm-opl named gaps). Subsongs/sets queue as explorer track rows; the voice
stage replaces the pattern grid (waveform history, mute/solo
per voice). Per-engine docs: `docs/spc-engine.md`,
`docs/gbs-engine.md`, `docs/nsf-engine.md`, `docs/vgm-engine.md`,
`docs/sid-engine.md`,
`docs/rsn-decoder.md`; architecture `docs/player-engines.md`.

Editor and player install as two home-screen icons: `index.html`
links `manifest.webmanifest` (trackist, start `/`, editor icon);
generated `player.html` links `manifest-player.webmanifest`
(trackist player, start `/player`, player icon + og card).
Regenerate with `node tools/make-player-html.js` after any
index.html change (body must stay identical; tests assert it) and
`python3 tools/make-player-assets.py` for og/icons. Deploy staging
must include `player.html`, both manifests, and `assets/` — never
hand-copy `index.html` over `player.html`.

## typing keyboard (scale playing mode)

the computer keyboard is an instrument whose geometry follows
the scale selection in the piano sheet (;
`js/keyboard.js` is the pure mapping + classifier,
`tests/spec/typing-keyboard.ptest` the cases,
`tools/test-keyboard.js` the translated suite):

- **scale selected** (any named/custom scale, incl.
  `chromatic (flat)`): scale playing mode, regular piano
  geometry does not apply. whole keyboard is straight degree
  rows, `zaq1` = root of successive octaves (`zxcvbnm,./`
  root at the current octave, `asdfghjkl;'` +1,
  `qwertyuiop[]` +2, `1234567890-=` +3), each key right the
  next degree, wrapping past the scale length.
- **regular piano** (no-scale selection): piano geometry with
  accidentals, two octaves, `z-/` lower + `q-p` upper.
- **meta kit selected** (or the cursor track's default
  instrument is a kit): typing rows play pads, not pitches —
  every row (`zxcvbnm,./`, `asdfghjkl;'`, `qwertyuiop[]`,
  `1234567890-=`) plays the pads in pad order left to right
  starting at pad 1, wrapping past the last pad, so on a gm
  kit (kick, snare, closed hat, open hat) `e` hits the
  closed hat and writes its pad note. pad buttons in the
  sheet label their typing keys; the hint lists pad order.
  keypad octave/transpose are inert on a kit, backslash/KP0
  still write OFF. a literal unmapped note auditioned on a
  kit (cell click, nano wheel) sounds the nearest pad at
  its own note, named in the status line — never silent;
  playback/export of written unmapped notes stay exact
  (silent), audition only. pitched instruments are
  unchanged in both geometries above.
- context does the work, no armed state and no badge (
   ~16:38): the note lane is the audio keyboard — it
  always plays there, `l` included (a degree in scale mode, a
  sharp in regular piano), writes only with REC on. everywhere
  else is plain typing/hex entry and `l` does not loop.
  backquote cycles loop (tracker loop mode; in player mode it
  cycles repeat off/all/one, since repeat replaces tracker
  LOOP there) and still types normally in search/name/text
  fields. space = play/pause, esc = REC.
- keypad (note lane only): KP2/KP8 octave down/up, KP4/KP6
  transpose root/base -1/+1 in both modes (one shared root
  state; wrapping B->C bumps the octave); outside the lane
  numpad digits type hex. note OFF is backslash + KP0 in the
  note lane, plus legacy `a`/`1` in regular mode only.
  delete/backspace clears the cell (REC on).
- **panic**: PANIC button in the
  transport (tracker + player) or shift+esc kills ALL running
  sound immediately — playback, scheduled-ahead lines,
  audition and synth voices, synth lab test tone — and stops
  transport (midi panic convention). works when transport is
  already stopped, which is exactly the stuck-audition case.
  plain esc keeps its jobs (close modal/sheet, toggle REC).
- audition lifecycle: click/tap auditions (pattern note cell,
  instrument list, sampler, synth lab test) are gated —
  released after a bounded time, looping samples and
  sustained synths included; clicking the same pattern note
  again stops it. held gestures (typing key, piano pointer)
  sustain until keyup/pointerup, and window blur releases
  everything held.
- player mode never writes; note keys audition there as before.

tests: `node tools/test-keyboard.js` (mapping/classifier) and
`node tools/test-themes.js` (jsdom: dropdown, board, hints,
themes). real keypad/feel is a device check.

## live synth instruments + parameter commands (prototype)

 prototype one live synth + parameter commands
first, then spec the instrument system
(`docs/instrument-system-SPEC.md`). feature inventory +
adapter mapping matrix (what each module format can hold,
transform, bake, or lose):
`docs/feature-inventory-adapter-matrix.md`, companion to
`docs/native-core-adapters.md`. `js/synth.js` is the core,
`tests/spec/live-synth.ptest` the cases,
`tools/test-synth.js` the translated suite.

- **live synth instrument** (kind `synth`, subtractive engine):
  created from the synth lab via COMMIT AS LIVE SYNTH (or the
  ACID DEMO button in the sampler view, which appends a demo
  pattern). parameters stay alive instead of baking into a wav:
  typed schema with stable ids — cutoff, resonance, filter env,
  filter decay, drive, osc2 mix/detune, sub level, amp ADSR —
  each with range, curve (log cutoff/times), default, and scope
  (per-voice vs per-instrument). sliders in the sampler view
  bind live to the instrument and ringing voices.
- **parameter commands** in the effect column: `P<idx>` set,
  `Q<idx>` slide over the line at tick resolution, value 00-FF
  normalized through the parameter curve. `P0`/`Q0` is cutoff.
  the index resolves through the instrument's own stored
  `paramOrder` of stable ids, so schema reorders/appends cannot
  silently rewrite old songs. per-voice commands on a note line
  hit that note's voice; on an empty line, the track's ringing
  voices. per-instrument commands hit every ringing voice plus
  runtime state for next notes — playback never mutates song
  data. nano effect mode and the fields effect picker list the
  commands by name (cutoff set/slide, ...).
- **voice**: osc1 + osc2 + sub -> filter (env on cutoff) ->
  drive -> amp ADSR -> pan. OFF releases, new note on the track
  cuts (mono track), polyphony across tracks/audition, 32-voice
  cap with oldest-first stealing. audition works from piano,
  typing keyboard, nano, and fields like any instrument.
- **file format**: synth data rides in a `TrackistInstrument`
  extension element inside the xrns `Instrument` element (JSON:
  kind/engine/schemaVersion/paramOrder/params/settings), and
  the instrument carries a baked fallback sample, re-baked from
  current parameters at every save. renoise/other trackers
  ignore the extension and the unknown P/Q commands and play
  the fallback sample — notes sound, automation doesn't.
  plain xrns import is unaffected. autosave is xrns, so it
  round-trips the same way.

## project instruments (phase 1-1d)

server projects (`p-<id>`) carry their instruments, not just
the grid. song json schema `trackist-project-song/1` (the
loose v0 shape still loads): synth entries with engine +
params/settings/preset, sample entries referencing
content-addressed assets (`sha256:<hex>`, fetched same-origin
from `/api/assets/<hex>`), meta entries triggering child
instruments, tracks with volume/panning/mute/solo/
defaultInstrument. a fully specified song opens warning-free;
only an instrument that actually falls back (v0 name-only,
unknown engine, missing asset, invalid meta) plays the
generated synth saw, named in the load warning with why.

- **schema source of truth**: typed param descriptors for all
  six synth-gen engines (drum, subtractive, additive, fm,
  basic, sfxr) plus meta params live in
  `js/instrument-schema.js` and publish as static
  `instrument-schema.json` at the host root
  (`node tools/gen-instrument-schema.js` regenerates; the
  contract test asserts json == descriptors). presets publish
  with params/settings split. the mcp validator and schema
  tool read the json; no param tables are copied elsewhere.
- **live drum synth**: second live engine beside subtractive.
  one instrument = one drum voice (kick, snare, hihat-closed,
  hihat-open, clap, tom, rimshot, crash), one-shot webaudio:
  tone pitch envelope + filtered noise + click + drive + body
  decay. note pitch transposes from C-4, volume column scales
  the hit, P/Q commands drive drum params (decay shortening
  across a fill, cutoff opening on hats). synth lab commits
  drum presets as live drum instruments; fallback sample
  re-bakes on save like subtractive. hats and crash are
  noise, not tone: model defaults and
  the closed-hat/open-hat/crash-cymbal presets are
  `toneMix 0, noiseMix 1`, white noise through a highpass
  (7500/7200/5500hz), closed short and open/crash long —
  the same voicing live, in the synth lab, and in the bake.
  dialing toneMix up by hand still gets the metallic
  cluster; preset-based instruments inherit the fix with no
  data migration, instruments with authored toneMix keep it.
- **meta instruments + sub-instrument pool**: kit (note ->
  pad, choke groups — closed hat chokes open hat), layer
  (note -> stacked subs with detune/velocity offsets), split
  (note range -> sub). subs live in a shared pool
  (`instrumentPool[]` in song json, stable string ids,
  mapping rows reference pool ids; legacy index references
  normalize into the pool on load): membership, not
  ownership — two kits can share a snare and editing it
  affects both. pool subs have no instrument number, no
  main-list row, and cannot be written into pattern columns
  (writes address the owning kit); they show under expanded
  meta rows with membership labels and in the POOL tab
  (orphans included; promote/demote/delete there, in-use
  delete refused naming the kits). note input follows the selected
  instrument: a meta instrument turns the footer button and
  bottom sheet into labelled pads (child + note + choke;
  split zones and layer stacks get pads too), anything else
  keeps the piano/scale board. pads audition with choke and
  write under the piano's rules (rec + note column, or a
  selected nano step). opening a project selects the cursor
  track's defaultInstrument, and switching tracks (keyboard,
  tap/click, nano picker) selects that track's default — a
  kit template opens on the kit with the pads button up, not
  on child 00. manual selection sticks until the next track
  switch; tracks without a default leave selection alone.
  velocityCurve/layerMix are P/Q-addressable meta params.
  cycle/depth (cap 4) validated on load. pad notes are
  user-selectable: −/+ steppers under each pad in the sheet
  and on pad rows in the expanded meta instrument list
  remap that pad a semitone at a time (templates keep the
  gm defaults — C-4 kick, D-4 snare, F#4/A#4 hats). a note
  another pad owns is refused naming that pad, never a
  silent overwrite/swap; mapping, sheet labels, and the
  typing pad layout follow the remap immediately, and
  pattern notes already written are not rewritten.
- **nano wheel**: scrolling over a nano step scrubs the EDIT
  parameter by the drag quanta (one notch = one unit: pitch
  semitone, volume/pan 0x08, delay 0x10, instrument one,
  effect one type, effect value 0x04); trackpad deltas
  accumulate, ctrl+wheel stays browser zoom, empty steps
  place-then-adjust like drag, wheel never removes.
- **xrns export**: live synth and meta data ride in the
  `TrackistInstrument` extension element; pool subs export
  as real instruments, deduplicated (a shared snare once),
  with pool membership in the extension for re-import; meta
  exports also bake a per-pad fallback — one sample per
  mapped pad in a split-mapped instrument — so other
  trackers play the kit instead of silence. mod/xm/s3m
  flatten: pattern notes rewrite to the resolved sub.
  choke/layer/pool losses are named in the save dialog's
  export-loss list. importing a split-mapped xrns
  instrument folds it into a meta kit + pool subs.
  real-renoise tolerance of the extension element is
  unverified; the baked fallback samples are the part other
  trackers are known to play.
- **bake/sample**: baked instruments (server-rendered assets
  with `baked_from` provenance) load as sample instruments;
  additive/fm/basic/sfxr synth entries bake in the converter
  from their specified params.

tests: `node tools/test-instrument-schema.js` (contract),
`tools/test-project-song.js` (converter per engine),
`tools/test-drum-synth.js` (drum voice/commands),
`tools/test-meta.js` (mapping/choke/cycle/pads/export),
`tools/test-instruments-browser.js` (headless: specified
project opens distinct + warning-free, load/track-switch
selection, sheet pads write, nano wheel, kit playback). drum/meta feel is oz's ear/eyeball check.

## note columns, track groups, selection, inspector

- **note columns**: each sequencer track carries 1–12 note
  columns (header `− cols N +` steppers). a column is an
  independent monophonic lane: kick, hat and cowbell on the
  same line of one drums track all sound, and a note or OFF
  cuts only its own column. removing the last visible column
  is refused, naming the notes it holds, while it holds any —
  columns never delete notes silently. cursor, typing,
  piano/pads, fields sheet and nano all address the cursor's
  column (nano edits that lane; its label names the column
  when a track has several). song json notes gain `column`
  (0-based, default 0; legacy notes without it fill lanes in
  arrival order, unchanged) and tracks gain `noteColumns`.
- **track groups**: `group` in a track header folds that track
  and the next (or the selected tracks) under a group track;
  children sum into the group mixer channel — group
  volume/panning/mute/solo act on the sum, and the channel
  graph (voices → track → post-effect slot → group → master)
  is where eq/compression will slot in later. `▾ hide`
  collapses children in grid and mixer (they keep playing);
  `out`/`in →` move a track out of / into a group,
  `ungroup` dissolves it. one nesting level. group lanes
  hold effects, not notes. audibility: a muted track or
  group silences; with anything soloed, a track sounds when
  it or its group is soloed, the group channel also sounds
  when any child is soloed, and group solo silences tracks
  outside it. song json: `{name, group: true, collapsed?}`
  plus children with `parentIndex` (or `parent` by group
  name); the backend and mcp validators reject a parent that
  is not a group, nested groups, missing parents, and
  out-of-range columns, all named. xrns round-trips groups
  and columns natively; mod/xm/s3m flatten columns and
  groups to plain channels (group volume/panning/mute folded
  into children), named in the save dialog's export losses,
  and channel limits count the flattened channels.
- **selection**: a rectangle over tracks × note columns ×
  lines (effect columns included when the rectangle reaches
  them), shown with border + hatching + a label in the
  selection bar under the grid — never color alone.
  ctrl/cmd+a escalates column → track → pattern (a fourth
  press stays at pattern); shift+arrows and shift+click
  extend; mouse drag selects; touch long-press anchors then
  drag extends, or the bar's `select` toggle makes touch
  drag select immediately. esc clears. ops in the bar (and
  ctrl+c/x/v, delete): copy/cut/paste, clear, transpose
  ±1/±12, instrument set, volume/pan/delay set or scale,
  effect set/clear. paste anchors at the cursor, overwrites
  the rectangle including empty cells, clips at pattern/
  track/column edges and reports how many cells clipped —
  never wraps, never auto-widens. a batch is one undo step;
  ctrl+z / ctrl+shift+z / ctrl+y cover pattern edits, column
  add/remove and group structure (instrument edits are
  versioned by save-back instead). ctrl chords are scoped to
  the editor grid: ctrl+f and friends pass through, and
  nothing fires in text fields or player mode.
- **inspector**: `🔎 EDIT` (or right-click / long-press an
  instrument row → edit) opens one surface — docked right on
  desktop, bottom sheet on phone — that follows the selected
  instrument, pool subs included. controls are generated
  from the instrument-schema descriptors: param sliders
  grouped by scope, settings as segmented controls, preset
  picker + save-as-preset (yours persist locally), for all
  six engines and meta (velocityCurve/layerMix). live param
  changes hit ringing voices where the engine supports it;
  baked engines re-bake their sample. meta gets a mapping
  editor: pad rows (note steppers, duplicate refused naming
  the owning pad; choke, velocity, transpose, add/remove,
  pool picker swap), layer rows, split zones (overlaps
  refused named), mapping type switch naming what does not
  carry. sample panel: baseNote/transpose/finetune/volume/
  panning/loop. audition per panel and per mapping row.
  context menu verbs: edit, duplicate, bake, promote/demote,
  delete — inapplicable verbs absent, refusals named
  (in-use pool sub, referenced top-level instrument).
- **save-back**: for `p-` projects, `💾 SAVE VERSION`
  (ctrl+s) writes the editor state as a direct new version
  under the oz session; a stale base version refuses named
  instead of overwriting, and a sample instrument with no
  asset reference and no authored params refuses named
  rather than dropping its audio. agents still propose —
  there is no mcp save tool. inspector edits mark the
  project dirty (the button shows `●`) and autosave locally
  until saved.

tests: `node tools/test-columns-groups.js` (converter,
serializer round-trip, structural ops, audibility,
flattening, xrns round-trip, phonk-shaped 3-column drums),
`tools/test-selection.js` (geometry, escalation, batch ops,
paste clipping, undo).

## material layer

all ten trackist themes are single shared definitions in
ozmos343/themes (origin trackist), plus hub; trackist consumes
all eleven here (: material design applies to
trackist too, its themes gain material layers and feel more
different; lsdj/nanoloop pilot, the rest in the batch).
the stack, in link order: `style.css` (base + bespoke deep
reskins), `themes-material.css` (generated central material
vars — `python3 tools/gen-themes-material.py`, material tokens
only: colors stay owned by `themes.css` and the local
34-palette library), `themes.css`, `material.css` (vendored
verbatim from the themes repo), `material-bindings.css`
(trackist roles at single-class weight, so bespoke
`[data-theme]` reskin rules always win; fallbacks are the
exact base values). same theme ids central and local: a
`casu-theme` cookie pick means the same thing here and on the
dashboard, verified both directions for every theme. tests:
`node tools/test-material.js` (cases
`tests/spec/material-layer.ptest`); screenshots:
`node tools/screenshot-material-batch.js`.

history: [docs/history.md](docs/history.md)

## glossary

| term | meaning |
|---|---|
| canonical | the public production hostname/address |
| ec2 | one of the servers (an AWS EC2 instance) |
| oz | the maintainer |
| la.* | modules of the local agent (the program on the maintainer's own machine) |
