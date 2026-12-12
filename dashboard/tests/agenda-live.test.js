// agenda-live: fetch honesty (unprovisioned/down/no-token -> null),
// merge into standing agenda, snapshot fallback unchanged.
'use strict';
const assert = require('node:assert');
const { fetchAgendaExtras, mergeAgendaExtras, _clearCache } =
  require('../api/dashboard/_agenda-live');
const { agendaStanding } = require('../api/dashboard/_sections-live');

const SAT = new Date('2026-12-12T18:00:00Z'); // Sat 12:00 CST
const standing = agendaStanding(SAT);
const snap = { today: [{ time: 'All day', title: 'X birthday', detail: 'Birthday' }],
  upcoming: [] };

(async () => {
  // fallback: snapshot birthday kept, standing intact, live=false
  const fb = mergeAgendaExtras(standing, snap, null, SAT);
  assert.strictEqual(fb.live, false);
  assert.ok(fb.agenda.today.some((e) => /birthday/.test(e.title)));
  assert.ok(fb.agenda.today.some((e) => e.title === 'Bouldin Group'));

  // live extras: today birthday + Dec 15 one-off merged by date
  const extras = [
    { date: '2026-12-12', time: 'All day', title: 'Y birthday', detail: 'Birthday', kind: 'birthday' },
    { date: '2026-12-15', time: '13:30', title: 'Arza volunteer meeting', detail: '', kind: 'oneoff' },
  ];
  const live = mergeAgendaExtras(standing, snap, extras, SAT);
  assert.strictEqual(live.live, true);
  assert.strictEqual(live.agenda.today[0].title, 'Y birthday'); // all-day first
  assert.ok(!live.agenda.today.some((e) => e.title === 'X birthday')); // snapshot replaced
  const arza = live.agenda.upcoming.find((e) => /Arza/.test(e.title));
  assert.strictEqual(arza.date, 'Dec 15');
  assert.strictEqual(arza.title, 'Arza volunteer meeting 13:30');
  assert.strictEqual(live.agenda.upcoming[live.agenda.upcoming.length - 1].date, 'Weekly');
  const dates = live.agenda.upcoming.slice(0, -1).map((e) => e.date);
  assert.deepStrictEqual(dates, [...dates].sort((a, b) =>
    new Date(`${a} 2026`) - new Date(`${b} 2026`)));

  // fetch: no token / unprovisioned payload / http error / throw -> null
  _clearCache();
  assert.strictEqual(await fetchAgendaExtras({ token: '',
    fetchImpl: async () => { throw new Error('must not fetch'); } }), null);
  const unprov = async () => ({ ok: true, json: async () =>
    ({ live: false, stale: true, extras: [] }) });
  assert.strictEqual(await fetchAgendaExtras({ token: 't', fetchImpl: unprov }), null);
  const down = async () => { throw new Error('down'); };
  assert.strictEqual(await fetchAgendaExtras({ token: 't', fetchImpl: down }), null);
  const unauth = async () => ({ ok: false, status: 401, json: async () => ({}) });
  assert.strictEqual(await fetchAgendaExtras({ token: 't', fetchImpl: unauth }), null);

  // fetch: live payload, bearer header sent, cached second call
  _clearCache();
  let calls = 0; let seenAuth = null;
  const okFetch = async (url, opts) => { calls++; seenAuth = opts.headers.Authorization;
    return { ok: true, json: async () => ({ live: true, extras }) }; };
  const got = await fetchAgendaExtras({ token: 'sekrit', fetchImpl: okFetch });
  assert.strictEqual(got.length, 2);
  assert.strictEqual(seenAuth, 'Bearer sekrit');
  await fetchAgendaExtras({ token: 'sekrit', fetchImpl: okFetch });
  assert.strictEqual(calls, 1); // cached
  console.log('agenda-live: all pass');
})().catch((e) => { console.error(e); process.exit(1); });
