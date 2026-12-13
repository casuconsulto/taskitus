# shared — single source of truth for the site's common CSS/JS

Direction 04 design language, shared across the hub and all subdomains.
Created 2026-11-27 during the site-wide deduplication (oz: repetition must be
eliminated; a fix in one place must propagate, not require editing 480 files).

## What lives here

- `css/living-background.css` — living-background layer CSS (glyph field,
  scanlines, tracking band, scan sweep, matrix columns, VHS static/flash,
  pockets, click ripple/tear). Canonical source: projects-hub/index.html.
  `#fx` is z-index:0 (click effect behind everything in open background).
  Layer z-indexes are CSS variables with hub defaults, so properties that
  intentionally layer differently can override them in a tiny inline `:root`
  block AFTER the link:
  `--lb-glyph-z` (60), `--lb-scan-z` (56), `--lb-track-z` (57),
  `--lb-scanlines-z` (58), `--lb-vhs-z` (65), `--lb-edge-z` (59).
  Known overrides: queue-viewer and gigglebitch put all ambient layers at 0;
  essays-reader and journal-reader put scan/tracking/scanlines at 0.
  Verify from each property's source, do not assume.
- `js/glyph-field.js` — ASCII glyph field engine (base texture, twinkle,
  local muting behind text). Configure per property with data attributes on
  the `<script>` tag: `data-quiet-sel` (REQUIRED, pane selectors for local
  muting), `data-pale-dark` (default `233,231,218`; essays uses `226,224,210`),
  `data-pale-light` (default `23,23,19`).
- `js/living-background.js` — living-background tiers engine (pockets,
  matrix column, scan sweep, VHS flash, pointer ripple/tear, `#bgToggle`).
  Click layer, corrected 2026-11-27 after oz's feedback: the z-index:0-only
  fix hid the effect inside panes (0 px changed on a centre-pane click).
  Now: open-background clicks go to `#fx` (z-index:0, behind everything);
  clicks inside a pane append the ripple/tear inside that pane as a
  `z-index:-1` child of a temporarily isolated stacking context, so it
  paints above the pane's background but below its text — visible behind
  the text, never over it. Do NOT revert to the old over-text behaviour
  (ripple/tear above content). Pane position/isolation are restored when
  the effect ends. OFF freezes the field (oz-confirmed, do not change).
- `js/theme-toggle.js` — legacy dark-first theme toggle (`#themeToggle`,
  `◐ dark` / `◐ paper`, persists via localStorage). superseded dec 13
  2026 by the unified selector below; kept for unadopted properties
  (queue-viewer) until they adopt.
- `css/themes-hub.css` + `js/theme-selector.js` — unified theme +
  palette + font selector adoption for hub-language properties
  (dec 13 2026 rollout, contract in ozmos343/themes CONTRACT.md):
  all 16 catalogue themes vendored via the hub-language adapter
  (lsdj/nanoloop extracted from trackist dec 13 2026), canonical
  `--theme-*` aliases, vendored font faces/stacks, panel styles,
  hub pet-mini-glitch easter-egg gate, and the material layer:
  `material.css` from the themes repo appended verbatim at the
  tail of themes-hub.css, binding the `--theme-*` material vars
  (border roles, texture/motion, heading shadow, card chrome) to
  panels/controls/separators/headings so themes feel different,
  not palette swaps (CONTRACT.md, "the material layer"; plates is
  the pilot adopter, other adopters pick it up on their next
  sync). regenerate with
  `build-themes-hub.py`, propagate with `sync-themes.py` (opted-in
  adopters only; also copies the font set to `assets/fonts/`).
  pages link themes-hub.css after their own site.css, paste the
  boot snippet inline in `<head>`, load hosted selector.css/js from
  themes.casuconsulto.click, and swap theme-toggle.js for
  theme-selector.js with `data-host`/`data-default-theme`.

## How pages use them

In each HTML file, replace the inline glyph-field / living-background /
theme-toggle `<script>` blocks and the living-background `<style>` rules with:

```html
<link rel="stylesheet" href="/assets/shared/css/living-background.css">
<script src="/assets/shared/js/glyph-field.js" data-quiet-sel="..."></script>
<script src="/assets/shared/js/living-background.js"></script>
<script src="/assets/shared/js/theme-toggle.js"></script>
```

Root-relative `/assets/shared/...` paths work at any page depth, because
each property is its own Vercel project with its own root. Content stays
static inline HTML, so pages read fully with JavaScript disabled; these
files are progressive enhancement only. No Google Fonts anywhere, system
stacks only.

## How sharing propagates

`shared/` is the source of truth in the workspace. It is NOT served
directly. `sync-shared.py` copies `shared/css` and `shared/js` into every
property's `assets/shared/` directory. Edit here, run the sync, redeploy
the properties. A fix in one place then propagates; it must never again
require editing 480 files.

## Per-property files (not in shared/)

Layout CSS and app JS that are repeated *within* a property but differ
*across* properties live in that property's own `assets/site.css` /
`assets/site.js` (one file per property, linked from all its pages).
Per-page data (essay/journal/lyric corpora, etc.) stays inline — it is
data, not duplication. Design tokens (`:root`, `--acc` per-property
accent) stay inline per property for now: values diverge intentionally
(`--acc` is green/cyan/magenta per property) and unifying them would
change visuals. That is a deliberate, documented exception.

## 343

ozmos-343 keeps its own engine language. Do not touch its visuals.
