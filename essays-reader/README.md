# essays-reader

Long-form essays and compendiums, mostly Google Docs. Nearly all of them carry their own AI transparency rider — each one is kept exactly as written, at the end of the piece where it belongs.

live: https://essays.casuconsulto.click/
preview: https://essays.preview.casuconsulto.click/

type: static · tier: personal-canonical · hosting: cloudzy-generic-preview

static site, no build step unless a build script sits beside this file.
deployments go through the casu deploy driver (deploy-budget registry,
manifest slug `essays-reader`); success = driver token observed live, never a
hand copy. agents: read `index.md` first where present — it carries the
registry facts and directory map. casu plug-in declaration: `casu-plugin.js`
where present; embed identity: `casu.json` where present.

## files

```
api
assets
build_static.js
casu-plugin.js
casu.json
essays
essays-source.json
index.html
index.md
manifest.webmanifest
middleware.js
populate-search.js
render.js
summaries-draft.json
template.html
tests
```

readme generated from
verified registry + index.md facts; edit freely, facts over prose.

history: [docs/history.md](docs/history.md)
