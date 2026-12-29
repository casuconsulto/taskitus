// GET /api/dashboard/travel — canonical travel plans, authed.
// specs/canonical-travel.md: next event + ranked feasible chains
// from the one computation (_travel-live.js); surfaces render this,
// never recompute. session cookie (or bearer token) via requireUi.
'use strict';

const lib = require('./_lib');
const { fetchTravel } = require('./_travel-live');
const { fetchAgendaEvents, travelEventsFromCalendar } = require('./_agenda-live');
const { travelEventsToday } = require('./_sections-live');

// next event = first item not yet ended (in-progress counts), by
// start; items carry HH:MM local start/end for today.
function nextEvent(items, now) {
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const toMin = (t) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(t || '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const sorted = [...(items || [])]
    .filter((it) => toMin(it.start) !== null)
    .sort((a, b) => toMin(a.start) - toMin(b.start));
  return sorted.find((it) => {
    const end = toMin(it.end);
    return end !== null ? end >= nowMin : toMin(it.start) >= nowMin;
  }) || null;
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return lib.sendError(res, 405, 'method not allowed');
  }
  if (!lib.authedUi(req) && !lib.authedTravel(req)) {
    return lib.sendError(res, 401, 'unauthorized');
  }
  const now = new Date();
  const calEvents = await fetchAgendaEvents({ fetchImpl: fetch }).catch(() => null);
  const events = calEvents
    ? travelEventsFromCalendar(calEvents, now) : travelEventsToday(now);
  const travel = await fetchTravel({ fetchImpl: fetch, now, events })
    .catch(() => null);
  if (!travel) return lib.sendError(res, 502, 'travel unavailable');
  return lib.sendJson(res, 200, { ok: true, data: {
    generated_at: travel.generated_at,
    source: travel.source,
    date: travel.date,
    next_event: nextEvent(travel.items, now),
    items: travel.items,
  } });
};
module.exports.nextEvent = nextEvent;
