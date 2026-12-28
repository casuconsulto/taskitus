# music

music — every track oz actually made, one at a time. 626 tracks across 28 SoundCloud accounts, with a player and a place for his own notes.

live: https://music.casuconsulto.click/
preview: https://music.preview.casuconsulto.click/

type: static · tier: personal-canonical · hosting: cloudzy

static site, no build step unless a build script sits beside this file.
deployments go through the casu deploy driver (deploy-budget registry,
manifest slug `music`); success = driver token observed live, never a
hand copy. agents: read `index.md` first where present — it carries the
registry facts and directory map. casu plug-in declaration: `casu-plugin.js`
where present; embed identity: `casu.json` where present.

## files

```
__pycache__
api
assets
build-themes.py
build.py
casu-plugin.js
casu.json
data.json
index.html
index.md
make_og.py
manifest.webmanifest
tests
track
vercel.json
```

readme generated from
verified registry + index.md facts; edit freely, facts over prose.

history: [docs/history.md](docs/history.md)

## glossary

| term | meaning |
|---|---|
| oz | the maintainer |
