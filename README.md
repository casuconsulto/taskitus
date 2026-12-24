# taskitus

the collection repo for oz's casuconsulto.click sites: the projects hub
and the individual sites deployed under that domain, plus the shared
theme system and build tools they use. most directories here are one
site each, deployed independently; this repo is the local clone of the
whole deployed estate, kept current as new things get built.
(`~/workspace/vercel-apps` is a compatibility symlink to this directory
under its old name.)

each site directory carries its own `README.md`/`index.md` — start
there for what a given site does. deployment manifests for every site
live in the deploy-budget repo's registry, not here.

## projects

- `projects-hub` — the hub at casuconsulto.click (project cards,
  hardchats irc web ui, cad-pems tracker, api)
- `dashboard` — dashboard.casuconsulto.click, oz's personal dashboard
  (passcode-gated)
- `daily` — daily.casuconsulto.click (cad/pems tracker + lifelog + toys)
- `player` — la.playa, the music catalog player at
  tunes.casuconsulto.click. nested repo (own git history,
  github.com/casuconsulto/player), recorded here as a gitlink
- `rng` — random website generator at rng.casuconsulto.click. nested
  repo (github.com/casuconsulto/rng), also a gitlink
- `music` — music.casuconsulto.click, every track oz made, one at a time
- `markus-mirror` — markus.casuconsulto.click
- `wordspace` — wordspace.casuconsulto.click, word etymology explorer
  (modern word back to its roots, laterally through families)
- `kinesys` — kinesys.casuconsulto.click, lyric-video motion composer
- `gigglebitch` — glitch.casuconsulto.click, the image-glitch preset toy
- `rhymecrafter` — barback.casuconsulto.click, the rhyming tool
- `renoise-tracker` — trackist, the web tracker (chiptunes/modules)
- `suno-explorer` — suno.casuconsulto.click, the suno library explorer
- `lyrics-database` — lyrics.casuconsulto.click, lyrics/ideas database
- `journal-reader` — journal.casuconsulto.click
- `essays-reader` — essays.casuconsulto.click
- `art-plates` — plates.casuconsulto.click, art plates gallery
- `ipa-playground` — ipa.casuconsulto.click, phonetics playground
- `recomp-launcher` — recomp.casuconsulto.click, recomp vault launcher
- `cybergnosis` — cybergnosis.casuconsulto.click, arena-survivor game
- `orchestration` — orchestration.casuconsulto.click, the orchestration
  presentation
- `ozmos-343` — the 343 infinity engine site
- `living-wiki-explorer` — the wiki explorer (+
  `living-wiki-explorer-build`, its generator)
- `queue-viewer` — the live queue viewer
- `irc-bouncer` — hardchats web ui + api sources (the hub serves the
  merged copy)
- `themes` — the shared theme/palette/font system the sites skin with
  (contract in `themes/CONTRACT.md`)
- `shared` — shared css/js bits and the script that syncs them out
- `tools` — static-page generators (`gen-suno-static.py`,
  `gen-wiki-static.js`)

## deploying

every site deploys through the deployment driver in the deploy-budget
repo, preview-first, using the per-site manifest in its registry —
no per-project deploy scripts and no hand-staged copy sets:

```
~/workspace/deploy-budget/driver/deploy.py <slug> --channel preview --what ... --verified ...
```

a deploy counts as successful only when the driver-minted token is
observed live at `/.deploy-token` on the deployed surface. prod
releases are deliberate batches; the prod/preview switch per site is
flipped through the same tooling (deploy-budget docs/toggle.md).
`vercel.json`/`middleware.js` files still present in some site
directories are shell rewrite/header config consumed by the hosting
shim, not vercel deployments.

## notes

- local config (`.env.local`) is never committed; a project that needs
  secrets reads them from its deploy-time environment or a local
  `.env.local` you create.
- `rhymecrafter/lexicon-de.json` is 89mb — under github's 100mb
  per-file limit, but it's the reason clones are heavy. it stays
  because the site serves it directly.
- no google fonts anywhere in these projects — external font loading
  breaks on oz's lenovo (spaces open then immediately close). system
  font stacks or self-hosted fonts only.
