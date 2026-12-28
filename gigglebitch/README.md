# gigglebitch

A layer composer over the gigglebitch engine: renders run through the Python API — the same 21 effects, 20 blend modes and .glitch format as the pipeline.

live: https://glitch.casuconsulto.click/
preview: https://glitch.preview.casuconsulto.click/

type: static · tier: personal-canonical · hosting: cloudzy-generic-preview

static site, no build step unless a build script sits beside this file.
deployments go through the casu deploy driver (deploy-budget registry,
manifest slug `gigglebitch`); success = driver token observed live, never a
hand copy. agents: read `index.md` first where present — it carries the
registry facts and directory map. casu plug-in declaration: `casu-plugin.js`
where present; embed identity: `casu.json` where present.

## files

```
assets
build-presets.py
build-themes.py
casu-plugin.js
casu.json
index.html
index.md
manifest.webmanifest
presets
primitives.json
test-frontend-dsl.mjs
vercel.json
```

readme generated from
verified registry + index.md facts; edit freely, facts over prose.

history: [docs/history.md](docs/history.md)
