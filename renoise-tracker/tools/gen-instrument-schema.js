// gen-instrument-schema.js — publish instrument-schema.json
// (repo root, static on the trackist host) from the descriptors
// in js/instrument-schema.js, the single source of truth.
// usage: node tools/gen-instrument-schema.js
// the contract test (tools/test-instrument-schema.js) fails
// when the committed json drifts from the descriptors; rerun
// this after any descriptor/preset change.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

async function main() {
  const mod = await import(pathToFileURL(
    path.resolve(__dirname, '../js/instrument-schema.js')).href);
  const schema = mod.buildInstrumentSchema();
  const out = path.resolve(__dirname, '../instrument-schema.json');
  fs.writeFileSync(out, JSON.stringify(schema, null, 2) + '\n');
  const engines = Object.keys(schema.engines).join(', ');
  console.log(`wrote ${out} (engines: ${engines})`);
}
main().catch((e) => { console.error(e); process.exit(1); });
