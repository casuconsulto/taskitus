#!/usr/bin/env node
'use strict';
/**
 * regen-fallback.js — regenerate the labeled static fallbacks from
 * the live sources (dec 18 2026, architecture sweep #6).
 *
 * Single sources: check-ins + lifelog live in cads-api sqlite
 * (api.casuconsulto.click/cads/entries.json + /cads/lifelog.json);
 * daily + hub cad-pems pages render from there per request. The
 * files this script writes are FALLBACK SNAPSHOTS ONLY — labeled
 * with their generation time, never a source anything reads as
 * current:
 *   daily/lifelog.json                  (entries + _meta label)
 *   daily/index-static.html             (live daily page snapshot)
 *   ../projects-hub/cad-pems/index-static.html (live hub snapshot)
 *
 * The duplicate data.json copies (daily + hub, dec 10, 17 entries)
 * were deleted in the same sweep; /cads/entries.json is that data,
 * live. Run: node regen-fallback.js   (needs network; fails loud
 * and writes nothing if a live source is unreachable)
 */
const fs = require('fs');
const path = require('path');

const LIFELOG_API = 'https://api.casuconsulto.click/cads/lifelog.json';
const PAGES = [
  ['https://daily.casuconsulto.click/', path.join(__dirname, 'index-static.html')],
  ['https://casuconsulto.click/cad-pems/',
   path.join(__dirname, '..', 'projects-hub', 'cad-pems', 'index-static.html')],
];

async function get(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return res.text();
}

async function main() {
  const generatedAt = new Date().toISOString();
  // fetch everything first; write nothing unless all sources answer
  const lifelog = JSON.parse(await get(LIFELOG_API));
  if (!Array.isArray(lifelog.entries) || !lifelog.entries.length) {
    throw new Error('lifelog api returned no entries; refusing to snapshot');
  }
  const pages = [];
  for (const [url, out] of PAGES) pages.push([url, out, await get(url)]);

  const labeled = {
    _meta: {
      label: 'static fallback snapshot — NOT the source. lifelog ' +
        'single source: cads-api sqlite, ' + LIFELOG_API,
      generated_at: generatedAt,
      entries: lifelog.entries.length,
    },
    entries: lifelog.entries,
  };
  fs.writeFileSync(path.join(__dirname, 'lifelog.json'),
    JSON.stringify(labeled, null, 1) + '\n');
  console.log(`lifelog.json: ${lifelog.entries.length} entries, generated ${generatedAt}`);

  for (const [url, out, html] of pages) {
    const banner = `<!-- static fallback snapshot generated ${generatedAt} ` +
      `from live ${url} — the live page renders from cads-api per ` +
      `request; this file is last-resort only (sweep #6, dec 18 2026) -->\n` +
      `<p class="note" style="border:1px solid currentColor;padding:.5em">` +
      `static fallback snapshot, generated ${generatedAt}. the live page ` +
      `at <a href="${url}">${url}</a> renders current data from the api; ` +
      `this copy may be stale.</p>\n`;
    const stamped = html.includes('<body')
      ? html.replace(/(<body[^>]*>)/, `$1\n${banner}`)
      : banner + html;
    fs.writeFileSync(out, stamped);
    console.log(`${path.relative(process.cwd(), out)}: ${stamped.length} bytes from ${url}`);
  }
}

main().catch((err) => { console.error('regen-fallback FAILED:', err.message); process.exit(1); });
