// api/dashboard/_base.js — synthesized base data (dec 18, 2026).
//
// Architecture sweep findings 2+3b (oz FIX dec 18): the dashboard used
// to 404 without the kv snapshot blob (dashboard:data), even though
// tasks/cadpems/weather/github/digest/agenda/travel/profile/crossword
// are all fetched or computed live at request time and merged over it.
// The blob is demoted to an optional last-good fallback
// (dashboard:fallback, written by ingest merges; the legacy
// dashboard:data key is still read once-over as migration fallback).
// With no store at all — wiped, unconfigured, or erroring — routes
// serve synthesizeBase() + live sections instead of 404/503.
//
// shared (the one curated, non-live section) lives in shared.json
// next to this file: config in the repo, shipped with the api deploy
// set, so it survives a wiped store. An ingest payload carrying
// `shared` writes a dashboard:shared override row (cron curation
// without a deploy); `shared: null` clears the override back to the
// config floor. Precedence: stored override > shared.json > fallback
// blob's shared.
//
// Counts: start dates only, ever (oz dec 18). scrubCounts() strips
// baked sober/nicotine/chantix count text from any fallback/ingest
// payload so a stale snapshot can never resurrect a baked count; the
// client computes counts from soberStart/nicotineStart at render.
'use strict';

const SOBER_START = '2026-09-14'; // day 1
const NICOTINE_START = '2026-11-03'; // day 1

let configShared = [];
try { configShared = require('./shared.json'); } catch { configShared = []; }
if (!Array.isArray(configShared)) configShared = [];

const COUNT_TEXT = /(\b\d+\s+days?\s+(sober|nicotine)|\b(sober|nicotine-free|chantix)\s+day\s+\d+)/i;

function scrubCounts(data) {
  if (!data || typeof data !== 'object') return data;
  const out = { ...data };
  if (Array.isArray(out.basics)) {
    out.basics = out.basics.filter(
      (b) => typeof b !== 'string' || !COUNT_TEXT.test(b));
  }
  if (Array.isArray(out.modules)) {
    out.modules = out.modules.map((m) => {
      if (!m || m.kind !== 'streak') return m;
      return { kind: 'streak', title: 'days sober',
        detail: 'the daily log is live',
        soberStart: SOBER_START, nicotineStart: NICOTINE_START };
    });
  }
  return out;
}

// The shape every live merge expects, with nothing baked and nothing
// dated: live sections overwrite profile/updatedAt/agenda/basics/
// crossword/modules/github/digest/travel, tasks-live overwrites
// groups/projects, cadpems-live overwrites cadpems. What remains
// here is only what a total upstream outage would honestly show:
// empty sections, marked stale by the live modules, plus shared.
function synthesizeBase() {
  return {
    profile: { name: 'oz', dateLabel: '' },
    updatedAt: '',
    groups: [],
    projects: [],
    agenda: { today: [], upcoming: [] },
    basics: [],
    crossword: { grid: [], across: [], down: [] },
    modules: [{ kind: 'streak', title: 'days sober',
      detail: 'the daily log is live',
      soberStart: SOBER_START, nicotineStart: NICOTINE_START }],
    shared: configShared,
    github: [],
    digest: {},
    travel: { date: '', items: [] },
    cadpems: { entries: [], measures: {}, range: null, missed: [] },
  };
}

function parseStored(raw) {
  if (raw === null || raw === undefined) return null;
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return v && typeof v === 'object' ? v : null;
  } catch { return null; }
}

// Merge an ingest payload over the previous fallback (shallow, per
// top-level section). Partial payloads (e.g. {shared: [...]}) update
// only what they carry; nothing is replaced wholesale anymore.
function mergeFallback(previous, payload) {
  const base = previous && typeof previous === 'object' ? previous : {};
  return scrubCounts({ ...base, ...payload });
}

/**
 * Load the base data the live merges run over. Never throws and
 * never requires the store: returns {data, source} where source is
 * 'fallback' | 'legacy-blob' | 'synthesized', plus sharedSource
 * 'stored' | 'config' | 'fallback' | 'none'.
 */
async function loadBaseData(lib) {
  const base = synthesizeBase();
  let fallback = null;
  let legacy = null;
  let storedShared = null;
  if (lib.kvConfigured()) {
    try {
      const [fbRaw, legacyRaw, sharedRaw] = await lib.kvPipeline([
        ['GET', lib.DASHBOARD_FALLBACK_KEY],
        ['GET', lib.DASHBOARD_DATA_KEY],
        ['GET', lib.DASHBOARD_SHARED_KEY],
      ]);
      fallback = parseStored(fbRaw);
      legacy = parseStored(legacyRaw);
      const s = parseStored(sharedRaw);
      if (Array.isArray(s)) storedShared = s;
      else if (Array.isArray(sharedRaw)) storedShared = sharedRaw;
    } catch (e) {
      // store down != dashboard down: synthesize and let the live
      // sections carry it, stale-marked where they fall back.
      console.error('base: store unreadable, synthesizing:', e.message);
    }
  }
  const stored = fallback || legacy;
  const data = scrubCounts({ ...base, ...(stored || {}) });
  let sharedSource = 'config';
  if (storedShared) { data.shared = storedShared; sharedSource = 'stored'; }
  else if (configShared.length) data.shared = configShared;
  else if (Array.isArray(data.shared) && data.shared.length) sharedSource = 'fallback';
  else { data.shared = []; sharedSource = 'none'; }
  return {
    data,
    source: fallback ? 'fallback' : legacy ? 'legacy-blob' : 'synthesized',
    sharedSource,
  };
}

module.exports = { synthesizeBase, loadBaseData, mergeFallback,
  scrubCounts, configShared, SOBER_START, NICOTINE_START };
