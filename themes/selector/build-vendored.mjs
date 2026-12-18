#!/usr/bin/env node
// build-vendored.mjs — emit the selector component as static files
// a project can vendor (the fallback copy; the hosted copy at
// themes.casuconsulto.click is the fresh one). same source, same
// generation as the endpoint — see selector/generate.mjs.
//
// usage:
//   node selector/build-vendored.mjs --out path/to/project/assets
//   node selector/build-vendored.mjs --out assets \
//     --host dashboard --default-theme hub --fonts gohu,mononoki
//
// emits selector.js (catalogue baked in), selector.css,
// catalogue.json, boot-snippet.html (paste inline in <head>).

import { readFileSync, readdirSync, writeFileSync, mkdirSync }
  from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalogue } from './catalogue.mjs';
import {
  renderSelectorJs, renderBootHtml,
} from './generate.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

export function loadDefinitions(root = ROOT) {
  const dir = join(root, 'themes');
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
}

export function buildVendored(outDir, config = {}, root = ROOT) {
  const catalogue = buildCatalogue(loadDefinitions(root));
  const selectorSource =
    readFileSync(join(root, 'selector', 'selector.js'), 'utf8');
  const selectorCss =
    readFileSync(join(root, 'selector', 'selector.css'), 'utf8');
  const bootSource =
    readFileSync(join(root, 'selector', 'boot.js'), 'utf8');
  mkdirSync(outDir, { recursive: true });
  const files = {
    'selector.js': renderSelectorJs(selectorSource, catalogue),
    'selector.css': selectorCss,
    'catalogue.json': JSON.stringify(catalogue, null, 2) + '\n',
    'boot-snippet.html': renderBootHtml(bootSource, catalogue, config),
  };
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(outDir, name), content);
  }
  return { catalogue, files: Object.keys(files) };
}

function parseArgs(argv) {
  const args = { config: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') args.out = argv[++i];
    else if (a === '--host') args.config.host = argv[++i];
    else if (a === '--default-theme') {
      args.config.defaultTheme = argv[++i];
    } else if (a === '--themes') {
      args.config.themes = argv[++i].split(',');
    } else if (a === '--fonts') {
      args.config.fonts = argv[++i].split(',');
    } else {
      throw new Error(`unknown argument: ${a}`);
    }
  }
  if (!args.out) throw new Error('--out is required');
  return args;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { out, config } = parseArgs(process.argv.slice(2));
    const { catalogue, files } = buildVendored(out, config);
    console.log(
      `wrote ${files.join(', ')} to ${out} ` +
      `(${catalogue.themes.length} themes)`);
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
}
