# daily

daily is the home for the things i do every day — the battery and the lifelog, merged by day. 💉 craving, 😬 anxiety, 😔 depression, ⏭️ discontent and their positive inverses 😌 satisfaction, 🫠 comfort, ✨ inspiration, ▶️ contentment, each 0–10, plus physical, emotional, mental, spiritual.

live: https://daily.casuconsulto.click/
preview: https://daily.preview.casuconsulto.click/

type: content · tier: personal-canonical · hosting: cloudzy

static site, no build step unless a build script sits beside this file.
deployments go through the casu deploy driver (deploy-budget registry,
manifest slug `daily`); success = driver token observed live, never a
hand copy. agents: read `index.md` first where present — it carries the
registry facts and directory map. casu plug-in declaration: `casu-plugin.js`
where present; embed identity: `casu.json` where present.

## files

```
api
assets
casu-plugin.js
casu.json
index-static.html
index.md
lifelog.json
manifest.webmanifest
middleware.js
regen-fallback.js
tests
toys
vercel.json
```

readme generated from
verified registry + index.md facts; edit freely, facts over prose.

history: [docs/history.md](docs/history.md)
