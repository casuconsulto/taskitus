#!/usr/bin/env node
/**
 * Build the preview renderer's bundled data.
 *
 * The preview endpoint (api/hub-preview.js) deploys inside api/, so
 * its data must live there too:
 *   api/_hub-seed.json            copy of registry-seed.json
 *   api/_hub-repos-snapshot.json  public repos via gh, the fallback
 *                                 when the live GitHub API fetch fails
 *
 * Both are generated, never hand-edited. Re-run after reseeding or
 * when the repo snapshot should refresh:
 *   node extract-registry-seed.js && node build-hub-preview.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const here = __dirname;

// --- seed copy (byte-identical; the test suite asserts this) ---
const seedSrc = path.join(here, 'registry-seed.json');
const seedDst = path.join(here, 'api', '_hub-seed.json');
fs.copyFileSync(seedSrc, seedDst);
if (!fs.readFileSync(seedSrc).equals(fs.readFileSync(seedDst))) {
  console.error('seed copy diverged'); process.exit(1);
}
console.log('wrote api/_hub-seed.json (identical to registry-seed.json)');

// --- public repo snapshot via gh (authenticated; the unauthenticated
// API is rate-limited to 0 on this egress) ---
const raw = execFileSync('gh', [
  'repo', 'list', 'casuconsulto', '--limit', '100',
  '--json', 'name,description,primaryLanguage,url,pushedAt,visibility',
], { encoding: 'utf8' });
const repos = JSON.parse(raw)
  .filter(r => r.visibility === 'PUBLIC')
  .map(r => ({
    name: r.name,
    description: r.description || '',
    language: r.primaryLanguage ? r.primaryLanguage.name : null,
    url: r.url,
    pushedAt: r.pushedAt,
    visibility: r.visibility,
  }));
const snapDst = path.join(here, 'api', '_hub-repos-snapshot.json');
fs.writeFileSync(snapDst, JSON.stringify({
  _meta: {
    source: 'gh repo list casuconsulto (public only)',
    extracted: new Date().toISOString().slice(0, 10),
    note: 'fallback for api/hub-preview.js when the live GitHub API fetch fails; regenerate with build-hub-preview.js',
  },
  repos,
}, null, 2) + '\n');
console.log('wrote api/_hub-repos-snapshot.json (' + repos.length + ' public repos)');
