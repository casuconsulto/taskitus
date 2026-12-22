# history / design notes

the previous readme for this repo, preserved verbatim when the
readme was rewritten for newcomers. it carries deployment
history, design rationale, and operational detail that the
readme no longer repeats; some of it is dated, and local paths
in it refer to the author's own machines.

---

# vercel-apps

the whole deployed estate, in one repo, like a clown car that is also a
filing cabinet. everything built for vercel that doesn't live in one of
my own repos — the projects hub and all the sites deployed under
casuconsulto.click, plus the build scripts that generate their static
pages. a local clone of everything that's live, kept current as new
things get built, because future-me deserves to find things where
past-me swore he left them.

## projects

the tenants. rent is due never, chaos is due always.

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

## deploying

nobody hand-rolls a deploy out of this repo anymore. the old ways —
per-project `vercel link`, hand-staged copy sets, the hub's own
`deploy-hub.sh` — are retired, and good riddance: partial-set deploys
404'd the bouncer api four times, which is exactly why the copy list
now belongs to declarative deployment manifests instead of a human
with a clipboard and optimism.

every deployment goes through the deployment driver, by the project's
own registry slug:

```
~/workspace/deploy-budget/driver/deploy.py <slug> [--channel preview] --what ... --why-prod ... --verified ...
```

preview-first, always: a project previews at
`<label>.preview.casuconsulto.click` before anything touches prod, and
prod is a deliberate batched release, not a reflex. the hub, for
example, is slug `projects-hub` and previews at
hub.preview.casuconsulto.click. a deploy only counts as successful
when the driver's per-deploy token is observed live at
`/.deploy-token` on the deployed surface — a green command with no
token is a rumor, not a deploy.

taskitus itself has no registry entry, because taskitus is the
monorepo, not a deployed surface. the projects inside it deploy by
their own registry slugs; if one has no entry yet, the bootstrap is a
preview vhost plus a registry entry, not a heroic manual deploy. the
`.vercel/` linkage is still per-machine state and still not committed
— the manifests carry what a deploy needs, so a fresh clone doesn't
have to re-link its way to enlightenment.

## notes

- local config (`.env.local`) is never committed; each project that needs
  secrets reads them from vercel env or a local `.env.local` you create.
  secrets in git are just secrets with an audience.
- `rhymecrafter/lexicon-de.json` is 89mb — under github's 100mb per-file
  limit, but it's the reason clones are heavy. it stays because the site
  serves it directly. yes, the german dictionary is load-bearing. no,
  we will not be taking questions.
- no google fonts anywhere in these projects — external font loading breaks
  the lenovo (spaces open then immediately close). system font stacks only.
  the fonts are fine. the vibes are local.
