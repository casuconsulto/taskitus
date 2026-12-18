'use strict';
/**
 * api/router.js — daily's single serverless function.
 *
 * vercel.json rewrites / and /cad-pems(/) here with ?route=cad-pems;
 * everything else (assets/, toys/, lifelog.json fallback) keeps
 * serving as static files. handlers + the vendored ssr-kit live in
 * underscore modules so vercel makes exactly one function of this.
 *
 * requires are static literals on purpose: vercel's bundler only
 * ships files it can see in literal require() calls (the hub bouncer
 * learned this the loud way, dec 9 2026).
 */
const fs = require('fs');
const path = require('path');
const { createRouter } = require('./_ssr/router');
const { makeCadPemsHandler } = require('./_cad-pems-handler');

const cadPems = makeCadPemsHandler({
  site: {
    url: 'https://daily.casuconsulto.click/',
    siteName: 'daily · casuconsulto',
    ogImage: {
      src: 'https://daily.casuconsulto.click/assets/og-image.png',
      alt: 'daily — the battery tracker and lifelog, glitch broadcast style',
    },
    cssHref: '/assets/site.css',
    touchIcon: '/assets/apple-touch-icon.png',
    heading: 'daily',
    kicker: 'daily · 01 — the battery + lifelog',
  },
});

function deployToken() {
  // driver service token (dec 18 2026): /srv/vercel-shim/daily
  try {
    const tok = fs.readFileSync(
      path.join(__dirname, '..', '.deploy-token'), 'utf8');
    return { status: 200, body: tok, headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store' } };
  } catch (e) {
    return { status: 404, body: 'no deploy token', headers: {
      'content-type': 'text/plain; charset=utf-8' } };
  }
}

module.exports = createRouter({
  '/cad-pems/.deploy-token': deployToken,
  '/': cadPems,
  '/cad-pems': cadPems,
  'cad-pems': cadPems,
});
