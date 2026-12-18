#!/usr/bin/env bash
# Daily deploy guard (Dec 11, 2026): / and /cad-pems are server-rendered
# by api/router.js from the cads api; the old static page lives on as
# index-static.html (fallback artifact, NOT served at / — a static
# index.html would shadow the rewrite). Deploy set is the contract:
# api/ + vercel.json + assets/ + toys/ + data.json + lifelog.json +
# index-static.html + .vercel/. tests/ stays home.
set -euo pipefail
SRC="$HOME/workspace/vercel-apps/daily"
TMP="/tmp/daily"
REQUIRED="api vercel.json assets toys data.json lifelog.json index-static.html .vercel"
missing=()
for item in $REQUIRED; do
  [ -e "$SRC/$item" ] || missing+=("$item")
done
if [ "${#missing[@]}" -gt 0 ]; then
  echo "ABORT: missing from source: ${missing[*]}" >&2
  exit 1
fi
if [ -e "$SRC/index.html" ]; then
  echo "ABORT: index.html in source would shadow the ssr rewrite;" >&2
  echo "the static fallback is index-static.html" >&2
  exit 1
fi
rm -rf "$TMP" && mkdir -p "$TMP"
for item in $REQUIRED; do
  cp -r "$SRC/$item" "$TMP/"
done
echo "deploy set OK: $(ls "$TMP" | tr '\n' ' ')"
cd "$TMP"
"$HOME/workspace/vercel-cli/node_modules/.bin/vercel" deploy --prod --yes --scope ozmos
sleep 5
for path in / /cad-pems /lifelog.json /data.json /assets/site.css; do
  code=$(curl -s -o /dev/null -w "%{http_code}" "https://daily.casuconsulto.click$path")
  echo "https://daily.casuconsulto.click$path -> $code"
done
curl -s https://daily.casuconsulto.click/ | grep -c 'rel="alternate"' || true
