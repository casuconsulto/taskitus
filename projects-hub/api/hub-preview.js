/**
 * GET /api/hub-preview — the programmatic hub, preview path.
 *
 * Renders the hub page from registry data (today: the seed bundled
 * beside this file) into the live page's own shell template,
 * extracted per request from index.html (bundled via vercel.json
 * functions.includeFiles). The GitHub section is computed from the
 * live GitHub API, falling back to the bundled snapshot; the
 * x-hub-github-source header says which one served.
 *
 * This is migration step 2 of ../PROGRAMMATIC.md: prove parity
 * against the live hand-edited page before cutover. It is a
 * preview, so: no-store, loud errors, no last-good snapshot yet
 * (that arrives with the production renderer).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const R = require('./_hub-render');
const seed = require('./_hub-seed.json');
const snapshot = require('./_hub-repos-snapshot.json');

/** Read the live page shell from wherever the bundle put it.
 * dec 13 2026 switch onboarding: index.html left the vercel
 * shell deploy set (canonical page traffic rewrites to the ssr
 * router), so the template rides as api/_hub-shell.html via
 * includeFiles; the manifest build refreshes it from the
 * rendered index.html on every deploy. */
function readShell() {
  const candidates = [
    path.join(__dirname, '_hub-shell.html'),
    path.join(process.cwd(), 'api', '_hub-shell.html'),
    path.join(process.cwd(), 'index.html'),
    path.join(__dirname, '..', 'index.html'),
    path.join(__dirname, 'index.html'),
  ];
  for (const p of candidates) {
    try { return fs.readFileSync(p, 'utf8'); } catch (e) { /* try next */ }
  }
  throw new Error('index.html shell not found in function bundle (includeFiles)');
}

/**
 * Public repos from the GitHub API, or null on any failure.
 * Unauthenticated is fine for a preview (60/hr); GITHUB_TOKEN,
 * when set in the environment, raises the limit.
 */
async function fetchRepos() {
  const headers = { 'User-Agent': 'casuconsulto-hub-preview', 'Accept': 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
  const ctl = new AbortController();
  const timer = setTimeout(function () { ctl.abort(); }, 4000);
  try {
    const res = await fetch('https://api.github.com/users/ozmos343/repos?per_page=100&type=owner',
      { headers, signal: ctl.signal });
    if (!res.ok) return null;
    const list = await res.json();
    if (!Array.isArray(list)) return null;
    return list.map(function (r) {
      return {
        name: r.name,
        description: r.description || '',
        language: r.language || null,
        url: r.html_url,
        pushedAt: r.pushed_at,
        visibility: r.private ? 'PRIVATE' : 'PUBLIC',
      };
    });
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async function handler(req, res) {
  try {
    const live = await fetchRepos();
    const repos = live || snapshot.repos;
    const template = R.extractTemplate(readShell());
    const page = R.renderPage(template, seed, repos);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Hub-Preview', 'registry-seed');
    res.setHeader('X-Hub-Github-Source', live ? 'live' : 'snapshot');
    res.status(200).send(page);
  } catch (e) {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.status(500).send('hub preview failed: ' + e.message + '\n');
  }
};
