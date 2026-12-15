/**
 * Hub renderer — registry data in, hub page regions out.
 *
 * This is the preview renderer for the programmatic hub
 * (see ../PROGRAMMATIC.md): pure functions that turn registry
 * records (today: ../registry-seed.json) into the same markup the
 * hand-edited page carries, so preview output can be diffed against
 * the live page for parity. The markup semantics mirror the page's
 * own client-side builder (badgeFor/linkFor/searchText in
 * index.html) — where the pre-rendered HTML and the JS builder
 * disagree, the pre-rendered HTML wins, because parity with the
 * live page is the bar. One known case: pre-rendered data-search
 * appends "source github" on repo-linked cards; the JS builder
 * does not. We match the live page.
 *
 * No I/O in this module. The preview endpoint (hub-preview.js)
 * supplies data, repos, and the page shell template.
 */
'use strict';

/** Escape text for HTML content. */
function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Escape text for a double-quoted HTML attribute. */
function escAttr(s) {
  return escHtml(s).replace(/"/g, '&quot;');
}

const ARROW_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7"/><path d="M9 7h8v8"/></svg>';

/** Category labels for a project, in its own category order. */
function catLabels(data, p) {
  return p.categories.map(function (id) {
    const found = data.categories.find(function (c) { return c.id === id; });
    return found ? found.label : id;
  });
}

/**
 * Search index text for a card, matching the live pre-rendered
 * data-search attributes (including the "source github" tail on
 * repo-linked cards). A record may carry a full `searchText`
 * override for hand-tuned keywords (the yung innanet card does).
 */
function searchText(data, p) {
  if (p.searchText) return p.searchText;
  const links = cardLinks(p);
  const parts = [p.title, p.status, p.summary]
    .concat(p.details || []).concat(p.tags || []).concat(catLabels(data, p));
  if (links.length) parts.push(links[0].label);
  if (links.some(function (l) { return /github\.com\/ozmos343\//.test(l.url); })) {
    parts.push('source github');
  }
  return parts.join(' ').toLowerCase();
}

/**
 * A project's links as one list. Records normally carry `link`
 * (open) + optional `repo`; a record with more destinations (the
 * yung innanet archive: archive.org, youtube, github) carries an
 * explicit `links` array instead, which wins.
 */
function cardLinks(p) {
  if (Array.isArray(p.links) && p.links.length) return p.links;
  return [p.link, p.repo].filter(function (l) { return l && l.url; });
}

/** Status badge: symbol + class by tone, as the page builder does. */
function badgeFor(p, indent) {
  const symbol = p.tone === 'green' ? '● ' : (p.tone === 'amber' ? '◆ ' : '◇ ');
  const cls = 'badge' + (p.tone === 'amber' ? ' amber' : (p.tone === 'plain' ? ' plain' : ''));
  return indent + '<span class="' + cls + '">' + escHtml(symbol + p.status) + '</span>';
}

/** Tag chips block. */
function tagsFor(p, indent) {
  const lines = [indent + '<div class="tags">'];
  (p.tags || []).forEach(function (t) {
    lines.push(indent + '  <span class="tag">' + escHtml(t) + '</span>');
  });
  lines.push(indent + '</div>');
  return lines.join('\n');
}

/** A proj-link anchor (open link or repo link), or '' when absent. */
function linkFor(link, indent) {
  if (!link || !link.url) return '';
  return indent + '<a class="proj-link" href="' + escAttr(link.url) +
    '" target="_blank" rel="noopener">' + ARROW_SVG + escHtml(link.label) + '</a>';
}

/**
 * One grid card. `num` is the 1-based position across ALL projects
 * (featured included), zero-padded — the live numbering.
 */
function renderCard(data, p, num) {
  const lines = [];
  lines.push('      <article class="card" data-card="" data-cat="' + escAttr(p.categories.join(' ')) +
    '" data-search="' + escAttr(searchText(data, p)) + '">');
  lines.push('        <div class="card-top">');
  lines.push(badgeFor(p, '          '));
  lines.push('          <span class="num">' + ('0' + num).slice(-2) + '</span>');
  lines.push('        </div>');
  lines.push('        <h3>' + escHtml(p.title) + '</h3>');
  lines.push('        <p>' + escHtml(p.summary) + '</p>');
  // category labels: the one back-of-card fact the front lacked
  // before the flip was removed (oz, dec 15 2026).
  lines.push('        <p class="card-meta">filed under ' +
    escHtml(catLabels(data, p).join(', ')) + '</p>');
  lines.push('        <div class="detail">');
  (p.details || []).forEach(function (d) {
    lines.push('          <p>' + escHtml(d) + '</p>');
  });
  cardLinks(p).forEach(function (l) { lines.push(linkFor(l, '          ')); });
  lines.push(tagsFor(p, '          '));
  lines.push('        </div>');
  lines.push('      </article>');
  return lines.join('\n');
}

/** The featured project article (two-column, with the fact list). */
function renderFeatured(data, p) {
  const lines = [];
  lines.push('      <article class="featured" data-card="" data-cat="' + escAttr(p.categories.join(' ')) +
    '" data-search="' + escAttr(searchText(data, p)) + '">');
  lines.push('        <div>');
  lines.push(badgeFor(p, '          '));
  lines.push('          <h3>' + escHtml(p.title) + '</h3>');
  lines.push('          <p>' + escHtml(p.summary) + '</p>');
  (p.details || []).forEach(function (d) {
    lines.push('          <p>' + escHtml(d) + '</p>');
  });
  cardLinks(p).forEach(function (l) { lines.push(linkFor(l, '          ')); });
  lines.push(tagsFor(p, '          '));
  lines.push('        </div>');
  lines.push('        <div>');
  lines.push('          <ul class="fact-list" aria-label="Project facts">');
  lines.push('            <li><b>Status</b><span>' + escHtml(p.status) + '</span></li>');
  lines.push('            <li><b>Filed under</b><span>' + escHtml(catLabels(data, p).join(', ')) + '</span></li>');
  lines.push('            <li><b>Contains</b><span>' + escHtml((p.tags || []).join(' · ')) + '</span></li>');
  lines.push('          </ul>');
  lines.push('        </div>');
  lines.push('      </article>');
  return lines.join('\n');
}

/** Stats row; __PROJECTS__ resolves to the computed project count. */
function renderStats(data) {
  return data.stats.map(function (s) {
    const v = s.value === '__PROJECTS__' ? String(data.projects.length) : s.value;
    return '        <div class="stat"><b>' + escHtml(v) + '</b><span>' + escHtml(s.label) + '</span></div>';
  }).join('\n');
}

/** Filter chips: All + categories actually used, in registry order. */
function renderChips(data) {
  const used = [];
  data.projects.forEach(function (p) {
    p.categories.forEach(function (id) { if (used.indexOf(id) === -1) used.push(id); });
  });
  const defs = [{ id: 'all', label: 'All' }].concat(
    data.categories.filter(function (c) { return used.indexOf(c.id) !== -1; })
  );
  return defs.map(function (c, i) {
    return '          <button class="chip-btn" data-filter="' + escAttr(c.id) +
      '" aria-pressed="' + (i === 0 ? 'true' : 'false') + '">' + escHtml(c.label) + '</button>';
  }).join('\n');
}

/**
 * "Right now" rows. A record may carry `html` (rich text, trusted
 * editorial content — the live page's link markup) and `mirror`
 * (the second-reading line); without them, plain `text` is escaped.
 */
function renderNow(data) {
  return data.now.map(function (r) {
    const lines = [];
    lines.push('      <div class="row">');
    lines.push('        <div class="when">' + escHtml(r.label) + '</div>');
    lines.push('        <div>');
    lines.push('          <h3>' + escHtml(r.title) + '</h3>');
    lines.push('          <p>' + (r.html || escHtml(r.text)) + '</p>');
    if (r.mirror) {
      lines.push('          <p class="mirror-line"><span class="mirror-tag">◐ second reading</span>' + r.mirror + '</p>');
    }
    lines.push('        </div>');
    lines.push('      </div>');
    return lines.join('\n');
  }).join('\n');
}

/** Repos deliberately kept off the hub: superseded + profile readme. */
const GITHUB_EXCLUSIONS = ['ozmos-343', 'ozmos343'];

/**
 * Compute the GitHub section rows: public repos, minus repos linked
 * from cards, minus exclusions, newest push first.
 *
 * `repos` entries: {name, description, language, url, pushedAt,
 * visibility?}. Visibility, when present, must be PUBLIC — private
 * repos never render, whatever the caller fetched.
 */
function computeGithubRows(data, repos) {
  const cardRepos = new Set();
  data.projects.forEach(function (p) {
    cardLinks(p).forEach(function (l) {
      const m = l.url.match(/github\.com\/ozmos343\/([^/?#]+)/);
      if (m) cardRepos.add(m[1]);
    });
  });
  // Registry override table (PROGRAMMATIC.md): hand copy for
  // description/language only, seeded from the old hand rows so
  // nothing oz wrote is lost. Order is last activity, most recent
  // push first (oz dec 13 2026) — overrides never carry order.
  const overrides = data.githubOverrides || {};
  return repos
    .filter(function (r) { return !r.visibility || r.visibility === 'PUBLIC'; })
    .filter(function (r) { return !cardRepos.has(r.name); })
    .filter(function (r) { return GITHUB_EXCLUSIONS.indexOf(r.name) === -1; })
    .slice()
    .sort(function (a, b) {
      return String(b.pushedAt || '').localeCompare(String(a.pushedAt || ''));
    })
    .map(function (r) {
      const o = overrides[r.name] || {};
      const language = o.language || r.language;
      return {
        name: r.name,
        language: language ? String(language).toUpperCase() : '',
        description: o.description || r.description || '',
        url: r.url || ('https://github.com/ozmos343/' + r.name),
        pushedAt: r.pushedAt || '',
      };
    });
}

/** GitHub rows per page (oz dec 13 2026: ~5, pager controls). */
const GITHUB_PAGE_SIZE = 5;

/**
 * GitHub section markup: all rows (no-js shows everything) plus
 * pager controls and the paging script. The script is the only
 * thing that hides rows, so the section degrades to the full
 * list with javascript off. Buttons are real <button>s —
 * keyboard focus and activation come free; the page label is
 * aria-live. Touch targets are 44px for phone use.
 */
function renderGithubRows(rows) {
  const pages = Math.max(1, Math.ceil(rows.length / GITHUB_PAGE_SIZE));
  const body = rows.map(function (r) {
    return [
      '      <div class="row" data-github-row>',
      '        <div class="when">' + escHtml(r.language) + '</div>',
      '        <div>',
      '          <h3><a href="' + escAttr(r.url) + '" target="_blank" rel="noopener">' + escHtml(r.name) + '</a></h3>',
      '          <p>' + escHtml(r.description) + '</p>',
      '        </div>',
      '      </div>',
    ].join('\n');
  }).join('\n');
  if (pages < 2) return body;
  // numbered selector (oz dec 13 13:52): jump to any page, not
  // just prev/next. current page carries aria-current + pressed.
  const numbers = [];
  for (let p = 0; p < pages; p++) {
    numbers.push('        <button type="button" class="chip-btn" data-github-page="' + p +
      '" style="min-height:44px;min-width:44px;padding:0 0.6rem" aria-label="go to page ' +
      (p + 1) + ' of github projects"' + (p === 0 ? ' aria-current="page" aria-pressed="true"' : ' aria-pressed="false"') +
      '>' + (p + 1) + '</button>');
  }
  const pager = [
    '      <div data-github-pager style="display:flex;flex-wrap:wrap;gap:0.75rem;align-items:center;margin-top:1rem">',
    '        <button type="button" class="chip-btn" data-github-prev style="min-height:44px;padding:0 1.1rem" aria-label="previous page of github projects">&larr; prev</button>',
  ].concat(numbers).concat([
    '        <button type="button" class="chip-btn" data-github-next style="min-height:44px;padding:0 1.1rem" aria-label="next page of github projects">next &rarr;</button>',
    '        <span data-github-page-label aria-live="polite">page 1 of ' + pages + '</span>',
    '      </div>',
    '      <script data-github-pager-script>',
    '      (function () {',
    '        var SIZE = ' + GITHUB_PAGE_SIZE + ';',
    '        var rows = Array.prototype.slice.call(document.querySelectorAll("[data-github-row]"));',
    '        var prev = document.querySelector("[data-github-prev]");',
    '        var next = document.querySelector("[data-github-next]");',
    '        var label = document.querySelector("[data-github-page-label]");',
    '        var nums = Array.prototype.slice.call(document.querySelectorAll("[data-github-page]"));',
    '        if (!rows.length || !prev || !next || !label) return;',
    '        var pages = Math.ceil(rows.length / SIZE), page = 0;',
    '        function show() {',
    '          rows.forEach(function (r, i) {',
    '            var off = i < page * SIZE || i >= (page + 1) * SIZE;',
    // hidden alone is not enough: .row{display:grid} overrides
    // the UA [hidden] rule in real browsers (oz dec 13 13:52,
    // all rows showed live while jsdom passed). set display too;
    // site.css carries the [hidden] guard as the other brace.
    '            r.hidden = off;',
    '            r.style.display = off ? "none" : "";',
    '          });',
    '          label.textContent = "page " + (page + 1) + " of " + pages;',
    '          prev.disabled = page === 0;',
    '          next.disabled = page === pages - 1;',
    '          nums.forEach(function (b, i) {',
    '            if (i === page) { b.setAttribute("aria-current", "page"); b.setAttribute("aria-pressed", "true"); }',
    '            else { b.removeAttribute("aria-current"); b.setAttribute("aria-pressed", "false"); }',
    '          });',
    '        }',
    '        prev.addEventListener("click", function () { if (page > 0) { page--; show(); } });',
    '        next.addEventListener("click", function () { if (page < pages - 1) { page++; show(); } });',
    '        nums.forEach(function (b, i) { b.addEventListener("click", function () { page = i; show(); }); });',
    '        show();',
    '      })();',
    '      </scr' + 'ipt>',
  ]).join('\n');
  return body + '\n' + pager;
}

/** Placeholder tokens extractTemplate leaves in the page shell. */
const TOKENS = {
  stats: '<!--hub:stats-->',
  chips: '<!--hub:chips-->',
  countLine: '<!--hub:count-line-->',
  featured: '<!--hub:featured-->',
  grid: '<!--hub:grid-->',
  githubRows: '<!--hub:github-rows-->',
  now: '<!--hub:now-->',
  updated: '{{hub:updated}}',
  count: '{{hub:count}}',
  dataJson: '{{hub:data-json}}',
};

/**
 * Turn the live index.html into a shell template: every data-driven
 * region replaced by a placeholder token. Throws if any anchor is
 * missing or ambiguous — a template that silently keeps hand-edited
 * content would fake parity, which is the one thing this must not do.
 */
function extractTemplate(html) {
  let out = html;

  function replaceRegion(openAnchor, closeAnchor, token, label, inline) {
    const start = out.indexOf(openAnchor);
    if (start === -1) throw new Error('template: open anchor missing for ' + label);
    if (out.indexOf(openAnchor, start + 1) !== -1) throw new Error('template: open anchor ambiguous for ' + label);
    const contentStart = start + openAnchor.length;
    const end = out.indexOf(closeAnchor, contentStart);
    if (end === -1) throw new Error('template: close anchor missing for ' + label);
    out = out.slice(0, contentStart) + (inline ? token : '\n' + token + '\n') + out.slice(end);
  }

  replaceRegion(
    '<div class="stats" id="statsMount" aria-label="Collection at a glance">',
    '\n      </div>', TOKENS.stats, 'stats');
  replaceRegion(
    '<div class="chips" id="chipsMount" role="group" aria-label="Filter by kind">',
    '\n        </div>', TOKENS.chips, 'chips');
  replaceRegion(
    '<p class="count-line" id="countLine" aria-live="polite">',
    '</p>', TOKENS.countLine, 'count line', true);
  replaceRegion(
    '<div id="featuredMount">',
    '\n    </div>\n    <div class="grid" id="gridMount">', TOKENS.featured, 'featured');
  replaceRegion(
    '<div class="grid" id="gridMount">',
    '\n    </div>\n    <div class="empty" id="emptyState">', TOKENS.grid, 'grid');

  // GitHub rows: the .rows div inside the github section only.
  const ghSection = out.indexOf('<section id="github-projects">');
  if (ghSection === -1) throw new Error('template: github section missing');
  const ghRowsOpen = '<div class="rows">';
  const ghStart = out.indexOf(ghRowsOpen, ghSection);
  if (ghStart === -1) throw new Error('template: github rows missing');
  const ghContentStart = ghStart + ghRowsOpen.length;
  const ghEnd = out.indexOf('\n    </div>\n  </section>', ghContentStart);
  if (ghEnd === -1) throw new Error('template: github rows close missing');
  out = out.slice(0, ghContentStart) + '\n' + TOKENS.githubRows + '\n' + out.slice(ghEnd);

  replaceRegion(
    '<div class="rows" id="nowMount">',
    '\n    </div>\n  </section>', TOKENS.now, 'now');

  // Updated/as-of tags: inner text only; the JS also sets these from
  // HUB_DATA.updated, and the injected data carries the same value.
  [['<span class="sec-tag" id="updatedTag">updated ', '</span>'],
   ['<span class="sec-tag" id="nowTag">as of ', '</span>']].forEach(function (pair) {
    const start = out.indexOf(pair[0]);
    if (start === -1) throw new Error('template: updated tag anchor missing: ' + pair[0]);
    const contentStart = start + pair[0].length;
    const end = out.indexOf(pair[1], contentStart);
    if (end === -1) throw new Error('template: updated tag close missing');
    out = out.slice(0, contentStart) + TOKENS.updated + out.slice(end);
  });

  // Meta descriptions carry the project count ("— 31 projects and
  // works in progress"); compute it instead of hand-bumping.
  const metaCount = /— \d+ projects and works in progress/g;
  const metaHits = out.match(metaCount) || [];
  if (metaHits.length !== 3) throw new Error('template: expected 3 meta count phrases, found ' + metaHits.length);
  out = out.replace(metaCount, '— ' + TOKENS.count + ' projects and works in progress');

  // The HUB_DATA literal becomes injected JSON, so the page's own
  // filter/flip code reads registry data, not a baked second copy.
  const dataStart = out.indexOf('var HUB_DATA = {');
  if (dataStart === -1) throw new Error('template: HUB_DATA missing');
  let i = dataStart + 'var HUB_DATA = '.length; // at the {
  let depth = 0, inStr = false, esc = false;
  for (; i < out.length; i++) {
    const c = out[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) break; }
  }
  if (depth !== 0) throw new Error('template: unbalanced HUB_DATA');
  out = out.slice(0, dataStart) + 'var HUB_DATA = ' + TOKENS.dataJson + ';' + out.slice(i + 2);

  Object.keys(TOKENS).forEach(function (k) {
    const token = TOKENS[k];
    const hits = out.split(token).length - 1;
    const expected = k === 'updated' ? 2 : (k === 'count' ? 3 : 1);
    if (hits !== expected) throw new Error('template: token ' + token + ' appears ' + hits + 'x, expected ' + expected);
  });

  return out;
}

/**
 * Render the full hub page: shell template + registry data +
 * computed GitHub rows. `repos` is the raw repo list (see
 * computeGithubRows); the section is always computed, never stored.
 */
function renderPage(template, data, repos) {
  const featured = data.projects.find(function (p) { return p.featured; });
  if (!featured) throw new Error('render: no featured project in registry data');
  const grid = data.projects
    .map(function (p, idx) { return p.featured ? null : renderCard(data, p, idx + 1); })
    .filter(Boolean)
    .join('\n');
  const dataJson = JSON.stringify({
    updated: data.updated,
    stats: data.stats,
    categories: data.categories,
    projects: data.projects,
    now: data.now,
  }).replace(/<\//g, '<\\/');

  const fills = {};
  fills[TOKENS.stats] = renderStats(data);
  fills[TOKENS.chips] = renderChips(data);
  fills[TOKENS.countLine] = 'Showing all ' + data.projects.length + ' projects';
  fills[TOKENS.featured] = renderFeatured(data, featured);
  fills[TOKENS.grid] = grid;
  fills[TOKENS.githubRows] = renderGithubRows(computeGithubRows(data, repos));
  fills[TOKENS.now] = renderNow(data);
  fills[TOKENS.updated] = escHtml(data.updated);
  fills[TOKENS.count] = String(data.projects.length);
  fills[TOKENS.dataJson] = dataJson;

  let out = template;
  Object.keys(fills).forEach(function (token) {
    out = out.split(token).join(fills[token]);
  });
  return out;
}

module.exports = {
  escHtml, escAttr, catLabels, searchText, cardLinks, badgeFor, tagsFor, linkFor,
  renderCard, renderFeatured, renderStats, renderChips, renderNow,
  computeGithubRows, renderGithubRows, extractTemplate, renderPage,
  GITHUB_EXCLUSIONS, GITHUB_PAGE_SIZE, TOKENS,
};
