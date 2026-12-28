# suno-explorer

Every track in ozmos's Suno library — 2,881 tracks, published and unpublished — cross-linked to the lyric sheets he wrote in Drive and the videos he posted to YouTube.

live: https://suno.casuconsulto.click/
preview: https://suno.preview.casuconsulto.click/

type: static · tier: personal-canonical · hosting: cloudzy-generic-preview

static site, no build step unless a build script sits beside this file.
deployments go through the casu deploy driver (deploy-budget registry,
manifest slug `suno-explorer`); success = driver token observed live, never a
hand copy. agents: read `index.md` first where present — it carries the
registry facts and directory map. casu plug-in declaration: `casu-plugin.js`
where present; embed identity: `casu.json` where present.

## files

```
assets
casu-plugin.js
casu.json
index.html
index.md
manifest.webmanifest
static.css
tests
tracks
vercel.json
```

readme generated from
verified registry + index.md facts; edit freely, facts over prose.

history: [docs/history.md](docs/history.md)
