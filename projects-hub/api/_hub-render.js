/**
 * Hub renderer — registry data in, hub page regions out.
 *
 * Pure functions that turn registry records into hub markup
 * (PROGRAMMATIC.md). Since the dec 19 2026 rearchitecture
 * (REARCHITECTURE.md, oz: showcase not launcher) the page shape
 * is: featured five big, then seven sections of compact cards,
 * two visible per section with a pager + show-all, search/filter
 * bypassing flat. The assignment — featured order, section
 * order, per-card section + weight tier — is explicit editorial
 * data in _hub-layout.json, merged over registry records here.
 * Markup semantics mirror the page's own client-side builder
 * (badgeFor/linkFor/searchText in index.html); where they
 * disagree, the pre-rendered HTML wins. One known case:
 * pre-rendered data-search appends "source github" on repo-linked
 * cards; the JS builder does not. We match the live page.
 *
 * No I/O in this module beyond the layout require. Callers
 * (render-hub.js, api/hub-runtime.js, api/hub-preview.js)
 * supply data, repos, and the page shell template.
 */
'use strict';

const LAYOUT = require('./_hub-layout.json');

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

/**
 * Merge the layout assignment over registry data
 * (REARCHITECTURE.md). Returns the featured five (manual order),
 * the seven sections with their cards in assignment order, and
 * every project in dom order. Layout extraCards (records the
 * registry does not carry yet) join the pool. A registry project
 * with no assignment is never dropped: it lands in
 * archive/experiments marked unfiled, so a new card is visible
 * the day it is registered and the layout debt is obvious.
 * A layout id with no record is skipped here and caught by the
 * test suite against current data.
 */
function mergeLayout(data, layout) {
  layout = layout || LAYOUT;
  const byId = {};
  data.projects.forEach(function (p) { byId[p.id] = p; });
  (layout.extraCards || []).forEach(function (p) {
    if (!byId[p.id]) byId[p.id] = p;
  });
  const featured = layout.featured
    .map(function (id) { return byId[id]; })
    .filter(Boolean)
    .map(function (p) { return { p: p, weight: 'featured' }; });
  const featuredIds = {};
  featured.forEach(function (c) { featuredIds[c.p.id] = true; });
  const sections = layout.sections.map(function (s) {
    return { id: s.id, label: s.label, cards: [] };
  });
  const sectionById = {};
  sections.forEach(function (s) { sectionById[s.id] = s; });
  Object.keys(layout.assignment).forEach(function (id) {
    const a = layout.assignment[id];
    const p = byId[id];
    if (!p || featuredIds[id] || !sectionById[a.section]) return;
    sectionById[a.section].cards.push({
      p: p, weight: a.weight || 'standard', sort: a.sort || 0,
    });
  });
  const assigned = {};
  featured.forEach(function (c) { assigned[c.p.id] = true; });
  sections.forEach(function (s) {
    s.cards.sort(function (a, b) { return a.sort - b.sort; });
    s.cards.forEach(function (c) { assigned[c.p.id] = true; });
  });
  const archive = sectionById['archive-experiments'] || sections[sections.length - 1];
  Object.keys(byId).forEach(function (id) {
    if (!assigned[id]) {
      archive.cards.push({ p: byId[id], weight: 'standard', sort: 999, unfiled: true });
    }
  });
  const ordered = featured.map(function (c) { return c.p; });
  sections.forEach(function (s) {
    s.cards.forEach(function (c) { ordered.push(c.p); });
  });
  return { featured: featured, sections: sections, ordered: ordered };
}

/** Weight label chip: tier by text + border, never color alone. */
function weightLabel(weight, indent) {
  if (weight === 'standard') return '';
  return indent + '<span class="weight-label">' + escHtml(weight) + '</span>';
}

/**
 * One featured-five card: big face, full copy. Keeps .card so
 * the shell decoration (titlebar, room accent) applies as before.
 */
function renderFeaturedCard(data, p, num) {
  const lines = [];
  lines.push('        <article class="card featured-card" data-card="" data-weight="featured" data-cat="' +
    escAttr(p.categories.join(' ')) + '" data-search="' + escAttr(searchText(data, p)) + '">');
  lines.push('          <div class="card-top">');
  lines.push(badgeFor(p, '            '));
  lines.push('            <span class="num">' + ('0' + num).slice(-2) + '</span>');
  lines.push('          </div>');
  lines.push(weightLabel('featured', '          '));
  lines.push('          <h3>' + escHtml(p.title) + '</h3>');
  lines.push('          <p>' + escHtml(p.summary) + '</p>');
  lines.push('          <p class="card-meta">filed under ' +
    escHtml(catLabels(data, p).join(', ')) + '</p>');
  lines.push('          <div class="detail">');
  (p.details || []).forEach(function (d) {
    lines.push('            <p>' + escHtml(d) + '</p>');
  });
  cardLinks(p).forEach(function (l) { lines.push(linkFor(l, '            ')); });
  lines.push(tagsFor(p, '            '));
  lines.push('          </div>');
  lines.push('        </article>');
  return lines.join('\n');
}

/** The featured five region: heading + big-card grid. */
function renderFeaturedFive(data, featured) {
  const lines = [];
  lines.push('      <section class="hub-section hub-featured" aria-label="Featured projects">');
  lines.push('        <div class="section-head">');
  lines.push('          <h2>featured</h2>');
  lines.push('          <span class="section-count">' + featured.length +
    ' projects — most proud, most used</span>');
  lines.push('        </div>');
  lines.push('        <div class="featured-grid">');
  featured.forEach(function (c, i) {
    lines.push(renderFeaturedCard(data, c.p, i + 1));
  });
  lines.push('        </div>');
  lines.push('      </section>');
  return lines.join('\n');
}

/**
 * One compact section card. Details stay in the dom (css hides
 * them on the compact face, flat search mode reveals them);
 * search indexes them via data-search either way.
 */
function renderCompactCard(data, card, num) {
  const p = card.p;
  const cls = 'card compact' + (card.weight === 'archive' ? ' weight-archive' : '');
  const lines = [];
  lines.push('          <article class="' + cls + '" data-card="" data-weight="' +
    escAttr(card.weight) + '"' + (card.unfiled ? ' data-unfiled=""' : '') +
    ' data-cat="' + escAttr(p.categories.join(' ')) +
    '" data-search="' + escAttr(searchText(data, p)) + '">');
  lines.push('            <div class="card-top">');
  lines.push(badgeFor(p, '              '));
  lines.push('              <span class="num">' + ('0' + num).slice(-2) + '</span>');
  lines.push('            </div>');
  const wl = weightLabel(card.weight, '            ');
  if (wl) lines.push(wl);
  lines.push('            <h3>' + escHtml(p.title) + '</h3>');
  lines.push('            <p>' + escHtml(p.summary) + '</p>');
  lines.push('            <p class="card-meta">filed under ' +
    escHtml(catLabels(data, p).join(', ')) + '</p>');
  lines.push('            <div class="detail compact-detail">');
  (p.details || []).forEach(function (d) {
    lines.push('              <p>' + escHtml(d) + '</p>');
  });
  lines.push('            </div>');
  cardLinks(p).forEach(function (l) { lines.push(linkFor(l, '            ')); });
  lines.push(tagsFor(p, '            '));
  lines.push('          </article>');
  return lines.join('\n');
}

/** Compact cards visible per section before paging (oz dec 19). */
const SECTION_PAGE_SIZE = 2;

/**
 * The seven sections: heading + count, compact cards (all in
 * the dom — no-js shows everything), pager controls. The pager
 * script is the only thing that hides cards, same contract as
 * the github pager. Numbering runs across the whole page in
 * dom order (featured first) so titlebars stay truthful.
 */
function renderSections(data, sections, startNum) {
  let num = startNum;
  const out = sections.map(function (s) {
    const lines = [];
    lines.push('      <section class="hub-section" data-section="' + escAttr(s.id) +
      '" aria-label="' + escAttr(s.label) + '">');
    lines.push('        <div class="section-head">');
    lines.push('          <h2>' + escHtml(s.label) + '</h2>');
    lines.push('          <span class="section-count">' + s.cards.length + ' projects</span>');
    lines.push('        </div>');
    lines.push('        <div class="section-cards">');
    s.cards.forEach(function (c) {
      num++;
      lines.push(renderCompactCard(data, c, num));
    });
    lines.push('        </div>');
    if (s.cards.length > SECTION_PAGE_SIZE) {
      lines.push('        <div class="section-pager" data-section-pager>');
      lines.push('          <button type="button" class="chip-btn pager-btn" data-section-prev aria-label="previous ' +
        escAttr(s.label) + ' projects">&larr; prev</button>');
      lines.push('          <span class="pager-count" data-section-count aria-live="polite">1–' +
        SECTION_PAGE_SIZE + ' of ' + s.cards.length + '</span>');
      lines.push('          <button type="button" class="chip-btn pager-btn" data-section-next aria-label="next ' +
        escAttr(s.label) + ' projects">next &rarr;</button>');
      lines.push('          <button type="button" class="chip-btn pager-btn" data-section-all aria-expanded="false" aria-label="show all ' +
        s.cards.length + ' ' + escAttr(s.label) + ' projects">show all ' + s.cards.length + '</button>');
      lines.push('        </div>');
    }
    lines.push('      </section>');
    return lines.join('\n');
  });
  out.push(sectionPagerScript());
  return out.join('\n');
}

/**
 * Section pager + flat-bypass script. Paging hides cards with
 * [hidden] + inline display (the github pager lesson: .card
 * display:flex overrides the UA [hidden] rule). Search or a
 * category chip suspends the hierarchy — pagers step aside,
 * every matching card shows flat under the shell filter's own
 * .hidden-card rule — and clearing restores paging where it was.
 * The count line is shell-owned while flat; unfiltered, this
 * script owns it, because "showing all" would lie about a paged
 * page.
 */
function sectionPagerScript() {
  return [
    '      <script data-section-pager-script>',
    '      (function () {',
    '        var SIZE = ' + SECTION_PAGE_SIZE + ';',
    '        var sections = Array.prototype.slice.call(document.querySelectorAll("[data-section]"));',
    '        var search = document.getElementById("search");',
    '        var countLine = document.getElementById("countLine");',
    '        var total = document.querySelectorAll("[data-card]").length;',
    '        var flat = false;',
    '        var state = sections.map(function (sec) {',
    '          return {',
    '            sec: sec, page: 0, expanded: false,',
    '            cards: Array.prototype.slice.call(sec.querySelectorAll("[data-card]")),',
    '            prev: sec.querySelector("[data-section-prev]"),',
    '            next: sec.querySelector("[data-section-next]"),',
    '            all: sec.querySelector("[data-section-all]"),',
    '            label: sec.querySelector("[data-section-count]"),',
    '            name: sec.getAttribute("aria-label") || "section"',
    '          };',
    '        });',
    '        function pages(st) { return Math.max(1, Math.ceil(st.cards.length / SIZE)); }',
    '        function show(st) {',
    '          var paged = !flat && !st.expanded && st.cards.length > SIZE;',
    '          st.cards.forEach(function (c, i) {',
    '            var off = paged && (i < st.page * SIZE || i >= (st.page + 1) * SIZE);',
    '            c.hidden = off;',
    '            c.style.display = off ? "none" : "";',
    '          });',
    '          if (!st.label) return;',
    '          if (st.expanded) {',
    '            st.label.textContent = "all " + st.cards.length + " shown";',
    '          } else {',
    '            var lo = st.page * SIZE + 1;',
    '            var hi = Math.min(st.cards.length, (st.page + 1) * SIZE);',
    '            st.label.textContent = lo + "\\u2013" + hi + " of " + st.cards.length;',
    '          }',
    '          st.prev.disabled = st.expanded || st.page === 0;',
    '          st.next.disabled = st.expanded || st.page === pages(st) - 1;',
    '          st.all.setAttribute("aria-expanded", st.expanded ? "true" : "false");',
    '          st.all.textContent = st.expanded ? "show fewer" : "show all " + st.cards.length;',
    '          st.all.setAttribute("aria-label", (st.expanded ? "show fewer " : "show all " + st.cards.length + " ") + st.name + " projects");',
    '        }',
    '        function showAll() { state.forEach(show); }',
    '        state.forEach(function (st) {',
    '          if (!st.prev) return;',
    '          st.prev.addEventListener("click", function () { if (st.page > 0) { st.page--; show(st); } });',
    '          st.next.addEventListener("click", function () { if (st.page < pages(st) - 1) { st.page++; show(st); } });',
    '          st.all.addEventListener("click", function () { st.expanded = !st.expanded; show(st); });',
    '        });',
    '        function isFlat() {',
    '          if (search && search.value.trim()) return true;',
    '          var pressed = document.querySelector(".chip-btn[data-filter][aria-pressed=\\"true\\"]");',
    '          return !!pressed && pressed.getAttribute("data-filter") !== "all";',
    '        }',
    '        function syncFlat() {',
    '          var now = isFlat();',
    '          if (now !== flat) {',
    '            flat = now;',
    '            document.body.classList.toggle("hub-flat", flat);',
    '            showAll();',
    '          }',
    '          if (!flat && countLine) {',
    '            countLine.textContent = total + " projects \\u2014 featured five up top, the rest in paged sections";',
    '          }',
    '        }',
    '        if (search) search.addEventListener("input", function () { setTimeout(syncFlat, 0); });',
    '        Array.prototype.forEach.call(document.querySelectorAll(".chip-btn[data-filter]"), function (chip) {',
    '          chip.addEventListener("click", function () { setTimeout(syncFlat, 0); });',
    '        });',
    '        showAll();',
    '        document.addEventListener("DOMContentLoaded", syncFlat);',
    '        setTimeout(syncFlat, 0);',
    '      })();',
    '      </scr' + 'ipt>',
  ].join('\n');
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
  const layout = mergeLayout(data);
  if (!layout.featured.length) throw new Error('render: no featured projects resolve from layout');
  // merged view: every consumer (stats, chips, search, github
  // exclusion, injected HUB_DATA) sees the same 39-card pool in
  // dom order — the shell titlebar script maps cards to projects
  // by position, so order here is load-bearing.
  const merged = {
    updated: data.updated,
    stats: data.stats,
    categories: data.categories,
    projects: layout.ordered,
    now: data.now,
    githubOverrides: data.githubOverrides,
  };
  const dataJson = JSON.stringify({
    updated: merged.updated,
    stats: merged.stats,
    categories: merged.categories,
    projects: merged.projects,
    now: merged.now,
  }).replace(/<\//g, '<\\/');

  const fills = {};
  fills[TOKENS.stats] = renderStats(merged);
  fills[TOKENS.chips] = renderChips(merged);
  fills[TOKENS.countLine] = merged.projects.length +
    ' projects — featured five up top, the rest in paged sections';
  fills[TOKENS.featured] = renderFeaturedFive(merged, layout.featured);
  fills[TOKENS.grid] = renderSections(merged, layout.sections, layout.featured.length);
  fills[TOKENS.githubRows] = renderGithubRows(computeGithubRows(merged, repos));
  fills[TOKENS.now] = renderNow(merged);
  fills[TOKENS.updated] = escHtml(merged.updated);
  fills[TOKENS.count] = String(merged.projects.length);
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
  mergeLayout, renderFeaturedCard, renderFeaturedFive,
  renderCompactCard, renderSections, sectionPagerScript,
  computeGithubRows, renderGithubRows, extractTemplate, renderPage,
  GITHUB_EXCLUSIONS, GITHUB_PAGE_SIZE, SECTION_PAGE_SIZE, TOKENS, LAYOUT,
};
