# dashboard.casuconsulto.click — build notes

Passcode-gated public copy of oz's Muse Dash. Shell only: no dashboard
data ships in the page source. After auth the shell fetches data from
`GET /api/dashboard/data` and renders from that JSON.

## Path taken: RECONCILED AGAINST THE REAL EXPORT (Dec 6, 2026)

- The shell was first **rebuilt from documented behaviour** because
  `artifact.export` was unavailable to that worker. The real export
  arrived afterwards: `~/workspace/your_files/your-muse-dash/your-muse-dash.html`
  (the live in-app Muse Dash, slug `your-muse-dash`, as of Dec 5, 2026).
- Dec 6, 2026 reconciliation: the shell is now a **faithful copy of the
  export**, assembled by `build-shell.py` in this directory (re-runnable
  against a fresh export; byte-stable across re-runs). The export's HTML,
  CSS and rendering JS are copied verbatim, except for the adaptations
  listed under "Shell adaptations" below. The previous dark hub-token
  rebuild is gone — nothing of it remains except the passcode gate and
  the CAD/PEMS section, both carried forward as shell additions.

## What diverged between the rebuild and the real export (all fixed)

- **Theme:** rebuild was dark hub tokens (`#050505` bg, `#00ff66`
  green, etc.). The artifact is a light paper theme (`--paper:#f6f7f3`,
  `--ink:#242722`, `--blue:#315bea`, Arial) with a `prefers-color-scheme:
  dark` variant. Shell now uses the artifact's CSS verbatim.
- **Layout:** rebuild had its own top bar / sections / rail. The
  artifact has: topbar (Customize button only), intro header (eyebrow
  `dateLabel`, h1 `"<name>'s Muse Dash"`, sub "everything your Muse is
  doing for you today", "Updated …" line), main column (banner, filter
  pills + search toggle, groups in a 2-col grid, Today at a glance,
  Projects in motion, GitHub repos), right rail (For you, Coming up,
  Shared with you, A small pause), footer ("Built for Oz · A snapshot
  of your day · Updates when Muse republishes"). Shell now matches.
- **Data shape:** the rebuild's documented contract was wrong in
  almost every key. Real shapes (see "Data JSON" below): groups are
  `{area, items, tone}` (no `id`/`name`); statuses are `needs_you` /
  `working` / `watching` / `waiting` (not `needs-you` / `in-progress`);
  items carry `request` (not `nextRequest`) and `source` is an object
  `{label, url}` (only 4 of 82 items have one); `agenda` is
  `{today, upcoming}` with `{time|date, title, detail}`; the chips are
  `basics`, a plain string array (no `chips` key exists); `crossword`
  is `{grid, across, down}` with clues; `modules` are
  `{kind, title, detail}` (streak + weather); `shared` is
  `{title, detail}`; `github` is a flat list of 32 with flat commit
  fields; `projects` is a flat list of 75 with `{id, title, area,
  status, date, where, stall}`.
- **Behaviour:** banner shows the first 2 needs-you headlines +
  "+N more" and a "Review N" button (rebuild showed a count only);
  pills hide zero-count statuses; search matches headline + summary +
  area and is behind a toggle button (rebuild had an always-visible
  input matching details too); collapse is disabled while filtering /
  searching and lists expand to full while searching; empty state is
  "A little space for what's next." with a "Choose something to track"
  reset button; detail dialog is a bottom-sheet overlay (not
  `<dialog>`) with kicker, status pill, "Date · …", "The details",
  optional Source link, "Continue with Muse" readonly textarea +
  "Copy request" button + toast "Copied. Paste it into Muse to
  continue."; crossword is a playable 4×4 dialog with clues, Check /
  Clear, localStorage `muse-dash-crossword`; Customize is a sheet
  (Comfortable/Compact segmented control + 7 section toggles + Reset
  layout), localStorage `muse-dash-prefs` (rebuild used
  `dash-customize-v1`); chips show the first 5 + "+ N more" with a sun
  icon on the first chip; agenda combines today + upcoming into one
  top-5 list with show-more; projects rows open the matching group
  item's dialog (all 75 project ids match a group item id); GitHub
  rows show hash link + message + "author · branch · date".
- **Projects sorting:** the rebuild sorted stalled-first "regardless
  of push order". The artifact does NOT sort — the data arrives
  stalled-first (stall positions 0–7) and the sub line says so. Shell
  now matches the artifact (no sort).
- **GitHub subtitle:** the artifact hard-codes "snapshot from GitHub,
  Dec 5, 2026". The shell derives the date from `DATA.updatedAt`
  instead, so no data date ships in the page source.
- **localStorage keys:** `muse-dash-prefs` and
  `muse-dash-crossword`, as in the artifact (not `dash-customize-v1`).

## Files

- `index.html` — the shell (self-contained, no external css/js/fonts).
- `view.html` — the read-only shell (`/view` rewrite in `vercel.json`).
  Same export, `window.DASH_READONLY = true`, no passcode gate, data
  from `GET /api/dashboard/view-data` — PUBLIC since oz's Dec 10, 2026
  correction: no token, no 401, no session. The route serves a minimal
  subset only (see `api/dashboard/view-data.js`); the full data stays
  behind the passcode gate. The Dec 10 token-gated design (KV key
  `dashboard:view-token`, `?token=` links) is retired — do not re-add
  a token to `/view`.
- `data-seed.json` — shape-only seed (dec 18, 2026 scrub; see end).
- `BUILD-NOTES.md` — this file.
- `build-shell.py` — rebuilds `index.html` from a fresh export of
  `your-muse-dash`, carrying the gate + CAD/PEMS additions forward.
  Run: `python3 build-shell.py [export-html-path]`.
- `api/` — empty directory, already present; the auth + data endpoints
  (`POST /api/dashboard/auth`, `GET /api/dashboard/data`) are built by a
  later step, not here. Nothing was deployed; hub, cron and Vercel env
  untouched.

## ⚠ data-seed.json must NEVER be deployed as a public file

It lives in the project dir only so the ingest worker has the exact
shape and content. It now holds the REAL Dec 5, 2026 export data
verbatim (82 items, 32 repos, 75 projects, agenda, basics, crossword,
modules, shared) plus the real CAD/PEMS entries. The ingest worker must
strip keys starting with `_` (none remain — the `_seedWarning`
placeholder was removed once the seed became real).

## Data JSON top-level keys (the `GET /api/dashboard/data` contract)

From the real export (`script` tag id `dash-data`), verbatim:

| key | type | notes |
|---|---|---|
| `profile` | object | `{ "name": "Oz", "dateLabel": "Saturday, December 5, 2026" }` |
| `updatedAt` | string | `"Saturday, December 5, 2026, 07:00 CST"` — display string, rendered verbatim after "Updated " |
| `groups` | array | 7 groups, in order: Health (2), Recovery (11), Music (20), Money (2), Systems (35), Making (7), Messages (5) — 82 items total. Each `{ "area", "tone", "items": [...] }`; tone is one of `green` / `blue` / `purple` / `peach` |
| `agenda` | object | `{ "today": [...], "upcoming": [...] }`. Today items `{ "time", "title", "detail" }`; upcoming `{ "date", "title", "detail" }` |
| `basics` | array | Today-at-a-glance chips: plain strings (6 in the Dec 5 export). No `chips` key exists in the export |
| `crossword` | object | `{ "grid": ["STAR","TARE","ARES","REST"], "across": [...4 clues...], "down": [...4 clues...] }` — 4 strings of 4 chars, every row and column a real word |
| `modules` | array | For-you modules. Each `{ "kind", "title", "detail" }`. Kinds in the export: `streak` ("83 days sober") and `weather` ("Austin · 73°F, cloudy"). The artifact's JS recomputes the streak title/detail client-side **only if** the module also carries `soberStart` / `nicotineStart` / `chantixStart` (`YYYY-MM-DD`); the Dec 5 export has none, so the pushed title/detail render verbatim |
| `shared` | array | Shared with you. Each `{ "title", "detail" }` |
| `github` | array | Flat list of 32 repos, most recently pushed first. Each `{ "name", "url", "description"?, "language"?, "branch", "commitMessage", "commitHash", "commitUrl", "commitAuthor", "commitDate" }` — short hash, first-line message, date like `"Dec 5, 2026"`. 23 of 32 have no description; the `ozmos343` profile repo has no language. Never invent commits; only what the GitHub API (or `git ls-remote` fallback) returns |
| `projects` | array | Flat list of 75 projects-in-motion, stalled first. Each `{ "id", "title", "area", "status", "date", "where", "stall"? }` — `stall` present on 8 items, rendered as `Stalled: <stall>`. Every project `id` matches a group item `id`, so a project row opens that item's dialog. Status is one of `needs_you` / `working` / `watching` / `waiting` (22 / 42 / 7 / 4 in the export) |
| `cadpems` | object | see below — shell addition, not in the artifact |

Item shape (inside `groups[].items`) — status is one of `needs_you` /
`working` / `watching` / `waiting` (27 / 43 / 8 / 4 in the export):

```json
{
  "id": "sober-sessions",
  "headline": "…",
  "summary": "…",
  "status": "needs_you",
  "date": "Dec 9",
  "details": "…",
  "request": "…",
  "source": { "label": "sobersessions.com", "url": "https://sobersessions.com" }
}
```

`source` is present on only 4 of 82 items. `request` is always present
(it may read "None — …"). `date` is a short display string (`"Dec 9"`,
`"Dec 4"`, `"Nov 30"`).

## `cadpems` field shape (exact)

Reuses the tracker's `data.json` shape verbatim
(`~/workspace/vercel-apps/projects-hub/cad-pems/data.json` is the source
of truth; its Drive CSVs are locked until ~Jan 2, 2027 — never attempt
Drive reads, never invent values). The seed's `cadpems` was verified
Dec 6, 2026 to match the tracker entries + measures exactly (12
entries, 2026-11-23 → 2026-12-05, missed `["2026-11-25"]`); `range` and
`missed` are derived (first/last entry dates; dates in range with no
entry).

```json
{
  "cadpems": {
    "range": { "start": "2026-11-23", "end": "2026-12-05" },
    "entries": [
      {
        "date": "2026-12-05",
        "time": "13:34 CST",
        "timestamp": "2026-12-05T13:34:13-06:00",
        "CAD": {
          "Cravings": 0,
          "Anxiety": 1,
          "Anxiety_context": "…",
          "Depression": 0,
          "Depression_context": "…"
        },
        "PEMS": {
          "Physical": "…",
          "Emotional": "…",
          "Mental": "…",
          "Spiritual": "…"
        },
        "note": "…",
        "process": "…",
        "problems": [
          {
            "id": "2026-12-05-1",
            "text": "…",
            "cause_hypothesis": "…",
            "action_hypothesis": "…",
            "status": "open | resolved | unknown",
            "note": "…",
            "followups": [
              { "time": "22:16 CST Dec 5", "still_there": false,
                "tried": "…", "worked": true, "note": "…" }
            ]
          }
        ]
      }
    ],
    "missed": ["2026-11-25"],
    "measures": {
      "CAD": { "Anxiety": "0-10", "Cravings": "0-10", "Depression": "0-10" },
      "PEMS": { "Emotional": "freeform", "Mental": "freeform",
                "Physical": "freeform", "Spiritual": "freeform" },
      "process": "freeform note, only when he writes about something to process alongside his answers"
    }
  }
}
```

Rules for the cron worker pushing fresh data:

- `entries` is the tracker's `entries` array verbatim, chronological.
  CAD values are integers 0–10. Context keys are optional and vary per
  entry (`<Measure>_context`, `<Measure>_note`, `<Measure>_addendum`);
  pass through whatever the tracker has, don't normalise.
- `missed` is every calendar date between `range.start` and
  `range.end` with no entry (currently `["2026-11-25"]`).
- `range` is the first/last entry dates.
- `measures` is copied verbatim from the tracker.
- The shell derives everything else client-side: latest readout, PEMS
  now, averages (1 decimal), highest depression/anxiety, the last-7-day
  strip, the full SVG chart, the still-open problems list (status `open` only), and full day cards for the last 5
  entries. The worker pushes raw entries only — no precomputed stats. (Dec 6, 2026: the every-check-in table was
  removed — it duplicated the chart + day cards and ate too much screen; and each day card is collapsed by default,
  expanding on click, with week-strip / still-open links expanding their target day.)

## CAD/PEMS chart approach (reused from the tracker)

Plain SVG, generated client-side from `cadpems.entries` — no chart
library. Same geometry as
`~/workspace/vercel-apps/projects-hub/cad-pems/index.html`: viewBox
`0 0 W 340` where `W = 44 + (days-1)*68 + 20`; x starts at 44, 68px per
day; y = `302 - value*27.8` (0→302, 10→24); gridlines at 0/2/4/6/8/10;
missed days get a dashed vertical line + "no check-in" label and the
polylines split into segments around the gap (the line breaks instead
of pretending the days connect); each point is a circle with its value
labelled. Series toggles hide/show one series. Legend colours:
cravings `#41ff70`, anxiety `#ffb000`, depression `#ff2e88`.
The CAD/PEMS section is a shell addition — the artifact has none — so
it lives in its own wide-sec card after GitHub, with its own Customize
toggle, styled with the artifact's tokens (`--card`, `--line`,
`--muted`, …) plus `--ok` / `--warn` / `--bad` accents that flip to the
tracker series colours in dark mode. (Dec 6, 2026: the shell briefly
carried TWO `renderCadpems` definitions — an early draft rendering via
the artifact's `section()` builder and the live one rendering into the
static wide-sec card. JS takes the second, so the first was dead code;
it was deleted the day the day cards went collapsible. If a duplicate
ever reappears, the one using `document.getElementById("cadpemsBody")`
is live.)

## Shell adaptations (vs the verbatim export)

1. **Data source:** `DATA` is `null` until `loadData()` sets it from
   `GET /api/dashboard/data`. The top-level `allItems` / `counts`
   index moved into `buildIndex()`, called by `renderAll()` after data
   loads. The export's final render calls became `renderAll()`.
2. **Passcode gate:** the gate from the rebuild is kept (shown first;
   `#app` hidden until auth), restyled to the artifact's tokens. Auth
   wiring unchanged: `POST /api/dashboard/auth` then `GET
   /api/dashboard/data`; 401 re-shows the gate.
3. **CAD/PEMS section:** as above — not in the artifact.
4. **GitHub subtitle date:** derived from `DATA.updatedAt` via
   `snapshotDate()` instead of the export's hard-coded date.
5. **Crossword guard:** the preview renders empty cells if
   `DATA.crossword` is absent, instead of throwing (the artifact
   assumes it is present).
6. **Customize sections:** `cadpems` added to the artifact's 7-section
   toggle list.

## Auth flow (shell side)

1. On load the shell tries `GET /api/dashboard/data` (an existing
   session may already be authed). On 200 it renders and shows the app.
2. Otherwise — and on any 401 from the data endpoint — it shows the
   passcode screen.
3. The gate POSTs `{ "passcode" }` as JSON to
   `/api/dashboard/auth` (same-origin, credentials included). On
   non-OK it shows "wrong passcode — try again." On OK it fetches the
   data and renders.

## Font rule

**No Google Fonts anywhere.** No `fonts.googleapis.com` /
`fonts.gstatic.com` loads, no `@import` of fonts, no external font
files. The artifact uses `Arial, Helvetica, sans-serif` for body text
and a system mono stack only for commit hashes. System stacks only.

Reason: any page loading Google Fonts opens then immediately closes on
oz's Lenovo. The shell has zero external references at all (single
self-contained `index.html`; the only `<link>` is a `data:,` favicon).

## Verification performed (Dec 6, 2026, this reconciliation)

- Export body vs shell body diff: the only differences are the gate
  wrapper + `#app` id/hidden class, the GitHub subtitle (id added,
  hard-coded date removed), and the added CAD/PEMS wide-sec.
- Export JS vs shell JS diff: the only differences are the 6
  adaptations listed above plus the carried-forward CAD/PEMS code and
  auth wiring. Export CSS is a verbatim prefix of the shell CSS.
- `node --check` on the extracted `<script>` — syntax OK.
- Python `html.parser` pass over `index.html` — no parse errors, no
  unclosed tags; every `id` the JS references exists in the HTML.
- No-data-strings check: grepped the finished shell for distinctive
  strings from the real data — `"Sober Sessions"`, `"Bouldin"`,
  `"gigglebitch"`, `"ozmos343"`, `"STAR"`, `"TARE"`, `"Mint Mobile"`,
  `"TextNow"`, `"2026-12-05"`, `"2026-11-23"`, `"Saturday, December
  5"`, `"kybalious"`, `"Esperanza"`, `"343-engine"`,
  `"bridge-clinic"`, `"narcan"`, `"dash-data"`, `"Hanukkah"`,
  `"83 days sober"`, `"73°F"`, `"transaction #3461151"`, `"2026"` —
  **0 hits each**. The shell contains no `http` at all and zero
  external `src=`/`href=` references. One deliberate exception: the
  word `Chantix` appears once, inside the artifact's own JS template
  string for the streak recompute branch (`'… · Chantix day …'`) —
  it is code, not a data value, and renders nothing unless the data
  carries `soberStart`/`nicotineStart`/`chantixStart` fields, which
  the export does not.
- `data-seed.json` is valid JSON; all 11 top-level keys present and
  non-empty: profile (`Oz`, `Saturday, December 5, 2026`), updatedAt,
  7 groups / 82 items, agenda (2 today + 4 upcoming), basics (6),
  crossword (grid + 4 across + 4 down), modules (streak + weather),
  shared (1), github (32 repos), projects (75, 8 stalled), cadpems
  (12 entries, verified against the tracker). No `chips` key — the
  export has none; the chips render from `basics`.
- `build-shell.py` re-run is byte-identical and stable across runs.
- No `fonts.googleapis.com` / `fonts.gstatic.com` references in the
  shell.

## What this build could NOT do

- **Live browser check** of the shell: subagents can't run the live
  browser. The shell was verified statically only (syntax, HTML parse,
  id cross-check, data-string grep, body/JS/CSS diffs against the
  export). A browser pass — gate → auth → render with real data — is
  still owed once the API endpoints exist.
- **CAD/PEMS fidelity to the artifact:** the artifact has no CAD/PEMS
  section, so that section is a shell addition by definition — there
  is nothing in the export to diff it against. Its rendering was
  carried forward from the rebuild and re-skinned to the artifact's
  tokens; it was not re-verified in a browser.

## Future: rearrangeable layout (oz, Dec 6, 2026 — not built yet)
Oz wants to rearrange the page himself at some point: drag sections into whatever order he likes, have that layout stored in a cookie, plus an export that produces a string he can import elsewhere to recreate the layout (e.g. move it from his laptop to his phone).
Design notes for when it's built:
- Layout state = ordered list of section keys (the SECTIONS array in index.html is the registry; cadpems/foryou/coming/glance/projects/github/shared/pause). Store the order, plus which sections are hidden (the existing customize prefs already do per-section visibility).
- Storage: a cookie (per-browser, per-device — that's exactly why the export/import string exists: cookies don't travel between devices).
- Export: encode the order (+ hidden set) into a short string (e.g. base64url of a compact JSON) with a copy button; import: paste the string, validate the keys against SECTIONS, apply + save to cookie.
- The layout must apply after auth + data load, before first paint if possible (avoid a visible reshuffle); fall back to the default order when no cookie / invalid string.
- Keep it client-side only: the server data and the KV payload don't change; the gate + auth flow is untouched.

## Shell invariants (Dec 7, 2026 — the day the artifact gained CAD/PEMS)

- The artifact (your-muse-dash) is the source of truth for CAD/PEMS now
  (ported Dec 7, 2026, first in <main>). build-shell.py takes the card,
  CSS, JS and :root vars from the export as-is and fails loudly if the
  export lacks them. Never re-add a shell-side card insert or fragment
  carry — that duplicates the section and the code.
- Header label lines live inside renderAll(), never at the top level
  (DATA is null until loadData() fetches it; top-level dereferences kill
  the whole script, including the gate listener — the Dec 6/7 lesson).
- lowerOz lives in build-shell.py (auth_js) and lowercases standalone
  Oz / Oz's in fetched data at runtime. The build scripts also lowercase
  the data at build time (build_data lower_oz), so the artifact renders
  lowercase with no runtime transform.
- loadData() unwraps {ok, data} from the API (DATA = (j && j.data) || j).
- Never patch generated index.html directly; shell behavior lives in
  build-shell.py or the next rebuild wipes it.
- SYNC FOOTGUN (Dec 7, 2026): dashboard_sync.py compares the rebuilt
  shell against the index.html file on disk before the rebuild, NOT
  against the live deployment. A manual build-shell.py run before the
  sync makes before==after, so the sync skips the deploy and the live
  site keeps serving the old shell. After a manual build, deploy the
  shell yourself (same temp-dir + vercel deploy steps as shell_sync)
  or the fix never reaches the live site.
- Counts (Dec 7, 2026): sober/nicotine day-numbers are COMPUTED from
  Sep 14 / Nov 3 (day = elapsed + 1) in the build scripts, never
  hardcoded — including the basics chips and the streak module. Chantix
  is intentionally NOT shown in the counts display (oz, Dec 7, 2026);
  the record lives in GOAL.md / MEMORY.md, not on the dash.

## Live task groups (Dec 11, 2026 — oz: "the data refresh should occur live")

Task updates always landed in the tasks API immediately; the stale layer
was the KV snapshot. Both data routes now fetch task groups live from
`https://api.casuconsulto.click/tasks` at request time, server-side with
`TASKS_READ_TOKEN` (Vercel env, never in any payload), and merge them
over the snapshot (`api/dashboard/_tasks-live.js`). Projects-in-motion
is recomputed from the live groups (stall lines carried from the
snapshot by id). Every non-task section still comes from the daily
snapshot. `_view-data.js` runs its allowlist scrub over the merged data
unchanged. If the tasks API is unreachable, snapshot groups are served
marked stale: `data.tasksLive = {live:false, stale:true}` plus
`X-Dashboard-Tasks: snapshot-stale` header — never silently as live.
Shaping mirrors `dash-refresh/fetch_tasks.py` emit(); change one,
change the other (`tests/tasks-live.test.js` pins the shape). The space
artifact still renders its embedded snapshot for tasks — view-data is
scrubbed of `request`/dispatch fields the space's dispatch UI needs, so
live-merging it there would break dispatch; see the Dec 11 report.

## CADS skip + live cadpems (Dec 11, 2026)

- Fourth dimension ⏭️ skip ("desire to change the way i'm feeling",
  0–10, counselor Tracy's suggestion; set is CADS) wired through the
  tracker in the artifact (source of truth) and both shells via
  export + build-shell.py: cyan `#00e5ff` series (hub cad-pems hue),
  legend + toggle, 4-up latest readout (2×2 at phone width),
  averages/highest over non-null values only, week-strip/day-card
  "⏭️ s" only where scored. Pre-Dec-11 nulls are gaps — no dot,
  label, or zero. Section renamed CADS / PEMS.
- cadpems is live-computed per request (oz: "live and computed
  rather than pretendered"): `api/dashboard/_cadpems-live.js`
  fetches `https://api.casuconsulto.click/cads/entries.json`
  server-side in both data routes (same pattern as _tasks-live.js),
  computes entries/measures/range/missed/per-dimension latest, and
  merges over the KV snapshot. Snapshot cadpems is fallback only,
  marked stale (`data.cadpemsLive`, `X-Dashboard-Cadpems:
  snapshot-stale`), never silent. Morning cron / dashboard_sync no
  longer source cadpems for the dashboard — they refresh the
  fallback copy and the space snapshot only.
- Tests: `tests/cadpems-live.test.js` (shaping, fallback, wiring,
  shell markers) + jsdom behavioral
  `~/workspace/jsdom-test/test-dashboard-cads-skip.js`.

## CADS chart = rolling 30-day time series (Dec 11, 2026)

Oz: "the graph needs to become a time series one. instead of
graphing just days it becomes about graphing them at the time they
occurred in a rolling one month window." Chart x is now each
entry's actual timestamp inside a rolling 30-day window ending now
(window end clamps to the latest entry if ahead of now); entries
older than the window are off the graph only (week strip, day
cards, still-open, latest readout unchanged). Fixed 880×340
viewBox, date ticks every 5 days ("Dec 6"), no missed-day dashed
lines. Null dimension = gap; a scored gap over 36h also breaks the
segment. Point tooltips carry series/value/date/time. Averages +
highest are window-scoped and labeled "last 30 days". Empty window
shows a plain note. Same change in the hub cad-pems SSR renderer
(`projects-hub/api/cad-pems/_render-cad-pems.js`, tests
`projects-hub/test-cad-pems-chart.js`); hub window/ticks compute in
server time (UTC), dashboard/space in device local time. Behavior
pinned in `~/workspace/jsdom-test/test-dashboard-cads-timeseries.js`
+ shell markers in `tests/cadpems-live.test.js`.

## Lowercase title typography (Dec 11, 2026)

Oz's directive: lowercase typography site-wide, even and especially
title copy; proper nouns in body copy keep casing, display/title
typography does not get title case. In `build-shell.py`: gated
`<title>your muse dash</title>`, read-only
`<title>your muse dash (read-only)</title>`, and the dynamic
`pageTitle` h1 renders `<name>'s muse dash` / `your muse dash`.
The unindented `old_header` copy of the export's header lines stays
title-case on purpose — it must match the export verbatim to be
stripped; only the `renderAll()` replacement is emitted. No
og:title/twitter:title exists in either shell (checked Dec 11, 2026).
Pinned by `tests/lowercase-title.test.js`.

## CADS chart window grows from oldest entry (Dec 12, 2026)

Oz: "rolling starting at the oldest available... left edge should
be the first data... end where the most recent data is... graph
grow until it hits the rolling window." Window end is now the
latest entry (not now); start is the oldest entry while span
< 30 days, then end-30d true rolling. Ticks adapt to span
(1/2/5-day steps, never outside data, first/last anchored
inward). Stats/aria label: "since nov 23" until full, then
"last 30 days"; highest suffixes dropped. Single instant pads
half a day each side. Same in hub cad-pems SSR renderer.
Pinned: jsdom timeseries 16/16 (incl. growing case: first point
x=44, latest x=860), hub chart 27/27, cadpems-live markers.

## the battery (Dec 16, 2026)

Oz: "dashboard needs to integrate the new cads-pems thing." CADS
became the battery Dec 14 (spec `~/workspace/cads-api/SPEC.md`):
eight dimensions, inverse pairs 💉 craving ↔ 😌 satisfaction,
😬 anxiety ↔ 🫠 comfort, 😔 depression ↔ ✨ inspiration,
⏭️ discontent (renamed from skip) ↔ ▶️ contentment. Canonical
api live v2.0.0 Dec 15 emitting `scores` (all eight) + legacy
`CADS`. Dashboard: `_cadpems-live.js` shapes all eight (scores
canonical, CADS/CAD legacy derived, per-dimension latest over
eight, historical positives null = gaps); space renderer (source
of truth) shows 8-up emoji+legend readout, two split panels
(negative/positive, shared growing-then-rolling window), stats
window-scoped. /view exposure unchanged in category: cadpems
entries were already public there; positive scores are the same
public numbers the cads api serves. Code names stay cadpems;
user-facing section is "the battery".

## no kv blob dependency (dec 18, 2026 — architecture sweep 2+3b, oz FIX)

- Routes synthesize their base (`api/dashboard/_base.js`) and fetch/compute
  every section live; `dashboard:data` is a read-only legacy migration
  fallback, `dashboard:fallback` is the ingest-merged last-good cover.
  Wiped/unconfigured/erroring store => live data, never 404/503 on reads.
  `X-Dashboard-Base: synthesized|fallback|legacy-blob` names which.
- `shared` is config: `api/dashboard/shared.json` (ships in the api deploy
  set, survives a wiped store). Ingest `{shared: [...]}` writes a
  `dashboard:shared` override row; `{shared: null}` clears it to config.
  Precedence: stored override > config > fallback blob.
- Ingest merges per-section over the fallback; partial payloads are the
  norm. It never rewrites `dashboard:data`. Baked count text is scrubbed
  on ingest and on load: counts are client-side from
  `soberStart`/`nicotineStart` only, and view-data now picks those fields.
- `dashboard_sync.py` data push is decoupled from the space export: it
  builds the fallback directly from the tasks api + cads api + shared
  config, omitting (and logging) any source that fails. The space export
  feeds shell sync only. The space is a daily snapshot surface; the
  dashboard is not downstream of it anymore.
- `data-seed.json` scrubbed to shape-only (start dates, empty sections):
  the dec 5 baked counts/weather fossil is gone. It is not deployed and
  not a data source; `_base.js` synthesizeBase() is the real seed.
