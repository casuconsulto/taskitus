# the selector contract

every project on casuconsulto.click gets a theme selector somewhere.
placement and gating are each project's own business (the hub hides
its selector behind an easter egg; the dashboard has separate theme
and customize sheets) — but the selector itself is one shared
component, and the memory behind it is one shared contract. this
document is that contract. if your project implements the contract,
it interoperates with every other project, whether it uses the
shared component or a bespoke selector (trackist, the hub easter
egg) that honors the same rules.

the model, unchanged from the README: a theme is a reskin, a palette
is a color scheme inside a theme, font follows theme unless locked.

## the pieces

- **theme css** — vendored per project at build time, generated
  from `themes/<id>.json` by `generate.py`. needed for first paint,
  so it never waits on the network.
- **boot snippet** — a tiny inline script each project pastes into
  `<head>`. reads the cookie, sets `data-theme` / `data-palette` /
  `data-font` on `<html>` before first paint. local, always: a
  pre-paint script that waits on a fetch is how pages hang.
- **selector component** — generated from the definitions and
  served always-fresh from themes.casuconsulto.click. projects
  include a script tag and a mount point. progressive enhancement:
  if the endpoint is down the selector is absent, the theme still
  applies, and the page is fully usable. a vendored fallback build
  of the same source exists for projects that want belt and
  suspenders (see "vendored fallback" below).

## the cookie

one cookie carries the preference across every subdomain:

- name: `casu-theme`
- scope: `Domain=.casuconsulto.click; Path=/; Max-Age=31536000;
  SameSite=Lax` (plus `Secure` on https)
- value: `encodeURIComponent(JSON.stringify(state))` where state is:

```json
{
  "v": 1,
  "theme": "playa",
  "random": false,
  "palettes": { "terminal": "solarized-dark", "bbs": "amber" },
  "font": "gohu",
  "fontLock": true
}
```

field by field:

- `v` — contract version. readers ignore state whose `v` they do
  not understand (treat as no preference; never crash, never
  overwrite a newer version's cookie).
- `theme` — the picked theme id, or `null` if never picked.
- `random` — random mode. when true, `theme` holds the most
  recent roll: every project applies that rolled theme, so the
  site stays coherent, and the selector shows Random as the
  current pick. shuffle re-rolls (excluding the current roll);
  picking a specific theme sets `random` back to false. (the
  dashboard used to store the bare string `"random"`; storing the
  roll as well is what lets other projects honor the pick without
  each rolling its own.)
- `palettes` — palette choice per theme id. remembered per theme,
  so switching away and back restores your palette. themes with
  no palettes simply never appear here.
- `font` + `fontLock` — the configured font is stored **only when
  locked**. locked: that font applies in every project regardless
  of theme, until unlocked or changed. unlocked: `font` is `null`,
  font follows the theme's preferred slug, and a manual font pick
  stays local to the project until the next theme change — it is
  never written to the cookie.

## read/write rules

- **write only on an explicit pick.** the cookie is written when
  the user hits Apply in a selector (or the equivalent commit
  action in a bespoke selector). previewing writes nothing.
  visiting a project writes nothing. the one exception is
  migration adoption, below.
- **unknown values fall back, cookie untouched.** if the cookie
  names a theme the project doesn't offer, the project uses its
  own default theme and leaves the cookie alone — a trackist-only
  pick survives a trip to the dashboard and back. same for a
  palette the theme doesn't have (fall back to the theme's
  default palette) and a locked font the project doesn't vendor
  (fall back to the theme's preferred font).
- **resolution order** for what actually renders: cookie theme if
  offered here, else project default; cookie palette for that
  theme if valid, else theme default palette; locked cookie font
  if vendored here, else theme's preferred font if vendored here,
  else no `data-font` (project's own default stack).

## migration from legacy prefs

the dashboard stored prefs in localStorage `muse-dash-prefs`
(theme incl. `"random"`, palette, font, fontOverride, plus layout
state in the same object). the contract's migration path:

- the boot snippet, finding no cookie but legacy prefs, applies
  the legacy pick pre-paint — no flash, no regression — but does
  not write the cookie. boot never writes.
- the selector component, on first mount with no cookie and
  legacy prefs present, **adopts** them: transcribes theme /
  palette / font+lock into cookie state and writes it. this is
  the single exception to write-only-on-Apply, and it is not a
  new preference — it is the user's existing explicit pick being
  carried into the contract so other projects can honor it.
  layout/sections state is not the contract's business and stays
  in localStorage.
- legacy `"random"` with no recorded roll: the boot snippet rolls
  one from the themes available in that project and paints it;
  adoption takes that same painted roll as `random: true`'s
  recorded theme, so the page never switches on mount.
- if both cookie and legacy exist, the cookie wins and legacy
  theme fields are ignored (the dashboard should stop writing
  theme fields to `muse-dash-prefs` once it adopts; layout fields
  are unaffected).

the other legacy shape in the wild is the older site-wide toggle
key `casuconsulto-theme` in localStorage (`"light"` / `"dark"`,
gigglebitch and the hub-language properties): light maps to the
paper theme, dark to hub. same pattern — boot applies it
pre-paint, the component adopts it on first mount, the cookie
wins when both exist. the host's own shape is read first
(dashboard: `muse-dash-prefs`; everyone else:
`casuconsulto-theme`). a cookie that exists but carries a
contract version the reader does not understand blocks legacy
adoption entirely: it is never overwritten.

projects with other legacy shapes follow the same pattern: apply
pre-paint, adopt on component mount, never lose the user's pick
silently.

## applying state (what projects must support)

state is applied as attributes on `<html>`:

- `data-theme="<id>"` — always set (cookie pick or project
  default).
- `data-palette="<id>"` — set when the theme has palettes and one
  is resolved; removed otherwise.
- `data-font="<slug>"` — set when a font resolves (locked or
  theme-preferred) and the project vendors it; removed otherwise.

font slugs are names, not font stacks. a project maps each slug it
vendors to a stack in its own css, e.g.
`html[data-font="gohu"] { --mono: "GohuFont", monospace; }`.
font files stay per-project (self-hosted woff2); only the slug
travels.

`selector.css` tints itself from the canonical `--theme-*` tokens
only. a project whose theme css speaks adapter names (dashboard:
`--ink`, `--paper`, …) must alias the canonical tokens to its own
(e.g. `:root { --theme-text: var(--ink); … }`) or vendor canonical
css, or the selector renders in its neutral dark fallback inside
every theme. (learned from dashboard adoption, Dec 11, 2026.)

## the component

universal single include (oz dec 15 2026 — the selector is one
includable component, never recreated per project). one tag is
the whole integration: toggle, one-apply sheet
(theme · palette · font), `selector.css` injection from the
script's own origin, legacy adoption on load, material
open/close hooks, pet gate if asked:

```html
<script src="https://themes.casuconsulto.click/v1/selector.js"
        defer data-casu-selector data-host="blog"
        data-default-theme="hub"
        data-fonts="gohu,mononoki"></script>
```

optional attributes: `data-themes` (subset), `data-toggle`
(selector for an existing button; default `#themeToggle` if the
page has one, else a fixed `◐ theme` toggle is created),
`data-gate="pet"` + `data-pokes` (hub easter egg),
`data-css="none"` (page links selector.css itself). sheet labels
render lowercase. the boot snippet above is still pasted inline
in `<head>` — pre-paint cannot wait on the network — and theme
css + fonts + material.css are still vendored per project for
first paint. everything else about the selector is this
component's job; a project that hand-wires a panel or vendors a
mount wrapper is off-contract and should migrate (delete the
wrapper, keep boot + vendored css, swap in the one tag).

manual mount remains for surfaces with their own sheet chrome
(dashboard theme/customize sheets, readonly `/view`): hosted,
always fresh, no `data-casu-selector`, call `CasuThemes.mount`:

```html
<link rel="stylesheet" href="https://themes.casuconsulto.click/selector.css">
<div id="theme-selector"></div>
<script src="https://themes.casuconsulto.click/selector.js" defer></script>
<script>
  // after the script loads:
  CasuThemes.mount(document.getElementById('theme-selector'), {
    host: 'dashboard',              // this project's origin slug; its themes list first
    defaultTheme: 'hub',            // used when cookie is absent/unknown here
    themes: ['hub', 'playa'],       // optional subset offered here; default: whole catalogue
    fonts: ['gohu', 'mononoki'],    // font slugs this project vendors
    mode: 'both',                   // 'themes' | 'customize' | 'both'
    readonly: false,
    onApply: function (state) {},   // optional, after a commit
    onCancel: function () {}        // optional, after footer Cancel;
                                    // modal mounts close themselves here,
                                    // inline mounts omit it and revert in place
  });
</script>
```

versioned paths (`/v1/selector.js`, `/v1/selector.css`,
`/v1/catalogue.json`) pin the contract/component major version;
the catalogue inside still regenerates from current definitions.
unversioned paths are latest.

behavior (the dashboard instance is the reference):

- themes segregated by origin, host origin first, other origins in
  catalogue first-appearance order.
- filter input searches id/name/description/origin across groups;
  empty groups hide.
- Random card on top, ungrouped; shuffle rolls across all offered
  themes, excluding the current one. shuffle from a concrete pick
  lands on a concrete pick (random stays off — reference
  behavior); shuffle while random is on re-rolls and stays random.
  entering random mode is the Random card's job.
- palette picker for themes with palettes; font picker over the
  project's vendored fonts with a "keep this font across themes"
  lock. font follows theme unless locked or manually picked
  (manual pick sticks until theme change).
- preview is live (draft state applies to `<html>` immediately),
  Apply persists (cookie write), Cancel reverts to the committed
  state. destroying a mount with a dirty draft reverts.
- labeling: **current** is the committed pick only, always. an
  un-applied draft is labeled **previewing**, with a
  "previewing X — cancel returns to Y" note; the current badge
  never moves onto a previewed theme. badges sit in the card body
  flow under the meta line, never as a flex sibling stealing
  width from the name/description.
- footer Cancel reverts *and* fires each view's `onCancel`
  (destroy-triggered revert does not), so a modal/panel mount
  closes on Cancel the same way it closes on Apply; an inline
  section mount passes no `onCancel` and reverts in place.
- multiple mounts share one store — a theme sheet and a customize
  sheet (`mode: 'themes'` / `mode: 'customize'`) stay in sync.
- **readonly mode** (dashboard `/view`): the selector renders —
  groups, current pick highlighted — with zero action affordances:
  no filter input, no shuffle, no Apply/Cancel, cards not
  clickable. a readonly mount must not be able to leak dispatch
  or customize actions into a read-only surface.

the boot snippet is generated alongside the component
(`selector/build-vendored.mjs` emits it; the endpoint serves it at
`/boot-snippet.txt`). projects paste it inline in `<head>` with
their config as data attributes:

```html
<script data-host="dashboard" data-default-theme="hub"
        data-fonts="gohu,mononoki">/* snippet */</script>
```

## vendored fallback

the same source builds to static files:

```
node selector/build-vendored.mjs --out path/to/project/assets
```

emits `selector.js` (catalogue baked in), `selector.css`,
`catalogue.json`, and `boot-snippet.html`. a project that wants
the fallback loads its vendored copy only if the hosted script
failed to define `CasuThemes`. vendored copies drift as
definitions change — regenerate on rebuild; the hosted copy is
the fresh one.

## endpoint

themes.casuconsulto.click, one catch-all serverless function
(`api/router.js`), generating from `themes/*.json` at request
time:

- `GET /selector.js`, `GET /v1/selector.js`
- `GET /selector.css`, `GET /v1/selector.css`
- `GET /catalogue.json`, `GET /v1/catalogue.json` (cors `*`:
  public data)
- `GET /boot-snippet.txt`, `GET /v1/boot-snippet.txt`
- `GET /` — landing page

responses carry `Cache-Control: public, s-maxage=300,
stale-while-revalidate=86400`: fresh within minutes of a
definition change, edge-cached in between. prebaking belongs at
the edge, invalidated on write — not in the repo.

## the material layer

dec 13 2026 (oz approved): themes felt like palette+font swaps
because structure tokens were emitted as vars nothing rendered.
the material layer is the renderer. tokens: border roles
(panel/control/separator styles), texture (kind/intensity/scale),
motion (kind/duration), expanded chrome.card and headingShadow —
reference in `schema.md`. the generator renders them into
`--theme-*` material vars in canonical and adapter output, and
`material.css` in this repo's root binds those vars to generic
roles. it has no per-theme selectors: swap the vars, swap the
material.

adopter obligations:

- **vendor `material.css`** next to your generated theme css and
  link both, theme css first. it is build-time vendored like the
  theme css, never hotlinked — first paint again.
- **bind roles**: panels/cards get `.card` / `.panel` / `.pane` /
  `.sheet` or `data-material="panel"`; hairlines get
  `.material-separator` (or plain `hr`). headings, controls,
  `dialog`, `::selection`, and `:focus-visible` bind
  automatically. specificity is one class/element deep on purpose:
  your component css overrides it by coming later at equal weight.
- **stacking**: the texture layer is `body::before`, fixed,
  `z-index: -1`, `pointer-events: none` — behind body content,
  above the html background. an opaque background on a wrapper
  element will hide it; put the page ground on `html`. do not put
  transform/filter/will-change on `body`, or the fixed layer stops
  covering the viewport on scroll.
- **motion**: `prefers-reduced-motion` always wins; themes cannot
  opt out, adopters must not re-enable.
- adapter projects: material vars are canonical `--theme-*` even
  in adapter output. since the dec 13 batch every adapter also
  aliases them into project vocabulary via `_structureVars`
  `@name` bindings (the hub-language material set), so a project
  can vendor `material.css` against either vocabulary.

## animation slots

dec 13 2026 (oz approved pilot: synthwave, vhs, phosphor,
paper, gameboy): per-theme animation per interaction, stated in
the definition's top-level `animation` map — slots `ambient`,
`theme-enter`, `hover`, `press`, `focus`, `open`, `close`,
`select`, `toggle`. every slot optional; omitted is stillness
identity (paper has no hover, on purpose). `drag` is out of the
pilot. schema, caps, named library, custom-keyframes escape
hatch, and the motion-token migration are in `schema.md`,
"animation slots". the generator emits `--theme-anim-<slot>`
shorthand vars plus `-name`/`-duration`/`-easing`/`-intensity`
per slot in canonical and adapter output; `material.css` binds
them to generic roles. no per-theme selectors anywhere.

adopter obligations:

- **vendor the current `material.css`** with the generated theme
  css, same as the material layer. bindings: ambient on the
  texture layer (`body::before`, falling back to the legacy
  `--theme-motion-animation` so old theme css keeps moving),
  hover/press/focus on controls (`button, input, select,
  textarea, [data-material="control"]`, disabled excluded from
  hover/press), open/close/select/toggle on the hooks below.
  specificity stays one class/element deep; component css later
  at equal weight wins, except reduced-motion (below).
- **theme-enter trigger**: whoever applies a theme — selector
  preview/apply, boot on first paint, a bespoke picker — adds
  the class `theme-enter` to `<html>` after setting
  `data-theme`, dispatches `casu:theme-enter` on `document`
  with `detail: { theme: <id> }`, and removes the class on
  `body`'s `animationend` or a timeout of slot duration + delay
  + 50ms, whichever first. re-triggering means remove, force
  reflow, re-add. the class is transient, never a state: fill
  is `backwards`, so a missed removal is visually harmless, but
  a stale class blocks the next enter. enter never blocks
  reading or clicking; it is transform/opacity/filter/clip
  only. caveat: during enter (≤1600ms) the animated body is a
  containing block, so `position: fixed` descendants anchor to
  body for that moment — surfaces with fixed chrome should
  eyeball it (phase 2 plates/selector check).
- **open/close hooks**: add `.material-open` or
  `data-material-state="open"` to a panel/modal as it opens
  (`dialog[open]` binds automatically), `.material-close` /
  `data-material-state="close"` as it closes; remove the hook
  on `animationend`. close fill is `forwards`: hide the element
  on `animationend`/timeout, the animation will not do it.
- **select/toggle hooks**: `aria-selected="true"`,
  `.material-selected`, or `data-material-state="selected"`;
  `aria-pressed="true"`, `aria-checked="true"`,
  `input[type="checkbox"]:checked`, `.material-on`, or
  `data-material-state="on"`. the animation runs when the state
  starts matching and holds its end state while it matches;
  items already selected/on at first paint animate once on
  load — that is the contract, not a bug, unless a surface
  proves otherwise.
- **reduced motion always wins**: `material.css` kills every
  slot binding under `prefers-reduced-motion: reduce` with
  `animation: none !important`. themes cannot opt out,
  adopters must not re-enable, triggers/hooks may still cycle
  harmlessly.
- **bespoke roles** may consume `--theme-anim-<slot>*` vars
  directly in component css; caps still hold because they live
  in the definition. custom keyframes arrive namespaced
  (`theme-anim-<theme-id>-<slot>`) in the generated css.
- **migration**: legacy `structure.motion` synthesizes
  `animation.ambient` when ambient is unstated; stating both is
  rejected. `--theme-motion-animation` keeps emitting (derived
  from ambient when motion is retired) for old vendored
  `material.css`. cookie/boot state is unchanged — animation is
  definition data, never preference state.

phase 1 was themes-repo only: schema, generator, library, pilot
definitions. phase 2 (dec 13 2026) wired the trigger/hooks into
selector + boot and the plates preview, and deployed:

- **catalogue/boot map carry enter timing**: each theme entry
  gains `enter: {durationMs, delayMs} | null` (null = stillness)
  so appliers can arm the removal timeout without parsing css.
- **selector**: draft pick (card, random, shuffle) plays the
  draft theme's enter — re-picking the previewed card replays
  it, that is how you audition it. palette/font previews do
  not. apply replays enter (commitment, not just preview).
  cancel replays the committed enter only when the revert
  actually changes theme; a palette/font-only cancel stays
  quiet, and cancelling back to a stillness theme plays
  nothing. mount never plays enter — boot owns first paint,
  and the hidden legacy-adoption mount must not replay it.
  stillness themes never get the class or the event.
- **boot**: the resolved theme's enter plays on load. boot adds
  `.theme-enter` right after `data-theme`, pre-paint, so the
  first painted frame is the enter's first frame (fill
  backwards) — no flash of un-entered page. the event dispatch
  and removal arming wait for DOMContentLoaded (no body, no
  listeners in `<head>`; deferred scripts run before it, so
  listeners exist). the removal timeout runs from
  DOMContentLoaded and can outlive the animation by the parse
  gap; harmless under fill backwards, and `animationend`
  normally wins. `data-enter-boot` marks boot's enter so a
  selector enter played in the first second is not removed by
  boot's timer. every navigation re-enters: that is the saved
  theme announcing itself, ≤1600ms, never blocking. a surface
  that finds it noisy opts out by not regenerating its boot
  snippet — but then it is off-contract, documented here.
- **panel hooks**: the shared hub-language mount
  (`theme-selector.js`) adds `.material-open` when the selector
  panel opens and `.material-close` when it closes, hiding
  immediately when the theme has no close animation and on
  `animationend`/timeout when it does. selector cards carry
  `.material-selected` alongside `.casu-selected`; the font-lock
  checkbox binds toggle via `:checked`.

batch (dec 13 2026, oz approved ~20:49 cst): the remaining
nineteen themes state animation identities through the same
slots; library 13 → 41 names (schema.md, "animation batch
identities" — per-theme table, judgment calls, stillness pins:
milky/nanoloop select-only, midnight two slots, terminal no
hover, studio no ambient, hub no ambient because the living
engine is its ambient, playa no ambient because its texture
paints nothing and a stated-but-invisible slot is a dead
token). no contract change: same caps, same hooks, same
reduced-motion kill, drag still out. surfaces pick the batch
up by regenerating theme css + vendoring current material.css;
until they do, old vendored copies keep the pilot five moving
and the nineteen still — degradation is stillness, never
breakage. enter timing now rides the catalogue/boot map for
every theme with a theme-enter slot (all but midnight, milky,
nanoloop), so boot/selector enters fire for them on surfaces
that regenerate their boot snippet + selector build.

## the living background

dec 13 2026 (oz ~18:31–18:51 cst): the hub's primary identity is
the living background — glyph field, pockets, pointer
ripples/tears, matrix column, scan sweep, vhs band/flashes,
toggle, reduced-motion still. halftone is its resting texture.
both directions are contract:

1. **the hub theme brings it.** `texture.kind: "living"` in the
   definition (schema.md) is engine-backed material. picking hub
   on an engine adopter brings the field; picking anything else
   removes it and that theme's static texture paints instead.
2. **the hub site keeps it.** on projects-hub the field persists
   under all 24 themes; the theme retunes it (glyph color,
   density, effect emphasis) instead of replacing it. identity of
   the place, weather from the theme.

the engine is `living-background.js` + `living-background.css` in
this repo — one parameterized implementation, vendored per
project like `material.css`, never hotlinked for first paint (the
resting texture covers first paint; the engine fades in over it).
it reads the picked theme from computed `--theme-*` vars and
re-derives on `data-theme`/`data-palette` mutation, so selector
preview retunes live. `window.CasuLiving.state()` exposes
`{active, theme, density, glyphColor, effects, off}` for tests.

adoption modes, declared on the script tag:

```html
<!-- theme mode: lazy-load only when a living theme is picked.
     the inline loader is the whole integration; other themes
     download nothing. -->
<script>
(function(){var L=false;function go(){if(L)return;L=true;
var s=document.createElement('script');
s.src='/assets/shared/js/living-background.js';
s.dataset.mode='theme';s.dataset.quietSel='.panel,.card';
s.dataset.off='hide';s.dataset.storageKey='plates:living-bg';
document.body.appendChild(s);}
function check(){if(document.documentElement.dataset.theme==='hub')go();}
check();new MutationObserver(check).observe(document.documentElement,
{attributes:true,attributeFilter:['data-theme']});})();
</script>

<!-- site mode: hub only. always on, retuned per theme. -->
<script src="/assets/shared/js/living-background.js"
        data-mode="site" data-off="freeze"
        data-quiet-sel=".toolbar,.card,..."
        data-storage-key="hub:living-bg"></script>
```

surface config (data attributes): `data-mode` (`theme`|`site`),
`data-quiet-sel` (pane selectors muted behind text),
`data-mute-prob` / `data-mute-alpha` (quiet-zone multipliers;
hub 0.22/0.30, la.playa 0.55/0.65 — oz: good how it is),
`data-off` (`freeze`|`hide`, below), `data-storage-key`
(toggle persistence, per surface), `data-toggle-sel` (existing
toggle button, default `#bgToggle`).

rules:

- **off semantics are the surface's, and they differ on
  purpose.** hub: `freeze` — the field is the base texture, so
  off stills it and the frozen glyphs stay (oz-confirmed).
  elsewhere: `hide` — the base is the theme's static texture, so
  off removes the canvas and the resting texture shows (la.playa
  lesson, dec 10). the toggle persists per surface; it is not
  part of the `casu-theme` cookie.
- **reduced motion always wins**: field draws once, still; no
  twinkle, pockets, ripples, matrix, scan, or flashes. themes
  and adopters cannot opt out.
- **hidden tab pauses** every timer; pointer ripples are
  passive and `pointer-events: none` — clicks and scroll are
  never intercepted. layers sit behind content and below
  popovers/modals (selector included).
- **phone budget**: dpr capped at 1.5, glyph cells capped, twinkle
  batch capped; density derives down on narrow viewports.
- **retune derivation** (site mode, and theme mode's parameters
  come from the definition): glyph color from the theme's `text`
  token, accents from `positive`/`highlight`/`info`; density from
  texture kind + intensity (ruled/paper sparse ink, grid denser,
  tracking/scanlines mid, none calm); effect emphasis from
  texture/motion (tracking + tracking-drift → vhs band/flashes
  forward; scanlines/flicker → scan sweep + matrix; grid →
  matrix; ruled/paper → pockets/ripples only, no matrix/vhs/scan
  — ink doesn't scan). no per-theme hand table; a derivation
  that reads wrong gets a documented judgment call, not a fork.
- **degradation**: an adopter without the engine paints the
  resting texture (hub → halftone) from the same generated vars.
  that is a supported state, not breakage — but it is not the
  hub identity, and surfaces claiming hub must run the engine.
- while the engine is active it sets `living-on` on `<html>` and
  `material.css` suppresses the static texture layer, so grain
  and field never double-paint.

trackist's ten themes (lsdj/nanoloop dec 13 pilot, renoise/
fasttracker2/impulse/protracker/milky/famitracker/deflemask/
sunvox dec 13 batch) are single shared definitions with origin
`trackist`, extracted from trackist's defaults, in the catalogue
like every other theme: same ids everywhere, so a pick in
trackist is the same cookie value on the dashboard and back — no
translation table, no fork. trackist's 34-palette library stays
local to trackist for now; whether palettes extract centrally
(trackist themes as multi-palette themes) is an open call, not
decided by the pilot or the batch. trackist as a consuming
surface (vendoring the definitions + material.css through
`adapters/trackist.json`) is its own slice of work.

## the gate

bad deploys are rejected before they reach projects:
`.github/workflows/ci.yml` runs on every push and pull request —
definition validation, the python suite, the component/contract
suite, and a vendored-build smoke check. red means no merge, no
deploy. preview-deploy smoke checks need a Vercel token; the
workflow marks exactly where that secret goes and skips cleanly
until it exists.
