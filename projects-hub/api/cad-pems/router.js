'use strict';
/**
 * api/cad-pems/router.js — the hub's cads/pems page, server-rendered.
 *
 * this replaces the byte-copy mirror at cad-pems/index.html (which
 * drifted from daily by exactly one touch-icon path and would have
 * drifted further). same renderer + handler as daily, vendored into
 * this directory because vercel only ships the project dir; only the
 * site config below differs. vercel.json rewrites /cad-pems(/) here.
 *
 * function count: hub was 2 (bouncer router, iop state); this makes
 * 3, well under the hobby cap. bouncer/iop rewrites untouched.
 * static requires only — see daily/api/router.js for why.
 */
const { createRouter } = require('./_ssr/router');
const { makeCadPemsHandler } = require('./_cad-pems-handler');

const cadPems = makeCadPemsHandler({
  site: {
    url: 'https://casuconsulto.click/cad-pems/',
    siteName: 'casuconsulto',
    ogImage: {
      // daily's og image: known 1200x630 and on-topic; the hub's own
      // /assets/og-image.png is the hub face, not the tracker's.
      src: 'https://daily.casuconsulto.click/assets/og-image.png',
      alt: 'daily — the battery tracker and lifelog, glitch broadcast style',
    },
    cssHref: '/assets/site.css',
    touchIcon: '/cad-pems/assets/apple-touch-icon.png',
    heading: 'daily',
    kicker: 'daily · 01 — the battery + lifelog',
  },
});

module.exports = createRouter({
  '/cad-pems': cadPems,
  'cad-pems': cadPems,
});
