# library expansion — sources, rights, ingestion

status: research + spec draft, 2026-12-21. docs only. no scraping,
no collection downloads, no ingestion authorized by this document.
companion: `player-engines.md` §8. library expansion happens only
for formats trackist can actually play, provenance and curation
before volume.

## 1. decision summary

- expand in playable-format order, not archive-size order. a format
  joins the library when its engine/adapter, payload recipe, golden
  corpus, and metadata sidecar handling exist.
- provenance is not permission. silence is not a grant. every source
  gets a rights posture recorded from primary terms, verbatim where
  possible, with url and retrieval date.
- only the mod archive gives an explicit redistribution grant among
  sources checked, and it is narrow: original, unmodified, unbundled.
  it does not clearly cover inclusion inside a bundled app/library.
  the clean hosted pool is therefore pd/cc-attributed modules whose
  exact deed permits the intended use, plus own/licensed/permissioned
  material. everything else needs an explicit hosting decision.
- game-music archives checked grant no general rehost license.
  SNESmusic and HVSC are explicitly restrictive. VGMrips, SMS Power,
  ASMA, Project AY, joshw, Zophar, modland are silence on music
  redistribution in pages checked, which transfers no rights.
- bulk artifacts/apis before crawlers. robots/terms/quotas are hard
  inputs. joshw hosts disallow all crawling; mod archive robots
  disallow download/data paths and ai crawlers entirely. automated
  access there needs maintainer permission/api key, not cleverness.
- identity is layered: source occurrence, exact blob, payload,
  variant, work/release, playable track `(blob, subsong)`. public id
  is minted and stable, never the hash.
- ingestion keeps partial progress, resumes by hash/id, quarantines
  untrusted files, publishes library data on its own channel.
  egress and dom scale are design inputs: no polling a big json,
  no client materializing the whole catalog.

## 2. source research — modules

primary sources checked 2026-12-21. counts are primary-stated only;
recheck live at ingest. rights labels: **grant** = explicit
permission, **silence** = no grant found, **restrictive** = explicit
limits. silence never upgrades to grant.

| source | rights posture | bulk / api / limits | metadata | scale |
|---|---|---|---|---|
| the mod archive | **grant, narrow.** upload terms v2.2 §1.2: anyone may download/redistribute provided file stayed "original, unmodified, unbundled" https://modarchive.org/index.php?terms-upload . licensing faq: redistribution yes, inclusion in packed/bundled app/game no; app/game use needs attributed license deed or artist permission; archive cannot grant on artists' behalf https://modarchive.org/index.php?faq-licensing . cc/pd attribution per-module, set once, cannot unset https://modarchive.org/index.php?faq-artist-help . caveat: §4.1 assumes non-creator uploads were pd before upload — an assumption, not proof. general terms: personal use, no commercial purpose, no robot/spider retrieval https://modarchive.org/index.php?terms | xml api, key by application review, per-case revocable terms, usually ≤200,000 requests/month; download quota 20,000/day/ip; mass-downloaders asked to use bittorrent https://modarchive.org/index.php?xml-api . torrents are 2007 snapshot + additions, no annual full snapshot https://modarchive.org/index.php?faq-torrents-current . robots: `*` disallowed download/data/search; ai crawlers disallowed `/` https://modarchive.org/robots.txt | api level 3 search/browse filename/title/id/genre/artist/guessed-artist/md5, filters format/size/channels, merged duplicates return redirect id https://modarchive.org/index.php?xml-api-usage-level3 . no duration/loop field | no current total on primary page found; 2007 snapshot 120,000 modules |
| modland | **silence.** welcome file invites download, no redistribution grant https://modland.com/readme_welcome.txt . exotica search footer: copyright resides with original authors. removal policy: deletes leaked-unreleased, exclusive-distribution, commercial-software modules on formal holder request — commercial/game rips present until complained about https://modland.com/pub/documents/module_removal_policy.txt | ftp/http/https + mirrors; rsync public mirror by contacting admins@modland.com https://modland.com/mirrors.txt . no api, no robots.txt found, no rate limit stated. old 2014 torrent stale. daily changelogs exist | path schema format/author/filename; exotica search filename/author/format/collections/size/instruments. no license/duration/hash field | 517,920 modules, 410 formats, all formats incl. chip/console |
| scene.org | **mirroring grant, reuse restrictive.** mirrors welcomed/encouraged, rsync partial fine; only distribution rights held, not all works pd, contact authors for use https://files.scene.org/faq/ | ftp/http mirrors, rsync suggested ≤1×/day, public api search/resolve/mirrors https://files.scene.org/api/ | filename/path/size/mirrors only; provenance in directory path, results.txt, readmes in zips | music 513g, total 2.9t whole archive; modules inside release zips |
| amp (amiga music preservation) | **silence + dated restrictive hotlinking.** no live grant found; archived faq says direct-linking mods no, verify with staff before relying. upload requires clear authorship http://amp.dascene.net/home.php | no api/bulk found; per-module web download | module/composer/format/size/infos, composer pages, analyzer details. long+short variants collected deliberately | 150,000+ modules (2019) on home page; recheck live |
| aminet | **per-package mixed.** freely distributable software site; do-not-upload includes cover mods/copyrighted samples; each .readme carries terms https://wiki.aminet.net/Uploading_instructions | ftp/http mirrors, mods/ tree, .lha packages need extraction | .readme fields + category path | no primary module count verified |
| modules.pl | **silence**, no terms found | web catalogue, no api/bulk found | samples/instruments per module | small curated; no primary count verified |

module duration/loop: no archive above states it. derive with engine,
store as derived assertion with engine+version. loop point from
pattern flow/order jump, not source fact. approximate duration tools
must be labeled approximate.

## 3. source research — game music

| source | rights posture | bulk / api / robots | metadata / sidecars | scale |
|---|---|---|---|---|
| SNESmusic (spc/rsn) | **restrictive.** files copyrighted by original artists/companies; educational/personal non-profit only, fair-use preservation samples; further use may need holder approval http://snesmusic.org/v2/ | whole-archive torrent but current only to 2016-03-21; per-set rsn (rar renamed); no api found http://www.snesmusic.org/v2/players.php | id666 title/game/artist/seconds-before-fade/fade; xid6 intro/loop/end/fade, loop count, muted voices https://wiki.superfamicom.org/spc-and-rsn-file-format . profile tracklists/lengths | 1,519 spc sets, 2,631 games, 3,255 composers, 329 contributors |
| portable music history (gbs etc.) | **silence** on page checked; do not import SNESmusic disclaimer by assumption http://snesmusic.org/pmh/ | per-set downloads; no bulk/api found | fully timed, tagged when possible; m3u discipline | no total stated |
| zophar's domain | **silence** re music redistribution in pages checked; forum terms cover submissions, not archive files https://www.zophar.net/music/letter/A | per-game pages; no bulk/api/rate statement found | variable; duplicates visible, rips often outdated vs joshw | no archive total found |
| vgmrips (vgm/vgz) | **silence** on copyright/redistribution in pages checked https://vgmrips.net/packs | per-pack zip, per-track vgz/ogg; bot check blocked text fetch — treat automated access as opposed; no api found | gd3 title/game/system/artist en+jp/date/creator/notes https://vgmrips.theclassicgamer.net/GD3_Specification ; pack txt readme, version history https://vgmrips.theclassicgamer.net/Filling_Out_the_Tags_and_Text_File | 4,536 packs, 75,418 songs, 2,799 composers, 207 systems (front-page stats, recheck) |
| sms power (sms/gg/sg vgm) | **silence** re redistribution; pack standards govern quality, not licensing https://www.smspower.org/Music/Help-VGMPackStandards | per-pack zip; no bulk/api found https://www.smspower.org/Music/Index?action=print | gd3 + pack txt/m3u; playlist length+loop, ripped-by, version, help-wanted | no total stated |
| project 2612 (mega drive vgm) | silence; site appears archived | historical bundles circulate, not live-primary verified | pack readme creator/version/lengths/history | do not cite bundle counts |
| hvsc (sid) | **restrictive.** all tunes copyrighted; beyond private enjoyment subject to copyright law; remix tolerance is not a right; youtube/commercial/cc needs permission; crew cannot grant licences https://www.hvsc.de/info | full collection archive + update packs + individual files; verify current filename on official downloads | psid/rsid header title/author/released/songs/default/clock; no durations. `Songlengths.md5` keyed by whole-file md5, per-subsong lengths; `STIL.txt` path-keyed per-subsong info https://www.hvsc.de/faq | #85 surpassed 61,000 sids; recheck live |
| asma (sap) | **silence.** "free project" describes project, not music license https://asma.atari.org/ | complete zip + individual + browser player; website github excludes music files | sap text header author/name/date/songs/defsong, per-subsong `TIME mm:ss.fff [LOOP]` https://asap.sourceforge.net/sap-format.html | over 6,000 songs; zip version dated on homepage |
| project ay (ay) | **silence.** "reference, entertainment and posterity" is purpose, not license https://worldofspectrum.net/projectay/ | complete zip + update zip + individual; frozen archive, filenames change between updates | ay header author/misc, song count, per-song title/length/fade frames | no total stated; last updated 2008 |
| joshw (nsf/gbs/spc/kss/hes) | **silence**, bare directory indexes, no terms/contact on roots | per-game .7z; **robots.txt `Disallow: /` on nsf/gbs/kss/hes/spc hosts verified** — no crawling; bulk needs maintainer permission/manual acquisition. no api | filename provenance title(date)(developer)(publisher)[system]; m3u sidecars in packs | no totals stated; actively maintained |
| kaminarimon (hes) | silence; liveness unverified | per-file presumed | m3u required | legacy; joshw hes canonical |

fetch-limit honesty: hvsc faq and vgmrips about returned
browser/bot blocks to text fetch in one pass; claims above come from
search-indexed primary text plus live pages. live-verify in a real
browser before any ingest decision relies on them.

### metadata sidecars by format

- **vgm/vgz:** header total samples + loop offset/samples at
  44.1khz; gd3 tag. one track per file, sample-accurate loop,
  total = intro + one loop as trimmed. player decides repeat/fade.
- **spc:** one track per file, no subsongs. duration tag-asserted
  (id666/xid6), not structural.
- **nsf:** header song count/start, 32-char title/artist/copyright,
  no per-track titles/durations. nezplug m3u supplies order/names/
  lengths/sfx exclusion. nsfe chunks `auth/tlbl/taut/plst/psfx/time/
  fade` are best metadata but scarce; generate, don't expect.
  https://disch.zophar.net/docs/NSF/nsfespec.txt
- **gbs:** header song count/title/author/copyright; m3u required
  for track names/timing.
- **sid:** header songs/default; durations only via hvsc
  Songlengths.md5 exact-byte md5 match. retagging breaks lookup;
  keep original hash forever.
- **sap:** self-describing header incl. per-subsong time/loop.
- **ay:** self-describing titles/length/fade; frozen-era tagging,
  verify on ingest.
- **kss/hes:** header metadata absent/minimal; m3u is part of the
  artifact, hash and provenance together. without m3u: numbered
  subtunes, unknown lengths.

## 4. recommended source order

by playable format, rights-cleanest and best-provenance first:

1. **modules:** mod archive license-filtered (api key application
   stating trackist use; pd/cc deed-filtered hosting pool; torrent
   for unmodified standalone redistribution, seed back) → modland
   discovery/provenance cross-check, ask admins before mass ingest,
   host only license-established items → scene.org original-release
   provenance, rsync mirror welcomed, author permission for reuse →
   amp attribution/variant authority, ask staff → aminet per-package
   → modules.pl fill only.
2. **vgm:** vgmrips breadth → sms power sega 8-bit canonical →
   project 2612 legacy gaps only.
3. **spc:** SNESmusic curated (per-set or permission for bulk;
   torrent stale) → joshw spc extras with permission → zophar fallback.
4. **nsf:** joshw canonical with permission/manual only → zophar
   fallback. store nsf+m3u, derive nsfe.
5. **gbs:** portable music history timed/tagged → joshw with
   permission → gbs penultimate gaps/homebrew → zophar.
6. **sid:** hvsc only, Songlengths + STIL from day one.
7. **sap:** asma complete zip only.
8. **ay:** project ay complete zip.
9. **kss/hes:** joshw with permission, m3u mandatory → legacy/zophar.

hosting risk summary: bundled-app hosting falls outside mod archive's
grant and outside everyone else's silence. modland/scene.org/game
archives contain commercial/game-rip/cover material removable on
complaint; rehosting inherits exposure plus takedown handling.
sample-level copyright inside modules is untouched by archive terms.
seeding torrents is redistribution. provenance labels do not cure
rights. hosting posture per collection is oz's recorded decision:
hosted play, hosted download, metadata-only + link out,
user-supplied only, or curated licensed subset.

## 5. identity model

core + adapters: core owns identity/provenance/rights/pipeline/
publication/search/shelves/audit. source adapters discover/fetch and
emit occurrences + quarantined bytes. format adapters parse payload
recipe/subsongs/raw tags/normalized assertions. engine adapters play.
storage/publish adapters move blobs and channel artifacts. no format
or source-site internals leak into core.

five layers plus playable track:

| layer | definition | mutability |
|---|---|---|
| source occurrence | one sighting: source, url/path/archive member, filename, time | append-only |
| blob | exact bytes, `sha256:<hex>`, size | immutable, content-addressed |
| payload | canonical musical payload per versioned format recipe, tags/container stripped | immutable per recipe version |
| variant | musical performance cluster: payload + subsong + playback params | curated, revisable |
| work / release | composition and containing game/album/release | curated, revisable |
| track | playable unit `(blob_id, subsong_index)` behind minted stable opaque public id | repointable, audited |

rules:

- public id is not the hash. hashes leak equivalence across
  takedowns, cannot tombstone cleanly, make merge/split url-breaking.
  slug decorative, id identity, ids never reused.
- exact-hash dedupe total: same bytes, one blob, many occurrences.
- payload recipes versioned (`spc@1`): spc registers+ram+dsp minus
  id666/xid6; nsf/gbs/kss/hes code/data+init/play/banks minus
  strings; vgm decompressed stream minus gd3; sid load/init/play+
  data minus strings, psid/rsid flag payload-relevant; modules
  patterns/instruments/samples/order canonical, title/message per
  recipe. recipe change mints new ids + mapping, never redefines.
- payload equality is sameness evidence, not audible-identity proof.
  variant clustering uses payload + metadata + optional render
  fingerprint + human override. fingerprint is assertion with
  engine/version/params/confidence, never identity.
- payload hash internal only, never public url.
- subsong internal 0-based, display 1-based, conversion at adapter
  boundary. preserve raw index + base from source (nsf/gbs/sid
  1-based, nsfe/sap defsong 0-based, m3u hex, stil 1-based) plus
  normalized index, playlist position, is-sfx as separate fields.
  single-song formats emit one subsong row. unknown count →
  quarantine `subsong_unknown`, never guessed. re-parse adds tracks,
  never renumbers; unavoidable renumber redirects old ids.
- sidecars are first-class artifacts: m3u, stil, songlengths,
  readme, pack version, ripper, source url, archive version/date.
  several formats are unplayable-as-library without them.
- expect cross-archive duplicates with different tags/timings.
  dedupe on payload, keep best-metadata variant, losers as aliases.
  amp long/short variants are intentional, not blind-collapse dupes.

## 6. metadata schema

raw never overwritten; normalized is a view over assertions.

raw per occurrence/blob: original filename, archive member path,
source url, http etag/last-modified/content-type as served, fetch
time, source adapter+version, embedded tag dump field → raw bytes +
decoded string + encoding guess + decoder version, adapter raw json
versioned. id666 text/binary ambiguity, shift-jis, latin-1: preserve
bytes, re-decode later without re-fetch.

normalized entities: track, variant, work, release, person, credit
(person × role × target), shelf, source. track/work fields nullable,
null = unknown: title/title_sort/subtitle/language/script,
release/track/disc/year, system/format/channels,
duration/intro/loop/fade/loops_default, credits by role (composer,
arranger, performer, dumper, ripper, tagger — never collapse into
"artist"), tags curated vs freeform, rationale notes.

every normalized value is an assertion `(entity, field, value,
source_kind, source_ref, adapter_or_actor, confidence, asserted_at,
superseded_by)`. precedence: curated > source_curated >
embedded_tag > filename_parse > inferred. losing assertions stay
queryable. correction = new assertion. display strings unicode nfc,
case preserved; search-folded/romanized forms derived separately.
person/release merge by alias with audit, never string equality alone
at ingest: propose, don't assert.

## 7. provenance and rights ledger

append-only hash-chained event ledger; current state is a fold.
event `(id, ts, actor, kind, subject_ids, payload, evidence_refs,
prev_hash)`. silent history edits detectable in doctor.

provenance events: discovered, fetched, submitted, unpacked_from,
parsed, clustered, merged, split, repointed, shelved, published,
unpublished. provenance surfaced as label/filter, never ranking
input. rationale (why shelved/ranked/featured) separate from
provenance, ranking weights rationale + status.

rights events separate axis: perfectly provenanced can still be
unhostable.

- `rights_basis`: own_work | licensed (evidence required) |
  permission (who/when/scope) | public_domain_claim (basis stated) |
  source_terms (verbatim + url + date) | unknown.
- `rights_scope` granular: play | download | metadata_only |
  preview_only | none. play ≠ download, per item not per site.
- `visibility` derived pure function of rights + quality + takedown:
  public | preview | metadata_only | quarantined | tombstoned.
  no hand-set visibility flags.
- unknown basis defaults to deployment posture decision (§13).
  ingest freely into quarantine; publish through the gate.

## 8. takedown workflow

no archive checked publishes a music-specific takedown process;
nearest routes are hvsc crew mail, zophar webmaster, sms/vgmrips
forums, asma mail/wiki. trackist needs its own path regardless.
u.s. §512 framing, not legal advice:
https://www.copyright.gov/512/

1. intake: dedicated contact/form, raw notice preserved verbatim,
   case id, auto-ack. no case, no action; no action without case.
2. triage: substantial completeness (work/material identification,
   good-faith and accuracy/authority statements, contact,
   signature). scope resolution track → variant/work → source,
   narrowest covering scope default, rationale recorded.
3. disable first: visibility tombstoned before merits review.
   propagation automated + verified: blob origin 410, derived
   renders/og purged, search removed, shelf tombstone placeholders
   preserving order/history, channel delta published, mutable cache
   purged, re-ingest blocklist exact sha256 + payload + variant.
   removed means removed at source, not display-filtered.
4. notify uploader/source contact; counter-notice path documented.
5. counter-notice: forward, statutory window if following §512(g),
   reinstate absent court-action notice; ledger event reverses
   visibility, blocklist annotated not deleted.
6. repeat-infringer policy; bad-faith patterns recorded.
7. transparency aggregates publishable; tombstone page states
   removed following rights claim, case id, date, nothing more.

internal sla targets: ack < 1 business day, disable < 24h from
substantially complete notice, propagation doctor-verified.

## 9. ingestion pipeline

```
discover → fetch → intake(quarantine) → sniff → unpack → hash/dedupe
  → parse(adapter) → probe(render smoke) → cluster → enrich
  → rights gate → index → publish(channel delta) → verify
```

- keep partial progress always: per item per stage persisted before
  next item; batch manifest `(item, stage, status, output_ref,
  error_class)`; resume requeues non-terminal only. failure costs
  the slice, never the run.
- idempotency key `sha256(stage ‖ input_ids ‖ adapter_version ‖
  config_hash)`; same key no-op, adapter bump deliberate reprocess.
  upsert-on-natural-key / insert-if-absent everywhere.
- leases + fencing tokens; stale worker writes rejected.
- error taxonomy: transient (backoff+jitter, per-host budget),
  permanent (occurrence dead, record kept), poison (parser crash,
  quarantine, no retry loop), policy (robots/rights/blocklist,
  terminal until human/ledger event). dead-letter is reviewed view.
- backpressure per source + global fetch/parse/render caps. ingest
  never starves serving; separate process, serving wins.
- fetch discipline: honest user-agent with contact url; robots per
  rfc 9309 https://ftp.funet.fi/rfc/rfc9309.html (most-specific rule,
  4xx unrestricted, 5xx assume restricted, cache ≤24h); conditional
  re-fetch etag/last-modified, honor cache-control/retry-after;
  robots is etiquette, not authorization or rights signal.
- ssrf defenses on non-allowlist urls: resolve+pin, block private/
  link-local/metadata, revalidate redirects, cap hops, http/https.
- stream to quarantine with mid-stream byte cap. server content-type
  is a hint; sniffing decides.

quarantine/security: separate store, no serving route, no exec,
content-addressed names only, original filenames are metadata never
paths. archive unpack sandboxed: reject traversal/absolute/symlink/
hardlink/device; caps nesting depth, member count, expanded sizes,
compression ratio before extraction. rsn/zip/rar/7z members become
occurrences with unpacked_from provenance. magic + structural
validation, extension advisory, polyglot/mismatch quarantined.
parsers sandboxed process/wasm, no network, read-only input,
cpu/mem/wall/output caps. render probe stricter, fixed duration.
driver formats are programs: never execute outside engine sandbox.

starting limits, tune from metrics: fetch body 64 mib; archive
expanded 2 gib / ratio 100:1 / 10,000 members; parse 2s cpu /
256 mib / 5s wall; render probe 30s audio / 10s wall / 512 mib;
per-host concurrency 2, sustained 1 req/s burst 5, subject to
stricter source terms/quotas.

## 10. storage, egress, serving

blobs content-addressed sharded by hash prefix, immutable write-once,
storage adapter hides disk vs object storage. metadata/ledger sqlite
wal credible to low millions read-mostly; postgres on concurrent
writers/multi-box. search index derived/rebuildable, never truth.
derived artifacts (og, fingerprints, previews) content-addressed by
input+generator+params, regenerable, evictable, never backed up
like blobs.

```
blob_storage   ≈ N_files × avg_bytes × (1 − exact_dupe_rate) × (1 + replication)
metadata       ≈ N_tracks × 1–3 KiB
index          ≈ N_tracks × 0.5–1.5 KiB
egress_month   = plays × avg_blob_bytes × cache_miss_rate
               + manifest_polls × manifest_bytes   # goal ≈ 0
               + search_requests × avg_response_bytes
               + og_fetches × og_bytes
```

scenarios: 10k spc ≈ 660 mb raw; a 2 mb index polled every 45s by
one client ≈ 115 gb/month, the library.json incident shape —
conditional manifest makes it hundreds of bytes. 100k mixed avg
128 kib, 15% dupes ≈ 10.9 gb blobs, ~300 mb metadata+index, og at
60 kb × 100k = 6 gb if all generated, so lazy/on-share + evict;
50k plays/month × 128 kib × 0.5 miss ≈ 3.2 gb/month egress.
1m tracks: 100+ gb blobs → object storage/dedicated volume behind
cache; client never downloads catalog.

serving: blob etag = quoted sha256. licensed/pd blobs immutable
long max-age; play-only/unknown-basis short max-age + revalidation
so takedown propagates. manifest/channel pointer tiny, no-cache +
strong etag, 304s replace polling; snapshot-once + delta merged by
library build, stale never downgrades; optional sse nudge carries
build id only. search api short s-maxage + stale-while-revalidate,
actor-specific private no-store. shell no-cache, fingerprinted
assets immutable. caddy compresses zstd/gzip (sse excluded) and
logs; access logs are egress audit. preview/prod same artifacts,
different channel pointers, driver promotion, token observed live.
library channel promotes independently of shell; metadata correction
is not a whole-product release. blobs served as-is; recompressing
changes bytes and breaks etag=sha256.

## 11. search, urls, og, shelves

server-side search over derived index (sqlite fts5 unicode61 +
trigram auxiliary or equivalent), field weights title > release >
composer > aliases > tags > notes, facets format/system/release/
person/duration/visibility/shelf. public queries return public only.
exact hash lookup operator-only unless posture allows. alias
expansion from assertion tables. query tokenized/quoted, no fts
injection, cursor pagination, capped pages. client index only as
sharded compressed content-addressed shards ≤ ~256 kib with tiny
manifest, fetched on demand, delta by shard hash. never library.json.

dom: virtualized lists, cached/reused row nodes, delegated events,
stylesheet plans over per-node writes, content-visibility; node
budgets for extraordinarily large views; mobile-first core surface,
plumbing behind expandables, no overflow at 390px.

urls: `/t/<public_id>/<slug>` track, `/r/` release, `/p/` person,
`/s/` shelf, `/w/` work. id authoritative, slug decorative,
wrong slug 301 canonical. subsong inside track identity, no
`?subsong=` canonical. merged id 301 survivor forever; repoint
keeps id; split mints new, old stays primary; tombstoned 410 with
tombstone page, not 404.

og/embed identity deploy gate: every shareable route declares title,
description, og image+alt, twitter card, canonical, favicon/theme;
doctor validates declaration + rendered output + image dimensions.
per-track og title = track title, description = release · composer ·
format/system · duration, type music.song where supportable, image
generated card 1200×630 absolute https stable content-addressed.
lazy generation, cached, tombstone serves generic card. share
identity survives metadata correction, redump replacement, shelf
reorganization; broken shared link is a bug with a case.

shelves: editorial ordered pinned, or smart saved query materialized
at publish (re-materialization = new version, shared link stable).
per-entry rationale note; shelf without notes is a playlist.
provenance + rights tier labels with icon+label, never color alone.
tombstoned entries placeholder, shape/history preserved. starter:
by system, by composer, start-here per format, newly ingested,
deep cuts, engine showcases.

## 12. quality gates, observability, doctor

ingest gates: sniff valid, parser success + subsong table, payload
recipe applied, no blocklist hit, archive limits, metadata
assertions emitted. probe gates: renders, not silence, no dc/
clipping pathology, duration sane, fingerprint recorded. metadata
completeness score: below threshold preview-only + curation queue.
cluster auto-merge only above measured precision threshold, tuned
a/b on labeled sample. rights gate: prod requires basis ≠ unknown
or recorded posture decision; no hand-edited visibility bypass.
publish gates: channel diff reviewed, mass-transition abort, index
count = ledger fold, og validation changed routes, golden corpus
per adapter green, preview proof level named, token observed live.

metrics: stage throughput/latency/error class, queue depth/oldest
age, per-source rate/429/304 ratio, quarantine by reason, dedupe
rate, cluster precision sampled, publish diffs, egress by route +
cache hit ratio, search latency/zero-result. structured logs join
to ledger events. audit export: visibility fold from ledger alone
equals serving state.

doctor: orphan/dangling blobs, hash scrub, index vs ledger, og
declaration/render/asset, shelf resolution, tombstone propagation,
channel monotonicity, manifest/shard size budget tripwire,
robots/cache-header conformance. alerts: queue age, poison spike,
egress measured vs modeled divergence, takedown aging, doctor
failure. long nothing-new streak = check feed can still move;
discovery windows derive from state, never hardcoded dates.

## 13. open questions for oz

1. rights posture for unknown basis: metadata-only, preview-play,
   play-only no download, or hosted? sets cache headers, publish
   gates, source aggressiveness. proposal: ingest all, unknown →
   metadata + preview-play, no download, short cache.
2. raw download feature at all for expansion content, or player-only
   forever matching player engines?
3. v1 source allowlist and maintainer-permission asks: mod archive
   api key, modland admins, joshw, amp staff. each source review is
   the real cost.
4. takedown contact/agent identity and dmca registration posture;
   privacy-shaped, oz's call.
5. scale target v1 10k/100k/1m; proposal design 1m, build 100k,
   sqlite + filesystem blobs, storage seam ready.
6. format priority beyond spc, each with payload recipe + golden
   corpus before ingest.
7. render fingerprint v1 or defer; proposal probe yes, fingerprint
   stored, auto-clustering off until precision measured.
8. public exact-hash lookup vs operator-only.
9. quarantine retention and review surface.
10. person/release authority seed licensing vs organic growth.
11. shelf authorship oz/tacitus only or submissions later.
12. blob cache max-age per rights tier once posture set.
13. live-browser verification owed: hvsc downloads/info, vgmrips
    about/rules, sms/vgmrips totals if cited, asma contact,
    kaminarimon liveness, mod archive current total, amp live faq.

## 14. acceptance sketch

- re-ingesting same source twice changes nothing, costs mostly 304s.
- killing ingest mid-batch and resuming loses zero completed items.
- retagged spc + original: one payload, two blobs, one variant,
  tracks shareable throughout.
- takedown disables play/download/search/og/shelf within sla,
  blocks re-ingest by hash+payload, reverses on counter-notice.
- manifest + shards under budget at 100k tracks; no big-json poll;
  egress matches formula within tolerance.
- every displayed field answers asserted-by-whom/from-what/when.
- doctor green: no orphans, index = ledger, og valid, tombstones
  propagated, channels monotonic.


## spc set identity gap — dec 21 2026

nov 28 source: drive `other-staging/Chiptunes` RSN folder,
263 .rsn + 1 .spc; decision unpack at build time, no browser
rar decoder. current bundle: 258 spc tracks / 257 games, set
identity and track lists lost, 6-file gap unexplained. future
spc ingestion preserves set (container) identity, member order,
and all tracks; browser groups container->tracks, falling back
to game-metadata groups for the legacy bundle.

update dec 21 2026: oz reversed the no-browser-decoder half
("decoder seems like a sensible thing to have"). user-dropped
.rsn sets now decode in a lazy worker (rardecode bsd-2 wasm,
solid rar4 + rar5, caps, named errors; docs/rsn-decoder.md).
build-time ingestion rules above are unchanged: hosted library
sets still preserve container identity at ingest.
