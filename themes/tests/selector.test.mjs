// selector.test.mjs — contract + component tests.
//
// drives the real generated component (catalogue injected from the
// real definitions) inside jsdom on a casuconsulto.click origin, so
// cookie domain behavior is the real thing. the contract being
// pinned is CONTRACT.md: write only on Apply, unknown values fall
// back with the cookie untouched, locked font stored, legacy
// adoption, readonly exposes no action affordances.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  readFileSync, mkdtempSync, existsSync, rmSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { buildCatalogue, bootMap } from '../selector/catalogue.mjs';
import {
  renderSelectorJs, renderBootSnippet,
} from '../selector/generate.mjs';
import {
  loadDefinitions, buildVendored,
} from '../selector/build-vendored.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const catalogue = buildCatalogue(loadDefinitions(ROOT));
const selectorJs = renderSelectorJs(
  readFileSync(join(ROOT, 'selector', 'selector.js'), 'utf8'),
  catalogue);
const bootJs = renderBootSnippet(
  readFileSync(join(ROOT, 'selector', 'boot.js'), 'utf8'),
  catalogue);

const DASH = {
  host: 'dashboard',
  defaultTheme: 'hub',
  fonts: catalogue.fonts,
};

function cookieValue(state) {
  return 'casu-theme=' +
    encodeURIComponent(JSON.stringify(state)) +
    '; Domain=.casuconsulto.click; Path=/';
}

function makePage({ cookie, legacy, casuLegacy, url } = {}) {
  const dom = new JSDOM(
    '<!doctype html><html><head></head><body>' +
    '<div id="sel"></div><div id="sel2"></div></body></html>',
    {
      url: url || 'https://dashboard.casuconsulto.click/',
      runScripts: 'dangerously',
    });
  const { window } = dom;
  if (cookie) window.document.cookie = cookieValue(cookie);
  if (legacy) {
    window.localStorage.setItem(
      'muse-dash-prefs', JSON.stringify(legacy));
  }
  if (casuLegacy) {
    window.localStorage.setItem('casuconsulto-theme', casuLegacy);
  }
  const script = window.document.createElement('script');
  script.textContent = selectorJs;
  window.document.body.appendChild(script);
  return { dom, window, document: window.document };
}

function readState(document) {
  const part = document.cookie.split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith('casu-theme='));
  if (!part) return null;
  return JSON.parse(decodeURIComponent(part.slice('casu-theme='.length)));
}

function card(document, themeId) {
  return document.querySelector(
    `.casu-card[data-theme-id="${themeId}"]`);
}

function click(window, node) {
  node.dispatchEvent(new window.MouseEvent('click',
    { bubbles: true }));
}

// ---- catalogue ---------------------------------------------------

test('catalogue: 24 themes, canonical order, fonts union', () => {
  assert.equal(catalogue.themes.length, 24);
  assert.equal(catalogue.themes[0].id, 'hub');
  assert.equal(catalogue.themes.at(-1).id, 'sunvox');
  // dec 13 material pilot + batch: all ten trackist themes are
  // central definitions now (lsdj/nanoloop pilot, the other eight
  // in the batch), origin trackist, single default palette each,
  // ids identical to trackist's own so the cookie needs no
  // translation table. trackist order after nanoloop.
  assert.deepEqual(catalogue.themes.slice(-10).map((t) => t.id), [
    'lsdj', 'nanoloop', 'renoise', 'fasttracker2', 'impulse',
    'protracker', 'milky', 'famitracker', 'deflemask', 'sunvox',
  ]);
  for (const id of ['lsdj', 'nanoloop', 'renoise', 'fasttracker2',
                    'impulse', 'protracker', 'milky', 'famitracker',
                    'deflemask', 'sunvox']) {
    const t = catalogue.themes.find((x) => x.id === id);
    assert.equal(t.origin, 'trackist', id);
    assert.equal(t.palettes.length, 0, id);
    assert.equal(t.defaultPalette, null, id);
  }
  assert.equal(catalogue.themes.find((t) => t.id === 'lsdj').font,
    'heavydata');
  assert.equal(catalogue.version, 1);
  assert.ok(catalogue.fonts.includes('gohu'));
  assert.ok(catalogue.fonts.includes('bigblueterm'));
  const terminal = catalogue.themes.find((t) => t.id === 'terminal');
  assert.equal(terminal.palettes.length, 34);
  assert.equal(terminal.origin, 'dashboard');
  const playa = catalogue.themes.find((t) => t.id === 'playa');
  assert.equal(playa.origin, 'la.playa');
  assert.equal(playa.defaultPalette, null);
});

test('bootMap: compact per-theme resolution data', () => {
  const map = bootMap(catalogue);
  assert.equal(map.playa.font, 'gohu');
  assert.deepEqual(map.playa.palettes, []);
  assert.equal(map.terminal.palettes.length, 34);
  assert.ok(map.terminal.defaultPalette);
});

// ---- grouping + filter -------------------------------------------

test('origin groups: host first, others first-appearance', () => {
  const { window, document } = makePage();
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  const titles = [...document.querySelectorAll('.casu-group-title')]
    .map((n) => n.textContent);
  assert.equal(titles[0], 'dashboard');
  assert.ok(titles.includes('la.playa'));
  assert.ok(titles.indexOf('la.playa') > 0);
});

test('origin groups: la.playa host puts playa first', () => {
  const { window, document } = makePage({
    url: 'https://tunes.casuconsulto.click/',
  });
  window.CasuThemes.mount(document.getElementById('sel'), {
    host: 'la.playa', defaultTheme: 'playa',
    fonts: catalogue.fonts,
  });
  const titles = [...document.querySelectorAll('.casu-group-title')]
    .map((n) => n.textContent);
  assert.equal(titles[0], 'la.playa');
});

test('filter searches id/name/desc/origin, empty groups hide', () => {
  const { window, document } = makePage();
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  const input = document.querySelector('.casu-filter');
  assert.equal(input.getAttribute('autocomplete'), null,
    'never autocomplete="off"');
  input.value = 'playa';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  const titles = [...document.querySelectorAll('.casu-group-title')]
    .map((n) => n.textContent);
  assert.deepEqual(titles.filter((t) => t === 'dashboard'), []);
  assert.ok(card(document, 'playa'));
  assert.equal(card(document, 'hub'), null);
});

// ---- preview / apply / cancel ------------------------------------

test('preview applies live, writes nothing; cancel reverts', () => {
  const { window, document } = makePage();
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  assert.equal(document.documentElement.dataset.theme, 'hub');
  click(window, card(document, 'vhs'));
  assert.equal(document.documentElement.dataset.theme, 'vhs',
    'preview is live');
  assert.equal(readState(document), null,
    'preview must not write the cookie');
  click(window, document.querySelector('.casu-cancel'));
  assert.equal(document.documentElement.dataset.theme, 'hub');
  assert.equal(readState(document), null);
});

test('apply writes the cookie, cross-subdomain scoped', () => {
  const { window, document } = makePage();
  let applied = null;
  window.CasuThemes.mount(document.getElementById('sel'), {
    ...DASH, onApply: (s) => { applied = s; },
  });
  click(window, card(document, 'playa'));
  click(window, document.querySelector('.casu-apply'));
  const state = readState(document);
  assert.equal(state.v, 1);
  assert.equal(state.theme, 'playa');
  assert.equal(state.random, false);
  assert.equal(applied.theme, 'playa');
  assert.equal(document.documentElement.dataset.theme, 'playa');
});

test('visiting writes nothing; apply disabled when untouched', () => {
  const { window, document } = makePage();
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  assert.equal(readState(document), null);
  assert.equal(
    document.querySelector('.casu-apply').disabled, true);
});

// ---- random ------------------------------------------------------

test('random: roll stored with flag, shuffle excludes last roll', () => {
  const { window, document } = makePage();
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  click(window, document.querySelector('.casu-random'));
  const first = document.documentElement.dataset.theme;
  assert.ok(first && first !== 'hub' || first === 'hub');
  for (let i = 0; i < 25; i++) {
    const before = document.documentElement.dataset.theme;
    click(window, document.querySelector('.casu-shuffle'));
    const after = document.documentElement.dataset.theme;
    assert.notEqual(after, before,
      'shuffle must exclude the current roll');
  }
  click(window, document.querySelector('.casu-apply'));
  const state = readState(document);
  assert.equal(state.random, true);
  assert.equal(state.theme,
    document.documentElement.dataset.theme);
  // picking a specific theme clears random mode
  click(window, card(document, 'hub'));
  click(window, document.querySelector('.casu-apply'));
  assert.equal(readState(document).random, false);
});

test('shuffle from a concrete pick stays concrete (reference)', () => {
  const { window, document } = makePage();
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  click(window, card(document, 'hub'));
  click(window, document.querySelector('.casu-apply'));
  assert.equal(readState(document).random, false);
  for (let i = 0; i < 10; i++) {
    const before = document.documentElement.dataset.theme;
    click(window, document.querySelector('.casu-shuffle'));
    assert.notEqual(document.documentElement.dataset.theme, before,
      'shuffle must exclude the current theme');
  }
  click(window, document.querySelector('.casu-apply'));
  const state = readState(document);
  assert.equal(state.random, false,
    'shuffle must not enter random mode');
  assert.equal(state.theme, document.documentElement.dataset.theme);
});

// ---- palettes ----------------------------------------------------

test('palette picker: preview, apply persists per-theme map', () => {
  const { window, document } = makePage();
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  click(window, card(document, 'terminal'));
  const palettes = document.querySelectorAll('.casu-palette');
  assert.equal(palettes.length, 34);
  const target = [...palettes].find(
    (p) => p.dataset.paletteId !==
      document.documentElement.dataset.palette);
  click(window, target);
  assert.equal(document.documentElement.dataset.palette,
    target.dataset.paletteId);
  click(window, document.querySelector('.casu-apply'));
  const state = readState(document);
  assert.equal(state.palettes.terminal, target.dataset.paletteId);
  // switching away and back restores the palette
  click(window, card(document, 'hub'));
  assert.equal(document.documentElement.dataset.palette,
    undefined);
  click(window, card(document, 'terminal'));
  assert.equal(document.documentElement.dataset.palette,
    target.dataset.paletteId);
});

// ---- font + lock -------------------------------------------------

test('font follows theme when unlocked', () => {
  const { window, document } = makePage();
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  click(window, card(document, 'bbs'));
  assert.equal(document.documentElement.dataset.font,
    'bigblueterm');
});

test('locked font is stored and survives theme change', () => {
  const { window, document } = makePage();
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  const select = document.querySelector('.casu-font-select');
  select.value = 'mononoki';
  select.dispatchEvent(new window.Event('change',
    { bubbles: true }));
  const lock = document.querySelector('.casu-font-lock input');
  lock.checked = true;
  lock.dispatchEvent(new window.Event('change', { bubbles: true }));
  click(window, document.querySelector('.casu-apply'));
  const state = readState(document);
  assert.equal(state.font, 'mononoki');
  assert.equal(state.fontLock, true);
  click(window, card(document, 'bbs'));
  assert.equal(document.documentElement.dataset.font, 'mononoki',
    'locked font applies regardless of theme');
});

test('unlocked manual font pick is not written to cookie', () => {
  const { window, document } = makePage();
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  const select = document.querySelector('.casu-font-select');
  select.value = 'mononoki';
  select.dispatchEvent(new window.Event('change',
    { bubbles: true }));
  assert.equal(document.documentElement.dataset.font, 'mononoki',
    'manual pick previews');
  click(window, document.querySelector('.casu-apply'));
  const state = readState(document);
  assert.equal(state.font, null);
  assert.equal(state.fontLock, false);
  // ...but sticks locally until theme change
  assert.equal(document.documentElement.dataset.font, 'mononoki');
  click(window, card(document, 'bbs'));
  assert.equal(document.documentElement.dataset.font,
    'bigblueterm');
});

test('locking captures the currently effective font', () => {
  const { window, document } = makePage();
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  click(window, card(document, 'terminal')); // preferred mononoki
  const lock = document.querySelector('.casu-font-lock input');
  lock.checked = true;
  lock.dispatchEvent(new window.Event('change', { bubbles: true }));
  click(window, document.querySelector('.casu-apply'));
  const state = readState(document);
  assert.equal(state.font, 'mononoki');
  assert.equal(state.fontLock, true);
});

// ---- unknown values fall back, cookie untouched ------------------

test('unknown theme: default renders, cookie preserved', () => {
  const cookie = {
    v: 1, theme: 'not-a-theme', random: false, palettes: {},
    font: 'heavydata', fontLock: true,
  };
  const { window, document } = makePage({ cookie });
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  assert.equal(document.documentElement.dataset.theme, 'hub',
    'falls back to project default');
  assert.deepEqual(readState(document), cookie,
    'mount must not overwrite the foreign pick');
  assert.equal(
    document.querySelector('.casu-apply').disabled, true,
    'no accidental overwrite via untouched Apply');
});

test('locked font not vendored here: theme font, cookie kept', () => {
  const cookie = {
    v: 1, theme: 'playa', random: false, palettes: {},
    font: 'not-vendored', fontLock: true,
  };
  const { window, document } = makePage({ cookie });
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  assert.equal(document.documentElement.dataset.theme, 'playa');
  assert.equal(document.documentElement.dataset.font, 'gohu');
  assert.deepEqual(readState(document), cookie);
});

test('unknown contract version: ignored, never overwritten', () => {
  const cookie = { v: 99, theme: 'vhs', random: false,
    palettes: {}, font: null, fontLock: false };
  const { window, document } = makePage({ cookie });
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  assert.equal(document.documentElement.dataset.theme, 'hub');
  assert.equal(readState(document).v, 99);
});

// ---- readonly ----------------------------------------------------

test('readonly: renders current pick, zero action affordances', () => {
  const cookie = {
    v: 1, theme: 'terminal', random: false,
    palettes: { terminal: 'solarized-dark' },
    font: null, fontLock: false,
  };
  const { window, document } = makePage({ cookie });
  window.CasuThemes.mount(document.getElementById('sel'), {
    ...DASH, readonly: true,
  });
  const root = document.getElementById('sel');
  assert.equal(root.querySelectorAll('button').length, 0);
  assert.equal(root.querySelectorAll('input').length, 0);
  assert.equal(root.querySelectorAll('select').length, 0);
  assert.ok(card(document, 'terminal')
    .classList.contains('casu-selected'));
  assert.equal(document.documentElement.dataset.theme, 'terminal');
});

// ---- migration ---------------------------------------------------

test('migration: legacy prefs adopted into cookie on mount', () => {
  const { window, document } = makePage({
    legacy: {
      theme: 'terminal', palette: 'solarized-dark',
      font: 'mononoki', fontOverride: true,
      layout: { sections: ['a'] },
    },
  });
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  const state = readState(document);
  assert.equal(state.theme, 'terminal');
  assert.equal(state.palettes.terminal, 'solarized-dark');
  assert.equal(state.font, 'mononoki');
  assert.equal(state.fontLock, true);
  assert.equal(document.documentElement.dataset.theme, 'terminal');
  // layout state is not the contract's business; untouched
  const legacy = JSON.parse(
    window.localStorage.getItem('muse-dash-prefs'));
  assert.deepEqual(legacy.layout, { sections: ['a'] });
});

test('migration: legacy random adopts as random + fresh roll', () => {
  const { window, document } = makePage({
    legacy: { theme: 'random', fontOverride: false },
  });
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  const state = readState(document);
  assert.equal(state.random, true);
  assert.ok(catalogue.themes.some((t) => t.id === state.theme));
});

test('migration: cookie wins over legacy', () => {
  const cookie = {
    v: 1, theme: 'playa', random: false, palettes: {},
    font: null, fontLock: false,
  };
  const { window, document } = makePage({
    cookie, legacy: { theme: 'vhs' },
  });
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  assert.equal(document.documentElement.dataset.theme, 'playa');
  assert.deepEqual(readState(document), cookie);
});

test('migration: casuconsulto-theme light adopts as paper', () => {
  const { window, document } = makePage({
    casuLegacy: 'light',
    url: 'https://glitch.casuconsulto.click/',
  });
  window.CasuThemes.mount(document.getElementById('sel'), {
    host: 'gigglebitch', defaultTheme: 'hub',
    fonts: catalogue.fonts,
  });
  assert.equal(readState(document).theme, 'paper');
  assert.equal(document.documentElement.dataset.theme, 'paper');
});

test('migration: casuconsulto-theme dark adopts as hub', () => {
  const { window, document } = makePage({
    casuLegacy: 'dark',
    url: 'https://glitch.casuconsulto.click/',
  });
  window.CasuThemes.mount(document.getElementById('sel'), {
    host: 'gigglebitch', defaultTheme: 'hub',
    fonts: catalogue.fonts,
  });
  assert.equal(readState(document).theme, 'hub');
});

test('migration: cookie wins over casuconsulto-theme', () => {
  const cookie = {
    v: 1, theme: 'vhs', random: false, palettes: {},
    font: null, fontLock: false,
  };
  const { window, document } = makePage({
    cookie, casuLegacy: 'light',
    url: 'https://glitch.casuconsulto.click/',
  });
  window.CasuThemes.mount(document.getElementById('sel'), {
    host: 'gigglebitch', defaultTheme: 'hub',
    fonts: catalogue.fonts,
  });
  assert.equal(document.documentElement.dataset.theme, 'vhs');
  assert.deepEqual(readState(document), cookie);
});

test('migration: unknown-version cookie is never overwritten', () => {
  const { window, document } = makePage({
    casuLegacy: 'light',
    url: 'https://glitch.casuconsulto.click/',
  });
  document.cookie = 'casu-theme=' + encodeURIComponent(
    JSON.stringify({ v: 99, theme: 'vhs' })) +
    '; Domain=.casuconsulto.click; Path=/';
  window.CasuThemes.mount(document.getElementById('sel'), {
    host: 'gigglebitch', defaultTheme: 'hub',
    fonts: catalogue.fonts,
  });
  assert.equal(readState(document).v, 99);
  assert.equal(document.documentElement.dataset.theme, 'hub');
});

// ---- boot snippet ------------------------------------------------

function makeBootPage({ cookie, legacy, casuLegacy, attrs }) {
  const dom = new JSDOM(
    '<!doctype html><html><head></head><body></body></html>',
    {
      url: 'https://dashboard.casuconsulto.click/',
      runScripts: 'dangerously',
    });
  const { window } = dom;
  if (cookie) window.document.cookie = cookieValue(cookie);
  if (legacy) {
    window.localStorage.setItem(
      'muse-dash-prefs', JSON.stringify(legacy));
  }
  if (casuLegacy) {
    window.localStorage.setItem('casuconsulto-theme', casuLegacy);
  }
  const script = window.document.createElement('script');
  for (const [k, v] of Object.entries(attrs || {})) {
    script.dataset[k] = v;
  }
  script.textContent = bootJs;
  window.document.head.appendChild(script);
  return window.document;
}

test('boot: applies cookie state pre-paint, writes nothing', () => {
  const document = makeBootPage({
    cookie: {
      v: 1, theme: 'terminal', random: false,
      palettes: { terminal: 'solarized-dark' },
      font: 'gohu', fontLock: true,
    },
    attrs: { host: 'dashboard', defaultTheme: 'hub' },
  });
  assert.equal(document.documentElement.dataset.theme, 'terminal');
  assert.equal(document.documentElement.dataset.palette,
    'solarized-dark');
  assert.equal(document.documentElement.dataset.font, 'gohu');
});

test('boot: unknown theme falls back to default', () => {
  const document = makeBootPage({
    cookie: {
      v: 1, theme: 'not-a-theme', random: false, palettes: {},
      font: null, fontLock: false,
    },
    attrs: { host: 'dashboard', defaultTheme: 'hub' },
  });
  assert.equal(document.documentElement.dataset.theme, 'hub');
});

test('boot: legacy pick applied for paint, cookie not written', () => {
  const document = makeBootPage({
    legacy: { theme: 'vhs', fontOverride: false },
    attrs: { host: 'dashboard', defaultTheme: 'hub' },
  });
  assert.equal(document.documentElement.dataset.theme, 'vhs');
  assert.equal(readState(document), null);
});

test('boot: casuconsulto-theme light paints paper, no write', () => {
  const document = makeBootPage({
    casuLegacy: 'light',
    attrs: { host: 'gigglebitch', defaultTheme: 'hub' },
  });
  assert.equal(document.documentElement.dataset.theme, 'paper');
  assert.equal(readState(document), null);
});

test('boot: casuconsulto-theme dark paints hub', () => {
  const document = makeBootPage({
    casuLegacy: 'dark',
    attrs: { host: 'gigglebitch', defaultTheme: 'hub' },
  });
  assert.equal(document.documentElement.dataset.theme, 'hub');
});

test('boot: no cookie, no legacy -> default + theme font', () => {
  const document = makeBootPage({
    attrs: { host: 'dashboard', defaultTheme: 'hub' },
  });
  assert.equal(document.documentElement.dataset.theme, 'hub');
  assert.equal(document.documentElement.dataset.font, 'gohu');
});

test('boot: snippet body has no literal closing script tag', () => {
  // a literal one in the header comment terminated the script
  // element when pasted inline (dashboard adoption, Dec 11, 2026).
  assert.ok(!bootJs.includes('</' + 'script>'));
});

test('boot: legacy random paints a roll, adoption keeps it', () => {
  const document = makeBootPage({
    legacy: { theme: 'random', fontOverride: false },
    attrs: {
      host: 'dashboard', defaultTheme: 'hub',
      themes: 'vhs,paper',
    },
  });
  const painted = document.documentElement.dataset.theme;
  assert.ok(['vhs', 'paper'].includes(painted),
    'legacy random must paint a roll, got ' + painted);
  assert.equal(readState(document), null, 'boot never writes');
  // component adoption takes the painted roll, no switch on mount
  const { window } = document.defaultView
    ? { window: document.defaultView } : {};
  const sel = document.createElement('div');
  document.body.appendChild(sel);
  window.eval(selectorJs);
  window.CasuThemes.mount(sel, {
    host: 'dashboard', defaultTheme: 'hub',
    themes: ['vhs', 'paper'], fonts: catalogue.fonts,
  });
  const state = readState(document);
  assert.equal(state.random, true);
  assert.equal(state.theme, painted,
    'adoption must keep the boot-painted roll');
  assert.equal(document.documentElement.dataset.theme, painted);
});

// ---- vendored build ----------------------------------------------

test('vendored build emits the four static files', () => {
  const out = mkdtempSync(join(ROOT, '.test-vendored-'));
  const { catalogue: built, files } = buildVendored(out, {
    host: 'dashboard', defaultTheme: 'hub',
  }, ROOT);
  assert.equal(built.themes.length, 24);
  for (const f of ['selector.js', 'selector.css',
    'catalogue.json', 'boot-snippet.html']) {
    assert.ok(files.includes(f) && existsSync(join(out, f)), f);
  }
  const js = readFileSync(join(out, 'selector.js'), 'utf8');
  assert.ok(js.includes('"playa"'));
  assert.ok(!js.includes('/*__CATALOGUE__*/'));
  const boot = readFileSync(join(out, 'boot-snippet.html'), 'utf8');
  assert.ok(boot.includes('data-host="dashboard"'));
  assert.ok(!boot.includes('/*__BOOT_MAP__*/'));
  rmSync(out, { recursive: true, force: true });
});

// ---- current vs previewing labels + badge layout + cancel close --
// dec 13, 2026 cloud-browser visual pass: the CURRENT badge moved
// onto the un-applied previewed theme, truncated card names, and
// Cancel left modal mounts open.

function badgeText(document, themeId) {
  const c = card(document, themeId);
  return c ? [...c.querySelectorAll('.casu-card-check')]
    .map((n) => n.textContent) : null;
}

test('previewing: current stays on committed, draft is previewing', () => {
  const { window, document } = makePage();
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  assert.deepEqual(badgeText(document, 'hub'), ['current']);
  click(window, card(document, 'vhs'));
  assert.deepEqual(badgeText(document, 'hub'), ['current'],
    'current badge must not move onto the preview');
  assert.deepEqual(badgeText(document, 'vhs'), ['previewing']);
  assert.equal(card(document, 'vhs').dataset.state, 'previewing');
  const note = document.querySelector('.casu-preview-note');
  assert.ok(note, 'preview note present');
  assert.match(note.textContent,
    /previewing VHS — cancel returns to Hub/);
  // apply commits: vhs becomes current, previewing label + note go
  click(window, document.querySelector('.casu-apply'));
  assert.deepEqual(badgeText(document, 'vhs'), ['current']);
  assert.deepEqual(badgeText(document, 'hub'), []);
  assert.equal(document.querySelector('.casu-preview-note'), null);
});

test('previewing: cancel restores current label, note removed', () => {
  const { window, document } = makePage();
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  click(window, card(document, 'synthwave'));
  assert.deepEqual(badgeText(document, 'synthwave'), ['previewing']);
  click(window, document.querySelector('.casu-cancel'));
  assert.deepEqual(badgeText(document, 'hub'), ['current']);
  assert.deepEqual(badgeText(document, 'synthwave'), []);
  assert.equal(document.querySelector('.casu-preview-note'), null);
});

test('previewing: random draft is previewing, committed stays current', () => {
  const { window, document } = makePage();
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  click(window, document.querySelector('.casu-random'));
  const random = document.querySelector('.casu-random');
  assert.match(random.dataset.state || '', /previewing/);
  assert.deepEqual(badgeText(document, 'hub'), ['current']);
  assert.match(
    document.querySelector('.casu-preview-note').textContent,
    /previewing random \(.+\) — cancel returns to Hub/);
});

test('previewing: committed random keeps current, concrete preview labeled', () => {
  const cookie = {
    v: 1, theme: 'vhs', random: true, palettes: {},
    font: null, fontLock: false,
  };
  const { window, document } = makePage({ cookie });
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  assert.match(
    document.querySelector('.casu-random').dataset.state || '',
    /current/);
  assert.equal(document.querySelector('.casu-preview-note'), null,
    'no preview on mount');
  click(window, card(document, 'hub'));
  assert.deepEqual(badgeText(document, 'hub'), ['previewing']);
  assert.match(
    document.querySelector('.casu-random').dataset.state || '',
    /current/);
  assert.match(
    document.querySelector('.casu-preview-note').textContent,
    /cancel returns to random \(VHS\)/);
});

test('badge layout: badges in card body flow, css never truncates name', () => {
  const { window, document } = makePage();
  window.CasuThemes.mount(document.getElementById('sel'), DASH);
  const hub = card(document, 'hub');
  const badge = hub.querySelector('.casu-card-check');
  assert.ok(badge);
  assert.equal(badge.closest('.casu-card-body'),
    hub.querySelector('.casu-card-body'),
    'badge must live inside the body, not as a flex sibling');
  assert.notEqual(badge.parentElement, hub);
  const css = readFileSync(
    join(ROOT, 'selector', 'selector.css'), 'utf8');
  const checkRule = css.match(/\.casu-card-check \{([^}]*)\}/)[1];
  assert.ok(!checkRule.includes('margin-left: auto'),
    'badge must not steal card text width');
  const nameRule = css.match(/\.casu-card-name \{([^}]*)\}/)[1];
  assert.ok(!nameRule.includes('nowrap') &&
    !nameRule.includes('ellipsis'),
    'theme names wrap, never truncate');
  assert.ok(css.includes('@media (max-width: 480px)'),
    'phone-width layout present');
});

test('cancel: footer cancel fires onCancel after reverting', () => {
  const { window, document } = makePage();
  let cancels = 0;
  let themeAtCancel = null;
  window.CasuThemes.mount(document.getElementById('sel'), {
    ...DASH,
    onCancel: () => {
      cancels += 1;
      themeAtCancel = document.documentElement.dataset.theme;
    },
  });
  click(window, card(document, 'vhs'));
  click(window, document.querySelector('.casu-cancel'));
  assert.equal(cancels, 1, 'modal mounts close via onCancel');
  assert.equal(themeAtCancel, 'hub',
    'revert happens before onCancel fires');
  assert.equal(document.documentElement.dataset.theme, 'hub');
});

test('cancel: destroy-triggered revert does not fire onCancel', () => {
  const { window, document } = makePage();
  let cancels = 0;
  const handle = window.CasuThemes.mount(
    document.getElementById('sel'),
    { ...DASH, onCancel: () => { cancels += 1; } });
  click(window, card(document, 'vhs'));
  handle.destroy();
  assert.equal(document.documentElement.dataset.theme, 'hub',
    'destroy still reverts a dirty draft');
  assert.equal(cancels, 0,
    'onCancel is footer-Cancel only, no close recursion');
});

test('readonly: current badge on committed pick, no previewing', () => {
  const cookie = {
    v: 1, theme: 'terminal', random: false,
    palettes: {}, font: null, fontLock: false,
  };
  const { window, document } = makePage({ cookie });
  window.CasuThemes.mount(document.getElementById('sel'), {
    ...DASH, readonly: true,
  });
  assert.deepEqual(badgeText(document, 'terminal'), ['current']);
  assert.equal(
    document.querySelector('.casu-card-previewing'), null);
});
