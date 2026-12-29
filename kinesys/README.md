# kinesys — kinetic typography lyric-video system (Vercel project)

kinesys turns an audio track and lyric sheet into a kinetic-typography lyric video. live at https://kinesys.casuconsulto.click/ (preview https://kinesys.preview.casuconsulto.click/).

## What lives here

- `/` — the upload page: audio + lyric sheet
  (strongly recommended, auto-transcription fallback with a
  warning), submits to the service and redirects straight to
  `/playground?job=<id>`. No redirect to /playground anymore.
- `/playground` — the prims playground, a faithful port of the Muse
  fullstack artifact `prims-playground`: strategy lab
  (11 prims, any granularity, timeline, presets, save/load/delete,
  JSON + CSS + DSL export, DSL studio tab with highlighting, live
  errors, compile-to-stage, grammar-driven autocomplete with
  "did you mean" corrections, glue-insertion placeholders, presets
  that append with dedupe, namespace-qualified `use`
  (workspace-first, `@system/`, `@handle/`), flexible numerics,
  number stepping with a half-character-height spinner,
  collapsible lyrics section, rational numbers end to end (display
  form preserved as written — 1/2, 50%, .5 — exact rationals
  { num, den } in the compiled JSON, remembered step unit per number:
  1/8 steps in eighths while the display reduces 1/8 → 1/4 → 3/8,
  percentages step in points) and tabbed editing in the DSL studio
  (main file + strategy files in tabs, cross-tab `use` resolution,
  close-dirty-tab asks first) and song playbook mode (20 songs with word timings,
  drag-select sections that partition lines, section-form from/to pickers that offer only unassigned lines (mid-span overlaps refused, naming the section), section loop incl.
  multi-section ranges, timing-driven playback with scenes — lines
  per scene, default 3 — restart clears to a blank slate, per-song
  playbooks, staging-plan export) and invisible YouTube song audio
  (hidden embed drives the playhead — play / pause / seek drive the
  video and the stage clock follows the audio; songs without a video
  run on a silent clock), pacing that follows per-word sung windows
  instead of a uniform stagger, per-move duration mode (stretch
  default — runs across the unit's sung duration — or fixed authored
  seconds from the unit's sung start, in the builder UI, the DSL,
  the CSS export and the server schema), a "Word Fly-In" preset
  (fixed 0.3s fly-in + scale + opacity per word), and a Simple /
  Advanced mode toggle over one shared model (Advanced = every
  control incl. the IDE, exports, links, addressing, groups; Simple
  = graphical controls only — per-prim enable / granularity /
  amount / duration + mode / easing — and Simple can still create
  strategies), visual-editor tabs per strategy mirroring the IDE
  tabs (strategy tabs build against a playbook selection/section,
  shown in a banner with the exact text and no text box, or a
  free-text box when nothing is selected), playbook kept
  sequencing-only, navigation state shared between the playbook and
  the strategy builder (a selected section is the strategy tab's
  context wherever you arrive from, and a section's loop status
  survives the trip back), and expandable playbook section rows with
  per-section settings (strategy changeable in place, loop, max lines
  per scene, word budget, duration-mode override, layout — max lines
  moved per-section, the transport control now the inherited
  default; unset values inherit; settings persist in saved playbooks
  and the JSON export), and a mobile-first layout with a mobile /
  desktop toggle (defaults to mobile on phones, honors a desktop
  request for the session, never forces mobile), a platform-adaptive
  switcher (iOS incl. iPadOS gets a fixed bottom tab bar, Android
  gets a hamburger drawer with the three views + stage-only + layout
  toggle), both switchers driving the same view state, the stage
  always visible + a stage-only option with a floating "Show all"
  exit, and no auto-start of YouTube in the mobile layout (the first
  Play tap is the user gesture that starts the player), and the iOS
  bottom tab bar pinned with an explicit fixed style at the viewport's
  bottom edge (left 0, right 0, bottom 0, padding-bottom
  env(safe-area-inset-bottom)) with the content reserving space above
  it, and the stage-only "Show all" button pinned the same way, and
  the mobile layout now uses the hamburger drawer as its only view
  switcher on every platform (the iOS bottom tab bar and the platform
  detection behind it removed entirely; the hamburger button sits in
  the mobile top bar and opens the same slide-in drawer — Strategy
  lab, Song playbook, DSL studio, stage-only, mobile/desktop toggle —
  and the bottom padding that reserved space for the tab bar is gone,
  pb-28 → pb-6, so no dead gap remains). Stage-only now snapshots the
  view active at entry and restores exactly that view on exit (Song
  playbook, DSL studio, or Strategy lab) instead of defaulting to the
  strategy builder, and the builder grid (prim palette, groups, moves,
  presets, export) is hidden during stage-only, leaving just the stage
  and transport. Same behavior,
  same UI, same copy.
- `/api/actions` — the playground's server: the 8 actions from the
  artifact (list/create/update/delete strategies + playbooks), same
  zod validation, same `{data}` / `{error}` envelope, backed by
  Upstash Redis KV instead of sqlite. v9 schemas include the
  `lineWord` target, condition links (`condition` on linkSchema), and
  rational spec numbers (`rationalValue` + `numValueIn` — a plain
  decimal or an exact { num, den } whose value is in range), and
  `durationMode` on moves (`fixed` | `stretch`, optional, absent =
  stretch).

## Source of truth

The original Muse artifact (prims-playground) is the
source. This directory is the port: `src/` is the client copied from
the artifact with only the host wiring changed —

- `src/api.ts`: posts `{action, args}` to `/api/actions` (was the
  space SDK's action client posting to `./actions`).
- `src/main.tsx`: local TanStack QueryClient (was the SDK's shared
  client).
- `src/safe-area.tsx`: SafeAreaTopScrim copied from the SDK.
- `src/fields.ts`: static input attributes replacing the SDK's
  `actionFields` build macro (same values, from the same schemas).
- Everything else in `src/` (App.tsx, prims.ts, songs.ts, theme.css)
  is copied verbatim.

No Google Fonts anywhere (system stacks only — they break spaces on
oz's Lenovo). No auth on the api (the original had none either).

## Storage

Upstash Redis via the REST API, zero dependencies, `api/_lib.js`.
Keys all under the `kinesys:` prefix so the store can share an
Upstash database with other projects (it currently shares the
hardchats KV store — the same KV_REST_API_URL/TOKEN as projects-hub,
set as production env vars on this project). To give kinesys its own
store later: Vercel dashboard → Storage → Create KV → attach to
kinesys, and the env vars fill in automatically.

- `kinesys:strategy:<id>` — JSON row {id, name, spec, created_at, updated_at}
- `kinesys:strategies:order` — zset id → updated_at ms (list order)
- `kinesys:strategy:next` — id counter (same shape for playbooks,
  rows also carry song_id)

## Build

```sh
npm install
npm run typecheck        # tsc --noEmit
npm run build:client     # esbuild + tailwind -> playground/
```

The build writes `playground/index.html` + `playground/assets/` with
hashed, absolute-path asset URLs (`/playground/assets/...` — relative
paths 404 at the no-slash /playground URL).

## Deploy

Deploy set is `index.html` (root upload page) + `playground/` +
`api/` + `package.json` + `vercel.json` (+ `.vercel/` linkage,
kept in this dir). Copy only those into a temp dir named exactly
`kinesys` and deploy from there — never copy the whole source dir
(node_modules, src/, scripts/ stay out):

```sh
rm -rf /tmp/kinesys && mkdir /tmp/kinesys
cp -r index.html playground api package.json vercel.json /tmp/kinesys/
cd /tmp/kinesys && vercel deploy --prod --yes --scope ozmos
```

Notes: `package.json` has no `build` script on purpose — Vercel
auto-runs `npm run build` when one exists, and the client is already
built locally (an earlier deploy failed on exactly this; the script
is named `build:client`). `vercel.json` sets
`installCommand: npm install --omit=dev` so Vercel only installs zod
(the one runtime dep of the api function).

## DNS

CNAME `kinesys` → `6baf1cdfbf44058a.vercel-dns-017.com.` on Porkbun
(verified via `vercel domains verify`; project side already
verified). Nameservers stay Porkbun — do not switch them.

history: [docs/history.md](docs/history.md)

## glossary

| term | meaning |
|---|---|
| casuconsulto | the org that owns these projects (and its domain) |
| oz | the maintainer |
