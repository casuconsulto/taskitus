/**
 * GET /api/hub-runtime?registry=prod|preview&format=html|json|txt
 *
 * The runtime hub (oz dec 13 17:12). The ssr router fetches
 * this for /, /hub.json, /hub.txt in both switch modes
 * (preview mode -> registry-preview, prod -> registry), so a
 * registry record change is live with no deploy. Shell template
 * rides as api/_hub-shell.html via vercel.json includeFiles,
 * refreshed by the manifest build; bundled snapshot is the
 * last-good fallback when the registry is unreachable.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const RT = require('./_hub-runtime');
const snapshot = require('./_hub-snapshot.json');

function readShell() {
  const candidates = [
    path.join(__dirname, '_hub-shell.html'),
    path.join(process.cwd(), 'api', '_hub-shell.html'),
    path.join(process.cwd(), 'index.html'),
    path.join(__dirname, '..', 'index.html'),
  ];
  for (const p of candidates) {
    try { return fs.readFileSync(p, 'utf8'); } catch (e) { /* try next */ }
  }
  throw new Error('hub shell not found in function bundle (includeFiles)');
}

module.exports = RT.createHandler({ readShell, snapshot });
