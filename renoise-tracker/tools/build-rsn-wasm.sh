#!/bin/sh
# build the lazy .rsn decoder wasm (docs/rsn-decoder.md).
# source: tools/rsn-wasm/main.go + rardecode/v2 (bsd-2-clause).
# outputs are vendored in js/rsn/ so deploys need no go
# toolchain; rerun this only when the decoder changes.
# requires: go >= 1.23 on PATH.
set -eu
cd "$(dirname "$0")/rsn-wasm"
mkdir -p ../../js/rsn
GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" \
  -o ../../js/rsn/rsn.wasm .
cp "$(go env GOROOT)/misc/wasm/wasm_exec.js" ../../js/rsn/wasm_exec.js
# license notices travel with the binary (bsd-2 + go bsd-3)
cp "$(go env GOMODCACHE)/github.com/nwaples/rardecode/v2@v2.4.6/LICENSE" \
  ../../js/rsn/LICENSE-rardecode.txt
cp "$(go env GOROOT)/LICENSE" ../../js/rsn/LICENSE-go.txt
ls -la ../../js/rsn/
