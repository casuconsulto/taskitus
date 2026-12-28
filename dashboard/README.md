# dashboard

your muse dash — oz's personal dashboard. passcode-gated.

live: https://dashboard.casuconsulto.click/
preview: https://dashboard.preview.casuconsulto.click/

type: static · tier: personal-canonical · hosting: cloudzy

static site, no build step unless a build script sits beside this file.
deployments go through the casu deploy driver (deploy-budget registry,
manifest slug `dashboard`); success = driver token observed live, never a
hand copy. agents: read `index.md` first where present — it carries the
registry facts and directory map. casu plug-in declaration: `casu-plugin.js`
where present; embed identity: `casu.json` where present.

## files

```
BUILD-NOTES.md
__pycache__
api
assets
build-shell.py
casu-plugin.js
casu.json
data-seed.json
index.html
index.md
manifest.webmanifest
tests
tools
vercel.json
view.html
```

readme generated from
verified registry + index.md facts; edit freely, facts over prose.

history: [docs/history.md](docs/history.md)

## glossary

| term | meaning |
|---|---|
| oz | the maintainer |
