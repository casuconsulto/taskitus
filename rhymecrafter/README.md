# rhymecrafter

write it. hear how it lands. rhyme by sound, not spelling.

live: https://barback.casuconsulto.click/
preview: https://barback.preview.casuconsulto.click/

type: static · tier: personal-canonical · hosting: cloudzy-generic-preview

static site, no build step unless a build script sits beside this file.
deployments go through the casu deploy driver (deploy-budget registry,
manifest slug `rhymecrafter`); success = driver token observed live, never a
hand copy. agents: read `index.md` first where present — it carries the
registry facts and directory map. casu plug-in declaration: `casu-plugin.js`
where present; embed identity: `casu.json` where present.

## files

```
analogy-index.json
app.js
assets
casu-plugin.js
casu.json
editor-text.js
g2p-model.json
g2p.js
index.html
index.md
lexicon-de.json
lexicon.json
manifest.webmanifest
rhyme.js
tests
vercel.json
```

readme generated from
verified registry + index.md facts; edit freely, facts over prose.

history: [docs/history.md](docs/history.md)
