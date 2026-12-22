# library acquisition — collector sources, permissions, posture

status: research + spec draft, 2026-12-21. docs only. no scraping,
no downloads, no permission emails sent, no collector authorized by
this document. oz chose research first.

companion: `library-expansion.md` owns identity, metadata,
provenance/rights ledger, ingestion pipeline, storage/egress,
search/urls/shelves, takedown, doctor. `player-engines.md` owns
playable formats. this document extends those with the acquisition
half oz named: a library builder that goes out, gets files from
archives, and builds a comprehensive collection. not a deploy
script, not a crawler with a trenchcoat.

## 1. decision summary

- comprehensive collection ≠ hosted collection. collector builds a
  private comprehensive pool with full provenance; public hosted
  subset is whatever rights basis + oz posture allows per item.
  metadata-only + link-out and user-supplied remain first-class.
- only mod archive gives an explicit redistribution grant among
  sources checked, narrow: original, unmodified, unbundled.
  bundled-app hosting is outside it. pd/cc deed-filtered modules
  are the clean hosted pool. everything else: permission, posture
  decision, or link-out.
- bulk artifact/api before crawling, always. complete zips,
  torrents, rsync mirrors, keyed apis. per-file web crawling is
  last resort, rate-limited, robots/terms-bound, and forbidden
  where robots/terms say no.
- robots is a hard input, not a suggestion to route around.
  joshw nsf/gbs/kss/hes/spc hosts: `Disallow: /` live-verified
  2026-12-21. mod archive: download/data/search disallowed for
  `*`, ai crawlers disallowed `/`. automated access there means
  api key / maintainer permission, not cleverness.
- silence transfers no rights. modland, vgmrips, sms power, asma,
  project ay, joshw, zophar, amp, modules.pl: no general rehost
  grant found. snesmusic and hvsc explicitly restrictive.
  archive.org item presence is not a license; item-declared
  license is, if trusted.
- permission asks are part of the system, tracked like code:
  who, when, scope asked, scope granted, evidence, expiry/review.
  no ask sent without oz approving exact text and recipient.
- collector is resumable by hash/id, keeps partial progress,
  quarantines everything, publishes nothing by itself. rights
  gate from `library-expansion.md` §7 decides visibility.

## 2. source register

checked 2026-12-21 against primary pages where accessible.
counts primary-stated only, recheck live before ingest. rights
labels: **grant**, **silence**, **restrictive**, **per-item**.
acquisition verdict: **bulk**, **api**, **permission-first**,
**manual/link-out**, **gap-fill**.

### 2.1 modules

| source | formats / scale | bulk / api / limits | rights | metadata | verdict |
|---|---|---|---|---|---|
| the mod archive | mod/xm/s3m/it etc; no current total on primary page found, 2007 snapshot 120,000 | xml api, key by application review, per-case revocable terms, usually ≤200,000 req/month, download quota 20,000/day/ip, mass download via bittorrent https://modarchive.org/index.php?xml-api ; robots disallow download/data/search + ai `/` https://modarchive.org/robots.txt | **grant, narrow.** upload terms §1.2 redistribute original/unmodified/unbundled https://modarchive.org/index.php?terms-upload ; licensing faq: bundled app/game no, deed or artist permission, archive cannot grant for artists https://modarchive.org/index.php?faq-licensing ; §4.1 pd assumption for non-creator uploads is assumption, not proof | api level 3 filename/title/id/genre/artist/guessed-artist/md5, format/size/channels filters, merged-duplicate redirect https://modarchive.org/index.php?xml-api-usage-level3 ; no duration/loop | **api, permission-first.** apply for key stating trackist use; host pd/cc deed-filtered only |
| modland | 517,920 modules, 410 formats live welcome file https://modland.com/readme_welcome.txt | ftp/http/https + mirrors; rsync public mirror by contacting admins@modland.com https://modland.com/mirrors.txt ; no api/robots/rate stated; daily changelogs | **silence.** welcome invites download, no redistribution grant; exotica footer copyright original authors; removal policy deletes leaked/exclusive/commercial on holder request https://modland.com/pub/documents/module_removal_policy.txt | path format/author/filename; exotica search filename/author/format/collections/size/instruments; no license/duration/hash | **permission-first.** ask admins before mass ingest/rsync; discovery/provenance cross-check meanwhile |
| scene.org | music tree inside 2.9t archive; modules in release zips | mirrors welcomed/encouraged, rsync partial fine, suggested ≤1×/day, public api https://files.scene.org/faq/ https://files.scene.org/api/ | **mirroring grant, reuse restrictive.** distribution rights only, not all pd, contact authors for use | filename/path/size/mirrors; provenance in path/results.txt/readmes | **bulk.** rsync music subset for provenance/original releases; author permission for hosted reuse |
| amp | 178,294 modules, 19,116 composers, database stats on site http://amp.dascene.net/home.php | no api/bulk found; per-module web download; upload requires clear authorship | **silence**, dated restrictive hotlinking in archived faq, verify live with staff | module/composer/format/size/infos, composer pages, long+short variants deliberate | **permission-first.** attribution/variant authority; ask staff before automated fetch |
| aminet | mods/ tree, .lha packages, no primary module count verified | ftp/http mirrors | **per-package.** freely distributable site; no cover mods/copyrighted samples; each .readme carries terms https://wiki.aminet.net/Uploading_instructions | .readme fields + category path | **bulk, per-item gate.** mirror subset, parse readme terms per package |
| modules.pl | curated polish community, ~8,000 modules in 2016 third-party note, recheck | web catalogue; api exists per bassoon tracker integration, terms not found | **silence** | genre/rating/score/artist, samples/instruments | **gap-fill.** ask before api bulk use |

### 2.2 game music

| source | formats / scale | bulk / api / robots | rights | metadata | verdict |
|---|---|---|---|---|---|
| snesmusic | spc/rsn, 1,519 sets, 2,631 games, 3,255 composers http://snesmusic.org/v2/ | whole-archive torrent stale to 2016-03-21, also mirrored archive.org https://archive.org/details/SNESmusic-03-21-2016 ; per-set rsn; no api | **restrictive.** copyrighted, educational/personal non-profit, fair-use preservation, further use may need holder approval | id666/xid6, profile tracklists/lengths, composer/dumper/tagger | **permission-first / manual.** curated sets, bulk only with permission; torrent seeding is redistribution |
| portable music history (pmh) | gbs/gg etc, fully timed, tagged when possible http://snesmusic.org/pmh/ | per-set downloads, no bulk/api found | **silence** on page checked; do not import snesmusic disclaimer by assumption | ripper/timer/tagger, version, track count, m3u discipline | **permission-first.** best gbs metadata; ask knurek/datschge route |
| zophar's domain | spc/nsf/gbs/gym etc breadth | per-game pages, no bulk/api/rate found | **silence** re music redistribution | variable, duplicates, often outdated vs joshw | **gap-fill.** discovery/link-out, not canonical ingest |
| vgmrips | vgm/vgz, 4,536 packs / 75,418 songs front-page stats in prior pass, recheck | per-pack zip, per-track vgz/ogg; bot check blocked text fetch, treat automated access as opposed; no api | **silence** | gd3 en+jp, pack txt readme/version history, high quality | **permission-first.** ask forum/admins for bulk mirror/api; no crawler against bot wall |
| sms power | sms/gg/sg vgm | per-pack zip, no bulk/api found | **silence**; pack standards govern quality https://www.smspower.org/Music/Help-VGMPackStandards | gd3 + pack txt/m3u, length+loop, ripped-by, version | **permission-first.** sega 8-bit canonical; ask maxim/site route |
| hvsc | sid, #85 surpassed 61,000, recheck | full archive + update packs + individual files | **restrictive.** all copyrighted, private enjoyment, crew cannot grant licences, youtube/commercial/cc needs permission https://www.hvsc.de/info | psid/rsid header, Songlengths.md5 whole-file md5, STIL.txt path-keyed | **bulk private, hosted by posture only.** ingest complete archive + sidecars day one |
| asma | sap, over 6,000 songs, zip version dated homepage https://asma.atari.org/ | complete zip + individual + browser player; github excludes music | **silence.** "free project" ≠ music license | sap header author/name/date/songs/defsong, per-subsong time/loop | **bulk private.** one zip, polite, version-pinned |
| project ay | ay zx/cpc, frozen, site last updated 2008 https://worldofspectrum.net/projectay/ | complete zip + update zip + individual ftp; filenames change between updates, full collection advised https://worldofspectrum.org/projectay/gdmusic.htm | **silence.** reference/entertainment/posterity purpose, not license | ay header author/misc, song count, per-song title/length/fade | **bulk private.** one zip, hash-pinned, no updates expected |
| joshw | nsf/gbs/kss/hes/spc/s98 etc per-system hosts | per-game .7z; **robots `Disallow: /` live-verified** nsf/gbs/kss/hes/spc 2026-12-21; no api, no terms/contact on roots | **silence** | filename title(date)(developer)(publisher)[system], m3u sidecars | **manual/link-out until permission.** canonical quality, zero crawling |
| archive.org collections | anything uploaded, incl. snesmusic torrent snapshot, module/game collections | advancedsearch/metadata/download apis, no key for reads https://archive.org/developers/internetarchive/python-lib.html ; bulk scrape api for harvest; rate: delays, honor 429/retry-after, descriptive user-agent | **per-item.** terms: scholarship/research, noninfringing/fair use; cc/other declared license usable if declarer trusted https://blog.archive.org/2014/12/30/update-to-terms-of-use/ | item metadata licenseurl/creator/collection, file lists with hashes | **api, per-item gate.** discovery + pd/cc items; presence ≠ permission |

format archives without a canonical source above: nsf/nsfe
(disch nsfe archive legacy), kss/hes (joshw canonical, kaminarimon
hes legacy liveness unverified), s98/gym/mdx (joshw/hoot/legacy
bundles). rule stands: engine + payload recipe + golden corpus
before acquisition, sidecars (m3u/stil/songlengths/readme) are
part of the artifact.

## 3. collector design

core/adapter boundary, same as everywhere: core owns scheduling,
rate budgets, quarantine, hashing, dedupe, provenance/rights
ledger, publication gate. source adapters translate one archive's
discovery/fetch into occurrences + quarantined bytes. no site
internals leak into core; second source is a new adapter only.

```
source adapter ──discover──▶ occurrence queue ──fetch──▶ quarantine
      │                                                    │
      └─ terms/robots/quotas snapshot              hash/dedupe/parse
                                                           │
                              provenance + rights ledger ◀─┘
                                                           │
                                              publish gate (visibility)
```

### 3.1 source adapter contract

```ts
interface SourceAdapter {
  id: string;                       // 'modarchive' | 'asma' | ...
  terms(): Promise<TermsSnapshot>;  // url, retrieved_at, verbatim
                                    // excerpts, robots, quotas,
                                    // permission state
  discover(cursor): AsyncIterable<Occurrence>; // resumable
  fetch(occ): Promise<QuarantinedBlob>;        // streamed, capped
}
```

- discovery emits occurrences only: source, url/path/member,
  filename, size/etag/last-modified as served, source-native id,
  raw metadata. bytes come later, budgeted separately.
- cursor persisted per source; discovery windows derive from
  state (last-seen id/date/changelog), never hardcoded ranges.
  long nothing-new streak = check feed can still move.
- fetch streams to quarantine with mid-stream byte cap, honest
  user-agent with contact url, conditional re-fetch
  etag/last-modified, honor cache-control/retry-after/429.
- bulk artifacts preferred in order: complete archive/torrent/
  rsync → keyed api → sitemap/index pages → per-file fetch.
  adapter declares which rung it uses and why.

### 3.2 rate limiting and politeness

- per-host token bucket + concurrency cap, stricter of source
  terms, robots crawl-delay, quota, and our defaults
  (starting point from expansion spec: concurrency 2,
  sustained 1 req/s burst 5).
- quota accounting persisted: mod archive api requests/month,
  downloads/day/ip tracked locally, hard stop before limit,
  never rotate ips/keys to evade.
- backoff with jitter on 429/5xx, circuit breaker per host,
  dead-letter reviewed by human. bot-wall/captcha = stop and
  ask permission, never solve around it.
- mirror preference: use mirrors/rsync/torrent where offered,
  seed back where redistribution terms allow and oz posture
  agrees. seeding is redistribution, ledger records it.
- fetch windows: off-peak for bulk where source is small/
  volunteer-run. volunteer archives are people, not cdns.

### 3.3 quarantine, validate, hash, dedupe

per `library-expansion.md` §9, acquisition adds:

- archive members become occurrences with `unpacked_from`
  provenance; set/container identity preserved (rsn set → spc
  tracks, pack zip → vgm tracks, hvsc release → sid tree).
  flattening away container identity is the nov 28 mistake,
  not repeated.
- sidecars fetched/hashed/provenanced with their tracks:
  m3u, stil, songlengths, pack readme, .readme, results.txt.
- exact sha256 dedupe total; payload recipe dedupe per format;
  variant clustering proposed, not asserted, until precision
  measured. cross-archive duplicates keep best-metadata variant,
  losers as aliases with occurrences intact.
- poison files quarantine with reason, no retry loop, parser
  sandbox caps. driver formats are programs.

### 3.4 resumable partial progress

- per item per stage persisted before next item; batch manifest
  `(source, occurrence, stage, status, output_ref, error_class)`.
- idempotency key `sha256(stage ‖ input_ids ‖ adapter_version ‖
  config_hash)`; re-running a source costs mostly 304s and
  hash hits. killing collector mid-batch loses zero completed
  items; failure costs the slice, never the run.
- leases + fencing tokens; stale worker writes rejected.
- update cadence per source recorded: hvsc releases, asma zip
  versions, modland daily changelogs, scene.org rsync daily,
  mod archive api delta by id, frozen archives hash-pinned once.

### 3.5 provenance and rights ledger

append-only, hash-chained, per expansion §7. acquisition events:
`discovered, fetched, unpacked_from, terms_snapshot,
permission_asked, permission_granted, permission_denied,
quota_exhausted, source_removed`. rights basis/scope per item,
visibility derived, never hand-set.

private comprehensive vs public hosted:

| tier | contents | serving |
|---|---|---|
| private pool | everything lawfully acquired into quarantine, unknown basis included | operator only, no public route |
| metadata public | title/composer/release/duration/provenance labels, link-out to source | public pages, og, search |
| preview/play public | items oz posture allows streaming, short cache, no download | player only |
| hosted public | pd/cc/licensed/permissioned, deed recorded | play + download, immutable cache |
| tombstoned | takedown/blocklist | 410, placeholder, re-ingest blocked |

unknown basis defaults to oz posture decision (§6). ingest
freely into private pool where acquisition itself is lawful and
terms-respecting; publish only through gate.

### 3.6 storage and egress

formulas and scenarios in expansion §10 stand. acquisition
adds: source-side egress is someone else's bill. bulk artifact
once + deltas beats per-file crawling on both politeness and
bytes. private pool storage sized before v1 source order runs:
modland-scale module pool and hvsc/snesmusic complete archives
are tens of gb class, object storage/dedicated volume behind
storage adapter, never client catalog download, never polling
a big json.

## 4. permission workflow

tracked in ledger, drafts prepared, nothing sent without oz
approving exact recipient + text. each ask records: source,
contact route, scope asked (discovery/fetch/bulk mirror/hosted
play/download/metadata reuse), rate proposed, attribution/link-
back offered, takedown contact offered, response, scope granted,
expiry/review date.

priority asks:

1. **mod archive api key** — application stating trackist,
   noncommercial, api level 3, quota respect, pd/cc hosting
   pool, attribution, takedown path.
2. **modland admins** (admins@modland.com / discord) — rsync
   mirror or bulk fetch permission, rate, hosted posture
   (metadata/link-out vs play), removal-policy alignment.
3. **joshw** — contact route itself is research: hcs64 forum
   thread is known gathering point. ask bulk/manual mirror
   permission for nsf/gbs/kss/hes/spc, robots exception or
   archive artifact, rate, attribution.
4. **vgmrips + sms power** — bulk pack access/api/mirror,
   bot-wall exception for identified collector, attribution.
5. **snesmusic / pmh** (datschge/knurek route) — set bulk
   access, current torrent/artifact, hosted posture.
6. **amp staff** — automated fetch/hotlink clarification,
   attribution/variant data reuse.
7. **asma / project ay / hvsc** — complete-archive use is
   already offered; ask only if hosted posture exceeds private
   pool, hvsc crew cannot grant music licences regardless.

draft template, per source customized, oz approves before send:

> subject: trackist library collector — bulk access permission?
>
> hi, i'm oz, building trackist, a noncommercial browser
> tracker/player. i'd like to include [source] in its library
> index: [scope: metadata + link-out / hosted play / download],
> acquired via [bulk artifact/api/rsync] at [rate], identified
> user-agent with contact, attribution + link back per item,
> takedown contact [ ], removal honored within 24h.
> is that acceptable, and are there terms/rate limits you'd
> prefer? happy to mirror/seed/contribute metadata corrections.

## 5. v1 source order and decision gates

by playable format + rights cleanliness + bulk availability:

1. **mod archive pd/cc** — api key gate. first hosted pool.
2. **asma + project ay complete zips** — bulk private, sap/ay
   engines gate publication.
3. **hvsc complete + songlengths/stil** — bulk private, sid
   engine + posture gate.
4. **scene.org music rsync subset** — provenance/original
   releases, author permission for hosted.
5. **snesmusic curated sets** — spc already playable; per-set
   manual/permission, set identity preserved, current library
   258-track gap explained against source sets.
6. **modland** — after admins answer; discovery cross-check
   before that, no mass fetch.
7. **vgmrips / sms power** — after permission; vgm engine
   chip allowlist gate.
8. **pmh gbs, joshw nsf/kss/hes** — after permission/manual
   route; engines + m3u sidecars gate.
9. **amp, aminet, modules.pl, zophar, archive.org pd/cc** —
   fill/attribution/per-item as formats demand.

gates, in order: terms snapshot recorded → permission state
known → engine playable → payload recipe + golden corpus →
collector adapter tests (resume, quota, robots, poison) →
private pool ingest → rights gate → preview publish → oz
eyeball → prod channel promotion with token observed.

## 6. open questions for oz

1. unknown-basis posture: metadata-only, preview-play,
   play-only no download, or hosted? proposal: metadata +
   preview-play, no download, short cache.
2. private comprehensive pool: build it at all, size target
   10k/100k/1m tracks, storage budget?
3. permission asks: approve list + draft template, who sends,
   from what identity/address?
4. download feature for hosted pool, or player-only forever?
5. seeding torrents / running public mirrors back: yes/no
   per source, bandwidth budget?
6. takedown contact/agent identity, dmca registration posture.
7. format priority after spc: vgm breadth vs nsf/gbs narrow,
   sets acquisition order §5.7–5.8.
8. archive.org pd/cc sweep: worth adapter v1, or gap-fill only?
9. live-browser verification owed: hvsc downloads/info,
   vgmrips about/rules, amp live faq/hotlink rule, modules.pl
   api terms, joshw contact route.

## 7. acceptance sketch

- re-running any source changes nothing, costs mostly 304s/
  hash hits, quota counters prove politeness.
- killing collector mid-batch, resuming, loses zero items.
- robots/terms snapshot diff blocks adapter until human review.
- rsn set ingests as set → tracks, identity/order preserved,
  263-set source reconciles against legacy 258-track bundle.
- unknown-basis item is private/metadata-only until posture
  or permission event changes visibility, ledger explains why.
- takedown disables play/download/search/og, blocks re-ingest
  by hash+payload, reverses on counter-notice.
- every hosted item answers: acquired from whom, under what
  terms/permission, asserted by whom, takedown route.
