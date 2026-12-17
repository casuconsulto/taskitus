#!/usr/bin/env node
/* dashboard pet pins (oz dec 16 2026): shared module vendored
   byte-identical, mounted quiet in intro header on both shells,
   build-shell.py injects him on rebuild. */
'use strict';
const fs = require('fs');
const path = require('path');
const here = path.join(__dirname, '..');
let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) passed++; else { failed++; console.error('FAIL: ' + name + (detail ? ' — ' + detail : '')); }
}
const petJs = fs.readFileSync(path.join(here, 'assets', 'pet.js'), 'utf8');
const hubPet = fs.readFileSync(path.join(here, '..', 'projects-hub', 'assets', 'shared', 'js', 'pet.js'), 'utf8');
check('vendored pet byte-identical hub/dashboard', petJs === hubPet);
check('24 toys in registry', (petJs.match(/toy: '/g) || []).length === 24);
check('guide hooks present', petJs.includes('setState') && petJs.includes('data-pet-caption'));
for (const name of ['index.html', 'view.html']) {
  const s = fs.readFileSync(path.join(here, name), 'utf8');
  check(name + ' mounts dash pet', s.includes('id="dash-pet"') && s.includes('data-casu-pet'));
  check(name + ' loads shared module', s.includes('/assets/pet.js'));
  check(name + ' pet inside intro header',
    s.indexOf('id="dash-pet"') > s.indexOf('<header class="intro">') &&
    s.indexOf('id="dash-pet"') < s.indexOf('<div class="layout">'));
  check(name + ' caption surface', s.includes('data-pet-caption'));
}
const build = fs.readFileSync(path.join(here, 'build-shell.py'), 'utf8');
check('build-shell injects pet on rebuild', build.includes('dash-pet') && build.includes('/assets/pet.js'));
console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
