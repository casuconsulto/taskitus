# wordspace

Start at a modern word, work back to its roots, and explore laterally - PIE roots, families and descendants, and the word pieces they are made of.

live: https://wordspace.casuconsulto.click/
preview: https://wordspace.preview.casuconsulto.click/

type: static · tier: personal-canonical · hosting: cloudzy-generic-preview

static site, no build step unless a build script sits beside this file.
deployments go through the casu deploy driver (deploy-budget registry,
manifest slug `wordspace`); success = driver token observed live, never a
hand copy. agents: read `index.md` first where present — it carries the
registry facts and directory map. casu plug-in declaration: `casu-plugin.js`
where present; embed identity: `casu.json` where present.

## files

```
apple-touch-icon.png
assets
build-embed-head.py
build-themes.py
casu-plugin.js
casu.json
data-50f40d023e8b.json
embed.html
icon-192.png
icon-512.png
index.html
index.md
manifest.webmanifest
og-image.png
sw.js
tests
vercel.json
```

readme generated from
verified registry + index.md facts; edit freely, facts over prose.

history: [docs/history.md](docs/history.md)
