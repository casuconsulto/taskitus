#!/usr/bin/env python3
"""Generate static no-JS pages for art-plates and lyrics-database.

Reads only the copies in ~/workspace/vercel-apps/<project>/.
Reuses each index.html's <style> verbatim (now the tiny tokens/overrides
block; layout lives in assets/site.css) and emits the shared engine tags
(assets/shared/) + assets/site.js instead of copying background scripts.
Plate panel HTML is produced by a Python port of the JS renderMeta(),
verified byte-identical against the original JS run in node.
"""
import html as htmllib
import json
import re
import unicodedata
from pathlib import Path

WS = Path("/home/hatch/workspace/vercel-apps")
GEN = Path(__file__).parent  # was /tmp/staticgen; intermediates now live beside this script

# ---------------------------------------------------------------- helpers
def esc(s):
    return str(s if s is not None else "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

def esc_q(s):  # app.js esc: also escapes double quotes
    return esc(s).replace('"', "&quot;")

def script_blocks(html):
    """Return list of (attrs, content) for every <script>...</script> in order."""
    out = []
    for m in re.finditer(r"<script([^>]*)>(.*?)</script>", html, re.S):
        out.append((m.group(1), m.group(2)))
    return out

def extract_style(html):
    m = re.search(r"<style>(.*?)</style>", html, re.S)
    assert m, "no <style> found"
    return m.group(1)

def extract_chrome(html):
    """Background overlay divs, from glyphField canvas through #fx div."""
    start = html.index('<canvas id="glyphField"')
    end = html.index('<div id="fx" aria-hidden="true"></div>') + len('<div id="fx" aria-hidden="true"></div>')
    return html[start:end]

# ---------------------------------------------------------------- plates: renderMeta port
def render_meta(md):
    out = []
    section = None
    para = []
    in_cues = False

    def flush_para():
        nonlocal para
        if para:
            out.append("<p>" + "<br>".join(para) + "</p>")
            para = []

    def close_cues():
        nonlocal in_cues
        if in_cues:
            out.append("</div>")
            in_cues = False

    for raw in md.split("\n"):
        line = raw.strip()
        hm = re.match(r"^#{1,2}\s+(.*)$", line)
        is_title = hm or (section is None and re.match(r"^Plate\s", line))
        if is_title:
            flush_para()
            close_cues()
            txt = hm.group(1) if hm else line
            if section is None:
                out.append('<h3 class="meta-title">' + esc(txt) + "</h3>")
                section = "head"
            else:
                out.append('<h4 class="meta-h">' + esc(txt) + "</h4>")
                section = txt
            continue
        if not line:
            flush_para()
            continue
        if section == "Semantic Retrieval Cues":
            flush_para()
            if not in_cues:
                out.append('<div class="cues">')
                in_cues = True
            out.append('<span class="cue">' + esc(line) + "</span>")
            continue
        if section == "head":
            kv = re.match(r"^(ID|File|Medium / Surface):\s*(.*)$", line)
            if kv:
                flush_para()
                out.append('<p class="meta-kv"><span class="k">' + esc(kv.group(1)) + ":</span> " + esc(kv.group(2)) + "</p>")
                continue
        lead = re.match(r"^([A-Z][A-Za-z ]{1,24}):\s+(.*)$", line)
        if lead:
            para.append('<span class="lead">' + esc(lead.group(1)) + ":</span> " + esc(lead.group(2)))
        else:
            para.append(esc(line))
    flush_para()
    close_cues()
    return "".join(out)

# ---------------------------------------------------------------- plates
# Shared engine tags emitted by every static plate page (same tags as
# index.html): living-background lazy loader (theme mode — engine
# loads only while hub is picked; dec 13 2026) + theme selector from
# assets/shared/, measured-glitch ticker from assets/site.js.
PLATES_QUIET_SEL = ".mat, .panel, .thumb, .gap-cell, .nav, .plate-head, .index-top"
SHARED_TAGS = f"""<script>
/* living background, theme mode (CONTRACT.md in ozmos343/themes,
   "the living background"): lazy-load the engine only while the hub
   theme is picked — other themes download nothing and paint their
   static material texture. the observer catches selector preview
   switches to hub; the engine deactivates itself on non-hub.
   resting halftone covers first paint, the field draws over it. */
(function(){{var L=false;function go(){{if(L)return;L=true;
var s=document.createElement('script');
s.src='/assets/shared/js/living-engine.js';
s.dataset.mode='theme';
s.dataset.quietSel='{PLATES_QUIET_SEL}';
s.dataset.muteProb='0.22';s.dataset.muteAlpha='0.30';
s.dataset.off='hide';s.dataset.storageKey='plates:living-bg';
document.body.appendChild(s);}}
function check(){{if(document.documentElement.dataset.theme==='hub')go();}}
check();new MutationObserver(check).observe(document.documentElement,
{{attributes:true,attributeFilter:['data-theme']}});}})();
    </script>
    <script src="/assets/shared/js/theme-selector.js" data-host="plates" data-default-theme="hub" defer></script>
    <script src="/assets/site.js"></script>"""

def build_plates():
    src = WS / "art-plates"
    html = (src / "index.html").read_text()
    meta = json.loads((GEN / "meta.json").read_text())
    expected = json.loads((GEN / "meta_rendered.json").read_text())
    for k, v in meta.items():
        got = render_meta(v)
        assert got == expected[k], f"renderMeta mismatch on plate {k}"
    print("plates: renderMeta port matches JS exactly for all", len(meta), "keys")

    style = extract_style(html)
    chrome = extract_chrome(html)
    scripts = script_blocks(html)
    # index.html now loads the shared engines + site.js by <script src>;
    # static pages emit the same tags (SHARED_TAGS above). Only the
    # casu themes boot snippet (scripts[0]) copied verbatim, attrs included
    # (data-host/data-default-theme/data-fonts ride on the tag; dec 13 2026).
    # the boot comment line above the snippet in index.html is not part of
    # the script block, so re-emit it here or regen silently drops it.
    boot_comment = ("<!-- casu themes boot snippet: paste inline in <head>, "
                    "before theme css. contract: CONTRACT.md in "
                    "ozmos343/themes. regenerate when definitions change. -->")
    head_theme = (boot_comment + "\n<script" + scripts[0][0] + ">"
                  + scripts[0][1] + "</script>")

    plates = ["01","02","03","04","05","07","08","09","10","11","12","13",
              "14","15","16","17","18","19","20","21","23","24","25","26","27",
              "28","29","30","31","33"]
    group = ("32", "Plates 29–31 together")
    total = len(plates) + 1  # 31 views
    assert "22" not in meta and "22" not in plates
    assert not (src / "assets" / "22.jpg").exists()

    extra_css = """
/* static-page additions: index anchors reuse button/thumb styles */
.noscript-note{position:relative;z-index:1;text-align:center;padding:.6rem 1rem;font-size:.9rem}
.noscript-note a{color:var(--green)}
"""

    def page_shell(title, body_inner):
        return f"""<!doctype html>
<html lang="en">
  <head>
{head_theme}
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="color-scheme" content="light dark" />
    <link rel="icon" href="data:," />
    <link rel="apple-touch-icon" href="/assets/apple-touch-icon.png" />
    <title>{esc(title)}</title>
    <link rel="stylesheet" href="/assets/shared/css/living-engine.css" />
    <link rel="stylesheet" href="/assets/site.css" />
    <style>{style}{extra_css}</style>
  <link rel="stylesheet" href="/assets/shared/css/themes-hub.css">
<link rel="stylesheet" href="https://themes.casuconsulto.click/selector.css">
<script src="https://themes.casuconsulto.click/selector.js" defer></script>
</head>
  <body>
    {chrome}
{body_inner}
    {SHARED_TAGS}
  </body>
</html>
"""

    def nav(prev_href, next_href):
        p = f'<a href="{prev_href}">&#8592; Prev</a>' if prev_href else '<a aria-disabled="true">&#8592; Prev</a>'
        n = f'<a href="{next_href}">Next &#8594;</a>' if next_href else '<a aria-disabled="true">Next &#8594;</a>'
        return f"""<nav class="nav" aria-label="Plate navigation">
        {p}
        <a href="index.html">Index</a>
        <button id="themeToggle" type="button" aria-pressed="false" aria-label="Theme: dark is the default; switch to the paper variant">&#9719; paper</button>
        <button type="button" id="bgToggle" aria-pressed="true">living background &middot; on</button>
        {n}
      </nav>"""

    # ordered views: plates in order, group last; 06 sits between 05 and 07
    order = [(num, "plate") for num in plates] + [(group[0], "group")]
    prev_next = {}
    for i, (num, kind) in enumerate(order):
        prev_next[num] = (order[i-1][0] + ".html" if i > 0 else None,
                          order[i+1][0] + ".html" if i < len(order)-1 else None)
    prev_next["06"] = ("05.html", "07.html")

    outdir = src / "plates"
    outdir.mkdir(exist_ok=True)
    written = []
    for num, kind in order + [("06", "analysis")]:
        if kind == "group":
            title_h1, count = group[1], f"view {total} of {total} &middot; 30 plates + group shot"
            note = "Plates 29, 30 and 31 photographed together &mdash; shown as a group, not as a plate of its own."
            note_cls, img = "", f'<img src="../assets/{num}.jpg" alt="Plates 29, 30 and 31 photographed together on a table" />'
            stage = f"""<div class="stage" id="stage">
        <div class="mat">
          {img}
        </div>
      </div>"""
            page_title = "Plates 29–31 together — Art Plates"
        elif kind == "analysis":
            title_h1 = "Plate 06 &mdash; analysis only"
            count = "analysis only &middot; plate 06 has no image &mdash; not one of the 31 views"
            note = "plate 06 has no image in this set &mdash; the analysis below is from the drive notes."
            note_cls, stage = "", ""
            page_title = "Plate 06 (analysis only) — Art Plates"
        else:
            i = plates.index(num)
            title_h1 = f"Plate {num}"
            count = f"view {i+1} of {total} &middot; 30 plates + group shot"
            note = "Plates 29, 30 and 31 photographed together &mdash; shown as a group, not as a plate of its own."
            note_cls, img = " hidden", f'<img src="../assets/{num}.jpg" alt="Plate {num} &mdash; drawing from the art plates series" />'
            stage = f"""<div class="stage" id="stage">
        <div class="mat">
          {img}
        </div>
      </div>"""
            page_title = f"Plate {num} — Art Plates"
        prev_href, next_href = prev_next[num]
        body = f"""<main class="viewer" id="viewer">
      <div class="plate-head">
        <a class="hub-link" href="https://casuconsulto.click">← all projects</a>
        <h1 id="plateTitle">{title_h1}</h1>
        <p class="count" id="plateCount">{count}</p>
        <p class="note{note_cls}" id="plateNote">{note}</p>
      </div>

      {stage}

      {nav(prev_href, next_href)}

      <section class="panel" id="panel" aria-label="Plate analysis">{render_meta(meta[num])}</section>
      <p class="count"><a href="index.html">all plates</a> &middot; <a href="../">interactive viewer</a></p>
    </main>"""
        (outdir / f"{num}.html").write_text(page_shell(page_title, body))
        written.append(f"{num}.html")

    # static index
    cells = []
    for num in plates:
        if num == "07":
            cells.append('<a class="gap-cell" href="06.html" aria-label="Read the analysis for plate 06 (image not in this set)"><span class="g-num">Plate 06</span><span class="g-note">analysis only &mdash; tap to read</span></a>')
        cells.append(f'<a class="thumb" href="{num}.html" aria-label="View plate {num}"><img loading="lazy" src="../assets/{num}.jpg" alt="" /><span class="t-label">Plate {num}</span></a>')
    cells.append('<a class="thumb group" href="32.html" aria-label="View plates 29, 30 and 31 photographed together"><img loading="lazy" src="../assets/32.jpg" alt="" /><span class="t-label">29&ndash;31 together</span></a>')
    idx_body = f"""<section class="index-view open" id="indexView" aria-label="Plate index">
      <div class="index-top">
        <a class="hub-link" href="https://casuconsulto.click">← all projects</a>
        <button id="themeToggle" type="button">◐ theme</button>
        <button type="button" id="bgToggle" aria-pressed="true">living background &middot; on</button>
        <h2>All plates</h2>
        <p class="count">31 views &middot; 30 plates + group shot &middot; plate 06 analysis only &middot; <a href="../">interactive viewer</a></p>
      </div>
      <div class="grid" id="grid">
        {''.join(cells)}
      </div>
    </section>"""
    (outdir / "index.html").write_text(page_shell("All plates — Art Plates", idx_body))
    written.append("index.html")
    # every static page links back to the hub and navigates by real links
    for f in written:
        html = (outdir / f).read_text()
        assert 'href="https://casuconsulto.click"' in html, f"{f}: hub link missing"
        assert 'href="#' not in html, f"{f}: hash link present"
    print("plates: wrote", len(written), "pages:", ", ".join(written))
    return src

# ---------------------------------------------------------------- lyrics
def slugify(title):
    norm = unicodedata.normalize("NFKD", title)
    ascii_only = norm.encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_only.lower()).strip("-")
    return slug or "untitled"

def build_lyrics():
    src = WS / "lyrics-database"
    html = (src / "index.html").read_text()
    appjs = (src / "app.js").read_text()
    data = json.loads((src / "data.json").read_text())
    lyrics, seeds = data["lyrics"], data["seeds"]
    assert len(lyrics) == 252 and len(seeds) == 8

    style = extract_style(html)
    chrome = extract_chrome(html)
    scripts = script_blocks(html)
    head_theme = "<script" + scripts[0][0] + ">" + scripts[0][1] + "</script>"
    # scripts[1] is <script src="app.js"> (empty); scripts[2]=living, scripts[3]=glyph
    assert scripts[1][0].strip().startswith("src="), scripts[1][0]
    living, glyph = scripts[2][1], scripts[3][1]
    tg_marker = "/* theme toggle"
    theme_glitch = appjs[appjs.index(tg_marker):]

    # stable slugs, collision-checked
    used = {}
    def unique_slug(title):
        base = slugify(title)
        slug = base
        n = 2
        while slug in used:
            slug = f"{base}-{n}"
            n += 1
        used[slug] = title
        return slug

    items = []
    for l in lyrics:
        items.append({"kind": "lyric", "title": l["title"], "collection": l["collection"],
                      "track": l.get("track"), "sourceFile": l.get("sourceFile"),
                      "body": l["body"], "synopsis": l.get("synopsis"),
                      "tags": l.get("tags") or [], "status": l.get("status") or "fragment",
                      "slug": unique_slug(l["title"])})
    for s in seeds:
        items.append({"kind": "audio", "title": s["title"], "collection": None,
                      "track": None, "sourceFile": None, "body": s["body"],
                      "synopsis": None, "tags": s.get("tags") or [],
                      "status": "fragment", "file": s["file"],
                      "slug": unique_slug(s["title"])})
    collisions = [t for t in used if re.search(r"-\d+$", t)]
    print("lyrics: slugs assigned for", len(items), "items; collision-suffixed slugs:", collisions or "none")

    extra_css = """
/* static-page additions */
main.static{grid-template-columns:1fr;max-width:920px;margin:0 auto;width:100%}
.detail .navrow{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px}
.detail .navrow a{background:var(--surface-2);color:var(--ink);border:1px solid var(--line);border-radius:4px;padding:6px 10px;font-size:12px;text-decoration:none}
.detail .navrow a:hover{border-color:var(--magenta);color:var(--magenta)}
.detail .navrow a[aria-disabled="true"]{opacity:.35;pointer-events:none}
#list li a{font-weight:bold;text-decoration:none}
#list li a:hover{text-decoration:underline}
.noscript-note{position:relative;z-index:1;text-align:center;padding:.6rem 1rem;font-size:12px;color:var(--muted)}
"""

    def page_shell(title, stats_text, body_inner):
        return f"""<!DOCTYPE html>
<html lang="en">
<head>
{head_theme}
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>{esc_q(title)}</title>
<style>{style}{extra_css}</style>
<link rel="stylesheet" href="/assets/shared/css/themes-hub.css">
<link rel="stylesheet" href="https://themes.casuconsulto.click/selector.css">
<script src="https://themes.casuconsulto.click/selector.js" defer></script>
</head>
<body>
{chrome}
<header>
  <h1 class="banded" data-text="lyrics database">lyrics <span>database</span></h1>
  <p>oz's own words, searchable. retrieve, juxtapose, finish &mdash; never written by a machine.</p>
  <button id="themeToggle" type="button" aria-pressed="false" aria-label="Theme: dark is the default; switch to the light paper variant">&#9719; paper</button>
  <button id="bgToggle" type="button" aria-pressed="true">Living background &middot; on</button>
  <div id="stats">{esc(stats_text)}</div>
</header>
<div class="hdr-glyphs" aria-hidden="true">0 1 &AElig; &amp; {{ }} ? &Oslash; &szlig; &pound; 0 1 &AElig; &amp; 0 1 ? {{ }} &Oslash; 0 1 &AElig; &amp; &szlig; 0 1 {{ ? }} &Oslash; &AElig; &amp; 0 1 &AElig; &amp; {{ }} ? &Oslash; &szlig; &pound; 0 1</div>
{body_inner}
<footer>
  252 drive lyrics (161 ozmos + 91 cito-nihil-old) + 8 audio seeds with playback. dumps, mashups, edits, finished marks, descriptions, review prompts, and recorded seeds you save here live in this browser (localStorage) only &mdash; nothing is sent anywhere.
  hard rule: this app never writes lyrics. it retrieves, searches, and juxtaposes oz's own fragments. audio seed files are bundled; the 250 guitar-recording seeds live in the Suno corpus, not here.
</footer>
<script>{living}</script>
<script>{glyph}</script>
<script src="/assets/shared/js/theme-selector.js" data-host="lyrics" data-default-theme="hub" defer></script>
</body>
</html>
"""

    outdir = src / "lyrics"
    outdir.mkdir(exist_ok=True)
    stats = "260 in the archive · 252 lyrics · 8 audio seeds"
    written = []
    for i, it in enumerate(items):
        prev_href = items[i-1]["slug"] + ".html" if i > 0 else None
        next_href = items[i+1]["slug"] + ".html" if i < len(items)-1 else None
        p = f'<a href="{prev_href}">&larr; {esc_q(items[i-1]["title"])}</a>' if prev_href else '<a aria-disabled="true">&larr; prev</a>'
        n = f'<a href="{next_href}">{esc_q(items[i+1]["title"])} &rarr;</a>' if next_href else '<a aria-disabled="true">next &rarr;</a>'
        kind_label = "LYRIC" if it["kind"] == "lyric" else "AUDIO SEED"
        meta_bits = [kind_label]
        if it["collection"]:
            meta_bits.append("collection: " + it["collection"])
        if it.get("track"):
            meta_bits.append("track #" + str(it["track"]))
        if it.get("sourceFile"):
            meta_bits.append(it["sourceFile"])
        meta_bits.append(it["status"].upper())
        tags_html = ""
        if it["tags"]:
            tags_html = "<div>" + "".join(f'<span class="tag">#{esc_q(t)}</span>' for t in it["tags"]) + "</div>"
        audio_html = ""
        if it["kind"] == "audio":
            audio_html = f'<audio controls preload="none" src="../audio/{esc_q(it["file"])}"></audio>'
        syn_html = f'<div class="syn">{esc_q(it["synopsis"])}</div>' if it.get("synopsis") else ""
        body = f"""<main class="static">
  <section class="detail" id="detail">
    <div class="navrow">{p}<a href="index.html">all lyrics</a><a href="../">interactive app</a>{n}</div>
    <h2>{esc_q(it["title"])}</h2>
    <div class="meta">{esc_q(" · ".join(meta_bits))}</div>
    {tags_html}
    {audio_html}
    {syn_html}
    <pre>{esc_q(it["body"])}</pre>
    <div class="navrow">{p}<a href="index.html">all lyrics</a>{n}</div>
  </section>
</main>"""
        (outdir / f'{it["slug"]}.html').write_text(
            page_shell(f'{it["title"]} — lyrics database', stats, body))
        written.append(it["slug"] + ".html")

    # static index
    def li(it):
        meta_bits = ["LYRIC" if it["kind"] == "lyric" else "AUDIO SEED"]
        if it["collection"]:
            meta_bits.append(it["collection"])
        if it.get("track"):
            meta_bits.append("#" + str(it["track"]))
        excerpt = " ".join(it["body"].split("\n")[:3])[:90].replace("\n", " ")
        return (f'<li><a href="{it["slug"]}.html">{esc_q(it["title"])}</a> '
                f'<span class="m">{" · ".join(meta_bits)}</span> '
                f'<span class="x">{esc_q(excerpt)}&hellip;</span></li>')
    lyr_items = items[:252]
    seed_items = items[252:]
    idx_body = f"""<main class="static">
  <section class="detail" id="detail">
    <h2>all lyrics &mdash; 252</h2>
    <p class="meta">static pages &mdash; every lyric readable with javascript off. <a href="../">interactive app</a> for search, prompts and pairings.</p>
    <ul id="list">
      {''.join(li(it) for it in lyr_items)}
    </ul>
    <h2>audio seeds &mdash; 8</h2>
    <ul id="list">
      {''.join(li(it) for it in seed_items)}
    </ul>
  </section>
</main>"""
    (outdir / "index.html").write_text(
        page_shell("all lyrics — lyrics database", stats, idx_body))
    written.append("index.html")
    print("lyrics: wrote", len(written), "pages")
    return src, items

# ---------------------------------------------------------------- noscript links on the JS roots
def add_noscript(path, href, label):
    text = Path(path).read_text()
    assert "noscript-note" not in text, f"noscript already present in {path}"
    needle = "<body>"
    assert needle in text
    note = ('<noscript><p class="noscript-note">no javascript? '
            f'<a href="{href}">{label}</a></p></noscript>')
    text = text.replace(needle, needle + "\n    " + note, 1)
    Path(path).write_text(text)
    print("added noscript link to", path)

if __name__ == "__main__":
    p_src = build_plates()
    l_src, l_items = build_lyrics()
    add_noscript(p_src / "index.html", "plates/",
                 "browse all plates as plain pages — no javascript needed")
    add_noscript(l_src / "index.html", "lyrics/",
                 "browse all lyrics as plain pages — no javascript needed")
    # sanity: no google fonts anywhere in generated output
    import subprocess
    for d in (p_src, l_src):
        r = subprocess.run(["grep", "-ri", "googleapis\\|fonts.gstatic", str(d)],
                           capture_output=True, text=True)
        assert not r.stdout.strip(), r.stdout
    print("no google fonts references in either property")
