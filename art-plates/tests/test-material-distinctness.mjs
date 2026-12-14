// tests/test-material-distinctness.mjs — material-layer pilot
// distinctness proof (dec 13 2026, oz approved: themes must feel
// different, not palette swaps).
// run: node tests/test-material-distinctness.mjs
// needs headless chrome: $CHROME_BIN or ~/tmp-browsers/chrome-linux64/chrome.
// jsdom cannot resolve var() into computed styles, so this renders
// the real plates page (index.html markup + inline tokens +
// assets/site.css + vendored themes-hub.css with material.css tail)
// in chrome, flips data-theme across the pilot set, and reads
// getComputedStyle. the signature is material only — border
// width/style, radii, shadows, heading/button treatment, separator
// style, texture, motion; no colors, so a palette swap cannot pass
// it. every pair must differ in >= 4 signature properties.
import { readFileSync, writeFileSync, existsSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const THEMES = ['hub','phosphor','terminal','bbs','classic','gameboy','c64','vhs','paper','midnight','synthwave','studio','helm','playa','lsdj','nanoloop','renoise','fasttracker2','impulse','protracker','milky','famitracker','deflemask','sunvox']; // catalogue 24, material batch
const MIN_DIFF = 4;

const chrome = process.env.CHROME_BIN ||
  join(homedir(), 'tmp-browsers/chrome-linux64/chrome');
if (!existsSync(chrome)) {
  console.log('FAIL headless chrome not found at ' + chrome +
    ' (set CHROME_BIN) — distinctness is unverified, not skipped');
  process.exit(1);
}

// harness: real page, scripts/links stripped, css inlined in link
// order (site.css, then themes-hub.css after it, as index.html does).
let html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const site = readFileSync(join(ROOT, 'assets/site.css'), 'utf8');
const hub = readFileSync(join(ROOT, 'assets/shared/css/themes-hub.css'), 'utf8');
html = html.replace(/<script[\s\S]*?<\/script>/g, '');
html = html.replace(/<link[^>]*>/g, '');
html = html.replace('</head>',
  '<style>' + site + '</style><style>' + hub + '</style></head>');

const probe = `<script>
var themes = ${JSON.stringify(THEMES)};
// panel content is JS-rendered on the real page; fixture the
// separator + chip so their roles are measurable.
document.getElementById('panel').innerHTML =
  '<h4 class="meta-h">section</h4>' +
  '<div class="cues"><span class="cue">cue</span></div>';
var out = {};
themes.forEach(function (t) {
  document.documentElement.dataset.theme = t;
  void document.body.offsetHeight;
  function cs(sel, pseudo) {
    return getComputedStyle(document.querySelector(sel), pseudo || null);
  }
  var p = cs('#panel'), b = cs('#indexBtn'), a = cs('#nextBtn'),
      h = cs('#plateTitle'), mh = cs('.meta-h'), cue = cs('.cue'),
      bf = cs('body', '::before');
  out[t] = {
    panelBorderWidth: p.borderTopWidth,
    panelBorderStyle: p.borderTopStyle,
    panelRadius: p.borderTopLeftRadius,
    panelShadow: p.boxShadow,
    btnBorderWidth: b.borderTopWidth,
    btnBorderStyle: b.borderTopStyle,
    btnRadius: b.borderTopLeftRadius,
    btnCase: b.textTransform,
    btnSpacing: b.letterSpacing,
    navLinkRadius: a.borderTopLeftRadius,
    h1Case: h.textTransform,
    h1Spacing: h.letterSpacing,
    h1Shadow: h.textShadow,
    sepStyle: mh.borderBottomStyle,
    sepWidth: mh.borderBottomWidth,
    cueRadius: cue.borderTopLeftRadius,
    textureImage: bf.backgroundImage,
    textureOpacity: bf.opacity,
    textureSize: bf.backgroundSize,
    motion: bf.animationName
  };
});
document.body.innerHTML = '<pre id="out">' + JSON.stringify(out) + '</pre>';
</script>`;
html = html.replace('</body>', probe + '</body>');

const dir = mkdtempSync(join(tmpdir(), 'plates-material-'));
const page = join(dir, 'page.html');
writeFileSync(page, html);
const run = spawnSync(chrome, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  '--disable-dev-shm-usage', '--user-data-dir=' + join(dir, 'profile'),
  '--virtual-time-budget=8000', '--dump-dom', 'file://' + page,
], { encoding: 'utf8', timeout: 90000, maxBuffer: 32 * 1024 * 1024 });
if (run.status !== 0) {
  console.log('FAIL chrome exited ' + run.status + ': ' +
    String(run.stderr || '').slice(-500));
  process.exit(1);
}
const m = run.stdout.match(/<pre id="out">(.*?)<\/pre>/s);
if (!m) {
  console.log('FAIL probe output not in dumped dom');
  process.exit(1);
}
const sig = JSON.parse(m[1]);

let pass = 0, fail = 0;
for (const t of THEMES) {
  if (sig[t]) { pass++; } else { fail++; console.log('FAIL no signature: ' + t); }
}
for (let i = 0; i < THEMES.length; i++) {
  for (let j = i + 1; j < THEMES.length; j++) {
    const a = THEMES[i], b = THEMES[j];
    const diff = Object.keys(sig[a]).filter(k => sig[a][k] !== sig[b][k]);
    if (diff.length >= MIN_DIFF) {
      pass++;
      console.log(a + ' vs ' + b + ': ' + diff.length +
        ' material properties differ (' + diff.join(', ') + ')');
    } else {
      fail++;
      console.log('FAIL ' + a + ' vs ' + b + ': only ' + diff.length +
        ' differ (' + diff.join(', ') + '), need >= ' + MIN_DIFF);
    }
  }
}
// spot anchors: the pilot themes' signature moves, named so a
// regression says what flattened.
const anchors = [
  // animation pilot dec 13 2026: vhs ambient slot
  // (tracking-roll) supersedes legacy motion tracking-drift;
  // body::before now animates the ambient slot name.
  ['vhs', 'motion', 'theme-anim-tracking-roll'],
  ['playa', 'panelBorderStyle', 'dotted'],
  ['gameboy', 'panelRadius', '0px'],
  ['lsdj', 'panelBorderWidth', '3px'],
  ['paper', 'sepStyle', 'dotted'],
];
for (const [t, k, want] of anchors) {
  if (sig[t][k] === want) { pass++; }
  else { fail++; console.log('FAIL anchor ' + t + '.' + k + ' = ' + sig[t][k] + ', want ' + want); }
}

console.log('material distinctness (plates): ' + pass + ' pass, ' + fail +
  ' fail, ' + THEMES.length + ' themes, ' +
  Object.keys(sig[THEMES[0]]).length + '-property signature');
process.exit(fail ? 1 : 0);
