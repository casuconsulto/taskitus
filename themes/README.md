# themes

the central theme set for casuconsulto.click. one repo, every
project opts in, nobody gets to invent a fifteenth look in a corner
and call it branding. theme css is vendored at build time — needed
for first paint, so it never waits on the network, same deal as the
fonts. the selector component is the opposite: generated from the
definitions and served always-fresh from themes.casuconsulto.click,
so every project's selector is the same component and your pick is
remembered across the whole site. css arrives early like it lives
there; the selector shows up fresh like it just heard. see
`CONTRACT.md` for the selector + cookie contract every project
implements.

## the model

- **a theme is a reskin**: a visual language — corners, borders,
  shadows, overlays, heading treatment, density, chrome. not a
  recolor. if swapping themes only changes colors, the theme is
  broken and should be fixed, not shipped. a new coat of paint on
  the same haunted house is still the same haunted house.
- **a palette is a color scheme inside a theme**, wherever the theme
  has palettes. terminal has 34, bbs has 5, playa has none (its
  palette is its identity). a theme with no palettes is complete, not
  unfinished. some of us commit to the bit.
- **font follows theme**: picking a theme switches to its preferred
  font; a manual font pick after that sticks until the next theme
  change. definitions name the preferred font slug only — font files
  are not hosted here (projects self-host their woff2).
- **tokens carry the structure.** a theme definition is data
  (`themes/<id>.json`): colors plus structure tokens (radius, border,
  shadow, overlay, typography, markers, selection, density, chrome).
  the generator turns that into css. a documented escape hatch exists
  for truly bespoke rules (a meter strip, a grid floor), but the goal
  is tokens, not escape hatches — see `schema.md`. escape hatches are
  for fires, not for furniture.

## the set

the global set is 24 themes: the dashboard's 13 (hub, phosphor,
terminal, bbs, classic, gameboy, c64, vhs, paper, midnight,
synthwave, studio, helm) plus playa, plus trackist's ten (lsdj,
nanoloop, renoise, fasttracker2, impulse, protracker, milky,
famitracker, deflemask, sunvox) extracted dec 13 2026 — lsdj/
nanoloop in the material pilot, the other eight in the batch.
trackist's 34-palette library stays local for now (open call);
the trackers showed up to the family photo in their own faces.

state of the extraction (dec 11, 2026):

- **playa** — extracted, first. la.playa vendors it back
  (`assets/themes-playa.css` in the player) as the proof of the loop.
- trackist ten — extracted dec 13, 2026 (lsdj/nanoloop material
  pilot, remaining eight batch): single shared definitions,
  origin trackist, one default palette each,
  `adapters/trackist.json` for trackist to consume them back.
- dashboard 13 — migrated dec 11, 2026 (reskin pass): definitions
  with real structure tokens, adapters/dashboard.json, vendored
  generated css in the dashboard. schema additions from that pass:
  colorsDark (classic auto), per-palette scheme (terminal light
  palettes), attention token (dashboard --yellow), adapter
  structure/derived vars, and the 4.5:1 contrast gate.
- player hub/bbs/terminal — not yet migrated. still at the old
  address, forwarding pending.

## how a project opts in

1. generate the css for the themes you want and commit the output
   into your project (vendored, like the fonts):

   ```
   python3 generate.py themes/playa.json --out path/to/your/assets/themes-playa.css
   ```

   canonical output is `--theme-*` custom properties under
   `:root[data-theme="<id>"]` (plus `[data-palette="..."]` rules for
   multi-palette themes) and the universal structural rules the
   tokens imply (selection, focus, heading case/spacing). your
   project's own language layer maps the tokens onto its components.

2. if your project already speaks different variable names, use an
   adapter instead of renaming your whole stylesheet:

   ```
   python3 generate.py themes/playa.json --adapter player --out assets/themes-playa.css
   ```

   adapters live in `adapters/<project>.json` and map canonical color
   tokens onto the project's variable names. the player adapter is
   the worked example. translation, not a renaming ceremony.
   `adapters/hub-language.json` (dec 13 2026 rollout) is the shared
   one for every direction-04 hub-language property — one vendored
   stylesheet (`shared/css/themes-hub.css` in vercel-apps, built by
   `shared/build-themes-hub.py`, synced by `shared/sync-themes.py`)
   reskins all of them; bespoke properties keep one adapter each.

3. link the vendored file, set `data-theme` (and `data-palette`) on
   `<html>`, and wire your picker to the theme's preferred font slug.

regenerate, don't hand-edit vendored files: every generated file
carries a header naming this repo and the command that made it.
hand-edits to generated css are just future archaeology.

## the selector

every project gets a theme selector; the component is shared and
never recreated per project (oz dec 15 2026). one tag is the
whole integration — toggle, one-apply theme/palette/font sheet,
css injection, legacy adoption:

```html
<script src="https://themes.casuconsulto.click/v1/selector.js"
        defer data-casu-selector data-host="blog"
        data-default-theme="hub"
        data-fonts="gohu,mononoki"></script>
```

surfaces with their own sheet chrome (dashboard) skip
`data-casu-selector` and call `CasuThemes.mount(el, {...})`
manually; see CONTRACT.md.

plus the pre-paint boot snippet inline in `<head>` (reads the
cross-site cookie, sets `data-theme`/`data-palette`/`data-font`
before first paint; never waits on the network — no flash of wrong
theme, no jump scare). the full contract
— cookie shape, write-only-on-apply, unknown-value fallback,
locked font, legacy migration, readonly mode, vendored fallback
build — is `CONTRACT.md`. endpoint routes: `/selector.js`,
`/selector.css`, `/catalogue.json`, `/boot-snippet.txt`, each also
under `/v1/` with the contract version pinned.

## developing

- `schema.md` — the token reference. every token: meaning, type,
  default. read it before writing a theme.
- `schema.json` — the same schema as json schema, for editors and
  tooling.
- `generate.py` — validator + generator (python 3, no dependencies).
- `material.css` — the shared material renderer (dec 13 2026):
  binds the generated `--theme-*` material vars (border roles,
  texture, motion, card chrome) to generic roles. projects vendor
  it next to their theme css; see CONTRACT.md "the material
  layer" for adopter obligations. without it, material tokens are
  vars nobody paints — which is how themes became palette swaps.
- `CONTRACT.md` — the selector + cross-site cookie contract.
- `selector/` — the shared component source, catalogue builder,
  boot snippet, vendored-fallback build.
- `api/router.js` — the themes.casuconsulto.click catch-all
  function; generates the component from definitions at request
  time, edge-cached.
- `build_v2.py` + `v2/` — themes v2 slice 1 (`SPEC-V2.md`):
  per-theme directory bundles `v2/themes/<id>/{theme.json,style.css}`
  plus `v2/manifest.json`, generated from the same definitions and
  committed like `themes-all.css` (ci checks currency). the router
  serves `/v2/manifest.json` and `/v2/themes/<id>/style.<hash>.css`
  (immutable) so a page fetches one theme, not all 24. regenerate
  after any definition change: `python3 build_v2.py`.
- `tests/` — schema validation, generator equivalence, token
  coverage, component/contract behavior, endpoint routes. run
  them:

  ```
  python3 -m unittest discover -s tests -v
  npm install && npm test
  ```

ci (`.github/workflows/ci.yml`) runs all of it on every push and
pull request — definition validation, both suites, vendored-build
smoke. red means no merge, no deploy: bad changes are rejected
before they can reach projects. the bouncer is a test suite and it
does not care about your feelings. preview-deploy smoke checks are
in the workflow, gated on a vercel token secret (see the workflow
header for exactly what to configure).

a theme definition that fails validation does not generate. unknown
keys are rejected on purpose: a typo'd token that silently does
nothing is how recolorings happen. validation also gates contrast:
`text` and `muted` must each clear 4.5:1 against `background` and
`surface`, in the theme colors and in every palette's resolved
colors — see "the contrast gate" in `schema.md`. pretty but
unreadable is just abstract art with a login form.
