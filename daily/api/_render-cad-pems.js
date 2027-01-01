'use strict';
/**
 * _render-cad-pems.js — pure renderer for the cads/pems + lifelog page.
 *
 * first ssr route (dec 11 2026). the page this replaces was prebaked:
 * a build step read data.json and spat out 94k of html committed to
 * the repo. now the entries live behind the cads api, this function
 * renders them on demand, and the cdn edge holds the copy. same
 * face, same copy where it still makes sense — a faithful recreation,
 * not a redesign. dec 14 2026 it became the battery (spec:
 * cads-api/SPEC.md): four negative dimensions and their four
 * positive inverses, paired, one graph split in half, positive top /
 * negative bottom, shared x axis and 0-10 y scale, emoji as the primary indicator with a
 * legend on every surface, emoji glyphs as the plotted points
 * (dots one toggle away). ⏭️ skip was renamed discontent — same
 * dimension, same readings, historical Skip keys still plot.
 *
 * pure on purpose: data in, html string out, no fetch, no vercel.
 * the handler (_cad-pems-handler.js) does the fetching; tests drive
 * this directly with fixture data. partial entries are first-class:
 * any dimension may be null (oz drops "S5" in chat at 1am and that
 * is a whole entry), so every readout, chart line, and card copes
 * with missing values instead of pretending they are zero.
 */
const { escapeHtml: esc, pageShell, endpointLinks } = require('./_ssr/html');

/**
 * the battery: eight dimensions, four negative and their four
 * positive inverses, in pair order (spec dec 14 2026). negative
 * colors are the page's old contract — craving green, anxiety
 * amber, depression pink, discontent keeps skip's cyan, continuity
 * of the line over the name change. positives are pair-matched
 * lighter/desaturated variants of their negative's hue so the eye
 * pairs them across the split; oz eyeball pending. emoji is the
 * primary indicator everywhere; the legend maps glyph to name.
 */
const DIMENSIONS = [
  { key: 'Cravings', name: 'craving', emoji: '💉', polarity: 'negative', pair: 'Satisfaction', color: '#41ff70' },
  { key: 'NicotineCraving', name: 'nicotine craving', emoji: '🚬', polarity: 'negative', pair: null, color: '#ff8c42', dash: '7 4' },
  { key: 'Anxiety', name: 'anxiety', emoji: '😬', polarity: 'negative', pair: 'Comfort', color: '#ffb000' },
  { key: 'Depression', name: 'depression', emoji: '😔', polarity: 'negative', pair: 'Inspiration', color: '#ff2e88' },
  { key: 'Discontent', name: 'discontent', emoji: '⏭️', polarity: 'negative', pair: 'Contentment', color: '#00e5ff', legacyKey: 'Skip' },
  { key: 'Satisfaction', name: 'satisfaction', emoji: '😌', polarity: 'positive', pair: 'Cravings', color: '#a4e8b0' },
  { key: 'Comfort', name: 'comfort', emoji: '🫠', polarity: 'positive', pair: 'Anxiety', color: '#ffd08a' },
  { key: 'Inspiration', name: 'inspiration', emoji: '✨', polarity: 'positive', pair: 'Depression', color: '#ffa4c8' },
  { key: 'Contentment', name: 'contentment', emoji: '▶️', polarity: 'positive', pair: 'Discontent', color: '#93e2f0' },
];
DIMENSIONS.forEach((d) => { d.label = `${d.emoji} ${d.name}`; d.short = d.emoji; });
const NEGATIVE = DIMENSIONS.filter((d) => d.polarity === 'negative');
const POSITIVE = DIMENSIONS.filter((d) => d.polarity === 'positive');
/** [negative, positive] pairs, for pair-grouped readout/stats. */
const PAIRS = NEGATIVE.map((n) => [n, DIMENSIONS.find((d) => d.key === n.pair)].filter(Boolean));
/* halves of the one split graph (oz, dec 16 2026): positive on
   top, negative on bottom. */
const PANELS = [
  { id: 'positive', title: 'positive', dims: POSITIVE },
  { id: 'negative', title: 'negative', dims: NEGATIVE },
];

const PEMS_KEYS = ['Physical', 'Emotional', 'Mental', 'Spiritual'];

/** @param {*} v @returns {boolean} true when v is a recorded score. */
function isScore(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * one dimension's score on an entry, or null when unmeasured.
 * accepts the new emit shape (scores: all dimensions, nulls partial)
 * and the legacy one (CADS: negative four, Discontent under its
 * historical Skip key). positives absent/null are gaps, never 0.
 * @param {object} e @param {object} dim @returns {number|null}
 */
function scoreOf(e, dim) {
  const bags = [e && e.scores, e && e.CADS];
  for (const bag of bags) {
    if (!bag) continue;
    if (isScore(bag[dim.key])) return bag[dim.key];
    if (dim.legacyKey && isScore(bag[dim.legacyKey])) return bag[dim.legacyKey];
  }
  return null;
}

/** per-dimension context/note string, legacy key included. */
function contextOf(e, dim, suffix) {
  const bags = [e && e.scores, e && e.CADS];
  for (const bag of bags) {
    if (!bag) continue;
    const v = bag[dim.key + suffix] ||
      (dim.legacyKey ? bag[dim.legacyKey + suffix] : null);
    if (typeof v === 'string' && v) return v;
  }
  return null;
}

/**
 * entries sorted oldest-first by timestamp (date as tiebreak).
 * @param {Array} entries @returns {Array} new array, input untouched.
 */
function sortAsc(entries) {
  return (entries || []).slice().sort((x, y) => {
    const a = String(x.timestamp || x.date || '');
    const b = String(y.timestamp || y.date || '');
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

/**
 * last known value per dimension: scan newest-first, take the first
 * recorded score. with partial entries the answers can come
 * from eight different entries, so each carries its own date.
 *
 * @param {Array} entries
 * @returns {Object<string,{value:number,date:string}|null>}
 */
function latestReadout(entries) {
  const desc = sortAsc(entries).reverse();
  const out = {};
  DIMENSIONS.forEach((dim) => {
    out[dim.key] = null;
    for (const e of desc) {
      const v = scoreOf(e, dim);
      if (isScore(v)) {
        out[dim.key] = { value: v, date: e.date || '' };
        break;
      }
    }
  });
  return out;
}

/**
 * per-dimension average + highest over recorded scores only.
 * @param {Array} entries
 * @returns {Object<string,{avg:number|null,high:number|null,count:number}>}
 */
function dimensionStats(entries) {
  const out = {};
  DIMENSIONS.forEach((dim) => {
    const vals = (entries || [])
      .map((e) => scoreOf(e, dim))
      .filter(isScore);
    out[dim.key] = {
      count: vals.length,
      avg: vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null,
      high: vals.length ? Math.max.apply(null, vals) : null,
    };
  });
  return out;
}


const DAY_MS = 86400000;
/** chart window cap: rolling 30 days, growing from the oldest
 * entry until the data spans a full month (oz, dec 11+12 2026). */
const WINDOW_DAYS = 30;
/** a scored gap longer than this breaks the line (a missed day). */
const GAP_MS = 36 * 3600000;

/**
 * entry time in ms: the real timestamp when present, else the date
 * at noon local — never invented precision beyond that.
 * @param {object} e @returns {number} ms, NaN when unparseable.
 */
function entryTime(e) {
  const t = e && e.timestamp ? Date.parse(e.timestamp) : NaN;
  if (Number.isFinite(t)) return t;
  return e && e.date ? Date.parse(`${e.date}T12:00:00`) : NaN;
}

/**
 * the chart window [start, end] in ms (oz, dec 12 2026: "rolling
 * starting at the oldest available... left edge should be the first
 * data... end where the most recent data is... graph grow until it
 * hits the rolling window"). end is the latest entry; start is the
 * oldest entry while the span is under 30 days, then end-30d (true
 * rolling). a single instant pads half a day each side so the point
 * is not glued to an edge. no entries: last 30 days ending now.
 * @param {Array} entries @param {number} [nowMs] injectable for tests.
 * @returns {{start:number,end:number,full:boolean}}
 */
function chartWindow(entries, nowMs) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const times = (entries || []).map(entryTime).filter(Number.isFinite);
  if (!times.length) return { start: now - WINDOW_DAYS * DAY_MS, end: now, full: true };
  const end = Math.max.apply(null, times);
  const oldest = Math.min.apply(null, times);
  const full = end - oldest >= WINDOW_DAYS * DAY_MS;
  let start = full ? end - WINDOW_DAYS * DAY_MS : oldest;
  let stop = end;
  if (stop - start < DAY_MS) { start -= DAY_MS / 2; stop += DAY_MS / 2; }
  return { start, end: stop, full };
}

/** window label: "last 30 days" once full, else "since nov 23". */
function windowLabel(entries, nowMs) {
  const w = chartWindow(entries, nowMs);
  if (w.full) return 'last 30 days';
  const times = (entries || []).map(entryTime).filter(Number.isFinite);
  const oldest = times.length ? Math.min.apply(null, times) : w.start;
  return `since ${fmtTick(oldest).toLowerCase()}`;
}

/** entries whose real time falls inside the rolling window. */
function windowEntries(entries, nowMs) {
  const w = chartWindow(entries, nowMs);
  return sortAsc(entries).filter((e) => {
    const t = entryTime(e);
    return Number.isFinite(t) && t >= w.start && t <= w.end;
  });
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** @param {number} ms @returns {string} e.g. "Dec 6" (local). */
function fmtTick(ms) {
  const d = new Date(ms);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}


/**
 * emoji glyph size by point density in a panel: glyphs need
 * ~15px to read, but anytime capture clusters readings minutes
 * apart and full-size glyphs collide where dots merely touch —
 * so the glyph shrinks as the panel fills. the dots/emoji toggle
 * is the escape hatch either way.
 * @param {number} points @returns {number} font-size px.
 */
function glyphSize(points) {
  if (points <= 40) return 15;
  if (points <= 90) return 12;
  if (points <= 160) return 10;
  return 8.5;
}

/**
 * wrap the one split-graph svg: marker-mode toggle (emoji points
 * by default, dots for precision — both marker types are in the
 * svg, css shows one) + "all" reset for isolate. no legend row:
 * the readout chips below carry swatch+emoji+name+value and are
 * the legend; clicking one isolates that series (oz, dec 16 2026).
 * @param {string} svg
 * @returns {string}
 */
function chartBlockHtml(svg) {
  return '<div class="battery-chart" data-marker-mode="emoji">'
    + '<div class="marker-row"><button type="button" data-marker-toggle aria-pressed="true">points: emoji</button>'
    + '<button type="button" data-isolate-all hidden>all</button>'
    + '<span class="note">click a readout chip below to isolate a series</span></div>'
    + svg + '</div>';
}

/**
 * one plotted point, both marker forms: an emoji glyph (default)
 * and a dot (toggle). the tooltip rides on both so hover works
 * in either mode.
 */
function pointHtml(dim, cx, cy, glyph, when, value) {
  const title = `<title>${esc(dim.label)} ${value} · ${esc(when)}</title>`;
  return `<circle class="pt-dot" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.5" fill="${dim.color}">${title}</circle>`
    + `<text class="pt-emoji" x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" font-size="${glyph}" text-anchor="middle">${esc(dim.emoji)}${title}</text>`;
}

/**
 * the battery chart: ONE large graph split in half (oz, dec 16
 * 2026, superseding dec 14 two-panel negative-on-top): positive
 * four on top, negative four on bottom, one shared time axis,
 * same 0-10 y both halves, divider between halves, x ticks under
 * the bottom half. x is the entry's actual timestamp inside the
 * growing/rolling 30-day window; nulls are gaps never zero, a
 * scored gap over 36h breaks the segment, a lone point still
 * draws. emoji glyph markers by default, dots one toggle away.
 * no js needed to read it.
 *
 * @param {Array} entries - any order; sorted inside.
 * @param {number} [nowMs] - injectable clock for tests.
 * @returns {string} chart block markup ('' when nothing in window).
 */
function chartSvg(entries, nowMs) {
  const w = chartWindow(entries, nowMs);
  const asc = windowEntries(entries, nowMs);
  if (!asc.length) return '';
  const W = 880; const H = 392;
  const L = 44; const R = 860;
  const halves = [
    { id: 'positive', title: 'positive', dims: POSITIVE, T: 30, B: 170 },
    { id: 'negative', title: 'negative', dims: NEGATIVE, T: 216, B: 356 },
  ];
  const x = (t) => L + ((t - w.start) / (w.end - w.start)) * (R - L);
  const spanDays = (w.end - w.start) / DAY_MS;
  const stepDays = spanDays <= 6 ? 1 : spanDays <= 12 ? 2 : 5;
  const tickTimes = [];
  for (let t = w.start; t < w.end - stepDays * DAY_MS / 2; t += stepDays * DAY_MS) tickTimes.push(t);
  tickTimes.push(w.end);
  const names = (dims) => dims.map((d) => d.label).join(', ');
  const parts = [`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="the battery, one graph split in half: positive dimensions ${esc(names(POSITIVE))} on top, negative dimensions ${esc(names(NEGATIVE))} on bottom, 0 to 10 both halves, ${esc(windowLabel(entries, nowMs))}, ${esc(fmtTick(w.start))} to ${esc(fmtTick(w.end))}, points at actual check-in times" class="chart-svg battery-chart-svg" preserveAspectRatio="xMidYMid meet">`];
  tickTimes.forEach((t, i) => {
    parts.push(`<line x1="${x(t).toFixed(1)}" y1="${halves[0].T}" x2="${x(t).toFixed(1)}" y2="${halves[1].B}" class="grid" />`);
    const anchor = i === 0 ? 'start' : i === tickTimes.length - 1 ? 'end' : 'middle';
    parts.push(`<text x="${x(t).toFixed(1)}" y="${halves[1].B + 24}" class="axis" text-anchor="${anchor}">${esc(fmtTick(t))}</text>`);
  });
  parts.push(`<line x1="${L}" y1="193" x2="${R}" y2="193" class="chart-divider" />`);
  halves.forEach((half) => {
    const y = (v) => half.B - (v / 10) * (half.B - half.T);
    parts.push(`<g data-half="${half.id}" aria-label="${half.id} dimensions">`);
    parts.push(`<text x="${L}" y="${half.T - 10}" class="panel-title">${half.title}</text>`);
    for (let g = 0; g <= 10; g += 2) {
      parts.push(`<line x1="${L}" y1="${y(g).toFixed(1)}" x2="${R}" y2="${y(g).toFixed(1)}" class="grid" />`);
      parts.push(`<text x="${L - 8}" y="${(y(g) + 4).toFixed(1)}" class="axis" text-anchor="end">${g}</text>`);
    }
    const points = half.dims.reduce((n, dim) =>
      n + asc.filter((e) => isScore(scoreOf(e, dim))).length, 0);
    const glyph = glyphSize(points);
    half.dims.forEach((dim) => {
      parts.push(`<g class="series" data-series="${esc(dim.key)}">`);
      let segment = [];
      let lastT = null;
      const flush = () => {
        if (segment.length > 1) {
          const pts = segment.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
          parts.push(`<polyline points="${pts}" fill="none" stroke="${dim.color}" stroke-width="2.5"${dim.dash ? ` stroke-dasharray="${dim.dash}"` : ''} />`);
        }
        segment = [];
        lastT = null;
      };
      asc.forEach((e) => {
        const v = scoreOf(e, dim);
        if (!isScore(v)) { flush(); return; }
        const t = entryTime(e);
        if (lastT !== null && t - lastT > GAP_MS) flush();
        segment.push([x(t), y(v)]);
        lastT = t;
        const when = `${e.date || ''}${e.time ? ` ${e.time}` : ''}`;
        parts.push(pointHtml(dim, x(t), y(v), glyph, when, v));
      });
      flush();
      parts.push('</g>');
    });
    parts.push('</g>');
  });
  parts.push('</svg>');
  return chartBlockHtml(parts.join('\n'));
}

/**
 * one problem/experiment block: text, status, the two hypotheses
 * (the scientific-method part — cause + what might help), followups.
 * @param {object} p @returns {string}
 */
function problemHtml(p) {
  const bits = [`<div class="problem"><p class="prob-text">${esc(p.text)}`];
  if (p.status) bits.push(` <span class="status status-${esc(p.status)}">${esc(p.status)}</span>`);
  bits.push('</p>');
  if (p.cause_hypothesis) bits.push(`<p class="hyp"><strong>where from:</strong> ${esc(p.cause_hypothesis)}</p>`);
  if (p.action_hypothesis) bits.push(`<p class="hyp"><strong>what might help:</strong> ${esc(p.action_hypothesis)}</p>`);
  if (p.note) bits.push(`<p class="hyp"><strong>note:</strong> ${esc(p.note)}</p>`);
  const fus = (p.followups || []).filter(Boolean);
  if (fus.length) {
    bits.push('<ul class="followups">');
    fus.forEach((f) => {
      const when = f.time || f.timestamp || '';
      const what = [
        f.still_there === true ? 'still there' : f.still_there === false ? 'gone' : '',
        f.tried ? `tried: ${f.tried}` : '',
        f.worked === true ? 'worked' : f.worked === false ? "didn't work" : '',
        f.note || '',
      ].filter(Boolean).join(' · ');
      bits.push(`<li>${when ? `<span class="fu-time">${esc(when)}</span> — ` : ''}${esc(what)}</li>`);
    });
    bits.push('</ul>');
  }
  bits.push('</div>');
  return bits.join('\n');
}

/**
 * one check-in entry block inside its day card. renders whatever the
 * entry actually has: scores present, pems present, process, note,
 * problems — and nothing it doesn't. per-dimension context/note
 * strings ride along when the api includes them (Cravings_context
 * and friends from the migrated data).
 *
 * @param {object} e @returns {string}
 */
/** date + HH:MM 24h in oz's timezone (america/chicago), from the
 * real timestamp; falls back to date + recorded time string. */
function fmtEntryStamp(e) {
  const t = e && e.timestamp ? Date.parse(e.timestamp) : NaN;
  if (Number.isFinite(t)) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t));
    const p = {}; parts.forEach((x) => { p[x.type] = x.value; });
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
  }
  return [e && e.date, e && e.time].filter(Boolean).join(' ');
}
function entryHtml(e, discourseFragment) {
  // chips: emoji-labeled values, partials show only what
  // was measured, negatives then positives (reads like the graph).
  const chips = DIMENSIONS
    .filter((dim) => isScore(scoreOf(e, dim)))
    .map((dim) => `<span class="chip" style="border-color:${dim.color}">${esc(dim.emoji)} <b style="color:${dim.color}">${scoreOf(e, dim)}</b></span>`)
    .join(' ');
  const bits = ['<div class="entry">'];
  bits.push(`<p class="entry-head"><span class="entry-time">${esc(fmtEntryStamp(e))}</span> ${chips || '<span class="chip">no scores</span>'}</p>`);
  DIMENSIONS.forEach((dim) => {
    ['_context', '_note'].forEach((suffix) => {
      const v = contextOf(e, dim, suffix);
      if (typeof v === 'string' && v) {
        bits.push(`<p class="ctx"><strong>${esc(dim.name)}:</strong> ${esc(v)}</p>`);
      }
    });
  });
  const pems = e.PEMS || {};
  const pemsRows = PEMS_KEYS.filter((k) => pems[k])
    .map((k) => `<div><dt>${esc(k.toLowerCase())}</dt><dd>${esc(pems[k])}</dd></div>`);
  if (pemsRows.length) bits.push(`<dl class="pems">${pemsRows.join('\n')}</dl>`);
  if (e.process) bits.push(`<p class="process"><strong>process:</strong> ${esc(e.process)}</p>`);
  if (e.note) bits.push(`<p class="note-line"><strong>note:</strong> ${esc(e.note)}</p>`);
  (e.annotations || []).forEach((a) => {
    if (a && a.text) bits.push(`<p class="note-line"><strong>annotation:</strong> ${esc(a.text)}</p>`);
  });
  const problems = (e.problems || []).filter(Boolean);
  if (problems.length) {
    bits.push('<div class="problems"><p class="problems-kicker">problems &amp; experiments</p>');
    problems.forEach((p) => bits.push(problemHtml(p)));
    bits.push('</div>');
  }
  // discourse fragment (SPEC 3.8): server-rendered summary + turns
  // for this entry, fetched by the handler. absent fragment =
  // absent markup; a private/missing discourse leaves no trace.
  if (discourseFragment) bits.push(discourseFragment);
  bits.push('</div>');
  return bits.join('\n');
}

/**
 * one lifelog entry block. title/summary/body/type all optional in
 * the wild; render what's there.
 * @param {object} l @returns {string}
 */
function lifelogHtml(l) {
  const bits = ['<div class="log-entry">'];
  const head = [l.time, l.type].filter(Boolean).join(' · ');
  if (head) bits.push(`<p class="log-head">${esc(head)}</p>`);
  if (l.title) bits.push(`<p class="log-title">${esc(l.title)}</p>`);
  if (l.summary) bits.push(`<p class="log-summary">${esc(l.summary)}</p>`);
  if (l.body && l.body !== l.summary) bits.push(`<p class="log-body">${esc(l.body)}</p>`);
  bits.push('</div>');
  return bits.join('\n');
}

/**
 * group entries + lifelog by day, newest day first. a day with only
 * lifelog (dec 11, so far) still gets a card — that's the merged
 * view the static page had, kept.
 *
 * @param {Array} entries @param {Array} lifelog
 * @returns {Array<{date:string,entries:Array,lifelog:Array}>}
 */
function groupByDay(entries, lifelog) {
  const days = new Map();
  const bucket = (date) => {
    if (!days.has(date)) days.set(date, { date, entries: [], lifelog: [] });
    return days.get(date);
  };
  sortAsc(entries).forEach((e) => bucket(e.date || String(e.timestamp || '').slice(0, 10)).entries.push(e));
  sortAsc(lifelog).forEach((l) => bucket(l.date || String(l.timestamp || '').slice(0, 10)).lifelog.push(l));
  return Array.from(days.values())
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .map((d) => ({
      date: d.date,
      entries: d.entries.slice().reverse(),
      lifelog: d.lifelog.slice().reverse(),
    }));
}

/** page <style>: adapted from the static page; battery panels + pair readout added dec 14 2026. */
const PAGE_STYLE = `<style>
  .wrap{max-width:880px;margin:0 auto;padding:0 16px 48px}
  .backline{margin:34px 0 0;font-size:.9rem;color:var(--ink-dim,var(--dim))}
  .backline .pl-user{color:var(--green);font-weight:700}
  .toggle-row{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
  .kicker{font-family:var(--font-mono,monospace);font-size:.78rem;letter-spacing:.14em;text-transform:uppercase;color:var(--green);font-weight:700;margin:26px 0 14px}
  .kicker::before{content:"\\25B8 "}
  .lede{font-size:1rem;color:var(--ink-dim,var(--dim));margin:0 0 8px;max-width:44rem;line-height:1.6}
  .dateline,.how-runs{font-size:.88rem;color:var(--muted,var(--dim));margin:0 0 8px;line-height:1.6}
  .readout{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin:22px 0}
  .readout .cell{border:var(--border,1px solid var(--line));background:var(--surface);padding:14px;text-align:left;font:inherit;color:var(--ink);cursor:pointer;width:100%}
  .readout .cell .sw{display:inline-block;width:12px;height:12px;margin-right:6px;vertical-align:-1px}
  .readout .cell[aria-pressed="true"]{outline:2px solid var(--ink);outline-offset:-2px}
  .readout .cell.dimmed{opacity:.4}
  .chart-svg .chart-divider{stroke:var(--muted,var(--dim));stroke-width:2}
  .readout .cell b{display:block;font-size:2.4rem;line-height:1}
  .readout .cell span{font-size:.82rem;color:var(--muted,var(--dim));text-transform:uppercase;letter-spacing:.08em}
  .readout .cell small{display:block;font-size:.75rem;color:var(--muted,var(--dim));margin-top:4px}
  .stats-line{display:flex;flex-wrap:wrap;gap:8px 22px;font-size:.9rem;color:var(--ink-dim,var(--dim));margin:18px 0 0}
  .chart-wrap{border:var(--border,1px solid var(--line));background:var(--surface);padding:16px 12px 8px;margin:22px 0 8px}
  .chart-svg{width:100%;height:auto;display:block}
  .chart-svg .grid{stroke:var(--line);stroke-width:1}
  .chart-svg .axis{fill:var(--muted,var(--dim));font-size:11px;font-family:var(--font-mono,monospace)}

  .readout .pair{display:grid;gap:12px}
  .panel{margin:0 0 6px}
  .panel + .panel{border-top:1px solid var(--line);padding-top:10px;margin-top:14px}
  .chart-svg .panel-title{fill:var(--ink-dim,var(--dim));font-size:12px;font-family:var(--font-mono,monospace);letter-spacing:.12em;text-transform:uppercase}
  .chart-svg .pt-emoji{dominant-baseline:central}
  .battery-chart[data-marker-mode="emoji"] .pt-dot{display:none}
  .battery-chart[data-marker-mode="dot"] .pt-emoji{display:none}
  .marker-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:0 0 8px}
  .marker-row button{font:inherit;font-size:.85rem;background:var(--surface);color:var(--ink);border:var(--border,1px solid var(--line));padding:6px 10px;cursor:pointer;min-height:36px}
  .legend{display:flex;flex-wrap:wrap;gap:8px 18px;font-size:.88rem;margin:10px 0 0}
  .legend .sw{display:inline-block;width:12px;height:12px;margin-right:6px;vertical-align:-1px}
  .series-toggles{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 0}
  .series-toggles button{font:inherit;font-size:.85rem;background:var(--surface);color:var(--ink);border:var(--border,1px solid var(--line));padding:6px 10px;cursor:pointer;min-height:36px}
  .series-toggles button[aria-pressed="false"]{opacity:.45}
  .day{border:var(--border,1px solid var(--line));background:var(--surface);padding:16px;margin:0 0 16px}
  .day-head{display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap}
  .day-head h3{margin:0;font-size:1.05rem}
  .entry{border-top:1px solid var(--line);padding:12px 0 4px;margin-top:12px}
  .entry:first-of-type{border-top:0;margin-top:0}
  .entry-head{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:0 0 8px}
  .entry-time{font-family:var(--font-mono,monospace);color:var(--muted,var(--dim));font-size:.85rem}
  .chip{border:1px solid var(--line);padding:2px 8px;font-family:var(--font-mono,monospace);font-size:.85rem}
  .pems{display:grid;grid-template-columns:repeat(2,1fr);gap:8px 20px;margin:8px 0}
  .pems dt{font-size:.78rem;text-transform:uppercase;letter-spacing:.08em;color:var(--muted,var(--dim))}
  .pems dd{margin:2px 0 0}
  .ctx,.process,.note-line{margin:8px 0;line-height:1.6}
  .problems{margin:12px 0 0}
  .problems-kicker{font-size:.78rem;text-transform:uppercase;letter-spacing:.1em;color:var(--muted,var(--dim))}
  .problem{border-left:3px solid var(--line);padding:4px 0 4px 12px;margin:10px 0}
  .hyp{margin:6px 0;color:var(--ink-dim,var(--dim));line-height:1.6}
  .status{font-size:.75rem;text-transform:uppercase;letter-spacing:.08em;border:1px solid var(--line);padding:1px 6px}
  .followups{margin:8px 0;padding-left:18px;color:var(--ink-dim,var(--dim));line-height:1.6}
  .log-entry{border-top:1px dashed var(--line);padding:12px 0 4px;margin-top:12px}
  .log-head{font-family:var(--font-mono,monospace);font-size:.82rem;color:var(--muted,var(--dim));margin:0 0 6px}
  .log-title{font-weight:700;margin:0 0 6px}
  .log-summary,.log-body{margin:0 0 8px;line-height:1.6;color:var(--ink-dim,var(--dim))}
  .note{font-size:.88rem;color:var(--muted,var(--dim));line-height:1.6}
  /* discourse embed (SPEC 3.8): fragment dresses like daily — its
     theme vars map onto daily tokens (note daily --border is a
     full border shorthand, so --discourse-border must be a color),
     and the box can never widen the page on a 390px phone. */
  .discourse{--discourse-text:var(--ink);--discourse-bg:var(--surface);--discourse-border:var(--line-strong);max-width:100%;box-sizing:border-box;overflow-wrap:anywhere;margin:12px 0;line-height:1.6}
  .discourse img,.discourse textarea,.discourse input,.discourse button{max-width:100%;box-sizing:border-box}
  .discourse label{display:block;margin:8px 0}
  .discourse input:not([type="checkbox"]){width:100%;min-height:36px}
  .discourse button{font:inherit;min-height:40px;padding:6px 12px;cursor:pointer}
  .discourse summary{cursor:pointer;min-height:36px}
  .error-box{border:1px solid var(--red,#ff2a00);padding:16px;margin:22px 0;line-height:1.6}
  footer{margin-top:36px}
  @media (max-width:640px){.readout{grid-template-columns:repeat(2,1fr);gap:8px}.readout .cell b{font-size:1.8rem}.pems{grid-template-columns:1fr}}
</style>`;

/**
 * enhancement script: theme toggle + chart series/marker toggles. the page
 * is complete without it; this only flips data-theme (persisted
 * under the shared key) and hides/shows svg series groups.
 * full theme/palette/font selector is the standing standard for new
 * hub properties — deferred here, light/dark toggle ships now.
 */
const PAGE_SCRIPT = `<script>
(function(){
  var btn=document.getElementById('themeToggle');
  function sync(){var t=document.documentElement.getAttribute('data-theme')||'dark';
    if(btn){btn.setAttribute('aria-pressed',t==='light'?'true':'false');
    btn.textContent=t==='light'?'\\u25d0 dark':'\\u25d0 paper';}}
  if(btn){btn.addEventListener('click',function(){
    var t=document.documentElement.getAttribute('data-theme')==='light'?'dark':'light';
    document.documentElement.setAttribute('data-theme',t);
    try{window.localStorage.setItem('casuconsulto-theme',t);}catch(e){}
    sync();});}
  sync();
  var isolated=null;
  function applyIsolate(){
    document.querySelectorAll('[data-series]').forEach(function(g){
      g.style.display=(!isolated||g.getAttribute('data-series')===isolated)?'':'none';});
    document.querySelectorAll('[data-isolate]').forEach(function(b){
      var k=b.getAttribute('data-isolate');
      b.setAttribute('aria-pressed',isolated===k?'true':'false');
      b.classList.toggle('dimmed',!!isolated&&isolated!==k);});
    document.querySelectorAll('[data-isolate-all]').forEach(function(b){b.hidden=!isolated;});
  }
  document.querySelectorAll('[data-isolate]').forEach(function(b){
    b.addEventListener('click',function(){
      var k=b.getAttribute('data-isolate');
      isolated=(isolated===k)?null:k;applyIsolate();});});
  document.querySelectorAll('[data-isolate-all]').forEach(function(b){
    b.addEventListener('click',function(){isolated=null;applyIsolate();});});
  document.querySelectorAll('[data-marker-toggle]').forEach(function(b){
    b.addEventListener('click',function(){
      var wrap=b.closest('.battery-chart');
      var emoji=!wrap||wrap.getAttribute('data-marker-mode')!=='emoji';
      if(wrap){wrap.setAttribute('data-marker-mode',emoji?'emoji':'dot');}
      b.setAttribute('aria-pressed',emoji?'true':'false');
      b.textContent=emoji?'points: emoji':'points: dots';
    });});
})();
</script>`;

/**
 * the data endpoints this page advertises, in source and in prose.
 * @param {string} apiBase - e.g. https://api.casuconsulto.click/cads
 * @param {string} lifelogUrl
 * @returns {Array<{href:string,type:string,title:string,label:string}>}
 */
function endpointsFor(apiBase, lifelogUrl, discourseBase) {
  const base = String(apiBase || '').replace(/\/$/, '');
  const discourse = discourseBase ? [
    { href: `${String(discourseBase).replace(/\/$/, '')}/index.json`, type: 'application/json', title: 'discourse summaries, json', label: 'discourse.json' },
    { href: `${String(discourseBase).replace(/\/$/, '')}/index.txt`, type: 'text/plain', title: 'discourse summaries, plain text', label: 'discourse.txt' },
  ] : [];
  return [
    { href: `${base}/entries.json`, type: 'application/json', title: 'the battery entries, json', label: 'entries.json' },
    { href: `${base}/entries.csv`, type: 'text/csv', title: 'the battery entries, csv', label: 'entries.csv' },
    { href: `${base}/entries.txt`, type: 'text/plain', title: 'the battery entries, plain text', label: 'entries.txt' },
    { href: `${base}/measures.json`, type: 'application/json', title: 'what the measures mean, json', label: 'measures.json' },
    { href: `${base}/manifest.json`, type: 'application/json', title: 'api manifest, json', label: 'manifest.json' },
    { href: lifelogUrl, type: 'application/json', title: 'lifelog, json', label: 'lifelog.json' },
    ...discourse,
  ];
}

/**
 * render the whole page.
 *
 * @param {object} opts
 * @param {Array} [opts.entries] - api entries (contract: CADS/PEMS/...).
 * @param {Array} [opts.lifelog] - lifelog entries.
 * @param {string} opts.apiBase - cads api base, for endpoint links.
 * @param {string} opts.lifelogUrl - lifelog json url.
 * @param {object} opts.site - {url, siteName, ogImage, cssHref,
 *   touchIcon, heading, kicker} — daily and hub differ here only.
 * @param {string} [opts.error] - when set, render the honest error
 *   state instead of entries (handler answers 502). never fake data.
 * @param {string} [opts.discourseBase] - discourse api base, twins.
 * @param {Object<string,string>} [opts.discourseByEntryId] - entry
 *   id -> server-rendered discourse fragment html (handler-fetched,
 *   fail-open: missing id renders nothing).
 * @param {string} [opts.lifelogError] - lifelog failed but entries
 *   are fine: render entries, say the lifelog is missing.
 * @returns {string} full html document.
 */
function renderCadPemsPage(opts) {
  const o = opts || {};
  const site = o.site || {};
  const entries = o.entries || [];
  const lifelog = o.lifelog || [];
  const endpoints = endpointsFor(o.apiBase, o.lifelogUrl, o.discourseBase);
  const title = 'daily · the battery + lifelog · oz';
  const description = 'daily is the home for the things i do every day — the battery and the lifelog, merged by day. 💉 craving, 🚬 nicotine craving, 😬 anxiety, 😔 depression, ⏭️ discontent and the positive inverses 😌 satisfaction, 🫠 comfort, ✨ inspiration, ▶️ contentment, each 0–10, plus physical, emotional, mental, spiritual.';

  // embed identity (casu.json / kb/embed.md) comes from the render
  // itself: index-static.html is a snapshot of this page, so tags
  // hand-injected there vanish on regen and block the prod gate.
  const headExtra = [
    site.url ? `<link rel="canonical" href="${esc(site.url)}" />` : '',
    '<meta name="theme-color" content="#060606" />',
    site.touchIcon ? `<link rel="icon" href="${esc(site.touchIcon)}" />` : '',
    site.touchIcon ? `<link rel="apple-touch-icon" href="${esc(site.touchIcon)}" />` : '',
    '<link rel="manifest" href="/manifest.webmanifest" />',
    site.cssHref ? `<link rel="stylesheet" href="${esc(site.cssHref)}" />` : '',
    PAGE_STYLE,
  ].filter(Boolean).join('\n');

  const body = [];
  body.push('<div class="wrap">');
  body.push('<p class="backline"><span class="pl-user">oz@casuconsulto</span>:~/cad-pems$ <a href="https://casuconsulto.click/">cd .. — back to the hub</a></p>');
  body.push('<div class="toggle-row"><button class="chip-btn theme-toggle" id="themeToggle" type="button" aria-pressed="false" aria-label="theme: dark is the default; switch to the light paper variant">◐ paper</button></div>');
  body.push(`<p class="kicker">${esc(site.kicker || 'daily · 01 — the battery + lifelog')}</p>`);
  body.push(`<h1>${esc(site.heading || 'daily')}</h1>`);
  body.push('<p class="lede">daily is the home for the things i do every day — the battery and the lifelog, merged by day. the battery is nine gauges, each 0–10: five negative — craving, nicotine craving (the cigarette, not the needle), anxiety, depression, discontent (desire to change the way i\'m feeling) — and four positive inverses — satisfaction, comfort, inspiration, contentment. (discontent was called skip dec 11–14; same dimension, renamed.) plus physical, emotional, mental, spiritual, a line or two each. the lifelog is freeform: text, sound, images, a small idea — anything worth keeping from the day. the numbers and the log are public by my own call; other people\'s names and business stay out of it.</p>');
  body.push('<p class="how-runs">how it runs: battery/pems check-in around noon — the negatives first, the positive four after, if i feel like it — lifelog prompt around 3pm, each in its own chat, and scores dropped in chat anytime — an entry can be a single discontent score at 1am. toys built from lifelog ideas live at <a href="https://daily.casuconsulto.click/toys/">/toys/</a>. this page is server-rendered from the api on every request; no javascript needed to read it. raw data: '
    + endpointLinks(endpoints) + '.</p>');

  if (o.error) {
    body.push('<div class="error-box" role="alert">');
    body.push('<h2>the tracker api didn\'t answer</h2>');
    body.push(`<p>${esc(o.error)}</p>`);
    body.push('<p>no entries are shown because none were fetched — this page does not invent data. the endpoints themselves are linked above and in this page\'s source; try them directly, or come back in a bit.</p>');
    body.push('</div>');
  } else {
    const asc = sortAsc(entries);
    const range = asc.length ? `${asc[0].date} to ${asc[asc.length - 1].date}` : 'no check-ins yet';
    body.push(`<p class="dateline">${esc(range)} · ${entries.length} check-in${entries.length === 1 ? '' : 's'} · ${lifelog.length} lifelog entr${lifelog.length === 1 ? 'y' : 'ies'}</p>`);
    if (o.lifelogError) {
      body.push(`<p class="note">the lifelog didn\'t load (${esc(o.lifelogError)}), so only check-ins are shown below. lifelog json: <a href="${esc(o.lifelogUrl)}">${esc(o.lifelogUrl)}</a></p>`);
    }

    const latest = latestReadout(entries);
    const stats = dimensionStats(windowEntries(entries));
    if (entries.length) {
      body.push('<section aria-label="chart"><h2>the trend</h2>');
      body.push(`<p class="note">${esc(windowLabel(entries))} — one graph split in half, positive four on top, negatives on bottom, same window and 0–10 scale: read each pair vertically across the split (nicotine craving has no inverse). points are emoji at the time each check-in actually happened; the line breaks on unscored dimensions and gaps over 36 hours instead of pretending they connect or were zero. click a readout chip to isolate a series.</p>`);
      body.push('<div class="chart-wrap">');
      body.push(chartSvg(entries));
      body.push('</div></section>');
    }


    body.push('<section aria-label="latest values"><h2>latest known</h2><div class="readout">');
    // cells grouped by pair: negative over its inverse; nicotine solo.
    PAIRS.forEach((pair) => {
      body.push('<div class="pair">');
      pair.forEach((dim) => {
        const cell = latest[dim.key];
        body.push(`<button type="button" class="cell" data-isolate="${esc(dim.key)}" aria-pressed="false" title="isolate ${esc(dim.label)} in the graph"><b style="color:${dim.color}">${cell ? cell.value : '—'}</b><span><span class="sw" style="background:${dim.color}"></span>${esc(dim.label)} / 10</span>${cell && cell.date ? `<small>${esc(cell.date)}</small>` : ''}</button>`);
      });
      body.push('</div>');
    });
    body.push('</div>');
    // stats: names only, compact (oz, dec 16 2026 — emoji belong
    // to the graph/brief readouts, text gets names, never both).
    const statLine = (label, fmt) => `${label} — ` + [NEGATIVE, POSITIVE].map((dims) =>
      dims.map((dim) => {
        const st = stats[dim.key];
        return st.count ? `${dim.name} ${fmt(st)}` : null;
      }).filter(Boolean).join(' · ')).filter(Boolean).join(' / ');
    // (label prepended by caller shape below)
    const avgLine = statLine('averages', (st) => st.avg.toFixed(1));
    const highLine = statLine('highest', (st) => st.high);
    body.push(`<p class="stats-line"><span>${esc(windowLabel(entries))} ${esc(avgLine)}</span><span>${esc(highLine)}</span></p></section>`);

    const open = [];
    entries.forEach((e) => (e.problems || []).forEach((p) => {
      if (p && p.status === 'open') open.push({ date: e.date, text: p.text });
    }));
    if (open.length) {
      body.push('<section aria-label="open problems"><h2>still open</h2>');
      body.push('<p class="note">things flagged that haven\'t been followed up on yet — the evening check-in asks whether they\'re still there, what was tried, and whether it worked.</p><ul class="open-list">');
      open.forEach((p) => body.push(`<li><a href="#day-${esc(p.date)}">${esc(p.date)}</a> — ${esc(p.text)}</li>`));
      body.push('</ul></section>');
    }

    body.push('<section aria-label="days">');
    groupByDay(entries, lifelog).forEach((day) => {
      body.push(`<article class="day" id="day-${esc(day.date)}">`);
      body.push(`<div class="day-head"><h3>${esc(day.date)}</h3></div>`);
      day.entries.forEach((e) => body.push(entryHtml(e,
        o.discourseByEntryId && o.discourseByEntryId[String(e.id)])));
      day.lifelog.forEach((l) => body.push(lifelogHtml(l)));
      body.push('</article>');
    });
    body.push('</section>');
  }

  body.push('<footer><p class="note">rendered on demand from ' + endpointLinks(endpoints)
    + ' — add ?format=json or ?format=txt to this page\'s url for the dumb-client versions.</p></footer>');
  body.push('</div>');
  body.push(PAGE_SCRIPT);

  return pageShell({
    title,
    description,
    url: site.url,
    siteName: site.siteName || 'casuconsulto',
    ogImage: site.ogImage,
    alternates: endpoints,
    headExtra,
    body: body.join('\n'),
  });
}

module.exports = {
  DIMENSIONS,
  NEGATIVE,
  POSITIVE,
  PAIRS,
  PANELS,
  scoreOf,
  renderCadPemsPage,
  chartSvg,
  chartWindow,
  windowLabel,
  windowEntries,
  entryTime,
  WINDOW_DAYS,
  latestReadout,
  dimensionStats,
  groupByDay,
  endpointsFor,
};
