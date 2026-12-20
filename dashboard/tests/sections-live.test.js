// sections-live: computed sections, fetch fallback, stale marking.
'use strict';
const assert = require('node:assert');
const { withLiveSections, SOBER_START, NICOTINE_START, agendaStanding, crosswordFor, WORD_SQUARES, _cache } =
  require('../api/dashboard/_sections-live');

const SAT = new Date('2026-12-12T18:00:00Z'); // Sat 12:00 CST
const snap = {
  profile: { name: 'oz', dateLabel: 'stale' }, updatedAt: 'stale',
  agenda: { today: [{ time: 'All day', title: 'X birthday', detail: 'Birthday' }], upcoming: [] },
  basics: ['stale'], modules: [{ kind: 'weather', title: 'Austin · 54°F', detail: 'snap' }],
  github: [{ name: 'a', commitMessage: 'snapmsg', commitHash: 'abc1234' }],
  digest: { edition: { date: '2026-12-01', stories: [], projects: [] }, archive: [] }, shared: [], travel: {},
};
const failFetch = async () => { throw new Error('down'); };

(async () => {
  assert.strictEqual(SOBER_START, '2026-09-14');
  assert.strictEqual(NICOTINE_START, '2026-11-03');
  const ag = agendaStanding(SAT);
  assert.ok(ag.today.some((e) => e.title === 'Bouldin Group' && e.time === '17:30'));
  assert.ok(ag.upcoming.some((e) => /Counselor/.test(e.title)));
  for (const sq of WORD_SQUARES) {
    sq.grid.forEach((row, i) => assert.strictEqual(row, sq.grid.map((r) => r[i]).join('')));
  }
  assert.strictEqual(crosswordFor(SAT).grid.length, 4);

  delete _cache.weather; delete _cache.github; delete _cache.digest;
  const down = await withLiveSections(snap, { now: SAT, fetchImpl: failFetch });
  assert.strictEqual(down.live.weather, false);
  assert.strictEqual(down.data.sectionsLive.weather, 'snapshot-stale');
  assert.strictEqual(down.data.modules[0].soberStart, '2026-09-14'); // start dates only, no baked count
  assert.ok(!/\d+ days sober/.test(down.data.modules[0].title));
  assert.strictEqual(down.data.modules[1].detail, 'snap'); // snapshot weather kept
  assert.strictEqual(down.data.github[0].commitMessage, 'snapmsg');
  assert.ok(!down.data.basics.some((b) => /sober|nicotine/i.test(b))); // chips computed client-side
  assert.ok(down.data.agenda.today.some((e) => /birthday/.test(e.title))); // extras kept
  assert.ok(down.data.sectionsLive.snapshotOnly.includes('digest'));
  assert.strictEqual(down.live.digest, false);
  assert.strictEqual(down.data.sectionsLive.digest, 'snapshot-stale');
  assert.strictEqual(down.data.digest.edition.date, '2026-12-01'); // snapshot kept

  delete _cache.weather; delete _cache.github; delete _cache.digest;
  const okFetch = async (url) => ({ ok: true, json: async () => {
    if (url.includes('/points/')) return { properties: { forecastHourly: 'https://x/h', forecast: 'https://x/f' } };
    if (url === 'https://x/h') return { properties: { periods: [{ temperature: 61, shortForecast: 'Sunny', windSpeed: '5 mph' }] } };
    if (url === 'https://x/f') return { properties: { periods: [{ name: 'Today', shortForecast: 'Sunny', temperature: 70 }] } };
    if (url.includes('/orgs/casuconsulto/repos')) return [{ name: 'a', full_name: 'casuconsulto/a', html_url: 'https://github.com/casuconsulto/a', description: 'd', language: 'JS', default_branch: 'main', fork: false, private: false, pushed_at: '2026-12-12T17:00:00Z' }];
    if (url.includes('/users/ozmos343/repos')) return [{ name: 'ozmos343', full_name: 'ozmos343/ozmos343', html_url: 'https://github.com/ozmos343/ozmos343', description: null, language: null, default_branch: 'main', fork: false, private: false, pushed_at: '2026-12-11T17:00:00Z' }];
    if (url.includes('/digest/latest.json')) return {
      edition: { date: '2026-12-12', overview: 'o', generatedAt: '2026-12-12T12:28:31Z',
        stories: [{ rank: 1, title: 't' }], projects: [] },
      previousEdition: { date: '2026-12-11', stories: [], projects: [] },
      archive: [{ date: '2026-12-12', overview: 'o', storyCount: 1, projectCount: 0 }] };
    if (url.includes('/orgs/casuconsulto/events')) return [{ type: 'PushEvent', repo: { name: 'casuconsulto/a' }, created_at: '2026-12-12T17:00:00Z', payload: { commits: [{ message: 'feat: x', sha: '1234567890', author: { name: 'oz' } }] } }];
    if (url.includes('/events')) return [];
    throw new Error(url);
  } });
  const live = await withLiveSections(snap, { now: SAT, fetchImpl: okFetch });
  assert.strictEqual(live.live.weather, true);
  assert.strictEqual(live.live.github, true);
  assert.ok(live.data.modules[1].title.includes('61°F'));
  assert.strictEqual(live.data.github.length, 2); // org repo + ozmos343 profile
  assert.strictEqual(live.data.github[0].url, 'https://github.com/casuconsulto/a');
  assert.strictEqual(live.data.github[0].commitMessage, 'feat: x');
  assert.strictEqual(live.data.github[0].commitHash, '1234567');
  assert.strictEqual(live.live.digest, true);
  assert.strictEqual(live.data.sectionsLive.digest, 'live');
  assert.ok(!live.data.sectionsLive.snapshotOnly.includes('digest'));
  assert.strictEqual(live.data.digest.edition.date, '2026-12-12');
  assert.strictEqual(live.data.digest.previousEdition.date, '2026-12-11');
  assert.strictEqual(live.data.digest.archive[0].storyCount, 1);

  // malformed digest upstream -> snapshot fallback, marked stale.
  delete _cache.weather; delete _cache.github; delete _cache.digest;
  const badDigest = async (url) => url.includes('/digest/')
    ? { ok: true, json: async () => ({ edition: { date: 42 } }) }
    : okFetch(url);
  const bad = await withLiveSections(snap, { now: SAT, fetchImpl: badDigest });
  assert.strictEqual(bad.live.digest, false);
  assert.strictEqual(bad.data.sectionsLive.digest, 'snapshot-stale');
  assert.strictEqual(bad.data.digest.edition.date, '2026-12-01');
  assert.ok(bad.data.sectionsLive.snapshotOnly.includes('digest'));
  console.log('sections-live: all pass');
})().catch((e) => { console.error(e); process.exit(1); });
