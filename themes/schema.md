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
| `structure.motion.kind` | `none` \| `tracking-drift` \| `flicker` | `none` | vhs tracking band crawls; flicker is crt brightness wobble through the texture's own opacity |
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
pairwise distinct in at least four of sixteen material properties,
so collapsing two back into palette swaps fails ci, not oz's eye.

- **vhs** — tracking texture (0.38) + tracking-drift motion,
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
least four of the sixteen material properties (276 pairs, minimum
observed 5, no exceptions — closest: bbs/fasttracker2,
nanoloop/milky, nanoloop/renoise). every definition states border
roles, texture, motion, and chrome explicitly; no neutral
defaults left unexplained.

central ten (colors/palettes untouched except midnight's shadow,
none -> soft):

- **hub** — boxed 2px solid roles, chroma headings, hard shadow,
  block cursor, headings lowercase. texture was written here as
  halftone grain (0.25); oz corrected that dec 13 ~18:31 cst —
  the living background is the identity, halftone its resting
  texture. definition now states `texture.kind: "living"`
  (density 0.16, all five effect tiers, resting halftone).
- **phosphor** — scanlines (0.3, 3px) + flicker motion (4s,
  wobbles through the texture opacity, never above it), glow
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
- **synthwave** — 24px grid floor eased to 0.26, drifting slowly
  (tracking-drift 12s), dashed separators, glow headings.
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
