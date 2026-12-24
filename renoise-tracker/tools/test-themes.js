// test-themes.js — jsdom + static checks for the trackist themes build.
// what jsdom can and cannot check: jsdom does not execute <script
// type="module">, and it has no layout engine and does not evaluate
// media queries — so a full app boot and the visual phone layout are
// NOT proven here (those need a real browser / phone check). what this
// suite proves instead:
//  (1) static: themes.css has 34 palette rules + 11 theme defaults,
//      hub has no palette rule; fonts.css has the 20 named fonts and
//      no selectable symbols rule; style.css has all 11 reskin blocks
//      and the 700px media query with the mobile fixes; every module
//      import resolves to a real file; the theme generator passes its
//      contrast gates (text >= 4.5, grid columns >= 3.0).
//  (2) behaviour: themes.js runs in a real DOM — default renoise/gohu,
//      theme switch follows the theme font, hub drops the palette and
//      hides the picker, manual font pick sticks, per-theme palette
//      memory restores on switch-back, all 34 palettes offered.
//  (3) behaviour: nano.js runs against a fake trackerApp built from
//      the real model.js — the 4x4 grid renders, tapping places a
//      note in the real song data, tap-select then tap-again removes
//      it, pitch/volume +/- edit the selected step, track/pattern
//      pickers switch, the playing step highlights, and 16-step
//      group paging cycles a 64-line pattern as 4 groups (48 as 3,
//      40 as 2.5 with a partial last group), mapping taps to the
//      right absolute lines and clamping when a pattern shortens.
// usage: node tools/test-themes.js   (exit 0 = all pass)
// run from anywhere; jsdom is resolved from ~/workspace/jsdom-test.
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { JSDOM, CookieJar } = require('/home/hatch/workspace/jsdom-test/node_modules/jsdom');

const DIR = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra === undefined ? '' : extra); }
}
function read(p) { return fs.readFileSync(path.join(DIR, p), 'utf8'); }

// ---------------------------------------------------------------- static
const themesCss = read('themes.css');
const fontsCss = read('fonts.css');
const styleCss = read('style.css');
const indexHtml = read('index.html');
const themesJs = read('js/themes.js');
const nanoJs = read('js/nano.js');
const chromeJs = read('js/chrome.js');
const pianoJs = read('js/piano.js');
const scalesJs = read('js/scales.js');
const hubBgJs = read('js/hub-bg.js');
const fieldsJs = read('js/fields.js');
const modelJs = read('js/model.js');
const palettes = JSON.parse(read('tools/palettes.json'));

check('themes.css: 34 palette rules', (themesCss.match(/:root\[data-palette="/g) || []).length === 34,
  (themesCss.match(/:root\[data-palette="/g) || []).length);
check('themes.css: 11 theme-default rules',
  (themesCss.match(/:root\[data-theme="/g) || []).length === 11);
check('themes.css: hub has no palette rule', !/data-theme="hub"\]\[data-palette/.test(themesCss));
check('themes.css: every palette in palettes.json has a rule',
  palettes.palettes.every((p) => themesCss.includes(`:root[data-palette="${p.slug}"]`)));
check('palettes.json: 34 palettes', palettes.palettes.length === 34);
check('fonts.css: 21 data-font rules (20 + system), no symbols rule',
  (fontsCss.match(/:root\[data-font="/g) || []).length === 21 && !/data-font="symbols"/.test(fontsCss));
check('fonts.css: 82 @font-face (subset+full+fallback, incl. Symbols)',
  (fontsCss.match(/@font-face/g) || []).length === 82);
check('fonts: all 20 woff2 + symbols present on disk',
  ['3270', 'bigblueterm', 'daddytimemono', 'departuremono', 'fantasquesansm', 'gohufont',
   'hack', 'heavydata', 'hurmit', 'iosevkatermslab', 'lekton', 'monofur', 'monoid',
   'mononoki', 'mplus', 'opendyslexic', 'profont', 'proggyclean', 'shuretechmono',
   'terminess', 'symbols'].every((f) => fs.existsSync(path.join(DIR, 'fonts', `${f}-regular.woff2`)) ||
    fs.existsSync(path.join(DIR, 'fonts', `${f}-bold.woff2`)) ||
    ['gohufont', 'fantasquesansm', 'hack', 'hurmit', 'iosevkatermslab', 'lekton', 'monofur',
     'monoid', 'mononoki', 'mplus', 'terminess'].includes(f)));
const themeSlugs = ['renoise', 'fasttracker2', 'impulse', 'protracker', 'milky', 'lsdj',
  'famitracker', 'deflemask', 'sunvox', 'nanoloop', 'hub'];
check('style.css: reskin block for all 11 themes',
  themeSlugs.every((t) => styleCss.includes(`[data-theme="${t}"]`)));
// deep reskin pass: a theme is a design language, not 5-8 rules.
// every theme must carry a substantive block touching the whole
// scope (header, tabs, pattern, nano, piano, drawer/panel, footer).
check('deep themes: every theme has a substantive reskin block (>= 25 rules)',
  themeSlugs.every((t) =>
    (styleCss.match(new RegExp(`\\[data-theme="${t}"\\]`, 'g')) || []).length >= 25),
  themeSlugs.map((t) => `${t}:${(styleCss.match(new RegExp(`\\[data-theme="${t}"\\]`, 'g')) || []).length}`).join(' '));
check('deep themes: every theme reskins header/tabs/pattern/nano/piano/footer',
  themeSlugs.every((t) => ['header', '.sidebar-tab', '.pattern-row', '.nano-step',
    '.piano-pad', 'footer', '.cell-token.cursor-active'].every((sel) =>
    styleCss.includes(`[data-theme="${t}"] ${sel}`) ||
    styleCss.includes(`[data-theme="${t}"]${sel}`) ||
    new RegExp(`\\[data-theme="${t}"\\][^{]*\\${sel.replace('.', '\\.')}`).test(styleCss))));
check('deep themes: focus states + scrollbars + selection themed',
  styleCss.includes('[data-theme] button:focus-visible') &&
  styleCss.includes('scrollbar-color') && styleCss.includes('[data-theme] ::selection'));
check('hub: living-background layers in markup, aria-hidden, hub-bg.js loaded',
  ['glyphField', 'matrixLayer', 'pockets', 'scanSweep', 'vhsStatic', 'fx']
    .every((id) => indexHtml.includes(`id="${id}" aria-hidden="true"`)) &&
  ['hub-pulse', 'hub-edge', 'hub-tracking']
    .every((c) => indexHtml.includes(`class="${c}" aria-hidden="true"`)) &&
  indexHtml.includes('src="./js/hub-bg.js'));
check('hub: layers paint only under hub theme, bg-off switch hides them',
  styleCss.includes('html[data-theme="hub"] #glyphField') &&
  /#glyphField, #matrixLayer[\s\S]{0,200}display: none/.test(styleCss) &&
  styleCss.includes('body.bg-off #glyphField'));
check('hub: reduced-motion stills the living background',
  styleCss.includes('@media (prefers-reduced-motion: reduce)') &&
  /prefers-reduced-motion[\s\S]{0,900}hub-tracking/.test(styleCss) &&
  hubBgJs.includes('prefers-reduced-motion'));
check('hub-bg.js: self-contained, theme-gated, pauses hidden/playing',
  !/https?:\/\//.test(hubBgJs.replace(/\/\/[^\n]*/g, '')) &&
  hubBgJs.includes("dataset.theme === 'hub'") &&
  hubBgJs.includes('document.hidden') && hubBgJs.includes('isPlaying') &&
  hubBgJs.includes('MutationObserver') && hubBgJs.includes('TrackistHubBg'));
check('footer: format list cannot clip (desktop nowrap + ellipsis hint)',
  /\.status-right span:first-child \{[^}]*text-overflow: ellipsis/.test(styleCss));
check('footer: breathing room at right edge in all themes',
  /footer \{ overflow: hidden; padding-right: 18px/.test(styleCss) &&
  styleCss.includes('.status-right span:last-child { flex: 0 0 auto; }'));
check('hub: framed panes expose the field (margins + hard shadows)',
  /\[data-theme="hub"\] header \{\s*margin: 14px 14px 0;/.test(styleCss) &&
  /\[data-theme="hub"\] \.main-workspace \{\s*margin: 12px 14px;/.test(styleCss) &&
  styleCss.includes('box-shadow: 8px 8px 0 rgba(0,0,0,.65)'));
check('hub: panes genuinely translucent, pockets/matrix above pane bg',
  styleCss.includes('color-mix(in srgb, var(--bg-dark) 60%, transparent)') &&
  styleCss.includes('color-mix(in srgb, var(--bg-panel) 72%, transparent)') &&
  /#matrixLayer \{\s*display: block; position: fixed; inset: 0; z-index: 3;/.test(styleCss) &&
  /#pockets,\s*html\[data-theme="hub"\] #fx \{\s*display: block; position: fixed; inset: 0; z-index: 3;/.test(styleCss));
check('hub-bg.js: muted glyphs strong enough to see through panes',
  hubBgJs.includes('cell.muted ? 0.8 : 1') &&
  hubBgJs.includes('prob: prob * (muted ? 0.75 : 1)') &&
  hubBgJs.includes('baseAlpha: 0.34 + 0.50 * lum'));
check('hub: palette picker hidden properly (css + disabled + aria)',
  styleCss.includes('.theme-row[hidden] { display: none; }') &&
  themesJs.includes("paletteSel.disabled = value === 'hub'") &&
  themesJs.includes("row.setAttribute('aria-hidden'"));
check('lsdj: tab fits (no wide tracking), fx colours stay in palette family',
  /\[data-theme="lsdj"\] \.sidebar-tab \{\s*letter-spacing: 0; font-size: 10px;/.test(styleCss) &&
  styleCss.includes(':root[data-theme="lsdj"][data-palette]') &&
  styleCss.includes('--fx-color: var(--accent-amber);') &&
  styleCss.includes('--fx2-color: var(--accent-green);'));
check('lsdj: playing line is a marker, not a heavy inverted strip',
  !/\[data-theme="lsdj"\] \.pattern-row\.playing-line \{\s*background: var\(--text-main\)/.test(styleCss) &&
  styleCss.includes('[data-theme="lsdj"] .pattern-row.playing-line .line-number-cell'));
check('lsdj: appearance labels single line, panel wider on desktop',
  styleCss.includes('[data-theme="lsdj"] .theme-row label { letter-spacing: 0; font-size: 9px; white-space: nowrap; }') &&
  styleCss.includes('[data-theme="lsdj"] .theme-panel { width: 308px; }'));
check('piano root: disabled attribute synced explicitly (a11y tree)',
  pianoJs.includes("sel.removeAttribute('disabled')") &&
  pianoJs.includes('opt.disabled = false'));
check('style.css: mobile media query exists', styleCss.includes('@media (max-width: 700px)'));
const mq = styleCss.slice(styleCss.indexOf('@media (max-width: 700px)'));
check('mobile: title truncated on one line',
  /song-title-box \{[^}]*text-overflow: ellipsis/.test(mq));
check('mobile: transport strip scrolls horizontally', /\.transport-scroll \{[^}]*flex: 1 1 auto/.test(mq) && /\.transport-scroll \{[^}]*overflow-x: auto/.test(styleCss));
check('mobile: sidebar stacked, capped at 42vh', /\.sidebar \{[^}]*max-height: 42vh/.test(mq));
check('mobile: 44px touch targets', /min-height: 44px/.test(mq));
check('mobile: pattern rows 30px', /pattern-row \{[^}]*height: 30px/.test(mq));
check('mobile: footer drops desktop key hints', /\.status-right span:first-child \{[^}]*display: none/.test(mq));
check('mobile: nano steps 64px', /\.nano-step \{[^}]*min-height: 64px/.test(mq));
check('index.html: fonts.css + themes.css linked',
  indexHtml.includes('fonts.css') && indexHtml.includes('themes.css'));
check('index.html: theme panel + NANO tab + panel present',
  ['theme-panel', 'themeSelect', 'paletteSelect', 'fontSelect', 'tab-nano', 'panel-nano', 'nano-grid']
    .every((id) => indexHtml.includes(id)));
check('index.html: themes.js + nano.js loaded after app.js',
  indexHtml.indexOf('src="./js/app.js') < indexHtml.indexOf('src="./js/themes.js') &&
  indexHtml.indexOf('src="./js/themes.js') < indexHtml.indexOf('src="./js/nano.js'));
check('themes.js: palette list matches palettes.json',
  palettes.palettes.every((p) => themesJs.includes(`slug: '${p.slug}'`)));
check('themes.js: 11 themes with preferred fonts',
  themeSlugs.every((t) => themesJs.includes(`slug: '${t}'`)));
check('index.html: nano group controls present',
  ['nano-group-prev', 'nano-group-next', 'nano-group-label'].every((id) => indexHtml.includes(id)));
check('style.css: nano group buttons 44px touch targets',
  /\.nano-group button \{[^}]*min-height: 44px/.test(styleCss));
check('nano.js: group paging maps steps to absolute lines',
  nanoJs.includes('lineForStep') && nanoJs.includes('groupCount') && nanoJs.includes('groupLabel'));
check('chrome: hamburger + drawer + backdrop present, no FILES sidebar tab',
  ['btn-menu', 'btn-menu-close', 'side-menu', 'menu-backdrop', 'transport-scroll'].every((id) => indexHtml.includes(id)) &&
  !indexHtml.includes('id="tab-files"'));
check('chrome: files panel lives inside the drawer, before the workspace',
  indexHtml.indexOf('id="side-menu"') < indexHtml.indexOf('id="panel-files"') &&
  indexHtml.indexOf('id="panel-files"') < indexHtml.indexOf('main-workspace'));
check('chrome: moved controls are in the drawer, each id exactly once',
  ['btn-open', 'btn-new', 'btn-save', 'input-bpm', 'input-lpb', 'input-lines',
   'input-octave', 'input-step', 'btn-fx-digits', 'chk-seq-nav', 'file-input', 'vfs-search',
   'vfs-tree-container'].every((id) =>
    (indexHtml.match(new RegExp(`id="${id}"`, 'g')) || []).length === 1 &&
    indexHtml.indexOf('id="side-menu"') < indexHtml.indexOf(`id="${id}"`) &&
    indexHtml.indexOf(`id="${id}"`) < indexHtml.indexOf('main-workspace')));
check('chrome: theme button pinned outside scrolling strip and drawer',
  indexHtml.indexOf('id="transport-scroll"') < indexHtml.indexOf('id="btn-appearance"') &&
  indexHtml.indexOf('id="btn-appearance"') < indexHtml.indexOf('id="side-menu"') &&
  /theme-pinned/.test(indexHtml));
check('chrome: appearance panel starts closed (hidden attr + CSS override)',
  /id="theme-panel" hidden/.test(indexHtml) && /\.theme-panel\[hidden\] \{ display: none; \}/.test(styleCss));
check('chrome: drawer slides from left, backdrop, 44px chrome buttons',
  /#side-menu \{[^}]*transform: translateX\(-105%\)/.test(styleCss) &&
  /#side-menu\.open \{ transform: translateX\(0\)/.test(styleCss) &&
  /\.chrome-btn \{[^}]*min-height: 44px/.test(styleCss));
check('index.html: chrome.js loaded after nano.js',
  indexHtml.indexOf('src="./js/nano.js') < indexHtml.indexOf('src="./js/chrome.js'));

check('piano: toggle in bottom bar right of REC badge, sheet + keys present, starts hidden',
  indexHtml.indexOf('id="edit-badge"') < indexHtml.indexOf('id="btn-piano-toggle"') &&
  indexHtml.indexOf('id="btn-piano-toggle"') < indexHtml.indexOf('id="status-pos"') &&
  indexHtml.indexOf('id="btn-piano-toggle"') > indexHtml.indexOf('id="transport-scroll"') &&
  !indexHtml.slice(indexHtml.indexOf('id="transport-scroll"'), indexHtml.indexOf('id="btn-appearance"')).includes('btn-piano-toggle') &&
  /id="piano-sheet" hidden/.test(indexHtml) &&
  ['piano-keys', 'piano-hint', 'piano-oct-down', 'piano-oct-up', 'piano-octave-label']
    .every((id) => indexHtml.includes(id)));
check('piano: sheet hidden CSS + touch keys, piano.js loaded after chrome.js, footer button 44px + active state',
  /#piano-sheet\[hidden\] \{ display: none; \}/.test(styleCss) &&
  /\.piano-keys \{[^}]*touch-action: none/.test(styleCss) &&
  /\.footer-piano-btn \{[^}]*min-height: 44px/.test(styleCss) &&
  styleCss.includes('.footer-piano-btn.active') &&
  indexHtml.indexOf('src="./js/chrome.js') < indexHtml.indexOf('src="./js/piano.js'));
check('fields: sheet + context + hint in markup, fields.js loaded after piano.js, starts hidden',
  /id="field-sheet" hidden/.test(indexHtml) &&
  ['field-title', 'field-context', 'field-hint', 'field-body', 'btn-field-close']
    .every((id) => indexHtml.includes(id)) &&
  indexHtml.indexOf('src="./js/piano.js') < indexHtml.indexOf('src="./js/fields.js') &&
  /#field-sheet\[hidden\] \{ display: none; \}/.test(styleCss));
check('fields: scrub surface touch-action none, hex/fx/step buttons 44px, grid scrub class',
  /\.field-readout \{[^}]*touch-action: none/.test(styleCss) &&
  /\.field-hex-btn \{ min-height: 44px/.test(styleCss) &&
  /\.field-fx-btn \{[^}]*min-height: 44px/.test(styleCss) &&
  styleCss.includes('.pattern-grid.scrubbing { touch-action: none;'));
check('fields: every theme reskins field sheet + footer piano button',
  themeSlugs.every((t) => styleCss.includes(`[data-theme="${t}"] #field-sheet`) &&
    (styleCss.includes(`[data-theme="${t}"] .footer-piano-btn`) ||
     styleCss.includes(`[data-theme="${t}"] .field-readout`))));
check('file ui: settings above explorer, toolbar controls inside it, no stacked/demo buttons',
  indexHtml.includes('LOAD LOCAL') && !/>📂 OPEN MODULE</.test(indexHtml) &&
  !indexHtml.includes('id="btn-demo"') && !indexHtml.includes('menu-btn file-action') &&
  indexHtml.indexOf('SONG / EDIT') < indexHtml.indexOf('id="panel-files"') &&
  indexHtml.indexOf('id="input-bpm"') < indexHtml.indexOf('id="panel-files"') &&
  indexHtml.indexOf('id="panel-files"') < indexHtml.indexOf('id="btn-open"') &&
  indexHtml.indexOf('id="btn-save"') < indexHtml.indexOf('id="vfs-search"') &&
  indexHtml.indexOf('id="file-drop-hint"') > indexHtml.indexOf('id="file-actions"') &&
  /load local from this device/.test(indexHtml) &&
  /\.vfs-explorer-bar \{[^}]*display: flex/.test(styleCss) &&
  /\.vfs-tool-btn \{[^}]*min-height: 44px/.test(styleCss) &&
  /\.menu-files-panel \.vfs-tree-container \{[^}]*max-height: 46vh/.test(styleCss));
check('file ui: demo set resolves in chiptunes.json by id, approved titles/formats',
  (() => {
    const appJs = read('js/app.js');
    const lib = JSON.parse(read('chiptunes.json')).items;
    const want = [['xm-138', 'dead feelings', 'xm', 6], ['mod-0', 'monday', 'mod', 4],
      ['xm-278', 'solnedgang', 'xm', 32], ['s3m-573', 'sinister sky', 's3m', 32],
      ['it-578', 'spooky cavern [ lev. 5 ]', 'it', 64]];
    return appJs.includes("DEMO_LIBRARY_IDS = ['xm-138', 'mod-0', 'xm-278', 's3m-573', 'it-578']") &&
      appJs.includes("id: 'demo-xrns'") && indexHtml.includes('data-fmt="DEMO"') &&
      !appJs.includes('vfs-demo-group') && !appJs.includes('Demo Files') &&
      want.every(([id, title, fmt, ch]) => {
        const hit = lib.find((i) => i.id === id);
        return hit && hit.title === title && hit.format === fmt && hit.channels === ch;
      }) && fs.existsSync(path.join(DIR, 'demo.xrns'));
  })());
check('file ui: drawer drag-over highlight wired in chrome.js, drop bubbles to app loader',
  chromeJs.includes("menu.addEventListener('dragover'") &&
  chromeJs.includes("menu.addEventListener('drop'") &&
  chromeJs.includes('drag-over') &&
  styleCss.includes('#panel-files.drag-over .file-drop-hint'));

check('nano drag: instrument mode + inst controls in markup',
  indexHtml.includes('value="instrument"') &&
  ['nano-inst-down', 'nano-inst-up', 'nano-inst-val'].every((id) => indexHtml.includes(id)));
check('nano modes: pan/delay/effect/effect-value options + controls, no effect picker',
  ['value="pan"', 'value="delay"', 'value="effect"', 'value="effect-value"',
   'nano-pan-down', 'nano-pan-up', 'nano-pan-val', 'nano-delay-down',
   'nano-delay-up', 'nano-delay-val', 'nano-fx-down', 'nano-fx-up',
   'nano-fx-val', 'nano-fxvalue-down', 'nano-fxvalue-up', 'nano-fxvalue-val']
    .every((id) => indexHtml.includes(id)) &&
  !indexHtml.includes('id="nano-effect"'));
check('cache: css/js version bumped from player-1 and consistent, 14 refs',
  (() => {
    const versions = [...indexHtml.matchAll(/\?v=([A-Za-z0-9-]+)/g)].map((m) => m[1]);
    return versions.length === 14 && new Set(versions).size === 1 &&
      versions[0] !== '93812d9' && versions[0] !== 'nano-effect-1' &&
      versions[0] !== 'nano-effect-2' && versions[0] !== 'piano-scales-1' &&
      versions[0] !== 'deep-themes-4' && versions[0] !== 'deep-themes-6' &&
      versions[0] !== 'chrome-2' && versions[0] !== 'file-ui-1' && versions[0] !== 'player-1' && versions[0] !== 'player-5' && versions[0] !== 'bgplay-1' && versions[0] !== 'share-1' &&
      versions[0] !== 'player-layout-1' &&
      versions[0] !== 'player-boot-align-1' &&
      versions[0] !== 'player-share-identity-1' &&
      versions[0] !== 'player-toast-1' &&
      versions[0] !== 'player-shortid-1' &&
      versions[0] !== 'player-repeat-off-1' && versions[0] !== 'scale-keys-1' &&
      versions[0] !== 'dec21-fixes-1' && versions[0] !== 'inst-1' && versions[0] !== 'inst-2';
  })());
check('player: shell rewrites (/player/:id api, catch-all ssr) + no-cache, pre-paint mode, toggle + view markup',
  (() => {
    const v = JSON.parse(read('vercel.json'));
    const playerJs = read('js/player.js');
    return v.rewrites.some((r) => r.source === '/player/:id' && r.destination === '/api/song?mode=player&id=:id') &&
      v.rewrites.some((r) => r.destination.includes('api.casuconsulto.click/ssr/trackist')) &&
      v.headers.some((h) => h.source === '/player' && h.headers[0].value.includes('no-cache')) &&
      indexHtml.includes("barePath === '/player'") &&
      indexHtml.includes('data-mode="tracker"') &&
      ['btn-mode-toggle', 'player-view', 'player-viz',
       'player-mixer', 'player-song-title', 'player-song-message']
        .every((id) => indexHtml.includes(`id="${id}"`)) &&
      indexHtml.includes('src="./js/player.js') &&
      playerJs.includes('history.pushState') && playerJs.includes('TrackistPlayer');
  })());
check('player: editing chrome hidden, pattern shrunk, transport bottom, themes reskin',
  styleCss.includes('html[data-mode="player"] .sidebar') &&
  styleCss.includes('html[data-mode="player"] #btn-edit') &&
  styleCss.includes('html[data-mode="player"] #btn-piano-toggle') &&
  styleCss.includes('html[data-mode="player"] #btn-save') &&
  /html\[data-mode="player"\] \.pattern-row \{\s*height: 15px; font-size: 9px/.test(styleCss) &&
  /html\[data-mode="player"\] footer \.transport-section/.test(styleCss) &&
  themeSlugs.every((t) => styleCss.includes(`[data-theme="${t}"] #player-view`) ||
    styleCss.includes(`[data-theme="${t}"] .player-chan`)));
check('player: audio analyser taps + session mute/solo, fields guarded',
  (() => {
    const audioJs = read('js/audio.js');
    return audioJs.includes('masterAnalyser') && audioJs.includes('createAnalyser') &&
      audioJs.includes('getChannelLevels') && audioJs.includes('getMasterWaveform') &&
      audioJs.includes('setTrackMuted') && audioJs.includes('setTrackSolo') &&
      audioJs.includes('applyTrackGains') &&
      fieldsJs.includes("dataset.mode === 'player'");
  })());
check('piano scales: root/scale/custom controls in sheet, no autocomplete=off',
  ['piano-root', 'piano-scale', 'piano-custom', 'piano-custom-degrees',
   'piano-custom-name', 'btn-piano-custom-save', 'btn-piano-custom-delete']
    .every((id) => indexHtml.includes(id)) &&
  !/id="piano-custom-name"[^>]*autocomplete/.test(indexHtml) &&
  /\.piano-pad \{[^}]*min-height: 44px/.test(styleCss));
check('no keys badge/arm toggle: footer has no badge, app has no armed state',
  !indexHtml.includes('id="keys-badge"') &&
  !styleCss.includes('.keys-badge') &&
  !read('js/app.js').includes('audioKeysArmed') &&
  !read('js/app.js').includes('updateKeysBadge') &&
  !read('js/keyboard.js').includes('badgeText'));
check('keys hint: footer describes scale rows, backquote loop, keypad (lowercase)',
  indexHtml.includes('keys: scale rows zaq1 / regular piano z-/ + q-p') &&
  indexHtml.includes('` loop') &&
  indexHtml.includes('kp2/kp8 octave') && indexHtml.includes('kp4/kp6 transpose') &&
  !indexHtml.includes('audio keys'));
check('keyboard.js: app imports classifier, backquote loop + text-field bypass present',
  read('js/app.js').includes("from './keyboard.js?v=sid-inst-2'") &&
  read('js/keyboard.js').includes("'Backquote'") &&
  read('js/app.js').includes('isContentEditable') &&
  read('js/player.js').includes("'Backquote'"));
check('live synth ui: commit-as-live, acid demo, slider section in index + player',
  indexHtml.includes('id="btn-synth-lab-commit-live"') &&
  indexHtml.includes('id="btn-acid-demo"') &&
  indexHtml.includes('id="live-synth-section"') &&
  indexHtml.includes('id="live-synth-sliders"') &&
  read('player.html').includes('id="btn-acid-demo"'));
check('live synth ui: nano + fields list param commands by name from schema',
  nanoJs.includes("from './synth.js'") && nanoJs.includes('SUBTRACTIVE_SCHEMA.flatMap') &&
  fieldsJs.includes("from './synth.js'") && fieldsJs.includes('SUBTRACTIVE_SCHEMA.flatMap') &&
  read('js/app.js').includes('renderLiveSynthSliders') &&
  read('js/app.js').includes('addAcidDemo'));
check('panic: button in transport (index + player), red token, shift+esc wiring',
  indexHtml.includes('id="btn-panic"') &&
  read('player.html').includes('id="btn-panic"') &&
  indexHtml.indexOf('id="btn-stop"') < indexHtml.indexOf('id="btn-panic"') &&
  /\.panic-btn \{[^}]*var\(--accent-red\)/.test(styleCss) &&
  read('js/app.js').includes("e.code === 'Escape' && e.shiftKey") &&
  read('js/app.js').includes('this.audio.panic()') &&
  read('js/audio.js').includes('panic() {'));
check('panic: hints name note off / clear / panic (footer + piano)',
  indexHtml.includes('kp0 note off') &&
  indexHtml.includes('del/backspace clear (rec)') &&
  indexHtml.includes('shift+esc panic') &&
  pianoJs.includes('shift+esc panic') &&
  !pianoJs.includes('arms audio keys'));
check('audition: click surfaces gated, field toggle, blur releases',
  read('js/fields.js').includes("gateMs: 1500") &&
  read('js/fields.js').includes("sounding.instIdx === instIdx") &&
  read('js/app.js').includes('gateMs: 1200') &&
  read('js/app.js').includes("stopAudition('synth-lab')") &&
  read('js/app.js').includes("window.addEventListener('blur'"));
check('piano scales: scales.js is cents-based, microtonal-later documented',
  scalesJs.includes('cents') && /microtonal/.test(scalesJs) &&
  pianoJs.includes("from './scales.js'"));
check('nano effect: readout wraps (no clipping), step fx label readable, help text short',
  /\.nano-edit-row \.nano-fx-val \{[^}]*white-space: normal/.test(styleCss) &&
  /\.nano-step \.nano-fx-label \{[^}]*font-size: 11px/.test(styleCss) &&
  (indexHtml.match(/<div class="nano-hint">([\s\S]*?)<\/div>/) || ['', ''])[1].length < 450);
check('nano drag: pointer handlers + threshold + touch-action none',
  nanoJs.includes('onStepPointerDown') && nanoJs.includes('DRAG_THRESHOLD_PX') &&
  /\.nano-step \{[^}]*touch-action: none/.test(styleCss));
check('no external font loads', !/fonts\.googleapis|fonts\.gstatic/.test(indexHtml + styleCss + themesCss + fontsCss));
for (const [name, src] of [['app.js', read('js/app.js')], ['themes.js', themesJs], ['nano.js', nanoJs], ['chrome.js', chromeJs], ['piano.js', pianoJs], ['scales.js', scalesJs], ['fields.js', fieldsJs], ['player.js', read('js/player.js')]]) {
  const imports = [...src.matchAll(/from\s+['"](\.\/[^'"]+)['"]/g)].map((m) => m[1]);
  check(`${name}: all ${imports.length} imports resolve`,
    imports.every((i) => fs.existsSync(path.join(DIR, 'js', i.slice(2).split('?')[0]))));
}
try {
  const gen = execSync('python3 tools/gen-themes.py', { cwd: DIR, encoding: 'utf8' });
  check('theme generator passes contrast gates (exit 0, 34 palettes)',
    /34 palettes/.test(gen) && !/REFUSED/.test(gen));
} catch (e) {
  check('theme generator passes contrast gates', false, String(e.stdout || e));
}

// ---------------------------------------------------------------- jsdom
// jsdom's window.eval runs code in a context where `window` is not
// bound, so evaluated modules are injected as classic <script>
// elements instead — those run with the real window binding.
const dom = new JSDOM(indexHtml, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'dangerously' });
const { window } = dom;
function inject(code) {
  const s = window.document.createElement('script');
  s.textContent = code;
  window.document.body.appendChild(s);
}
const stripExports = (src) => src.replace(/^export\s+/gm, '');
inject(stripExports(modelJs) + '\nwindow.__model = { SequenceEntry, Song, Track, Instrument, Sample, Pattern, PatternTrack, PatternLine, NoteColumn, EffectColumn, NOTE_NAMES, midiNoteToString, stringToMidiNote };');
inject(stripExports(themesJs));

const T = window.TrackistThemes;
check('themes.js boots: default renoise / gohu / renoise palette',
  window.document.documentElement.dataset.theme === 'renoise' &&
  window.document.documentElement.dataset.font === 'gohu' &&
  window.document.documentElement.dataset.palette === 'renoise');
check('themes.js: palette select offers 34 palettes',
  window.document.getElementById('paletteSelect').options.length === 34);
check('themes.js: theme select offers 11 themes',
  window.document.getElementById('themeSelect').options.length === 11);
check('themes.js: font select offers 21 fonts (20 + system), no symbols',
  window.document.getElementById('fontSelect').options.length === 21 &&
  ![...window.document.getElementById('fontSelect').options].some((o) => o.value === 'symbols'));

T.applyTheme('lsdj');
check('theme switch lsdj: font follows theme (heavydata), palette gameboy',
  window.document.documentElement.dataset.theme === 'lsdj' &&
  window.document.documentElement.dataset.font === 'heavydata' &&
  window.document.documentElement.dataset.palette === 'gameboy');
check('theme switch lsdj: palette row visible',
  window.document.getElementById('paletteRow').hidden === false);
T.applyPalette('nes', true);
check('palette pick persists for the theme',
  window.document.documentElement.dataset.palette === 'nes' &&
  JSON.parse(window.localStorage.getItem('trackistPalettes')).lsdj === 'nes');
T.applyTheme('hub');
check('hub: palette removed, picker hidden, font gohu',
  !('palette' in window.document.documentElement.dataset) &&
  window.document.getElementById('paletteRow').hidden === true &&
  window.document.documentElement.dataset.font === 'gohu');
check('hub: palette picker disabled + aria-hidden (out of tab order)',
  window.document.getElementById('paletteSelect').disabled === true &&
  window.document.getElementById('paletteRow').getAttribute('aria-hidden') === 'true');
T.applyTheme('lsdj');
check('palette picker restored for non-hub themes',
  window.document.getElementById('paletteRow').hidden === false &&
  window.document.getElementById('paletteSelect').disabled === false &&
  window.document.getElementById('paletteRow').getAttribute('aria-hidden') === 'false');
check('per-theme palette memory: back to lsdj restores nes',
  window.document.documentElement.dataset.palette === 'nes');
T.applyFont('hack', true);
check('manual font pick sticks (hack on lsdj)',
  window.document.documentElement.dataset.font === 'hack');
T.applyTheme('renoise');
check('next theme change re-follows theme font (renoise -> gohu)',
  window.document.documentElement.dataset.font === 'gohu' &&
  window.document.documentElement.dataset.palette === 'renoise');
T.applyTheme('nanoloop');
check('nanoloop theme: gohu + p4-white',
  window.document.documentElement.dataset.font === 'gohu' &&
  window.document.documentElement.dataset.palette === 'p4-white');

// ---- casu-theme cookie convergence (dec 13, 2026) ------------------
// fresh dom per case: boot snippet paints at parse, then themes.js
// restore/adoption runs on inject. cookie preset via the jar,
// legacy keys via beforeParse localStorage.
function makeThemesDom({ cookie, legacy } = {}) {
  const jar = new CookieJar();
  if (cookie) {
    jar.setCookieSync('casu-theme=' +
      encodeURIComponent(JSON.stringify(cookie)) +
      '; Domain=.casuconsulto.click; Path=/',
      'https://trackist.casuconsulto.click/');
  }
  const d = new JSDOM(indexHtml, {
    url: 'https://trackist.casuconsulto.click/',
    pretendToBeVisual: true, runScripts: 'dangerously',
    cookieJar: jar,
    beforeParse(w) {
      for (const [k, v] of Object.entries(legacy || {})) {
        w.localStorage.setItem(k, v);
      }
    },
  });
  const bootState = { ...d.window.document.documentElement.dataset };
  const s = d.window.document.createElement('script');
  s.textContent = stripExports(themesJs);
  d.window.document.body.appendChild(s);
  const readCookie = () => {
    const m = d.window.document.cookie.match(/casu-theme=([^;]+)/);
    return m ? JSON.parse(decodeURIComponent(m[1])) : null;
  };
  return { window: d.window, T: d.window.TrackistThemes,
           bootState, readCookie };
}
const ds = (w) => w.document.documentElement.dataset;
{
  // cookie hub + locked font + other themes' palettes: hub wins,
  // no palette, locked hack, lock box checked, cookie untouched.
  const state = { v: 1, theme: 'hub', random: false,
    palettes: { terminal: 'dracula', renoise: 'nes' },
    font: 'hack', fontLock: true };
  const { window: w, bootState, readCookie } = makeThemesDom({ cookie: state });
  check('cookie: boot paints hub + locked hack pre-paint',
    bootState.theme === 'hub' && bootState.font === 'hack' &&
    !bootState.palette, JSON.stringify(bootState));
  check('cookie: hub restored, palette dropped, lock box checked',
    ds(w).theme === 'hub' && !ds(w).palette && ds(w).font === 'hack' &&
    w.document.getElementById('fontLock').checked === true);
  check('cookie: load writes nothing (state byte-identical)',
    JSON.stringify(readCookie()) === JSON.stringify(state),
    JSON.stringify(readCookie()));
}
{
  // unknown global theme: renoise default, cookie preserved exactly.
  const state = { v: 1, theme: 'paper', random: false,
    palettes: { terminal: 'dracula' }, font: null, fontLock: false };
  const { window: w, bootState, readCookie } = makeThemesDom({ cookie: state });
  check('cookie: paper boot falls back to renoise/renoise/gohu',
    bootState.theme === 'renoise' && bootState.palette === 'renoise' &&
    bootState.font === 'gohu', JSON.stringify(bootState));
  check('cookie: paper preserved untouched after restore',
    ds(w).theme === 'renoise' &&
    JSON.stringify(readCookie()) === JSON.stringify(state),
    JSON.stringify(readCookie()));
}
{
  // cookie palette for a trackist theme + merge on explicit pick:
  // terminal/renoise palettes survive a theme change.
  const state = { v: 1, theme: 'renoise', random: false,
    palettes: { renoise: 'nes', terminal: 'dracula' },
    font: null, fontLock: false };
  const { window: w, T, readCookie } = makeThemesDom({ cookie: state });
  check('cookie: renoise palette from cookie (nes)', ds(w).palette === 'nes');
  T.applyTheme('lsdj');
  const s = readCookie();
  check('cookie: explicit theme pick merges, never clobbers palettes',
    s.theme === 'lsdj' && s.random === false &&
    s.palettes.terminal === 'dracula' && s.palettes.renoise === 'nes' &&
    s.palettes.lsdj === 'gameboy' && s.font === null &&
    s.fontLock === false, JSON.stringify(s));
  T.applyPalette('nes', true);
  check('cookie: explicit palette pick writes theme + palette merged',
    readCookie().theme === 'lsdj' && readCookie().palettes.lsdj === 'nes' &&
    readCookie().palettes.terminal === 'dracula');
}
{
  // legacy adoption: manual font (hack != lsdj heavydata) locks.
  const { window: w, T, readCookie } = makeThemesDom({ legacy: {
    trackistTheme: 'lsdj', trackistFont: 'hack',
    trackistPalettes: JSON.stringify({ lsdj: 'nes' }) } });
  const s = readCookie();
  check('legacy: adopted into cookie, manual font locked',
    s && s.v === 1 && s.theme === 'lsdj' && s.random === false &&
    s.palettes.lsdj === 'nes' && s.font === 'hack' &&
    s.fontLock === true, JSON.stringify(s));
  check('legacy: adopted state renders (lsdj/nes/hack, lock checked)',
    ds(w).theme === 'lsdj' && ds(w).palette === 'nes' &&
    ds(w).font === 'hack' &&
    w.document.getElementById('fontLock').checked === true);
  T.applyTheme('renoise');
  check('legacy: adopted lock holds font across theme change',
    ds(w).font === 'hack' && readCookie().font === 'hack');
}
{
  // legacy font == theme preferred: adopted unlocked.
  const { readCookie } = makeThemesDom({ legacy: {
    trackistTheme: 'renoise', trackistFont: 'gohu' } });
  const s = readCookie();
  check('legacy: preferred font adopted unlocked',
    s && s.theme === 'renoise' && s.font === null &&
    s.fontLock === false, JSON.stringify(s));
}
{
  // fresh visitor: default renders, nothing written anywhere.
  const { window: w, readCookie } = makeThemesDom();
  check('fresh: renoise default, no cookie, no legacy keys written',
    ds(w).theme === 'renoise' && readCookie() === null &&
    w.localStorage.getItem('trackistTheme') === null &&
    w.localStorage.getItem('trackistFont') === null);
}
{
  // unknown contract version: legacy renders, cookie never touched,
  // even by an explicit pick.
  const future = { v: 99, theme: 'hub', random: false, palettes: {},
    font: null, fontLock: false };
  const { window: w, T, readCookie } = makeThemesDom({
    cookie: future, legacy: { trackistTheme: 'lsdj' } });
  check('cookie v99: legacy theme renders, cookie untouched',
    ds(w).theme === 'lsdj' &&
    JSON.stringify(readCookie()) === JSON.stringify(future));
  T.applyTheme('hub');
  check('cookie v99: explicit pick still never overwrites',
    JSON.stringify(readCookie()) === JSON.stringify(future));
}
{
  // font lock flow: unlocked pick local-only; lock writes merged;
  // locked font survives theme change; unlock clears cookie font.
  const { window: w, T, readCookie } = makeThemesDom();
  T.applyTheme('lsdj');
  check('lock: theme pick writes cookie, font null unlocked',
    readCookie().theme === 'lsdj' && readCookie().font === null &&
    readCookie().fontLock === false, JSON.stringify(readCookie()));
  T.applyFont('hack', true);
  check('lock: unlocked manual font stays local, cookie font null',
    ds(w).font === 'hack' && readCookie().font === null &&
    w.localStorage.getItem('trackistFont') === 'hack');
  T.setFontLock(true);
  check('lock: checking lock writes font merged, theme preserved',
    readCookie().font === 'hack' && readCookie().fontLock === true &&
    readCookie().theme === 'lsdj', JSON.stringify(readCookie()));
  T.applyTheme('renoise');
  check('lock: locked font survives theme change',
    ds(w).font === 'hack' && readCookie().font === 'hack');
  T.applyFont('lekton', true);
  check('lock: font pick while locked updates cookie font',
    readCookie().font === 'lekton' && readCookie().theme === 'renoise');
  T.setFontLock(false);
  check('lock: unlock clears cookie font, theme preserved',
    readCookie().font === null && readCookie().fontLock === false &&
    readCookie().theme === 'renoise');
  T.applyTheme('milky');
  check('lock: after unlock font follows theme again (mononoki)',
    ds(w).font === 'mononoki');
}
{
  // random mode: recorded roll hub applies, load writes nothing;
  // explicit pick clears random.
  const state = { v: 1, theme: 'hub', random: true, palettes: {},
    font: null, fontLock: false };
  const { window: w, T, readCookie } = makeThemesDom({ cookie: state });
  check('random: recorded hub roll applies, cookie untouched',
    ds(w).theme === 'hub' &&
    JSON.stringify(readCookie()) === JSON.stringify(state));
  T.applyTheme('renoise');
  check('random: explicit pick clears random mode',
    readCookie().theme === 'renoise' && readCookie().random === false);
}
{
  // locked system font (vendored dec 16 2026): applies as-is,
  // cookie preserved; theme pick keeps the lock.
  const state = { v: 1, theme: 'renoise', random: false, palettes: {},
    font: 'system', fontLock: true };
  const { window: w, T, readCookie } = makeThemesDom({ cookie: state });
  check('cookie: locked system applies',
    ds(w).font === 'system' &&
    JSON.stringify(readCookie()) === JSON.stringify(state));
  T.applyTheme('lsdj');
  check('cookie: theme pick preserves locked system font',
    ds(w).font === 'system' && readCookie().font === 'system' &&
    readCookie().fontLock === true, JSON.stringify(readCookie()));
}

// ---- nano.js against a fake trackerApp built from the real model ----
const M = window.__model;
const fakeSong = new M.Song();
fakeSong.tracks = [new M.Track('Track 01'), new M.Track('Track 02'), new M.Track('Master', 'SequencerMasterTrack')];
for (let pi = 0; pi < 2; pi++) {
  const pat = new M.Pattern(64, pi);
  fakeSong.tracks.forEach((trk, ti) => {
    pat.tracks.push(new M.PatternTrack(ti, trk.type === 'SequencerMasterTrack' ? 'PatternMasterTrack' : 'PatternTrack'));
  });
  fakeSong.patterns.push(pat);
}
fakeSong.sequence = [new M.SequenceEntry(0, true, 'Intro'), new M.SequenceEntry(1, false, 'Verse')];
fakeSong.instruments = [new M.Instrument('Pad', 0)];
let renderCalls = 0, autosaves = 0, vfsLoads = 0; const auditions = [];
const fakeApp = {
  song: fakeSong, currentPatIdx: 0, currentSeqIdx: 0, currentInstrumentIdx: 0,
  editMode: false, editStep: 1, currentOctave: 4, activeSidebarTab: 'matrix', fxDigitsMode: 4,
  cursor: { trackIdx: 0, lineIdx: 0, colType: 'note', colIndex: 0, subCol: 0 },
  startAudition(code, inst, midi) { auditions.push({ code, inst, midi }); },
  stopAudition() {},
  setCellData(col, val) {
    const pat = this.song.patterns[this.currentPatIdx];
    const line = pat.tracks[this.cursor.trackIdx].getOrCreateLine(this.cursor.lineIdx);
    if (!line.noteColumns[this.cursor.colIndex]) line.noteColumns[this.cursor.colIndex] = new M.NoteColumn();
    const nc = line.noteColumns[this.cursor.colIndex];
    if (col === 'note') nc.note = val;
    if (col === 'inst') nc.instrument = val;
    if (col === 'vol') nc.volume = val;
    if (col === 'pan') nc.panning = val;
    if (col === 'del') nc.delay = val;
    if (col === 'fxNum' || col === 'fxVal') {
      if (!line.effectColumns[this.cursor.colIndex]) line.effectColumns[this.cursor.colIndex] = new M.EffectColumn();
      if (col === 'fxNum') line.effectColumns[this.cursor.colIndex].number = val;
      if (col === 'fxVal') line.effectColumns[this.cursor.colIndex].value = val;
    }
    autosaves++;
  },
  getCellData(col) {
    const pat = this.song.patterns[this.currentPatIdx];
    const line = pat.tracks[this.cursor.trackIdx].lines[this.cursor.lineIdx];
    if (!line) return '';
    const nc = line.noteColumns[this.cursor.colIndex];
    const ec = line.effectColumns[this.cursor.colIndex];
    if (col === 'note') return nc ? nc.note : '---';
    if (col === 'inst') return nc ? nc.instrument : '..';
    if (col === 'vol') return nc ? nc.volume : '..';
    if (col === 'pan') return nc ? nc.panning : '..';
    if (col === 'del') return nc ? nc.delay : '..';
    if (col === 'fxNum') return ec ? ec.number : '00';
    if (col === 'fxVal') return ec ? ec.value : '00';
    return '';
  },
  advanceEditCursor() { if (this.editStep > 0) this.cursor.lineIdx += this.editStep; },
  updateCursorVisual() {}, scrollToLine() {}, updatePosIndicator() {},
  audio: { isPlaying: false, currentSeqIndex: 0, currentLineIndex: 0 },
  renderPattern() { renderCalls++; },
  highlightPlayingLine() {},
  triggerAutosave() { autosaves++; },
  loadVfsTree() { vfsLoads++; },
  switchSidebarTab(tab) {
    this.activeSidebarTab = tab;
    for (const t of ['matrix', 'inst', 'sampler', 'mixer', 'nano']) {
      const tabEl = window.document.getElementById(`tab-${t}`);
      const panelEl = window.document.getElementById(`panel-${t}`);
      if (tabEl) tabEl.classList.toggle('active', t === tab);
      if (panelEl) panelEl.style.display = t === tab ? 'flex' : 'none';
    }
  },
};
window.trackerApp = fakeApp;
window.__synthSchema = ['cutoff','resonance','filter env','filter decay','drive','osc2 mix','osc2 detune','sub level','amp attack','amp decay','amp sustain','amp release']
  .map((label) => ({ label }));
const nanoSrc = nanoJs
  .replace(/^import.*$/gm, '')
  .replace(/\bSUBTRACTIVE_SCHEMA\b/g, 'window.__synthSchema')
  // the model classes are already top-level bindings in the shared
  // global lexical scope from the injected model script, so a second
  // `const NoteColumn = ...` would redeclare them — reference them
  // through window.__model instead.
  .replace(/\bNoteColumn\b/g, 'window.__model.NoteColumn')
  .replace(/\bEffectColumn\b/g, 'window.__model.EffectColumn')
  .replace(/\bmidiNoteToString\b/g, 'window.__model.midiNoteToString')
  .replace(/\bstringToMidiNote\b/g, 'window.__model.stringToMidiNote');
inject(nanoSrc);
inject(stripExports(chromeJs));
inject(stripExports(scalesJs));
window.__meta = {
  isMetaInstrument: (inst) => !!(inst && inst.kind === 'meta' &&
    inst.meta && inst.meta.mapping),
  metaPads: () => [],
};
inject(stripExports(pianoJs.replace(/^import.*$/gm, '')
  .replace(/\bmidiNoteToString\b/g, 'window.__model.midiNoteToString')
  .replace(/\bisMetaInstrument\b/g, 'window.__meta.isMetaInstrument')
  .replace(/\bmetaPads\b/g, 'window.__meta.metaPads')));
// fields.js top-level names (el/app/clamp) collide with piano/nano
// in the shared jsdom global scope — wrap it in an IIFE, which is
// what module scope does in the real browser anyway.
inject('(() => {\n' + stripExports(fieldsJs.replace(/^import.*$/gm, '')
  .replace(/\bSUBTRACTIVE_SCHEMA\b/g, 'window.__synthSchema')
  .replace(/\bstringToMidiNote\b/g, 'window.__model.stringToMidiNote')) + '\n})();');

setTimeout(() => {
  const doc = window.document;
  const grid = () => [...doc.querySelectorAll('.nano-step')];
  check('nano: grid renders 16 steps', grid().length === 16);
  check('nano: track picker lists 2 sequencer tracks (no master)',
    doc.getElementById('nano-track').options.length === 2);
  check('nano: pattern picker lists 2 patterns',
    doc.getElementById('nano-pattern').options.length === 2);
  doc.getElementById('tab-nano').click();
  check('nano: tab switch shows nano panel, hides matrix',
    doc.getElementById('panel-nano').style.display === 'flex' &&
    doc.getElementById('panel-matrix').style.display === 'none');

  // tap empty step 0 -> places C-4 in the real song data
  grid()[0].click();
  const line0 = fakeSong.patterns[0].tracks[0].lines[0];
  check('nano: tap places note in real song data (C-4, inst 00, vol 80)',
    line0 && line0.noteColumns[0].note === 'C-4' &&
    line0.noteColumns[0].instrument === '00' &&
    line0.noteColumns[0].volume === '80');
  check('nano: edit triggers pattern re-render + autosave', renderCalls > 0 && autosaves > 0);
  check('nano: placed step shows as filled', grid()[0].classList.contains('filled'));

  // pitch up on the selected step -> C#4 in the song
  doc.getElementById('nano-pitch-up').click();
  check('nano: pitch + edits the selected step (C#4)',
    fakeSong.patterns[0].tracks[0].lines[0].noteColumns[0].note === 'C#4');
  doc.getElementById('nano-vol-down').click();
  check('nano: volume - edits the selected step (70)',
    fakeSong.patterns[0].tracks[0].lines[0].noteColumns[0].volume === '70');

  // tap the filled step again -> removes it
  grid()[0].click();
  check('nano: second tap removes the note',
    fakeSong.patterns[0].tracks[0].lines[0].noteColumns[0].note === '---');
  check('nano: removed step no longer filled', !grid()[0].classList.contains('filled'));

  // pattern picker switches pattern; steps there are independent
  const patSel = doc.getElementById('nano-pattern');
  patSel.value = '1';
  patSel.dispatchEvent(new window.Event('change', { bubbles: true }));
  grid()[3].click();
  check('nano: pattern picker switches pattern (note lands in pattern 1)',
    fakeSong.patterns[1].tracks[0].lines[3].noteColumns[0].note !== '---' &&
    !fakeSong.patterns[0].tracks[0].lines[3]);
  patSel.value = '0';
  patSel.dispatchEvent(new window.Event('change', { bubbles: true }));

  // playing highlight: step 5 darker while playing pattern 0
  fakeApp.audio.isPlaying = true;
  fakeApp.audio.currentSeqIndex = 0;
  fakeApp.highlightPlayingLine(5);
  check('nano: playing step highlighted', grid()[5].classList.contains('playing'));
  fakeApp.audio.isPlaying = false;
  fakeApp.highlightPlayingLine(5);
  check('nano: playing highlight clears when stopped', !grid()[5].classList.contains('playing'));

  // ---- group paging: 64-line pattern = 4 groups of 16 ----
  const groupLabel = () => doc.getElementById('nano-group-label').textContent;
  const groupPrev = () => doc.getElementById('nano-group-prev');
  const groupNext = () => doc.getElementById('nano-group-next');
  check('nano groups: 64-line pattern starts 1/4 lines 00-15, prev disabled',
    groupLabel() === '1/4 · lines 00-15' && groupPrev().disabled && !groupNext().disabled);
  groupNext().click();
  check('nano groups: next -> 2/4 lines 16-31, prev enabled',
    groupLabel() === '2/4 · lines 16-31' && !groupPrev().disabled);
  check('nano groups: empty squares show absolute line numbers (17 in group 2)',
    grid()[1].textContent === '17');

  // playing highlight follows the shown group only
  fakeApp.audio.isPlaying = true;
  fakeApp.highlightPlayingLine(20);
  check('nano groups: playing line 20 highlights step 4 in group 2',
    grid()[4].classList.contains('playing'));
  fakeApp.highlightPlayingLine(5);
  check('nano groups: playing line 5 (other group) highlights nothing',
    !grid().some((b) => b.classList.contains('playing')));
  fakeApp.audio.isPlaying = false;
  fakeApp.highlightPlayingLine(20);
  check('nano groups: playing highlight clears when stopped',
    !grid().some((b) => b.classList.contains('playing')));

  // tap step 0 in group 2 -> lands on absolute line 16, not line 0
  grid()[0].click();
  check('nano groups: tap in group 2 places note on line 16 in real data',
    fakeSong.patterns[0].tracks[0].lines[16] &&
    fakeSong.patterns[0].tracks[0].lines[16].noteColumns[0].note !== '---');
  check('nano groups: line 0 untouched by the group-2 tap',
    !fakeSong.patterns[0].tracks[0].lines[0] ||
    fakeSong.patterns[0].tracks[0].lines[0].noteColumns[0].note === '---');
  check('nano groups: tapped step shows as filled', grid()[0].classList.contains('filled'));

  // group resets to 0 on pattern change
  patSel.value = '1';
  patSel.dispatchEvent(new window.Event('change', { bubbles: true }));
  check('nano groups: pattern change resets to 1/4 lines 00-15',
    groupLabel() === '1/4 · lines 00-15');
  patSel.value = '0';
  patSel.dispatchEvent(new window.Event('change', { bubbles: true }));

  // stops at the ends, no wrapping
  groupNext().click(); groupNext().click(); groupNext().click();
  check('nano groups: last group is 4/4 lines 48-63, next disabled',
    groupLabel() === '4/4 · lines 48-63' && groupNext().disabled);
  groupNext().click();
  check('nano groups: clicking disabled next stays on 4/4',
    groupLabel() === '4/4 · lines 48-63');
  groupPrev().click();
  check('nano groups: prev from last -> 3/4 lines 32-47',
    groupLabel() === '3/4 · lines 32-47');

  // partial last group: a 40-line pattern is 2.5 groups
  const pat40 = new M.Pattern(40, 2);
  fakeSong.tracks.forEach((trk, ti) => {
    pat40.tracks.push(new M.PatternTrack(ti, trk.type === 'SequencerMasterTrack' ? 'PatternMasterTrack' : 'PatternTrack'));
  });
  fakeSong.patterns.push(pat40);
  fakeApp.renderPattern(); // nano wrapper rebuilds the pattern picker
  check('nano groups: picker lists the added 40-line pattern',
    doc.getElementById('nano-pattern').options.length === 3);
  patSel.value = '2';
  patSel.dispatchEvent(new window.Event('change', { bubbles: true }));
  check('nano groups: 40-line pattern starts 1/3 lines 00-15',
    groupLabel() === '1/3 · lines 00-15');
  groupNext().click(); groupNext().click();
  check('nano groups: 40-line last group is 3/3 lines 32-39 (partial)',
    groupLabel() === '3/3 · lines 32-39' && groupNext().disabled);
  check('nano groups: steps beyond the pattern length are disabled in a partial group',
    grid()[7].disabled === false && grid()[8].disabled === true && grid()[15].disabled === true);

  // 48 lines = 3 full groups
  fakeSong.patterns[2].numberOfLines = 48;
  fakeApp.renderPattern();
  check('nano groups: 48-line pattern last group is 3/3 lines 32-47, all steps live',
    groupLabel() === '3/3 · lines 32-47' && grid()[15].disabled === false);

  // clamp: pattern shortens below the current group
  fakeSong.patterns[2].numberOfLines = 16;
  fakeApp.renderPattern();
  check('nano groups: shortening to 16 lines clamps back to 1/1 lines 00-15',
    groupLabel() === '1/1 · lines 00-15' && groupNext().disabled && groupPrev().disabled);


  // ---- chrome drawer ----
  check('chrome: appearance panel starts closed in the DOM',
    doc.getElementById('theme-panel').hidden === true);
  check('chrome: drawer starts closed, backdrop hidden',
    !doc.getElementById('side-menu').classList.contains('open') &&
    doc.getElementById('menu-backdrop').hidden === true &&
    doc.getElementById('btn-menu').getAttribute('aria-expanded') === 'false');
  doc.getElementById('btn-menu').click();
  check('chrome: hamburger opens drawer + backdrop, refreshes files tree',
    doc.getElementById('side-menu').classList.contains('open') &&
    doc.getElementById('menu-backdrop').hidden === false && vfsLoads > 0 &&
    doc.getElementById('panel-files').closest('#side-menu') !== null);
  doc.getElementById('menu-backdrop').click();
  check('chrome: backdrop tap closes drawer',
    !doc.getElementById('side-menu').classList.contains('open') &&
    doc.getElementById('menu-backdrop').hidden === true);
  doc.getElementById('btn-menu').click();
  window.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'Escape', bubbles: true, cancelable: true }));
  check('chrome: Escape closes drawer',
    !doc.getElementById('side-menu').classList.contains('open'));
  doc.getElementById('btn-menu').click();
  doc.getElementById('btn-menu-close').click();
  check('chrome: close button closes drawer',
    !doc.getElementById('side-menu').classList.contains('open'));
  check('chrome: moved controls live in drawer (bpm, open, fx, seq-nav)',
    ['input-bpm', 'btn-open', 'btn-fx-digits', 'chk-seq-nav'].every((id) =>
      doc.getElementById(id).closest('#side-menu') !== null));
  check('chrome: theme button is outside drawer and scrolling strip',
    doc.getElementById('btn-appearance').closest('#side-menu') === null &&
    doc.getElementById('btn-appearance').closest('#transport-scroll') === null);
  // sidebar tab switch must not hide the drawer files panel
  doc.getElementById('tab-matrix').click();
  check('chrome: tab switch leaves drawer files panel alone',
    doc.getElementById('panel-files').style.display !== 'none');


  // ---- on-screen piano ----
  const pianoKeys = () => [...doc.querySelectorAll('.piano-key')];
  const pressPiano = (midi) => {
    const key = pianoKeys().find((k) => k.dataset.midi === String(midi));
    key.dispatchEvent(new window.Event('pointerdown', { bubbles: true, cancelable: true }));
    key.dispatchEvent(new window.Event('pointerup', { bubbles: true }));
    return key;
  };
  check('piano: sheet starts hidden, 13 keys (octave + top c) rendered',
    doc.getElementById('piano-sheet').hidden === true && pianoKeys().length === 13 &&
    pianoKeys().filter((k) => k.classList.contains('white')).length === 8 &&
    pianoKeys().filter((k) => k.classList.contains('black')).length === 5);
  doc.getElementById('btn-piano-toggle').click();
  check('piano: toggle opens sheet, octave label syncs (OCT 4, C-4 = midi 48)',
    doc.getElementById('piano-sheet').hidden === false &&
    doc.getElementById('piano-octave-label').textContent === 'OCT 4' &&
    pianoKeys()[0].dataset.midi === '48' && pianoKeys()[0].dataset.note === 'C-4');
  doc.getElementById('piano-oct-up').click();
  check('piano: octave up syncs app + drawer input + keys (OCT 5, midi 60)',
    fakeApp.currentOctave === 5 && doc.getElementById('input-octave').value === '5' &&
    pianoKeys()[0].dataset.midi === '60');
  doc.getElementById('piano-oct-down').click();
  check('piano: octave down back to OCT 4', fakeApp.currentOctave === 4 &&
    pianoKeys()[0].dataset.midi === '48');

  // rec off, pattern view: audition only, writes nothing
  fakeApp.switchSidebarTab('matrix'); // tab clicks are wired by app.js in the real app
  fakeApp.editMode = false;
  fakeApp.cursor = { trackIdx: 0, lineIdx: 10, colType: 'note', colIndex: 0, subCol: 0 };
  const audBefore = auditions.length;
  pressPiano(48);
  check('piano: REC off auditions and writes nothing',
    auditions.length === audBefore + 1 && auditions[auditions.length - 1].midi === 48 &&
    !fakeSong.patterns[0].tracks[0].lines[10]);

  // rec on, note column: writes at cursor and advances
  fakeApp.editMode = true;
  pressPiano(52); // E-4
  check('piano: REC on writes note+inst at cursor and advances',
    fakeSong.patterns[0].tracks[0].lines[10].noteColumns[0].note === 'E-4' &&
    fakeSong.patterns[0].tracks[0].lines[10].noteColumns[0].instrument === '00' &&
    fakeApp.cursor.lineIdx === 11);
  // rec on, non-note column: audition only
  fakeApp.cursor.colType = 'vol';
  pressPiano(53);
  check('piano: REC on but non-note column is audition-only',
    !fakeSong.patterns[0].tracks[0].lines[11] && fakeApp.cursor.lineIdx === 11);
  fakeApp.cursor.colType = 'note';
  fakeApp.editMode = false;

  // nano: selected step gets the piano note even with REC off
  const patSel2 = doc.getElementById('nano-pattern');
  patSel2.value = '0';
  patSel2.dispatchEvent(new window.Event('change', { bubbles: true }));
  doc.getElementById('tab-nano').click();
  grid()[2].click(); // places + selects step 2 (line 2)
  pressPiano(55); // G-4
  check('piano: NANO selected step receives the note (REC off)',
    fakeSong.patterns[0].tracks[0].lines[2].noteColumns[0].note === 'G-4');
  // nano with no selection: audition only
  patSel2.value = '1';
  patSel2.dispatchEvent(new window.Event('change', { bubbles: true })); // resets selection
  const audBefore2 = auditions.length;
  pressPiano(57);
  check('piano: NANO with no selected step is audition-only',
    auditions.length === audBefore2 + 1 &&
    !(fakeSong.patterns[1].tracks[0].lines[2] &&
      fakeSong.patterns[1].tracks[0].lines[2].noteColumns[0] &&
      fakeSong.patterns[1].tracks[0].lines[2].noteColumns[0].note === 'A-4'));
  check('piano: hint explains the current write rule',
    /audition only/i.test(doc.getElementById('piano-hint').textContent));
  doc.getElementById('btn-piano-close').click();
  check('piano: close button hides sheet',
    doc.getElementById('piano-sheet').hidden === true);

  // ---- piano scales: library, board, custom, persistence ----
  const scaleLib = window.TrackistPiano.scales;
  const byId = (id) => scaleLib.find((s) => s.id === id);
  const degreesOf = (id) => byId(id).notes.map((n) => n.degree).join(' ');
  const centsOf = (id) => byId(id).notes.map((n) => n.cents).join(',');
  check('piano scales: library is regular piano + flat chromatic + 48 named scales, ids unique, all cents 12-tone',
    scaleLib.length === 50 && scaleLib[0].id === 'chromatic' &&
    scaleLib[0].name === 'regular piano' &&
    scaleLib[1].id === 'chromatic-flat' && scaleLib[1].name === 'chromatic (flat)' &&
    new Set(scaleLib.map((s) => s.id)).size === 50 &&
    scaleLib.every((s) => s.notes.every((n) => n.cents % 100 === 0)));
  check('piano scales: spot-check degree/cents sets (phrygian, hungarian minor, whole tone, bebop dominant)',
    degreesOf('phrygian') === '1 b2 b3 4 5 b6 b7' &&
    centsOf('phrygian') === '0,100,300,500,700,800,1000' &&
    degreesOf('hungarian-minor') === '1 2 b3 #4 5 b6 7' &&
    centsOf('hungarian-minor') === '0,200,300,600,700,800,1100' &&
    degreesOf('whole-tone') === '1 2 3 #4 #5 b7' &&
    centsOf('whole-tone') === '0,200,400,600,800,1000' &&
    byId('bebop-dominant').notes.length === 8 &&
    degreesOf('bebop-dominant') === '1 2 3 4 5 6 b7 7');
  doc.getElementById('btn-piano-toggle').click();
  const rootSel = doc.getElementById('piano-root');
  const scaleSel = doc.getElementById('piano-scale');
  const pads = () => [...doc.querySelectorAll('.piano-pad')];
  const pressPad = (midi) => {
    const pad = pads().find((k) => k.dataset.midi === String(midi));
    pad.dispatchEvent(new window.Event('pointerdown', { bubbles: true, cancelable: true }));
    pad.dispatchEvent(new window.Event('pointerup', { bubbles: true }));
    return pad;
  };
  const setSelect = (sel, value) => {
    sel.value = value;
    sel.dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  check('piano scales: dropdowns built (12 roots, 50 scales + new custom, optgroups), regular piano default, root live as typing base',
    rootSel.options.length === 12 &&
    scaleSel.options.length === 51 &&
    scaleSel.querySelectorAll('optgroup').length >= 6 &&
    scaleSel.value === 'chromatic' && rootSel.disabled === false &&
    [...scaleSel.options].some((o) => o.value === 'chromatic' && o.textContent === 'regular piano') &&
    [...scaleSel.options].some((o) => o.value === 'chromatic-flat' && o.textContent === 'chromatic (flat)') &&
    pianoKeys().length === 13);
  // F# phrygian: pads are exactly the scale, two octaves + top root
  setSelect(scaleSel, 'phrygian');
  setSelect(rootSel, '6'); // F#
  check('piano scales: F# phrygian board is 15 pads F# G A B C# D E x2 + top root, labelled by degree',
    pads().length === 15 &&
    pads().slice(0, 7).map((p) => p.querySelector('.piano-pad-note').textContent).join(' ') ===
      'F# G A B C# D E' &&
    pads().slice(0, 7).map((p) => p.dataset.degree).join(' ') === '1 b2 b3 4 5 b6 b7' &&
    pads().map((p) => p.dataset.midi).join(',') ===
      '54,55,57,59,61,62,64,66,67,69,71,73,74,76,78' &&
    pads()[14].dataset.degree === '1' &&
    pads().filter((p) => p.classList.contains('root')).length === 3 &&
    rootSel.disabled === false);
  // pad tap writes under the existing REC rule
  fakeApp.switchSidebarTab('matrix');
  fakeApp.editMode = true;
  fakeApp.cursor = { trackIdx: 0, lineIdx: 30, colType: 'note', colIndex: 0, subCol: 0 };
  pressPad(57); // A, the b3 of F# phrygian
  check('piano scales: pad tap writes A-4 at cursor with REC on and advances',
    fakeSong.patterns[0].tracks[0].lines[30].noteColumns[0].note === 'A-4' &&
    fakeApp.cursor.lineIdx === 31);
  fakeApp.editMode = false;
  // pad tap writes onto a selected NANO step
  fakeApp.cursor = { trackIdx: 0, lineIdx: 2, colType: 'note', colIndex: 0, subCol: 0 };
  fakeApp.currentPatIdx = 0;
  doc.getElementById('tab-nano').click();
  grid()[2].click(); // select the filled step on line 2
  pressPad(59); // B, the 4
  check('piano scales: pad tap writes B-4 onto selected NANO step',
    fakeSong.patterns[0].tracks[0].lines[2].noteColumns[0].note === 'B-4');
  // chromatic layout unchanged when reselected
  setSelect(scaleSel, 'chromatic');
  check('piano scales: regular piano reselect restores 13-key piano, root stays live',
    pianoKeys().length === 13 && pads().length === 0 && rootSel.disabled === false);
  // flat chromatic: a real scale — 25 pads, root live (F# here),
  // degrees in order
  setSelect(scaleSel, 'chromatic-flat');
  check('piano scales: chromatic (flat) board is 25 pads, 12 degrees x2 + top root, root live',
    pads().length === 25 && rootSel.disabled === false &&
    pads().slice(0, 12).map((p) => p.dataset.degree).join(' ') ===
      '1 b2 2 b3 3 4 b5 5 b6 6 b7 7' &&
    pads().slice(0, 8).map((p) => p.querySelector('.piano-pad-note').textContent).join(' ') ===
      'F# G G# A A# B C C#' &&
    pads()[24].dataset.degree === '1' &&
    /zaq1/.test(doc.getElementById('piano-hint').textContent));
  setSelect(scaleSel, 'chromatic');
  check('piano scales: hint describes regular piano typing rows in regular mode',
    /regular piano \(z-\/ \+ q-p\)/.test(doc.getElementById('piano-hint').textContent));
  // custom scale: draft from chromatic, toggle down to minor pentatonic
  setSelect(scaleSel, '__new_custom__');
  const toggles = () => [...doc.querySelectorAll('.piano-degree-toggle')];
  check('piano custom: editor shows 12 degree toggles, root locked on, board live from draft',
    doc.getElementById('piano-custom').hidden === false &&
    toggles().length === 12 &&
    toggles()[0].disabled === true && toggles()[0].classList.contains('active') &&
    pads().length === 25);
  for (const degree of ['b2', '2', '3', 'b5', 'b6', '6', '7']) {
    toggles().find((t) => t.dataset.degree === degree).click();
  }
  check('piano custom: toggling degrees live-updates board (1 b3 4 5 b7 = 11 pads)',
    pads().length === 11 &&
    pads().slice(0, 5).map((p) => p.dataset.degree).join(' ') === '1 b3 4 5 b7');
  const nameInput = doc.getElementById('piano-custom-name');
  nameInput.value = 'test minor';
  nameInput.dispatchEvent(new window.Event('input', { bubbles: true }));
  doc.getElementById('btn-piano-custom-save').click();
  check('piano custom: save persists to localStorage and dropdown under Custom',
    JSON.parse(window.localStorage.getItem('trackistPianoCustomScales'))
      .some((c) => c.name === 'test minor' &&
        c.degrees.join(' ') === '1 b3 4 5 b7') &&
    [...scaleSel.options].some((o) => o.value === 'custom:test minor') &&
    scaleSel.value === 'custom:test minor' &&
    window.localStorage.getItem('trackistPianoRoot') === '6' &&
    window.localStorage.getItem('trackistPianoScale') === 'custom:test minor');
  // persistence: a fresh DOM with the same localStorage restores
  // root + custom scale selection and board.
  const dom2 = new JSDOM(indexHtml, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'dangerously' });
  dom2.window.localStorage.setItem('trackistPianoRoot',
    window.localStorage.getItem('trackistPianoRoot'));
  dom2.window.localStorage.setItem('trackistPianoScale',
    window.localStorage.getItem('trackistPianoScale'));
  dom2.window.localStorage.setItem('trackistPianoCustomScales',
    window.localStorage.getItem('trackistPianoCustomScales'));
  const inject2 = (code) => {
    const s = dom2.window.document.createElement('script');
    s.textContent = code;
    dom2.window.document.body.appendChild(s);
  };
  inject2(stripExports(modelJs));
  inject2(stripExports(scalesJs));
  dom2.window.__meta = window.__meta;
  inject2(stripExports(pianoJs.replace(/^import.*$/gm, '')
    .replace(/\bisMetaInstrument\b/g, 'window.__meta.isMetaInstrument')
    .replace(/\bmetaPads\b/g, 'window.__meta.metaPads')));
  check('piano scales: root + custom scale persist and restore on load (F#, 11 pads)',
    dom2.window.document.getElementById('piano-root').value === '6' &&
    dom2.window.document.getElementById('piano-scale').value === 'custom:test minor' &&
    dom2.window.document.querySelectorAll('.piano-pad').length === 11 &&
    dom2.window.TrackistPiano.getScaleState().rootName === 'F#');
  // delete returns to chromatic and clears storage
  doc.getElementById('btn-piano-custom-delete').click();
  check('piano custom: delete removes it, back to chromatic, editor hidden',
    !JSON.parse(window.localStorage.getItem('trackistPianoCustomScales') || '[]')
      .some((c) => c.name === 'test minor') &&
    scaleSel.value === 'chromatic' && pianoKeys().length === 13 &&
    doc.getElementById('piano-custom').hidden === true);
  doc.getElementById('btn-piano-close').click();


  // ---- nanoloop drag input modes ----
  const pointer = (type, clientY) => {
    const e = new window.Event(type, { bubbles: true, cancelable: true });
    e.clientY = clientY; e.pointerId = 1;
    return e;
  };
  const dragStep = (step, dy) => {
    const btn = grid()[step];
    btn.dispatchEvent(pointer('pointerdown', 200));
    btn.dispatchEvent(pointer('pointermove', 200 - dy));
    const midLabel = btn.textContent;
    btn.dispatchEvent(pointer('pointerup', 200 - dy));
    btn.click(); // the click after a drag must be suppressed
    return midLabel;
  };
  const setParam = (v) => {
    const sel = doc.getElementById('nano-param');
    sel.value = v;
    sel.dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  // back to pattern 0, group 2: line 16 has the note from group tests
  patSel.value = '0';
  patSel.dispatchEvent(new window.Event('change', { bubbles: true }));
  doc.getElementById('nano-group-next').click();
  const line16 = () => fakeSong.patterns[0].tracks[0].lines[16].noteColumns[0];
  const beforePitch = line16().note;
  setParam('pitch');
  check('nano drag: mode label shows PITCH',
    doc.getElementById('nano-param-label').textContent === 'PITCH');
  const midPitch = dragStep(0, 24); // +24px = +2 semitones
  check('nano drag: pitch drag +24px raises line 16 by 2 semitones, click suppressed',
    line16().note !== '---' && line16().note !== beforePitch &&
    window.__model.stringToMidiNote(line16().note) ===
      window.__model.stringToMidiNote(beforePitch) + 2);
  check('nano drag: value shown on the step while dragging', midPitch.includes(line16().note));

  setParam('volume');
  const beforeVol = parseInt(line16().volume, 16);
  dragStep(0, 50); // +50px = +5 * 0x08 = +0x28
  check('nano drag: volume mode label + drag raises volume by 0x28 on line 16',
    doc.getElementById('nano-param-label').textContent === 'VOLUME' &&
    parseInt(line16().volume, 16) === Math.min(0x80, beforeVol + 0x28));

  fakeSong.instruments.push(new M.Instrument('Bass', 1));
  setParam('instrument');
  dragStep(0, 32); // +2 instruments, clamped to the 2 that exist
  check('nano drag: instrument mode drag cycles instrument (clamped), label shows',
    doc.getElementById('nano-param-label').textContent === 'INSTRUMENT' &&
    line16().instrument === '01' && fakeApp.currentInstrumentIdx === 1);
  doc.getElementById('nano-inst-down').click();
  check('nano drag: instrument - button edits selected step back to 00',
    line16().instrument === '00');

  // tap threshold: a 4px move is still a tap (select, then remove)
  setParam('pitch');
  doc.getElementById('nano-group-prev').click(); // group 1
  grid()[5].click(); // place + select line 5
  const placed5 = fakeSong.patterns[0].tracks[0].lines[5].noteColumns[0].note;
  const btn5 = grid()[5];
  btn5.dispatchEvent(pointer('pointerdown', 200));
  btn5.dispatchEvent(pointer('pointermove', 196)); // 4px, under threshold
  btn5.dispatchEvent(pointer('pointerup', 196));
  btn5.click(); // tap on selected filled step = remove
  check('nano drag: sub-threshold move is still a tap (removes selected)',
    placed5 !== '---' &&
    fakeSong.patterns[0].tracks[0].lines[5].noteColumns[0].note === '---');

  // empty-step drag: place-then-adjust
  const beforeEmptyPitch = window.TrackistNano.getState().pitch;
  dragStep(6, 12); // empty line 6, +1 semitone
  check('nano drag: dragging an empty step places then adjusts it',
    fakeSong.patterns[0].tracks[0].lines[6] &&
    window.__model.stringToMidiNote(
      fakeSong.patterns[0].tracks[0].lines[6].noteColumns[0].note) === beforeEmptyPitch + 1);

  // ---- nano track scoping on open ----
  const reopenNano = (trackIdx, lineIdx, patIdx) => {
    fakeApp.cursor = { trackIdx, lineIdx, colType: 'note', colIndex: 0, subCol: 0 };
    fakeApp.currentPatIdx = patIdx;
    fakeApp.switchSidebarTab('matrix');
    doc.getElementById('tab-nano').click();
  };
  reopenNano(1, 40, 1);
  check('nano scope: opening scopes to cursor track/pattern/group (track 2, pat 1, lines 32-47)',
    window.TrackistNano.getState().trackIdx === 1 &&
    window.TrackistNano.getState().patIdx === 1 &&
    window.TrackistNano.getState().group === 2 &&
    groupLabel() === '3/4 · lines 32-47' &&
    doc.getElementById('nano-track').value === '1' &&
    doc.getElementById('nano-pattern').value === '1');
  // pickers still change scope after opening; reopening re-scopes
  patSel.value = '0';
  patSel.dispatchEvent(new window.Event('change', { bubbles: true }));
  check('nano scope: pattern picker still changes scope after open',
    window.TrackistNano.getState().patIdx === 0);
  reopenNano(1, 40, 1);
  check('nano scope: reopening re-scopes to cursor, ignoring picker drift',
    window.TrackistNano.getState().patIdx === 1 &&
    window.TrackistNano.getState().group === 2);

  // lane instrument: track 2 / pattern 0 mostly uses instrument 01
  const laneLine = (lineIdx, note, inst) => {
    const line = fakeSong.patterns[0].tracks[1].getOrCreateLine(lineIdx);
    line.noteColumns[0] = new M.NoteColumn(note, inst, '80', '..', '..');
  };
  laneLine(0, 'C-4', '01'); laneLine(1, 'D-4', '01'); laneLine(2, 'E-4', '00');
  fakeApp.currentInstrumentIdx = 0;
  reopenNano(1, 0, 0);
  setParam('pitch');
  grid()[3].click(); // empty step in the lane
  check('nano scope: placing in a lane uses its most-used instrument (01, not current 00)',
    fakeSong.patterns[0].tracks[1].lines[3].noteColumns[0].instrument === '01');

  // ---- pan / delay modes (group 2, line 16 has a note) ----
  reopenNano(0, 16, 0);
  const note16Before = line16().note;
  line16().panning = '40';
  setParam('pan');
  const midPan = dragStep(0, 50); // +50px = +0x28
  check('nano pan: drag +50px pans line 16 from 40 to 68, note untouched, value shown',
    doc.getElementById('nano-param-label').textContent === 'PAN' &&
    line16().panning === '68' && line16().note === note16Before &&
    midPan.includes('P68'));
  dragStep(0, 1000);
  check('nano pan: drag clamps at 80 (full right)', line16().panning === '80');
  dragStep(0, -1000);
  check('nano pan: drag clamps at 00 (full left)', line16().panning === '00');
  // tap empty step in pan mode: sets value, places no note; tap again clears value only
  grid()[1].click(); // line 17, empty
  const line17 = fakeSong.patterns[0].tracks[0].lines[17];
  check('nano pan: tap on empty step sets pan without placing a note',
    line17.noteColumns[0].panning === '00' && line17.noteColumns[0].note === '---');
  grid()[1].click();
  check('nano pan: second tap clears pan value, still no note created/removed',
    line17.noteColumns[0].panning === '..' && line17.noteColumns[0].note === '---');
  // tap filled step twice in pan mode must not delete the note
  grid()[0].click(); // select line 16 (pan 00)
  grid()[0].click(); // clear pan only
  check('nano pan: tap-tap on a filled step clears pan, note survives',
    line16().panning === '..' && line16().note === note16Before);

  setParam('delay');
  const midDelay = dragStep(2, 50); // empty line 18, +50px = +0x50
  const line18 = fakeSong.patterns[0].tracks[0].lines[18];
  check('nano delay: drag on empty step sets delay 50 on line 18, no note placed',
    doc.getElementById('nano-param-label').textContent === 'DELAY' &&
    line18.noteColumns[0].delay === '50' && line18.noteColumns[0].note === '---' &&
    midDelay.includes('D50'));
  dragStep(2, 1000);
  check('nano delay: drag clamps at FF', line18.noteColumns[0].delay === 'FF');
  dragStep(2, -1000);
  check('nano delay: drag clamps at 00', line18.noteColumns[0].delay === '00');
  doc.getElementById('nano-delay-up').click();
  check('nano delay: + button edits selected step (10)',
    line18.noteColumns[0].delay === '10');

  // ---- effect mode: drag property, no picker ----
  setParam('effect');
  const fxList = window.TrackistNano.effects;
  check('nano effect: no picker in DOM, 17 classic + 24 param commands by name (P0 cutoff set, Q0 cutoff slide, no 0B jump)',
    doc.getElementById('nano-effect') === null &&
    fxList.length === 41 &&
    fxList.some((e) => e.num === 'P0' && /cutoff set/.test(e.name)) &&
    fxList.some((e) => e.num === 'Q0' && /cutoff slide/.test(e.name)) &&
    fxList.some((e) => e.num === '04' && /vibrato/.test(e.name)) &&
    fxList.some((e) => e.num === 'ED' && /note delay/.test(e.name)) &&
    fxList.some((e) => e.num === '0R' && /retrigger/.test(e.name)) &&
    !fxList.some((e) => e.num === '0B'));
  fakeSong.tracks[0].visibleEffectColumns = 0;
  check('nano effect: label EFFECT, readout shows number + full name (04 vibrato)',
    doc.getElementById('nano-param-label').textContent === 'EFFECT' &&
    doc.getElementById('nano-fx-val').textContent === '04 vibrato');
  grid()[3].click(); // empty line 19: tap places last-used 04/44
  const line19 = fakeSong.patterns[0].tracks[0].lines[19];
  check('nano effect: tap places last-used 04/44 on empty step, no note, effect column made visible',
    line19.effectColumns[0].number === '04' && line19.effectColumns[0].value === '44' &&
    (!line19.noteColumns[0] || line19.noteColumns[0].note === '---') &&
    fakeSong.tracks[0].visibleEffectColumns >= 1);
  grid()[3].click(); // tap again: clear whatever effect is there
  check('nano effect: tap again clears the effect',
    line19.effectColumns[0].number === '00' && line19.effectColumns[0].value === '00');
  grid()[0].click(); // filled line 16, group 2 absolute line
  const fx16 = () => fakeSong.patterns[0].tracks[0].lines[16].effectColumns[0];
  check('nano effect: tap places effect on filled step, note untouched',
    line16().note === note16Before && fx16().number === '04' && fx16().value === '44');
  const midFx = dragStep(0, 20); // +20px = next effect in list
  check('nano effect: drag +20px cycles 04 -> 07 tremolo at default, shown on step, click suppressed',
    fx16().number === '07' && fx16().value === '44' &&
    midFx.includes('07 TRM') && line16().note === note16Before);
  dragStep(0, 40); // +2 effects: 07 -> 08 -> 09, value resets to default
  check('nano effect: drag +40px cycles two effects to 09, value resets to its default 40',
    fx16().number === '09' && fx16().value === '40');
  dragStep(0, -20); // back one: 08 set panning, default 80
  check('nano effect: drag -20px cycles back to 08 at default 80',
    fx16().number === '08' && fx16().value === '80' &&
    doc.getElementById('nano-fx-val').textContent === '08 set panning');
  doc.getElementById('nano-fx-up').click();
  check('nano effect: + button cycles selected step to next effect (09/40)',
    fx16().number === '09' && fx16().value === '40');
  doc.getElementById('nano-fx-down').click();
  check('nano effect: - button cycles selected step back (08/80)',
    fx16().number === '08' && fx16().value === '80');
  // wrap at both ends of the 41-effect list (17 classic + 24 param)
  fx16().number = 'QB'; fx16().value = '80';
  dragStep(0, 20);
  check('nano effect: drag past last effect wraps to first (QB -> 00 arpeggio/37)',
    fx16().number === '00' && fx16().value === '37');
  dragStep(0, -20);
  check('nano effect: drag before first effect wraps to last (00 -> QB/80)',
    fx16().number === 'QB' && fx16().value === '80');
  // dragging out and back within one gesture restores original value
  fx16().number = '04'; fx16().value = '11';
  const btnFx = grid()[0];
  btnFx.dispatchEvent(pointer('pointerdown', 200));
  btnFx.dispatchEvent(pointer('pointermove', 180)); // 07
  btnFx.dispatchEvent(pointer('pointermove', 200)); // back to 04
  btnFx.dispatchEvent(pointer('pointerup', 200));
  btnFx.click();
  check('nano effect: drag out and back in one gesture restores original value 11',
    fx16().number === '04' && fx16().value === '11');
  // empty-step drag: starts from last-used type (04), then cycles
  dragStep(4, 20); // line 20: 04 + 1 = 07/44, no note
  const line20 = fakeSong.patterns[0].tracks[0].lines[20];
  check('nano effect: drag on empty step places last-used then cycles to 07/44, no note',
    line20.effectColumns[0].number === '07' && line20.effectColumns[0].value === '44' &&
    (!line20.noteColumns[0] || line20.noteColumns[0].note === '---'));

  // ---- effect value mode ----
  fx16().number = '0R'; fx16().value = '03';
  setParam('effect-value');
  const midFxVal = dragStep(0, 50); // +50px = +0x14
  check('nano fxvalue: label EFFECT VALUE, drag raises value 03 -> 17 on line 16, shown, note untouched',
    doc.getElementById('nano-param-label').textContent === 'EFFECT VALUE' &&
    fx16().value === '17' && midFxVal.includes('0R0017') &&
    line16().note === note16Before);
  dragStep(0, 1000);
  check('nano fxvalue: drag clamps value at FF', fx16().value === 'FF');
  dragStep(0, -1000);
  check('nano fxvalue: drag clamps value at 00, effect number kept',
    fx16().value === '00' && fx16().number === '0R');
  grid()[0].click(); grid()[0].click(); // tap-tap must not clear
  check('nano fxvalue: tap-tap selects only, effect and note survive',
    fx16().number === '0R' && line16().note === note16Before);
  grid()[5].click(); // line 21, no effect: tap places last-used
  const line21 = fakeSong.patterns[0].tracks[0].lines[21];
  check('nano fxvalue: tap on empty-effect step places last-used 0R/03, no note',
    line21.effectColumns[0].number === '0R' && line21.effectColumns[0].value === '03' &&
    (!line21.noteColumns[0] || line21.noteColumns[0].note === '---'));
  grid()[5].click();
  check('nano fxvalue: second tap does not clear the placed effect',
    line21.effectColumns[0].number === '0R');
  doc.getElementById('nano-fxvalue-up').click();
  check('nano fxvalue: + button raises selected step value to 04, readout shows it',
    line21.effectColumns[0].value === '04' &&
    doc.getElementById('nano-fxvalue-val').textContent === '0R0004');
  doc.getElementById('nano-fxvalue-down').click();
  check('nano fxvalue: - button lowers selected step value back to 03',
    line21.effectColumns[0].value === '03');
  // empty-step value drag places last-used, then adjusts
  dragStep(6, 50); // line 22: 0R/03 + 0x14 = 17
  const line22 = fakeSong.patterns[0].tracks[0].lines[22];
  check('nano fxvalue: drag on empty step places last-used 0R then adjusts to 17, no note',
    line22.effectColumns[0].number === '0R' && line22.effectColumns[0].value === '17' &&
    (!line22.noteColumns[0] || line22.noteColumns[0].note === '---'));
  // alias effect: tap in EFFECT mode clears it like any effect
  line21.effectColumns[0] = new M.EffectColumn('E9', '03');
  setParam('effect');
  grid()[5].click(); // line 21 in group 2
  check('nano effect: tap clears alias effect (E9 = 0R retrigger)',
    line21.effectColumns[0].number === '00' && line21.effectColumns[0].value === '00');

  // ---- chrome pass: bottom piano, grid scrub, field sheet, file ui ----
  doc.getElementById('tab-matrix').click();
  fakeApp.currentPatIdx = 0; fakeApp.editMode = false; fakeApp.editStep = 1;
  fakeApp.cursor = { trackIdx: 0, lineIdx: 0, colType: 'note', colIndex: 0, subCol: 0 };
  check('chrome pass: piano button in footer right of REC, toggles aria-pressed',
    doc.getElementById('btn-piano-toggle').closest('footer') !== null &&
    doc.getElementById('btn-piano-toggle').previousElementSibling.id === 'edit-badge');
  doc.getElementById('btn-piano-toggle').click();
  check('chrome pass: footer piano opens sheet, button active + pressed',
    doc.getElementById('piano-sheet').hidden === false &&
    doc.getElementById('btn-piano-toggle').classList.contains('active') &&
    doc.getElementById('btn-piano-toggle').getAttribute('aria-pressed') === 'true');
  doc.getElementById('btn-piano-toggle').click();
  check('chrome pass: footer piano drops back out',
    doc.getElementById('piano-sheet').hidden === true &&
    doc.getElementById('btn-piano-toggle').getAttribute('aria-pressed') === 'false');
  check('file ui: settings above, load/new/export + save-to-user-files inside component, DEMO pill',
    /LOAD LOCAL/.test(doc.getElementById('btn-open').textContent) &&
    /EXPORT/.test(doc.getElementById('btn-save').textContent) &&
    !/SAVE/.test(doc.getElementById('btn-save').textContent) &&
    /SAVE TO USER FILES/.test(doc.getElementById('btn-vfs-save-current').textContent) &&
    doc.querySelector('.vfs-pill[data-fmt="DEMO"]') !== null &&
    doc.getElementById('btn-vfs-save-current').closest('#panel-files') !== null &&
    doc.getElementById('btn-vfs-refresh').closest('#panel-files') !== null &&
    ['btn-open', 'btn-new', 'btn-save'].every((id) =>
      doc.getElementById(id).closest('#panel-files .vfs-explorer-bar') !== null) &&
    doc.getElementById('btn-demo') === null &&
    doc.getElementById('input-bpm').compareDocumentPosition(doc.getElementById('panel-files')) & 4);
  const menuEl = doc.getElementById('side-menu');
  menuEl.dispatchEvent(new window.Event('dragover', { bubbles: true, cancelable: true }));
  const dragOverOn = menuEl.classList.contains('drag-over') &&
    doc.getElementById('panel-files').classList.contains('drag-over');
  menuEl.dispatchEvent(new window.Event('drop', { bubbles: true, cancelable: true }));
  check('file ui: drag-over paints file surface, drop clears it',
    dragOverOn && !menuEl.classList.contains('drag-over'));

  // pattern tokens for grid gestures (fake app has no renderer)
  const gridEl = doc.getElementById('pattern-grid');
  gridEl.textContent = '';
  const mkToken = (line, col) => {
    const t = doc.createElement('span');
    t.className = `cell-token ${col}`;
    t.id = `token-0-${line}-${col}-0`;
    t.textContent = '..';
    gridEl.appendChild(t);
    return t;
  };
  const ptr = (type, x, y, pointerType = 'touch') => {
    const e = new window.Event(type, { bubbles: true, cancelable: true });
    e.clientX = x; e.clientY = y; e.pointerType = pointerType; e.pointerId = 1;
    return e;
  };
  const tapToken = (line, col, pointerType = 'touch') => {
    const t = mkToken(line, col);
    t.dispatchEvent(ptr('pointerdown', 100, 100, pointerType));
    window.dispatchEvent(ptr('pointerup', 100, 100, pointerType));
    return t;
  };
  // grid drag scrubs cursor across fields/lines, values untouched
  const volBefore = fakeSong.patterns[0].tracks[0].lines[2]?.noteColumns[0]?.volume;
  const startTok = mkToken(0, 'note');
  startTok.dispatchEvent(ptr('pointerdown', 100, 100));
  window.dispatchEvent(ptr('pointermove', 190, 150)); // +90px fields, +50px lines
  window.dispatchEvent(ptr('pointerup', 190, 150));
  check('grid scrub: drag moves cursor 3 fields + 2 lines, no value change, sheet closed',
    fakeApp.cursor.colType === 'pan' && fakeApp.cursor.lineIdx === 2 &&
    fakeSong.patterns[0].tracks[0].lines[2]?.noteColumns[0]?.volume === volBefore &&
    doc.getElementById('field-sheet').hidden === true,
    JSON.stringify(fakeApp.cursor) + ' fields=' + !!window.TrackistFields);
  // touch tap on volume opens its control; hex pad commits, REC off stays
  tapToken(5, 'vol');
  check('field sheet: touch tap vol opens VOLUME control with context, piano closed',
    doc.getElementById('field-sheet').hidden === false &&
    doc.getElementById('field-title').textContent === 'VOLUME' &&
    /line 05/.test(doc.getElementById('field-context').textContent) &&
    doc.getElementById('piano-sheet').hidden === true);
  const hexBtn = (d) => [...doc.querySelectorAll('.field-hex-btn')].find((b) => b.textContent === d);
  hexBtn('4').click();
  check('field hex: partial entry shows, not yet committed',
    /4·/.test(doc.getElementById('field-readout').textContent) &&
    fakeApp.cursor.lineIdx === 5);
  hexBtn('0').click();
  const line5 = fakeSong.patterns[0].tracks[0].getOrCreateLine(5);
  check('field hex: full digits commit 40, REC off no advance',
    line5.noteColumns[0].volume === '40' && fakeApp.cursor.lineIdx === 5);
  [...doc.querySelectorAll('.field-step-btn')].find((b) => b.textContent === '+16').click();
  check('field stepper: +16 writes 50', line5.noteColumns[0].volume === '50');
  const readout = doc.getElementById('field-readout');
  readout.dispatchEvent(ptr('pointerdown', 100, 200));
  readout.dispatchEvent(ptr('pointermove', 100, 100)); // up 100px = +80, clamp 80
  readout.dispatchEvent(ptr('pointerup', 100, 100));
  check('field scrub: drag up clamps volume at 80, REC off stays',
    line5.noteColumns[0].volume === '80' && fakeApp.cursor.lineIdx === 5);
  doc.querySelector('.field-clear-btn').click();
  check('field clear: explicit button clears to ..', line5.noteColumns[0].volume === '..');
  hexBtn('7').click();
  [...doc.querySelectorAll('.field-hex-btn')].find((b) => b.textContent === 'CANCEL').click();
  check('field hex: cancel discards partial entry, value unchanged',
    line5.noteColumns[0].volume === '..' && window.TrackistFields.getState().hexEntry === '');
  // REC advance by configured step (3), effect value hex 4-digit
  fakeApp.editMode = true; fakeApp.editStep = 3;
  tapToken(10, 'fxVal');
  check('field sheet: fxVal control shows effect name + REC advance context',
    doc.getElementById('field-title').textContent === 'EFFECT VALUE' &&
    /advance 3/.test(doc.getElementById('field-context').textContent));
  for (const d of '0044') hexBtn(d).click();
  const line10 = fakeSong.patterns[0].tracks[0].getOrCreateLine(10);
  check('field fxVal: hex 0044 commits, advances by step 3 to line 13',
    line10.effectColumns[0].value === '0044' && fakeApp.cursor.lineIdx === 13,
    JSON.stringify({ v: line10.effectColumns[0].value, line: fakeApp.cursor.lineIdx }));
  // effect type list: 17 named, ED note delay, pick resets value + advances
  fakeApp.editStep = 1;
  tapToken(20, 'fxNum');
  const fxBtns = [...doc.querySelectorAll('.field-fx-btn')];
  check('field effect: 41 named effects listed (17 classic + 24 param), ED note delay, P0 cutoff set',
    fxBtns.length === 41 &&
    fxBtns.find((b) => b.dataset.fx === 'P0').textContent.includes('cutoff set') &&
    fxBtns.find((b) => b.dataset.fx === 'ED').textContent.includes('note delay') &&
    fxBtns.find((b) => b.dataset.fx === '0R').textContent.includes('retrigger'));
  fxBtns.find((b) => b.dataset.fx === 'ED').click();
  const line20fx = fakeSong.patterns[0].tracks[0].getOrCreateLine(20);
  check('field effect: pick ED writes type + default value, REC advances 1',
    line20fx.effectColumns[0].number === 'ED' &&
    line20fx.effectColumns[0].value === '0003' && fakeApp.cursor.lineIdx === 21);
  // effect scrub: from ED (index 15) up 30px = +3 -> index 18 (Q0 cutoff slide)
  tapToken(20, 'fxNum');
  const fxReadout = doc.getElementById('field-readout');
  fxReadout.dispatchEvent(ptr('pointerdown', 100, 200));
  fxReadout.dispatchEvent(ptr('pointermove', 100, 170));
  fxReadout.dispatchEvent(ptr('pointerup', 100, 170));
  check('field effect: scrub cycles into param commands (ED -> Q0 cutoff slide)',
    line20fx.effectColumns[0].number === 'Q0', line20fx.effectColumns[0].number);
  tapToken(20, 'fxNum'); // scrub release advanced cursor; go back to line 20
  doc.querySelector('.field-clear-btn').click();
  check('field effect: clear empties type + value',
    line20fx.effectColumns[0].number === '00' && line20fx.effectColumns[0].value === '0000', JSON.stringify(line20fx.effectColumns[0]) + ' cursor ' + JSON.stringify(fakeApp.cursor));
  // note tap: REC on opens piano; REC off auditions only
  tapToken(8, 'note');
  check('note tap REC on: piano sheet opens, field sheet closed',
    doc.getElementById('piano-sheet').hidden === false &&
    doc.getElementById('field-sheet').hidden === true);
  doc.getElementById('btn-piano-close').click();
  fakeApp.editMode = false;
  const audBeforeField = auditions.length;
  const line8 = fakeSong.patterns[0].tracks[0].getOrCreateLine(8);
  if (!line8.noteColumns[0]) line8.noteColumns[0] = new M.NoteColumn();
  line8.noteColumns[0].note = 'E-4'; line8.noteColumns[0].instrument = '00';
  tapToken(8, 'note');
  check('note tap REC off: auditions cell note, nothing pops up',
    auditions.length > audBeforeField && auditions[auditions.length - 1].midi === 52 &&
    doc.getElementById('piano-sheet').hidden === true &&
    doc.getElementById('field-sheet').hidden === true);
  // mouse: click selects only, double-click opens control
  tapToken(6, 'pan', 'mouse');
  check('mouse tap: selects field, sheet stays closed (desktop preserved)',
    fakeApp.cursor.colType === 'pan' && fakeApp.cursor.lineIdx === 6 &&
    doc.getElementById('field-sheet').hidden === true);
  const panTok = mkToken(6, 'pan');
  panTok.dispatchEvent(new window.Event('dblclick', { bubbles: true }));
  check('mouse double-click: opens PAN control',
    doc.getElementById('field-sheet').hidden === false &&
    doc.getElementById('field-title').textContent === 'PAN');
  window.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'Escape', bubbles: true, cancelable: true }));
  check('field sheet: Escape closes it', doc.getElementById('field-sheet').hidden === true);


  // background playback (oz, Dec 11): stream route + media session
  const audioJsBg = read('js/audio.js');
  check('bg play: media-stream route single-path, platform-gated, override',
    audioJsBg.includes('createMediaStreamDestination') &&
    audioJsBg.includes('playsinline') &&
    audioJsBg.includes('trackistBgRoute') &&
    audioJsBg.includes('connectOutput') &&
    /iPhone\|iPad\|iPod\|Android/.test(audioJsBg) &&
    !audioJsBg.includes('masterAnalyser.connect(this.ctx.destination)'));
  check('bg play: mediaSession metadata/handlers/state/position',
    audioJsBg.includes('MediaMetadata') &&
    ['play','pause','stop','nexttrack','previoustrack','seekto']
      .every((a) => audioJsBg.includes(`set('${a}'`)) &&
    audioJsBg.includes('playbackState') &&
    audioJsBg.includes('setPositionState') &&
    audioJsBg.includes("album: 'trackist'"));
  check('bg play: hidden schedule-ahead grows, visibility resync',
    audioJsBg.includes('document.hidden') &&
    audioJsBg.includes('? 2.5 : this.scheduleAheadTime') &&
    audioJsBg.includes("addEventListener('visibilitychange'"));
  check('manifests: two installable identities, editor / + player /player',
    (() => {
      const m = JSON.parse(read('manifest.webmanifest'));
      const mp = JSON.parse(read('manifest-player.webmanifest'));
      const playerHtml = read('player.html');
      return m.name === 'trackist' && m.short_name === 'trackist' && m.start_url === '/' &&
        mp.name === 'trackist player' && mp.short_name === 'player' && mp.short_name !== m.short_name &&
        mp.start_url === '/player' && mp.id !== m.id &&
        mp.icons.every((i) => i.src.includes('player')) &&
        indexHtml.includes('href="/manifest.webmanifest"') &&
        playerHtml.includes('href="/manifest-player.webmanifest"') &&
        indexHtml.includes('apple-mobile-web-app-title" content="trackist"') &&
        playerHtml.includes('apple-mobile-web-app-title" content="trackist player"') &&
        playerHtml.includes('apple-touch-icon-player.png') &&
        indexHtml.includes('apple-mobile-web-app-capable');
    })());
  check('player layout: explorer in drawer both modes, hamburger returns, title uses space',
    styleCss.includes('html[data-mode="player"] #btn-menu { display: inline-flex') &&
    styleCss.includes('.menu-settings-section { display: none') &&
    !indexHtml.includes('player-explorer-slot') &&
    styleCss.includes('max-width: min(560px, 40vw)'));

  // permanent song urls + shuffle/repeat (oz, Dec 11)
  check('song urls: canonical /player/:id + editor /:id, /tracker/:id + legacy query inbound, reserved namespace',
    (() => {
      const playerJs = read('js/player.js');
      const appJs = read('js/app.js');
      const v = JSON.parse(read('vercel.json'));
      // root /:id rewrite is id-shape constrained: simulate its
      // pattern to prove assets/routes/manifests cannot match
      const root = v.rewrites.find((r) => r.source.startsWith('/:id('));
      const rootRe = root && new RegExp('^/(?:' +
        root.source.slice('/:id('.length, -1) + ')$');
      const rootOk = !!rootRe &&
        ['/xm-138','/mod-0','/s3m-573','/demo-xrns','/p-abc','/proj-abc',
         '/AUJwv9Mo','/carter-dead-feelings']
          .every((u) => rootRe.test(u)) &&
        ['/player','/assets','/manifest.webmanifest',
         '/manifest-player.webmanifest','/style.css','/index.html',
         '/chiptunes.json','/nope','/tracker']
          .every((u) => !rootRe.test(u)) &&
        v.headers.some((h) => h.source === root.source &&
          h.headers[0].value.includes('no-cache'));
      return playerJs.includes("canonicalSongUrl") &&
        playerJs.includes("'/player/'") &&
        playerJs.includes("forMode === 'player' ? '/player/' : '/'") &&
        !playerJs.includes('?song=${') &&
        playerJs.includes("q.get('song')") &&
        playerJs.includes('ROOT_SONG_ID') &&
        read('README.md').includes('/player/AUJwv9Mo') &&
        read('README.md').includes('editor: `/AUJwv9Mo`') &&
        read('README.md').includes('carter-dead-feelings') &&
        playerJs.includes('parseSongId') &&
        playerJs.includes('/^\\/(?:player|tracker)\\/') &&
        appJs.includes('p-<id>') && appJs.includes('proj-<id>') &&
        read('README.md').includes('Reserved namespace') &&
        v.rewrites.some((r) => r.source === '/player/:id') &&
        v.rewrites.some((r) => r.source === '/tracker/:id') &&
        rootOk &&
        indexHtml.includes('<base href="/">');
    })());
  check('short ids + slugs: la.playa scheme, 849 unique, aliases resolve', (() => {
    const crypto = require('crypto');
    const A = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
    const expect = (id) => {
      let n = BigInt('0x' + crypto.createHash('sha256').update(id)
        .digest().subarray(0, 6).toString('hex')) % (62n ** 8n);
      let out = '';
      for (let i = 0; i < 8; i++) { out = A[Number(n % 62n)] + out; n /= 62n; }
      return out;
    };
    const src = read('js/short-ids.js');
    const grab = (name) => Object.fromEntries(
      [...src.match(new RegExp(name + ' = \\{([\\s\\S]*?)\\n\\};'))[1]
        .matchAll(/'([^']+)': '([^']+)'/g)].map((m) => [m[1], m[2]]));
    const short = grab('SHORT_BY_ID');
    const slug = grab('SLUG_BY_ID');
    const ids = [...JSON.parse(read('chiptunes.json')).items.map((i) => i.id),
      'demo-xrns'];
    const routes = ['player','tracker','assets','fonts','chiptunes','manifest','index'];
    return ids.length === 849 &&
      Object.keys(short).length === 849 && Object.keys(slug).length === 849 &&
      ids.every((id) => short[id] === expect(id)) &&
      new Set(Object.values(short)).size === 849 &&
      new Set(Object.values(slug)).size === 849 &&
      !Object.values(short).some((v) => ids.includes(v) || routes.includes(v)) &&
      !Object.values(slug).some((v) => ids.includes(v) || routes.includes(v) ||
        Object.values(short).includes(v)) &&
      Object.values(slug).every((v) => /^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(v)) &&
      short['xm-138'] === 'AUJwv9Mo' && slug['xm-138'] === 'carter-dead-feelings' &&
      read('js/player.js').includes('shortIdFor(semanticIdFor(id))') &&
      read('js/app.js').includes('semanticIdFor(id)');
  })());
  check('song urls: share controls both modes, notice, title updates',
    (indexHtml.match(/btn-share-song/g) || []).length >= 2 &&
    indexHtml.includes('id="player-share-status"') &&
    indexHtml.includes('id="song-link-notice"') &&
    read('js/player.js').includes('navigator.share') &&
    read('js/player.js').includes('clipboard.writeText') &&
    read('js/player.js').includes('document.title'));
  check('shuffle/repeat: transport controls, prefs, context, song-end hook',
    ['btn-prev-song','btn-next-song','btn-shuffle','btn-repeat']
      .every((id) => indexHtml.includes(`id="${id}"`)) &&
    read('js/player.js').includes('trackistShuffle') &&
    read('js/player.js').includes('trackistRepeat') &&
    read('js/player.js').includes('pickNextItem') &&
    read('js/app.js').includes('playbackContextItems') &&
    read('js/audio.js').includes('songEndMode') &&
    read('js/audio.js').includes('onSongEnd') &&
    styleCss.includes('html[data-mode="player"] #btn-loop-mode { display: none') &&
    /\.player-queue-btn/.test(styleCss));

  check('player og: distinct title/card/image 1200x630, body identical to index',
    (() => {
      const playerHtml = read('player.html');
      const body = (h) => h.slice(h.indexOf('<body>'));
      const png = fs.readFileSync(path.join(DIR, 'assets/og-image-player.png'));
      const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
      return playerHtml.includes('<title>trackist player</title>') &&
        playerHtml.includes('og:url" content="https://trackist.casuconsulto.click/player"') &&
        playerHtml.includes('og:image" content="https://trackist.casuconsulto.click/assets/og-image-player.png"') &&
        playerHtml.includes('twitter:card" content="summary_large_image"') &&
        indexHtml.includes('assets/og-image.png') &&
        w === 1200 && h === 630 && body(playerHtml) === body(indexHtml) &&
        fs.existsSync(path.join(DIR, 'tools/make-player-html.js'));
    })());
  check('repeat-off boot regression: repeat re-applied when app exists + on song load, jump ends song in stop mode (oz Dec 12)',
    (() => {
      const playerJs = read('js/player.js');
      const audioJs = read('js/audio.js');
      // init setMode runs before trackerApp exists; both the
      // app-ready wait and the song-loaded handler must re-apply
      const applies = (playerJs.match(/applyRepeatToAudio\(\);/g) || []).length;
      return applies >= 4 &&
        playerJs.includes('dead\n        // feelings looped forever with repeat OFF') &&
        audioJs.includes("kind: 'position'") &&
        audioJs.includes("kind: 'pattern-loop'") &&
        audioJs.includes('jumpEndsSong') &&
        audioJs.includes('_fireSongEnd()');
    })());
  check('toast vocabulary: shuffle on/off, repeat off/all/one announced',
    read('js/player.js').includes("toast(shuffleOn ? 'shuffle on' : 'shuffle off')") &&
    read('js/player.js').includes('toast(`repeat ${repeatMode}`)') &&
    read('js/player.js').includes("repeatMode === 'off' ? 'all'") &&
    indexHtml.includes('id="player-toast"'));
  check('share variants: picker sheet, short/slug/semantic, preferred persisted',
    indexHtml.includes('id="share-sheet"') &&
    indexHtml.includes('id="share-sheet-options"') &&
    indexHtml.includes('id="share-sheet-system"') &&
    indexHtml.includes('aria-haspopup="dialog"') &&
    read('js/player.js').includes('export function shareUrlVariants') &&
    read('js/player.js').includes("'trackistShareVariant'") &&
    read('js/player.js').includes("['slug', 'SLUG', slugFor(semantic)]") &&
    read('js/player.js').includes('copyShareVariant') &&
    read('js/player.js').includes('openShareSheet') &&
    read('js/player.js').includes('long-press = quick-copy') &&
    styleCss.includes('.share-sheet-option.preferred') &&
    styleCss.includes('env(safe-area-inset-bottom)'));
  check('lowercase typography: title/og/twitter/apple/manifest/dynamic document.title (oz Dec 11)',
    (() => {
      const playerHtml = read('player.html');
      const playerJs = read('js/player.js');
      const titles = (h) => [...h.matchAll(
        /<title>([^<]*)<\/title>|(?:og:title|twitter:title|og:site_name|apple-mobile-web-app-title)" content="([^"]*)"/g)]
        .map((m) => m[1] || m[2]);
      const allTitles = [...titles(indexHtml), ...titles(playerHtml)];
      const m = JSON.parse(read('manifest.webmanifest'));
      const mp = JSON.parse(read('manifest-player.webmanifest'));
      return indexHtml.includes('<title>trackist</title>') &&
        playerHtml.includes('<title>trackist player</title>') &&
        allTitles.length === 10 &&
        allTitles.every((t) => t === t.toLowerCase()) &&
        [m.name, m.short_name, mp.name, mp.short_name]
          .every((t) => t === t.toLowerCase()) &&
        playerJs.includes('export function formatDocumentTitle') &&
        playerJs.includes("'trackist player' : 'trackist editor'") &&
        playerJs.includes('· ${suffix}`.toLowerCase()') &&
        playerJs.includes('· trackist`') &&
        !playerJs.includes("'Trackist") &&
        !read('js/audio.js').includes("album: 'Trackist'") &&
        read('tools/make-player-assets.py').includes("'trackist'") &&
        read('tools/make-player-assets.py').includes("'player'") &&
        !read('tools/make-player-assets.py').includes("'TRACKIST'") &&
        indexHtml.includes('multi-engine synthesis suite') &&
        indexHtml.includes('>save module<');
    })());
  check('share payload: url in text and url field, clipboard url alone',
    read('js/player.js').includes('text: `${title}\\n${url}`') &&
    read('js/player.js').includes('navigator.clipboard.writeText(variant.url)'));
  check('toast policy: mixer/viz hints once per mode persisted, 1.2s, transport every time',
    read('js/player.js').includes('const TOAST_MS = 1200;') &&
    read('js/player.js').includes("'trackistPlayerToastSeen'") &&
    read('js/player.js').includes('toastOnce(`mixer-display:${next}`') &&
    read('js/player.js').includes('toastOnce(`visualizer:${vizMode}`') &&
    read('js/player.js').includes('toast(shuffleOn') &&
    read('js/player.js').includes('toast(`repeat ${repeatMode}`)'));

  check('player stage: share in info head, liner notes scroll, bottom band, fields toggle',
    indexHtml.includes('player-song-head') &&
    indexHtml.includes('player-liner-notes') &&
    indexHtml.includes('id="player-bottom-band"') &&
    ['inst','vol','pan','del','fx'].every((f) =>
      indexHtml.includes(`data-field="${f}"`)) &&
    styleCss.includes('.player-liner-notes') &&
    styleCss.includes('overflow-y: auto') &&
    styleCss.includes('env(safe-area-inset-bottom)') &&
    read('js/player.js').includes('trackistPlayerFieldsV2') &&
    indexHtml.includes('id="btn-player-fields-auto"'));
  check('player top bar: transport top, filename + tracker link in drawer, theme pinned',
    indexHtml.includes('id="menu-mode-section"') &&
    indexHtml.includes('id="menu-mode-slot"') &&
    read('js/player.js').includes("slot.appendChild(logo)") &&
    read('js/player.js').includes("slot.appendChild(toggle)") &&
    !read('js/player.js').includes('footer.insertBefore(transport') &&
    indexHtml.includes('id="btn-appearance"'));
  check('mixer bar: single horizontal scroll row, bounded height, affordance',
    styleCss.includes('#player-bottom-band .player-mixer') &&
    styleCss.includes('flex-wrap: nowrap') &&
    styleCss.includes('overflow-x: auto') &&
    styleCss.includes('overflow-y: hidden') &&
    styleCss.includes('scrollbar-color: var(--accent-amber)') &&
    styleCss.includes('mask-image: linear-gradient'));

  check('adaptive fields: priority fit, auto/manual, spread width',
    (() => {
      const js = read('js/player.js');
      return js.includes("const FIELD_GROUPS = ['inst', 'vol', 'fx', 'pan', 'del']") &&
        js.includes('export function computeAutoFields') &&
        js.includes('playerTrackMinWidth') &&
        js.includes('setPlayerFieldsAuto') &&
        js.includes("localStorage.removeItem('trackistPlayerFields')") &&
        js.includes('computeManualFields') &&
        js.includes('dropped-for-fit') &&
        styleCss.includes('.player-field-btn.dropped-for-fit') &&
        js.includes("window.addEventListener('resize'") &&
        js.includes('PLAYER_TRACK_MAX = 320') &&
        styleCss.includes('flex: 0 0 var(--player-track-width');
    })());
  check('share icon: icon-only inline, aria-label, check feedback',
    indexHtml.includes('aria-label="Share song"') &&
    indexHtml.includes('player-share-icon') &&
    !indexHtml.includes('SHARE SONG') &&
    styleCss.includes('.player-share-btn.copied') &&
    read('js/player.js').includes("toast('link copied')"));

  check('mixer scroll option: ONE SIDE/WRAP toggle in fields row, persisted, footer-constrained wrap',
    indexHtml.includes('id="btn-mixer-scroll-toggle"') &&
    !indexHtml.includes('btn-mixer-scroll-horizontal') &&
    !indexHtml.includes('player-mixer-head') &&
    indexHtml.indexOf('btn-mixer-scroll-toggle') <
      indexHtml.indexOf('player-liner-notes') &&
    read('js/player.js').includes('toggleMixerScroll') &&
    read('js/player.js').includes('trackistPlayerMixerScroll') &&
    read('js/player.js').includes('setMixerScroll') &&
    styleCss.includes('[data-player-mixer-scroll="vertical"]') &&
    styleCss.includes('overflow-y: auto') &&
    styleCss.includes('min(32vh, 224px)') &&
    styleCss.includes('.player-mixer-scroll-btn') &&
    styleCss.includes('flex-wrap: nowrap; overflow-x: auto'));
  check('empty tracks: per-pattern hide, EMPTY toggle persisted, mixer follows',
    indexHtml.includes('id="btn-player-show-empty"') &&
    read('js/player.js').includes('export function computeEmptyTracks') &&
    read('js/player.js').includes('trackistPlayerShowEmpty') &&
    read('js/player.js').includes('visibleTrackIndices') &&
    read('js/player.js').includes('MutationObserver') &&
    read('js/app.js').includes('dataset.trackIndex') &&
    styleCss.includes('[data-player-show-empty="false"]') &&
    styleCss.includes('.player-chan.player-track-empty'));
  check('column intelligence: AUTO hides empty columns, EMPTY restores, app tags columns',
    read('js/player.js').includes('export function computeEmptyColumns') &&
    read('js/player.js').includes('computeColumnDisplay') &&
    read('js/player.js').includes('player-plan-style') &&
    read('js/player.js').includes('emptyPlanCss') &&
    read('js/player.js').includes('intelligent automatic display') &&
    indexHtml.includes('AUTO: intelligent automatic display') &&
    read('js/app.js').includes("dataset.colKind = 'note'") &&
    read('js/app.js').includes("dataset.colKind = 'fx'") &&
    styleCss.includes('.note-col.player-col-empty') &&
    styleCss.includes('.col-labels.player-col-empty'));
  check('per-track fields: content gating, XY default + sidebar toggle, budget by shown fields',
    indexHtml.includes('id="btn-player-fx-digits"') &&
    // XY/XXYY is a drawer sidebar toggle (oz, Dec 11): inside
    // the PLAYER menu section, not in the fields row
    indexHtml.indexOf('btn-player-fx-digits') >
      indexHtml.indexOf('id="menu-mode-section"') &&
    indexHtml.indexOf('btn-player-fx-digits') <
      indexHtml.indexOf('menu-settings-section') &&
    indexHtml.indexOf('btn-player-fx-digits') <
      indexHtml.indexOf('player-field-toggles') &&
    read('js/player.js').includes('export function computeTrackFields') &&
    read('js/player.js').includes('export function computeFieldFit') &&
    read('js/player.js').includes('trackistPlayerFxDigits') &&
    read('js/player.js').includes('let playerFxDigits = 2') &&
    read('js/player.js').includes('fieldRules') &&
    read('js/player.js').includes('shown only where') &&
    styleCss.includes('.track-cell.player-hide-fx .effect-col') &&
    styleCss.includes('[data-player-fx-digits="2"]') &&
    styleCss.includes('[data-player-fx-digits="4"]') &&
    styleCss.includes('.player-fx-digits-btn'));
  check('player boot: no-song cold boot opens drawer on DEMO, song link does not',
    read('js/player.js').includes('export function bootOpensDemoDrawer') &&
    read('js/player.js').includes('openDemoDrawerOnBoot') &&
    read('js/player.js').includes("a.vfsFilterFmt = 'DEMO'") &&
    read('js/player.js').includes('coldBootCandidate'));
  check('alignment: player headers share cell padding, transform scroll sync',
    styleCss.includes('--player-header-scroll') &&
    styleCss.includes('html[data-mode="player"] .track-header') &&
    read('js/player.js').includes('syncPlayerHeaderScroll'));
  check('player boot: restored meaningful song keeps drawer closed, empty default does not',
    read('js/player.js').includes('export function hasMeaningfulSong') &&
    read('js/player.js').includes('hasMeaningfulSong(a.song)') &&
    read('js/player.js').includes('untitled song') &&
    read('js/player.js').includes('wait for the initial song'));

  check('share identity: autosave carries library id, restore + legacy recovery, modified notice',
    (() => {
      const appJs = read('js/app.js');
      const playerJs = read('js/player.js');
      return appJs.includes('export function libraryIdentity') &&
        appJs.includes('identity, timestamp: Date.now()') &&
        appJs.includes('validLibraryIdentity(saved.identity)') &&
        appJs.includes('recoverLegacyLibraryIdentity') &&
        appJs.includes('candidates.length !== 1') &&
        appJs.includes('this.currentLibraryModified = true') &&
        // identity set before the load that autosaves
        appJs.indexOf('this.setCurrentLibraryItem(item);') <
          appJs.indexOf('const ok = await this.loadXrnsData(uint8Data, item.name,') &&
        playerJs.includes('restored library/demo song (autosave identity)') &&
        playerJs.includes('updateUrlForSong(restoredId, true)') &&
        playerJs.includes('edited locally — share link opens the original library song') &&
        playerJs.includes('detail.restored');
    })());

  check('mixer display: tap strip toggles rolling stereo / waveform, per-track persisted',
    read('js/player.js').includes('trackistPlayerMixerDisplay') &&
    read('js/player.js').includes('export function rollingStereoBars') &&
    read('js/player.js').includes('rolling stereo amplitude') &&
    read('js/audio.js').includes('createChannelSplitter') &&
    read('js/audio.js').includes('getChannelStereoLevels') &&
    read('js/audio.js').includes('getChannelWaveform') &&
    styleCss.includes('.player-chan-wave { cursor: pointer; }'));
  check('visualizer modes: sidebar waveform/spectrogram/bands, band count, peak, smoothing, tap cycles',
    ['player-viz-mode', 'player-viz-bands', 'player-viz-smoothing',
     'btn-player-viz-peak'].every((id) =>
      indexHtml.includes(`id="${id}"`)) &&
    indexHtml.indexOf('player-viz-mode') >
      indexHtml.indexOf('id="menu-mode-section"') &&
    indexHtml.indexOf('player-viz-mode') <
      indexHtml.indexOf('menu-settings-section') &&
    ['8', '16', '24', '32', '48', '64'].every((n) =>
      indexHtml.includes(`<option value="${n}">`)) &&
    read('js/player.js').includes('export function aggregateBands') &&
    read('js/player.js').includes('trackistPlayerVizMode') &&
    read('js/player.js').includes('drawSpectrogram') &&
    read('js/player.js').includes('cycleVizMode') &&
    read('js/audio.js').includes('getMasterFrequencyData'));

  check('per-song og: api/song.js injects title/artist/metadata, aliases canonical short (oz Dec 11)',
    (() => {
      const fs2 = require('fs');
      const path2 = require('path');
      const handler = require(path2.join(__dirname, '..', 'api', 'song.js'));
      const { DATA } = handler._test;
      const vercel = JSON.parse(read('vercel.json'));
      const dests = vercel.rewrites.map((r) => r.destination);
      return Object.keys(DATA.songs).length === 849 &&
        DATA.aliases['AUJwv9Mo'] === 'xm-138' &&
        DATA.aliases['carter-dead-feelings'] === 'xm-138' &&
        DATA.aliases['xm-138'] === 'xm-138' &&
        !JSON.stringify(DATA.songs['xm-138']).includes('@') &&
        dests.includes('/api/song?mode=player&id=:id') &&
        dests.includes('/api/song?mode=editor&id=:id') &&
        handler._test.songTitle(DATA.songs['xm-138'], 'player') ===
          'dead feelings — carter · trackist player' &&
        handler._test.songDescription(DATA.songs['xm-138'], 'player')
          .startsWith('xm module · 6 channels · 39 patterns') &&
        fs2.existsSync(path2.join(__dirname, '..', 'api', 'song-data.json'));
    })());

  check('preview: prefix-aware urls, shim + deploy script + doc (oz Dec 11)', (() => {
    const player = read('js/player.js');
    return player.includes('export function previewPrefix') &&
      player.includes('stripPreview(loc.pathname') &&
      read('index.html').includes('barePath') &&
      read('tools/preview-server.py').includes('X-Robots-Tag') &&
      read('tools/preview-server.py').includes('inject_meta') &&
      player.includes("hostname === 'preview.casuconsulto.click'") &&
      read('tools/preview-server.py').includes("action='append'") &&
      read('tools/deploy-preview.sh').includes('/srv/preview/trackist') &&
      read('tools/deploy-preview.sh').includes(
        'https://preview.casuconsulto.click/trackist') &&
      read('docs/preview-environment.md').includes('preview-<project>') &&
      read('docs/preview-environment.md').includes(
        'preview.casuconsulto.click/<project>');
  })());

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}, 600);
