# theme token schema

a theme definition is one json file, `themes/<id>.json`. this is the
reference for every field: meaning, type, and the default used when a
theme omits it. `schema.json` is the same schema for tooling;
`generate.py` validates against it (unknown keys are rejected).

the schema was designed against the most structural themes we have —
the player's bbs and terminal, the dashboard's vhs, studio, helm, and
classic — not around playa. playa is the least structural theme in
the set (the player's base stylesheet *is* its language); a schema
that only fit playa would be a palette schema, which is the failure
mode this repo exists to kill. every token below exists because at
least one real theme does the thing it describes; the evidence column
says which.

## top level

| field | type | default | meaning |
|---|---|---|---|
| `id` | string, slug | required | theme id; becomes `data-theme="<id>"`. |
| `name` | string | required | display name for pickers. |
| `origin` | string, project slug | required | project that originated the theme (`dashboard`, `la.playa`, `trackist`). selectors segregate themes by origin with group headings, host project first (oz, dec 11). random rolls across all groups. |
| `description` | string | `""` | one line: what the language is. |
| `scheme` | `"dark"` \| `"light"` \| `"auto"` | `"dark"` | color scheme. `auto` follows `prefers-color-scheme` (dashboard classic). emitted as `color-scheme` in canonical output. |
| `font` | object | required | see below. |
| `colors` | object | required | the theme's colors — for a multi-palette theme, its default palette. |
| `colorsDark` | object | none | dark color set for `scheme: "auto"` themes (dashboard classic): subset override resolved over `colors`, emitted under `@media (prefers-color-scheme: dark)`, contrast-gated like `colors`. rejected unless scheme is `auto`. |
| `structure` | object | all defaults | the reskin tokens. |
| `animation` | object | `{}` (stillness) | per-theme animation slots (dec 13 2026 pilot, below). top-level, not a structure group: slots are a map of named behaviours, not flat tokens. every slot optional; omitted = the theme is still there, on purpose. |
| `palettes` | array | `[]` | color schemes inside the theme. empty = single-palette theme (playa, hub). |
| `defaultPalette` | string | first palette | palette id used when none is stored. |
| `escapeHatch` | object | none | bespoke css, with a required `reason`. last resort. |

### font

| field | type | default | meaning |
|---|---|---|---|
| `font.preferred` | string, slug | required | preferred font slug (e.g. `gohu`, `bigblueterm`, `mononoki`). font follows theme: picking the theme switches to this font; a manual pick sticks until the next theme change. font files are not hosted here. |

## colors

canonical semantic names. projects whose stylesheets speak other
names map them through an adapter (`adapters/<project>.json`) rather
than renaming anything. all values are css colors (`#rgb`, `#rrggbb`,
`#rrggbbaa`, `rgb()`, `rgba()`, `color-mix()`).

| token | meaning | evidence |
|---|---|---|
| `background` | page ground | everywhere |
| `surface` | panel/card ground, one step off background | player `--pane`, dashboard `--card` |
| `surfaceRaised` | raised panel / hover ground | player `--pane2` |
| `separator` | hairline row separators | player `--row` |
| `border` | ordinary borders | player `--line`, dashboard `--line` |
| `borderStrong` | emphasis/dashed borders, must read stronger than `border` | player `--line-strong`, dashboard `--btn-line` |
| `dim` | disabled/dim elements | player `--dim` |
| `text` | primary text | player `--text`, dashboard `--ink` |
| `muted` | secondary text (contrast-gated, see below) | everywhere |
| `positive` | go / playing / ok accent | player `--green`, dashboard `--ok` |
| `warning` | caution accent | player `--amber`, dashboard `--warn` |
| `attention` | attention/banner surface (dashboard pairs it with `onHighlight` text; playa's onHighlight is text-on-pink — adapters decide the pairing) | dashboard `--yellow` (every theme/palette sets it; deriving it from `warning` broke banner contrast in 13 of 55 combos, dec 11) |
| `highlight` | hot accent (selection, markers) | player `--pink`, dashboard `--bad` is close but not identical — adapters decide |
| `info` | links / interactive accent | player `--cyan`, dashboard `--blue` |
| `danger` | error/destructive accent | player `--red`, dashboard `--bad` |
| `tint` | hover/selected background tint | player `--tint` |
| `tintActive` | playing/active background tint | player `--tint2` |
| `onPositive` | text on a `positive` button | player `--on-green` |
| `onInfo` | text on an `info` button | player `--on-cyan` |
| `onHighlight` | text on a `highlight` button | player `--on-pink` |

all 19 are required in `colors`. a palette overrides any subset;
missing keys inherit the theme's `colors`. (terminal's 34 palettes
and bbs's 5 are the multi-palette case; their derived values —
muted dimming, tints, on-colors — are computed by whoever writes the
definition, as the player's generator does today. the schema stores
resolved colors, not recipes.)

### the contrast gate

`text` and `muted` must each clear **4.5:1** (wcag aa body text)
against `background` and against `surface` — four pairs, checked in
the theme's `colors` and in every palette's resolved colors. below
the floor is a validation error: the definition does not generate.
4.5:1 is the floor trackist's generator already gates its palettes
at; the dashboard audit standard (ink/paper and muted/paper ≥ ~5.7:1)
is the aim, not the floor. playa, the first extraction, clears the
gate with room — text 18.83:1 / 18.29:1 and muted 8.15:1 / 7.92:1
against background / surface — which is why this is a gate and not
a warning. all failures are reported at once, with ratios, so
fixing a definition is one pass.

how values are read:

- hex (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`) and `rgb()`/`rgba()`
  (comma or space syntax, % channels) are parsed.
- alpha is composited, not ignored: a translucent `text`/`muted` is
  measured over its ground, a translucent `surface` over
  `background` (glass cards). a translucent `background` is
  rejected — what shows through a page ground is unknowable here.
- `color-mix()`, `var()`, and `transparent` in a gated token
  (`text`, `muted`, `background`, `surface`) are rejected, not
  skipped. skipping would make the gate opt-out by spelling: write
  `muted` as a color-mix and no pair is ever checked. the schema
  stores resolved colors, not recipes, so resolve the value to
  hex/rgb in the definition, where the gate can see it. non-gated
  tokens may still use those forms.

## structure

every token has a default, so a theme only states what makes it
itself. defaults are the neutral middle (playa-shaped: rounded,
soft-shadowed, unmarked) — a theme that states nothing structural is
a recoloring and should not ship.

### radius

| token | type | default | evidence |
|---|---|---|---|
| `structure.radius.card` | css length | `8px` | dashboard `--radius` (0 bbs/terminal/gameboy/c64, 14px midnight); player hub/bbs/terminal square everything |
| `structure.radius.control` | css length | `8px` | buttons/inputs; dashboard pills derive from `--radius` |
| `structure.radius.sheet` | css length | `14px` | player now-bar/drawer sheets; dashboard sheet radius |

### border

| token | type | default | evidence |
|---|---|---|---|
| `structure.border.width` | css length | `1px` | hub 2px, gameboy 3px, bbs 3px |
| `structure.border.style` | `solid` \| `double` \| `dashed` \| `dotted` | `solid` | bbs double-line panels and headers; dotted added dec 13 2026 for playa |
| `structure.border.emphasisWidth` | css length | `1px` | hub 2px panel borders, studio 6px card accent edge |
| `structure.border.panelStyle` | border-style family (below) | inherits `border.style` | material layer, dec 13 2026 |
| `structure.border.controlStyle` | border-style family | inherits `border.style` | material layer |
| `structure.border.separatorStyle` | border-style family | inherits `border.style` | material layer |

the border roles are the material layer's answer to one style for
everything: playa's settings borders are dotted while its controls
are solid (oz's screenshot, dec 13 2026), vhs separators dash while
its panels don't, paper rules dotted separators inside solid
panels. the role enum is the full css-native border-style family —
`solid dashed dotted double groove ridge inset outset none` —
because the bevels (groove/ridge/inset/outset) render from the
border color alone: no extra tokens, no per-theme css, and they
are the native material of tracker/retro chrome. an omitted role
inherits the legacy `border.style` in `resolved_structure`, so
every pre-material definition keeps its exact borders until it
states roles; only then do roles diverge.

### shadow

| token | type | default | evidence |
|---|---|---|---|
| `structure.shadow.style` | `none` \| `hard` \| `soft` \| `glow` \| `inset` | `soft` | hub hard offset, bbs/terminal/midnight none, phosphor/vhs/helm glow, studio inset |
| `structure.shadow.value` | css shadow | `0 8px 28px rgba(0,0,0,.65)` | dashboard `--shadow` verbatim per theme |

### overlay and background

| token | type | default | evidence |
|---|---|---|---|
| `structure.overlay.kind` | `none` \| `scanlines` \| `halftone` \| `halftone-scanlines` \| `grid-floor` \| `frame` | `none` | terminal/phosphor/vhs scanlines, hub halftone+scanlines, synthwave grid floor, c64 frame border |
| `structure.overlay.intensity` | number 0–1 | `0.2` | hub's field is "very quiet", terminal's faint crt |
| `structure.background.kind` | `flat` \| `halftone` \| `gradient` | `flat` | hub dot field, synthwave gradient |

### typography

| token | type | default | evidence |
|---|---|---|---|
| `structure.typography.headingCase` | `none` \| `uppercase` \| `lowercase` | `none` | bbs/gameboy/c64/studio/helm uppercase headings |
| `structure.typography.headingLetterSpacing` | css length | `0` | bbs .08em, helm .11em, studio .09em |
| `structure.typography.buttonCase` | `none` \| `uppercase` \| `lowercase` | `none` | hub/helm uppercase buttons |
| `structure.typography.buttonLetterSpacing` | css length | `0` | hub .04em, helm .06em |
| `structure.typography.headingShadow` | `none` \| `chroma` \| `glow` \| `offset` | `none` | hub/vhs chromatic aberration, phosphor/helm glow; `offset` (dec 13) is the hard-shadow themes' solid misregistered copy — gameboy/lsdj |
| `structure.typography.lineHeight` | number | `1.5` | terminal 1.45 dense |

### markers

| token | type | default | evidence |
|---|---|---|---|
| `structure.markers.section` | string | `""` | hub `▸ `, bbs `── `, terminal `$ ` |
| `structure.markers.groupClosed` | string | `""` | bbs `[+] ` |
| `structure.markers.groupOpen` | string | `""` | bbs `[-] ` |
| `structure.markers.cursor` | `none` \| `block-blink` | `none` | hub/terminal blinking block after the wordmark |

### selection and focus

| token | type | default | evidence |
|---|---|---|---|
| `structure.selection.background` | color token name or `default` | `default` | hub highlight, bbs reverse-video (text), terminal positive |
| `structure.selection.color` | color token name or `default` | `default` | bbs background, hub background |
| `structure.focus.outlineWidth` | css length | `2px` | hub focus outline |
| `structure.focus.outlineColor` | color token name | `info` | hub cyan outline |
| `structure.focus.outlineOffset` | css length | `2px` | hub offset |

### density

| token | type | default | evidence |
|---|---|---|---|
| `structure.density.scale` | `compact` \| `normal` \| `roomy` | `normal` | terminal dense rows |
| `structure.density.rowPaddingY` | css length | `12px` | player rows 12px, terminal 8px |

### chrome

| token | type | default | evidence |
|---|---|---|---|
| `structure.chrome.topbar` | `plain` \| `pane` \| `boxed` \| `titlebar-dots` | `plain` | bbs/terminal pane status bar, studio boxed topbar, terminal title-bar dots |
| `structure.chrome.card` | `plain` \| `flat` \| `boxed` \| `beveled` \| `accent-edge` \| `glass` \| `boxed-sections` | `plain` | studio left accent edge, helm glass blur cards, vhs boxed sections; dec 13 additions: `flat` nanoloop (no shadow, no lift), `boxed` gameboy/lsdj (emphasis-width panel border), `beveled` inset bevel highlights for tracker chrome |
| `structure.chrome.cardBlur` | css length | `0` | helm backdrop blur 5px; `glass` with blur `0` renders 5px |

### texture and motion (material layer, dec 13 2026)

the diagnosis (oz, dec 13): themes felt like palette+font swaps —
vhs said "tracking lines" but didn't feel like vhs — because
structure tokens were emitted as vars and nothing rendered them.
texture is the surface grain; motion is how the grain moves. the
generator renders both into material vars (below) and the shared
`material.css` paints them; see CONTRACT.md for adopter duties.

| token | type | default | evidence |
|---|---|---|---|
| `structure.texture.kind` | `none` \| `halftone` \| `ruled` \| `scanlines` \| `tracking` \| `grid` \| `paper` \| `living` | `none` | vhs tracking, paper ruled, gameboy halftone, phosphor/terminal scanlines, synthwave/lsdj grid; `paper` is fibrous cross-hatch for sheet-like surfaces that aren't ruled; `living` is engine-backed (below) |
| `structure.texture.intensity` | number 0–0.6 | `0.2` | legibility cap: past 0.6 the grain eats the text. the generator rejects above it, it does not clamp — a definition asking for more is a definition to fix |
| `structure.texture.scale` | css length | `6px` | texture period: scanline pitch, dot pitch, ruling height (paper 28px) |
| `structure.texture.density` | number 0–0.4 | `0.16` | living only: glyph-field fill fraction (hub's field runs at the mockup's 16%). rejected above 0.4 — past that the field is a wall, not weather |
| `structure.texture.glyph` | color token name | `text` | living only: token the pale base glyphs paint in. accent glyphs derive from `positive` / `highlight` / `info` |
| `structure.texture.effects` | space-separated subset of `pockets ripples matrix scan vhs` | all five | living only: which weather tiers run. unknown or duplicated tiers are rejected |
| `structure.texture.resting` | static texture kind (not `living`) | `halftone` | living only: the static recipe emitted as `--theme-texture-image` — what non-engine adopters, engine-off, and reduced-motion surfaces paint. halftone is hub's resting texture, not its identity |

### living texture (dec 13 2026, oz ~18:31–18:51 cst)

oz's ruling: **the hub's primary identity is the living
background** — glyph field twinkling, pockets of signal, pointer
ripples/tears, one slow matrix column, scan sweep, vhs tracking
band and rare flashes, toggle, reduced-motion still. halftone is
only its resting/base texture. and **both** directions hold: the
hub theme brings the living background wherever it's picked, and
the hub site keeps the living background under every theme,
retuned by the theme rather than replaced.

`texture.kind: "living"` is therefore not a gradient recipe; it
is an engine-backed material. the definition states the engine's
parameters (`density`, `glyph`, `effects`, `resting`, plus the
shared `intensity` cap); the generator emits them as
`--theme-living-*` vars and renders the *resting* recipe into
`--theme-texture-image`, so a surface without the engine degrades
to the resting texture instead of to nothing. stating
`density`/`glyph`/`effects`/`resting` on a non-living texture is
rejected — dead tokens are how recolorings happen.

the engine itself (`living-background.js` + `living-background.css`
in this repo, vendored like `material.css`) and the two adoption
modes (`theme`: active only while a living theme is picked,
lazy-loaded; `site`: always active, parameters retuned from the
picked theme's tokens) are specified in CONTRACT.md, "the living
background". retune parameters derive from the picked theme's
texture kind/intensity, motion, and colors — not from a per-theme
hand table — so a new theme retunes correctly by stating its
material honestly.
| `structure.motion.kind` | `none` \| `tracking-drift` \| `flicker` | `none` | legacy ambient-only motion: vhs tracking band crawls; flicker is crt brightness wobble through the texture's own opacity. superseded by `animation.ambient` (below); kept as a migration alias, not a second system |
| `structure.motion.duration` | css time | `8s` | one drift/flicker cycle. `material.css` always disables motion under `prefers-reduced-motion` — the token cannot opt out |

recipes are generator-owned gradient stacks baked from the
resolved colors (adapter output has no `--theme-*` color vars to
reference, so recipes carry hex). alpha is capped twice: recipe
colors sit at fixed `color-mix` percentages and
`--theme-texture-opacity` carries the intensity. `ruled` includes
the notebook margin rule — a vertical line in the `danger` accent
at a fixed 3.5rem; margin position is page furniture, not a token.
palette switches recolor components but not the grain: grain is
identity, not palette. `overlay`/`background` kinds predate this
layer and stay for projects rendering their own overlays;
material adopters should treat texture as the successor and not
render both.

## animation slots (dec 13 2026 pilot, oz approved)

texture is what a theme is made of; animation slots are how it
moves when something happens. synthwave's grid should scroll and
its controls should bloom; paper should do almost nothing, and
that nothing is also identity. a theme states, per interaction,
which named animation plays — or states nothing, and is still
there. **omitted slot = stillness identity**, not a missing
feature: paper has no hover because ink does not jitter, and the
definition says so by absence (pinned in tests, documented in
the pilot table below).

`drag` is explicitly out of the pilot: dragging is
pointer-tracked continuous motion, not a slot animation with a
duration, and bolting it onto this taxonomy would fake it.
`drag` as a slot name is rejected like any unknown slot.

```json
"animation": {
  "ambient":     { "name": "grid-scroll", "duration": "12s",
                   "easing": "linear", "intensity": 0.35 },
  "theme-enter": { "name": "grid-rush", "duration": "900ms",
                   "easing": "ease-out", "intensity": 0.8 },
  "hover":       { "name": "glow-bloom", "duration": "320ms",
                   "easing": "ease-out", "intensity": 0.7 }
}
```

### slots, roles, caps

caps are validated, not clamped, same as texture intensity: a
definition asking for more is a definition to fix. durations are
ceilings because interaction animation that outstays the
interaction is lag with branding.

| slot | generic role (`material.css` binding) | duration | delay | iteration | intensity |
|---|---|---|---|---|---|
| `ambient` | texture layer (`body::before`) | 2000ms–120s per cycle | ≤1000ms | `infinite` allowed, default | ≤0.6 |
| `theme-enter` | `body` while `<html>` carries `.theme-enter` | ≤1600ms | ≤1000ms | finite | ≤1 |
| `hover` | controls `:hover` (not `:disabled`) | ≤600ms | ≤150ms | finite | ≤1 |
| `press` | controls `:active` (not `:disabled`) | ≤600ms | ≤150ms | finite | ≤1 |
| `focus` | controls `:focus-visible` | ≤600ms per cycle | ≤150ms | `infinite` allowed, default | ≤1 |
| `open` | panels/modal opening (hooks below) | ≤900ms | ≤300ms | finite | ≤1 |
| `close` | panels/modal closing (hooks below) | ≤900ms | ≤300ms | finite | ≤1 |
| `select` | selected items (`aria-selected`, hooks) | ≤600ms | ≤150ms | finite | ≤1 |
| `toggle` | toggled-on controls (`aria-pressed`/`aria-checked`/`:checked`, hooks) | ≤600ms | ≤150ms | finite | ≤1 |

the ambient floor (2000ms) is a strobe guard: an ambient cycle
faster than that is flashing, not weather. the ambient intensity
cap matches texture's 0.6 legibility cap — ambient animation
paints on the texture layer, under the text, forever.
`theme-enter` at ≤1600ms never blocks reading: it animates
`transform`/`opacity`/`filter`/`clip-path` only, content is
present and clickable throughout, and fill is `backwards` (the
first frame holds during delay; after the end the body returns
to its natural styles, so a stale trigger class cannot leave a
permanent filter/transform containing block behind). fill per
slot is generator-owned: `ambient`/`focus` none (they loop),
`theme-enter`/`open` backwards, `close` forwards (the app hides
the element on `animationend`), `hover`/`press`/`select`/
`toggle` both (the end state holds while the state holds).

### slot definition fields

| field | type | default | meaning |
|---|---|---|---|
| `name` | library name | — | named animation from the library below. exactly one of `name` / `keyframes` |
| `keyframes` | object | — | constrained custom keyframes (escape hatch, below) |
| `duration` | css time | required | one cycle; caps above |
| `easing` | easing | `linear` ambient, `ease-out` else | `linear ease ease-in ease-out ease-in-out step-start step-end`, `steps(n[, start\|end])` (n 1–60), or `cubic-bezier(x1,y1,x2,y2)` with x in 0–1. anything else rejected |
| `intensity` | number >0 | `0.5` | amplitude multiplier, exposed to keyframes as `--theme-anim-intensity`. 0 is rejected: a stated slot that cannot be seen is a dead token — omit the slot for stillness |
| `direction` | `normal` \| `reverse` \| `alternate` \| `alternate-reverse` | `normal` | css animation-direction |
| `delay` | css time | `0ms` | caps above; interactive slots answer fast or not at all |
| `iteration` | number >0, ≤10, or `"infinite"` | `infinite` ambient/focus, `1` else | `"infinite"` anywhere else is rejected — a hover that loops forever is ambient wearing a costume |

unknown slots, unknown names, a library name in a slot it does
not declare, unknown fields, over-cap values, and bad easings
are all validation errors.

### the named library

keyframes live in `material.css` as `@keyframes theme-anim-<name>`,
bound to roles through vars only — no per-theme selectors.
every library keyframe animates only `transform`, `opacity`,
`filter`, `clip-path`, and `background-position`: no layout
shift, pointer events unaffected. amplitude scales with
`--theme-anim-intensity`, which the binding sets from the slot's
intensity var; loop-distance names (grid-scroll, tracking-roll)
keep their distance fixed to the texture period multiple so the
loop point stays invisible, and intensity scales their
brightness/opacity wobble instead. ambient names paint through
the texture layer and respect `--theme-texture-opacity` as
their base, like the legacy motion keyframes did.

an ambient slot on a theme whose texture paints nothing
(`texture.kind: none`, opacity 0 — bbs, fasttracker2, midnight,
milky, nanoloop, renoise, playa) would be a dead token: stated
movement nobody can see, the same defect as intensity 0. such
themes state no ambient; their identity lives in the other
slots. hub states no ambient either — the living engine is its
ambient, and `html.living-on` stands the texture layer down.
(batch, dec 13 2026.)

| name | slots | what it does |
|---|---|---|
| `grid-scroll` | ambient | texture grid drifts downward one period-multiple, opacity breathing slightly |
| `tracking-roll` | ambient | tracking band crawls (legacy drift distance) with a brightness catch as it passes |
| `flicker` | ambient | crt brightness wobble through texture opacity; at the 0.6 cap the dip matches legacy flicker depth |
| `grid-rush` | theme-enter, open | rush toward the viewer: scale/clip settle, saturation surge decaying |
| `crt-warmup` | theme-enter, open | crt turn-on: bright horizontal line expands to full frame, color warming in |
| `tracking-settle` | theme-enter, open, close | mis-tracked frame judders, then settles into registration |
| `ink-bleed` | theme-enter, open, close | ink soaking into paper: blur/contrast resolve, slight rise |
| `page-unfold` | open, close, theme-enter | page tips open around its centre, clip revealing |
| `glow-bloom` | hover, focus, select, toggle, open | accent glow blooms around the control, 1px lift |
| `chroma-jitter` | hover, press, select, toggle | chromatic split judders ±2px and re-registers |
| `scan-crawl` | focus, hover, select | scanline shadow crawls down the control, brightness wave |
| `sprite-hop` | theme-enter, hover, press, select, toggle | two-hop sprite bounce; pair with `steps()` easing for pixel feel |
| `shadow-collapse` | press, toggle, select, close | control translates into its hard shadow (transform only — box-shadow is not animated) |
| `raster-bar` | ambient | c64 raster bar: texture drifts one period-multiple while a brightness wave crests mid-cycle (batch) |
| `radar-sweep` | ambient | slow brightness sweep across the texture grid, sideways drift one period-multiple (batch) |
| `scanline-drift` | ambient | scanlines crawl uniformly downward, no brightness catch — weather, not tracking error (batch) |
| `dot-drift` | ambient | halftone dots drift diagonally one period-multiple, opacity breathing (batch) |
| `dither-shimmer` | ambient | dithered fill shimmers in place: stepped 1px jitter + opacity/contrast wobble, no travel (batch) |
| `glyph-settle` | theme-enter, open | glyphs settle into the field: small stepped drop, opacity resolving; brief, never fights the living engine (batch) |
| `type-in` | theme-enter, open | typewriter reveal: clip opens left-to-right; pair with `steps()` so characters land, not wipe (batch) |
| `window-unfold` | open, close, theme-enter | window unfolds from its top edge: clip + slight scaleY settle (batch) |
| `load-stripes` | theme-enter, open | loading stripes: stepped brightness/hue cycling while the frame clip-reveals (batch) |
| `glass-sheen` | open, hover, theme-enter | sheen passes over glass: brightness/drop-shadow sweep, slight rise (batch) |
| `sweep-in` | open, theme-enter, close | radar sweep-in: clip reveals left-to-right behind a glowing sweep edge (batch) |
| `tide-in` | theme-enter, open | tide comes in: rise + bottom clip reveal, saturation settling (batch) |
| `pattern-settle` | theme-enter, open | pattern rows scroll and settle: stepped downward travel into registration (batch) |
| `panel-drop` | theme-enter, open, close | heavy panel drops in and thuds: travel, small overshoot, brightness settle (batch) |
| `workbench-open` | theme-enter, open, close | workbench window zoom-opens from centre: clip expanding, stepped (batch) |
| `grid-pop` | theme-enter, select, toggle, hover | grid cell pops: stepped scale overshoot and settle (batch) |
| `chip-boot` | theme-enter, open | console chip boot: stepped brightness/saturation pulse, scale settle (batch) |
| `marker-flip` | select, toggle | selection marker flips over: rotateX through edge-on, brightness catch (batch) |
| `blink` | focus, hover, select, toggle | hard blink: stepped visibility dip, ends visible; infinite in focus (cursor), finite elsewhere (step/sprite flicker) (batch) |
| `bevel-press` | press, toggle, select | bevelled control depresses: 2px travel down, brightness drops, held while pressed (batch) |
| `ripple` | press, toggle, select | press ripple: accent ring expands via drop-shadow blur and fades (batch) |
| `bevel-highlight` | hover, focus, select | bevel catches light: brightness/contrast up, no lift, held while hovered (batch) |
| `accent-slide` | hover, select, focus | accent edge slides in: small sideways travel + accent drop-shadow, held (batch) |
| `vu-bounce` | hover, select, toggle | vu needle bounce: overshoot up, dip, settle (batch) |
| `wave-sway` | hover, select, toggle | gentle sway: rotate/translate sine, ends at rest (batch) |
| `reticle-crawl` | focus, hover | targeting reticle crawls its square: micro-translate corners + accent shadow, loops in focus (batch) |
| `accent-flash` | select, toggle, press | accent flash decays: brightness/saturation surge + accent glow settling (batch) |
| `soft-pulse` | select, toggle, hover | one soft pulse: scale/brightness swell and return; the near-still themes' only movement (batch) |

### custom keyframes (constrained escape hatch)

for a movement no library name describes, a slot may state
`keyframes` instead of `name`:

```json
"hover": {
  "duration": "300ms", "intensity": 0.6,
  "keyframes": {
    "0%":   { "transform": "translateY(0)" },
    "50%":  { "transform": "translateY(calc(-4px * var(--theme-anim-intensity)))",
              "opacity": 0.9 },
    "100%": { "transform": "translateY(0)" }
  }
}
```

stops are `from`/`to`/percentages 0–100, at least two, no
duplicates after normalization. stop properties are whitelisted
to `transform`, `opacity`, `filter`, `clip-path`,
`background-position` — layout properties (`width`, `margin`,
`top`, …) and everything else are rejected, because a theme
must never move the page furniture. values are emitted safely:
`url()`, `var()` other than `--theme-anim-intensity` /
`--theme-texture-opacity`, `expression()`, `!important`, and
statement-breaking characters are rejected. the generator emits
custom keyframes namespaced as
`@keyframes theme-anim-<theme-id>-<slot>` in canonical and
adapter output alike, so two themes' custom hovers never
collide in a vendored bundle. prefer a library name; if three
themes want the same custom movement, it graduates to the
library.

### migration: motion token → animation.ambient

the legacy `structure.motion` token is ambient-only animation
before slots existed. migration rules, in order:

1. `animation.ambient` stated and `motion.kind` non-`none`:
   **rejected** — two ambient definitions is ambiguity, not
   layering. remove the motion token.
2. `animation.ambient` omitted, `motion.kind` non-`none`: the
   generator synthesizes ambient from motion —
   `tracking-drift` → `tracking-roll`, `flicker` → `flicker`,
   duration preserved, easing `linear` / `steps(1, end)`
   respectively, intensity 0.5. a theme may add hover/enter
   slots without restating its ambient.
3. neither stated: stillness. no ambient var animation.
4. legacy output is preserved for old vendored `material.css`
   copies: `--theme-motion-animation` is still emitted — from
   the motion token when stated, else derived from a stated
   ambient whose name has a legacy equivalent (`grid-scroll` /
   `tracking-roll` → `theme-tracking-drift`, `flicker` →
   `theme-flicker`, same duration), else `none`. new
   `material.css` reads `--theme-anim-ambient` and falls back to
   `--theme-motion-animation`, so old theme css + new material
   and new theme css + old material both keep moving.
5. the living-background retune derivation reads
   `--theme-anim-ambient-name` as well as `--theme-motion-kind`,
   so hub-site weather under synthwave/vhs/phosphor keeps its
   emphasis after their motion tokens retire.

cookie/boot are untouched: animation is definition data, not
preference state. nothing about slots enters the `casu-theme`
cookie.

### reduced motion

mandatory, no opt-out, same as motion: `material.css` kills
every slot binding under `prefers-reduced-motion: reduce`
(`animation: none !important` on the texture layer, theme-enter
body, control hover/press/focus, and open/close/select/toggle
hooks). themes cannot opt out; adopters must not re-enable.
the trigger class/hooks may still be added and removed —
harmless, and surfaces may skip adding them via `matchMedia`.

### generated vars

per slot, canonical and adapter output alike (adapter projects
may also bind them via `_structureVars` `@anim-<slot>…` names):

- `--theme-anim-<slot>`: the shorthand
  (`theme-anim-grid-scroll 12s linear 0ms infinite normal none`),
  or `none` when the slot is omitted/synthesized-absent.
- `--theme-anim-<slot>-name`: library/custom name, or `none`.
- `--theme-anim-<slot>-duration`: css time, `0ms` when omitted.
- `--theme-anim-<slot>-easing`: easing, `ease` when omitted.
- `--theme-anim-<slot>-intensity`: number, `0` when omitted.

`material.css` bindings set `--theme-anim-intensity` from the
slot's intensity var on the animated element; that is the var
library and custom keyframes read. adopters' own component css
may consume the slot vars directly for bespoke roles — that is
supported, and the caps still hold because the definition is
where caps live.

## palettes

```json
"palettes": [
  { "id": "amber", "name": "Amber phosphor", "colors": { "background": "#120b00" } }
]
```

`id` (slug, unique in the theme) and `name` are required; `colors`
overrides any subset of the theme's colors. a palette may carry
`scheme: "dark" | "light"` (terminal's light palettes), emitted as
`color-scheme` in the palette rule. generated as
`:root[data-theme="<id>"][data-palette="<palette>"]`. the bare
`:root[data-theme="<id>"]` rule always carries the default palette's
resolved colors, so a missing or stale palette attribute still looks
like the theme.

## escape hatch

```json
"escapeHatch": {
  "reason": "studio's meter strip is a three-stop gradient bar no token describes",
  "css": ":root[data-theme=\"studio\"] .meter { ... }"
}
```

`reason` is required — if you can't say why no token covers it, a
token probably should. escape-hatch css is emitted verbatim after the
generated rules. it is project-shaped by nature (it names classes),
so it only travels to projects that have those classes; prefer adding
a token.

## generated output

canonical generation emits, per theme:

- `:root[data-theme="<id>"]` with every resolved token as a
  `--theme-*` custom property (colors flattened, structure flattened
  with dashes: `--theme-radius-card`, `--theme-border-style`, …) and
  `color-scheme` when `scheme` is not `auto`.
- one `:root[data-theme="<id>"][data-palette="..."]` rule per palette
  with that palette's resolved colors.
- universal structural rules the tokens imply and that are safe on
  any page: `::selection` (when not `default`), `:focus-visible`
  outline, heading case/letter-spacing.
- rendered material vars, in canonical and adapter output alike:
  `--theme-texture-image/-size/-opacity`,
  `--theme-motion-animation`, `--theme-heading-text-shadow`,
  `--theme-card-shadow/-backdrop-filter/-background/-border-width/
  -border-color`, `--theme-control-border-color`,
  `--theme-separator-color`, `--theme-selection-bg/-fg` (system
  `Highlight` pair when selection is `default`),
  `--theme-focus-color`. these are the paint-ready forms;
  `material.css` (repo root, vendored by adopters) binds them to
  generic roles with no per-theme selectors. everything else
  component-shaped (topbar, markers, density) stays the adopting
  project's language layer.
- animation slot vars (above): `--theme-anim-<slot>` shorthand
  plus `-name`/`-duration`/`-easing`/`-intensity` per slot,
  `none`/`0ms`/`ease`/`0` for omitted slots, and any custom
  keyframes as namespaced `@keyframes theme-anim-<id>-<slot>`.
- escape-hatch css, verbatim, last.

adapter generation (`--adapter dashboard`) emits the project's
variable names for colors, in the adapter's declared order, so a
project can vendor a theme without renaming its stylesheet — plus
the canonical structure tokens and universal rules (structure is
canonical even when color names are not; the dashboard migration,
dec 11, is the first adapter consumer of structure). two adapter
extras: `_derived` declares project vars computed from resolved
colors (`"--yellow": "color-mix(in srgb, {warning} 22%, {surface})"`,
emitted per theme/palette/dark set with values substituted), and
`_structureVars` binds project vars to structure tokens
(`"--shadow": "shadow.value"`, `"--radius": "radius.card"`) or,
with an `@` prefix, to rendered material vars
(`"--texture-image": "@texture-image"` emits
`var(--theme-texture-image)`). since the dec 13 batch every
adapter binds the material roles this way (the hub-language set:
border roles/width, texture/motion/heading/card vars, radius
trio, shadow), so any project vendoring `material.css` reskins
materially, not just chromatically.

## pilot identities (dec 13 2026)

six themes carry the material pilot; a signature test pins them
pairwise distinct in at least four of the material properties
(nineteen since the living texture, twenty-eight since the
animation slots added the nine slot names), so collapsing two
back into palette swaps fails ci, not oz's eye.

- **vhs** — tracking texture (0.38) + tracking motion (now
  `animation.ambient: tracking-roll`, see animation pilot),
  chroma uppercase headings, dashed separators, boxed sections.
  neon pink/cyan unchanged.
- **gameboy** — 3px solid roles, square, halftone grain, offset
  headings, hard shadow, boxed. font stays `proggyclean`, the
  settled dashboard mapping; heavydata belongs to lsdj.
- **paper** — ruled texture with margin rule, dotted separators
  in solid panels, ink on cream, roomy.
- **playa** — dotted panel/separator borders are its material;
  identity otherwise untouched.
- **lsdj** (new, origin trackist) — extracted from trackist's
  gameboy palette + generated vars: bg `#9bbc0f`, panel `#91b30f`,
  text `#0f380f`, border `#7c9f0f`, accents `#306230` / `#1f5a4a`
  / `#8a2a2a` / `#7a3a5a`, font `heavydata`, 3px square boxed,
  grid grain, offset uppercase headings, reverse-video selection,
  compact. muted `#1a421a` is derived darker than trackist's
  text-dim to clear the contrast gate on surface.
- **nanoloop** (new, origin trackist) — extracted from the
  p4-white default palette: bg `#0a0a0a`, text `#e8e8e8`, amber
  `#e8c96a`, font `gohu`; thin solid borders, flat, no texture,
  no shadow, .18em uppercase headings, roomy. the minimal
  contrast case against lsdj's chunk.

hub/phosphor/terminal/synthwave/bbs gained only trivially
evidenced grain/roles in the pilot; the batch below finished
them and the rest.

## batch identities (dec 13 2026, oz approved ~15:58 cst)

the pilot proved the layer; the batch gives every theme a
material identity and extracts trackist's remaining eight themes.
the signature test now pins all 24 themes pairwise distinct in at
least four of the material properties (sixteen at the batch,
nineteen with living, twenty-eight with animation slot names;
276 pairs, minimum observed 5 at the batch, no exceptions —
closest: bbs/fasttracker2, nanoloop/milky, nanoloop/renoise).
every definition states border roles, texture, motion (or its
`animation.ambient` successor), and chrome explicitly; no neutral
defaults left unexplained.

central ten (colors/palettes untouched except midnight's shadow,
none -> soft):

- **hub** — boxed 2px solid roles, chroma headings, hard shadow,
  block cursor, headings lowercase. texture was written here as
  halftone grain (0.25); oz corrected that dec 13 ~18:31 cst —
  the living background is the identity, halftone its resting
  texture. definition now states `texture.kind: "living"`
  (density 0.16, all five effect tiers, resting halftone).
- **phosphor** — scanlines (0.3, 3px) + flicker (4s, wobbles
  through the texture opacity, never above it; now
  `animation.ambient: flicker`), glow
  uppercase headings, rounded crt radius.
- **terminal** — dense plain: faint scanlines eased to 0.12,
  flat square panels, no shadow, compact 8px rows, `$ ` marker.
- **bbs** — double panel/separator rules, solid controls, boxed,
  no grain (the double line is the texture), `[+]`/`[-]` markers.
- **classic** — retro-os bevels: groove panels, outset controls,
  ridge separators at 2px, beveled chrome over the soft shadow,
  faint paper grain (0.1). radius stays modern.
- **c64** — thick frame: 3px solid panels, double separator as
  the inner frame line, 16px character-grid grain, offset
  uppercase headings, compact.
- **midnight** — glass/soft: glass cards (blur 8px) over a soft
  shadow, no grain, lowercase headings/buttons, roomy.
- **synthwave** — 24px grid floor eased to 0.26, scrolling
  slowly (`animation.ambient: grid-scroll` 12s, superseding
  tracking-drift), dashed separators, glow headings.
- **studio** — console: groove panels/separators, outset
  controls, 6px accent edge kept, fine 4px halftone grille,
  dense uppercase.
- **helm** — hud: glass cards kept (blur 5px, existing evidence),
  dashed tick separators, 32px hud grid grain, .11em uppercase,
  compact readouts.

trackist eight (origin `trackist`, single default palette each;
ids/fonts/default palettes verified against trackist
`js/themes.js`, colors from `tools/palettes.json` through the
`gen-themes.py` derivation — surface bg->text 7%, raised 10%,
separator 16%, border 22%, selected 18%, attention bg->accent
28%, dim from muted; material distilled from the `style.css`
deep reskins, component rules stay in trackist):

- **renoise** (gohu, renoise palette) — glossy modern daw: plain
  rounded panels (6/5/9px), soft shadow, no grain, amber
  selection. muted `#7a7a80` -> `#8d8d94` for the gate.
- **fasttracker2** (proggyclean, tango-dark) — dos: double
  panel/separator, inset controls, boxed, square, dense .14em
  uppercase, no grain. muted as derived.
- **impulse** (3270, tomorrow-night) — bevelled slab: inset
  panels, outset controls, groove separators, beveled chrome,
  paper grain. muted `#797c7c` -> `#979a9a`.
- **protracker** (bigblueterm, amiga) — workbench: solid/outset
  2px, boxed, hard shadow, 4px dither halftone (0.28). muted
  `#8cb2d9` -> `#d5e3f1` (mid-luminance blue ground; muted ends
  near-white, unavoidable at 4.5:1).
- **milky** (mononoki, one-dark) — soft modern: pill controls
  (999px), 14px floating panels, roomy, no grain, calm headings.
  muted `#6d737c` -> `#949ba7`.
- **famitracker** (departuremono, nes) — scanlines (0.22, 4px),
  boxed 2px, pixel-step hard shadow, offset headings, red
  selection/focus. muted as derived.
- **deflemask** (hack, night-owl) — clean console: accent-edge
  channel bar (6px, highlight hue), faint 16px grid, normal
  density, big radii. muted `#768493` -> `#828f9e`.
- **sunvox** (monoid, oxocarbon) — patchbay: dashed roles
  throughout, 16px dotted halftone ground (0.3), glow shadow +
  headings, pink selection/focus. muted as derived.

muted adjustments brighten the derived text-dim (text->bg 45%)
toward text in 12% steps until it clears the gate on surface
with margin; ratios land 4.75-5.57:1 on surface. the
34-palette library staying trackist-local remains the open
call; these are single-default-palette definitions.

## animation pilot identities (dec 13 2026, oz approved)

five themes carry the slot pilot; the other nineteen state no
`animation` and are still in every slot until their batch.
durations/intensities are judgment calls, listed here so oz's
eyeball pass argues with numbers, not vibes. the signature test
counts the nine slot names, and the pilot five are pinned
pairwise distinct including animation.

| theme | slot | name | duration | easing | intensity | notes |
|---|---|---|---|---|---|---|
| synthwave | ambient | grid-scroll | 12s | linear | 0.35 | supersedes motion tracking-drift 12s: same period, grid-specific, softer wobble |
| synthwave | theme-enter | grid-rush | 900ms | ease-out | 0.8 | |
| synthwave | hover | glow-bloom | 320ms | ease-out | 0.7 | |
| vhs | ambient | tracking-roll | 7s | linear | 0.45 | supersedes motion tracking-drift 7s: same distance/duration, brightness catch added |
| vhs | theme-enter | tracking-settle | 700ms | steps(6, end) | 0.8 | stepped judder into registration |
| vhs | hover | chroma-jitter | 240ms | steps(2, end) | 0.6 | iteration 2, then re-registered |
| phosphor | ambient | flicker | 4s | steps(1, end) | 0.4 | supersedes motion flicker 4s; dip shallower than legacy (0.70× texture opacity vs legacy 0.55×) — intentionally softer, oz eyeball decides |
| phosphor | theme-enter | crt-warmup | 1100ms | ease-out | 0.85 | |
| phosphor | focus | scan-crawl | 600ms | linear | 0.35 | infinite while focused; duration at the focus cap |
| paper | theme-enter | ink-bleed | 900ms | ease-out | 0.6 | |
| paper | open | page-unfold | 520ms | ease-out | 0.7 | close deliberately omitted: a page opens, it does not theatrically close |
| gameboy | theme-enter | sprite-hop | 480ms | steps(4, end) | 0.9 | |
| gameboy | hover | sprite-hop | 240ms | steps(2, end) | 0.35 | decision: hover hops small — a gameboy control is a sprite, it bounces; glow would be synthwave's language |
| gameboy | press | shadow-collapse | 120ms | steps(2, end) | 1.0 | collapses into the 4px hard shadow, held while pressed |

paper states no hover, press, focus, select, toggle, ambient,
or close slot — stillness is the identity, ink does not jitter
on hover. that absence is the spec, pinned by test so a future
batch cannot quietly give paper a bounce. synthwave/vhs/
phosphor motion tokens are removed in the same change (the
conflict rule above); legacy `--theme-motion-animation` keeps
deriving for old vendored material.css. paper/gameboy motion
stays `none`, stated.

## animation batch identities (dec 13 2026, oz approved ~20:49 cst)

the remaining nineteen themes get animation identities through
the same slot system; the library grows 13 → 41 names (batch
rows above). durations/intensities are judgment calls, listed
here so oz's eyeball pass argues with numbers, not vibes.
stillness stays identity: milky and nanoloop state exactly one
slot (select soft-pulse) and nothing else, midnight states two,
terminal states no hover, studio states no ambient, hub states
no ambient (the living engine is its ambient) — each pinned by
test. playa states no ambient: its texture paints nothing
(kind none, opacity 0), so an ambient slot would be a dead
token; the wave lives in hover/enter instead. shared mechanisms
share names and differentiate by numbers: type-in (terminal
900ms/24 steps vs bbs 1100ms/32), load-stripes (c64 vs
fasttracker2), bevel-press (classic soft vs impulse slab vs
fasttracker2 chunky vs studio switch vs famitracker pixel-step),
blink (terminal cursor infinite in focus vs lsdj step-blink vs
famitracker sprite flicker, finite), accent-slide (renoise row
vs deflemask channel edge), soft-pulse (milky vs nanoloop — the
one pair whose animation names are identical; material
distinctness still clears the floor, exception named in tests).

| theme | slot | name | duration | easing | intensity | notes |
|---|---|---|---|---|---|---|
| hub | theme-enter | glyph-settle | 700ms | steps(7, end) | 0.55 | body only, brief; must not fight the living engine |
| hub | press | ripple | 320ms | ease-out | 0.7 | no ambient slot: living engine is the ambient, pinned |
| terminal | theme-enter | type-in | 900ms | steps(24, end) | 0.7 | |
| terminal | focus | blink | 600ms | steps(1, end) | 0.8 | cursor blink, infinite, at the focus cap |
| bbs | theme-enter | type-in | 1100ms | steps(32, end) | 0.85 | slower, more characters than terminal |
| bbs | select | marker-flip | 280ms | steps(4, end) | 0.8 | ansi menu marker flips |
| classic | theme-enter | window-unfold | 560ms | ease-out | 0.7 | |
| classic | open | window-unfold | 420ms | ease-out | 0.8 | |
| classic | hover | bevel-highlight | 180ms | ease-out | 0.6 | bevel catches light, no lift |
| classic | press | bevel-press | 140ms | ease-out | 0.65 | soft bevel depress |
| c64 | ambient | raster-bar | 9s | linear | 0.4 | grid texture 16px, drift 128px period-multiple |
| c64 | theme-enter | load-stripes | 1000ms | steps(10, end) | 0.85 | border-flash loading stripes |
| midnight | open | glass-sheen | 700ms | ease-out | 0.55 | near-still: two slots only, pinned |
| midnight | hover | glow-bloom | 600ms | ease | 0.35 | slow glow at the hover cap, low intensity |
| studio | hover | vu-bounce | 420ms | ease-out | 0.75 | vu needle overshoot |
| studio | press | bevel-press | 110ms | ease-in | 0.85 | switch-thunk; ambient deliberately none, pinned |
| helm | ambient | radar-sweep | 14s | linear | 0.3 | slow sweep, low |
| helm | open | sweep-in | 640ms | ease-out | 0.75 | radar sweep-in reveal |
| helm | focus | reticle-crawl | 600ms | linear | 0.5 | infinite while focused |
| playa | theme-enter | tide-in | 950ms | ease-out | 0.75 | no ambient: texture paints nothing (dead token) |
| playa | hover | wave-sway | 560ms | ease-in-out | 0.55 | |
| renoise | theme-enter | pattern-settle | 800ms | steps(8, end) | 0.6 | pattern rows scroll, settle; restrained |
| renoise | hover | accent-slide | 220ms | ease-out | 0.5 | row-highlight slide |
| fasttracker2 | theme-enter | load-stripes | 760ms | steps(12, end) | 0.7 | module-load stripes, faster than c64 |
| fasttracker2 | press | bevel-press | 80ms | steps(2, end) | 0.95 | chunky depress |
| impulse | theme-enter | panel-drop | 620ms | ease-out | 0.85 | slab panel drops, thuds |
| impulse | press | bevel-press | 90ms | steps(2, end) | 1.0 | slab-thunk at full intensity |
| protracker | ambient | dither-shimmer | 5s | steps(4, end) | 0.35 | dithered fill shimmers in place |
| protracker | theme-enter | workbench-open | 640ms | steps(6, end) | 0.8 | amiga window zoom-open |
| milky | select | soft-pulse | 480ms | ease-in-out | 0.5 | only slot; everything else still, pinned |
| lsdj | theme-enter | grid-pop | 420ms | steps(4, end) | 0.85 | |
| lsdj | hover | blink | 360ms | steps(1, end) | 0.6 | step-blink, iteration 2 |
| lsdj | select | blink | 480ms | steps(1, end) | 0.8 | iteration 2 |
| famitracker | ambient | scanline-drift | 11s | linear | 0.3 | scanlines crawl, low |
| famitracker | hover | blink | 300ms | steps(1, end) | 0.9 | sprite flicker, iteration 3 |
| famitracker | press | bevel-press | 100ms | steps(2, end) | 0.7 | pixel-step press |
| deflemask | theme-enter | chip-boot | 700ms | steps(5, end) | 0.8 | |
| deflemask | hover | accent-slide | 200ms | ease-out | 0.65 | channel accent edge slides |
| sunvox | ambient | dot-drift | 16s | linear | 0.35 | dotted ground drifts diagonal, slow |
| sunvox | hover | glow-bloom | 300ms | ease-out | 0.55 | module glow |
| sunvox | select | accent-flash | 420ms | ease-out | 0.85 | pink flash (selection/focus accent) |
| nanoloop | select | soft-pulse | 360ms | ease-out | 0.7 | single pulse only; rest still, pinned |

terminal states no hover (a terminal does not react to being
pointed at), pinned. distinctness: all-24 floor pinned at 5
differing material properties (276 pairs; was 4 with min
observed 5 — animation names only add differences), and every
pair differs in at least one animation slot name except
milky/nanoloop, named above.
