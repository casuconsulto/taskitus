// trackist appearance — theme / palette / font.
// copied model: hardchats app.js (data-theme / data-palette / data-font
// on <html>, localStorage persistence, palette picker only for themes
// that have palettes, font follows the theme).
//
// theme = a whole look (a reskin — chrome, borders, textures in
// style.css, colors in themes.css). palette = the color scheme inside
// it, drawn from ONE shared library (tools/palettes.json, 34 palettes)
// for every theme except hub — hub has none, its palette IS the site
// language. the font follows the theme: each theme has a preferred
// font, and picking a theme switches to it; a manual font pick after
// that sticks until the next theme change. palette choice persists
// PER THEME (trackistPalettes is a {theme: palette} map), so switching
// themes and back restores the palette you had on each.
//
// fonts: the 20 named nerd fonts + system (added dec 16 2026
// fonts-everywhere for uniformity with the other flagships).
// Symbols Nerd Font is fallback-only in
// fonts.css: it is @font-face'd and sits behind every font in the
// stacks, but there is deliberately no way to select it here.
//
// cookie convergence (dec 13, 2026): trackist keeps its bespoke
// selector + 11 deep themes, but honors the shared casu-theme
// cookie contract (CONTRACT.md in ozmos343/themes). on load: a v1
// cookie naming one of trackist's 11 (hub is the shared id) wins;
// a cookie naming a theme trackist doesn't offer (paper, playa…)
// falls back to renoise and the cookie is left untouched, so the
// global pick survives the trip; a locked cookie font applies if
// vendored here (trackist has no 'system' slug — that falls back
// to the theme's preferred font, cookie preserved). with no
// cookie, the legacy trackist* keys are adopted into the cookie
// once (a stored font differing from the theme's preferred was a
// manual pick, so it transcribes as locked — same as the player /
// hardchats shims). explicit theme/palette picks write the cookie
// merged over the existing state (other themes' palettes and a
// locked font are never clobbered; picking a theme clears random
// mode). a manual font pick while unlocked stays local, per
// contract; checking "keep this font across themes" locks it into
// the cookie. there is no preview state here — a select change is
// the commit — so nothing writes before an explicit pick. a
// cookie with a contract version we don't understand is never
// overwritten. the legacy keys keep being mirrored on explicit
// picks as a local fallback; visiting writes nothing.

const THEME_KEY = 'trackistTheme';
const FONT_KEY = 'trackistFont';
const PALETTES_KEY = 'trackistPalettes';

export const THEMES = [
  { slug: 'renoise', label: 'Renoise', font: 'gohu' },
  { slug: 'fasttracker2', label: 'FastTracker II', font: 'proggyclean' },
  { slug: 'impulse', label: 'Impulse Tracker', font: '3270' },
  { slug: 'protracker', label: 'ProTracker', font: 'bigblueterm' },
  { slug: 'milky', label: 'MilkyTracker / OpenMPT', font: 'mononoki' },
  { slug: 'lsdj', label: 'LSDJ', font: 'heavydata' },
  { slug: 'famitracker', label: 'FamiTracker', font: 'departuremono' },
  { slug: 'deflemask', label: 'DefleMask', font: 'hack' },
  { slug: 'sunvox', label: 'SunVox', font: 'monoid' },
  { slug: 'nanoloop', label: 'Nanoloop', font: 'gohu' },
  { slug: 'hub', label: 'Hub', font: 'gohu' },
];
// theme -> preferred font, documented here and in THEMES above:
// renoise -> gohu (current look), fasttracker2 -> proggyclean (tiny
// DOS font), impulse -> 3270 (IBM terminal), protracker -> bigblueterm
// (chunky VGA), milky -> mononoki (modern tracker mono), lsdj ->
// heavydata (pixel chunk), famitracker -> departuremono (clean pixel),
// deflemask -> hack, sunvox -> monoid, nanoloop -> gohu (minimal),
// hub -> gohu (site default).
export const THEME_FONTS = Object.fromEntries(THEMES.map((t) => [t.slug, t.font]));
const THEME_DEFAULT_PALETTE = {
  renoise: 'renoise', fasttracker2: 'tango-dark', impulse: 'tomorrow-night',
  protracker: 'amiga', milky: 'one-dark', lsdj: 'gameboy', famitracker: 'nes',
  deflemask: 'night-owl', sunvox: 'oxocarbon', nanoloop: 'p4-white', hub: null,
};

export const FONTS = [
  { slug: 'gohu', label: 'GohuFont' },
  { slug: '3270', label: '3270' },
  { slug: 'bigblueterm', label: 'BigBlueTerm' },
  { slug: 'daddytimemono', label: 'DaddyTimeMono' },
  { slug: 'departuremono', label: 'DepartureMono' },
  { slug: 'fantasquesansm', label: 'FantasqueSansM' },
  { slug: 'hack', label: 'Hack' },
  { slug: 'heavydata', label: 'HeavyData' },
  { slug: 'hurmit', label: 'Hurmit' },
  { slug: 'iosevkatermslab', label: 'IosevkaTermSlab' },
  { slug: 'lekton', label: 'Lekton' },
  { slug: 'monofur', label: 'Monofur' },
  { slug: 'monoid', label: 'Monoid' },
  { slug: 'mononoki', label: 'Mononoki' },
  { slug: 'mplus', label: 'M+ Code' },
  { slug: 'opendyslexic', label: 'OpenDyslexic' },
  { slug: 'profont', label: 'ProFont' },
  { slug: 'proggyclean', label: 'ProggyClean' },
  { slug: 'shuretechmono', label: 'ShureTechMono' },
  { slug: 'terminess', label: 'Terminess' },
  { slug: 'system', label: 'System' },
];

// shared palette library — same slugs/labels/groups as
// tools/palettes.json. one list for every theme (except hub).
export const PALETTES = [
  { slug: 'renoise', label: 'Renoise', group: 'tracker' },
  { slug: 'p1-green', label: 'P1 Green', group: 'phosphor' },
  { slug: 'p3-amber', label: 'P3 Amber', group: 'phosphor' },
  { slug: 'p4-white', label: 'P4 White', group: 'phosphor' },
  { slug: 'solarized-dark', label: 'Solarized Dark', group: 'terminal' },
  { slug: 'solarized-light', label: 'Solarized Light', group: 'terminal' },
  { slug: 'dracula', label: 'Dracula', group: 'terminal' },
  { slug: 'monokai', label: 'Monokai', group: 'terminal' },
  { slug: 'nord', label: 'Nord', group: 'terminal' },
  { slug: 'gruvbox-dark', label: 'Gruvbox Dark', group: 'terminal' },
  { slug: 'gruvbox-light', label: 'Gruvbox Light', group: 'terminal' },
  { slug: 'tokyo-night', label: 'Tokyo Night', group: 'terminal' },
  { slug: 'catppuccin-mocha', label: 'Catppuccin Mocha', group: 'terminal' },
  { slug: 'catppuccin-macchiato', label: 'Catppuccin Macchiato', group: 'terminal' },
  { slug: 'catppuccin-latte', label: 'Catppuccin Latte', group: 'terminal' },
  { slug: 'one-dark', label: 'One Dark', group: 'terminal' },
  { slug: 'one-light', label: 'One Light', group: 'terminal' },
  { slug: 'night-owl', label: 'Night Owl', group: 'terminal' },
  { slug: 'ayu-dark', label: 'Ayu Dark', group: 'terminal' },
  { slug: 'everforest-dark', label: 'Everforest Dark', group: 'terminal' },
  { slug: 'everforest-light', label: 'Everforest Light', group: 'terminal' },
  { slug: 'kanagawa', label: 'Kanagawa', group: 'terminal' },
  { slug: 'rose-pine', label: 'Rose Pine', group: 'terminal' },
  { slug: 'afterglow', label: 'Afterglow', group: 'terminal' },
  { slug: 'argonaut', label: 'Argonaut', group: 'terminal' },
  { slug: 'atom', label: 'Atom', group: 'terminal' },
  { slug: 'ubuntu', label: 'Ubuntu', group: 'terminal' },
  { slug: 'tango-dark', label: 'Tango Dark', group: 'terminal' },
  { slug: 'tomorrow-night', label: 'Tomorrow Night', group: 'terminal' },
  { slug: 'oxocarbon', label: 'Oxocarbon', group: 'terminal' },
  { slug: 'c64', label: 'C64', group: 'hardware' },
  { slug: 'gameboy', label: 'Game Boy', group: 'hardware' },
  { slug: 'amiga', label: 'Amiga', group: 'hardware' },
  { slug: 'nes', label: 'NES', group: 'hardware' },
];

const isTheme = (slug) => THEMES.some((t) => t.slug === slug);
const isFont = (slug) => FONTS.some((f) => f.slug === slug);
const isPalette = (slug) => PALETTES.some((p) => p.slug === slug);

function storedTheme() {
  try { return localStorage.getItem(THEME_KEY); } catch { return null; }
}
function storedFont() {
  try { return localStorage.getItem(FONT_KEY); } catch { return null; }
}
function storedPalettes() {
  try { return JSON.parse(localStorage.getItem(PALETTES_KEY) || '{}'); } catch { return {}; }
}
function savePalettes(map) {
  try { localStorage.setItem(PALETTES_KEY, JSON.stringify(map)); } catch { /* no storage */ }
}

// ---- casu-theme cookie (contract v1) -------------------------------
// read: null = no cookie, 'unknown-version' = present but not v1
// (never overwritten), otherwise the parsed state.
function cookieState() {
  const parts = document.cookie ? document.cookie.split(';') : [];
  for (const part of parts) {
    const p = part.trim();
    if (p.startsWith('casu-theme=')) {
      try {
        const s = JSON.parse(decodeURIComponent(p.slice(11)));
        return (s && s.v === 1) ? s : 'unknown-version';
      } catch { return 'unknown-version'; }
    }
  }
  return null;
}
// merge-write: patch fields over the existing v1 state so palettes
// for other themes, a locked font, and random mode survive picks
// that don't concern them. no cookie yet: start from the current
// rendered theme. unknown-version cookie: write nothing.
function commitCookie(patch) {
  const existing = cookieState();
  if (existing === 'unknown-version') return false;
  const state = existing || {
    v: 1, theme: document.documentElement.dataset.theme || 'renoise',
    random: false, palettes: {}, font: null, fontLock: false,
  };
  const palettes = { ...(state.palettes || {}), ...(patch.palettes || {}) };
  const next = { ...state, ...patch, v: 1, palettes };
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = 'casu-theme=' +
    encodeURIComponent(JSON.stringify(next)) +
    '; Domain=.casuconsulto.click; Path=/; Max-Age=31536000; SameSite=Lax' +
    secure;
  return true;
}

// font lock: locked font applies across theme changes and travels
// in the cookie; unlocked manual picks stay local (contract).
let fontLocked = false;
let lockedFont = null;
function syncLockCheckbox() {
  const box = document.getElementById('fontLock');
  if (box) box.checked = fontLocked;
}
export function setFontLock(locked) {
  fontLocked = !!locked;
  if (fontLocked) {
    lockedFont = document.documentElement.dataset.font || 'gohu';
    commitCookie({ font: lockedFont, fontLock: true });
  } else {
    lockedFont = null;
    commitCookie({ font: null, fontLock: false });
  }
  syncLockCheckbox();
}

export function applyFont(name, persist = true) {
  if (name === null || name === undefined) return;
  const value = isFont(name) ? name : 'gohu';
  document.documentElement.dataset.font = value;
  const sel = document.getElementById('fontSelect');
  if (sel) sel.value = value;
  if (persist) {
    try { localStorage.setItem(FONT_KEY, value); } catch { /* no storage */ }
    // unlocked manual pick: local only, cookie font untouched.
    // locked: the pick is the locked font, write it merged.
    if (fontLocked) {
      lockedFont = value;
      commitCookie({ font: value, fontLock: true });
    }
  }
}

// palette resolution: cookie palette for this theme if valid,
// else legacy map, else the theme default (contract order).
function paletteFor(theme) {
  const cookie = cookieState();
  const fromCookie = cookie && cookie !== 'unknown-version' &&
    cookie.palettes ? cookie.palettes[theme] : null;
  if (isPalette(fromCookie)) return fromCookie;
  const legacy = storedPalettes()[theme];
  if (isPalette(legacy)) return legacy;
  return THEME_DEFAULT_PALETTE[theme];
}

export function applyPalette(name, persist = true) {
  const theme = document.documentElement.dataset.theme || 'renoise';
  const fallback = THEME_DEFAULT_PALETTE[theme];
  const value = isPalette(name) ? name : fallback;
  if (value) {
    document.documentElement.dataset.palette = value;
    if (persist) {
      const map = storedPalettes();
      map[theme] = value;
      savePalettes(map);
      commitCookie({ theme, random: false, palettes: { [theme]: value } });
    }
  } else {
    delete document.documentElement.dataset.palette;
  }
  const sel = document.getElementById('paletteSelect');
  if (sel) sel.value = value || '';
}

function buildSelect(sel, items, groups) {
  if (!sel) return;
  sel.textContent = '';
  const groupEls = {};
  for (const item of items) {
    const g = groups ? (item.group || '') : '';
    if (g && !groupEls[g]) {
      groupEls[g] = document.createElement('optgroup');
      groupEls[g].label = g;
      sel.appendChild(groupEls[g]);
    }
    const opt = document.createElement('option');
    opt.value = item.slug;
    opt.textContent = item.label;
    if (g) groupEls[g].appendChild(opt);
    else sel.appendChild(opt);
  }
}

// animation slots (dec 13 2026 batch): the theme-enter slot
// plays on load (boot equivalent — trackist has no boot
// snippet) and on pick, same contract as the hosted selector:
// html.theme-enter class + casu:theme-enter event, removed on
// animationend/timeout. stillness themes (milky/nanoloop
// select-only) state no enter name and play nothing. vars come
// from themes-material.css; the keyframes live in the vendored
// material.css. reduced-motion kills it in css.
let enterTimer = null;
function playThemeEnter(theme) {
  const root = document.documentElement;
  let name = '', duration = '';
  try {
    const cs = getComputedStyle(root);
    name = cs.getPropertyValue('--theme-anim-theme-enter-name').trim();
    duration = cs.getPropertyValue(
      '--theme-anim-theme-enter-duration').trim();
  } catch { /* no computed style (tests): stillness */ }
  root.classList.remove('theme-enter');
  if (!name || name === 'none') return;
  void root.offsetWidth; // restart the animation on re-pick
  root.classList.add('theme-enter');
  root.dataset.enterBoot = theme;
  try {
    document.dispatchEvent(new CustomEvent('casu:theme-enter',
      { detail: { theme } }));
  } catch { /* event is advisory */ }
  const ms = duration.endsWith('ms') ? parseFloat(duration)
    : duration.endsWith('s') ? parseFloat(duration) * 1000 : 0;
  const done = () => {
    if (root.dataset.enterBoot !== theme) return;
    delete root.dataset.enterBoot;
    root.classList.remove('theme-enter');
  };
  if (document.body) {
    document.body.addEventListener('animationend', function onEnd(e) {
      if (e.target === document.body) {
        document.body.removeEventListener('animationend', onEnd);
        done();
      }
    });
  }
  clearTimeout(enterTimer);
  enterTimer = setTimeout(done, (ms || 0) + 50);
}

export function applyTheme(name, persist = true) {
  const value = isTheme(name) ? name : 'renoise';
  document.documentElement.dataset.theme = value;
  playThemeEnter(value);
  const sel = document.getElementById('themeSelect');
  if (sel) sel.value = value;
  const row = document.getElementById('paletteRow');
  // hub has no palettes — its palette IS the site language. hide the
  // picker properly: display none via .theme-row[hidden], disabled
  // so it leaves the tab order, aria-hidden for assistive tech.
  if (row) {
    row.hidden = value === 'hub';
    row.setAttribute('aria-hidden', String(value === 'hub'));
  }
  const paletteSel = document.getElementById('paletteSelect');
  if (paletteSel) paletteSel.disabled = value === 'hub';
  // the font follows the theme unless locked: switch to this
  // theme's preferred font. a manual font pick afterwards persists
  // until the next theme change (unlocked) or across themes
  // (locked). a locked font trackist doesn't vendor (system)
  // falls back to the preferred font here, cookie preserved.
  if (fontLocked && isFont(lockedFont)) applyFont(lockedFont, false);
  else applyFont(THEME_FONTS[value], false);
  buildSelect(document.getElementById('paletteSelect'), PALETTES, true);
  applyPalette(paletteFor(value), false);
  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, value);
      localStorage.setItem(FONT_KEY,
        document.documentElement.dataset.font);
    } catch { /* no storage */ }
    const palette = document.documentElement.dataset.palette;
    commitCookie({
      theme: value, random: false,
      palettes: palette ? { [value]: palette } : {},
      font: fontLocked ? lockedFont : null,
      fontLock: fontLocked,
    });
  }
}

function init() {
  buildSelect(document.getElementById('themeSelect'), THEMES, false);
  buildSelect(document.getElementById('fontSelect'), FONTS, false);
  const themeSel = document.getElementById('themeSelect');
  const paletteSel = document.getElementById('paletteSelect');
  const fontSel = document.getElementById('fontSelect');
  const panel = document.getElementById('theme-panel');
  const toggle = document.getElementById('btn-appearance');
  if (toggle && panel) {
    toggle.addEventListener('click', () => {
      panel.hidden = !panel.hidden;
      toggle.setAttribute('aria-expanded', String(!panel.hidden));
    });
  }
  if (themeSel) themeSel.addEventListener('change', () => applyTheme(themeSel.value));
  if (paletteSel) paletteSel.addEventListener('change', () => applyPalette(paletteSel.value, true));
  if (fontSel) fontSel.addEventListener('change', () => applyFont(fontSel.value, true));
  const lockBox = document.getElementById('fontLock');
  if (lockBox) lockBox.addEventListener('change', () => setFontLock(lockBox.checked));
  restore();
  syncLockCheckbox();
}

// load-time resolution (contract): cookie wins; unknown cookie
// theme falls back to renoise with the cookie untouched; no cookie
// + legacy keys adopts them into the cookie once; no cookie + no
// legacy renders the default and writes nothing.
function restore() {
  const cookie = cookieState();
  if (cookie && cookie !== 'unknown-version') {
    fontLocked = !!cookie.fontLock;
    lockedFont = cookie.font || null;
    applyTheme(isTheme(cookie.theme) ? cookie.theme : 'renoise', false);
    return;
  }
  const legacyTheme = storedTheme();
  const legacyFont = storedFont();
  const legacyPalettes = storedPalettes();
  const hasLegacy = !!(legacyTheme || legacyFont ||
    Object.keys(legacyPalettes).length);
  if (cookie === 'unknown-version' || !hasLegacy) {
    // never overwrite a newer contract; fresh visitor writes nothing.
    applyTheme(isTheme(legacyTheme) ? legacyTheme : 'renoise', false);
    if (cookie === 'unknown-version' && isFont(legacyFont)) {
      applyFont(legacyFont, false);
    }
    return;
  }
  // adoption: transcribe the existing explicit pick, don't invent one.
  const theme = isTheme(legacyTheme) ? legacyTheme : 'renoise';
  const palettes = {};
  for (const [t, p] of Object.entries(legacyPalettes)) {
    if (isTheme(t) && isPalette(p)) palettes[t] = p;
  }
  if (isFont(legacyFont) && legacyFont !== THEME_FONTS[theme]) {
    fontLocked = true;
    lockedFont = legacyFont;
  }
  commitCookie({
    theme, random: false, palettes,
    font: fontLocked ? lockedFont : null, fontLock: fontLocked,
  });
  applyTheme(theme, false);
}

window.TrackistThemes = { applyTheme, applyPalette, applyFont,
  setFontLock, cookieState, THEMES, PALETTES, FONTS };
init();
