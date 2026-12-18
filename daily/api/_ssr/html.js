'use strict';
/**
 * html.js — the page shell every ssr route shares.
 *
 * the doctrine (oz, dec 11 2026): no prebaked assets, content rendered
 * on demand, dumb clients first. a page is full html on arrival; js
 * only enhances. every page links its own data endpoints from its
 * source (<link rel="alternate"> plus visible links) so a client with
 * no js — or no browser at all — can still get the data.
 */

/**
 * escape a value for safe interpolation into html text or attributes.
 * everything that came from an api, a database, or a human goes
 * through here. no exceptions, no "this field is probably fine".
 *
 * @param {*} value - anything; null/undefined become ''.
 * @returns {string} escaped text.
 */
function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

/**
 * render <link rel="alternate"> tags for a page's data endpoints.
 *
 * @param {Array<{href:string,type:string,title?:string}>} alternates
 * @returns {string} one tag per line, or '' when there are none.
 */
function alternateLinks(alternates) {
  return (alternates || [])
    .map((a) => {
      const title = a.title ? ` title="${escapeHtml(a.title)}"` : '';
      return `<link rel="alternate" type="${escapeHtml(a.type)}" href="${escapeHtml(a.href)}"${title} />`;
    })
    .join('\n');
}

/**
 * render the visible endpoint links — the human-facing twin of
 * alternateLinks(). a dumb client reading the rendered page (not the
 * source) should still find the data. link text defaults to the last
 * path segment, e.g. "entries.json".
 *
 * @param {Array<{href:string,label?:string}>} endpoints
 * @returns {string} an inline run of links separated by middots.
 */
function endpointLinks(endpoints) {
  return (endpoints || [])
    .map((e) => {
      const label = e.label || String(e.href).split('/').filter(Boolean).pop() || e.href;
      return `<a href="${escapeHtml(e.href)}">${escapeHtml(label)}</a>`;
    })
    .join(' &middot; ');
}

/**
 * the inline theme bootstrap: read the saved theme before first paint
 * so there is no flash of wrong paper. same localstorage key the
 * static hub pages use, so the choice follows oz across properties.
 * dark is the default; the system preference never flips the page.
 *
 * @returns {string} a <script> tag.
 */
function themeScript() {
  return '<script>(function(){var t="dark";try{var s=window.localStorage.getItem("casuconsulto-theme");'
    + 'if(s==="light"||s==="dark")t=s;}catch(e){}document.documentElement.setAttribute("data-theme",t);})();</script>';
}

/**
 * assemble a full html document around a rendered body.
 *
 * og/twitter tags follow the house standard (oz, dec 5 2026): every
 * property gets them, image 1200x630 served from its own assets.
 * title/description come from the page's own copy, never invented.
 *
 * @param {object} opts
 * @param {string} opts.title - <title> and og:title.
 * @param {string} [opts.description] - meta description / og:description.
 * @param {string} [opts.url] - canonical url of this page (og:url).
 * @param {string} [opts.siteName] - og:site_name.
 * @param {{src:string,alt:string}} [opts.ogImage] - absolute image url + alt.
 * @param {Array} [opts.alternates] - see alternateLinks().
 * @param {string} [opts.headExtra] - extra raw head html (stylesheets,
 *   page <style>). caller-escaped; this is code, not data.
 * @param {string} opts.body - rendered body html. caller-escaped data.
 * @param {boolean} [opts.theme] - include the theme bootstrap (default true).
 * @returns {string} the full document.
 */
function pageShell(opts) {
  const o = opts || {};
  const title = escapeHtml(o.title || '');
  const desc = o.description ? escapeHtml(o.description) : '';
  const lines = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />',
    '<meta name="color-scheme" content="dark light" />',
  ];
  if (o.theme !== false) lines.push(themeScript());
  lines.push(`<title>${title}</title>`);
  if (desc) lines.push(`<meta name="description" content="${desc}" />`);
  if (o.url) {
    lines.push('<meta property="og:type" content="website" />');
    lines.push(`<meta property="og:url" content="${escapeHtml(o.url)}" />`);
    if (o.siteName) lines.push(`<meta property="og:site_name" content="${escapeHtml(o.siteName)}" />`);
    lines.push(`<meta property="og:title" content="${title}" />`);
    if (desc) lines.push(`<meta property="og:description" content="${desc}" />`);
    if (o.ogImage && o.ogImage.src) {
      lines.push(`<meta property="og:image" content="${escapeHtml(o.ogImage.src)}" />`);
      lines.push('<meta property="og:image:width" content="1200" />');
      lines.push('<meta property="og:image:height" content="630" />');
      lines.push(`<meta property="og:image:alt" content="${escapeHtml(o.ogImage.alt || '')}" />`);
    }
    lines.push('<meta name="twitter:card" content="summary_large_image" />');
    lines.push(`<meta name="twitter:title" content="${title}" />`);
    if (desc) lines.push(`<meta name="twitter:description" content="${desc}" />`);
    if (o.ogImage && o.ogImage.src) {
      lines.push(`<meta name="twitter:image" content="${escapeHtml(o.ogImage.src)}" />`);
    }
  }
  const alt = alternateLinks(o.alternates);
  if (alt) lines.push(alt);
  if (o.headExtra) lines.push(o.headExtra);
  lines.push('</head>', '<body>', o.body || '', '</body>', '</html>', '');
  return lines.join('\n');
}

module.exports = { escapeHtml, alternateLinks, endpointLinks, themeScript, pageShell };
