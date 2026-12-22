# taskitus

renamed from `~/workspace/vercel-apps` 2026-12-22 (oz); that path is now a
symlink to `~/workspace/taskitus` for compatibility.

everything built for vercel that doesn't live in one of my own repos — the
projects hub and all the sites deployed under casuconsulto.click, plus the
build scripts that generate their static pages. a local clone of the whole
deployed estate, kept current as new things get built.

## projects

- `projects-hub` — the hub at casuconsulto.click (cards, hardchats, cad-pems, api)
- `daily` — daily.casuconsulto.click (cad/pems tracker + lifelog + toys)
- `markus-mirror` — markus.casuconsulto.click
- `queue-viewer` — the live queue viewer
- `living-wiki-explorer` — the wiki explorer (+ `living-wiki-explorer-build`, the generator)
- `lyrics-database` — the lyrics/ideas database site
- `suno-explorer` — the suno library explorer
- `journal-reader` — the journal reader
- `essays-reader` — the essays reader
- `art-plates` — the art plates gallery
- `gigglebitch` — the gigglebitch preset toy
- `ipa-playground` — the ipa playground
- `rhymecrafter` — barback, the rhyming tool
- `renoise-tracker` — trackist, the web tracker
- `recomp-launcher` — the recomp vault launcher
- `cybergnosis` — the arena-survivor game (also lives in its own repo; this copy is the deployed one, including the pwa patch, until that's merged upstream)
- `irc-bouncer` — the hardchats web ui + api (now merged into the hub)
- `orchestration` — the orchestration presentation
- `ozmos-343` — the 343 infinity engine site
- `shared` — shared bits
- `gen-suno-static.py`, `gen-wiki-static.js` — static-page generators

## deploying from a fresh clone

each project links to its vercel project with `vercel link` (run once per
project, from that project's directory). the `.vercel/` linkage is not
committed — it's per-machine state.

the hub has its own deploy script that must be used for every hub deploy:

```
~/workspace/taskitus/projects-hub/deploy-hub.sh
```

it copies the full deploy set (index.html + assets/ + how-i-use-ai/ + infra/ +
hardchats/ + api/ + cad-pems/ + .vercel/) and curl-checks the live routes
after. never hand-roll the copy list — partial-set deploys have 404'd the
bouncer api four times.

## notes

- local config (`.env.local`) is never committed; each project that needs
  secrets reads them from vercel env or a local `.env.local` you create.
- `rhymecrafter/lexicon-de.json` is 89mb — under github's 100mb per-file
  limit, but it's the reason clones are heavy. it stays because the site
  serves it directly.
- no google fonts anywhere in these projects — external font loading breaks
  the lenovo (spaces open then immediately close). system font stacks only.
