# theme rollout audit — 2026-12-13

oz asked whether the theme thing ever finished. core: yes (dec 11).
rollout to every project: no. this is the audit, live-checked
2026-12-13 ~03:38 cst against the deploy-budget registry (34
projects) plus source inspection. raw live probe:
`~/workspace/theme-rollout/audit-live.json` (vm-local).

contract: `CONTRACT.md` in this repo. every project gets a selector
somewhere; placement/gating is the project's own; one shared
component; one `casu-theme` cookie; theme css vendored, boot snippet
inline, selector hosted from themes.casuconsulto.click (live,
healthz contract 1, 14 themes).

## already adopted

| project | state |
|---|---|
| dashboard | all 14 themes, reference instance |
| gigglebitch (glitch) | all 14 themes |
| player (tunes / la.playa) | restricted to hub/playa/bbs/terminal — full parity owed |
| hardchats (hub subpath) | restricted to phosphor/bbs/terminal/hub — full parity owed; bownser canonical copy sync also flagged dec 11 |
| ransom | adopted (built dec 12 with it) |
| themes | the endpoint itself, landing demo mounts the selector |
| trackist | bespoke: own 11 deep themes incl. hub, own selector. contract convergence (casu-theme cookie read/write, trackist-only picks preserved elsewhere) not done |

## not adopted — hub-language properties (shared vars, legacy toggle)

these speak the shared hub css variable language (`--bg`, `--ink`,
`--cream`, `--cyan`, …) and most still load the legacy
`shared/js/theme-toggle.js` (`◐ dark` / `◐ paper`,
localStorage `casuconsulto-theme`). gigglebitch's adapter already
maps canonical tokens onto this vocabulary, so adoption here is a
batch job: vendored theme css via a hub-language adapter + boot
snippet + hosted selector replacing the legacy toggle, legacy
light→paper / dark→hub migration per contract.

- projects-hub (casuconsulto.click) — selector behind the pet
  mini-glitch easter egg, oz's mechanism, never built. hub
  subpaths (cad-pems, bidipoqo, socials, iop, how-i-use-ai, infra,
  privacy) inherit whatever the hub shell does; hardchats already
  adopted separately.
- art-plates (plates), daily, essays-reader, journal-reader,
  living-wiki-explorer, lyrics-database, markus-mirror,
  suno-explorer — legacy toggle present in source.
- ipa-playground, rhymecrafter (barback) — hub vars, no toggle
  found in index; selector placement is new.
- docs + wiki (docs-site, one source, two hosts) — simpler var set
  (`--bg/--ink/--panel/--pink/…`), needs its own small adapter.
  note: registry also has living-wiki-explorer claiming
  wiki.casuconsulto.click; docs-site wiki entry duplicates it.
  which one actually serves wiki is a registry question to settle
  during adoption, not assume.
- queue-viewer — in vercel-apps, hub vars + legacy toggle, but
  **not in the deploy-budget registry**; host/deploy path unknown.
  flag, don't invent.

## not adopted — bespoke variable languages

each needs its own adapter mapping canonical tokens to its vars
(or canonical aliasing), then the same boot + selector wiring.
a selector that doesn't actually reskin the project is a fake
finish and doesn't count.

- cybergnosis, kinesys (src/ build — check how index is produced),
  music (build.py), orchestration, ozmos-343 (343),
  recomp-launcher (recomp), rng, wordspace

## exempt / blocked, with reasons

- agenda, deploy-budget, digest-api — api services, no ui. exempt.
- aohell — not live yet (root 000), under active build in another
  chat dec 13. do not touch from here; new-project rule says it
  ships with the selector, flag to that chat instead.
- game — source exists, canonical root not answering (000);
  preview-first project. adopt in source, verify on preview,
  prod is that project's own call.
- baph — 404, no source dir in registry. blocked on source.
- retention-pond-page — live vercel.app page, no source dir.
  blocked on source; also not on casuconsulto.click, so the
  cookie wouldn't reach it anyway.

## finish plan

1. hub-language adapter (generalize gigglebitch's) + shared
   adoption pattern in `shared/` so propagation is sync, not
   12 hand edits. tests in this repo + per-project harness where
   one exists.
2. batch a: hub (easter egg) + legacy-toggle properties.
3. batch b: docs/wiki, ipa, barback.
4. batch c: bespoke properties, one adapter each.
5. parity: player + hardchats to full 14; trackist cookie
   convergence.
6. every batch: preview first (`<label>.preview.casuconsulto.click`
   via the deployment driver), browser-verify the selector
   actually reskins + cookie persists across two subdomains,
   then prod as a deliberate batch through the driver with the
   deploy token observed live. lowercase typography, mobile
   layout checked at phone width, no `autocomplete="off"`.
7. owed after: oz's phone check (cookie persistence, selector
   width) — device proof, can't be claimed from here.

## final state — dec 13 2026 rollout run (oz authorized ~03:37 cst)

foundation: `adapters/hub-language.json` generalized from
gigglebitch's; shared adoption pattern in vercel-apps `shared/`
(`css/themes-hub.css` all 14 + aliases + font faces,
`js/theme-selector.js` mount/legacy-adoption/pet gate,
`build-themes-hub.py`, `sync-themes.py` opted-in adopters only).
glyph-field pale check now keys on computed `--bg` luminance
(legacy `data-theme="light"` no longer emitted by adopters).
themes-hub `data-font` remaps `--font-mono` only;
`--font-display` stays project-authored.

### prod live (preview token-verified first, then driver prod /
ingest bundle, token observed live on canonical)

- hub-language: plates, lyrics, markus, suno (index; 2,467 track
  pages still legacy boot — generator pass owed), ipa, barback
- docs (default theme playa, preserving its pink face; wiki face
  adopted in same codebase, wiki prod deploy still manual
  site.json mode flip — owed)
- bespoke adapters: cybergnosis (canvas sprites don't reskin),
  orchestration, recomp, kinesys (playground rebuild owed;
  built playground stale vs src, not smuggled), music (build.py
  manifest 627 vs assert 626 owed; generated pages adopted)
- shell/ingest: rng, wordspace (inline css, gohu+system fonts),
  trackist cookie convergence (own 11 themes; unknown global
  theme falls back, cookie untouched; 284 pass / 1 pre-existing
  fail)
- parity: player full 14 (10 new themes are vendored
  colors+structure on base chrome)

contract proof (jsdom against canonical plates, real hosted
selector): preview click writes no cookie; apply writes
`casu-theme` v1; cookie honored on plates/ipa/tunes canonical
with computed reskin. proof level: curl + jsdom + driver token.
cloud-browser visual and oz phone checks still owed — not claimed.

### adopted in source + preview-verified, prod held

- projects-hub easter egg (pet mini-glitch, 7 pokes; default face
  unchanged incl. magenta override) + hardchats full 14 — hub
  deploy set carries other chats' dirty cad-pems/living-background
  work; prod when that lands. hub subpaths still legacy, owed.
- essays + journal — source ahead of canonical (lowercase titles)
  and middleware phase 3/4 batch pending oz; prod held, preview live.
- living-wiki-explorer — docs-site actually serves
  wiki.casuconsulto.click; registry duplicate to settle; prod
  held (would replace docs-site wiki). 1,146 static pages owed.
- ozmos-343 — source/canonical title truth pending oz; preview only.
  chrome reskins, webgl canvas doesn't.
- game — canonical not live; preview only. button in footer.

### held / not touched

- daily — no clean source template; ssr renderer + index-static
  are other chats' uncommitted work. adopt when that lands.
- aohell (active build elsewhere), agenda/budget/digest (api),
  baph + retention-pond-page (no source), queue-viewer
  (unregistered — report only, still legacy toggle).

### owed list

1. oz phone check: cookie persistence across subdomains,
   selector width/panel on device.
2. cloud-browser visual pass per surface (jsdom proof only here).
3. hub prod once deploy-set contamination lands; then hardchats
   parity is live with it. hub subpath pages adoption.
4. essays/journal prod with oz's middleware batch decision.
5. wiki registry duplicate settle + wiki face prod deploy
   (site.json mode flip in driver or manual).
6. daily adoption after ssr work commits.
7. suno track pages + living-wiki static corpus generator passes.
8. kinesys playground rebuild decision; music 627th-track assert;
   cybergnosis vite source port before any rebuild.
9. 343 source/canonical truth (oz call); game prod (project's call).
10. bownser hardchats stale copy retire/update; queue-viewer
    registration decision.

## material-layer pilot (dec 13, 2026, oz approved ~15:15 cst)

oz: themes felt like palette+font swaps, vhs didn't feel vhs, la.playa
settings dotted borders should change across themes; extract
trackist themes; material design applies to trackist too.

built: border role styles (panel/control/separator, css-native
family incl. bevels), texture (halftone/ruled/scanlines/tracking/
grid/paper, intensity capped 0.6), motion (tracking-drift/flicker,
reduced-motion respected), chrome flat/boxed/beveled, heading
offset shadow. generator renders material vars; shared
`material.css` renders texture/borders/chrome/headings from vars
only. pilot identities: vhs tracking+drift+chroma, gameboy chunky
square halftone, paper ruled+margin rule, playa dotted (its
material), lsdj + nanoloop extracted from trackist (origin
trackist, catalogue 14 -> 16, single default palette each;
trackist 34-palette library staying local is the open call).

surfaces: plates (shared themes-hub.css now carries material +
16 themes; other hub-language adopters stale until batch sync),
tunes settings (16 offered, roles bound), trackist (consumes
material layer under its deep reskins, lsdj/nanoloop from central
definitions, same-id cookie verified both ways).

deploys: themes preview+prod token-verified (catalogue 16 live),
plates preview + prod ingest token-verified, tunes preview
token-verified (prod held: deploy set carries other chats'
unshipped session/handoff work), trackist preview token-verified
only (prod/switch are oz's call). screenshot matrix:
`pilot-screenshots/` (plates/tunes-settings/trackist x
hub/playa/vhs/gameboy/paper/lsdj/nanoloop), regenerate with
`node tools/screenshot-pilot.cjs`. oz phone check owed.

batch plan if pilot proves out: material identities for remaining
themes (hub/phosphor/terminal/bbs/classic/c64/midnight/synthwave/
studio/helm — several already seeded), remaining trackist themes
(renoise/fasttracker2/impulse/protracker/milky/famitracker/
deflemask/sunvox) as central definitions + trackist consumption,
adapter _structureVars for remaining adapters, sync hub-language
adopters, bind roles per project, distinctness signature tests
per surface.

## material-layer batch — final state (dec 13, 2026, oz approved ~15:58 cst)

**status: batch complete. catalogue 24 live; prod token-verified
on 17 surfaces; 9 holds below, each with a named reason; oz
eyeball + phone check owed.**

scope landed: material identities for the ten remaining central
themes, trackist's remaining eight themes as central definitions
(catalogue 16 -> 24), `_structureVars` material bindings in every
adapter, per-project role binding + hub-language sync, trackist
consumption of all ten trackist themes + hub, deploys below.
definitions: themes main @ f48b293. distinctness: 276 pairs,
min 5 (closest bbs/fasttracker2, nanoloop/milky,
nanoloop/renoise). plates distinctness headless all 24: 305/0.
adoption suites green across projects.

### surfaces / deploys

- themes prod token `themes-d7xdf5lvpjz7qvimyki66hzx7a`,
  catalogue 24 live.
- prod token-verified: plates, essays, journal, lyrics, markus,
  suno, ipa, barback, gigglebitch, cybergnosis, orchestration,
  recomp, rng, wordspace, kinesys, music, docs.
- trackist consumption: all 10 trackist themes + hub central
  material, cookie both directions all 11, distinctness 55 pairs
  min 7, preview token `trackist-3aq7cld3n4jdrtkvrha2k5cdhe`.
  prod/switch held — oz's call.

### holds (preview-only / not shipped, with reasons)

- dashboard — canonical serves preview via switch.
- living-wiki — registry duplicate.
- ozmos-343 — title truth.
- game — canonical not live.
- hardchats — canonical 000.
- projects-hub — deploy-set contamination; sync+boot in source,
  hub index boot uncommitted riding other chats' work.
- tunes prod — 14 unshipped commits; canonical preview via
  switch.
- trackist prod/switch — oz call.
- daily — ssr uncommitted.

### screenshots

`batch-screenshots/` (54 shots, script
`tools/screenshot-batch.cjs`): plates x24 desktop + 8 trackist
themes mobile 390, trackist x11 desktop+mobile. eyeball sample
(classic, c64, studio, helm, impulse, sunvox, milky + mobile
impulse): all legible, identities distinct — c64 boxed blue,
studio gold accent-edge, helm cyan glass glow, impulse gold
beveled frame + controls, sunvox pink glow + dashed border,
milky roomy rounded plain, classic light system-font. no
unreadable/broken theme found. honest caveats: classic's
groove/outset bevel barely reads on plates (mildest identity);
plates' own glyph-field background noise competes with theme
textures on every shot; plates' "living background" control
renders cream/unthemed under impulse. plates boot data-fonts
omits departuremono/monoid, so famitracker/sunvox font may fall
back in real selection even though shots set data-font directly.
**fixed in source dec 13 2026 evening** (vercel-apps @ 4c658773):
index boot data-fonts now the full 14; static pages regenerated
via build/gen.py, which also brought their BOOT map from the
pilot-era 16 themes to 24 (famitracker/sunvox were absent there
entirely) and now re-emits the boot comment + plates/index
#themeToggle so regen drops neither. adoption test asserts the
exact ordered 14-font set + famitracker/sunvox BOOT on all 34
pages: adoption 497/0, distinctness 305/0. prod ingest bundle
built replicating the active bundle's exact 102-file list (only
the 35 intended files differ), token
`plates-ndyyd2atxocnp6k7yjk7rhd6pi`. proof level: source + tests
+ bundle manifest only — push, preview deploy, and prod ingest
activation were blocked by read-only egress in the fixing
session and remain to ship (preview first, switch stays prod);
no browser/phone check claimed.

### definitions table (18 authored this batch)

| theme | origin | font | border roles (panel/control/separator) | texture | motion | chrome | density |
|---|---|---|---|---|---|---|---|
| hub | dashboard | gohu | solid/solid/solid 2px | halftone .25/6px | none | boxed | normal 12px |
| phosphor | dashboard | gohu | solid/solid/solid 1px | scanlines .3/3px | flicker 4s | plain | normal 12px |
| terminal | dashboard | mononoki | solid/solid/solid 1px | scanlines .12/3px | none | flat | compact 8px |
| bbs | dashboard | bigblueterm | double/solid/double 3px | none | none | boxed | compact 10px |
| classic | dashboard | system | groove/outset/ridge 2px | paper .1/6px | none | beveled | roomy 11px |
| c64 | dashboard | shuretechmono | solid/solid/double 3px | grid .16/16px | none | boxed-sections | compact 10px |
| midnight | dashboard | lekton | solid/solid/solid 1px | none | none | glass blur 8px | roomy 14px |
| synthwave | dashboard | fantasquesansm | solid/solid/dashed 1px | grid .26/24px | tracking-drift 12s | plain | normal 12px |
| studio | dashboard | hack | groove/outset/groove 2px | halftone .12/4px | none | accent-edge 6px | compact 10px |
| helm | dashboard | 3270 | solid/solid/dashed 1px | grid .16/32px | none | glass blur 5px | compact 10px |
| renoise | trackist | gohu | solid/solid/solid 1px | none | none | plain | normal 11px |
| fasttracker2 | trackist | proggyclean | double/inset/double 3px | none | none | boxed | compact 8px |
| impulse | trackist | 3270 | inset/outset/groove 2px | paper .18/6px | none | beveled | compact 9px |
| protracker | trackist | bigblueterm | solid/outset/solid 2px | halftone .28/4px | none | boxed | compact 9px |
| milky | trackist | mononoki | solid/solid/solid 1px | none | none | plain | roomy 13px |
| famitracker | trackist | departuremono | solid/solid/solid 2px | scanlines .22/4px | none | boxed | compact 9px |
| deflemask | trackist | hack | solid/solid/solid 1px | grid .1/16px | none | accent-edge 6px | normal 12px |
| sunvox | trackist | monoid | dashed/dashed/dashed 1px | halftone .3/16px | none | plain | normal 11px |

evidence + per-theme rationale: `schema.md` batch identities.
trackist ids/fonts/default palettes verified against trackist
`js/themes.js` + `tools/palettes.json` (read-only reference);
colors via the `gen-themes.py` derivation, muted brightened for
the contrast gate on renoise/impulse/protracker/milky/deflemask
(documented in schema.md). single default palette each; the
34-palette library stays trackist-local (open call, unchanged).

### adapters

every adapter in `adapters/` now binds the hub-language material
set in `_structureVars` (border roles/width, texture/motion/
heading/card rendered vars, radius trio, shadow). hub-language
unchanged (pilot pattern); recomp keeps radius-lg/md/sm with the
trio added alongside; no existing binding renamed.

### tests

batch spec written red first (7 tests, 1 failure + 13 errors:
missing definitions, unstated identities, unbound adapters),
then green. distinctness: all 276 pairs across 24 themes differ
in >= 5 of sixteen material properties (floor 4, no exceptions;
closest bbs/fasttracker2, nanoloop/milky, nanoloop/renoise at 5).
catalogue/origin/count pins 16 -> 24 in python + node suites;
ci vendored-build catalogue check corrected 14 -> 24 (stale
since the pilot). `themes-all.css` regenerated (24 themes).

### owed / open calls

- oz eyeball + phone check, now covering 24 themes (owed since
  the pilot).
- holds above ship when their blockers clear; trackist
  prod/switch flip is oz's call, tunes prod waits on its 14
  unshipped commits, projects-hub on deploy-set cleanup.
- helm kept glass (existing evidence) over a boxed reading of
  the direction; studio kept accent-edge with groove/outset
  roles. both documented in schema.md — oz eyeball decides.
- protracker muted ends near-white (`#d5e3f1`) — the amiga blue
  ground leaves no room for a muted that is both muted and
  4.5:1. faithful palette vs legibility call for oz.
- 34-palette library stays trackist-local; centralizing it is
  the standing open call (single default palette per extracted
  theme).

## living background — both directions (dec 13, 2026, oz ~18:31–18:51 cst)

oz: the hub's primary identity is the living background, halftone
its resting texture; both — hub theme brings it wherever picked,
hub site keeps it under every theme retuned. built same evening.

- schema: `texture.kind: "living"` engine-backed, params
  density (<=0.4) / glyph / effects (pockets ripples matrix scan
  vhs) / resting; dead-token rejection on static textures;
  resting recipe + `--theme-living-*` vars emitted; distinctness
  signature counts living (19 props, floor holds). hub definition
  living, density 0.16, resting halftone. themes 48fc6c2.
- engine: one parameterized `living-background.js/css` in themes
  repo, theme|site modes, freeze (hub) vs hide (elsewhere) off
  semantics, retune derived from theme tokens (no hand table),
  toggle persisted per surface, reduced-motion still (stills, not
  off), hidden-tab pause, phone caps. f986752 + reduced-motion fix.
- plates: hub pick brings field (lazy loader, other themes
  download nothing), preview token plates-ua4nsil5af4tsd3qv2kwd4ce5y
  verified; canonical prod untouched — feature, ready to ship on
  oz's call. adoption 1016/0, distinctness 305/0, headless cookie
  boots hub/vhs/paper + reduced-motion still.
- hub site: site mode wired in index + api/_hub-shell.html mirror,
  headless retune proof hub/vhs/paper/synthwave (active all,
  density/glyph/effects differ, paper sparse pockets+ripples,
  vhs emphasis 2.08), tests 35+80+21+16 green. preview deploy
  BLOCKED: working tree carries other chats' unshipped work
  (registry/boot, cad-pems deletion, hub.json…); driver preview
  ships the tree. deploy when clean. prod held as before.
- tunes: verified against definition, unchanged — hub-gated,
  toggle player:living-bg, off=hide, quiet 0.55/0.65. deviation:
  old port, not new engine; aligning waits for player tree to clear.
- shared themes-hub.css regenerated + synced to 10 adopters;
  non-engine adopters paint resting halftone (documented
  degradation). endpoint preview themes-vwm2vnvzgcjjhrxbzwi4qxnhhe,
  prod themes-ci5elhooa2zarvt4l3opcrmoei token-verified;
  material.css + living js/css 200, catalogue 24. incident:
  first prod deploy 500'd catalogue/selector (includeFiles comma
  glob invalidated function bundle); safeRead + proven glob
  restored same hour. /v1/material.css serves empty (root assets
  not in function bundle; unversioned static path is canonical).
- screenshots living-screenshots/ (plates hub desktop+mobile,
  hub hub/vhs/paper/synthwave). oz eyeball + phone check owed:
  plates preview hub pick, hub retune feel, density/quiet zones.

## animation slots pilot — phase 1 (dec 13, 2026 evening, oz approved)

per-theme animation slots: synthwave/vhs/phosphor/paper/gameboy.
themes repo only; **no deploys in phase 1** — selector/boot trigger
wiring, plates preview, and deploys are phase 2.

- spec: schema.md "animation slots" + CONTRACT.md "animation
  slots". slots ambient/theme-enter/hover/press/focus/open/close/
  select/toggle; drag explicitly out. omitted slot = stillness
  identity (paper no hover, pinned by test). caps validated not
  clamped: ambient 2s–120s cycle + intensity ≤0.6, theme-enter
  ≤1600ms, open/close ≤900ms, hover/press/focus/select/toggle
  ≤600ms, delay caps, infinite only ambient/focus, finite
  iteration ≤10. named library (13) + constrained custom
  keyframes (transform/opacity/filter/clip-path/
  background-position only, namespaced emission). reduced-motion
  kills every slot, `!important`, no opt-out. 16f5eff.
- tests red first: 16 new (validation rejections, generator vars
  canonical+adapter, fill modes, migration, pilot pins,
  material.css contract incl keyframe property whitelist,
  distinctness). c42c87d.
- generator: strict validation, `--theme-anim-<slot>` shorthand +
  `-name/-duration/-easing/-intensity` per slot in canonical and
  adapter output (stillness vars for omitted), custom keyframes
  namespaced `theme-anim-<id>-<slot>`, adapter `@anim-*` bindings.
  migration: motion synthesizes ambient when unstated, both stated
  rejected, legacy `--theme-motion-animation` derived from ambient
  for old vendored material.css; new material.css falls back to
  legacy var for old theme css. cookie/boot untouched. 9c76bde.
- material.css: 13 library keyframes (grid-scroll, tracking-roll,
  flicker, grid-rush, crt-warmup, tracking-settle, ink-bleed,
  page-unfold, glow-bloom, chroma-jitter, scan-crawl, sprite-hop,
  shadow-collapse), role bindings (ambient texture layer,
  html.theme-enter body, control focus/hover/press, open/close/
  select/toggle hooks), amplitude via `--theme-anim-intensity`.
  living retune reads `--theme-anim-ambient-name`. 81bbb4e.
- pilot definitions (durations/intensities are judgment calls,
  table in schema.md): synthwave grid-scroll 12s/0.35 +
  grid-rush 900ms/0.8 + glow-bloom 320ms/0.7; vhs tracking-roll
  7s/0.45 + tracking-settle 700ms/0.8 + chroma-jitter 240ms/0.6
  ×2; phosphor flicker 4s/0.4 (dip softer than legacy) +
  crt-warmup 1100ms/0.85 + scan-crawl focus 600ms/0.35; paper
  ink-bleed 900ms/0.6 + page-unfold open 520ms/0.7, nothing else;
  gameboy sprite-hop enter 480ms/0.9 + hover 240ms/0.35 (decision:
  sprite bounces, glow is synthwave's language) +
  shadow-collapse press 120ms/1.0. motion tokens retired on
  synthwave/vhs/phosphor; other 19 themes state no animation.
  themes-all.css regenerated. 16f8127.
- distinctness: signature 19 → 28 props (nine slot names), all-24
  floor holds (276 pairs, min 5, bbs/fasttracker2), pilot five
  pairwise animation diffs ≥3.
- suites: python 87/87 (was 71), node 52/52, all 24 definitions
  validate, vendored-build smoke ok.
- owed phase 2: selector/boot add `theme-enter` class to <html>
  + dispatch `casu:theme-enter` + remove on animationend/timeout
  (contract in CONTRACT.md); plates preview proving slots +
  selector preview; fixed-chrome containing-block eyeball during
  enter; oz eyeball on pilot durations/intensities (phosphor
  flicker softness, gameboy hover hop, paper close asymmetry);
  deploys (endpoint/material.css/themes-all) preview-first.

## animation slots pilot — phase 2 (dec 13, 2026 late, oz approved)

selector/boot trigger, shared sync, plates preview, endpoint
prod. pilot five unchanged from phase 1; other 19 stillness.

- selector: draft pick plays enter (re-pick replays), apply
  replays, cancel replays committed enter only on
  theme-changing revert, palette/font previews quiet, mount
  never (boot owns first paint). catalogue/bootMap carry
  `enter: {durationMs, delayMs} | null`. cards carry
  `.material-selected`. node 60/60 (8 new red-first), python
  87/87. themes a229c4c.
- boot: saved pilot theme enters on load — class pre-paint
  after data-theme (fill backwards, no flash), event + removal
  armed at DOMContentLoaded, `data-enter-boot` marker so a
  selector enter in the first second is not killed by boot's
  timer. stillness themes: no class, no event. every
  navigation re-enters (documented judgment in CONTRACT.md).
- shared: themes-hub.css regenerated (24 themes + animation
  library), synced to 10 hub-language adopters (projects-hub,
  art-plates, essays, journal, living-wiki, lyrics, markus,
  suno, ipa, rhymecrafter). panel open/close hooks in
  theme-selector.js; panel + pet appended to <html>, not
  <body> — measured containing-block jump during enter at
  scrollY 600 (panel top 28px -> -573px), stable after fix
  (36px before/during/after). taskitus f7b6bf59.
- material.css defect found by pixel-diff: texture layer
  (body::before, z-index -1) painted behind opaque body
  background — synthwave grid/ambient and paper ruled texture
  invisible on plates, screencast frames byte-identical.
  `body { isolation: isolate }` fixes stacking everywhere
  material.css is vendored. themes b234a8d.
- plates: boot snippet regenerated in index + 33 subpages via
  gen.py (themeToggle preserved). adoption 1016/0,
  distinctness 305/0 (vhs motion anchor now
  theme-anim-tracking-roll). headless verify
  (tools/verify-animation.cjs) 28/28: boot enter grid-rush
  0.9s + removal, per-slot computed names/durations for pilot
  five (ambient/enter/hover/press/focus/open as stated, paper
  hover none), hub + milky still, reduced-motion none
  anywhere, screencast pixel-diff synthwave ambient + enter,
  selector preview paper ink-bleed + cancel revert grid-rush,
  paper panel page-unfold. screenshots
  animation-screenshots/ (static; motion proof is computed +
  pixel-diff). preview deploy token
  plates-7apvhmtplg6whlhjvyuwqmc234 verified live at
  plates.preview.casuconsulto.click; canonical prod untouched,
  no switch flip, plates prod not shipped.
- themes endpoint: preview token
  themes-5esrcj3yehxlfnvbanzl3ymezi (preview origin is
  static-only, api function not served there — catalogue
  proof is prod-side), prod token
  themes-ps4x2maeyiqufffw7zax6oyb4q verified. prod catalogue
  200, 24 themes, enter timing on pilot five only, origins
  dashboard 13 / la.playa 1 / trackist 10 (selector grouped);
  material.css 200 with animation library; selector.js +
  boot-snippet.txt carry the trigger; /v1/material.css still
  empty (known residual, unversioned canonical). deploy copy
  synced from themes repo; taskitus 107e418b.
- trackist/tunes/hub untouched; definitions they consume
  validate (suites above).
- owed: oz eyeball — pilot durations/intensities, boot enter
  on every navigation (plates subpages especially), texture
  now visible on all material adopters once they redeploy,
  phone check. plates prod + adopter redeploys are batched
  releases, oz's call.
