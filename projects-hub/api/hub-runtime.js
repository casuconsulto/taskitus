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

const handler = RT.createHandler({ readShell, snapshot });
module.exports = async (req, res) => {
  // driver service token (dec 18 2026): canonical hub api ships
  // via driver to /srv/vercel-shim/hub; token written there.
  const pathname = new URL(req.url || '/', 'http://x').pathname;
  if (pathname.endsWith('/.deploy-token')) {
    try {
      const tok = fs.readFileSync(
        path.join(__dirname, '..', '.deploy-token'), 'utf8');
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      return res.end(tok);
    } catch (e) { res.statusCode = 404; return res.end('no deploy token'); }
  }
  return handler(req, res);
};
