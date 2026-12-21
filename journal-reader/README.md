# journal-reader

Handwritten recovery journal, October 26 – November 25, 2026 — meeting notes, process group, and the words of the day, transcribed in full.

live: https://journal.casuconsulto.click/
preview: https://journal.preview.casuconsulto.click/

type: static · tier: personal-canonical · hosting: cloudzy-generic-preview

static site, no build step unless a build script sits beside this file.
deployments go through the casu deploy driver (deploy-budget registry,
manifest slug `journal-reader`); success = driver token observed live, never a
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
entries
index.html
index.md
manifest.webmanifest
middleware.js
populate-search.js
scans
search-source.json
tests
```

readme generated 2026-12-21 (casu doctor missing-docs batch) from
verified registry + index.md facts; edit freely, facts over prose.
