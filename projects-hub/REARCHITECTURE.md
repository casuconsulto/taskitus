# hub rearchitecture — showcase, not launcher

status: spec + preview build, dec 19, 2026. discussion settled in
main chat dec 19 15:20–15:25 cst, oz said do. **preview only**:
hub.preview.casuconsulto.click via the driver preview channel.
canonical untouched — no service-channel deploy, no switch flip;
both remain oz's call. deploy route is the driver process
(deploy-budget/docs/driver.md), no vercel anywhere in this.

## problem (oz)

sheer count, no hierarchy. 38 cards all the same size though the
cards are not the same weight, and finding a specific one means
scrolling a long undifferentiated grid. the foremost things —
most proud of, most likely to be used — should read first; the
rest should be present without devouring the screen. the hub is
a showcase, not a launcher (oz, confirmed).

## shape

### featured five, big

manual list, oz's: **trackist, gigglebitch, kinesys,
etymography (wordspace), sigsegv.** rendered big at the top in
that order, full summary/details/links/tags. featured cards
appear once — they are not repeated in their sections.

gigglebitch means the image glitch compositor only. the discord
bot / moderation / admin surface that accreted into it is a
separate problem (extraction is its own later thing); hub copy
must not label gigglebitch as agent infra or discord. current
registry copy already complies — verified dec 19, no copy change.

sigsegv has no registry card yet (repo + preview host exist,
canonical reserved, no dns). the preview carries its card record
in the layout data (`extraCards`); the canonical home is a
registry record, written when oz flips — preview data does not
write to the prod registry.

### sections, compact, paged

seven sections, oz-approved:

1. music / audio
2. image / video / glitch
3. writing / words
4. games / toys
5. systems / infra / agents
6. daily / recovery / utility
7. archive / experiments

each section shows **2 compact cards** at a time with a pager:
prev/next buttons, a count in the form `3–4 of 9`, and a
show-all toggle that expands the section to every card (and
collapses back). pager buttons are real `<button>`s — keyboard
focus/activation free, 44px targets, count is aria-live,
prev/next disable at the ends. compact cards carry badge, title,
summary, filed-under, links, tags; details stay in the dom
(search text already indexes them) but off the compact face.

### search/filter bypasses flat

typing in search or picking a category chip suspends the
hierarchy: pagers and section chrome step aside, every matching
card (featured included) shows flat, count line reports matches
as today. clearing search/filter restores section paging exactly
where it was. chips keep filtering on the existing category
vocabulary (systems/music/games/builds/service/writing) — section
labels are presentation hierarchy, categories are the filter
vocabulary; aligning the two vocabularies is a canonical
decision, flagged for oz's eyeball, not smuggled into preview.

### weight is explicit data

every card carries a weight tier in the layout data:
`featured` (the five, manual), `standard`, `archive`.
archive-weight cards render quieter — dashed border, an
"archive" text label, no shadow — never by color alone
(protanomaly: shape/label/pattern alongside, always). section
identity is heading text, pager state is count text + aria,
weight is label + border style. nothing in the new layout is
depicted by color alone.

### static fallback, enhancement only

all 39 cards are in the dom in the served html. with javascript
off, everything shows: featured five, then every section in full
(the pager script is the only thing that ever hides a card, same
contract as the github pager). themes and the pet are untouched:
shell, theme boot, selector easter egg, pet script all as-is;
new css uses theme tokens only. no new settings surface, so the
expandable-settings pattern has nothing to apply to here.

### data

`api/_hub-layout.json` is the assignment: featured order, section
order, per-card section + weight, and `extraCards` (sigsegv).
it lives in `api/` so it travels with the renderer in every sync
set. the renderer merges layout over registry data and validates:
every registry project assigned exactly once, every layout id
resolvable. an unassigned project (new registry card, layout not
updated) renders in archive/experiments with a `data-unfiled`
marker — never dropped silently. injected `HUB_DATA` is emitted
in layout/dom order because the shell titlebar script maps
cards to projects by position.

canonical migration path, when oz flips: sigsegv record into the
registry, layout assignment into registry records (section +
weight fields) or stays renderer data — his call then; service
channel deploy ships renderer + css; switch flip is his.

## assignment (dec 19, 39 cards = 38 registry + sigsegv)

reconciled: live html 38 articles = hub.json 38 projects =
registry 38 (registry-preview 37, missing tacitus — preview
build renders from prod registry data as it already does).
no card dropped; featured five counted once.

| section | cards (in order) | weight |
|---|---|---|
| featured | trackist, gigglebitch, kinesys, wordspace, sigsegv | featured |
| music / audio (7) | laplaya, lyrics-database, suno-explorer, barback, ipa-playground, audio-ransom-note, watch-dogs-2-radio | standard |
| image / video / glitch (3) | ozmos-343, plates-viewer, rng | standard |
| writing / words (5) | essays-viewer, journal-viewer, living-wiki-explorer, blog, tacitus | standard |
| games / toys (4) | cybergnosis, casuconsulto-game, recomp-vault, aohell | standard |
| systems / infra / agents (6) | orchestration-system, muse-dash, hardchats, docs-manual, markus-mirror, discourse | standard |
| daily / recovery / utility (4) | cad-pems-tracker, socials, totp-vault, iop-open-mic | standard |
| archive / experiments (5) | yung-innanet-archive, half-duplex, paradox-engine, email-without-a-phone, wrench-mask | archive |

judgment calls, oz's eyeball owed: orchestration-system leaves
the single featured slot for systems (still first there);
yung-innanet-archive sits in archive, not music (it is the
archive section's anchor); half-duplex/paradox-engine sit in
archive as not-yet-built rather than games; rng in image/video/
glitch as a generative visual toy; aohell in games/toys;
discourse in systems; tacitus's corner in writing.

## proof owed

- test suites green (render + sections jsdom: pager hides to 2,
  prev/next/count/show-all, flat bypass on search + chip,
  restore on clear, all cards in dom).
- driver preview deploy, token observed live at hub.preview.
- curl: preview 200, 39 articles, featured five present.
- browser: desktop + phone width, pager + search exercised.
- label: preview-proven only. canonical unchanged (curl before/
  after article count + count line). owed: oz eyeball.
