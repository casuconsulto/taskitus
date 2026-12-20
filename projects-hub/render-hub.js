#!/usr/bin/env node
/**
 * Render the hub page from registry data — the programmatic hub
 * build step (PROGRAMMATIC.md).
 *
 * Data in:  the registry service (api.casuconsulto.click/registry,
 *           oz dec 13 2026 "let's make a registry service") —
 *           GET /registry/hub.json is the seed-shaped bundle
 *           {updated, stats, categories, projects, now,
 *           githubOverrides, githubRows}. The hub is consumer #1;
 *           the registry is site-wide, not hub-local.
 * Fallback: last-good snapshot (registry-snapshot.json, written
 *           on every successful registry fetch), then the
 *           committed registry-seed.json + gh/snapshot repos.
 *           Registry down must never mean hub down or hub empty:
 *           stale-while-revalidate at build time.
 * Page out: index.html, rendered in place from its own shell
 *           template. The render is idempotent (test suite
 *           asserts byte-identical re-render), so the committed
 *           index.html is both shell source and last-good
 *           snapshot. Hand-editing index.html content is over —
 *           write to the registry, re-render.
 * Twins:    hub.json + hub.txt, the dumb-client copies.
 *
 * Wired as the manifest build step in deploy-budget registry.json,
 * so every driver deploy (preview today, prod when oz flips
 * canonical) re-renders from current data first.
 * REGISTRY_URL env overrides the endpoint (preview instance,
 * tests); REGISTRY_URL=off forces the snapshot path.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const R = require('./api/_hub-render');

const here = __dirname;
const REGISTRY_URL = process.env.REGISTRY_URL ||
  'https://api.casuconsulto.click/registry/hub.json';
const SNAPSHOT_PATH = path.join(here, 'registry-snapshot.json');
const SEED_PATH = path.join(here, 'registry-seed.json');

/** Registry bundle, or null on any failure (snapshot fallback). */
async function fetchRegistry() {
  if (REGISTRY_URL === 'off') return null;
  try {
    const res = await fetch(REGISTRY_URL, {
      signal: AbortSignal.timeout(4000),
      headers: { accept: 'application/json' },
    });
    if (!res.ok) throw new Error('registry ' + res.status);
    const bundle = await res.json();
    if (!bundle || !Array.isArray(bundle.projects) || !bundle.projects.length) {
      throw new Error('registry bundle has no projects');
    }
    return bundle;
  } catch (e) {
    console.error('render-hub: registry fetch failed (' + e.message + '), using snapshot');
    return null;
  }
}

/** Public repos via gh; null on any failure (snapshot fallback). */
function fetchRepos() {
  try {
    const raw = execFileSync('gh', [
      'repo', 'list', 'casuconsulto', '--limit', '100',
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

async function main() {
  let seed, repos, source;
  const bundle = await fetchRegistry();
  if (bundle) {
    source = 'registry ' + REGISTRY_URL;
    seed = {
      updated: bundle.updated,
      stats: bundle.stats,
      categories: bundle.categories,
      projects: bundle.projects,
      now: bundle.now,
      githubOverrides: bundle.githubOverrides || {},
    };
    // registry rows are precomputed (card-linked excluded,
    // overrides applied, activity-sorted); feed them back as
    // repos so computeGithubRows re-derives the same rows.
    repos = (bundle.githubRows || []).map(r => ({
      name: r.name,
      description: r.description || '',
      language: r.language || null,
      url: r.url,
      pushedAt: r.pushedAt || '',
      visibility: 'PUBLIC',
    }));
    if (!repos.length) {
      // registry bundle rows empty since org move (dec 20 2026):
      // fall back to live gh casuconsulto list rather than render
      // a hub with the github section silently deleted.
      const live = fetchRepos();
      if (live && live.length) {
        repos = live;
        source += ' + gh casuconsulto (bundle githubRows empty)';
      }
    }
    // never poison the last-good snapshot with an empty-rows bundle
    if ((bundle.githubRows || []).length) {
      fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify(bundle, null, 2) + '\n');
    }
  } else if (fs.existsSync(SNAPSHOT_PATH)) {
    source = 'registry-snapshot.json (last good)';
    const snap = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
    seed = {
      updated: snap.updated, stats: snap.stats, categories: snap.categories,
      projects: snap.projects, now: snap.now,
      githubOverrides: snap.githubOverrides || {},
    };
    repos = (snap.githubRows || []).map(r => ({
      name: r.name, description: r.description || '',
      language: r.language || null, url: r.url,
      pushedAt: r.pushedAt || '', visibility: 'PUBLIC',
    }));
  } else {
    source = 'registry-seed.json + gh/snapshot';
    seed = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8'));
    const live = fetchRepos();
    if (live) {
      repos = live;
      fs.writeFileSync(path.join(here, 'api', '_hub-repos-snapshot.json'), JSON.stringify({
        _meta: {
          source: 'gh repo list casuconsulto (public only)',
          extracted: new Date().toISOString().slice(0, 10),
          note: 'fallback for api/hub-preview.js when the live GitHub API fetch fails; regenerate with build-hub-preview.js or render-hub.js',
        },
        repos,
      }, null, 2) + '\n');
    } else {
      repos = JSON.parse(fs.readFileSync(path.join(here, 'api', '_hub-repos-snapshot.json'), 'utf8')).repos;
      console.error('render-hub: gh unavailable, using repo snapshot (' + repos.length + ' repos)');
    }
  }

  // api/_hub-seed.json mirrors the seed the page rendered from.
  fs.writeFileSync(path.join(here, 'api', '_hub-seed.json'),
    JSON.stringify(seed, null, 2) + '\n');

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
    ' computed github rows, data from ' + source);
}

main().catch(e => { console.error('render-hub failed:', e); process.exit(1); });
