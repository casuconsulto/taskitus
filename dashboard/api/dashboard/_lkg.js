// api/dashboard/_lkg.js — persistent last-known-good per section
// (oz dec 31, 2026: "stuff that can take a long time to be updated
// should be periodically updated every now and then and the page
// load from the last known good thing with last timestamp and
// capacity to refresh on demand").
//
// One kv blob (dashboard:lkg:v1) in the existing store — file store
// on ec2, survives tenant eviction/restart. Each entry:
// {value, fetchedAt, lastErrorAt?, lastError?}. Serving rules:
//   - entry present: serve it immediately, never block the page on
//     the producer. Past cadence -> stale-marked + background
//     refresh (deduped in-flight).
//   - entry absent: await the producer once (its own timeouts
//     bound it), store, serve. Failure -> unavailable, labeled.
//   - force (refresh on demand / warmer): await producer; success
//     replaces, failure keeps last-good labeled with the error.
// Empty vs unavailable vs partial stay distinct at the caller:
// value null + state unavailable means never fetched successfully.
'use strict';

const lib = require('./_lib');

const LKG_KEY = 'dashboard:lkg:v1';
// cadence matched to volatility; warmer ticks at the shortest.
const CADENCE_MS = {
  travel: 5 * 60 * 1000,     // realtime departures move
  agenda: 5 * 60 * 1000,     // calendar edits
  affect: 5 * 60 * 1000,
  github: 15 * 60 * 1000,    // unauthenticated rate budget
  digest: 15 * 60 * 1000,    // daily edition
  weather: 30 * 60 * 1000,   // NWS hourly
  tasks: 60 * 1000,          // task api, oz edits land fast
  cadpems: 60 * 1000,        // check-ins
};

let blobCache = null; // {sections:{...}} loaded once per process
let blobLoaded = false;
const inflight = new Map(); // name -> promise

async function loadBlob(kvDeps) {
  if (blobLoaded) return blobCache;
  blobLoaded = true;
  blobCache = { sections: {} };
  const kv = (kvDeps && kvDeps.kv) || lib.kv;
  const configured = kvDeps ? true : lib.kvConfigured();
  if (!configured) return blobCache;
  try {
    const raw = await kv('GET', LKG_KEY);
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (parsed && typeof parsed === 'object' && parsed.sections) {
      blobCache = parsed;
    }
  } catch (e) {
    console.error('lkg: store unreadable, starting empty:', e.message);
  }
  return blobCache;
}

async function saveBlob(kvDeps) {
  const kv = (kvDeps && kvDeps.kv) || lib.kv;
  const configured = kvDeps ? true : lib.kvConfigured();
  if (!configured) return;
  try {
    await kv('SET', LKG_KEY, JSON.stringify(blobCache));
  } catch (e) {
    console.error('lkg: store write failed:', e.message);
  }
}

async function refreshSection(name, producer, opts = {}) {
  if (inflight.has(name)) return inflight.get(name);
  const run = (async () => {
    const blob = await loadBlob(opts.kvDeps);
    try {
      const value = await producer();
      if (value === null || value === undefined) {
        throw new Error('producer returned nothing');
      }
      blob.sections[name] = {
        value, fetchedAt: new Date(opts.now || Date.now()).toISOString(),
      };
      await saveBlob(opts.kvDeps);
      return { ok: true, entry: blob.sections[name] };
    } catch (e) {
      const prev = blob.sections[name];
      if (prev) {
        prev.lastErrorAt = new Date().toISOString();
        prev.lastError = String(e && e.message || e).slice(0, 200);
        await saveBlob(opts.kvDeps);
      }
      return { ok: false, entry: prev || null, error: String(e && e.message || e) };
    } finally {
      inflight.delete(name);
    }
  })();
  inflight.set(name, run);
  return run;
}

/**
 * Serve one section from last-known-good.
 * producer: async () => value (throw/null on failure).
 * opts: {now (ms), force, kvDeps}
 * returns {value, fetchedAt, state: 'live'|'stale'|'unavailable',
 *          cadenceMs, error?}
 */
async function serveSection(name, producer, opts = {}) {
  const now = opts.now || Date.now();
  const cadenceMs = CADENCE_MS[name] || 5 * 60 * 1000;
  const blob = await loadBlob(opts.kvDeps);
  const entry = blob.sections[name];
  if (entry && !opts.force) {
    const age = now - Date.parse(entry.fetchedAt);
    if (age >= cadenceMs) {
      // background revalidate; page already has its answer.
      refreshSection(name, producer, opts).catch(() => {});
      return { value: entry.value, fetchedAt: entry.fetchedAt,
        state: 'stale', cadenceMs,
        ...(entry.lastError ? { error: entry.lastError } : {}) };
    }
    return { value: entry.value, fetchedAt: entry.fetchedAt,
      state: 'live', cadenceMs };
  }
  const result = await refreshSection(name, producer, opts);
  if (result.ok) {
    return { value: result.entry.value, fetchedAt: result.entry.fetchedAt,
      state: 'live', cadenceMs };
  }
  if (result.entry) {
    return { value: result.entry.value, fetchedAt: result.entry.fetchedAt,
      state: 'stale', cadenceMs, error: result.error };
  }
  return { value: null, fetchedAt: null, state: 'unavailable',
    cadenceMs, error: result.error };
}

function _resetForTest() {
  blobCache = null; blobLoaded = false; inflight.clear();
}

module.exports = { serveSection, refreshSection, CADENCE_MS, LKG_KEY,
  _resetForTest, _inflight: inflight };
