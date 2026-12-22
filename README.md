# taskitus

the monorepo for casuconsulto.click, the author's personal web
estate: the projects hub and the many small sites deployed under
that domain, in one clone. most tenants are static html/css/js sites
(some with small serverless api routes); a few have since graduated
to their own repositories, and this copy is then the deployed one.
if you are looking for a single project, check whether it has its
own repo under the
[casuconsulto org](https://github.com/casuconsulto) first — that
copy is usually the readable one, and this repo is the whole
filing cabinet.

## what's inside

- `projects-hub/` — the hub at casuconsulto.click: project cards,
  plus the hardchats irc web ui, cad-pems tracker, and api routes
- `dashboard/`, `daily/` — personal dashboard and daily tracker/
  lifelog pages
- `essays-reader/`, `journal-reader/`, `lyrics-database/`,
  `living-wiki-explorer/` (+ `living-wiki-explorer-build/`, its
  generator) — readers/explorers for the author's writing and notes
- `ipa-playground/`, `rhymecrafter/`, `wordspace/` — language toys
  (phonetics playground, rhyming tool, word explorer)
- `gigglebitch/`, `art-plates/`, `cybergnosis/`, `renoise-tracker/`,
  `recomp-launcher/`, `ozmos-343/` — glitch-art presets, art gallery,
  an arena-survivor game, a web tracker, and other playthings
- `markus-mirror/`, `queue-viewer/`, `suno-explorer/`, `music/`,
  `kinesys/` — the markus chat mirror, agentic-queue viewer, music
  library explorers/player, and lyric-video tooling
- `irc-bouncer/` — irc bouncer web ui + api (also merged into the hub)
- `orchestration/` — a presentation site about the agent setup
- `player/` — git submodule (the music player)
- `shared/` — shared css/js and the script that syncs it into sites
- `tools/` — static-page generators (`gen-suno-static.py`,
  `gen-wiki-static.js`)

## how it works

each top-level directory is a self-contained site: serve the
directory statically and it mostly just works; directories with an
`api/` folder also expect serverless functions (the hosted
deployment is vercel-shaped) and environment variables for secrets.
there is no repo-wide build. some sites have a generator script that
renders their static pages from source data — check the directory
for a build script or its own readme before editing generated html
by hand. shared assets are copied into each site by
`shared/sync-shared.py` rather than loaded from a cdn, and external
font loading is avoided everywhere (system font stacks or
self-hosted fonts only).

## run / use

clone is heavy (hundreds of mb — one site serves an ~89 mb german
lexicon file directly), so clone shallow or sparse if you only want
one tenant:

```sh
git clone --depth 1 https://github.com/casuconsulto/taskitus.git
cd taskitus
python3 -m http.server 8000 --directory ipa-playground
# open http://localhost:8000/
```

local secrets live in per-project `.env.local` files or the hosting
platform's environment settings; they are never committed
(`.gitignore` covers them).

## deploying

maintainers do not hand-deploy from this repo. each project deploys
through the org's deployment tool under its own name in the
deployment registry (the catalogue of deployable projects) —
preview (a staging copy at `<label>.preview.casuconsulto.click`)
first, then the canonical public site as a deliberate release — and
a deploy only counts when its per-deploy token is observed live on
the deployed surface. taskitus itself is not a deployed surface; the
projects inside it are. background and retired deploy rituals are in
[docs/history.md](docs/history.md).
