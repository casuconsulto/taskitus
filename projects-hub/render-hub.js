#!/usr/bin/env node
/**
 * Render the hub page from registry data — the programmatic hub
 * build step (PROGRAMMATIC.md, migration steps 2-4).
 *
 * Data in:  registry-seed.json (cards, stats, now, github
 *           overrides) + the public repo list (gh, falling back
 *           to api/_hub-repos-snapshot.json).
 * Page out: index.html, rendered in place from its own shell
 *           template. The render is idempotent (test suite
 *           asserts byte-identical re-render), so the committed
 *           index.html is both shell source and last-good
 *           snapshot: if this build fails, the previous render
 *           still serves. Hand-editing index.html content is
 *           over — edit the seed, re-render.
 * Twins:    hub.json + hub.txt, the dumb-client copies.
 *
 * Wired as the manifest build step in deploy-budget registry.json,
 * so every driver deploy (preview today, prod when oz flips
 * canonical) re-renders from current data first.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const R = require('./api/_hub-render');

const here = __dirname;
const seed = JSON.parse(fs.readFileSync(path.join(here, 'registry-seed.json'), 'utf8'));

/** Public repos via gh; null on any failure (snapshot fallback). */
function fetchRepos() {
  try {
    const raw = execFileSync('gh', [
      'repo', 'list', 'ozmos343', '--limit', '100',
      '--json', 'name,description,primaryLanguage,url,pushedAt,visibility',
    ], { encoding: 'utf8' });
    return JSON.parse(raw)
      .filter(r => r.visibility === 'PUBLIC')
      .map(r => ({
        name: r.name,
        description: r.description || '',
        language: r.primaryLanguage ? r.primaryLanguage.name : null,
        url: r.url,
        pushedAt: r.pushedAt,
        visibility: r.visibility,
      }));
  } catch (e) {
    return null;
  }
}

const live = fetchRepos();
let repos;
if (live) {
  repos = live;
  fs.writeFileSync(path.join(here, 'api', '_hub-repos-snapshot.json'), JSON.stringify({
    _meta: {
      source: 'gh repo list ozmos343 (public only)',
      extracted: new Date().toISOString().slice(0, 10),
      note: 'fallback for api/hub-preview.js when the live GitHub API fetch fails; regenerate with build-hub-preview.js or render-hub.js',
    },
    repos,
  }, null, 2) + '\n');
} else {
  repos = JSON.parse(fs.readFileSync(path.join(here, 'api', '_hub-repos-snapshot.json'), 'utf8')).repos;
  console.error('render-hub: gh unavailable, using repo snapshot (' + repos.length + ' repos)');
}

// api/_hub-seed.json stays byte-identical to the seed (suite asserts).
fs.copyFileSync(path.join(here, 'registry-seed.json'), path.join(here, 'api', '_hub-seed.json'));

const indexPath = path.join(here, 'index.html');
const shell = fs.readFileSync(indexPath, 'utf8');
const page = R.renderPage(R.extractTemplate(shell), seed, repos);
fs.writeFileSync(indexPath, page);

const rows = R.computeGithubRows(seed, repos);
fs.writeFileSync(path.join(here, 'hub.json'), JSON.stringify({
  updated: seed.updated,
  projectCount: seed.projects.length,
  stats: seed.stats,
  categories: seed.categories,
  projects: seed.projects,
  now: seed.now,
  githubRows: rows,
}, null, 2) + '\n');

const txt = [
  'casuconsulto.click — projects hub',
  'updated ' + seed.updated + ' · ' + seed.projects.length + ' projects',
  '',
].concat(seed.projects.map(p => {
  const links = R.cardLinks(p).map(l => '  ' + l.label + ': ' + l.url).join('\n');
  return p.title + ' — ' + p.status + '\n  ' + p.summary + (links ? '\n' + links : '');
})).concat(['', 'github — everything else public', '']).concat(
  rows.map(r => r.name + ' (' + r.language + ') — ' + r.description + '\n  ' + r.url)
).join('\n') + '\n';
fs.writeFileSync(path.join(here, 'hub.txt'), txt);

console.log('render-hub: ' + seed.projects.length + ' projects, ' + rows.length +
  ' computed github rows, repos from ' + (live ? 'gh live' : 'snapshot'));
