// generate.mjs — inject the generated catalogue/boot-map into the
// component and boot-snippet sources. shared by the endpoint
// (api/router.js, at request time) and the vendored build
// (selector/build-vendored.mjs, at build time) so hosted and
// vendored copies are the same code with the same data, differing
// only in when they were generated.

import { bootMap } from './catalogue.mjs';

const HEADER = (what) =>
  `/* ${what} — generated from ozmos343/themes definitions.\n` +
  '   regenerate, don\'t hand-edit. contract: CONTRACT.md in\n' +
  '   that repo; hosted copy: themes.casuconsulto.click. */\n';

export function renderSelectorJs(source, catalogue) {
  if (!source.includes('/*__CATALOGUE__*/')) {
    throw new Error('selector source missing /*__CATALOGUE__*/');
  }
  return HEADER('casu themes selector') +
    source.replace('/*__CATALOGUE__*/null',
      JSON.stringify(catalogue));
}

export function renderBootSnippet(source, catalogue) {
  if (!source.includes('/*__BOOT_MAP__*/')) {
    throw new Error('boot source missing /*__BOOT_MAP__*/');
  }
  return source.replace('/*__BOOT_MAP__*/null',
    JSON.stringify(bootMap(catalogue)));
}

export function renderBootHtml(source, catalogue, config = {}) {
  const attrs = [
    config.host ? `data-host="${config.host}"` : '',
    config.defaultTheme
      ? `data-default-theme="${config.defaultTheme}"` : '',
    config.themes ? `data-themes="${config.themes.join(',')}"` : '',
    config.fonts ? `data-fonts="${config.fonts.join(',')}"` : '',
  ].filter(Boolean).join(' ');
  return '<!-- casu themes boot snippet: paste inline in <head>, ' +
    'before theme css. contract: CONTRACT.md in ozmos343/themes. ' +
    'regenerate when definitions change. -->\n' +
    `<script${attrs ? ' ' + attrs : ''}>\n` +
    renderBootSnippet(source, catalogue) +
    '\n</script>\n';
}
