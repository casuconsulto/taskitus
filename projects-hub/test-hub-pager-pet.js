#!/usr/bin/env node
/**
 * jsdom proof for the dec 13 13:52 fixes: github paging actually
 * hides rows (computed display, not just hidden), numbered page
 * selector jumps, pet easter egg counts 7 pokes and reveals.
 * Run: node test-hub-pager-pet.js (jsdom from ~/workspace/jsdom-test)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('/home/hatch/workspace/jsdom-test/node_modules/jsdom');
const R = require('./api/_hub-render');

const here = __dirname;
const seed = JSON.parse(fs.readFileSync(path.join(here, 'registry-seed.json'), 'utf8'));
const snap = JSON.parse(fs.readFileSync(path.join(here, 'api', '_hub-repos-snapshot.json'), 'utf8'));
const shell = fs.readFileSync(path.join(here, 'index.html'), 'utf8');
const page = R.renderPage(R.extractTemplate(shell), seed, snap.repos);
const siteCss = fs.readFileSync(path.join(here, 'assets', 'site.css'), 'utf8');
const themesCss = fs.readFileSync(path.join(here, 'assets', 'shared', 'css', 'themes-hub.css'), 'utf8');
const selectorJs = fs.readFileSync(path.join(here, 'assets', 'shared', 'js', 'theme-selector.js'), 'utf8');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) passed++; else { failed++; console.error('FAIL: ' + name + (detail ? ' — ' + detail : '')); }
}

const dom = new JSDOM(page, { url: 'https://hub.preview.casuconsulto.click/', runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
const { document } = window;
// desktop viewport
Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
// real css so computed display reflects the cascade
const style = document.createElement('style');
style.textContent = siteCss + '\n' + themesCss;
document.head.appendChild(style);

const rows = [...document.querySelectorAll('[data-github-row]')];
const visible = () => rows.filter(r => window.getComputedStyle(r).display !== 'none');
// row count is live registry data (34 dec 13 eve) — derive, don't pin
const PAGES = Math.ceil(rows.length / 5);
check('github rows > 30', rows.length > 30, String(rows.length));
check('page 1 shows exactly 5 (computed)', visible().length === 5, String(visible().length));

const nums = [...document.querySelectorAll('[data-github-page]')];
check('numbered buttons = pages', nums.length === PAGES, String(nums.length));
nums[PAGES - 1].click();
check('jump to last page shows remainder', visible().length === rows.length - (PAGES - 1) * 5, String(visible().length));
check('last page marked current', nums[PAGES - 1].getAttribute('aria-current') === 'page');
check('label says last page', document.querySelector('[data-github-page-label]').textContent === 'page ' + PAGES + ' of ' + PAGES);
nums[2].click();
check('jump back to page 3 shows 5', visible().length === 5);
check('page 3 first row is 11th overall', visible()[0] === rows[10]);
document.querySelector('[data-github-next]').click();
check('next arrow to page 4', document.querySelector('[data-github-page-label]').textContent === 'page 4 of ' + PAGES);
document.querySelector('[data-github-prev]').click();
check('prev arrow back to page 3', document.querySelector('[data-github-page-label]').textContent === 'page 3 of ' + PAGES);

// easter egg: stub hosted selector, run theme-selector with gate
window.CasuThemes = { mount: () => ({ destroy() {} }) };
const script = document.createElement('script');
script.dataset.host = 'hub'; script.dataset.defaultTheme = 'hub';
script.dataset.gate = 'pet'; script.dataset.pokes = '7';
script.textContent = selectorJs;
document.body.appendChild(script);
document.dispatchEvent(new window.Event('DOMContentLoaded'));

const pet = document.querySelector('.casu-pet');
check('pet exists', !!pet);
const petStyle = window.getComputedStyle(pet);
check('pet hit area 56x56 centered on sysmark at 2,2 (dec 16 phone taps)',
  petStyle.width === '56px' && petStyle.height === '56px' &&
  petStyle.top === '2px' && petStyle.left === '2px',
  [petStyle.width, petStyle.height, petStyle.top, petStyle.left].join(' '));
const btn = document.getElementById('themeToggle');
check('theme button hidden before pokes', btn.hidden === true);
for (let i = 0; i < 3; i++) pet.click();
const heroPet = document.getElementById('hero-pet');
check('hero pet exists', !!heroPet);
check('hero pet ascii-rainbow texture', heroPet.dataset.texture === 'ascii-rainbow');
// oz dec 16 20:07: full printable ascii set in the texture.
// ramp/glyph constants must be exactly 0x20..0x7e, no dupes,
// density-ordered (space = void first, densest last).
const printable = Array.from({ length: 95 }, (_, i) => String.fromCharCode(0x20 + i)).sort().join('');
function glyphSet(name, src, re) {
  const m = src.match(re);
  check(name + ' constant present', !!m);
  if (!m) return;
  const set = JSON.parse('"' + m[1] + '"');
  check(name + ' is exactly 95 printable ascii, no dupes',
    set.length === 95 && [...set].sort().join('') === printable,
    'len=' + set.length);
  check(name + ' density-ordered: space first', set[0] === ' ');
}
const petJs = fs.readFileSync(path.join(here, 'assets', 'shared', 'js', 'pet.js'), 'utf8');
glyphSet('hero FULL', petJs, /var FULL = "((?:[^"\\]|\\.)*)";/);
check('hero pet mounts shared module', shell.includes('data-casu-pet') && shell.includes('/assets/shared/js/pet.js'));
check('pet toy + guide hooks in module', petJs.includes("toy: 'tape-reel'") && petJs.includes('setState'));
glyphSet('mini glyphs', selectorJs, /var glyphs = "((?:[^"\\]|\\.)*)";/);
for (let i = 0; i < 3; i++) heroPet.click();
check('still hidden at 6 pooled pokes (3 mini + 3 hero)', btn.hidden === true);
heroPet.click();
check('revealed at 7 pooled pokes', btn.hidden === false);
const panel = document.querySelector('.casu-theme-panel');
check('panel opened at 7 pokes', !!panel && panel.hidden === false);

check('recursion window mini tacitus is the mini pet (oz dec 17)',
  shell.includes('id="rec-pet"') && shell.includes('data-casu-pet'));
check('rec-pet pokes pool into unlock', selectorJs.includes("getElementById('rec-pet')"));
check('unlock persists localStorage (oz dec 17)',
  selectorJs.includes("localStorage.setItem('casu-theme-unlocked', '1')") &&
  selectorJs.includes("localStorage.getItem('casu-theme-unlocked')") &&
  selectorJs.includes('re-lock'));
check('hero pet uncapped dt-scaled (oz dec 17)',
  !petJs.includes('now - last >= 33') && petJs.includes('draw(units)'));
check('gaze cursor-default toy-while-moving (oz dec 17)',
  petJs.includes("gazeTarget = 'cursor'") && petJs.includes("gazeTarget = 'toy'"));

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
