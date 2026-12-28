# cybergnosis

CYBERGNOSIS is a rogue simulation roguelite.

live: https://cybergnosis.casuconsulto.click/
preview: https://cybergnosis.preview.casuconsulto.click/

type: static · tier: personal-canonical · hosting: cloudzy-generic-preview

static site, no build step unless a build script sits beside this file.
deployments go through the casu deploy driver (deploy-budget registry,
manifest slug `cybergnosis`); success = driver token observed live, never a
hand copy. agents: read `index.md` first where present — it carries the
registry facts and directory map. casu plug-in declaration: `casu-plugin.js`
where present; embed identity: `casu.json` where present.

## files

```
assets
build-themes.py
casu-plugin.js
casu.json
icons
index.html
index.md
manifest.webmanifest
pwa.js
sw.js
tests
vercel.json
```

readme generated from
verified registry + index.md facts; edit freely, facts over prose.

history: [docs/history.md](docs/history.md)
