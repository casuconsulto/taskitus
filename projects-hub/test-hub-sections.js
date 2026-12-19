#!/usr/bin/env node
/**
 * jsdom proof for the dec 19 2026 hub rearchitecture
 * (REARCHITECTURE.md): featured five big, seven sections paged
 * two-at-a-time with prev/next + count + show-all, search/chip
 * bypassing flat and restoring paging on clear. Computed display
 * with the real site.css, because [hidden] alone lies when a
 * class sets display (the dec 13 github pager lesson).
 * Run: node test-hub-sections.js (jsdom from ~/workspace/jsdom-test)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('/home/hatch/workspace/jsdom-test/node_modules/jsdom');
const R = require('./api/_hub-render');

const here = __dirname;
const snap = JSON.parse(fs.readFileSync(path.join(here, 'registry-snapshot.json'), 'utf8'));
const seed = {
  updated: snap.updated, stats: snap.stats, categories: snap.categories,
  projects: snap.projects, now: snap.now, githubOverrides: snap.githubOverrides || {},
};
const repos = (snap.githubRows || []).map(r => ({
  name: r.name, description: r.description || '', language: r.language || null,
  url: r.url, pushedAt: r.pushedAt || '', visibility: 'PUBLIC',
}));
const shell = fs.readFileSync(path.join(here, 'index.html'), 'utf8');
const page = R.renderPage(R.extractTemplate(shell), seed, repos);
const siteCss = fs.readFileSync(path.join(here, 'assets', 'site.css'), 'utf8');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) passed++; else { failed++; console.error('FAIL: ' + name + (detail ? ' — ' + detail : '')); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async function () {
  const dom = new JSDOM(page, {
    url: 'https://hub.preview.casuconsulto.click/',
    runScripts: 'dangerously', pretendToBeVisual: true,
  });
  const { window } = dom;
  const { document } = window;
  const style = document.createElement('style');
  style.textContent = siteCss;
  document.head.appendChild(style);
  await sleep(50);

  const visible = el => window.getComputedStyle(el).display !== 'none';
  const cards = [...document.querySelectorAll('[data-card]')];
  check('all 39 cards in dom', cards.length === 39, String(cards.length));

  const featured = [...document.querySelectorAll('.featured-card')];
  check('featured five rendered', featured.length === 5, String(featured.length));
  check('featured five all visible', featured.every(visible));

  const music = document.querySelector('[data-section="music-audio"]');
  const musicCards = [...music.querySelectorAll('[data-card]')];
  const musicVisible = () => musicCards.filter(visible);
  check('music section has 7 cards', musicCards.length === 7, String(musicCards.length));
  check('music shows exactly 2 (computed)', musicVisible().length === 2, String(musicVisible().length));
  const label = music.querySelector('[data-section-count]');
  check('music pager count 1-2 of 7', label.textContent === '1–2 of 7', label.textContent);
  check('music prev disabled at start', music.querySelector('[data-section-prev]').disabled);

  music.querySelector('[data-section-next]').click();
  check('next pages to 3-4 of 7', label.textContent === '3–4 of 7', label.textContent);
  check('next swaps visible pair', musicVisible().length === 2 && musicVisible()[0] === musicCards[2]);

  const allBtn = music.querySelector('[data-section-all]');
  allBtn.click();
  check('show all expands section', musicVisible().length === 7, String(musicVisible().length));
  check('show all aria-expanded', allBtn.getAttribute('aria-expanded') === 'true');
  check('show all label', label.textContent === 'all 7 shown', label.textContent);
  allBtn.click();
  check('show fewer restores page', musicVisible().length === 2 && label.textContent === '3–4 of 7',
    label.textContent);

  // flat bypass: search
  const search = document.getElementById('search');
  search.value = 'xrns';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  await sleep(50);
  check('search turns flat mode on', document.body.classList.contains('hub-flat'));
  const trackist = featured[0];
  check('search match visible flat', visible(trackist));
  check('search non-match hidden', !visible(musicCards[0]));
  check('pagers hidden in flat mode',
    !visible(music.querySelector('[data-section-pager]')));
  const countLine = document.getElementById('countLine');
  check('count line shell-owned while flat',
    countLine.textContent === 'Showing 1 of 39 projects', countLine.textContent);

  search.value = '';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  await sleep(50);
  check('clearing search exits flat mode', !document.body.classList.contains('hub-flat'));
  check('paging restored where it was',
    musicVisible().length === 2 && label.textContent === '3–4 of 7', label.textContent);
  check('count line section wording unfiltered',
    countLine.textContent === '39 projects — featured five up top, the rest in paged sections',
    countLine.textContent);

  // flat bypass: category chip reaches beyond page 1
  const musicChip = document.querySelector('.chip-btn[data-filter="music"]');
  musicChip.click();
  await sleep(50);
  check('chip turns flat mode on', document.body.classList.contains('hub-flat'));
  check('chip shows music cards beyond pager window', visible(musicCards[6]));
  document.querySelector('.chip-btn[data-filter="all"]').click();
  await sleep(50);
  check('all chip restores paging',
    !document.body.classList.contains('hub-flat') && musicVisible().length === 2);

  console.log(passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
