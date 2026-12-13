// theme adoption tests — ozmos-343 (dec 13 2026, rollout batch c2).
// run: node tests/test-theme-adoption.mjs
// static proof only: vendored css carries all 14 themes, the boot
// snippet + hosted selector + chrome button are wired, canonical
// aliases resolve, fonts are vendored, and the body-used vars
// actually change between hub / paper / terminal. browser proof
// (selector mounts, cookie persists) is the coordinator's preview
// pass; this suite is what can be checked from source.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CFG = {
  "name": "ozmos-343",
  "host": "343",
  "adapter": "ozmos-343",
  "vendored": "assets/themes-ozmos-343.css",
  "vendoredHref": "/assets/themes-ozmos-343.css",
  "bootFiles": [
    "index.html"
  ],
  "buttonFiles": [
    "index.html"
  ],
  "casuJs": "assets/casu-theme.js",
  "aliasCss": "style.css",
  "fontsDir": "assets/fonts",
  "bodyVars": [
    "--bg-color",
    "--surface-panel",
    "--text-primary",
    "--text-muted",
    "--accent-green",
    "--accent-cyan",
    "--accent-magenta",
    "--border-subtle"
  ]
};
const THEMES = ['hub','phosphor','terminal','bbs','classic','gameboy',
  'c64','vhs','paper','midnight','synthwave','studio','helm','playa',
  'lsdj','nanoloop','renoise','fasttracker2','impulse','protracker',
  'milky','famitracker','deflemask','sunvox'];
const FONTS = ['gohu','bigblueterm','shuretechmono','system',
  'proggyclean','3270','lekton','daddytimemono','hack',
  'fantasquesansm','mononoki'];
const FONT_FILES = { gohu:'gohufont-uni-14.woff2',
  bigblueterm:'bigblueterm-regular.woff2',
  shuretechmono:'shuretechmono-regular.woff2',
  proggyclean:'proggyclean-regular.woff2', '3270':'3270-regular.woff2',
  lekton:'lekton-regular.woff2',
  daddytimemono:'daddytimemono-regular.woff2',
  hack:'hack-regular.woff2',
  fantasquesansm:'fantasquesansm-regular.woff2',
  mononoki:'mononoki-regular.woff2' };
const CANONICAL = ['background','surface','surface-raised','separator',
  'border','border-strong','dim','text','muted','positive','warning',
  'attention','highlight','info','danger','tint','tint-active',
  'on-positive','on-info','on-highlight'];

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok - ' + name); }
  catch (e) { failed++; console.log('FAIL - ' + name + '\n  ' + e.message); }
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const vendored = read(CFG.vendored);
test('vendored css carries all 14 catalogue themes', () => {
  for (const id of THEMES)
    assert.ok(vendored.includes(`:root[data-theme="${id}"]`),
      'missing theme ' + id);
});

function themeVars(id) {
  const m = vendored.match(new RegExp(
    `:root\\[data-theme="${id}"\\] \\{([^}]*)\\}`));
  assert.ok(m, 'no color rule for ' + id);
  const vars = {};
  for (const decl of m[1].split(';')) {
    const i = decl.indexOf(':');
    if (i > 0) vars[decl.slice(0, i).trim()] = decl.slice(i + 1).trim();
  }
  return vars;
}
test('body-used vars reskin: hub vs paper vs terminal differ', () => {
  const hub = themeVars('hub'), paper = themeVars('paper'),
        terminal = themeVars('terminal');
  for (const v of CFG.bodyVars) {
    assert.ok(hub[v] && paper[v] && terminal[v],
      v + ' missing in some theme');
    assert.notStrictEqual(hub[v], paper[v], v + ' hub==paper');
    assert.notStrictEqual(hub[v], terminal[v], v + ' hub==terminal');
  }
  console.log('   ' + CFG.bodyVars.map((v) =>
    `${v} hub=${hub[v]} paper=${paper[v]} terminal=${terminal[v]}`)
    .join('\n   '));
});

for (const rel of CFG.bootFiles) {
  test(`boot snippet + hosted selector wired in ${rel}`, () => {
    const s = read(rel);
    assert.ok(s.includes(`data-host="${CFG.host}"`), 'boot host');
    assert.ok(s.includes('data-default-theme="hub"'), 'boot default');
    for (const f of FONTS)
      assert.ok(s.includes(f), 'boot fonts missing ' + f);
    assert.ok(s.includes('https://themes.casuconsulto.click/selector.css'),
      'hosted selector.css');
    assert.ok(s.includes('https://themes.casuconsulto.click/selector.js'),
      'hosted selector.js');
    assert.ok(s.includes(CFG.vendoredHref), 'vendored themes css link');
    assert.ok(s.indexOf('data-host=') <
              s.indexOf(CFG.vendoredHref),
      'boot snippet must come before theme css');
    assert.ok(!s.includes('autocomplete="off"'), 'no autocomplete=off');
  });
}

for (const rel of CFG.buttonFiles) {
  test(`◐ theme chrome button in ${rel}`, () => {
    const s = read(rel);
    assert.ok(s.includes('data-casu-theme-button'), 'button hook');
    assert.ok(s.includes('◐'), '◐ glyph');
  });
}

test('mount script: mode both, onapply closes, destroy on close', () => {
  const s = read(CFG.casuJs);
  assert.ok(s.includes(`'${CFG.host}'`) || s.includes(`"${CFG.host}"`),
    'host slug');
  assert.ok(s.includes("mode: 'both'"), 'mode both');
  assert.ok(s.includes('onApply'), 'onApply');
  assert.ok(s.includes('.destroy()'), 'destroy on close');
  assert.ok(s.includes('adoptLegacy'), 'legacy adoption mount');
  assert.ok(s.includes('CasuThemes.mount'), 'mounts shared component');
});

test('canonical --theme-* aliases all present', () => {
  const s = read(CFG.aliasCss);
  for (const t of CANONICAL)
    assert.ok(s.includes(`--theme-${t}:var(--`), 'alias ' + t);
});

test('vendored fonts + data-font stacks for every slug', () => {
  const s = read(CFG.aliasCss);
  for (const slug of FONTS) {
    assert.ok(s.includes(`[data-font="${slug}"]`),
      'data-font stack ' + slug);
    if (FONT_FILES[slug])
      assert.ok(fs.existsSync(path.join(ROOT, CFG.fontsDir,
        FONT_FILES[slug])), 'font file ' + FONT_FILES[slug]);
  }
});

test('build-themes.py regenerates with this adapter', () => {
  const s = read('build-themes.py');
  assert.ok(s.includes(`"--adapter", "${CFG.adapter}"`), 'adapter name');
  for (const id of THEMES) assert.ok(s.includes(`"${id}"`), id);
});

test('adapter json in themes repo maps onto vendored vars', () => {
  const p = path.join(os.homedir(), 'workspace/themes/adapters',
    CFG.adapter + '.json');
  if (!fs.existsSync(p)) {
    console.log('   skip: themes repo not at ~/workspace/themes');
    return;
  }
  const adapter = JSON.parse(fs.readFileSync(p, 'utf8'));
  const mapped = Object.entries(adapter)
    .filter(([k]) => !k.startsWith('_')).map(([, v]) => v);
  assert.ok(mapped.length >= 5, 'adapter maps real vars');
  for (const v of mapped)
    assert.ok(vendored.includes(v + ':'), 'vendored var ' + v);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
