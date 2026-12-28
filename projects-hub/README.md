# projects-hub

Everything I'm building, in one place. Music, writing, and software directed by oz — 39 projects and works in progress.

live: https://casuconsulto.click/
preview: https://hub.preview.casuconsulto.click/

type: static · tier: personal-canonical · hosting: cloudzy

static site, no build step unless a build script sits beside this file.
deployments go through the casu deploy driver (deploy-budget registry,
manifest slug `projects-hub`); success = driver token observed live, never a
hand copy. agents: read `index.md` first where present — it carries the
registry facts and directory map. casu plug-in declaration: `casu-plugin.js`
where present; embed identity: `casu.json` where present.

## files

```
PROGRAMMATIC.md
REARCHITECTURE.md
api
assets
bidipoqo
build-hub-preview.js
cad-pems
casu-plugin.js
casu.json
extract-registry-seed.js
how-i-use-ai
hub.json
hub.txt
index.html
index.md
infra
iop
manifest.webmanifest
privacy
registry-seed.json
registry-snapshot.json
render-hub.js
socials
test-cad-pems-chart.js
test-hub-pager-pet.js
test-hub-render.js
test-hub-runtime.js
test-hub-sections.js
tests
vercel.json
verify-hub-preview.js
```

readme generated from
verified registry + index.md facts; edit freely, facts over prose.

history: [docs/history.md](docs/history.md)
