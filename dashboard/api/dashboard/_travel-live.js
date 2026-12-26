// api/dashboard/_travel-live.js — request-time travel section.
//
// Dec 12, 2026 (oz): travel was snapshot-only, hand-built daily from
// map.navigation. Source now: CapMetro GTFS static + GTFS-RT trip
// updates, both public/no-key on the Texas Open Data Portal
// (data.texas.gov datasets r4v4-vz24 static zip, rmk2-acnw trip
// updates protobuf; CMTA open data license, attribution Capital
// Metropolitan Transportation Authority). Static feed is a ~33MB zip
// (shapes.txt is most of it) — we never download it whole: HTTP range
// requests pull only the zip central directory + the entries we need
// (calendar_dates/routes/stops/stop_times/trips, ~6MB compressed),
// stop_times is scanned for configured stop ids only, and the slim
// index is cached in memory per warm instance (12h). GTFS-RT trip
// updates (~0.4MB protobuf, absolute predicted times per stop) are
// cached 90s and overlaid on the schedule, so departure times move
// through the day; static schedule is the fallback when RT is down
// or stale. No deps: zip + protobuf wire formats parsed by hand,
// inflate via node:zlib.
//
// Privacy: home stop ids, walk times, destination stop ids and
// fallback text live ONLY in the DASHBOARD_TRAVEL_CONFIG env var
// (server-side). Nothing personal is in this repo, and generated
// notes never name the home stop. Config shape:
//   {"walkHomeMin":8,"destinations":{"<key>":{
//     "place":"...","walkDestMin":9,"fallback":"walk .. · drive ..",
//     "out":[{"route":"7","board":"<stop_id>","alight":"<stop_id>"}],
//     "back":[...]}}}
// Legs chain: leg N+1 must depart >= leg N arrival + transferMin.
// Outbound picks the latest departure arriving by event start - 5m;
// return picks earliest home arrival (later departure wins ties).
// Each leg also carries `next`: the next 3 chained departures from
// now, realtime-flagged when predictions were used.
//
// Any failure (no config, feed down, date outside feed validity)
// returns null and the caller keeps the snapshot travel, stale-marked.
//
// Canonical travel contract (specs/canonical-travel.md slice 1,
// frozen dec 26, 2026): this module is the one travel computation;
// surfaces render its answer, never compute their own. Each item
// carries the canonical answer alongside the legacy out/back fields
// (kept for snapshot-era surfaces until slices 2-3 land):
//   {destination_id, generated_at, source,
//    chains: [{legs: [{mode, route, depart, arrive, from, to,
//                      realtime}],
//              leave, arrive_at, slack_min, realtime, note}],
//    chosen: <index into chains, or null when no chain exists>,
//    return_chain: <same chain shape; present only when the event
//                   end time is known and a return journey exists,
//                   omitted cleanly otherwise>}
// chains = the chosen journey plus up to 3 next departures from
// now, deduplicated, ranked by arrive_at then slack_min (larger
// first). slack_min outbound = event start minus arrive_at;
// return_chain slack_min = first-leg depart minus the earliest
// boardable time (end + walk to stop). generated_at is the request
// time (ISO), identical on the payload and every item; surfaces
// render it next to the answer in local time. Leg from/to are the
// home-stop-safe labels; the home stop is never named.
'use strict';

const zlib = require('node:zlib');
const crypto = require('node:crypto');

const GTFS_STATIC_URL = process.env.DASHBOARD_GTFS_STATIC_URL ||
  'https://data.texas.gov/download/r4v4-vz24/application%2Fx-zip-compressed';
const GTFS_RT_URL = process.env.DASHBOARD_GTFS_RT_URL ||
  'https://data.texas.gov/download/rmk2-acnw/application%2Foctet-stream';
const STATIC_TTL_MS = 12 * 60 * 60 * 1000;
const RT_TTL_MS = 90 * 1000;
const RT_MAX_AGE_MS = 10 * 60 * 1000;
const TRANSFER_MIN = 2;
const ARRIVE_BUFFER_MIN = 5;
const TZ = 'America/Chicago';
const NEEDED_ENTRIES = ['calendar_dates.txt', 'routes.txt', 'stops.txt', 'stop_times.txt', 'trips.txt'];

function parseTravelConfig(raw) {
  if (!raw) return null;
  let cfg;
  try { cfg = JSON.parse(raw); } catch { return null; }
  if (!cfg || typeof cfg !== 'object' || !cfg.destinations) return null;
  const dests = {};
  for (const [key, d] of Object.entries(cfg.destinations)) {
    const legsOk = (legs) => Array.isArray(legs) && legs.length > 0 &&
      legs.every((l) => l && l.route && l.board && l.alight);
    if (!d || !legsOk(d.out) || !legsOk(d.back)) continue;
    dests[key] = {
      place: String(d.place || key),
      walkDestMin: Number(d.walkDestMin) || 0,
      fallback: d.fallback ? String(d.fallback) : '',
      out: d.out.map((l) => ({ route: String(l.route), board: String(l.board), alight: String(l.alight) })),
      back: d.back.map((l) => ({ route: String(l.route), board: String(l.board), alight: String(l.alight) })),
    };
  }
  if (!Object.keys(dests).length) return null;
  return { walkHomeMin: Number(cfg.walkHomeMin) || 0, destinations: dests };
}

function configStopIds(cfg) {
  const ids = new Set();
  for (const d of Object.values(cfg.destinations)) {
    for (const l of [...d.out, ...d.back]) { ids.add(l.board); ids.add(l.alight); }
  }
  return ids;
}

// --- tiny CSV (quoted fields, BOM) for the small GTFS tables ---
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const header = rows.shift() || [];
  return rows.filter((r) => r.length > 1).map((r) => {
    const o = {};
    header.forEach((h, i) => { o[h] = r[i]; });
    return o;
  });
}

function gtfsMinutes(t) { // "HH:MM:SS", HH may exceed 23
  const [h, m] = String(t).split(':').map(Number);
  return h * 60 + m;
}
function fmtMin(min) {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

// Build the slim index from raw GTFS entry buffers for one service date.
// index.legOptions: Map `${route}|${board}|${alight}` -> sorted options
// {tripId, route, headsign, boardDep, alightArr} in minutes.
function buildIndex(entries, cfg, dateStr) {
  const ymd = dateStr.replace(/-/g, '');
  const services = new Set();
  for (const r of parseCsv(entries['calendar_dates.txt'].toString('utf8'))) {
    if (r.date === ymd && r.exception_type === '1') services.add(r.service_id);
    if (r.date === ymd && r.exception_type === '2') services.delete(r.service_id);
  }
  if (!services.size) throw new Error(`no GTFS service on ${dateStr} (feed expired?)`);

  const routeShort = {};
  for (const r of parseCsv(entries['routes.txt'].toString('utf8'))) {
    routeShort[r.route_id] = r.route_short_name || r.route_id;
  }
  const stopIds = configStopIds(cfg);
  // Home stops (outbound first board / return last alight) never get
  // names in the index: notes say "home stop", and the cached index
  // must not carry the home stop name either.
  const homeStops = new Set();
  for (const d of Object.values(cfg.destinations)) {
    homeStops.add(d.out[0].board); homeStops.add(d.back[d.back.length - 1].alight);
  }
  const stopNames = {};
  for (const r of parseCsv(entries['stops.txt'].toString('utf8'))) {
    if (stopIds.has(r.stop_id) && !homeStops.has(r.stop_id)) stopNames[r.stop_id] = r.stop_name;
  }

  // stop_times: 46MB, no quoted fields. Scan the Buffer in place
  // (oz 2026-12-26 dashboard 502): toString() + per-line slice put
  // a 46MB string plus retained slices on the heap and OOM-aborted
  // the shared lazy-node-host (heap112) on the first /data load of
  // each day, when the per-date KV index key missed. Buffer bytes
  // are external memory; only matching lines are ever decoded.
  const byTrip = new Map(); // tripId -> Map stopId -> {arr, dep, seq}
  const buf = entries['stop_times.txt'];
  let start = buf.indexOf(0x0a) + 1;
  while (start > 0 && start < buf.length) {
    let end = buf.indexOf(0x0a, start);
    if (end === -1) end = buf.length;
    const lineStart = start;
    start = end + 1;
    if (end === lineStart) continue;
    const c1 = buf.indexOf(0x2c, lineStart);
    if (c1 === -1 || c1 >= end) continue;
    const c2 = buf.indexOf(0x2c, c1 + 1);
    const c3 = c2 === -1 ? -1 : buf.indexOf(0x2c, c2 + 1);
    const c4 = c3 === -1 ? -1 : buf.indexOf(0x2c, c3 + 1);
    if (c4 === -1 || c4 >= end) continue;
    const stopId = buf.toString('utf8', c3 + 1, c4);
    if (!stopIds.has(stopId)) continue;
    const f = buf.toString('utf8', lineStart, end).split(',');
    let m = byTrip.get(f[0]);
    if (!m) { m = new Map(); byTrip.set(f[0], m); }
    m.set(stopId, { arr: gtfsMinutes(f[1]), dep: gtfsMinutes(f[2]), seq: Number(f[4]) });
  }

  const trips = {};
  for (const r of parseCsv(entries['trips.txt'].toString('utf8'))) {
    if (byTrip.has(r.trip_id) && services.has(r.service_id)) trips[r.trip_id] = r;
  }

  const legOptions = new Map();
  const wanted = [];
  for (const d of Object.values(cfg.destinations)) wanted.push(...d.out, ...d.back);
  for (const leg of wanted) {
    const key = `${leg.route}|${leg.board}|${leg.alight}`;
    if (legOptions.has(key)) continue;
    const opts = [];
    for (const [tripId, stops] of byTrip) {
      const trip = trips[tripId];
      if (!trip) continue;
      if (routeShort[trip.route_id] !== leg.route && trip.route_id !== leg.route) continue;
      const b = stops.get(leg.board), a = stops.get(leg.alight);
      if (!b || !a || b.seq >= a.seq) continue;
      opts.push({ tripId, route: leg.route, headsign: trip.trip_headsign || '',
        boardStop: leg.board, alightStop: leg.alight, boardDep: b.dep, alightArr: a.arr });
    }
    opts.sort((x, y) => x.boardDep - y.boardDep);
    legOptions.set(key, opts);
  }
  return { date: dateStr, legOptions, stopNames };
}

// --- GTFS-RT trip updates: minimal protobuf wire parser ---
function readVarint(buf, i) {
  let result = 0n, shift = 0n;
  for (;;) {
    const byte = buf[i++];
    result |= BigInt(byte & 0x7f) << shift;
    if (!(byte & 0x80)) break;
    shift += 7n;
  }
  return [result, i];
}
function* protoFields(buf) {
  let i = 0;
  while (i < buf.length) {
    let tag; [tag, i] = readVarint(buf, i);
    const field = Number(tag >> 3n), wire = Number(tag & 7n);
    if (wire === 0) { let v; [v, i] = readVarint(buf, i); yield [field, v]; }
    else if (wire === 2) {
      let n; [n, i] = readVarint(buf, i);
      yield [field, buf.subarray(i, i + Number(n))]; i += Number(n);
    } else if (wire === 5) { yield [field, buf.subarray(i, i + 4)]; i += 4; }
    else if (wire === 1) { yield [field, buf.subarray(i, i + 8)]; i += 8; }
    else throw new Error(`bad protobuf wire type ${wire}`);
  }
}
// Returns {timestamp, predictions: Map `${tripId}|${stopId}` -> {arr, dep} epoch sec}
function parseTripUpdates(buf, stopIds) {
  let timestamp = 0;
  const predictions = new Map();
  for (const [f, v] of protoFields(buf)) {
    if (f === 1) { // header
      for (const [hf, hv] of protoFields(v)) if (hf === 3) timestamp = Number(hv);
    } else if (f === 2) { // entity
      for (const [ef, ev] of protoFields(v)) {
        if (ef !== 3) continue; // trip_update
        let tripId = null;
        const updates = [];
        for (const [tf, tv] of protoFields(ev)) {
          if (tf === 1) { // trip descriptor
            for (const [df, dv] of protoFields(tv)) if (df === 1) tripId = dv.toString('utf8');
          } else if (tf === 2) { // stop_time_update
            let stopId = null, arr = null, dep = null;
            for (const [sf, sv] of protoFields(tv)) {
              if (sf === 4) stopId = sv.toString('utf8');
              else if (sf === 2 || sf === 3) { // arrival / departure event
                for (const [xf, xv] of protoFields(sv)) {
                  if (xf === 2) { if (sf === 2) arr = Number(xv); else dep = Number(xv); }
                }
              }
            }
            if (stopId && stopIds.has(stopId) && (arr || dep)) updates.push({ stopId, arr, dep });
          }
        }
        if (tripId) for (const u of updates) predictions.set(`${tripId}|${u.stopId}`, u);
      }
    }
  }
  return { timestamp, predictions };
}

function chicagoMinutes(epochSec, dateStr) {
  const d = new Date(epochSec * 1000);
  const p = {};
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  for (const part of fmt.formatToParts(d)) p[part.type] = part.value;
  if (`${p.year}-${p.month}-${p.day}` !== dateStr) return null;
  return (Number(p.hour) % 24) * 60 + Number(p.minute);
}

// Overlay RT predictions on leg options (returns new option objects).
function applyRealtime(options, rt, dateStr) {
  if (!rt) return options;
  return options.map((o) => {
    const b = rt.predictions.get(`${o.tripId}|${o.boardStop}`);
    const a = rt.predictions.get(`${o.tripId}|${o.alightStop}`);
    if (!b && !a) return o;
    const out = { ...o, realtime: true };
    const depEpoch = b && (b.dep || b.arr);
    const arrEpoch = a && (a.arr || a.dep);
    if (depEpoch) { const m = chicagoMinutes(depEpoch, dateStr); if (m !== null) out.boardDep = m + (o.boardDep >= 1440 && m < 720 ? 1440 : 0); }
    if (arrEpoch) { const m = chicagoMinutes(arrEpoch, dateStr); if (m !== null) out.alightArr = m + (o.alightArr >= 1440 && m < 720 ? 1440 : 0); }
    return out;
  }).sort((x, y) => x.boardDep - y.boardDep);
}

// Chain legs: given option lists per leg, produce journeys
// {legs:[opt...], boardDep, alightArr, realtime} for each first-leg
// option, taking the earliest feasible connection on later legs.
function chainJourneys(optionLists) {
  const journeys = [];
  for (const first of optionLists[0]) {
    const legs = [first];
    let ok = true;
    for (let i = 1; i < optionLists.length; i++) {
      const need = legs[i - 1].alightArr + TRANSFER_MIN;
      const next = optionLists[i].find((o) => o.boardDep >= need);
      if (!next) { ok = false; break; }
      legs.push(next);
    }
    if (ok) journeys.push({ legs, boardDep: first.boardDep,
      alightArr: legs[legs.length - 1].alightArr, realtime: legs.some((l) => l.realtime) });
  }
  return journeys;
}

// Stop labels for notes + per-leg detail. The home stop is never
// named: leg 1 board (outbound) / last alight (return) is "home stop".
function legLabels(j, index, homeFirst) {
  return j.legs.map((l, i) => ({
    board: (homeFirst && i === 0) ? 'home stop'
      : (index.stopNames[l.boardStop] || 'transfer stop').toLowerCase(),
    alight: (!homeFirst && i === j.legs.length - 1) ? 'home stop'
      : (index.stopNames[l.alightStop] || 'destination stop').toLowerCase(),
  }));
}

function journeyNote(j, index, homeFirst) {
  const labels = legLabels(j, index, homeFirst);
  return j.legs.map((l, i) => {
    const head = l.headsign ? ` toward ${l.headsign.replace(/^\S+\s+/, '').replace(/\s+[NS]B$/, '').toLowerCase()}` : '';
    return `${l.route}${head} from ${labels[i].board}, off at ${labels[i].alight}`;
  }).join('; transfer: ');
}

// Per-bus detail (oz dec 24, 2026): every bus's depart + scheduled
// arrival, not just out-the-door / final arrive. Times are the
// RT-overlaid boardDep/alightArr when predictions were used.
function journeyLegs(j, index, homeFirst) {
  const labels = legLabels(j, index, homeFirst);
  return j.legs.map((l, i) => ({
    route: l.route,
    depart: fmtMin(l.boardDep),
    arrive: fmtMin(l.alightArr),
    board: labels[i].board,
    alight: labels[i].alight,
    realtime: !!l.realtime,
  }));
}

// Canonical chain shape (see header). slackMin is supplied by the
// caller: outbound minutes between arrive_at and event start,
// return minutes between earliest boardable time and first depart.
function journeyChain(j, index, homeFirst, walkStart, walkEnd, slackMin) {
  const labels = legLabels(j, index, homeFirst);
  return {
    legs: j.legs.map((l, i) => ({
      mode: 'bus', route: l.route,
      depart: fmtMin(l.boardDep), arrive: fmtMin(l.alightArr),
      from: labels[i].board, to: labels[i].alight,
      realtime: !!l.realtime,
    })),
    leave: fmtMin(j.boardDep - walkStart),
    arrive_at: fmtMin(j.alightArr + walkEnd),
    slack_min: slackMin,
    realtime: !!j.realtime,
    note: journeyNote(j, index, homeFirst) +
      (j.realtime ? ' · live times' : ' · scheduled times'),
  };
}

// Plan one direction. mode 'out': latest departure arriving by
// deadlineMin (alight + walkDest). mode 'back': earliest arrival home
// departing at/after earliestBoardMin (end + walkDest).
function planDirection(index, cfg, dest, dir, opts) {
  const legs = dest[dir];
  const lists = legs.map((leg) => applyRealtime(
    index.legOptions.get(`${leg.route}|${leg.board}|${leg.alight}`) || [], opts.rt, index.date));
  if (lists.some((l) => !l.length)) return null;
  const journeys = chainJourneys(lists);
  if (!journeys.length) return null;
  const walkStart = dir === 'out' ? cfg.walkHomeMin : dest.walkDestMin;
  const walkEnd = dir === 'out' ? dest.walkDestMin : cfg.walkHomeMin;
  let chosen;
  if (dir === 'out') {
    const inTime = journeys.filter((j) => j.alightArr + walkEnd <= opts.deadlineMin);
    chosen = inTime.length ? inTime[inTime.length - 1]
      : journeys.reduce((best, j) => (j.alightArr < best.alightArr ? j : best));
  } else {
    const feasible = journeys.filter((j) => j.boardDep >= opts.earliestBoardMin);
    if (!feasible.length) return null;
    chosen = feasible.reduce((best, j) =>
      (j.alightArr < best.alightArr ||
        (j.alightArr === best.alightArr && j.boardDep > best.boardDep)) ? j : best);
  }
  const nextJourneys = journeys
    .filter((j) => j.boardDep - walkStart >= opts.nowMin).slice(0, 3);
  const next = nextJourneys
    .map((j) => ({ leave: fmtMin(j.boardDep - walkStart), arrive: fmtMin(j.alightArr + walkEnd),
      route: j.legs.map((l) => l.route).join(' → '), realtime: !!j.realtime,
      legs: journeyLegs(j, index, dir === 'out') }));
  // Canonical chains: chosen + next departures, deduplicated by
  // trip ids, ranked by arrival then slack. chosenIndex points at
  // the chosen journey inside the ranked list.
  const slackOf = (j) => dir === 'out'
    ? opts.eventStartMin - (j.alightArr + walkEnd)
    : j.boardDep - opts.earliestBoardMin;
  const seen = new Set();
  const candidates = [];
  for (const j of [chosen, ...nextJourneys]) {
    const key = j.legs.map((l) => l.tripId).join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(j);
  }
  candidates.sort((a, b) =>
    (a.alightArr - b.alightArr) || (slackOf(b) - slackOf(a)) ||
    (b.boardDep - a.boardDep));
  const chains = candidates.map((j) =>
    journeyChain(j, index, dir === 'out', walkStart, walkEnd, slackOf(j)));
  return {
    leave: fmtMin(chosen.boardDep - walkStart),
    arrive: fmtMin(chosen.alightArr + walkEnd),
    route: chosen.legs.map((l) => l.route).join(' → '),
    legs: journeyLegs(chosen, index, dir === 'out'),
    note: journeyNote(chosen, index, dir === 'out') +
      (chosen.realtime ? ' · live times' : ' · scheduled times'),
    realtime: !!chosen.realtime,
    next,
    chains,
    chosenIndex: candidates.indexOf(chosen),
    chosenChain: chains[candidates.indexOf(chosen)],
  };
}

// events: [{name, start:'HH:MM', end:'HH:MM' (optional),
// dest:'<config key>'}]. opts.generatedAt: ISO request time; the
// same stamp rides the payload and every item.
function planTravel(index, cfg, events, nowMin, rt, opts = {}) {
  const generatedAt = opts.generatedAt || new Date().toISOString();
  const items = [];
  for (const ev of events) {
    const dest = cfg.destinations[ev.dest];
    if (!dest) continue;
    const startMin = gtfsMinutes(ev.start);
    const endKnown = typeof ev.end === 'string' && /^\d{1,2}:\d{2}$/.test(ev.end);
    const outPlan = planDirection(index, cfg, dest, 'out',
      { rt, nowMin, deadlineMin: startMin - ARRIVE_BUFFER_MIN, eventStartMin: startMin });
    const backPlan = endKnown ? planDirection(index, cfg, dest, 'back',
      { rt, nowMin, earliestBoardMin: gtfsMinutes(ev.end) + dest.walkDestMin }) : null;
    // Canonical fields are lifted onto the item; the direction
    // objects keep only the legacy shape.
    const strip = (p) => {
      if (!p) return null;
      const { chains, chosenIndex, chosenChain, ...legacy } = p;
      return legacy;
    };
    const item = { name: ev.name, start: ev.start, end: ev.end, place: dest.place,
      destination_id: ev.dest, generated_at: generatedAt, source: 'capmetro-gtfs',
      chains: outPlan ? outPlan.chains : [],
      chosen: outPlan ? outPlan.chosenIndex : null,
      out: strip(outPlan) || { unverified: true },
      // end unknown: no return answer at all (back null, no
      // return_chain), never an unverified guess.
      back: endKnown ? (strip(backPlan) || { unverified: true }) : null,
      fallback: dest.fallback };
    if (backPlan) item.return_chain = backPlan.chosenChain;
    items.push(item);
  }
  return { date: index.date, generated_at: generatedAt, items,
    source: 'capmetro-gtfs', realtime: !!rt };
}

// --- fetching: zip entries via range requests ---
async function fetchRange(fetchImpl, url, range, timeoutMs) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetchImpl(url, { signal: ctl.signal,
      headers: { 'User-Agent': 'casuconsulto-dashboard', Range: range } });
    if (!r.ok && r.status !== 206) throw new Error(`upstream ${r.status}`);
    return { buf: Buffer.from(await r.arrayBuffer()), status: r.status,
      contentRange: r.headers && r.headers.get ? r.headers.get('content-range') : null };
  } finally { clearTimeout(t); }
}

async function fetchGtfsEntries(fetchImpl, timeoutMs = 20000) {
  // End-of-central-directory is in the last <=64KB.
  const tail = await fetchRange(fetchImpl, GTFS_STATIC_URL, 'bytes=-65557', timeoutMs);
  let total = null;
  if (tail.contentRange) total = Number(tail.contentRange.split('/')[1]);
  if (tail.status === 200 && tail.buf.length > 65557) {
    // Server ignored Range and sent the whole zip; parse in place.
    return entriesFromZipBuffer(tail.buf, null);
  }
  if (!total) throw new Error('no content-range on GTFS zip');
  const eocd = findEocd(tail.buf);
  const cdSize = tail.buf.readUInt32LE(eocd + 12);
  const cdOffset = tail.buf.readUInt32LE(eocd + 16);
  const cd = await fetchRange(fetchImpl, GTFS_STATIC_URL,
    `bytes=${cdOffset}-${cdOffset + cdSize - 1}`, timeoutMs);
  const wanted = parseCentralDirectory(cd.buf).filter((e) => NEEDED_ENTRIES.includes(e.name));
  if (wanted.length !== NEEDED_ENTRIES.length) throw new Error('GTFS zip missing entries');
  // Merge nearby entry ranges (gap < 64KB) to cut request count.
  wanted.sort((a, b) => a.offset - b.offset);
  const spans = [];
  for (const e of wanted) {
    const end = e.offset + 30 + e.nameLen + e.compSize + 1024; // local header slack
    const last = spans[spans.length - 1];
    if (last && e.offset - last.end < 65536) { last.end = Math.max(last.end, end); last.entries.push(e); }
    else spans.push({ start: e.offset, end: Math.min(end, total), entries: [e] });
  }
  const entries = {};
  for (const span of spans) {
    const { buf } = await fetchRange(fetchImpl, GTFS_STATIC_URL,
      `bytes=${span.start}-${span.end - 1}`, timeoutMs);
    for (const e of span.entries) entries[e.name] = extractEntry(buf, e.offset - span.start, e);
  }
  return entries;
}

function findEocd(buf) {
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i;
  }
  throw new Error('zip EOCD not found');
}
function parseCentralDirectory(buf) {
  const out = [];
  let i = 0;
  while (i + 46 <= buf.length && buf.readUInt32LE(i) === 0x02014b50) {
    const method = buf.readUInt16LE(i + 10);
    const compSize = buf.readUInt32LE(i + 20);
    const nameLen = buf.readUInt16LE(i + 28);
    const extraLen = buf.readUInt16LE(i + 30);
    const commentLen = buf.readUInt16LE(i + 32);
    const offset = buf.readUInt32LE(i + 42);
    const name = buf.subarray(i + 46, i + 46 + nameLen).toString('utf8');
    out.push({ name, method, compSize, nameLen, offset });
    i += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
function extractEntry(buf, localStart, entry) {
  if (buf.readUInt32LE(localStart) !== 0x04034b50) throw new Error(`bad local header ${entry.name}`);
  const nameLen = buf.readUInt16LE(localStart + 26);
  const extraLen = buf.readUInt16LE(localStart + 28);
  const dataStart = localStart + 30 + nameLen + extraLen;
  const comp = buf.subarray(dataStart, dataStart + entry.compSize);
  if (comp.length !== entry.compSize) throw new Error(`short entry ${entry.name}`);
  return entry.method === 0 ? Buffer.from(comp) : zlib.inflateRawSync(comp);
}
function entriesFromZipBuffer(buf) {
  const eocd = findEocd(buf);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const entries = {};
  for (const e of parseCentralDirectory(buf.subarray(cdOffset))) {
    if (NEEDED_ENTRIES.includes(e.name)) entries[e.name] = extractEntry(buf, e.offset, e);
  }
  return entries;
}

// --- cached orchestration ---
const cache = { index: null, indexKey: null, indexAt: 0, indexPromise: null, rt: null, rtAt: 0 };

function serializeIndex(index) {
  return JSON.stringify({ date: index.date, stopNames: index.stopNames,
    legOptions: Object.fromEntries(index.legOptions) });
}
function deserializeIndex(raw, dateStr) {
  const o = JSON.parse(raw);
  if (!o || o.date !== dateStr || !o.legOptions) throw new Error('stale travel index');
  return { date: o.date, stopNames: o.stopNames || {},
    legOptions: new Map(Object.entries(o.legOptions)) };
}

// Slim index cache layers: in-memory (12h) -> KV (12h, keyed by config
// hash + date; value holds stop ids, same private trust as the env
// config and the snapshot) -> GTFS range fetch. KV keeps cold
// serverless instances off the ~6MB static fetch.
async function getIndex(fetchImpl, cfg, dateStr, kvDeps) {
  const key = crypto.createHash('sha256')
    .update(JSON.stringify(cfg) + dateStr).digest('hex');
  if (cache.index && cache.indexKey === key && Date.now() - cache.indexAt < STATIC_TTL_MS) {
    return cache.index;
  }
  if (!cache.indexPromise || cache.indexKey !== key) {
    cache.indexKey = key;
    cache.indexPromise = (async () => {
      if (kvDeps && kvDeps.get) {
        try {
          const raw = await kvDeps.get(`dashboard:travel-index:${key}`);
          if (raw) { cache.index = deserializeIndex(raw, dateStr); cache.indexAt = Date.now(); return cache.index; }
        } catch { /* fall through to GTFS */ }
      }
      const entries = await fetchGtfsEntries(fetchImpl);
      cache.index = buildIndex(entries, cfg, dateStr);
      cache.indexAt = Date.now();
      if (kvDeps && kvDeps.set) {
        kvDeps.set(`dashboard:travel-index:${key}`, serializeIndex(cache.index),
          Math.floor(STATIC_TTL_MS / 1000)).catch(() => {});
      }
      return cache.index;
    })().finally(() => { cache.indexPromise = null; });
  }
  return cache.indexPromise;
}

function defaultKvDeps() {
  try {
    const lib = require('./_lib');
    if (!lib.kvConfigured()) return null;
    return {
      get: (k) => lib.kv('GET', k),
      set: (k, v, exSec) => lib.kv('SET', k, v, 'EX', exSec),
    };
  } catch { return null; }
}

async function getRealtime(fetchImpl, cfg, nowMs) {
  if (cache.rt && Date.now() - cache.rtAt < RT_TTL_MS) return cache.rt;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetchImpl(GTFS_RT_URL, { signal: ctl.signal,
      headers: { 'User-Agent': 'casuconsulto-dashboard' } });
    if (!r.ok) throw new Error(`upstream ${r.status}`);
    const rt = parseTripUpdates(Buffer.from(await r.arrayBuffer()), configStopIds(cfg));
    // freshness vs the caller's now (deps.now in tests), not the wall
    // clock — otherwise the RT overlay test time-bombs 10 min after
    // its fixture date (pre-existing failure noted dec 17, 2026).
    if (!rt.timestamp || (nowMs || Date.now()) - rt.timestamp * 1000 > RT_MAX_AGE_MS) return null;
    cache.rt = rt; cache.rtAt = Date.now();
    return rt;
  } finally { clearTimeout(t); }
}

/**
 * Live travel for today's standing events, or null (caller falls back
 * to snapshot, stale-marked). deps: {fetchImpl, configRaw, now,
 * events, budgetMs} — budgetMs caps how long a cold static fetch may
 * delay the response; the fetch keeps warming the cache regardless.
 */
async function fetchTravel(deps) {
  const cfg = parseTravelConfig(deps.configRaw !== undefined
    ? deps.configRaw : process.env.DASHBOARD_TRAVEL_CONFIG);
  if (!cfg) return null;
  const fetchImpl = deps.fetchImpl || fetch;
  const now = deps.now || new Date();
  const p = {};
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  for (const part of fmt.formatToParts(now)) p[part.type] = part.value;
  const dateStr = `${p.year}-${p.month}-${p.day}`;
  const nowMin = (Number(p.hour) % 24) * 60 + Number(p.minute);
  const events = (deps.events || []).filter((e) => cfg.destinations[e.dest]);
  if (!events.length) return { date: dateStr, generated_at: now.toISOString(),
    items: [], source: 'capmetro-gtfs', realtime: false };

  const work = (async () => {
    const [index, rt] = await Promise.all([
      getIndex(fetchImpl, cfg, dateStr, deps.kvDeps !== undefined ? deps.kvDeps : defaultKvDeps()),
      getRealtime(fetchImpl, cfg, now.getTime()).catch(() => null),
    ]);
    return planTravel(index, cfg, events, nowMin, rt,
      { generatedAt: now.toISOString() });
  })();
  const budgetMs = deps.budgetMs === undefined ? 8000 : deps.budgetMs;
  let timer;
  const budget = new Promise((resolve) => { timer = setTimeout(() => resolve(null), budgetMs); });
  try { return await Promise.race([work, budget]); }
  catch { return null; }
  finally { clearTimeout(timer); work.catch(() => {}); }
}

module.exports = { fetchTravel, parseTravelConfig, buildIndex, parseTripUpdates,
  planTravel, chainJourneys, entriesFromZipBuffer, fmtMin, _cache: cache };
