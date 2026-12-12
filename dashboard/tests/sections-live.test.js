// sections-live: computed sections, fetch fallback, stale marking.
'use strict';
const assert = require('node:assert');
const { withLiveSections, dayCount, agendaStanding, crosswordFor, WORD_SQUARES, _cache } =
  require('../api/dashboard/_sections-live');

const SAT = new Date('2026-12-12T18:00:00Z'); // Sat 12:00 CST
const snap = {
  profile: { name: 'oz', dateLabel: 'stale' }, updatedAt: 'stale',
  agenda: { today: [{ time: 'All day', title: 'X birthday', detail: 'Birthday' }], upcoming: [] },
  basics: ['stale'], modules: [{ kind: 'weather', title: 'Austin · 54°F', detail: 'snap' }],
  github: [{ name: 'a', commitMessage: 'snapmsg', commitHash: 'abc1234' }],
  digest: { edition: {} }, shared: [], travel: {},
};
const failFetch = async () => { throw new Error('down'); };

(async () => {
  assert.strictEqual(dayCount('2026-09-14', SAT), 90);
  assert.strictEqual(dayCount('2026-11-03', SAT), 40);
  const ag = agendaStanding(SAT);
  assert.ok(ag.today.some((e) => e.title === 'Bouldin Group' && e.time === '17:30'));
  assert.ok(ag.upcoming.some((e) => /Counselor/.test(e.title)));
  for (const sq of WORD_SQUARES) {
    sq.grid.forEach((row, i) => assert.strictEqual(row, sq.grid.map((r) => r[i]).join('')));
  }
  assert.strictEqual(crosswordFor(SAT).grid.length, 4);

  delete _cache.weather; delete _cache.github;
  const down = await withLiveSections(snap, { now: SAT, fetchImpl: failFetch });
  assert.strictEqual(down.live.weather, false);
  assert.strictEqual(down.data.sectionsLive.weather, 'snapshot-stale');
  assert.strictEqual(down.data.modules[0].title, '90 days sober');
  assert.strictEqual(down.data.modules[1].detail, 'snap'); // snapshot weather kept
  assert.strictEqual(down.data.github[0].commitMessage, 'snapmsg');
  assert.ok(down.data.basics[0] === 'Sober day 90');
  assert.ok(down.data.agenda.today.some((e) => /birthday/.test(e.title))); // extras kept
  assert.ok(down.data.sectionsLive.snapshotOnly.includes('digest'));

  delete _cache.weather; delete _cache.github;
  const okFetch = async (url) => ({ ok: true, json: async () => {
    if (url.includes('/points/')) return { properties: { forecastHourly: 'https://x/h', forecast: 'https://x/f' } };
    if (url === 'https://x/h') return { properties: { periods: [{ temperature: 61, shortForecast: 'Sunny', windSpeed: '5 mph' }] } };
    if (url === 'https://x/f') return { properties: { periods: [{ name: 'Today', shortForecast: 'Sunny', temperature: 70 }] } };
    if (url.includes('/repos')) return [{ name: 'a', full_name: 'ozmos343/a', html_url: 'https://github.com/ozmos343/a', description: 'd', language: 'JS', default_branch: 'main', fork: false }];
    if (url.includes('/events')) return [{ type: 'PushEvent', repo: { name: 'ozmos343/a' }, created_at: '2026-12-12T17:00:00Z', payload: { commits: [{ message: 'feat: x', sha: '1234567890', author: { name: 'oz' } }] } }];
    throw new Error(url);
  } });
  const live = await withLiveSections(snap, { now: SAT, fetchImpl: okFetch });
  assert.strictEqual(live.live.weather, true);
  assert.strictEqual(live.live.github, true);
  assert.ok(live.data.modules[1].title.includes('61°F'));
  assert.strictEqual(live.data.github[0].commitMessage, 'feat: x');
  assert.strictEqual(live.data.github[0].commitHash, '1234567');
  console.log('sections-live: all pass');
})().catch((e) => { console.error(e); process.exit(1); });
