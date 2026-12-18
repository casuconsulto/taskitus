// base synthesis (dec 18, 2026, sweep 2+3b): dashboard must not
// 404/503 without the kv blob; shared from config; counts start-dates
// only; view-data picks soberStart/nicotineStart.
'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const { synthesizeBase, loadBaseData, mergeFallback, scrubCounts, configShared } =
  require('../api/dashboard/_base');
const { publicSubset } = require('../api/dashboard/_view-data');

const KEYS = { DASHBOARD_DATA_KEY: 'dashboard:data',
  DASHBOARD_FALLBACK_KEY: 'dashboard:fallback',
  DASHBOARD_SHARED_KEY: 'dashboard:shared' };
const fakeLib = (store, configured = true) => ({ ...KEYS,
  kvConfigured: () => configured,
  kvPipeline: async (cmds) => cmds.map(([op, k]) => (op === 'GET' ? store[k] ?? null : 'OK')) });

(async () => {
  const base = synthesizeBase();
  assert.strictEqual(base.profile.name, 'oz');
  assert.deepStrictEqual(base.groups, []);
  assert.strictEqual(base.modules[0].soberStart, '2026-09-14');
  assert.strictEqual(base.modules[0].nicotineStart, '2026-11-03');
  assert.ok(configShared.length >= 1, 'shared.json config floor present');
  assert.deepStrictEqual(base.shared, configShared);

  // no store configured at all -> synthesized, shared from config
  let r = await loadBaseData(fakeLib({}, false));
  assert.strictEqual(r.source, 'synthesized');
  assert.strictEqual(r.sharedSource, 'config');
  assert.deepStrictEqual(r.data.shared, configShared);

  // store configured but wiped -> synthesized
  r = await loadBaseData(fakeLib({}));
  assert.strictEqual(r.source, 'synthesized');

  // store erroring -> synthesized, never throws
  r = await loadBaseData({ ...KEYS, kvConfigured: () => true,
    kvPipeline: async () => { throw new Error('down'); } });
  assert.strictEqual(r.source, 'synthesized');

  // legacy blob is migration fallback; its baked counts are scrubbed
  const legacy = { groups: [{ area: 'Health', items: [] }],
    basics: ['Sober day 83', '73F cloudy'],
    modules: [{ kind: 'streak', title: '83 days sober',
      detail: '33 days nicotine-free' }],
    shared: [{ title: 'old', detail: 'blob shared' }] };
  r = await loadBaseData(fakeLib({ 'dashboard:data': JSON.stringify(legacy) }));
  assert.strictEqual(r.source, 'legacy-blob');
  assert.strictEqual(r.data.groups.length, 1);
  assert.deepStrictEqual(r.data.basics, ['73F cloudy']);
  assert.strictEqual(r.data.modules[0].title, 'days sober');
  assert.strictEqual(r.data.modules[0].soberStart, '2026-09-14');
  assert.deepStrictEqual(r.data.shared, configShared); // config beats blob

  // fallback key wins over legacy; stored shared override wins over config
  r = await loadBaseData(fakeLib({
    'dashboard:fallback': JSON.stringify({ github: [{ name: 'x' }] }),
    'dashboard:data': JSON.stringify(legacy),
    'dashboard:shared': JSON.stringify([{ title: 'curated', detail: 'd' }]),
  }));
  assert.strictEqual(r.source, 'fallback');
  assert.strictEqual(r.sharedSource, 'stored');
  assert.strictEqual(r.data.shared[0].title, 'curated');
  assert.strictEqual(r.data.github[0].name, 'x');

  // ingest merge: partial payload keeps other sections, scrubs counts
  const merged = mergeFallback({ github: [{ name: 'x' }], basics: ['Sober day 90'] },
    { cadpems: { entries: [] } });
  assert.strictEqual(merged.github[0].name, 'x');
  assert.deepStrictEqual(merged.basics, []);
  assert.deepStrictEqual(merged.cadpems, { entries: [] });
  assert.deepStrictEqual(scrubCounts({ basics: ['Chantix day 48', 'ok'] }).basics, ['ok']);

  // view-data public subset carries start dates, drops the rest
  const pub = publicSubset({ modules: [{ kind: 'streak', title: 'days sober',
    detail: 'd', soberStart: '2026-09-14', nicotineStart: '2026-11-03',
    chantixStart: '2026-10-19', secret: 'no' }], shared: configShared });
  assert.strictEqual(pub.modules[0].soberStart, '2026-09-14');
  assert.strictEqual(pub.modules[0].nicotineStart, '2026-11-03');
  assert.ok(!('chantixStart' in pub.modules[0]));
  assert.ok(!('secret' in pub.modules[0]));

  // seed is shape-only: no baked counts, no dated weather, no chantix
  const seed = fs.readFileSync('data-seed.json', 'utf8');
  assert.ok(!/\d+ days sober|Chantix|73/.test(seed), 'seed scrubbed');
  assert.ok(seed.includes('"soberStart": "2026-09-14"'));

  // routes no longer gate on kv / 404 on missing blob
  for (const f of ['_data.js', '_view-data.js']) {
    const src = fs.readFileSync('api/dashboard/' + f, 'utf8');
    assert.ok(src.includes('loadBaseData'), f);
    assert.ok(!src.includes("'no data'"), f + ' no blob 404');
    assert.ok(!src.includes('kv not configured'), f + ' no kv 503');
  }
  const ingest = fs.readFileSync('api/dashboard/_ingest.js', 'utf8');
  assert.ok(ingest.includes('DASHBOARD_FALLBACK_KEY'));
  assert.ok(!ingest.includes("['SET', lib.DASHBOARD_DATA_KEY"),
    'ingest must not rewrite the legacy blob');
  console.log('base-synthesis: all pass');
})();
