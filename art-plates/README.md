# art-plates

30 hand-drawn art plates — ink, marker and pastel drawings on notebook paper, each with a full visual analysis — plus a group shot of plates 29–31.

live: https://plates.casuconsulto.click/
preview: https://plates.preview.casuconsulto.click/

type: static · tier: personal-canonical · hosting: cloudzy-generic-preview

static site, no build step unless a build script sits beside this file.
deployments go through the casu deploy driver (deploy-budget registry,
manifest slug `art-plates`); success = driver token observed live, never a
hand copy. agents: read `index.md` first where present — it carries the
registry facts and directory map. casu plug-in declaration: `casu-plugin.js`
where present; embed identity: `casu.json` where present.

## files

```
assets
build
casu-plugin.js
casu.json
index.html
index.md
manifest.webmanifest
plates
tests
vercel.json
```

readme generated from
verified registry + index.md facts; edit freely, facts over prose.

history: [docs/history.md](docs/history.md)
