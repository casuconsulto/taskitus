# lyrics-database

oz's own words, searchable. retrieve, juxtapose, finish — never written by a machine.

live: https://lyrics.casuconsulto.click/
preview: https://lyrics.preview.casuconsulto.click/

type: static · tier: personal-canonical · hosting: cloudzy-generic-preview

static site, no build step unless a build script sits beside this file.
deployments go through the casu deploy driver (deploy-budget registry,
manifest slug `lyrics-database`); success = driver token observed live, never a
hand copy. agents: read `index.md` first where present — it carries the
registry facts and directory map. casu plug-in declaration: `casu-plugin.js`
where present; embed identity: `casu.json` where present.

## files

```
app.js
assets
audio
build
casu-plugin.js
casu.json
data.json
index.html
index.md
lyrics
manifest.webmanifest
media-generation-lyrics-og-1796537102.json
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
