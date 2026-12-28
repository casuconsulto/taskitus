# orchestration

how work moves from oz's message to done — who touches it, in what order, and where it can stall.

live: https://orchestration.casuconsulto.click/
preview: https://orchestration.preview.casuconsulto.click/

type: static · tier: personal-canonical · hosting: cloudzy-generic-preview

static site, no build step unless a build script sits beside this file.
deployments go through the casu deploy driver (deploy-budget registry,
manifest slug `orchestration`); success = driver token observed live, never a
hand copy. agents: read `index.md` first where present — it carries the
registry facts and directory map. casu plug-in declaration: `casu-plugin.js`
where present; embed identity: `casu.json` where present.

## files

```
assets
build-themes.py
casu-plugin.js
casu.json
index.html
index.md
manifest.webmanifest
tests
vercel.json
```

readme generated from
verified registry + index.md facts; edit freely, facts over prose.

history: [docs/history.md](docs/history.md)

## glossary

| term | meaning |
|---|---|
| oz | the maintainer |
