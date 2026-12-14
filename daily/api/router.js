'use strict';
/**
 * api/router.js — daily's single serverless function.
 *
 * vercel.json rewrites / and /cad-pems(/) here with ?route=cad-pems;
 * everything else (assets/, toys/, data.json, lifelog.json) keeps
 * serving as static files. handlers + the vendored ssr-kit live in
 * underscore modules so vercel makes exactly one function of this.
 *
 * requires are static literals on purpose: vercel's bundler only
 * ships files it can see in literal require() calls (the hub bouncer
 * learned this the loud way, dec 9 2026).
 */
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

module.exports = createRouter({
  '/': cadPems,
  '/cad-pems': cadPems,
  'cad-pems': cadPems,
});
