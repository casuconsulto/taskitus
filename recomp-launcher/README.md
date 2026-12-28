# recomp-launcher

Curated catalog of native game decompilations and static recompilations for PC. Direct downloads, asset requirements, and Recomp Launcher integration.

live: https://recomp.casuconsulto.click/
preview: https://recomp.preview.casuconsulto.click/

type: static · tier: personal-canonical · hosting: cloudzy-generic-preview

static site, no build step unless a build script sits beside this file.
deployments go through the casu deploy driver (deploy-budget registry,
manifest slug `recomp-launcher`); success = driver token observed live, never a
hand copy. agents: read `index.md` first where present — it carries the
registry facts and directory map. casu plug-in declaration: `casu-plugin.js`
where present; embed identity: `casu.json` where present.

## files

```
app.js
assets
build-themes.py
casu-plugin.js
casu.json
catalog.json
index.html
index.md
manifest.webmanifest
style.css
tests
vercel.json
```

readme generated from
verified registry + index.md facts; edit freely, facts over prose.

history: [docs/history.md](docs/history.md)
