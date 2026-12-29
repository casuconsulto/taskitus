// travel-live: GTFS static index + GTFS-RT overlay + planning +
// /view narrowing. Synthetic feed, fake range-fetch, hand-encoded
// protobuf — no network, no real stop ids.
'use strict';
const assert = require('node:assert');
const zlib = require('node:zlib');
const { fetchTravel, parseTravelConfig, buildIndex, parseTripUpdates, planTravel, _cache } =
  require('../api/dashboard/_travel-live');
const { withLiveSections, travelEventsToday } = require('../api/dashboard/_sections-live');
const { publicTravel } = require('../api/dashboard/_view-data');

const CONFIG = JSON.stringify({ walkHomeMin: 8, destinations: {
  hall: { place: 'hall, 1 main st', walkDestMin: 10, fallback: 'walk 60 min',
    out: [{ route: '7', board: 'H1', alight: 'D1' }],
    back: [{ route: '7', board: 'D2', alight: 'H2' }] },
  clinic: { place: 'clinic, 2 congress ave', walkDestMin: 4, fallback: '',
    out: [{ route: '310', board: 'H2', alight: 'X1' }, { route: '1', board: 'X2', alight: 'C1' }],
    back: [{ route: '801', board: 'C2', alight: 'X3' }, { route: '310', board: 'X1', alight: 'H1' }] },
} });
const cfg = parseTravelConfig(CONFIG);
assert.ok(cfg && cfg.destinations.hall);
assert.strictEqual(parseTravelConfig(''), null);
assert.strictEqual(parseTravelConfig('{bad'), null);
assert.strictEqual(parseTravelConfig('{"destinations":{}}'), null);

const ENTRIES = {
  'calendar_dates.txt': 'service_id,date,exception_type\nS1,20261212,1\nS1,20261214,1\n',
  'routes.txt': 'route_id,route_short_name\n7,7\n310,310\n1,1\n801,801\n',
  'stops.txt': 'stop_id,stop_name\nH1,999 Home Street/Hidden\nH2,998 Home Street/Hidden\n' +
    'D1,Hall Stop NB\nD2,Hall Stop SB\nX1,Bay B\nX2,Bay C\nX3,Bay J\nC1,Clinic Stop\nC2,Clinic Rapid\n',
  'trips.txt': 'route_id,service_id,trip_id,trip_headsign,direction_id\n' +
    '7,S1,T1,7 Crestview NB,0\n7,S1,T2,7 Crestview NB,0\n7,S1,T3,7 Crestview NB,0\n' +
    '7,S1,T4,7 William Cannon SB,1\n7,S1,T5,7 William Cannon SB,1\n' +
    '310,S1,T6,310 Transit Center WB,0\n1,S1,T7,1 William Cannon SB,1\n' +
    '801,S1,T8,801 Tech Ridge NB,0\n310,S1,T9,310 Riverside EB,1\n310,S1,T10,310 Riverside EB,1\n',
  'stop_times.txt': 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
    'T1,16:33:00,16:33:00,H1,1\nT1,16:52:00,16:52:00,D1,5\n' +
    'T2,16:49:00,16:49:00,H1,1\nT2,17:08:00,17:08:00,D1,5\n' +
    'T3,17:05:00,17:05:00,H1,1\nT3,17:24:00,17:24:00,D1,5\n' +
    'T4,18:35:00,18:35:00,D2,1\nT4,18:52:00,18:52:00,H2,5\n' +
    'T5,18:51:00,18:51:00,D2,1\nT5,19:08:00,19:08:00,H2,5\n' +
    'T6,16:18:00,16:18:00,H2,1\nT6,16:31:00,16:31:00,X1,9\n' +
    'T7,16:33:00,16:33:00,X2,1\nT7,16:41:00,16:41:00,C1,4\n' +
    'T8,21:11:00,21:11:00,C2,1\nT8,21:18:00,21:18:00,X3,3\n' +
    'T9,21:15:00,21:15:00,X1,1\nT9,21:26:00,21:26:00,H1,9\n' +
    'T10,21:45:00,21:45:00,X1,1\nT10,21:56:00,21:56:00,H1,9\n',
};
const entryBufs = Object.fromEntries(Object.entries(ENTRIES).map(([k, v]) => [k, Buffer.from(v)]));

const index = buildIndex(entryBufs, cfg, '2026-12-12');
assert.ok(!JSON.stringify(index.stopNames).includes('Home Street'), 'home stop name must not be indexed');
const plan = planTravel(index, cfg,
  [{ name: 'hall group', start: '17:30', end: '18:30', dest: 'hall' },
   { name: 'clinic', start: '17:00', end: '21:00', dest: 'clinic' }],
  14 * 60, null);
assert.strictEqual(plan.items[0].out.leave, '16:41'); // 16:49 bus - 8m walk, latest in-time
assert.strictEqual(plan.items[0].out.arrive, '17:18');
assert.strictEqual(plan.items[0].back.leave, '18:41'); // 18:51 bus, not 18:35 (before end+walk)
assert.strictEqual(plan.items[0].back.arrive, '19:16');
assert.ok(plan.items[0].out.note.includes('home stop'));
assert.ok(!JSON.stringify(plan).includes('Home Street'));
assert.strictEqual(plan.items[1].out.route, '310 → 1'); // transfer chain
assert.strictEqual(plan.items[1].out.leave, '16:10');
assert.strictEqual(plan.items[1].back.route, '801 → 310');
assert.strictEqual(plan.items[1].back.arrive, '22:04'); // 21:11 bus misses 21:15 connection
// per-bus legs (oz dec 24, 2026): depart + scheduled arrival for
// every bus, chosen and next[], home stop never named.
assert.deepStrictEqual(plan.items[0].out.legs,
  [{ route: '7', depart: '16:49', arrive: '17:08', board: 'home stop',
     alight: 'hall stop nb', realtime: false }]);
assert.deepStrictEqual(plan.items[0].back.legs,
  [{ route: '7', depart: '18:51', arrive: '19:08', board: 'hall stop sb',
     alight: 'home stop', realtime: false }]);
assert.deepStrictEqual(plan.items[1].out.legs, [
  { route: '310', depart: '16:18', arrive: '16:31', board: 'home stop',
    alight: 'bay b', realtime: false },
  { route: '1', depart: '16:33', arrive: '16:41', board: 'bay c',
    alight: 'clinic stop', realtime: false }]);
assert.deepStrictEqual(plan.items[1].back.legs, [
  { route: '801', depart: '21:11', arrive: '21:18', board: 'clinic rapid',
    alight: 'bay j', realtime: false },
  { route: '310', depart: '21:45', arrive: '21:56', board: 'bay b',
    alight: 'home stop', realtime: false }]);
assert.strictEqual(plan.items[0].out.next[0].leave, '16:41'); // ranked top first
assert.deepStrictEqual(plan.items[0].out.next[0].legs,
  [{ route: '7', depart: '16:49', arrive: '17:08', board: 'home stop',
     alight: 'hall stop nb', realtime: false }]);
assert.strictEqual(plan.items[1].out.next[0].legs.length, 2);
assert.throws(() => buildIndex(entryBufs, cfg, '2027-06-01'), /no GTFS service/);

// --- canonical travel contract (specs/canonical-travel.md slice 1,
// frozen dec 26, 2026): destination_id, generated_at, chains with
// legs depart/arrive/from/to, arrive_at, slack_min, chosen, source;
// return_chain when the event end is known, omitted when not.
const GEN = '2026-12-12T20:00:00.000Z';
const cplan = planTravel(index, cfg,
  [{ name: 'hall group', start: '17:30', end: '18:30', dest: 'hall' },
   { name: 'clinic', start: '17:00', end: '21:00', dest: 'clinic' }],
  14 * 60, null, { generatedAt: GEN });
assert.strictEqual(cplan.generated_at, GEN);
assert.strictEqual(cplan.source, 'capmetro-gtfs');
const hall = cplan.items[0];
assert.strictEqual(hall.destination_id, 'hall');
assert.strictEqual(hall.generated_at, GEN);
assert.strictEqual(hall.source, 'capmetro-gtfs');
// chains: every feasible departure, ranked by score (slice 5);
// chosen is the top rank, late chain last despite leaving latest
assert.deepStrictEqual(hall.chains.map((c) => c.arrive_at), ['17:18', '17:02', '17:34']);
assert.deepStrictEqual(hall.chains.map((c) => c.slack_min), [12, 28, -4]);
assert.strictEqual(hall.chosen, 0);
assert.ok(hall.chains.every((c) => typeof c.score === 'number' && c.components &&
  Array.isArray(c.reasons) && c.pattern_id), 'score components exposed per chain');
assert.ok(hall.chains[0].score < hall.chains[1].score &&
  hall.chains[1].score < hall.chains[2].score, 'ranked by score');
assert.strictEqual(hall.chains[hall.chosen].leave, hall.out.leave);
assert.deepStrictEqual(Object.keys(hall.chains[hall.chosen]).sort(),
  ['arrive_at', 'components', 'leave', 'legs', 'note', 'pattern_id',
   'realtime', 'reasons', 'score', 'slack_min']);
assert.deepStrictEqual(hall.chains[hall.chosen].legs,
  [{ mode: 'bus', route: '7', depart: '16:49', arrive: '17:08',
     from: 'home stop', to: 'hall stop nb', realtime: false }]);
assert.ok(!('chains' in hall.out), 'canonical fields live on the item, not duplicated in out');
// return chain: same shape, slack = depart minus earliest boardable
assert.strictEqual(hall.return_chain.leave, '18:41');
assert.strictEqual(hall.return_chain.arrive_at, '19:16');
assert.strictEqual(hall.return_chain.slack_min, 11); // 18:51 - (18:30 + 10m walk)
assert.deepStrictEqual(hall.return_chain.legs,
  [{ mode: 'bus', route: '7', depart: '18:51', arrive: '19:08',
     from: 'hall stop sb', to: 'home stop', realtime: false }]);
const clinic = cplan.items[1];
assert.strictEqual(clinic.destination_id, 'clinic');
assert.deepStrictEqual(clinic.chains[clinic.chosen].legs.map((l) => [l.route, l.from, l.to]),
  [['310', 'home stop', 'bay b'], ['1', 'bay c', 'clinic stop']]);
assert.strictEqual(clinic.chains[clinic.chosen].slack_min, 15); // 17:00 - 16:45
assert.strictEqual(clinic.return_chain.arrive_at, '22:04');
assert.strictEqual(clinic.return_chain.slack_min, 7); // 21:11 - (21:00 + 4m walk)
assert.ok(!JSON.stringify(cplan).includes('Home Street'));
// generated_at always present, even without an explicit stamp
assert.ok(!isNaN(Date.parse(plan.generated_at)), 'generated_at must be present and parseable');
assert.strictEqual(plan.items[0].generated_at, plan.generated_at);
// end time unknown: return_chain omitted cleanly, no back guess
const noEnd = planTravel(index, cfg,
  [{ name: 'hall group', start: '17:30', dest: 'hall' }], 14 * 60, null,
  { generatedAt: GEN });
assert.ok(noEnd.items[0].chains.length > 0);
assert.ok(!('return_chain' in noEnd.items[0]), 'return_chain must be omitted when end unknown');
assert.strictEqual(noEnd.items[0].back, null);
// no journey exists: chains empty, chosen null, no return_chain
const cfgNowhere = parseTravelConfig(JSON.stringify({ walkHomeMin: 8, destinations: {
  nowhere: { place: 'nowhere', walkDestMin: 5, fallback: '',
    out: [{ route: '999', board: 'H1', alight: 'D1' }],
    back: [{ route: '999', board: 'D2', alight: 'H2' }] } } }));
const nowherePlan = planTravel(buildIndex(entryBufs, cfgNowhere, '2026-12-12'),
  cfgNowhere, [{ name: 'nowhere', start: '17:30', end: '18:30', dest: 'nowhere' }],
  14 * 60, null, { generatedAt: GEN });
assert.deepStrictEqual(nowherePlan.items[0].chains, []);
assert.strictEqual(nowherePlan.items[0].chosen, null);
assert.ok(!('return_chain' in nowherePlan.items[0]));

// --- GTFS-RT protobuf: T2 predicted 5m late at H1 (16:54 CST) ---
function varint(n) {
  const bytes = [];
  let v = BigInt(n);
  do { let b = Number(v & 0x7fn); v >>= 7n; if (v) b |= 0x80; bytes.push(b); } while (v);
  return Buffer.from(bytes);
}
const lenField = (f, buf) => Buffer.concat([varint((f << 3) | 2), varint(buf.length), buf]);
const varField = (f, n) => Buffer.concat([varint((f << 3) | 0), varint(n)]);
const epoch = (iso) => Math.floor(Date.parse(iso) / 1000);
const stu = Buffer.concat([
  lenField(3, varField(2, epoch('2026-12-12T22:54:00Z'))), // departure time
  lenField(4, Buffer.from('H1')),
]);
const tripUpdate = Buffer.concat([
  lenField(1, lenField(1, Buffer.from('T2'))),
  lenField(2, stu),
]);
const rtBuf = Buffer.concat([
  lenField(1, varField(3, epoch('2026-12-12T20:50:00Z'))),
  lenField(2, lenField(3, tripUpdate)),
]);
const rt = parseTripUpdates(rtBuf, new Set(['H1']));
assert.strictEqual(rt.predictions.get('T2|H1').dep, epoch('2026-12-12T22:54:00Z'));
const rtPlan = planTravel(index, cfg,
  [{ name: 'hall group', start: '17:30', end: '18:30', dest: 'hall' }], 14 * 60, rt);
assert.strictEqual(rtPlan.items[0].out.leave, '16:46'); // live prediction moves leave time
assert.strictEqual(rtPlan.items[0].out.realtime, true);
assert.strictEqual(rtPlan.items[0].out.legs[0].depart, '16:54'); // RT shifts per-bus depart too
assert.strictEqual(rtPlan.items[0].out.legs[0].realtime, true);

// --- zip via range requests (stored entries, parser ignores CRC) ---
function makeZip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, data] of Object.entries(entries)) {
    const comp = zlib.deflateRawSync(data);
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, comp);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(comp.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(entries).length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}
const zipBuf = makeZip(entryBufs);
function fakeFetch(url, opts = {}) {
  if (url.includes('rmk2-acnw')) {
    return Promise.resolve({ ok: true, status: 200, headers: { get: () => null },
      arrayBuffer: async () => rtBuf });
  }
  const range = (opts.headers || {}).Range || '';
  let start, end;
  const suffix = range.match(/^bytes=-(\d+)$/);
  const span = range.match(/^bytes=(\d+)-(\d+)$/);
  if (suffix) { start = Math.max(0, zipBuf.length - Number(suffix[1])); end = zipBuf.length - 1; }
  else if (span) { start = Number(span[1]); end = Math.min(Number(span[2]), zipBuf.length - 1); }
  else { start = 0; end = zipBuf.length - 1; }
  const slice = zipBuf.subarray(start, end + 1);
  return Promise.resolve({ ok: true, status: 206,
    headers: { get: (h) => (h === 'content-range' ? `bytes ${start}-${end}/${zipBuf.length}` : null) },
    arrayBuffer: async () => slice });
}

(async () => {
  _cache.index = null; _cache.indexKey = null; _cache.rt = null;
  const kvStore = {};
  const kvDeps = { get: async (k) => kvStore[k] || null,
    set: async (k, v) => { kvStore[k] = v; } };
  const now = new Date('2026-12-12T20:50:00Z'); // Sat 14:50 CST
  const live = await fetchTravel({ fetchImpl: fakeFetch, configRaw: CONFIG, now, kvDeps,
    events: [{ name: 'hall group', start: '17:30', end: '18:30', dest: 'hall' }] });
  assert.ok(live && live.items.length === 1);
  assert.strictEqual(live.generated_at, now.toISOString());
  assert.strictEqual(live.items[0].generated_at, now.toISOString());
  assert.strictEqual(live.items[0].destination_id, 'hall');
  assert.ok(live.items[0].chains[live.items[0].chosen].legs[0].realtime);
  assert.ok(live.items[0].return_chain, 'return chain through full stack');
  assert.strictEqual(live.items[0].out.leave, '16:46'); // RT overlay through full stack
  assert.ok(Object.keys(kvStore).length === 1, 'slim index cached to kv');
  assert.ok(!JSON.stringify(kvStore).includes('Home Street'));

  // no config / dead feed -> null (snapshot fallback upstream)
  assert.strictEqual(await fetchTravel({ fetchImpl: fakeFetch, configRaw: '', now, events: [] }), null);
  _cache.index = null; _cache.indexKey = null; _cache.rt = null;
  assert.strictEqual(await fetchTravel({ fetchImpl: async () => { throw new Error('down'); },
    configRaw: CONFIG, now, kvDeps: null,
    events: [{ name: 'hall group', start: '17:30', end: '18:30', dest: 'hall' }] }), null);

  // sections integration: live travel leaves snapshotOnly; stale keeps it
  const SAT = new Date('2026-12-12T18:00:00Z');
  assert.deepStrictEqual(travelEventsToday(SAT),
    [{ name: 'bouldin group', start: '17:30', end: '18:30', dest: 'bouldin' }]);
  const snap = { profile: {}, agenda: { today: [] }, modules: [], github: [],
    travel: { date: '2026-12-11', items: [{ name: 'stale' }] } };
  const down = await withLiveSections(snap, { now: SAT,
    fetchImpl: async () => { throw new Error('down'); }, travelConfigRaw: '', kvDeps: null });
  assert.strictEqual(down.live.travel, false);
  assert.strictEqual(down.data.sectionsLive.travel, 'snapshot-stale');
  assert.ok(down.data.sectionsLive.snapshotOnly.includes('travel'));
  assert.strictEqual(down.data.travel.items[0].name, 'stale'); // snapshot kept

  // /view narrowing: notes (home stop) never leave the server
  const pub = publicTravel({ date: '2026-12-12', items: [{
    name: 'hall group', start: '17:30', end: '18:30', place: 'hall, 1 main st',
    out: { leave: '16:41', arrive: '17:18', route: '7', realtime: true,
      note: 'walk to 999 Home Street',
      legs: [{ route: '7', depart: '16:49', arrive: '17:08', board: 'home stop',
        alight: 'hall stop nb', realtime: true, headsign: 'secret', note: 'x' }],
      next: [{ leave: '15:05', arrive: '15:42', route: '7', realtime: true, note: 'x',
        legs: [{ route: '7', depart: '15:13', arrive: '15:32', board: 'home stop',
          alight: 'hall stop nb', realtime: false, tripId: 'secret' }] }] },
    back: { leave: '18:41', arrive: '19:16', route: '7', note: 'off at 998 Home Street',
      legs: [{ route: '7', depart: '18:51', arrive: '19:08', board: 'hall stop sb',
        alight: 'home stop', realtime: false }] },
    fallback: 'walk 60 min' }] });
  assert.ok(!JSON.stringify(pub).includes('Home Street'));
  assert.ok(!JSON.stringify(pub).includes('note'));
  assert.ok(!JSON.stringify(pub).includes('secret'), 'leg extras must not leave the server');
  assert.strictEqual(pub.items[0].out.next[0].leave, '15:05');
  assert.deepStrictEqual(pub.items[0].out.legs,
    [{ route: '7', depart: '16:49', arrive: '17:08', board: 'home stop',
       alight: 'hall stop nb', realtime: true }]);
  assert.deepStrictEqual(pub.items[0].out.next[0].legs,
    [{ route: '7', depart: '15:13', arrive: '15:32', board: 'home stop',
       alight: 'hall stop nb', realtime: false }]);
  assert.strictEqual(pub.items[0].back.legs[0].alight, 'home stop');

  // /view narrowing keeps the canonical contract, strips chain notes
  const cpub = publicTravel(cplan);
  assert.strictEqual(cpub.generated_at, GEN);
  assert.strictEqual(cpub.source, 'capmetro-gtfs');
  assert.strictEqual(cpub.items[0].destination_id, 'hall');
  assert.strictEqual(cpub.items[0].chosen, 0);
  assert.deepStrictEqual(cpub.items[0].chains[0].legs,
    [{ mode: 'bus', route: '7', depart: '16:49', arrive: '17:08',
       from: 'home stop', to: 'hall stop nb', realtime: false }]);
  assert.strictEqual(cpub.items[0].chains[0].arrive_at, '17:18');
  assert.strictEqual(cpub.items[0].chains[0].slack_min, 12);
  assert.strictEqual(cpub.items[0].return_chain.arrive_at, '19:16');
  assert.ok(!JSON.stringify(cpub).includes('note'), 'chain notes must not leave the server');
  assert.ok(!JSON.stringify(cpub).includes('Home Street'));
  const cpubNoEnd = publicTravel(noEnd);
  assert.ok(!('return_chain' in cpubNoEnd.items[0]),
    'public return_chain omitted when end unknown');

  // shells carry the per-bus rendering + 5-min travel refetch on
  // each shell's own endpoint (build-shell.py adaptations; a morning
  // rebuild dropping them must fail here and in dashboard_sync.py).
  const fs = require('node:fs');
  const path = require('node:path');
  const shell = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const viewShell = fs.readFileSync(path.join(__dirname, '..', 'view.html'), 'utf8');
  for (const [name, html, endpoint] of [
    ['index', shell, '/api/dashboard/data'],
    ['view', viewShell, '/api/dashboard/view-data']]) {
    assert.ok(html.includes('per-bus depart/arrive (oz dec 24, 2026)'), `${name} lost per-bus legs`);
    assert.ok(html.includes('travel live refresh (oz dec 24, 2026)'), `${name} lost travel refresh`);
    assert.ok(html.includes(`TRAVEL_ENDPOINT = '${endpoint}'`), `${name} travel endpoint wrong`);
    assert.ok(html.includes('setInterval(refreshTravel, 5 * 60 * 1000)'), `${name} travel interval wrong`);
    assert.ok(html.includes("departs '+esc(b.depart)"), `${name} does not render bus depart`);
    // canonical travel (dec 26, 2026): shell renders the endpoint's
    // chains/chosen/return_chain + generated_at, computes nothing.
    assert.ok(html.includes('canonical travel (oz dec 26, 2026)'), `${name} lost canonical travel rendering`);
    assert.ok(html.includes('it.chains[it.chosen]'), `${name} does not render chosen chain`);
    assert.ok(html.includes('it.return_chain'), `${name} does not render return chain`);
    assert.ok(html.includes('t.generated_at'), `${name} does not render generated_at`);
    assert.ok(!/bus (7|310|801)\b/.test(html), `${name} carries a route literal in travel context`);
    assert.ok(!/route\s*[:=]\s*['"](7|310|801)['"]/.test(html), `${name} carries a route literal`);
  }


  // --- slice 5 fixture: 4110 Guadalupe patterns in one payload ---
  const cfg4110 = (ranking) => parseTravelConfig(JSON.stringify({
    walkHomeMin: 8, ranking,
    destinations: { cfr: { place: '4110 Guadalupe', walkDestMin: 4,
      preference: 0.6, fallback: '',
      out: [{ route: '310', board: 'H1', alight: 'X1' },
            { route: '801', board: 'X2', alight: 'HP' }],
      back: [{ route: '801', board: 'HP2', alight: 'X3' },
             { route: '310', board: 'X1', alight: 'H2' }],
      alternatives: [
        { id: '7-801-vic-mathias', preference: 0.4, walkDestMin: 4,
          out: [{ route: '7', board: 'H1', alight: 'VM' },
                { route: '801', board: 'AS', alight: 'HP' }],
          back: [{ route: '801', board: 'HP2', alight: 'AS2' },
                 { route: '7', board: 'VM2', alight: 'H2' }] },
        { id: '7-duval-walk', preference: 0.3, walkDestMin: 14,
          out: [{ route: '7', board: 'H1', alight: 'DV' }],
          back: [{ route: '7', board: 'DV2', alight: 'H2' }] },
      ] } } }));
  const E4110 = {
    'calendar_dates.txt': 'service_id,date,exception_type\nS1,20261212,1\n',
    'routes.txt': 'route_id,route_short_name\n7,7\n310,310\n801,801\n',
    'stops.txt': 'stop_id,stop_name\nH1,999 Home Street/Hidden\nH2,998 Home Street/Hidden\n' +
      'X1,Bay B\nX2,Bay C\nX3,Bay J\nHP,Hyde Park Station\nHP2,Hyde Park Station SB\n' +
      'VM,Vic Mathias/Auditorium Shores\nVM2,Vic Mathias SB\nAS,Auditorium Shores Station\n' +
      'AS2,Auditorium Shores Station SB\nDV,Duval/41st\nDV2,Duval/41st SB\n',
    'trips.txt': 'route_id,service_id,trip_id,trip_headsign,direction_id\n' +
      '310,S1,A1,310 WB,0\n801,S1,A2,801 NB,0\n7,S1,B1,7 NB,0\n801,S1,B2,801 NB,0\n' +
      '7,S1,C1,7 NB,0\n7,S1,C2,7 NB slow,0\n801,S1,R1,801 SB,1\n310,S1,R2,310 EB,1\n',
    'stop_times.txt': 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
      'A1,10:40:00,10:40:00,H1,1\nA1,10:52:00,10:52:00,X1,5\n' +
      'A2,10:58:00,10:58:00,X2,1\nA2,11:12:00,11:12:00,HP,5\n' +
      'A3,11:13:00,11:13:00,X2,1\nA3,11:27:00,11:27:00,HP,5\n' +
      'B1,10:42:00,10:42:00,H1,1\nB1,10:58:00,10:58:00,VM,9\n' +
      'B2,11:04:00,11:04:00,AS,1\nB2,11:14:00,11:14:00,HP,5\n' +
      'C1,10:30:00,10:30:00,H1,1\nC1,11:05:00,11:05:00,DV,7\n' +
      'C2,10:30:00,10:30:00,H1,1\nC2,11:20:00,11:20:00,DV,7\n' +
      'R1,14:05:00,14:05:00,HP2,1\nR1,14:19:00,14:19:00,X3,5\n' +
      'R2,14:25:00,14:25:00,X1,1\nR2,14:37:00,14:37:00,H2,5\n',
  };
  const bufs4110 = Object.fromEntries(
    Object.entries(E4110).map(([k, v]) => [k, Buffer.from(v)]));
  const ev4110 = [{ name: 'volunteering', start: '11:30', end: '14:00', dest: 'cfr' }];
  const plan4110 = planTravel(buildIndex(bufs4110, cfg4110(), '2026-12-12'),
    cfg4110(), ev4110, 9 * 60, null, { generatedAt: GEN });
  const item4110 = plan4110.items[0];
  const patterns = [...new Set(item4110.chains.map((c) => c.pattern_id))];
  assert.deepStrictEqual(patterns.sort(),
    ['7-801-vic-mathias', '7-duval-walk', 'preferred'],
    '4110 fixture: all three patterns in one payload');
  assert.ok(item4110.chains.every((c) => c.reasons.length >= 3),
    'every chain carries reasons');
  assert.ok(!item4110.chains.some((c) => c.arrive_at === '11:29'),
    'dominated slow duval chain must not be listed');
  assert.ok(item4110.debug.dominated.some((d) => d.pattern_id === '7-duval-walk'),
    'dominator named in debug output');
  assert.ok(item4110.return_chains.length >= 1, 'return chains ranked too');
  // registry weight change re-ranks with no code change: price
  // transfers out and the no-transfer duval walk wins
  const cfgNoTransfer = cfg4110({ weights: { transfer: 100 } });
  const planNT = planTravel(buildIndex(bufs4110, cfgNoTransfer, '2026-12-12'),
    cfgNoTransfer, ev4110, 9 * 60, null, { generatedAt: GEN });
  assert.strictEqual(planNT.items[0].chains[0].pattern_id, '7-duval-walk',
    'weight change in registry data re-ranks');
  assert.notStrictEqual(item4110.chains[0].pattern_id, '7-duval-walk',
    'default weights do not pick duval here');
  // feasibility: grace window excludes arrivals past start+15
  assert.ok(item4110.chains.every((c) => c.components.late_min <= 15));

  // --- dec 29 2026 defects: absurd-early outbound + same-dest
  // back-to-back events planning a round trip inside the gap.
  const cfgSlack = parseTravelConfig(JSON.stringify({ walkHomeMin: 8,
    destinations: { hall: { place: 'hall', walkDestMin: 10, fallback: '',
      out: [{ route: '7', board: 'H1', alight: 'D1' }],
      back: [{ route: '7', board: 'D2', alight: 'H2' }] } } }));
  const slackTrips = [
    // start 11:30: arrive_at slack 79 / 49 / 9 (ride 19m, walks 8+10)
    ['S79', '09:42', '10:01'], ['S49', '10:12', '10:31'], ['S9', '10:52', '11:11'],
    // start 18:00: slack 64 / 34 / 4
    ['P64', '16:27', '16:46'], ['P34', '16:57', '17:16'], ['P4', '17:27', '17:46'],
  ];
  const backTrips = [['R13', '13:10', '13:27'], ['R14', '14:40', '14:57'],
    // faster ride leaving 30m later, home 37m later: must not win
    ['R15', '15:10', '15:20'], ['R20', '20:15', '20:32']];
  const slackEntries = {
    'calendar_dates.txt': 'service_id,date,exception_type\nS1,20261212,1\n',
    'routes.txt': 'route_id,route_short_name\n7,7\n',
    'stops.txt': 'stop_id,stop_name\nH1,Home\nH2,Home\nD1,Hall NB\nD2,Hall SB\n',
    'trips.txt': 'route_id,service_id,trip_id,trip_headsign,direction_id\n' +
      [...slackTrips, ...backTrips].map(([id]) => `7,S1,${id},7 X,0`).join('\n') + '\n',
    'stop_times.txt': 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
      slackTrips.map(([id, dep, arr]) =>
        `${id},${dep}:00,${dep}:00,H1,1\n${id},${arr}:00,${arr}:00,D1,5`).join('\n') + '\n' +
      backTrips.map(([id, dep, arr]) =>
        `${id},${dep}:00,${dep}:00,D2,1\n${id},${arr}:00,${arr}:00,H2,5`).join('\n') + '\n',
  };
  const slackBufs = Object.fromEntries(
    Object.entries(slackEntries).map(([k, v]) => [k, Buffer.from(v)]));
  const slackIndex = buildIndex(slackBufs, cfgSlack, '2026-12-12');
  // latest sane chain wins: slack 9 beats leaving 70m earlier
  const morning = planTravel(slackIndex, cfgSlack,
    [{ name: 'co-facilitate', start: '11:30', end: '13:00', dest: 'hall' }],
    7 * 60, null, { generatedAt: GEN }).items[0];
  assert.strictEqual(morning.chains[morning.chosen].slack_min, 9,
    'absurd-early chain must not win on duration alone');
  assert.strictEqual(morning.out.leave, '10:44');
  // tight slack still loses to arriving at doors: slack 34 beats 4
  const party = planTravel(slackIndex, cfgSlack,
    [{ name: 'party', start: '18:00', end: '20:30', dest: 'hall' }],
    7 * 60, null, { generatedAt: GEN }).items[0];
  assert.strictEqual(party.chains[party.chosen].slack_min, 34,
    '4m-slack chain must not beat the doors-time chain');
  // same-dest gap shorter than the round trip merges into one trip
  const merged = planTravel(slackIndex, cfgSlack, [
    { name: 'co-facilitate', start: '11:30', end: '13:00', dest: 'hall' },
    { name: 'digital literacy', start: '13:30', end: '14:30', dest: 'hall' },
  ], 7 * 60, null, { generatedAt: GEN });
  assert.strictEqual(merged.items.length, 1, 'back-to-back same-dest merges');
  assert.strictEqual(merged.items[0].name, 'co-facilitate + digital literacy');
  assert.strictEqual(merged.items[0].start, '11:30');
  assert.strictEqual(merged.items[0].end, '14:30');
  assert.strictEqual(merged.items[0].out.leave, '10:44');
  assert.strictEqual(merged.items[0].return_chain.leave, '14:30',
    'return planned from last end, not between events');
  assert.strictEqual(merged.items[0].return_chain.arrive_at, '15:05');
  // gap longer than the round trip stays two trips
  const separate = planTravel(slackIndex, cfgSlack, [
    { name: 'morning', start: '11:30', end: '13:00', dest: 'hall' },
    { name: 'evening', start: '16:00', end: '17:00', dest: 'hall' },
  ], 7 * 60, null, { generatedAt: GEN });
  assert.strictEqual(separate.items.length, 2,
    'same-dest events with a real gap stay separate');

  console.log('travel-live: all pass');
})().catch((e) => { console.error(e); process.exit(1); });
