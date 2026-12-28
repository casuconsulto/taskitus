# living-wiki-explorer

The living wiki, browsable — explore oz's wiki by branch and entry, and read the full text of every entry.

preview: https://explorer.preview.casuconsulto.click/

type: static · tier: preview-only · hosting: cloudzy-generic-preview

static site, no build step unless a build script sits beside this file.
deployments go through the casu deploy driver (deploy-budget registry,
manifest slug `living-wiki-explorer`); success = driver token observed live, never a
hand copy. agents: read `index.md` first where present — it carries the
registry facts and directory map. casu plug-in declaration: `casu-plugin.js`
where present; embed identity: `casu.json` where present.

## files

```
app.js
assets
branches
casu-plugin.js
casu.json
data.json
entries
index.html
index.md
manifest.webmanifest
plates
static.css
tests
```

readme generated from
verified registry + index.md facts; edit freely, facts over prose.

history: [docs/history.md](docs/history.md)

## glossary

| term | meaning |
|---|---|
| oz | the maintainer |
