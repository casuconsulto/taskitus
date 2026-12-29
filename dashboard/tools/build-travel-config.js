// tools/build-travel-config.js — regenerate DASHBOARD_TRAVEL_CONFIG
// programmatically (oz dec 18 2026: "that should be programmatic",
// after the vercel-secret copy was lost in the vercel exit).
//
// Nothing personal lives in this repo: home stop names + walk-home
// minutes come from a mode-600 inputs file (default
// ~/.config/dashboard/travel-inputs.json:
//   {"homeStops":{"nb":"<stop name>","sb":"<stop name>"},
//    "walkHomeMin":8})
// and the generated config is written mode 600 to BOTH live copies
// (dec 29 2026 drift: vm copy gained cfr alternatives, tenant copy
// didn't, canonical planned preferred-pattern only):
//   1. ~/.config/dashboard/DASHBOARD_TRAVEL_CONFIG (vm)
//   2. ec2 tenant env DASHBOARD_TRAVEL_CONFIG in
//      ~/lazy-node-host/secrets/dashboard/prod/.env — the copy
//      canonical actually reads; installed over `casu ssh ec2`
//      with the config on stdin, .env backed up first, mode 600.
// --no-tenant skips copy 2 (e.g. custom --out experiments).
//
// Derivation, no hand-copied ids:
//   - stop ids: matched by name in CapMetro GTFS stops.txt, then
//     disambiguated by trip evidence — the (board, alight) pair with
//     the most trips on that route serving board before alight wins.
//   - walkDestMin: venue coords (OSM nominatim) vs alight-stop coords
//     from GTFS, haversine x1.3 circuity at 80 m/min, ceil, min 2.
//   - fallback text: latest matching item in dash-refresh snapshot
//     history (data-*.json travel items), if present.
//   - routes/venue stop names below are the standing bus plans from
//     snapshot history + memory (dec 10-17 2026): iop 310->1 out,
//     801->310 back; bouldin 7 both ways. wed alumni = iop venue and
//     bouldin ends 18:30 are agenda assumptions, not config.
//   - cfr (dec 26 2026): communities for recovery, 4110 guadalupe.
//     first cut was 310->1 to guadalupe/41st; same-day GTFS check
//     showed 310->801 to hyde park station strictly better (leave
//     30m later saturday, arrive same time; 7->1 and route 3 worse
//     or unchained). back is the reverse 801->310. 'hyde park
//     station' + 'south congress' partial-match both direction
//     variants/bays so trip evidence picks direction-correct stops.
// Usage: node tools/build-travel-config.js [--inputs path] [--out path]
//        [--snapshots dir] [--dry-run] [--no-tenant]
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { parseTravelConfig, DEFAULT_RANKING } = require('../api/dashboard/_travel-live');

const GTFS_URL = process.env.DASHBOARD_GTFS_STATIC_URL ||
  'https://data.texas.gov/download/r4v4-vz24/application%2Fx-zip-compressed';
const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? dflt : process.argv[i + 1];
};
const INPUTS = arg('--inputs', path.join(os.homedir(), '.config/dashboard/travel-inputs.json'));
const OUT = arg('--out', path.join(os.homedir(), '.config/dashboard/DASHBOARD_TRAVEL_CONFIG'));
const SNAPSHOTS = arg('--snapshots', path.join(os.homedir(), 'workspace/dash-refresh'));
const DRY = process.argv.includes('--dry-run');
const NO_TENANT = process.argv.includes('--no-tenant');
const CASU_JS = process.env.CASU_JS ||
  path.join(os.homedir(), 'workspace/casu/src/casu.js');

// Public venues + standing route plans. `home:nb|sb` resolves from
// the private inputs file; other strings are GTFS stop-name matches.
const DESTINATIONS = {
  iop: {
    place: 'recovery unplugged, 5419 s congress ave',
    venueQuery: '5419 S Congress Ave, Austin, TX',
    snapshotNames: ['iop', 'counselor tracy + iop', 'recovery unplugged alumni'],
    out: [
      { route: '310', board: 'home:sb', alight: 'south congress' },
      { route: '1', board: 'south congress', alight: '5310 congress/mockingbird' },
    ],
    back: [
      { route: '801', board: 'stassney nb rapid', alight: 'south congress' },
      { route: '310', board: 'south congress', alight: 'home:nb' },
    ],
  },
  bouldin: {
    place: 'bouldin group, 601 bouldin ave',
    venueQuery: '601 Bouldin Ave, Austin, TX',
    snapshotNames: ['bouldin group'],
    out: [{ route: '7', board: 'home:nb', alight: 'vic mathias/auditorium shores' }],
    back: [{ route: '7', board: 'vic mathias/auditorium shores', alight: 'home:sb' }],
  },
  cfr: {
    place: 'communities for recovery, 4110 guadalupe st',
    venueQuery: '4110 Guadalupe St, Austin, TX 78751',
    // geocode returns the Austin State Hospital campus centroid
    // (428m from hyde park station nb) — the venue itself is ~256m
    // from the station, verified against GTFS dec 26 2026. override
    // beats deriving a walk from a wrong point.
    walkDestMin: 4,
    snapshotNames: [],
    out: [
      { route: '310', board: 'home:sb', alight: 'south congress' },
      { route: '801', board: 'south congress', alight: 'hyde park station' },
    ],
    back: [
      { route: '801', board: 'hyde park station', alight: 'south congress' },
      { route: '310', board: 'south congress', alight: 'home:nb' },
    ],
    // ranked alternatives (slice 5): same destination, other
    // patterns the planner enumerates and scores alongside.
    preference: 0.6,
    alternatives: [
      { id: '7-801-vic-mathias', preference: 0.4, walkDestMin: 4,
        out: [
          { route: '7', board: 'home:nb', alight: 'vic mathias/auditorium shores' },
          { route: '801', board: 'vic mathias/auditorium shores', alight: 'hyde park station' },
        ],
        back: [
          { route: '801', board: 'hyde park station', alight: 'vic mathias/auditorium shores' },
          { route: '7', board: 'vic mathias/auditorium shores', alight: 'home:sb' },
        ] },
      { id: '7-duval-walk', preference: 0.3, walkDestMin: 9,
        out: [{ route: '7', board: 'home:nb', alight: 'duval/41st' }],
        back: [{ route: '7', board: 'duval/41st', alight: 'home:sb' }] },
    ],
  },
};

function parseCsv(text) {
  const rows = []; let row = [], field = '', quoted = false;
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
    const o = {}; header.forEach((h, i) => { o[h] = r[i]; }); return o;
  });
}

async function gtfsEntries() {
  const r = await fetch(GTFS_URL, { headers: { 'User-Agent': 'casuconsulto-dashboard' } });
  if (!r.ok) throw new Error(`gtfs fetch ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  // central directory
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) throw new Error('zip eocd not found');
  const entries = {};
  let i = buf.readUInt32LE(eocd + 16);
  while (i + 46 <= buf.length && buf.readUInt32LE(i) === 0x02014b50) {
    const method = buf.readUInt16LE(i + 10);
    const compSize = buf.readUInt32LE(i + 20);
    const nameLen = buf.readUInt16LE(i + 28);
    const extraLen = buf.readUInt16LE(i + 30);
    const commentLen = buf.readUInt16LE(i + 32);
    const offset = buf.readUInt32LE(i + 42);
    const name = buf.subarray(i + 46, i + 46 + nameLen).toString('utf8');
    if (['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt'].includes(name)) {
      const nl = buf.readUInt16LE(offset + 26);
      const xl = buf.readUInt16LE(offset + 28);
      const comp = buf.subarray(offset + 30 + nl + xl, offset + 30 + nl + xl + compSize);
      entries[name] = (method === 0 ? comp : zlib.inflateRawSync(comp)).toString('utf8');
    }
    i += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

const norm = (s) => String(s).toLowerCase().replace(/\s+/g, ' ').trim();
function haversineM(a, b) {
  const R = 6371000, rad = (d) => d * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

async function geocode(q) {
  const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' +
    encodeURIComponent(q);
  const r = await fetch(url, { headers: { 'User-Agent': 'casuconsulto-dashboard travel-config' } });
  if (!r.ok) throw new Error(`geocode ${r.status} for ${q}`);
  const j = await r.json();
  if (!j.length) throw new Error(`geocode no result for ${q}`);
  return { lat: Number(j[0].lat), lon: Number(j[0].lon) };
}

// Fallback text preservation: snapshot history may be gone (dec 26
// 2026 regeneration blanked iop/bouldin fallbacks), so an existing
// config's fallback for the same destination key wins over empty.
function existingFallback(key) {
  try {
    const c = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    const d = c && c.destinations && c.destinations[key];
    return d && d.fallback ? String(d.fallback) : '';
  } catch { return ''; }
}

// Ranking is registry data tuned in the live config (slice 5);
// regeneration must not clobber tuned weights back to defaults.
function existingRanking() {
  try {
    const c = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    return c && c.ranking ? c.ranking : null;
  } catch { return null; }
}

// Install the same config into the ec2 tenant env canonical reads.
// Config travels on ssh stdin, never argv/chat/git. Remote side
// backs up .env (timestamped), replaces only the one line, 600.
function installTenant(raw) {
  const { spawnSync } = require('node:child_process');
  const script = [
    'import sys, shutil, os, datetime',
    'raw = sys.stdin.read().strip()',
    'p = os.path.expanduser("~/lazy-node-host/secrets/dashboard/prod/.env")',
    'b = p + ".bak-" + datetime.datetime.now().strftime("%Y-%m-%d-%H%M%S")',
    'shutil.copy2(p, b); os.chmod(b, 0o600)',
    'out, done = [], False',
    'for l in open(p).read().splitlines():',
    '    if l.startswith("DASHBOARD_TRAVEL_CONFIG="):',
    '        out.append("DASHBOARD_TRAVEL_CONFIG=" + raw); done = True',
    '    else:',
    '        out.append(l)',
    'assert done, "no DASHBOARD_TRAVEL_CONFIG line in tenant env"',
    'open(p, "w").write("\\n".join(out) + "\\n"); os.chmod(p, 0o600)',
    'print("tenant env updated, backup " + os.path.basename(b))',
  ].join('\n');
  const b64 = Buffer.from(script).toString('base64');
  const remote = `python3 -c "import base64;exec(base64.b64decode('${b64}'))"`;
  const r = spawnSync('node', [CASU_JS, 'ssh', 'ec2', '--', remote],
    { input: raw + '\n', encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error('tenant install failed: ' +
      String(r.stderr || r.stdout || r.error || '').trim().slice(0, 300));
  }
  console.log(String(r.stdout).trim());
}

function snapshotFallback(names) {
  let best = null;
  let files = [];
  try { files = fs.readdirSync(SNAPSHOTS).filter((f) => /^data-.*\.json$/.test(f) && !f.includes('artifact')); }
  catch { return ''; }
  for (const f of files.sort()) {
    try {
      const t = JSON.parse(fs.readFileSync(path.join(SNAPSHOTS, f), 'utf8')).travel;
      for (const item of (t && t.items) || []) {
        if (names.includes(item.name) && item.fallback) best = item.fallback;
      }
    } catch { /* skip unreadable snapshot */ }
  }
  return best || '';
}

async function main() {
  const inputs = JSON.parse(fs.readFileSync(INPUTS, 'utf8'));
  if (!inputs.homeStops || !inputs.homeStops.nb || !inputs.homeStops.sb) {
    throw new Error(`inputs ${INPUTS} needs homeStops.nb/sb stop names`);
  }
  const resolveName = (ref) => ref.startsWith('home:')
    ? inputs.homeStops[ref.slice(5)] : ref;

  const entries = await gtfsEntries();
  const stops = parseCsv(entries['stops.txt']);
  const byName = new Map();
  for (const s of stops) {
    const k = norm(s.stop_name);
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(s);
  }
  const candidates = (ref) => {
    const name = norm(resolveName(ref));
    const exact = byName.get(name);
    if (exact) return exact;
    const partial = stops.filter((s) => norm(s.stop_name).includes(name));
    if (!partial.length) throw new Error(`no GTFS stop matching "${ref}"`);
    return partial;
  };

  const routeShort = {};
  for (const r of parseCsv(entries['routes.txt'])) routeShort[r.route_id] = r.route_short_name || r.route_id;
  const tripRoute = {};
  for (const t of parseCsv(entries['trips.txt'])) tripRoute[t.trip_id] = routeShort[t.route_id];

  // stop_times scan: only candidate stop ids, keep trip -> stop -> seq
  const wanted = new Set();
  for (const d of Object.values(DESTINATIONS)) {
    const altLegs = (d.alternatives || []).flatMap((a) => [...a.out, ...(a.back || [])]);
    for (const leg of [...d.out, ...d.back, ...altLegs]) {
      for (const s of [...candidates(leg.board), ...candidates(leg.alight)]) wanted.add(s.stop_id);
    }
  }
  const byTrip = new Map();
  const lines = entries['stop_times.txt'].split('\n');
  for (let li = 1; li < lines.length; li++) {
    const line = lines[li];
    if (!line) continue;
    const c1 = line.indexOf(','), c2 = line.indexOf(',', c1 + 1);
    const c3 = line.indexOf(',', c2 + 1), c4 = line.indexOf(',', c3 + 1);
    if (c4 === -1) continue;
    const stopId = line.slice(c3 + 1, c4);
    if (!wanted.has(stopId)) continue;
    const tripId = line.slice(0, c1);
    const seq = Number(line.slice(c4 + 1).split(',')[0]);
    if (!byTrip.has(tripId)) byTrip.set(tripId, new Map());
    byTrip.get(tripId).set(stopId, seq);
  }

  // Pick the (board, alight) id pair with most route trips in order.
  function solveLeg(leg) {
    let best = null;
    for (const b of candidates(leg.board)) {
      for (const a of candidates(leg.alight)) {
        if (b.stop_id === a.stop_id) continue;
        let n = 0;
        for (const [tripId, m] of byTrip) {
          if (tripRoute[tripId] !== leg.route) continue;
          const bs = m.get(b.stop_id), as = m.get(a.stop_id);
          if (bs !== undefined && as !== undefined && bs < as) n++;
        }
        if (!best || n > best.n) best = { route: leg.route, board: b.stop_id, alight: a.stop_id, n, alightStop: a };
      }
    }
    if (!best || !best.n) throw new Error(`no ${leg.route} trips serve ${leg.board} -> ${leg.alight}`);
    return best;
  }

  const destinations = {};
  const report = [];
  for (const [key, d] of Object.entries(DESTINATIONS)) {
    const out = d.out.map(solveLeg);
    const back = d.back.map(solveLeg);
    const alight = out[out.length - 1].alightStop;
    let distM = null;
    let walkDestMin = d.walkDestMin;
    if (!walkDestMin) {
      const venue = await geocode(d.venueQuery);
      distM = haversineM(venue, { lat: Number(alight.stop_lat), lon: Number(alight.stop_lon) });
      walkDestMin = Math.max(2, Math.ceil(distM * 1.3 / 80));
    }
    const strip = (legs) => legs.map(({ route, board, alight: a }) => ({ route, board, alight: a }));
    destinations[key] = {
      place: d.place,
      walkDestMin,
      ...(d.preference !== undefined ? { preference: d.preference } : {}),
      fallback: snapshotFallback(d.snapshotNames) || existingFallback(key),
      out: strip(out),
      back: strip(back),
      ...((d.alternatives || []).length ? { alternatives: d.alternatives.map((a) => ({
        id: a.id, preference: a.preference, walkDestMin: a.walkDestMin,
        out: strip(a.out.map(solveLeg)),
        back: a.back ? strip(a.back.map(solveLeg)) : null,
      })) } : {}),
    };
    report.push(`${key}: walkDest ${walkDestMin}m (${distM === null ? 'override' : `${Math.round(distM)}m straight-line`}), ` +
      `legs ${[...out, ...back].map((l) => `${l.route}(${l.n} trips)`).join(' ')}`);
  }

  // ranking weights/feasibility are registry data in the generated
  // config (slice 5), so re-ranking never needs a code change.
  const cfg = { walkHomeMin: Number(inputs.walkHomeMin) || 0, destinations,
    ranking: existingRanking() || DEFAULT_RANKING };
  const raw = JSON.stringify(cfg);
  if (!parseTravelConfig(raw)) throw new Error('generated config fails parseTravelConfig');
  console.log(report.join('\n'));
  if (DRY) { console.log('dry-run: config valid, not written'); return; }
  fs.mkdirSync(path.dirname(OUT), { recursive: true, mode: 0o700 });
  fs.writeFileSync(OUT, raw + '\n', { mode: 0o600 });
  fs.chmodSync(OUT, 0o600);
  console.log(`wrote ${OUT} (mode 600, ${raw.length} bytes)`);
  if (!NO_TENANT) installTenant(raw);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
