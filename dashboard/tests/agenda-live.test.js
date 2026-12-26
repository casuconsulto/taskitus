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
  // dec 26 copy sweep: no trailing Weekly standing-schedule entry
  assert.ok(!live.agenda.upcoming.some((e) => e.date === 'Weekly'));
  const dates = live.agenda.upcoming.map((e) => e.date);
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

// calendar-canonical (oz dec 13)
const { agendaFromCalendar, travelEventsFromCalendar, fetchAgendaEvents } =
  require('../api/dashboard/_agenda-live');
const MON = new Date('2026-12-14T18:00:00Z'); // Mon 12:00 CST
const cal = [
  { date: '2026-12-14', time: '12:15', endTime: '12:45', title: 'HHSC SNAP call', location: '', kind: 'oneoff', recurring: false },
  { date: '2026-12-14', time: '17:00', endTime: '18:00', title: 'Counselor Tracy', location: 'Recovery Unplugged, 5419 S Congress Ave', kind: 'recurring', recurring: true },
  { date: '2026-12-14', time: '18:00', endTime: '21:00', title: 'IOP', location: 'Recovery Unplugged, 5419 S Congress Ave', kind: 'recurring', recurring: true },
  { date: '2026-12-15', time: '13:30', endTime: '14:10', title: 'Arza volunteer meeting', location: '', kind: 'oneoff', recurring: false },
  { date: '2026-12-28', time: '11:00', endTime: '12:00', title: 'Bridge Clinic', location: '', kind: 'oneoff', recurring: false },
];
const ag = agendaFromCalendar(cal, MON);
assert.deepStrictEqual(ag.today.map((e) => e.title),
  ['CAD/PEMS check-in prompt', 'HHSC SNAP call', 'Counselor Tracy', 'IOP']);
assert.ok(ag.today[3].detail.includes('18:00–21:00'));
assert.ok(ag.today[3].detail.includes('5419 S Congress'));
assert.strictEqual(ag.upcoming[0].date, 'Dec 15');
assert.strictEqual(ag.upcoming[1].date, 'Dec 28');
// bus plan: counselor+iop merged same-dest, HHSC (no location) excluded
const tev = travelEventsFromCalendar(cal, MON);
assert.strictEqual(tev.length, 1);
assert.deepStrictEqual([tev[0].start, tev[0].end, tev[0].dest],
  ['17:00', '21:00', 'iop']);
// cfr destination (dec 26 2026): party + volunteering match cfr, and
// an overlapping bouldin occurrence stays its own plan (honest both).
const PARTY_SAT = new Date('2026-12-26T15:00:00Z'); // Sat 09:00 CST
const satCal = [
  { date: '2026-12-26', time: '17:30', endTime: '18:30', title: 'bouldin group meeting', location: '601 Bouldin Ave, Austin, TX', kind: 'recurring', recurring: true },
  { date: '2026-12-26', time: '18:00', endTime: '20:30', title: 'Voices of Strength Holiday Party', location: 'Communities for Recovery, 4110 Guadalupe St. # 635, Austin, TX 78751', kind: 'oneoff', recurring: false },
];
const satTev = travelEventsFromCalendar(satCal, PARTY_SAT);
assert.deepStrictEqual(satTev.map((e) => [e.start, e.end, e.dest]),
  [['17:30', '18:30', 'bouldin'], ['18:00', '20:30', 'cfr']]);
const CFR_TUE = new Date('2026-12-29T15:00:00Z'); // Tue 09:00 CST
const tueTev = travelEventsFromCalendar([
  { date: '2026-12-29', time: '11:30', endTime: '13:00', title: 'co-facilitate all recovery', location: 'Communities for Recovery, 4110 Guadalupe St', kind: 'recurring', recurring: true },
  { date: '2026-12-29', time: '13:30', endTime: '14:30', title: 'digital literacy volunteering', location: '4110 Guadalupe St, Austin, TX', kind: 'recurring', recurring: true },
], CFR_TUE);
assert.deepStrictEqual(tueTev.map((e) => [e.start, e.end, e.dest]),
  [['11:30', '13:00', 'cfr'], ['13:30', '14:30', 'cfr']]);
(async () => {
  _clearCache();
  assert.strictEqual(await fetchAgendaEvents({ token: 't', fetchImpl: async () =>
    ({ ok: true, json: async () => ({ live: false, events: [] }) }) }), null);
  const liveFetch = async (url, opts) => {
    assert.ok(url.endsWith('/agenda/events.json'));
    assert.strictEqual(opts.headers.Authorization, 'Bearer t');
    return { ok: true, json: async () => ({ live: true, events: cal }) };
  };
  assert.strictEqual((await fetchAgendaEvents({ token: 't', fetchImpl: liveFetch })).length, 5);
  console.log('agenda-live calendar-canonical ok');
})();
