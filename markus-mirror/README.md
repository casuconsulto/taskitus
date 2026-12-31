# markus mirror

a chat page where you talk to markus, a mirror of oz: a language model
running under oz's cognitive specification (`MARKUS_SYSTEM_SPEC.md`
v3.2). live at https://markus.casuconsulto.click/ — type, markus
answers in oz's posture and cadence. calibration probes on the page run
cold (no chat history).

## how it answers

provider preference, oz after a blind a/b (ultra 8/12 vs
negotiated gemini, threshold pre-set at 8): the 343-harness child lane
entry `nvidia-ultra` is tried first with a 25s timeout, then negotiated
gemini (cheapest advertised tier first, no model name pinned in code).
an explicit `GEMINI_MODEL` pin wins over both. harness failure or
timeout falls through to gemini, so a NIM outage degrades to the old
behavior instead of downtime. the served provider/model rides the
`X-Markus-Served` response header. this supersedes the november
flash-lite-only rule.

## files

- `index.html` — the chat page (message list, input, calibration probes)
- `api/respond.js` — the mirror engine: POST
  `{"history": [{"role", "text"}], "prompt": "..."}` -> server-sent
  events (`{"served": ...}`, `{"delta": ...}`, `[DONE]`). javascript (bun), no deps.
- `server/app.js` — service wrapper: static page + `/api/respond` +
  `/healthz` on one port.
- `MARKUS_SYSTEM_SPEC.md` — the system prompt (also in `api/`, with an
  embedded fallback copy in `respond.js`).
- `tests/test-model-negotiation.mjs` — negotiation + preference/fallback
  + http parity tests: `bun tests/test-model-negotiation.mjs`

## run / deploy

```sh
HARNESS_TOKEN=... GEMINI_API_KEY=... \
  bun server/app.js --root . --port 8130
```

deploys go through the casu driver (`markus-mirror` registry entry):
dev `markus.dev.casuconsulto.click` (port 8128), preview
`markus.preview.casuconsulto.click` (8129), prod api service
`markus-mirror-api` (8130) behind the canonical caddy `/api/respond`
handle; the canonical page itself is the ssr ingest bundle. env:
`HARNESS_TOKEN` (harness bearer), `GEMINI_API_KEY` (fallback),
optional `MARKUS_HARNESS_ENTRY`, `MARKUS_HARNESS_TIMEOUT`,
`HARNESS_URL`, `GEMINI_MODEL`. keys are never logged or returned.

rollback: set `GEMINI_MODEL` to a negotiated-tier model (pin wins,
harness skipped), or redeploy the previous commit through the driver.
the pre-port python service (`server/app.py` + `api/respond.py`) is in
git history before the 2026-12-31 javascript port; cloudzy copies were
retired as stale duplicates (all three environments canonical on ec2).

history: [docs/history.md](docs/history.md)

## glossary

| term | meaning |
|---|---|
| prod | production, the live public deployment |
