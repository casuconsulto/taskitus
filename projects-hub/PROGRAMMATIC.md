# the programmatic hub — design

status: runtime-rendered from registry, dec 13 17:12 cst (oz:
"make hub runtime-rendered from registry"; switch stays dev,
flip is his call). /, /hub.json, /hub.txt render per request:
ssr router runtime paths (deploy-budget ssr-projects.json) fetch
api/hub-runtime on the vercel shell, dev mode reads
registry-preview, prod reads registry, badge only in dev,
x-hub-runtime header names the data source (registry|memory|
snapshot). registry down fails open: warm last-good, then
bundled api/_hub-snapshot.json, then router falls back to the
static preview/bundle surface — never blank. hub.preview
direct remains the deploy-time snapshot (static preview host);
canonical dev + prod are runtime. deploy-time render now only
refreshes the snapshot/shell.
earlier: programmatic render live on preview, dec 13, 2026 (oz:
"programmatic cutover at hub.preview.casuconsulto.click"; canonical
flip is his later call, prod untouched). seed brought current
(36 projects), github override table seeded from the dec 11 hand
rows (description/language only — order is last activity, most
recent push first, oz dec 13, paged 5 per page with pager
controls). `render-hub.js` is the manifest build step: every
driver deploy re-renders index.html from the seed + live repo
list, writes hub.json/hub.txt twins; render is idempotent and
the committed index.html is the last-good snapshot. registry service live dec 13, 2026 (oz: "let's make a registry
service", plus paging/easter-egg fixes same hour): site-wide,
api.casuconsulto.click/registry (preview twin /registry-preview),
stdlib python + sqlite on ec2, discourse-shaped api-path
exception. seeded from registry-seed.json on first boot only
(36 projects, 17 github overrides); writes bearer-gated +
schema-validated, counts computed, github rows computed
server-side with 15min cache + last-good snapshot, hub-cards
fragment at /registry/fragments/hub-cards.html (+ /v1/ alias).
the hub consumes GET /registry/hub.json at render time with
registry-snapshot.json last-good fallback, then seed. repo
ozmos343/registry-api, suite 14/14, both instances
driver-deployed token-verified. ssr-kit contract honored
(full html, alternate links, swr cache, escape everything),
not forked. owed: docs chapter, per-project write tokens +
self-published fragments, canonical flip (oz's call).
original dec 11 state: seed extracted, preview renderer at
/api/hub-preview, structural parity verified.
registry scope settled dec 11 (oz): site-wide, not hub-local.
this file is the draft source for the hub chapter of the operators
manual (docs.casuconsulto.click/projects/hub/); when the manual
chapter lands, it links here rather than forking the text.

## why

the hub page carries its content twice, hand-edited: the `HUB_DATA`
store in the inline script and the pre-rendered html that mirrors
it. every new project or repo means editing both copies, bumping
three hardcoded counts, and redeploying.

evidence, dec 2026: the dec 10 parity fix (14 card repo links, 3 new
cards, 10 github rows) was stale within a day — 7 new repos and the
docs site landed dec 11, none of them on the hub. the hand-edited
model cannot survive the deploy pace, and the two-copy sync is where
the markup bugs breed (dec 11: rows nested inside tcpbot's row,
cards nested inside muse-dash, an empty-state wrapper lost — all
from hand edits to baked html).

standing rule (oz, dec 11, 2026): programmatic-first is the
practice. content is populated programmatically from a registry /
database / api and rendered on demand, presenting as static
endpoints where the no-js rule applies. static redeployment happens
only when absolutely necessary, and even then it is treated with
suspicion: name why the programmatic route doesn't work, and what
would remove the exception. granular commits and proper
documentation are the other two legs of the same rule.

## shape

the registry is **site-wide, not the hub's** (oz, dec 11, 2026).
any property on the site can pull content and components from any
other project through it. that is the point of the ssr path:
embedding another project's component becomes a backend
structuring choice, not a new integration layer built per pair of
projects. the hub is the first consumer, not the owner — its cards
are one view over registry data every other property can also read.

```
                 ┌─> hub renderer ────────> /  html + json/txt twins
registry ────────┼─> docs chapter ────────> /projects/<id>/
(site-wide)      ├─> any property's ssr ──> embedded cards/fragments
github api ──────┘        │
                          └──> last-good snapshot per consumer
```

### registry

a shared service (api.casuconsulto.click is the natural home — the
api root already exists) holding one record per project, plus
categories, stats, and `now` rows. the project record carries the
editorial fields cards need:

```json
{
  "id": "laplaya",
  "title": "la.playa",
  "categories": ["music"],
  "status": "Live — open it and use it",
  "tone": "green",
  "summary": "...",
  "details": ["...", "..."],
  "tags": ["live app", "1,460 tracks"],
  "link":  { "label": "Open la.playa", "url": "https://tunes.casuconsulto.click" },
  "repo":  { "label": "Source on GitHub", "url": "https://github.com/ozmos343/player" },
  "featured": false,
  "sort": 28,
  "visible": true
}
```

plus `categories`, `stats`, and `now` (the "right now" rows) as
registry records of their own. `registry-seed.json` is the current
hub page lifted verbatim (31 projects, 21 with repo links) — the
seed, whatever home the registry lands in.

record-shape refinements the parity diff forced (dec 11): a project
with more than two destinations carries an explicit `links` array
instead of link+repo (yung innanet archive: archive.org, youtube,
github); a project may carry a `searchText` override preserving
hand-tuned search keywords (10 cards do — trackist's xrns/mod/xm/s3m
being the load-bearing example); `now` records may carry `html`
(rich text) and `mirror` (second-reading line). all three are
editorial data that lived only in baked html; in the registry they
are visible and editable.

adding a project = adding a record. no git commit, no deploy, no
count bump: counts are computed. and the record is immediately
available to every property, not just the hub: the docs manual's
project chapters, a "related projects" strip on any subdomain, a
card embedded in an essay — all read the same registry.

**write model**: a project writes its own records and reads
everyone's. that boundary is what keeps a shared registry from
becoming a junk drawer: schema is governed centrally (record shape,
component contract), content is owned per project. component
fragments are the same idea one level up — a project publishes a
server-rendered fragment (card, player strip, stat block) under
its own namespace, other properties embed it at render time, and
the fragment's markup is the contract. its css/js travel the way
themes and fonts already do: shared, versioned, no per-integration
layer. always-fresh vs pinned is the themes-endpoint question
again; the answer there (fresh, ci-gated, versioned urls as the
escape hatch) is the precedent.

### renderer

a serverless function renders the page per request from registry +
computed data, presenting as a static page: real url, readable with
javascript off (the dec 10 refinement — dynamic content presenting
as static endpoints). json and txt twins like the docs site, so
dumb clients and other projects can consume the same data.

it should consume ssr-kit, the existing ssr core, rather than grow
a second renderer. the docs site already proves the pattern
(server-rendered, dumb-client friendly, twins). coordination, not
forking: route registration, where the registry table lives, and
write auth are ssr-kit's contract to define.

edge cache with a short ttl + stale-while-revalidate: fast for
visitors, registry edits visible within the ttl, database not
hammered.

### github section, computed

not registry data — derived at request time (cached):

```
public repos (github api)
  minus repos linked from cards (registry repo fields)
  minus exclusions (ozmos-343 superseded by 343-engine;
                    ozmos343 is the profile readme, not a project)
  = github section rows
```

private repos never appear — the api listing is public-only, which
dec 11 proved matters (6 of 7 new repos were private). a new public
repo shows up on its own. name, language, and description come from
the api; an optional registry override table covers empty or wrong
descriptions without hand-editing rows.

the preview diff (dec 11) priced the overrides exactly: computed
rows match the hand-maintained set 17/17 with correct urls, but
9 repos have no github description at all, the rest differ in
casing/punctuation from the hand copy, 2 language labels disagree
with github's primaryLanguage (taskitus javascript vs html, themes
python vs css), and newest-push-first ordering pins taskitus to the
top forever since everything lands there. cutover therefore wants
the override table to carry description, language, and a sort
weight per repo — seeded from today's hand rows, so nothing oz
wrote is lost, and new repos still appear on their own with api
values until overridden.

### counts, stats, meta

computed from the registry and the repo list. the `__PROJECTS__`
placeholder becomes the real number at render time everywhere —
stats row, meta/og/twitter descriptions, count line. the 27→30→31
hand-edits stop existing.

### what stays static

assets (fonts, css, js, og-image) as files; the page shell (hero,
toolbar, filter chips) in the template. `HUB_DATA` and the
pre-rendered html both go away. the flip-card second reading reads
the same data the renderer embedded (or the json twin). the
theme/palette/font selector stays an easter egg behind the
mini-glitch, per the standing rule — the renderer changes nothing
about the hub's face.

### failure mode

server-rendered fails when the data source is down; committed files
don't. that tradeoff was named dec 10 and it's still real — and a
site-wide registry widens it: registry down means every embedding
property degrades at once, not just the hub. mitigation, per
consumer: on registry/api error the renderer serves its last-good
rendered snapshot, refreshed on each successful render, and edge
cache with stale-while-revalidate absorbs short outages before
anyone sees them. a registry outage degrades every property to
yesterday's page, not a blank one. snapshots are generated, never
hand-edited — caches with a file's manners, not second sources of
truth. shared dependency, shared blast radius, per-consumer
shock absorbers: that is the honest price of any-project-pulls-
from-any-project, and it is worth paying only because the
snapshots make the failure boring.

## migration

1. seed the registry from `registry-seed.json`. (done: extraction
   script + validated seed, dec 11.)
2. renderer behind a preview path, rendering from the seed.
3. diff preview against the live page — structural (cards, rows,
   counts, links) and visual (browser check). the hand-updated
   page is the diff target; parity is the bar.
4. cut over `/` to the renderer; json/txt twins live.
5. delete `HUB_DATA` + pre-rendered html; keep the fallback
   snapshot mechanism.
6. github section switches to computed; verify against the
   hand-maintained rows, then delete those too.

each step is its own granular commit. the renderer ships with its
test suite in the repo (standing rule, dec 11): seed round-trip,
computed-section exclusions, count derivation, fallback-on-error,
twin parity. verification claims cite the suite.

## documentation

this file is the design record. when the renderer lands:
- the operators manual hub chapter (docs.casuconsulto.click/projects/hub/)
  gets the operational version: where the registry lives, how to add
  a project, how the fallback behaves, how to read the twins.
- docstrings on the renderer's public surfaces, in the language's
  convention; non-obvious whys commented (cache ttl, exclusion list,
  snapshot refresh).
- the standing rule itself is recorded in AGENTS.md (dec 11, 2026)
  and belongs in the manual's doctrine chapter when that exists.

## decisions

settled dec 11, 2026 (oz): **the registry is site-wide.** any
property can pull content and components from any other project;
the hub is one consumer, not the owner. that resolves the old
"shared database vs json-in-repo" question in favour of shared —
a json file in the hub repo would make every other property a
guest in the hub's house. a periodic registry export back to git
keeps history without making git the write path.

still open:

1. **who writes entries**: tacitus, on oz's word, straight into the
   registry — vs a small admin surface oz can poke himself — vs
   projects self-registering through the api. recommendation:
   tacitus-writes first (zero new ui, schema stays governed),
   self-registration when a second property actually embeds
   something and the write path becomes the bottleneck.
2. **ssr-kit sequencing**: the registry + fragment embedding is
   exactly the shared backend ssr-kit exists to be. coordinate on
   its contract (route registration, registry table, write auth,
   fragment namespaces) rather than building a hub-local function
   that later has to be un-built. the seed + preview renderer
   (migration steps 1–3) don't block on it, since the preview can
   render from the seed file.
