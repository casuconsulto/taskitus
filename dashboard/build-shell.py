#!/usr/bin/env python3
"""Rebuild the reconciled dashboard shell from a fresh Muse Dash export.

Usage: python3 build-shell.py [export-html-path]
Default export path: ~/workspace/your_files/your-muse-dash/your-muse-dash.html
Writes: ~/workspace/vercel-apps/dashboard/index.html (gated shell) and
~/workspace/vercel-apps/dashboard/view.html (read-only shell, Dec 10, 2026):
the same fresh export, identical shell, but window.DASH_READONLY = true
set before the render sequence, no passcode gate at all, and data from
GET /api/dashboard/view-data — public, no token (oz correction Dec 10,
2026: /view is a public read-only link). view.html contains no token,
no DASHBOARD_ env names, no gate markup.

The shell is a faithful copy of the in-app muse dash artifact
(slug your-muse-dash): its HTML, CSS and rendering JS are copied verbatim
from the export, except:
- DATA comes from GET /api/dashboard/data after auth, not from the
  embedded #dash-data script tag (which is stripped, never shipped).
- The passcode gate is kept (shown first; app hidden until auth).
- The CAD/PEMS section comes from the artifact (ported Dec 7, 2026, first
  in <main>): the shell takes its card, CSS and JS from the export as-is.
  A missing section fails loudly — the artifact port is the source of
  truth, never a silent last-place insert or a duplicated copy.
- The GitHub subtitle's snapshot date is derived from DATA.updatedAt
  instead of the export's hard-coded date.
"""
import os, re, sys

WS = '/home/hatch/workspace/'
EXPORT = sys.argv[1] if len(sys.argv) > 1 else WS + 'your_files/your-muse-dash/your-muse-dash.html'
_HERE = os.path.dirname(os.path.abspath(__file__)) + '/'
SHELL = _HERE + 'index.html'
VIEW_SHELL = _HERE + 'view.html'

export = open(EXPORT, encoding='utf-8').read()

# ---------- export CSS + JS (verbatim) ----------
m = re.search(r'<style>(.*?)</style>', export, re.S)
assert m, 'no <style> in export'
export_css = m.group(1)

# Dec 11, 2026: theme legibility fixes (vhs/phosphor scanlines as body
# background, studio strip removed, paper cream page + no ruled gradient,
# vhs page-level text) live in the artifact source; the shell transform
# block that patched them here was removed so the export is the single
# source of truth.
# Dec 10, 2026: the export now carries TWO plain <script> blocks — the early
# theme/palette/font init in <head> (runs before first paint, so the gate
# and first paint already show the stored theme) and the main script at the
# end of <body>. the dash-data block is type="application/json" and is
# excluded by the plain-<script> pattern. identify by content, never by
# position alone.
# Dec 11, 2026 (unified selector adoption): the head script is the
# casu-themes boot snippet (data-host/data-default-theme/data-fonts
# attributes, inline, pre-paint) plus hosted selector.css/selector.js
# tags; the bespoke localStorage theme init is gone. Identify the
# boot script and the main script by content, never position alone.
_boot = re.search(r'<script data-host="dashboard"[^>]*>.*?</script>\n'
                  r'<link rel="stylesheet" href="https://themes\.casuconsulto\.click/selector\.css" />\n'
                  r'<script src="https://themes\.casuconsulto\.click/selector\.js" defer></script>\n',
                  export, re.S)
assert _boot, 'casu-themes boot snippet + selector assets not found in export head'
head_theme_script = _boot.group(0)
head_theme_js = head_theme_script
scripts = re.findall(r'<script>(.*?)</script>', export, re.S)
assert len(scripts) == 1, f'expected 1 plain script (main), got {len(scripts)}'
export_js = scripts[0]
assert 'casu themes — pre-paint boot snippet' in head_theme_js, 'head script is not the casu-themes boot snippet — export head changed'
assert 'var DATA = JSON.parse' in export_js, 'plain script is not the main dash script — export changed'

# ---------- theme system (Dec 11, 2026 — unified selector, 14 themes) ----------
# Fail loudly if the artifact's theme system regresses; the shell carries
# it verbatim and cannot fix a broken implementation from here. The
# bespoke selector instance is retired: theme state lives in the
# casu-theme cookie (contract in ozmos343/themes CONTRACT.md), the
# component mounts from themes.casuconsulto.click, and all 14
# catalogue themes (dashboard 13 + playa) have vendored CSS.
for _tid in ['hub','phosphor','terminal','bbs','classic','gameboy','c64','vhs','paper','midnight','synthwave','studio','helm','playa']:
    assert 'data-theme="%s"' % _tid in export_css, f'theme {_tid} CSS missing from export'
assert '@font-face' in export_css and 'dashboard.casuconsulto.click/assets/fonts/gohufont-regular-14px-square.woff2' in export_css, 'self-hosted font @font-face rules missing from export CSS'
assert 'openSettings' in export_js and 'CasuThemes.mount' in export_js, 'unified selector mount missing from export JS'
assert "mode:mode, readonly:READONLY" in export_js, 'selector mount does not pass mode/readonly'
assert 'casu-theme' in head_theme_js, 'boot snippet does not read the casu-theme cookie'
assert 'data-default-theme="hub"' in head_theme_js, 'boot snippet default theme is not hub'
assert 'var THEMES=' not in export_js, 'bespoke THEMES table is back — selector adoption regressed'
# Reconciliation (Dec 11, 2026): the boot snippet resolves cookie ->
# legacy -> default pre-paint and never writes; applyPrefs() never
# touches data-theme/data-palette/data-font (layout half only). the
# shell copies the boot snippet + selector asset tags VERBATIM into
# both shells' <head> — no second early script, no flash.
_ap = re.search(r'function applyPrefs\(\)\{(.*?)\n\}', export_js, re.S)
assert _ap, 'applyPrefs not found in export JS'
assert 'data-theme' not in _ap.group(1) and 'data-palette' not in _ap.group(1) and 'data-font' not in _ap.group(1), 'applyPrefs touches theme attrs — reconciliation broken'
assert 'id="themeBtn"' in export, 'Theme button missing from export body'
# the early init must run before the body renders: it lives in <head>,
# ahead of the <style> and the gate. verified below per shell.

# ---------- CAD/PEMS fragments ----------
# Dec 7, 2026: the artifact now HAS the CAD/PEMS section (ported Dec 7, first in
# <main>), so the export already carries its card, CSS, JS and :root vars. the
# shell takes them from the export as-is. fail loudly if the export lacks them
# instead of silently placing the card last or duplicating the code — the
# artifact port is the source of truth.
assert 'renderCadpems' in export_js, 'CAD/PEMS JS missing from export — the artifact port is the source of truth'
assert '--ok:' in export_css, 'CAD/PEMS :root vars missing from export CSS'
# Dec 9, 2026: same fail-loud rule for the travel section (added Dec 9, render
# call after renderProjects; the artifact port is the source of truth).
assert 'renderTravel' in export_js, 'travel JS missing from export — the artifact port is the source of truth'
cad_css = ''
cad_js = ''
extra_vars = ''

# ---------- adapt export JS ----------
js = export_js
old_data = "var DATA = JSON.parse(document.getElementById('dash-data').textContent);"
assert old_data in js
js = js.replace(old_data, "var DATA = null; /* set by loadData() from GET /api/dashboard/data after auth */")

old_index = """var allItems=[]; DATA.groups.forEach(function(g){g.items.forEach(function(it){allItems.push({g:g,it:it});});});
var counts={all:allItems.length}; allItems.forEach(function(x){counts[x.it.status]=(counts[x.it.status]||0)+1;});"""
assert old_index in js
js = js.replace(old_index, """var allItems=[]; var counts={all:0};
function buildIndex(){
  allItems=[]; DATA.groups.forEach(function(g){g.items.forEach(function(it){allItems.push({g:g,it:it});});});
  counts={all:allItems.length}; allItems.forEach(function(x){counts[x.it.status]=(counts[x.it.status]||0)+1;});
}""")

old_xw = """  var pv=document.getElementById('xwPreview'); var cells='';
  DATA.crossword.grid.join('').split('').forEach(function(){ cells += '<div></div>'; });
  pv.innerHTML=cells;"""
assert old_xw in js
js = js.replace(old_xw, """  var pv=document.getElementById('xwPreview'); var cells='';
  if(DATA.crossword && DATA.crossword.grid){ DATA.crossword.grid.join('').split('').forEach(function(){ cells += '<div></div>'; }); }
  pv.innerHTML=cells;""")

old_gh = """  var list=DATA.github;
  document.getElementById('githubCount').textContent = list.length+' repos';"""
assert old_gh in js
js = js.replace(old_gh, """  var list=DATA.github;
  document.getElementById('githubCount').textContent = list.length+' repos';
  var snap=snapshotDate();
  document.getElementById('githubSub').textContent = 'Latest commit on each repo \\u00B7 snapshot from GitHub' + (snap ? ', '+snap : '');""")

# Dec 7, 2026: the artifact now HAS the CAD/PEMS section (ported Dec 7), with the
# SECTIONS entry first. only append it for older exports that lack it.
old_sec = """var SECTIONS=[{key:'foryou',label:'For you',id:'foryouSec'},{key:'coming',label:'Coming up',id:'comingSec'},{key:'glance',label:'Today at a glance',id:'glanceSec'},{key:'projects',label:'Projects in motion',id:'projectsSec'},{key:'github',label:'GitHub repos',id:'githubSec'},{key:'shared',label:'Shared with you',id:'sharedSec'},{key:'pause',label:'A small pause',id:'pauseSec'}];"""
if old_sec in js:
    js = js.replace(old_sec, """var SECTIONS=[{key:'foryou',label:'For you',id:'foryouSec'},{key:'coming',label:'Coming up',id:'comingSec'},{key:'glance',label:'Today at a glance',id:'glanceSec'},{key:'projects',label:'Projects in motion',id:'projectsSec'},{key:'github',label:'GitHub repos',id:'githubSec'},{key:'shared',label:'Shared with you',id:'sharedSec'},{key:'pause',label:'A small pause',id:'pauseSec'},{key:'cadpems',label:'CAD / PEMS',id:'cadpemsSec'}];""")
elif "key:'cadpems'" not in js:
    raise AssertionError('SECTIONS array not found in export js')

# Dec 7, 2026: the artifact's render line now includes renderCadpems (ported Dec 7).
# accept either sequence; the renderAll replacement below calls renderCadpems once.
# Dec 9, 2026: the artifact gained the Daily Tech Digest section (ported Dec 9),
# so the render line now also includes renderDigest() between renderRepos() and
# renderCadpems(). accept all three sequences; the renderAll replacement below
# calls renderDigest() too, so the shell renders the digest section from the
# fetched data instead of silently dropping it.
old_final_old = "renderBanner(); renderPills(); renderGroups(); renderBasics(); renderRail(); renderProjects(); renderRepos(); wireStaticCollapse(); applyPrefs();"
old_final_new = "renderBanner(); renderPills(); renderGroups(); renderBasics(); renderRail(); renderProjects(); renderRepos(); renderCadpems(DATA.cadpems || {entries:[]}); wireStaticCollapse(); applyPrefs();"
old_final_digest = "renderBanner(); renderPills(); renderGroups(); renderBasics(); renderRail(); renderProjects(); renderRepos(); renderDigest(); renderCadpems(DATA.cadpems || {entries:[]}); wireStaticCollapse(); applyPrefs();"
# Dec 9, 2026: the artifact gained renderTravel() after renderProjects().
old_final_travel = "renderBanner(); renderPills(); renderGroups(); renderBasics(); renderRail(); renderProjects(); renderTravel(); renderRepos(); renderDigest(); renderCadpems(DATA.cadpems || {entries:[]}); wireStaticCollapse(); applyPrefs();"
# Dec 10, 2026: the artifact gained renderSoberHero() after renderBasics()
# (days-sober hero moved to the top of <main>). accept it too, and the
# renderAll replacement below calls it, so the shell renders the hero.
old_final_hero = "renderBanner(); renderPills(); renderGroups(); renderBasics(); renderSoberHero(); renderRail(); renderProjects(); renderTravel(); renderRepos(); renderDigest(); renderCadpems(DATA.cadpems || {entries:[]}); wireStaticCollapse(); applyPrefs();"
old_final = old_final_hero if old_final_hero in js else (old_final_travel if old_final_travel in js else (old_final_digest if old_final_digest in js else (old_final_new if old_final_new in js else old_final_old)))
assert old_final in js, 'final render line not found in export js'
js = js.replace(old_final, """function snapshotDate(){
  var m = /([A-Za-z]+) (\\d{1,2}), (\\d{4})/.exec(DATA.updatedAt||'');
  if(!m) return '';
  var months={January:'Jan',February:'Feb',March:'Mar',April:'Apr',May:'May',June:'Jun',July:'Jul',August:'Aug',September:'Sep',October:'Oct',November:'Nov',December:'Dec'};
  return (months[m[1]]||m[1])+' '+Number(m[2])+', '+m[3];
}
function renderAll(){
  buildIndex();
  DIGEST = (DATA && DATA.digest) ? DATA.digest : null;
  digestEditions = DIGEST ? [DIGEST.previousEdition, DIGEST.edition].filter(function(e){ return !!e; }) : [];
  digestIdx = digestEditions.length - 1;
  renderBanner(); renderPills(); renderGroups(); renderBasics(); renderSoberHero(); renderRail(); renderProjects(); renderTravel(); renderRepos(); renderDigest(); renderCadpems(DATA.cadpems || {entries:[]}); wireStaticCollapse(); applyPrefs();
}""")

# Dec 9, 2026: the artifact's digest init runs at the top level and dereferences
# DATA.digest at load. in the shell DATA is null until loadData() fetches it, so
# the bare DATA.digest throws and kills the whole script (the Dec 6 gated-shell
# lesson, again — the typeof guard does not protect against null). declare safe
# empties here; renderAll() refreshes them after DATA is set, before renderDigest().
old_digest_init = """/* daily tech digest */
var DIGEST = (typeof DATA !== 'undefined' && DATA.digest) ? DATA.digest : null;
var digestEditions = DIGEST ? [DIGEST.previousEdition, DIGEST.edition].filter(function(e){ return !!e; }) : [];
var digestIdx = digestEditions.length - 1;"""
if old_digest_init in js:
    js = js.replace(old_digest_init, """/* daily tech digest (shell: refreshed in renderAll, after DATA loads) */
var DIGEST = null;
var digestEditions = [];
var digestIdx = 0;""")
elif "var DIGEST" in js:
    raise AssertionError('digest init block not found in export js')

# Dec 7, 2026: the export sets the header labels in five top-level statements
# that dereference DATA. in the shell DATA is null until loadData() fetches it,
# so they throw on load and kill the whole script — the gate submit listener
# and the ?passcode= handler never attach, and the gate falls back to a native
# GET submit that goes nowhere. move them into renderAll(), which runs after
# DATA is set. (the Dec 6 gated-shell lesson, re-learned: data-dependent
# statements belong in the render path, never at the top level of the shell.)
old_header = """document.getElementById('dateLabel').textContent = DATA.profile.dateLabel;
document.getElementById('pageTitle').textContent = DATA.profile.name ? DATA.profile.name + "\\u2019s Muse Dash" : "Your Muse Dash";
document.getElementById('updatedAt').textContent = 'Updated ' + DATA.updatedAt;
document.getElementById('trackCount').textContent = allItems.length + " things I\\u2019m keeping track of for you.";
document.getElementById('builtFor').textContent = 'Built for ' + (DATA.profile.name || 'you');"""
assert old_header in js, 'header lines not found in export js'
js = js.replace(old_header, "")
old_renderall_head = """function renderAll(){
  buildIndex();"""
assert old_renderall_head in js, 'renderAll head not found'
js = js.replace(old_renderall_head, """function renderAll(){
  buildIndex();
  document.getElementById('dateLabel').textContent = DATA.profile.dateLabel;
  document.getElementById('pageTitle').textContent = DATA.profile.name ? DATA.profile.name + "\\u2019s muse dash" : "your muse dash";
  document.getElementById('updatedAt').textContent = 'Updated ' + DATA.updatedAt;
  document.getElementById('trackCount').textContent = allItems.length + " things I\\u2019m keeping track of for you.";
  document.getElementById('builtFor').textContent = 'Built for ' + (DATA.profile.name || 'you');""")

# ---------- export body HTML, with the CAD/PEMS wide-sec added ----------
m = re.search(r'<body>(.*?)<script[\s>]', export, re.S)
assert m, 'no body in export'
body = m.group(1)
# the caption carries the snapshot date, which changes every refresh —
# match it by pattern, not a hardcoded date (Dec 9, 2026: the artifact
# builder moved it Dec 5 -> Dec 9 and the exact-string assert broke the
# shell sync, failing the whole rebuild).
_gh_sub = re.search(r'<p class="wsub">Latest commit on each repo &middot; snapshot from GitHub, [A-Za-z]+ \d{1,2}, \d{4}</p>', body)
assert _gh_sub, 'github snapshot caption not found in export body'
body = body.replace(
    _gh_sub.group(0),
    '<p class="wsub" id="githubSub">Latest commit on each repo</p>')

# Dec 7, 2026: the artifact now HAS the CAD/PEMS card, first in <main> (ported Dec 7).
# the shell uses the export's card as-is — no insert. a missing card means the
# artifact regressed: fail loudly instead of silently placing it last.
assert 'id="cadpemsSec"' in body, 'CAD/PEMS card missing from export — the artifact port is the source of truth'
# Dec 9, 2026: same fail-loud rule for the travel card.
assert 'id="travelSec"' in body, 'travel card missing from export — the artifact port is the source of truth'
# preview host (dec 12, 2026): preview vhost is static; caddy proxies
# auth/data/view-data to prod so the gate works with real data, but
# dispatch must never fire real work from a preview shell.
for _fn in ["function dispatchBoxHTML(it){\n  if(READONLY) return '';",
            "function wireDispatchBox(it){\n  if(READONLY) return;"]:
    assert _fn in js, 'dispatch guard not found: '+_fn
    js = js.replace(_fn, _fn.replace("if(READONLY)", "if(READONLY || window.DASH_PREVIEW)"), 1)

# kanban wrap (dec 12, 2026): one horizontal strip holding needs-you
# columns + still-on-the-board column; board header becomes collapse btn.
assert '<section class="task-location task-location-needs"' in body, 'needs-you section missing'
body = body.replace('<section class="task-location task-location-needs"',
  '<div class="kanban-strip" id="kanbanStrip"><section class="task-location task-location-needs"', 1)
assert '<div class="empty" id="emptyState">' in body, 'empty state missing'
body = body.replace('<div class="empty" id="emptyState">',
  '</div><div class="empty" id="emptyState">', 1)
body = body.replace('>Needs you</h3>', '>needs you</h3>')
body = body.replace('>Still on the board</h3>', '>still on the board</h3>')
_old_board_head = '<div class="board-head">'
assert _old_board_head in body, 'board head missing'
body = body.replace(_old_board_head,
  '<div class="board-head"><button class="board-collapse" type="button" id="boardCollapseBtn" aria-expanded="true" aria-controls="groupsStillOnBoard">', 1)
_old_board_count = '<span class="task-location-count" id="stillOnBoardCount"></span>\n        </div>'
assert _old_board_count in body, 'board count/head close missing'
body = body.replace(_old_board_count,
  '<span class="task-location-count" id="stillOnBoardCount"></span><svg class="ic sm chev" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button>\n        </div>', 1)



# ---------- kanban board (oz, Dec 12, 2026; branch experiment) ----------
# needs-you area sections + still-on-the-board become columns in one
# horizontal snap-scroll strip (mobile kanban); board column collapsible,
# state persisted per-device. shell-level transform: the space artifact
# is unchanged until oz approves promoting this layout there.
kanban_css = """
/* ---- kanban board strip (dec 12, 2026) ---- */
.kanban-strip{display:flex;gap:14px;overflow-x:auto;scroll-snap-type:x mandatory;-webkit-overflow-scrolling:touch;padding:2px 2px 14px;margin-top:2px;scrollbar-width:thin}
.kanban-strip>.task-location{flex:0 0 auto;margin-top:0;scroll-snap-align:start;display:flex;flex-direction:column}
.kanban-strip .task-location-needs{display:contents}
.kanban-strip .task-location-head{flex:0 0 44px;scroll-snap-align:start;writing-mode:vertical-rl;align-items:center;padding:14px 8px;margin-bottom:0}
.kanban-strip .task-location-head .task-location-sub{display:none}
.kanban-strip .groups{display:contents!important}
.kanban-strip .gcard{flex:0 0 min(84vw,340px);scroll-snap-align:start;max-height:72svh;overflow-y:auto}
.kanban-strip .ghead{position:sticky;top:0;background:var(--card);z-index:2;padding-top:2px}
.kanban-strip .board-section{flex:0 0 min(84vw,380px);max-height:72svh;overflow-y:auto}
.kanban-strip .board-subgroups{display:block!important}
.kanban-strip .board-subgroup{border-top:1px solid var(--line)}
.kanban-strip .board-subgroup:first-child{border-top:none}
button.board-collapse{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;background:none;border:none;padding:0;font-family:inherit;color:inherit;cursor:pointer;text-align:left}
.board-section.kanban-collapsed{flex-basis:auto;max-height:none;overflow:visible}
.board-section.kanban-collapsed .board-subgroups{display:none!important}
.board-section.kanban-collapsed .board-head{border-bottom:none;padding-bottom:0;margin-bottom:0}
@media (min-width:900px){.kanban-strip .gcard{flex-basis:320px}.kanban-strip .board-section{flex-basis:360px}}
"""
kanban_js = """
/* kanban board collapse (dec 12, 2026): still-on-the-board column
   collapses from its header; state persists per-device. */
(function(){
  var KEY='muse-dash-kanban-board-collapsed';
  var sec=document.getElementById('stillOnBoardLocation');
  var btn=document.getElementById('boardCollapseBtn');
  if(!sec||!btn) return;
  function apply(c){ sec.classList.toggle('kanban-collapsed',!!c); btn.setAttribute('aria-expanded', c?'false':'true'); }
  var saved=false; try{ saved=localStorage.getItem(KEY)==='1'; }catch(e){}
  apply(saved);
  btn.addEventListener('click',function(){
    var c=!sec.classList.contains('kanban-collapsed');
    apply(c);
    try{ localStorage.setItem(KEY,c?'1':'0'); }catch(e){}
  });
})();
"""

preview_css = """
/* ---- preview banner (dec 12, 2026) ---- */
#previewBadge{position:fixed;left:calc(12px + env(safe-area-inset-left));bottom:calc(12px + env(safe-area-inset-bottom));z-index:9999;background:#ff2e88;color:#fff;font-size:12px;font-weight:700;padding:6px 12px;border-radius:999px;box-shadow:0 2px 10px rgba(0,0,0,.35);pointer-events:none}
"""
preview_js = """
/* preview host detection (dec 12, 2026): *.preview.casuconsulto.click
   shells talk to prod api via the vhost proxy; banner + no dispatch. */
window.DASH_PREVIEW = /(^|\\.)preview\\.casuconsulto\\.click$/.test(location.hostname)
  || /(?:^|; )casu-env-dashboard=preview(?:;|$)/.test(document.cookie)
  || /[?&]env=preview(?:&|$)/.test(location.search);
if(window.DASH_PREVIEW){
  var pb=document.createElement('div'); pb.id='previewBadge';
  pb.textContent='preview \u2014 dispatch disabled';
  document.body.appendChild(pb);
}
"""

# ---------- gate (shell addition; shown first, app hidden until auth) ----------
gate_css = """
/* ---- passcode gate (shell addition; shown first, app hidden until auth) ---- */
#gate{min-height:100svh;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--paper)}
.gate-card{width:min(420px,100%);background:var(--card);border:1px solid var(--line);border-radius:22px;box-shadow:var(--shadow);padding:28px 24px}
.gate-card .kicker{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1.7px;color:var(--muted);margin:0 0 8px}
.gate-card h1{margin-bottom:8px}
.gate-card p{color:var(--muted);margin:0 0 18px;font-size:14px}
.gate-card label{display:block;font-size:12px;font-weight:700;color:var(--muted);margin-bottom:6px}
.gate-card input{width:100%;height:42px;border:1px solid var(--btn-line);border-radius:10px;background:var(--paper);color:var(--ink);padding:0 14px;font-size:14px;font-family:inherit;outline:none}
.gate-card input:focus{border-color:var(--blue)}
.gate-card button{width:100%;margin-top:12px;height:40px;border-radius:10px;border:1px solid var(--blue);background:var(--blue);color:#fff;font-size:13px;font-weight:600}
.gate-card button:active{transform:translateY(1px)}
.gate-err{color:#c0392b;min-height:1.4em;margin:0 0 14px;font-size:14px;font-weight:700}
/* dec 11, 2026: the error sits above the form (never under the phone
   keyboard) and, when present, renders as a solid banner — a failed
   login must be unmissable, not a line of small red text. it persists
   until the next submit attempt clears it. */
.gate-err:not(:empty){background:#c0392b;color:#fff;border-radius:10px;padding:10px 12px}
.gate-shake{animation:shake .3s}
@keyframes shake{25%{transform:translateX(-4px)}75%{transform:translateX(4px)}}
.hidden{display:none!important}
"""

gate_html = """
<!-- passcode gate: shown first, and again on any 401 from the data endpoint -->
<div id="gate">
  <div class="gate-card" id="gateCard">
    <p class="kicker">casuconsulto &middot; dashboard</p>
    <h1>your muse dash</h1>
    <p>this page is passcode-gated. enter the passcode to load the dash.</p>
    <p class="gate-err" id="gateErr" role="alert"></p>
    <form id="gateForm">
      <label for="passcode">passcode</label>
      <input id="passcode" name="passcode" type="password" autocomplete="current-password" required />
      <button type="submit" id="gateBtn">unlock</button>
    </form>
  </div>
</div>

"""


# refresh button (oz, dec 13, 2026): web-app/installed mode has no
# browser chrome, so no reload — same reason hardchats has one.
# topbar, before theme; lowercase label, 44px touch target.
assert 'id="themeBtn"' in body, 'theme button missing from export body'
body = body.replace('<button class="btn" id="themeBtn"',
  '<button class="btn refresh-btn" id="refreshBtn" type="button" title="refresh" aria-label="refresh page">'
  '<svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5"/></svg>refresh</button>\n    '
  '<button class="btn" id="themeBtn"', 1)
assert 'id="refreshBtn"' in body, 'refresh button injection failed'

refresh_css = """
/* ---- refresh button (dec 13, 2026): 44px touch target in web-app mode ---- */
.topbar .refresh-btn{min-height:44px;min-width:44px;cursor:pointer;font-family:inherit}
.topbar .refresh-btn:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
.topbar .refresh-btn[disabled]{opacity:.6;cursor:default}
.topbar .refresh-btn.refreshing svg{animation:dash-refresh-spin .8s linear infinite}
@keyframes dash-refresh-spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.topbar .refresh-btn.refreshing svg{animation:none}}
"""
refresh_js = """
/* refresh (oz, dec 13, 2026): hardchats parity — a real reload for
   the home-screen web app, which has no browser chrome. revalidate
   the shell first (cache:'reload' bypasses a stale http cache; no
   service worker ships on this surface, but update one if it ever
   does), then reload the same url so ?env= override, env cookie and
   theme all survive untouched. data routes are live per request, so
   the reload refetches fresh data too. */
(function(){
  var btn=document.getElementById('refreshBtn');
  if(!btn) return;
  btn.addEventListener('click',function(){
    if(btn.disabled) return;
    btn.disabled=true; btn.classList.add('refreshing');
    btn.setAttribute('aria-label','refreshing');
    var done=function(){ location.reload(); };
    var jobs=[];
    try{ jobs.push(fetch(location.href,{cache:'reload',credentials:'same-origin'}).catch(function(){})); }catch(e){}
    try{
      if(navigator.serviceWorker && navigator.serviceWorker.getRegistration){
        jobs.push(navigator.serviceWorker.getRegistration()
          .then(function(r){ return r && r.update && r.update(); }).catch(function(){}));
      }
    }catch(e){}
    if(window.Promise && Promise.all){ Promise.all(jobs).then(done,done); }
    else done();
    setTimeout(done,3000); /* never strand the tap on a hung revalidate */
  });
})();
"""

body = body.replace('<div class="wrap">', '<div class="wrap hidden" id="app">', 1)

auth_js = """
/* ---------- auth + data (shell wiring; the dash itself renders from DATA) ---------- */
/* login hardening (dec 11, 2026): oz pasted the passcode manually and
   submit appeared to do nothing. three fixes: (1) the submitted code is
   trimmed (copy-paste whitespace/newline), client- and server-side;
   (2) every step after auth is try/caught and failures render a visible
   banner on the gate with the reason — never silent nothing; (3) the
   error banner sits above the form (never under the phone keyboard)
   and persists until the next attempt. */
function gateError(msg) {
  document.getElementById('gateErr').textContent = msg || '';
}
function showGate(msg) {
  document.getElementById('app').classList.add('hidden');
  document.getElementById('gate').classList.remove('hidden');
  if (msg !== undefined) gateError(msg);
  setTimeout(function () { document.getElementById('passcode').focus(); }, 50);
}
function showApp() {
  document.getElementById('gate').classList.add('hidden');
  gateError('');
  document.getElementById('app').classList.remove('hidden');
}
function errText(e) {
  return (e && e.message) ? e.message : String(e || 'unknown error');
}
/* lowerOz (Dec 6 fix, re-applied durably Dec 7): the dash writes "Oz" in a
   few names; oz writes lowercase. lowercase standalone Oz / Oz's in fetched
   data before rendering. "ozmos343" and "Ozmos" are untouched: the regex is
   case-sensitive and needs a word boundary after Oz. */
function lowerOz(v) {
  if (typeof v === 'string') return v.replace(/\\bOz('s)?\\b/g, function (m) { return m.toLowerCase(); });
  if (Array.isArray(v)) return v.map(lowerOz);
  if (v && typeof v === 'object') { var o = {}; for (var k in v) o[k] = lowerOz(v[k]); return o; }
  return v;
}
/* returns true (app shown), false (no live session — gate shown), or
   'error' (load/render failed — gate shown with the reason). never
   throws and never fails silently. */
async function loadData(afterAuth) {
  var res;
  try {
    res = await fetch('/api/dashboard/data', { credentials: 'same-origin' });
  } catch (e) {
    showGate("couldn't load the dash \\u2014 " + errText(e) + '. try again.');
    return 'error';
  }
  if (res.status === 401) {
    showGate(afterAuth
      ? "passcode accepted, but the session didn't stick \\u2014 tap unlock again."
      : 'session expired \\u2014 enter the passcode again.');
    return false;
  }
  if (!res.ok) {
    showGate("couldn't load the dash \\u2014 server said " + res.status + '. try again.');
    return 'error';
  }
  try {
    var j = await res.json();
    DATA = lowerOz((j && j.data) || j);
    renderAll();
  } catch (e) {
    showGate("signed in, but the dash failed to render \\u2014 " + errText(e) + '. tap unlock to retry.');
    return 'error';
  }
  showApp();
  return true;
}
document.getElementById('gateForm').addEventListener('submit', async function (ev) {
  ev.preventDefault();
  /* trim: a manually copied passcode often carries stray whitespace or
     a trailing newline (dec 11, 2026). */
  var code = document.getElementById('passcode').value.trim();
  gateError('');
  var btn = document.getElementById('gateBtn');
  btn.disabled = true;
  btn.textContent = 'unlocking\\u2026';
  try {
    var res;
    try {
      res = await fetch('/api/dashboard/auth', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: code })
      });
    } catch (e) {
      gateError("couldn't reach the server \\u2014 " + errText(e) + '. try again.');
      return;
    }
    if (res.status === 401) {
      gateError('wrong passcode \\u2014 try again.');
      var card = document.getElementById('gateCard');
      card.classList.remove('gate-shake');
      void card.offsetWidth;
      card.classList.add('gate-shake');
      return;
    }
    if (!res.ok) {
      gateError("login failed \\u2014 server said " + res.status + '. try again.');
      return;
    }
    /* keep the code in the field until the dash actually loads, so a
       load/render failure retries with one tap instead of a re-paste. */
    var ok = await loadData(true);
    if (ok === true) document.getElementById('passcode').value = '';
  } catch (e) {
    gateError('login failed \\u2014 ' + errText(e) + '. try again.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'unlock';
  }
});
/* on load: an existing session may already be authed \\u2014 try data first.
   a ?passcode= link is the fallback: the param is stripped from the address
   bar right away so the password doesn't sit in the visible URL, then the
   gate form submits it exactly as if it had been typed. */
(function () {
  var q = null;
  try { q = new URLSearchParams(location.search).get('passcode'); } catch (e) {}
  if (q) { try { history.replaceState(null, '', location.pathname); } catch (e) {} }
  loadData().catch(function (e) {
    showGate("couldn't load the dash \\u2014 " + errText(e) + '. try again.');
    return 'error';
  }).then(function (ok) {
    if (ok === true) return;
    /* 'error' already put its reason on the gate — don't clear it. */
    if (!q) { if (ok !== 'error') showGate(''); return; }
    document.getElementById('passcode').value = q;
    var f = document.getElementById('gateForm');
    if (f.requestSubmit) f.requestSubmit();
    else f.dispatchEvent(new Event('submit', { cancelable: true }));
  });
})();
"""

# head_theme_script (boot snippet + selector assets, verbatim from the
# export head) is defined above; it runs synchronously before first
# paint, so the gate and first paint already show the stored theme.

html = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="color-scheme" content="light dark" />
<meta name="robots" content="noindex, nofollow" />
<meta name="description" content="your muse dash \\u2014 oz's personal dashboard. passcode-gated." />
<link rel="icon" href="data:," />
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png" />
<title>your muse dash</title>
""" + head_theme_script + """<style>
""" + export_css + extra_vars + gate_css + cad_css + kanban_css + preview_css + refresh_css + """</style>
</head>
<body>
""" + gate_html + body + """<script>
"use strict";
/* shell only \\u2014 no dashboard data lives in this file. everything below
   renders from the JSON returned by GET /api/dashboard/data after auth.
   layout, colours, copy and rendering logic are a faithful copy of the
   in-app muse dash artifact (slug your-muse-dash),
   plus the passcode gate and the CAD/PEMS section (shell additions). */
""" + js + cad_js + kanban_js + preview_js + refresh_js + auth_js + """</script>
</body>
</html>
"""

open(SHELL, 'w', encoding='utf-8').write(html)
print('wrote', SHELL, len(html), 'chars')

# per-shell theme asserts (gated): early init verbatim, in <head> before
# <style> and before <body>; theme CSS + settings UI carried through.
assert head_theme_script in html, 'gated shell lost the boot snippet / selector assets'
assert html.index('casu themes — pre-paint boot snippet') < html.index('<style>') < html.index('<body>'), 'gated boot snippet is not in <head> before first paint'
assert 'data-theme="helm"' in html and 'data-theme="playa"' in html and 'CasuThemes.mount' in html, 'gated shell missing theme CSS or selector mount'
assert 'id="themeBtn"' in html, 'gated shell missing Theme button'
# login hardening (dec 11, 2026): trim on submit, error banner above the
# form, loadData never silent.
assert ".value.trim()" in html, 'gated shell lost passcode trim'
assert html.index('id="gateErr"') < html.index('id="gateForm"'), 'gate error must sit above the form'
assert 'failed to render' in html and "session didn't stick" in html, 'gated shell lost visible load-failure errors'

# ---------- read-only view (Dec 10, 2026; public since oz's correction the same day) ----------
# view.html: the same fresh export, identical shell, but:
# - window.DASH_READONLY = true set at the top of the script, before the
#   artifact JS and before the render sequence (the artifact reads the
#   flag and renders with NO action affordances: no dispatch box, no
#   "Copy request", no "Continue with Muse" textarea, no Customize).
# - no passcode gate at all: no gate CSS, no gate HTML, no gate JS.
#   a load failure shows a plain message, never the gate.
# - data loads from GET /api/dashboard/view-data — public, no token,
#   no session. the route serves a minimal subset of the dash data
#   (see api/dashboard/view-data.js); nothing action-related or
#   internal ever leaves the server on it.
# the file must contain no token, no DASHBOARD_ env names, no gate markup.
view_css = """
/* ---- read-only view error (no gate on this page) ---- */
#viewErr{min-height:100svh;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--paper);text-align:center}
#viewErr p{max-width:420px;color:var(--muted);font-size:14px}
.hidden{display:none!important}
"""

view_js = """
/* ---------- read-only view wiring (no gate, no session, no token) ---------- */
/* toast guard (Dec 10, 2026): the toast div is stripped from the
   read-only body above, so any stray toast() call is a no-op instead
   of throwing on a missing element. the copy flow that calls it is
   gated by !READONLY and never fires here; this declaration comes
   after the shared artifact JS, so it wins in the view shell only. */
function toast(){ var t=document.getElementById('toast'); if(!t) return; t.classList.add('show'); setTimeout(function(){ t.classList.remove('show'); },2600); }
function showViewErr(msg) {
  document.getElementById('app').classList.add('hidden');
  var e = document.getElementById('viewErr');
  e.querySelector('p').textContent = msg;
  e.classList.remove('hidden');
}
/* lowerOz: same as the gated shell — lowercase standalone Oz / Oz's in
   fetched data before rendering. */
function lowerOz(v) {
  if (typeof v === 'string') return v.replace(/\\bOz('s)?\\b/g, function (m) { return m.toLowerCase(); });
  if (Array.isArray(v)) return v.map(lowerOz);
  if (v && typeof v === 'object') { var o = {}; for (var k in v) o[k] = lowerOz(v[k]); return o; }
  return v;
}
async function loadData() {
  var res;
  try {
    res = await fetch('/api/dashboard/view-data', { credentials: 'same-origin' });
  } catch (e) {
    showViewErr("couldn't load the dash \\u2014 " + ((e && e.message) || e) + '. try again.');
    return false;
  }
  if (!res.ok) { showViewErr("couldn't load the dash \\u2014 server said " + res.status + '. try again.'); return false; }
  try {
    var j = await res.json();
    DATA = lowerOz((j && j.data) || j);
    renderAll();
  } catch (e) {
    /* dec 11, 2026: a parse/render throw used to leave a blank page. */
    showViewErr("the dash failed to render \\u2014 " + ((e && e.message) || e) + '. try again.');
    return false;
  }
  document.getElementById('viewErr').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');
  return true;
}
loadData().catch(function (e) {
  showViewErr("couldn't load the dash \\u2014 " + ((e && e.message) || e) + '. try again.');
});
"""

view_body = body  # body already carries <div class="wrap hidden" id="app">; loadData() unhides it
# Dec 10, 2026 (toast loose end): the artifact's static toast div
# ("Copied. Paste it into Muse to continue.") is opacity:0, not
# display:none — so its text is in the read-only page's rendered DOM
# text even though nothing ever shows it. a read-only page must not
# carry any action-implying strings at all, hidden or not: strip the
# toast div out of the view body entirely (not a CSS hide — it must
# not be in the read-only DOM). same treatment for the Customize
# button, already display:none-gated in readonly but still present in
# the DOM. the gated shell keeps both untouched — the toast belongs to
# the copy-request flow there.
_toast = re.search(r'<div class="toast" id="toast">.*?</div>', view_body, re.S)
assert _toast, 'toast div not found in export body'
view_body = view_body.replace(_toast.group(0), '', 1)
_cust = re.search(r'<button[^>]*id="customizeBtn".*?</button>', view_body, re.S)
assert _cust, 'customize button not found in export body'
view_body = view_body.replace(_cust.group(0), '', 1)
view_err_html = """
<!-- read-only view: no passcode gate on this page; a load failure shows this -->
<div id="viewErr" class="hidden"><p></p></div>

"""

view_html = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="color-scheme" content="light dark" />
<meta name="robots" content="noindex, nofollow" />
<meta name="description" content="your muse dash \\u2014 read-only view." />
<link rel="icon" href="data:," />
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png" />
<title>your muse dash (read-only)</title>
""" + head_theme_script + """<style>
""" + export_css + extra_vars + view_css + cad_css + kanban_css + preview_css + refresh_css + """</style>
</head>
<body>
""" + view_err_html + view_body + """<script>
"use strict";
window.DASH_READONLY = true;
/* read-only shell \\u2014 no dashboard data lives in this file, no token
   either. everything below renders from the JSON returned by
   GET /api/dashboard/view-data (public, no token) — a minimal subset
   of the dash data, nothing action-related or internal. layout, colours,
   copy and rendering logic are a faithful copy of the in-app muse dash
   artifact (slug your-muse-dash), plus the CAD/PEMS section. the
   DASH_READONLY flag above is read by the artifact JS: with it on, no
   action affordance renders at all. */
""" + js + cad_js + kanban_js + preview_js + refresh_js + view_js + """</script>
</body>
</html>
"""

assert 'window.DASH_READONLY = true;' in view_html, 'view shell missing DASH_READONLY flag'
assert 'id="gate"' not in view_html and 'gateForm' not in view_html, 'view shell must not contain gate markup'
assert 'DASHBOARD_' not in view_html, 'view shell must not contain DASHBOARD_ env names'
assert '/api/dashboard/view-data' in view_html, 'view shell missing view-data wiring'
assert '?token=' not in view_html and 'view-token' not in view_html, 'view shell must not contain any token wiring (public since Dec 10, 2026)'
assert 'Copied. Paste it into Muse' not in view_html, 'view shell must not carry the copy toast string (Dec 10, 2026)'
assert 'id="toast"' not in view_html, 'view shell must not contain the toast element (Dec 10, 2026)'
assert 'customizeBtn' not in view_html.split('<script>\n"use strict";')[0], 'view shell body must not contain the customize button (Dec 10, 2026)'
# theme asserts (view): early init verbatim in <head> before first paint,
# and the Theme button survived the toast/customizeBtn strips — the
# customizeBtn regex requires the literal id="customizeBtn", which the
# themeBtn markup (<button ... id="themeBtn">) does not contain.
assert head_theme_script in view_html, 'view shell lost the boot snippet / selector assets'
assert view_html.index('casu themes — pre-paint boot snippet') < view_html.index('<style>') < view_html.index('<body>'), 'view boot snippet is not in <head> before first paint'
assert 'data-theme="helm"' in view_html and 'data-theme="playa"' in view_html and 'CasuThemes.mount' in view_html, 'view shell missing theme CSS or selector mount'
assert 'id="themeBtn"' in view_html.split('<script>\n"use strict";')[0], 'view shell body lost the Theme button (strip regex caught it?)'
assert 'id="themeBtn"' in view_body, 'Theme button missing from view body after strips'
open(VIEW_SHELL, 'w', encoding='utf-8').write(view_html)
print('wrote', VIEW_SHELL, len(view_html), 'chars')
