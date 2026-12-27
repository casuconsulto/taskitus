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
import re, sys

WS = '/home/hatch/workspace/'
EXPORT = sys.argv[1] if len(sys.argv) > 1 else WS + 'your_files/your-muse-dash/your-muse-dash.html'
SHELL = WS + 'vercel-apps/dashboard/index.html'
VIEW_SHELL = WS + 'vercel-apps/dashboard/view.html'

export = open(EXPORT, encoding='utf-8').read()
# Dec 21, 2026 (casu embed gate regression): the dec 20 shell sync
# regenerated index.html without the embed identity block, doctor
# embed-invalid. identity lives in casu.json embed.identity; the
# generator renders it into both shells so a rebuild cannot drop it.
import html as _html, json as _json
_ident = _json.load(open(WS + 'vercel-apps/dashboard/casu.json', encoding='utf-8'))['embed']['identity']
def _esc(v): return _html.escape(str(v), quote=True)
EMBED_HEAD = """<!-- casu embed identity (casu.json embed.identity, rendered by build-shell.py) -->
<link rel="canonical" href="{canonical_url}" />
<meta property="og:type" content="website" />
<meta property="og:url" content="{canonical_url}" />
<meta property="og:title" content="{title}" />
<meta property="og:description" content="{description}" />
<meta property="og:image" content="{image}" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="{image_alt}" />
<meta name="twitter:card" content="{twitter_card}" />
<meta name="twitter:title" content="{title}" />
<meta name="twitter:description" content="{description}" />
<meta name="twitter:image" content="{image}" />
<meta name="theme-color" content="{theme_color}" />
<link rel="icon" type="image/png" href="{favicon}" />
<link rel="manifest" href="{manifest}" />
""".format(**{k: _esc(v) for k, v in _ident.items()})


# ---------- export CSS + JS (verbatim) ----------
m = re.search(r'<style>(.*?)</style>', export, re.S)
assert m, 'no <style> in export'
export_css = m.group(1)

# Dec 16, 2026 (fonts everywhere, batch 3): subset-first font
# stacks. the export still carries full-face-only @font-face +
# stacks; the shell rewrites them subset-first (canonical
# subsets vendored in assets/fonts/, from ozmos343/themes
# fonts/ faces + extraFaces) with metric-matched local
# fallbacks, same transform already applied to the shipped
# index/view shells. sync guard: a rebuild must never shrink
# the theme catalogue — 24 themes in, 24 themes out, or fail.
_FONT_UR = 'U+0000-036F,U+1E00-1EFF,U+2000-20BF,U+2100-214F,U+2190-23FF,U+2460-27BF,U+2B00-2BFF,U+3000-303F,U+FE00-FE0F,U+FE20-FE2F,U+FF00-FFEF'
_FONT_LOCALS = ('local("SF Mono"),local("Menlo"),local("Consolas"),'
                'local("Liberation Mono"),local("DejaVu Sans Mono")')
_FONT_TABLE = {'gohu': {'family': 'GohuFont', 'fallback': {'family': 'GohuFont Fallback', 'sizeAdjust': 95.2, 'ascentOverride': 82.6, 'descentOverride': 22.5}, 'subsets': {}, 'weights': {'gohufont-uni-14.woff2': 400}}, 'bigblueterm': {'family': 'BigBlueTerm437 Nerd Font Mono', 'fallback': {'family': 'BigBlueTerm437 Nerd Font Mono Fallback', 'sizeAdjust': 111.1, 'ascentOverride': 75.0, 'descentOverride': 15.0}, 'subsets': {'bigblueterm-regular.woff2': 'bigblueterm-regular-subset.woff2'}, 'weights': {'bigblueterm-regular.woff2': 400}}, 'shuretechmono': {'family': 'ShureTechMono Nerd Font Mono', 'fallback': {'family': 'ShureTechMono Nerd Font Mono Fallback', 'sizeAdjust': 90.0, 'ascentOverride': 98.3, 'descentOverride': 26.9}, 'subsets': {'shuretechmono-regular.woff2': 'shuretechmono-regular-subset.woff2'}, 'weights': {'shuretechmono-regular.woff2': 400}}, 'proggyclean': {'family': 'ProggyClean Nerd Font Mono', 'fallback': {'family': 'ProggyClean Nerd Font Mono Fallback', 'sizeAdjust': 72.9, 'ascentOverride': 85.7, 'descentOverride': 25.7}, 'subsets': {'proggyclean-regular.woff2': 'proggyclean-regular-subset.woff2'}, 'weights': {'proggyclean-regular.woff2': 400}}, '3270': {'family': '3270 Nerd Font Mono', 'fallback': {'family': '3270 Nerd Font Mono Fallback', 'sizeAdjust': 90.0, 'ascentOverride': 94.6, 'descentOverride': 26.5}, 'subsets': {'3270-regular.woff2': '3270-regular-subset.woff2'}, 'weights': {'3270-regular.woff2': 400}}, 'lekton': {'family': 'Lekton Nerd Font Mono', 'fallback': {'family': 'Lekton Nerd Font Mono Fallback', 'sizeAdjust': 83.3, 'ascentOverride': 90.0, 'descentOverride': 30.0}, 'subsets': {'lekton-regular.woff2': 'lekton-regular-subset.woff2', 'lekton-bold.woff2': 'lekton-bold-subset.woff2'}, 'weights': {'lekton-regular.woff2': 400, 'lekton-bold.woff2': 700}}, 'daddytimemono': {'family': 'DaddyTimeMono Nerd Font Mono', 'fallback': {'family': 'DaddyTimeMono Nerd Font Mono Fallback', 'sizeAdjust': 98.0, 'ascentOverride': 102.4, 'descentOverride': 28.3}, 'subsets': {'daddytimemono-regular.woff2': 'daddytimemono-regular-subset.woff2'}, 'weights': {'daddytimemono-regular.woff2': 400}}, 'hack': {'family': 'Hack Nerd Font Mono', 'fallback': {'family': 'Hack Nerd Font Mono Fallback', 'sizeAdjust': 100.3, 'ascentOverride': 92.5, 'descentOverride': 23.5}, 'subsets': {'hack-regular.woff2': 'hack-regular-subset.woff2', 'hack-bold.woff2': 'hack-bold-subset.woff2'}, 'weights': {'hack-regular.woff2': 400, 'hack-bold.woff2': 700}}, 'fantasquesansm': {'family': 'FantasqueSansM Nerd Font Mono', 'fallback': {'family': 'FantasqueSansM Nerd Font Mono Fallback', 'sizeAdjust': 86.3, 'ascentOverride': 96.2, 'descentOverride': 25.4}, 'subsets': {'fantasquesansm-regular.woff2': 'fantasquesansm-regular-subset.woff2', 'fantasquesansm-bold.woff2': 'fantasquesansm-bold-subset.woff2'}, 'weights': {'fantasquesansm-regular.woff2': 400, 'fantasquesansm-bold.woff2': 700}}, 'mononoki': {'family': 'Mononoki Nerd Font Mono', 'fallback': {'family': 'Mononoki Nerd Font Mono Fallback', 'sizeAdjust': 93.6, 'ascentOverride': 93.9, 'descentOverride': 26.1}, 'subsets': {'mononoki-regular.woff2': 'mononoki-regular-subset.woff2', 'mononoki-bold.woff2': 'mononoki-bold-subset.woff2'}, 'weights': {'mononoki-regular.woff2': 400, 'mononoki-bold.woff2': 700}}, 'heavydata': {'family': 'HeavyData Nerd Font', 'fallback': {'family': 'HeavyData Nerd Font Fallback', 'sizeAdjust': 89.6, 'ascentOverride': 102.8, 'descentOverride': 25.5}, 'subsets': {'heavydata-regular.woff2': 'heavydata-regular-subset.woff2'}, 'weights': {'heavydata-regular.woff2': 400}}, 'departuremono': {'family': 'DepartureMono Nerd Font Mono', 'fallback': {'family': 'DepartureMono Nerd Font Mono Fallback', 'sizeAdjust': 106.1, 'ascentOverride': 94.3, 'descentOverride': 25.7}, 'subsets': {'departuremono-regular.woff2': 'departuremono-regular-subset.woff2'}, 'weights': {'departuremono-regular.woff2': 400}}, 'monoid': {'family': 'Monoid Nerd Font Mono', 'fallback': {'family': 'Monoid Nerd Font Mono Fallback', 'sizeAdjust': 111.1, 'ascentOverride': 97.5, 'descentOverride': 22.5}, 'subsets': {'monoid-regular.woff2': 'monoid-regular-subset.woff2', 'monoid-bold.woff2': 'monoid-bold-subset.woff2'}, 'weights': {'monoid-regular.woff2': 400, 'monoid-bold.woff2': 700}}, 'profont': {'family': 'ProFontWindows Nerd Font Mono', 'fallback': {'family': 'ProFontWindows Nerd Font Mono Fallback', 'sizeAdjust': 83.3, 'ascentOverride': 90.0, 'descentOverride': 30.0}, 'subsets': {'profont-regular.woff2': 'profont-regular-subset.woff2'}, 'weights': {'profont-regular.woff2': 400}}, 'hurmit': {'family': 'Hurmit Nerd Font Mono', 'fallback': {'family': 'Hurmit Nerd Font Mono Fallback', 'sizeAdjust': 103.0, 'ascentOverride': 97.1, 'descentOverride': 40.2}, 'subsets': {'hurmit-regular.woff2': 'hurmit-regular-subset.woff2', 'hurmit-bold.woff2': 'hurmit-bold-subset.woff2'}, 'weights': {'hurmit-regular.woff2': 400, 'hurmit-bold.woff2': 700}}, 'monofur': {'family': 'Monofur Nerd Font Mono', 'fallback': {'family': 'Monofur Nerd Font Mono Fallback', 'sizeAdjust': 83.3, 'ascentOverride': 97.6, 'descentOverride': 22.6}, 'subsets': {'monofur-regular.woff2': 'monofur-regular-subset.woff2', 'monofur-bold.woff2': 'monofur-bold-subset.woff2'}, 'weights': {'monofur-regular.woff2': 400, 'monofur-bold.woff2': 700}}, 'mplus': {'family': 'M+CodeLat60 Nerd Font Mono', 'fallback': {'family': 'M+CodeLat60 Nerd Font Mono Fallback', 'sizeAdjust': 100.0, 'ascentOverride': 100.0, 'descentOverride': 23.5}, 'subsets': {'mplus-regular.woff2': 'mplus-regular-subset.woff2', 'mplus-bold.woff2': 'mplus-bold-subset.woff2'}, 'weights': {'mplus-regular.woff2': 400, 'mplus-bold.woff2': 700}}, 'iosevkatermslab': {'family': 'IosevkaTermSlab Nerd Font Mono', 'fallback': {'family': 'IosevkaTermSlab Nerd Font Mono Fallback', 'sizeAdjust': 83.3, 'ascentOverride': 115.8, 'descentOverride': 34.2}, 'subsets': {'iosevkatermslab-regular.woff2': 'iosevkatermslab-regular-subset.woff2', 'iosevkatermslab-bold.woff2': 'iosevkatermslab-bold-subset.woff2'}, 'weights': {'iosevkatermslab-regular.woff2': 400, 'iosevkatermslab-bold.woff2': 700}}, 'opendyslexic': {'family': 'OpenDyslexicM Nerd Font Mono', 'fallback': {'family': 'OpenDyslexicM Nerd Font Mono Fallback', 'sizeAdjust': 122.0, 'ascentOverride': 102.5, 'descentOverride': 41.0}, 'subsets': {'opendyslexic-regular.woff2': 'opendyslexic-regular-subset.woff2', 'opendyslexic-bold.woff2': 'opendyslexic-bold-subset.woff2'}, 'weights': {'opendyslexic-regular.woff2': 400, 'opendyslexic-bold.woff2': 700}}, 'terminess': {'family': 'Terminess Nerd Font Mono', 'fallback': {'family': 'Terminess Nerd Font Mono Fallback', 'sizeAdjust': 83.3, 'ascentOverride': 105.4, 'descentOverride': 25.4}, 'subsets': {'terminess-regular.woff2': 'terminess-regular-subset.woff2', 'terminess-bold.woff2': 'terminess-bold-subset.woff2'}, 'weights': {'terminess-regular.woff2': 400, 'terminess-bold.woff2': 700}}}
_THEMES_24 = ['hub','phosphor','terminal','bbs','classic','gameboy',
              'c64','vhs','paper','midnight','synthwave','studio',
              'helm','playa','lsdj','nanoloop','renoise',
              'fasttracker2','impulse','protracker','milky',
              'famitracker','deflemask','sunvox']
def _subset_first(css):
    byfile = {}
    for _slug, _f in _FONT_TABLE.items():
        for _full, _sub in _f['subsets'].items():
            byfile[_full] = (_f, _sub)
    def _repl(m):
        block = m.group(0)
        url = re.search(r'url\(([^)]+)\)', block)
        if not url:
            return block
        raw = url.group(1).strip('\'"')
        base = raw.rsplit('/', 1)[-1]
        if base not in byfile or 'Subset' in block:
            return block
        face, sub = byfile[base]
        if sub in css:
            return block
        prefix = raw[:len(raw) - len(base)]
        return ('@font-face{font-family:"%s Subset";font-style:normal;'
                'font-weight:%d;font-display:swap;src:url("%s%s") '
                'format("woff2");unicode-range:%s}\n'
                % (face['family'], face['weights'][base],
                   prefix, sub, _FONT_UR)) + block
    css = re.sub(r'@font-face\s*\{[^}]*\}', _repl, css)
    if 'Fallback";src:local' not in css:
        fb = []
        for _f in _FONT_TABLE.values():
            x = _f['fallback']
            fb.append('@font-face{font-family:"%s";src:%s;'
                      'size-adjust:%s%%;ascent-override:%s%%;'
                      'descent-override:%s%%;line-gap-override:0%%}'
                      % (x['family'], _FONT_LOCALS, x['sizeAdjust'],
                         x['ascentOverride'], x['descentOverride']))
        i = css.find(':root[data-font=')
        if i >= 0:
            css = css[:i] + "\n".join(fb) + "\n\n" + css[i:]
    for _f in _FONT_TABLE.values():
        fam = _f['family']
        for q in ('"', "'"):
            if _f['subsets']:
                css = css.replace(
                    '%s%s%s,%sSymbols Nerd Font Mono%s' % (q, fam, q, q, q),
                    '%s%s Subset%s,%s%s%s,%sSymbols Nerd Font Mono%s,%s%s Fallback%s'
                    % (q, fam, q, q, fam, q, q, q, q, fam, q))
            else:
                css = css.replace(
                    '%s%s%s,%sSymbols Nerd Font Mono%s' % (q, fam, q, q, q),
                    '%s%s%s,%sSymbols Nerd Font Mono%s,%s%s Fallback%s'
                    % (q, fam, q, q, q, q, fam, q))
    return css
for _tid in _THEMES_24:
    assert 'data-theme="%s"' % _tid in export_css, \
        'sync guard: theme %s missing from export — rebuild would shrink the catalogue' % _tid
export_css = _subset_first(export_css)
# shipped css comments carry no filesystem paths (oz 2026-12-22)
export_css = export_css.replace(
    "~/workspace/themes, github.com/ozmos343/themes",
    "github.com/casuconsulto/themes").replace(
    "python3 ~/workspace/dash-refresh/theme-reskin-2026-12-11/generate-vendored.py",
    "generate-vendored.py (dash-refresh)")
assert export_css.count(' Subset"') >= 30, 'subset-first transform lost faces'
for _tid in _THEMES_24:
    assert 'data-theme="%s"' % _tid in export_css, \
        'sync guard: theme %s lost in transform' % _tid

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

# Dec 18, 2026 (oz): theme selector picks persist immediately, no
# apply/save button, x just closes. the component commits on
# select and fires onApply per pick, so the export's
# onApply-closes-sheet wiring would close on first pick. strip it;
# fail loud if the export shape moves.
_old_onapply = '''    /* the theme sheet's single Apply closes the sheet
       (reference behaviour); Customize has no component mount. */
    onApply: mode==='both' ? function(){ closeSheet(); } : null'''
if _old_onapply in js:
    js = js.replace(_old_onapply, '''    /* picks persist immediately (oz dec 18 2026): no apply
       button, selecting must not close the sheet; x closes. */
    onApply: null''')
assert 'onApply: null' in js, 'selector persist-on-select rewrite missing'
assert 'closeSheet(); } : null' not in js, 'selector still closes on pick'

# Dec 16, 2026: dispatch auth seam. the artifact calls the tasks api
# directly (its own tasks/bidipoqo passcode sign-in + localStorage
# token); the shell must not — oz already signed in with the dashboard
# passcode, and /api/dashboard/dispatch + dispatch-status check that
# session cookie and bridge server-side (built Dec 10, shell never
# migrated, so oz got a second passcode prompt). rewrite the export's
# dispatch flow onto the proxy; fail loud if the export shape moves.
if 'DISPATCH_API' in js:
    js = js.replace("""var DISPATCH_API = 'https://api.casuconsulto.click/tasks';
var DISPATCH_TOKEN_KEY = 'muse-dash-dispatch-token';
var dispatchOpenId = null;
var dispatchTimer = null;
function dispatchToken(){ try{ return localStorage.getItem(DISPATCH_TOKEN_KEY) || ''; }catch(e){ return ''; } }
function dispatchSetToken(t){ try{ if(t) localStorage.setItem(DISPATCH_TOKEN_KEY, t); else localStorage.removeItem(DISPATCH_TOKEN_KEY); }catch(e){} }""",
"""/* dispatch goes through the same-origin proxy, which checks the
   dashboard session cookie and bridges to the tasks api server-side
   (dec 16, 2026: shell previously called tasks auth directly, so oz
   got a second, tasks/bidipoqo passcode prompt after signing in). */
var dispatchOpenId = null;
var dispatchTimer = null;""")
    js = re.sub(r"  if\(!dispatchToken\(\)\)\{\n    h\+='<div class=\"disp-box\".*?\n    return h;\n  \}\n", "", js, flags=re.S)
    js = re.sub(r"  var signIn=document\.getElementById\('dispSignIn'\);\n  if\(signIn\)\{.*?\n    return;\n  \}\n", "", js, flags=re.S)
    js = js.replace("""fetch(DISPATCH_API+'/'+encodeURIComponent(it.id)+'/dispatch',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+dispatchToken()},body:JSON.stringify({instruction:text})})""",
"""fetch('/api/dashboard/dispatch',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({task_id:it.id,instruction:text})})""")
    js = js.replace("""      if(r.status===401){ dispatchSetToken(''); openItem(it.id); throw new Error('unauthorized'); }""",
"""      if(r.status===401){ dispatchStatus('session expired \\u2014 reload and sign in again.', true); btn.disabled=false; throw new Error('unauthorized'); }""")
    js = js.replace("""  var tok=dispatchToken();
  if(!tok){ dispatchStopPolling(); return; }
""", "")
    js = js.replace("""fetch(DISPATCH_API+'/'+encodeURIComponent(x.it.id),{headers:{'Authorization':'Bearer '+tok}})""",
"""fetch('/api/dashboard/dispatch-status?task_id='+encodeURIComponent(x.it.id),{credentials:'same-origin'})""")
    js = js.replace("""      if(r.status===401){ dispatchSetToken(''); dispatchStopPolling(); if(dispatchOpenId) openItem(dispatchOpenId); return null; }""",
"""      if(r.status===401){ dispatchStopPolling(); return null; }""")
    js = js.replace("""      var t=d.task || d; if(!t || !t.id) return;
      var cur=findItem(t.id); if(!cur) return;
      cur.it.dispatch_state=t.dispatch_state || null;
      cur.it.dispatch_job_id=t.dispatch_job_id || null;
      cur.it.dispatch_report=t.dispatch_report || '';
      cur.it.dispatch_updated_at=t.dispatch_updated_at || null;""",
"""      var t=d.dispatch; if(!t) return;
      var cur=findItem(x.it.id); if(!cur) return;
      cur.it.dispatch_state=t.state || null;
      cur.it.dispatch_job_id=t.job_id || null;
      cur.it.dispatch_report=t.report || '';
      cur.it.dispatch_updated_at=t.updated_at || null;""")
    js = js.replace("""  if(READONLY || dispatchTimer) return;
  if(!dispatchToken()) return;
""", """  if(READONLY || dispatchTimer) return;
""")
    assert 'DISPATCH_API' not in js and 'dispatchToken' not in js and 'dispPass' not in js, 'dispatch proxy rewrite incomplete'
    assert "/api/dashboard/dispatch'" in js and 'dispatch-status?task_id=' in js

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

# Dec 18, 2026 (oz): counts client-side only from start dates (counts_js
# below); strip the export hero's baked-count parsing fallback so stored
# title/detail numbers can never render.
js = js.replace("  if(sober==null && mod.title){ var mt=String(mod.title).match(/(\\d+)/); if(mt) sober=Number(mt[1]); }\n", "")
js = re.sub(r"  if\(nicotine==null && mod\.detail\)\{.*?\n  \}\n", "", js, flags=re.S)
assert 'mt=String(mod.title)' not in js, 'baked sober fallback still in shell js'

# Dec 18, 2026 (oz): battery lines connect across unscored entries.
# positives are scored sparsely, so flushing on every unscored entry
# left only singleton markers on the positive half, no lines. the
# >36h rule still breaks genuinely stale stretches. this fix was
# patched into the shells directly dec 18 and the dec 19 morning
# rebuild from the stale export silently reverted it live — it
# lives here now so every rebuild carries it. fail loud if the
# export shape moves.
_old_flush = """      /* null (a dimension not scored in this entry) is a gap, never a zero */
      if (!isFinite(ms) || v === null) { flush(); prevMs = null; return; }"""
_new_connect = """      /* null (dimension not scored in this entry) is never a zero,
         but it does not break the line either (oz dec 18 16:04:
         positives are scored sparsely, so flushing on every
         unscored entry left only singleton markers, no lines).
         connect scored points across unscored entries; the >36h
         rule below still breaks genuinely stale stretches. */
      if (!isFinite(ms) || v === null) return;"""
assert _old_flush in js or _new_connect in js, 'battery line flush shape moved in export js'
js = js.replace(_old_flush, _new_connect)
assert 'connect scored points across unscored entries' in js, 'battery connect-across rewrite missing'
js = js.replace(
    "the line breaks where check-ins are more than 36 hours apart or a dimension wasn\\'t scored, instead of pretending it connects or was zero.",
    "the line connects scored points across entries where a dimension wasn\\'t scored, and breaks only where scored points are more than 36 hours apart, instead of pretending an unscored dimension was zero.")
assert 'connects scored points across entries' in js, 'battery note rewrite missing'

# Dec 24, 2026 (oz): bus times show every bus, not just out-the-door.
# "not only time out the door but the time the bus departs at, for
# every bus, as well as scheduled arrival times" + populated
# programmatically, updating through the day. _travel-live.js emits
# legs[] per direction (and per next[] journey); render each bus
# under the leave/arrive line. snapshot fallback legs without legs[]
# keep today's single line. the 5-minute visible-only refetch lives
# in travel_refresh_js below (per-shell endpoint). fail loud if the
# export shape moves — a rebuild must never silently drop this.
_old_travel_leg = """function travelLegHTML(leg,dir,arriveWord){
  if(!leg) return '';
  if(leg.unverified) return '<div class="tv-leg"><span class="tv-dir">'+dir+'</span><span class="tv-unv">bus time couldn\\u2019t be verified</span></div>';
  var s='<div class="tv-leg"><span class="tv-dir">'+dir+'</span><span>leave '+esc(leg.leave)+' \\u00B7 '+arriveWord+' '+esc(leg.arrive)+' \\u00B7 bus '+esc(leg.route)+'</span></div>';
  if(leg.note) s+='<div class="tv-note">'+esc(leg.note)+'</div>';
  return s;
}"""
_new_travel_leg = """/* per-bus depart/arrive (oz dec 24, 2026): every bus under the
   out-the-door line; legs[] absent (snapshot fallback) renders
   the old single line unchanged. */
function travelLegHTML(leg,dir,arriveWord){
  if(!leg) return '';
  if(leg.unverified) return '<div class="tv-leg"><span class="tv-dir">'+dir+'</span><span class="tv-unv">bus time couldn\\u2019t be verified</span></div>';
  var buses='';
  if(leg.legs && leg.legs.length){
    buses=leg.legs.map(function(b){
      return '<div class="tv-bus">bus '+esc(b.route)+' departs '+esc(b.depart)+' from '+esc(b.board)+' \\u00B7 arrives '+esc(b.arrive)+' at '+esc(b.alight)+(b.realtime?' \\u00B7 live':'')+'</div>';
    }).join('');
  }
  var s='<div class="tv-leg"><span class="tv-dir">'+dir+'</span><span>leave '+esc(leg.leave)+' \\u00B7 '+arriveWord+' '+esc(leg.arrive)+(buses?'':' \\u00B7 bus '+esc(leg.route))+'</span></div>'+buses;
  if(leg.note) s+='<div class="tv-note">'+esc(leg.note)+'</div>';
  return s;
}"""
assert _old_travel_leg in js or _new_travel_leg in js, 'travelLegHTML shape moved in export js'
js = js.replace(_old_travel_leg, _new_travel_leg)
assert 'per-bus depart/arrive (oz dec 24, 2026)' in js, 'per-bus travel rewrite missing'

# Dec 26, 2026 (oz): canonical travel contract (specs/canonical-
# travel.md slice 1). the shell renders the endpoint's chains/
# chosen/return_chain + generated_at; no route math in view code.
# snapshot items without chains keep legacy out/back rendering.
# fail loud if the export renderTravel shape moves.
_old_render_travel = 'function renderTravel(){\n  var sec=document.getElementById(\'travelSec\'); if(!sec) return;\n  var t=(typeof DATA!==\'undefined\' && DATA) ? DATA.travel : null;\n  var items=(t && t.items) ? t.items : [];\n  travelHasData = items.length>0;\n  if(!travelHasData){ sec.style.display=\'none\'; return; }\n  sec.style.display=\'\';\n  document.getElementById(\'travelCount\').textContent = items.length+(items.length===1?\' trip\':\' trips\');\n  var body=document.getElementById(\'travelBody\'); if(!body) return;\n  body.innerHTML = items.map(function(it){\n    var h=\'<div class="tv-row"><div class="tv-top"><span class="tv-name">\'+esc(it.name)+\'</span><span class="tv-time">\'+esc(it.start)+\' \\u2013 \'+esc(it.end)+\'</span></div>\';\n    if(it.place) h+=\'<div class="tv-place">\'+esc(it.place)+\'</div>\';\n    h+=travelLegHTML(it.out,\'there\',\'arrive\');\n    h+=travelLegHTML(it.back,\'back\',\'arrive home\');\n    if(it.fallback) h+=\'<div class="tv-fallback">\'+esc(it.fallback)+\'</div>\';\n    h+=\'</div>\';\n    return h;\n  }).join(\'\');\n}\n'
_new_render_travel = '/* canonical travel (oz dec 26, 2026): render the endpoint\'s\n   chains/chosen/return_chain and its generated_at, in local time.\n   no route math in the shell; snapshot items without chains keep\n   the legacy out/back rendering. tap an event row (travel block or\n   coming-up list) for directions; other ranked chains collapsed. */\nfunction travelChainHTML(chain,dir,arriveWord){\n  if(!chain) return \'<div class="tv-leg"><span class="tv-dir">\'+dir+\'</span><span class="tv-unv">bus time couldn’t be verified</span></div>\';\n  var buses=\'\';\n  if(chain.legs && chain.legs.length){\n    buses=chain.legs.map(function(b){\n      return \'<div class="tv-bus">bus \'+esc(b.route)+\' departs \'+esc(b.depart)+\' from \'+esc(b.from)+\' · arrives \'+esc(b.arrive)+\' at \'+esc(b.to)+(b.realtime?\' · live\':\'\')+\'</div>\';\n    }).join(\'\');\n  }\n  var s=\'<div class="tv-leg"><span class="tv-dir">\'+dir+\'</span><span>leave \'+esc(chain.leave)+\' · \'+arriveWord+\' \'+esc(chain.arrive_at)+\'</span></div>\'+buses;\n  if(chain.reasons && chain.reasons.length) s+=\'<div class="tv-note">\'+esc(chain.reasons.join(\' · \'))+\'</div>\';\n  else if(chain.note) s+=\'<div class="tv-note">\'+esc(chain.note)+\'</div>\';\n  return s;\n}\nfunction travelGeneratedHTML(t){\n  if(!t || !t.generated_at) return \'\';\n  var gd=new Date(t.generated_at);\n  if(isNaN(gd)) return \'\';\n  var hm=String(gd.getHours()).padStart(2,\'0\')+\':\'+String(gd.getMinutes()).padStart(2,\'0\');\n  var stale=(Date.now()-gd.getTime())>30*60*1000;\n  return \'<div class="tv-place">\'+(stale?\'times from \'+hm+\' — may be out of date\':\'updated \'+hm)+\'</div>\';\n}\nfunction openTravelPopout(idx){\n  var t=(typeof DATA!==\'undefined\' && DATA) ? DATA.travel : null;\n  var it=t && t.items ? t.items[idx] : null;\n  if(!it) return;\n  var dlg=document.getElementById(\'travelPop\');\n  if(!dlg){\n    dlg=document.createElement(\'dialog\');\n    dlg.id=\'travelPop\'; dlg.className=\'tv-pop\';\n    document.body.appendChild(dlg);\n    dlg.addEventListener(\'click\',function(e){ if(e.target===dlg) dlg.close(); });\n  }\n  var h=\'<button class="tv-pop-x" type="button" aria-label="close">×</button>\';\n  h+=\'<div class="tv-name">\'+esc(it.name)+\'</div>\';\n  h+=\'<div class="tv-time">\'+esc(it.start)+(it.end?\' – \'+esc(it.end):\'\')+\'</div>\';\n  if(it.place) h+=\'<div class="tv-place">\'+esc(it.place)+\'</div>\';\n  h+=travelGeneratedHTML(t);\n  if(Array.isArray(it.chains) && it.chains.length){\n    h+=\'<div class="tv-pop-h">directions</div>\';\n    h+=travelChainHTML(it.chains[it.chosen],\'there\',\'arrive\');\n    var others=it.chains.filter(function(c,i){ return i!==it.chosen; });\n    if(others.length){\n      h+=\'<div class="tv-pop-h">other ways</div>\';\n      h+=others.map(function(c){\n        return \'<details class="tv-alt"><summary>leave \'+esc(c.leave)+\' · arrive \'+esc(c.arrive_at)+\n          (c.reasons&&c.reasons.length?\' · \'+esc(c.reasons.join(\' · \')):\'\')+\'</summary>\'+\n          travelChainHTML(c,\'there\',\'arrive\')+\'</details>\';\n      }).join(\'\');\n    }\n    if(it.return_chain){\n      h+=\'<div class="tv-pop-h">getting back</div>\';\n      h+=travelChainHTML(it.return_chain,\'back\',\'arrive home\');\n      var rOthers=(it.return_chains||[]).filter(function(c){ return c!==it.return_chain; });\n      h+=rOthers.map(function(c){\n        return \'<details class="tv-alt"><summary>leave \'+esc(c.leave)+\' · arrive home \'+esc(c.arrive_at)+\n          (c.reasons&&c.reasons.length?\' · \'+esc(c.reasons.join(\' · \')):\'\')+\'</summary>\'+\n          travelChainHTML(c,\'back\',\'arrive home\')+\'</details>\';\n      }).join(\'\');\n    }\n  } else {\n    h+=travelLegHTML(it.out,\'there\',\'arrive\');\n    h+=travelLegHTML(it.back,\'back\',\'arrive home\');\n  }\n  if(it.fallback) h+=\'<div class="tv-fallback">\'+esc(it.fallback)+\'</div>\';\n  dlg.innerHTML=h;\n  dlg.querySelector(\'.tv-pop-x\').addEventListener(\'click\',function(){ dlg.close(); });\n  if(typeof dlg.showModal===\'function\') dlg.showModal();\n  else dlg.setAttribute(\'open\',\'\');\n}\n/* event rows are the tap surface: travel rows carry their index;\n   coming-up rows match a travel item by title/start at tap time. */\ndocument.addEventListener(\'click\',function(e){\n  var row=e.target.closest ? e.target.closest(\'[data-travel-idx]\') : null;\n  if(row){ openTravelPopout(Number(row.getAttribute(\'data-travel-idx\'))); return; }\n  var ev=e.target.closest ? e.target.closest(\'#agenda .ev\') : null;\n  if(!ev) return;\n  var t=(typeof DATA!==\'undefined\' && DATA) ? DATA.travel : null;\n  if(!t || !t.items) return;\n  var text=(ev.textContent||\'\').toLowerCase();\n  var idx=t.items.findIndex(function(it){\n    return text.indexOf(String(it.name).toLowerCase())>=0 ||\n      (it.start && text.indexOf(it.start)>=0 &&\n       String(it.name).toLowerCase().split(\' \').some(function(w){ return w.length>3 && text.indexOf(w)>=0; }));\n  });\n  if(idx>=0) openTravelPopout(idx);\n});\nfunction renderTravel(){\n  var sec=document.getElementById(\'travelSec\'); if(!sec) return;\n  var t=(typeof DATA!==\'undefined\' && DATA) ? DATA.travel : null;\n  var items=(t && t.items) ? t.items : [];\n  travelHasData = items.length>0;\n  if(!travelHasData){ sec.style.display=\'none\'; return; }\n  sec.style.display=\'\';\n  document.getElementById(\'travelCount\').textContent = items.length+(items.length===1?\' trip\':\' trips\');\n  var body=document.getElementById(\'travelBody\'); if(!body) return;\n  body.innerHTML = travelGeneratedHTML(t) + items.map(function(it,idx){\n    var h=\'<div class="tv-row" data-travel-idx="\'+idx+\'" role="button" tabindex="0"><div class="tv-top"><span class="tv-name">\'+esc(it.name)+\'</span><span class="tv-time">\'+esc(it.start)+(it.end?\' – \'+esc(it.end):\'\')+\'</span></div>\';\n    if(it.place) h+=\'<div class="tv-place">\'+esc(it.place)+\'</div>\';\n    if(Array.isArray(it.chains)){\n      h+=travelChainHTML(it.chains[it.chosen],\'there\',\'arrive\');\n      if(it.return_chain) h+=travelChainHTML(it.return_chain,\'back\',\'arrive home\');\n      else if(it.end) h+=travelChainHTML(null,\'back\',\'arrive home\');\n    } else {\n      h+=travelLegHTML(it.out,\'there\',\'arrive\');\n      h+=travelLegHTML(it.back,\'back\',\'arrive home\');\n    }\n    if(it.fallback) h+=\'<div class="tv-fallback">\'+esc(it.fallback)+\'</div>\';\n    h+=\'</div>\';\n    return h;\n  }).join(\'\');\n}\n'
assert _old_render_travel in js or _new_render_travel in js, 'renderTravel shape moved in export js'
js = js.replace(_old_render_travel, _new_render_travel)
assert 'canonical travel (oz dec 26, 2026)' in js, 'canonical travel rewrite missing'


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
    '<p class="wsub" id="githubSub">latest commit on each repo</p>')

# Dec 7, 2026: the artifact now HAS the CAD/PEMS card, first in <main> (ported Dec 7).
# the shell uses the export's card as-is — no insert. a missing card means the
# artifact regressed: fail loudly instead of silently placing it last.
assert 'id="cadpemsSec"' in body, 'CAD/PEMS card missing from export — the artifact port is the source of truth'
# Dec 9, 2026: same fail-loud rule for the travel card.
assert 'id="travelSec"' in body, 'travel card missing from export — the artifact port is the source of truth'
# travel block near top (oz dec 26, 2026): directly under today-at-
# a-glance in the main column, above the rail/projects on mobile.
import re as _re
_tm = _re.search(r'\n      <section class="wide-sec" id="travelSec".*?\n      </section>\n', body, _re.S)
assert _tm, 'travel section shape moved in export body'
_tblock = _tm.group(0)
body = body[:_tm.start()] + '\n' + body[_tm.end():]
_g = body.index('id="glanceSec"')
_gend = body.index('</section>', _g) + len('</section>')
body = body[:_gend] + '\n' + _tblock.strip() + '\n' + body[_gend:]

# Dec 26, 2026 (oz): tell-not-show copy sweep. finished copy shows the
# thing itself; it does not narrate what a section is for, how it works,
# or that it updates. each replacement fails loud if the export shape
# moves, so a morning rebuild cannot silently restore the gloss.
_copy_body = [
    ('<p class="sub">everything your Muse is doing for you today</p>', ''),
    ('<p class="task-location-sub">Pending your input or work.</p>', ''),
    ('<p class="task-location-sub">Working, waiting, or watching &mdash; not waiting on you.</p>', ''),
    ('<p class="et">A little space for what&rsquo;s next.</p>\n        <p>Nothing matches this view right now.</p>',
     '<p class="et">nothing matches.</p>'),
    ('>Choose something to track</button>', '>reset</button>'),
    ('<p class="pd">4 &times; 4 &middot; A minute for you</p>', '<p class="pd">4 &times; 4</p>'),
    ('<p class="wsub">leave times and buses for today&rsquo;s appointments, both ways</p>', ''),
    ('<span id="builtFor"></span><span class="dot">&middot;</span><span>A snapshot of your day &middot; Updates when Muse republishes</span>',
     '<span id="builtFor"></span>'),
    ('placeholder="Find something I&rsquo;m tracking&hellip;" aria-label="Find something I&rsquo;m tracking"',
     'placeholder="search" aria-label="search"'),
]
for _a, _b in _copy_body:
    assert _a in body, 'copy sweep: body string moved: ' + _a[:60]
    body = body.replace(_a, _b)
_copy_js = [
    ("' stalled or blocked \\u2014 stalled and blocked projects first.'", "' stalled or blocked.'"),
    ("'Latest commit on each repo \\u00B7 snapshot from GitHub'", "'latest commit on each repo'"),
    ('"daily check-in around noon \\u00B7 eight dimensions, each 0\\u201310, plus pems \\u2014 physical, emotional, mental, spiritual \\u00B7 " + start + " to " + end + " \\u00B7 full history mirrors the tracker."',
     'start + " to " + end'),
    ("'<p class=\"shared-empty\">Spaces shared with you can appear here.</p>'",
     "'<p class=\"shared-empty\">nothing shared right now.</p>'"),
    ("4 \\u00D7 4 \\u00B7 A minute for you", "4 \\u00D7 4"),
    ("document.getElementById('builtFor').textContent = 'Built for ' + (DATA.profile.name || 'you');",
     "document.getElementById('builtFor').textContent = '';"),
]
for _a, _b in _copy_js:
    assert _a in js, 'copy sweep: js string moved: ' + _a[:60]
    js = js.replace(_a, _b)
# battery graph note: five sentences of mechanism -> the two facts a
# reader needs (tap to isolate, window/break rule).
_batt = re.search(r'body\.appendChild\(el\(\'<p class="note">one graph, split in half.*?</p>\'\)\);', js, re.S)
assert _batt, 'copy sweep: battery note shape moved'
js = js.replace(_batt.group(0),
    "body.appendChild(el('<p class=\"note\">tap a chip to isolate its series \\u00B7 30 days, oldest left \\u00B7 lines break across gaps over 36 hours</p>'));")
assert 'tell-not-show' not in body  # marker sanity, never rendered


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
    <button type="button" id="passkeyBtn" class="hidden">unlock with passkey</button>
    <p class="gate-passkey-note hidden" id="passkeyNote">passkeys here are per-surface (this host only) and resident (discoverable/synced). if this phone offers none, the desktop credential may be platform-bound and non-synced (windows hello, or a browser profile that does not sync here) &mdash; unlock with the passcode, then enroll once on this phone with a synced provider (icloud, google, or your password manager).</p>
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
# passkey enrollment (dec 17, 2026): topbar button, shown by auth_js
# only when webauthn exists; enrollment requires a live session.
body = body.replace('<button class="btn" id="themeBtn"',
  '<button class="btn hidden" id="passkeyEnrollBtn" type="button">enroll passkey</button>\n    '
  '<button class="btn" id="themeBtn"', 1)
assert 'id="passkeyEnrollBtn"' in body, 'passkey enroll injection failed'

refresh_css = """
/* ---- refresh button (dec 13, 2026): 44px touch target in web-app mode ---- */
.topbar .refresh-btn{min-height:44px;min-width:44px;cursor:pointer;font-family:inherit}
.topbar .refresh-btn:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
.topbar .refresh-btn[disabled]{opacity:.6;cursor:default}
.topbar .refresh-btn.refreshing svg{animation:dash-refresh-spin .8s linear infinite}
@keyframes dash-refresh-spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.topbar .refresh-btn.refreshing svg{animation:none}}/* ---- phone width (oz, dec 18, 2026): only the kanban strip may
   scroll horizontally; page/topbar/cards must fit the viewport ---- */
/* dec 18 16:03 ios regression: overflow-x:clip alone does not
   lock horizontal pan on ios safari when fixed/transformed pet
   layers extend past the viewport. hidden fallback first, then
   clip; overscroll + touch-action lock the pan itself. only the
   kanban strip may scroll sideways. */
html,body{overflow-x:hidden;overflow-x:clip;max-width:100%;overscroll-behavior-x:none}
body{position:relative;width:100%}
.wrap{width:100%;max-width:min(1240px,100%)}
.layout,.rail,.groups,.board-subgroups,.readout{min-width:0}
.layout>*,.rail>*,.groups>*,.board-subgroups>*{min-width:0}
.sheet,.overlay{max-width:100%}
pre,code{max-width:100%;overflow-wrap:anywhere}
@media (max-width:640px){
  html,body{touch-action:pan-y pinch-zoom}
  .kanban-strip,[data-kanban]{touch-action:pan-x pan-y}
  .rail,.groups{grid-template-columns:minmax(0,1fr)}
  .readout{grid-template-columns:repeat(2,minmax(0,1fr))}
}
img,canvas,video,svg{max-width:100%}
.pills,.week-strip{flex-wrap:wrap;overflow-x:visible}
.table-scroll{overflow-x:visible}
.table-scroll table{max-width:100%}
.chips{flex-wrap:wrap}
.topbar{flex-wrap:wrap}
.topbar .btn{min-width:0}
@media (max-width:640px){
  .wrap{padding:0 12px 22px}
  .topbar{gap:6px;justify-content:stretch}
  .topbar .btn{flex:1 1 0;padding:0 6px;font-size:12px;gap:5px;justify-content:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-height:44px}
  .topbar .refresh-btn{flex:0 0 44px;font-size:0}
  .topbar #passkeyEnrollBtn{flex:1.5 1 0}
  .intro h1{overflow-wrap:break-word}
  .dash-pet{width:min(104px,28vw)!important;margin-left:10px!important}
  .layout,.groups,.board-subgroups{grid-template-columns:minmax(0,1fr)}
  .wcard,.gcard,.rcard,.board-section{max-width:100%}
  .readout{grid-template-columns:repeat(2,minmax(0,1fr))}
  .chart-wrap{padding:12px 6px 6px}
}
"""
counts_js = """
/* sober/nicotine counts (oz, dec 18 2026): client-side only. start
   dates are the only data; the browser computes day numbers at render
   everywhere they appear. server/snapshot/stored text never carries a
   baked count into the display — this rewrites the display copy from
   the dates on every render. only future change = edit a start date. */
var SOBER_START = '2026-09-14'; /* day 1 */
var NICOTINE_START = '2026-11-03'; /* day 1 */
function applyDerivedCounts(){
  if(!DATA) return;
  var today = chicagoTodayUtc();
  var sober = streakDay(SOBER_START, today);
  var nic = streakDay(NICOTINE_START, today);
  if(sober == null || nic == null) return;
  (DATA.modules || []).forEach(function(mod){
    if(mod.kind !== 'streak') return;
    mod.soberStart = SOBER_START; mod.nicotineStart = NICOTINE_START;
    mod.title = sober + (sober === 1 ? ' day sober' : ' days sober');
    mod.detail = nic + ' days nicotine-free';
  });
  DATA.basics = ['Sober day ' + sober, 'Nicotine-free day ' + nic].concat(
    (DATA.basics || []).filter(function(b){ return !/sober|nicotine/i.test(b); }));
  (DATA.groups || []).forEach(function(g){
    (g.items || []).forEach(function(it){
      if(it.id === 'sober-glance'){
        it.summary = sober + ' days sober \u00B7 nicotine-free day ' + nic;
        it.details = 'sober since Sep 14, 2026 \u00B7 nicotine-free since Nov 3, 2026';
      } else if(it.id === 'quit'){
        it.summary = 'Day ' + nic + ' nicotine-free.';
      }
    });
  });
  (DATA.projects || []).forEach(function(pr){
    if(pr.id === 'sober-glance') pr.where = sober + ' days sober \u00B7 nicotine-free day ' + nic;
  });
}
(function(){
  var origRenderAll = renderAll;
  renderAll = function(){ applyDerivedCounts(); origRenderAll(); };
})();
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

travel_css = """
.tv-row[data-travel-idx]{cursor:pointer}
#agenda .ev{cursor:pointer}
.tv-pop{border:1px solid var(--line);border-radius:14px;background:var(--card,var(--bg));color:inherit;max-width:min(92vw,480px);width:92vw;max-height:86vh;overflow:auto;padding:18px}
.tv-pop::backdrop{background:rgba(0,0,0,.45)}
.tv-pop-x{float:right;border:none;background:none;font-size:22px;line-height:1;cursor:pointer;color:inherit;min-width:44px;min-height:44px}
.tv-pop-h{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;color:var(--muted);margin:16px 0 2px}
.tv-alt{border-top:1px solid var(--line);padding:8px 0}
.tv-alt summary{cursor:pointer;font-size:13px;padding:6px 0;min-height:32px}

/* ---- per-bus leg lines (oz, dec 24, 2026): indented under the
   leave/arrive line, wraps inside the card at phone width ---- */
.tv-bus{font-size:12.5px;color:var(--muted);margin:2px 0 0 8px;padding-left:10px;border-left:2px solid var(--line);overflow-wrap:break-word}
"""

def travel_refresh_js(endpoint):
    # Dec 24, 2026 (oz): travel updates through the day. the data
    # routes recompute travel at request time (GTFS-RT overlay, 90s
    # server cache), but an open page fetched once and sat stale.
    # refetch the shell's own data endpoint every 5 min while
    # visible (and on return to visible after a minute away),
    # re-render only the travel section when it changed — no
    # renderAll, no scroll/expanded-state disruption. silent
    # failure keeps the last good travel. DATA null / app hidden
    # (auth gate up) = no fetch, so it cannot fight the gate.
    return """
/* travel live refresh (oz dec 24, 2026): refetch this shell's data
   endpoint every 5 min while visible; re-render only travel when
   it changed. silent failure keeps last good; gate up = no fetch. */
(function(){
  var TRAVEL_ENDPOINT = '__TRAVEL_ENDPOINT__';
  var inFlight = false, lastFetch = Date.now();
  function refreshTravel(){
    if(inFlight || document.hidden) return;
    if(typeof DATA === 'undefined' || !DATA) return;
    var app = document.getElementById('app');
    if(app && app.classList.contains('hidden')) return;
    inFlight = true;
    fetch(TRAVEL_ENDPOINT, {credentials:'same-origin', cache:'no-store'})
      .then(function(r){ if(!r.ok) throw new Error('server said ' + r.status); return r.json(); })
      .then(function(j){
        var d = (j && j.data) || j;
        if(!d || !d.travel) return;
        var travel = (typeof lowerOz === 'function') ? lowerOz(d.travel) : d.travel;
        if(JSON.stringify(travel) !== JSON.stringify(DATA.travel)){
          DATA.travel = travel;
          renderTravel();
        }
      })
      .catch(function(){ /* keep last good travel */ })
      .then(function(){ inFlight = false; lastFetch = Date.now(); });
  }
  setInterval(refreshTravel, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', function(){
    if(!document.hidden && Date.now() - lastFetch > 60 * 1000) refreshTravel();
  });
})();
""".replace('__TRAVEL_ENDPOINT__', endpoint)


# tacitus pet (oz, dec 16 2026): shared module vendored at
# assets/pet.js (source ozmos343/themes pet.js, byte-identical);
# theme-responsive features + per-theme toy, quiet in the intro
# header. selector already has a visible button here, so pokes
# gate nothing. view body derives from body, so both shells get him.
assert '<header class="intro">' in body, 'intro header missing from export body'
body = body.replace('  <header class="intro">\n',
  '  <header class="intro" style="overflow:hidden">\n'
  '    <figure class="dash-pet" style="float:right;margin:0 0 8px 16px;text-align:center;width:min(132px,30vw)">\n'
  '      <canvas id="dash-pet" width="264" height="264" data-casu-pet data-pet-page="dashboard" data-pet-battery data-cols="36" data-texture="ascii-rainbow" tabindex="0" role="button" title="tacitus. poke him, drag his toy." aria-label="tacitus, a sentient ascii-rainbow smudge. press enter to poke him" style="width:100%;height:auto;aspect-ratio:1;touch-action:none;cursor:pointer;display:block"></canvas>\n'
  '      <figcaption data-pet-caption style="font-size:11px;color:var(--muted)">tacitus. he changes with the theme.</figcaption>\n'
  '    </figure>\n'
  '<script src="/assets/pet.js" defer></script>\n', 1)
assert 'id="dash-pet"' in body, 'pet injection failed'

# affect readout (track-1 slice B, shadow only, dec 21 2026): tacitus
# state in the today-at-a-glance section, gated shell only. the
# container rides in body so glance collapse covers it; view_body
# strips it below (public /view never carries affect, same rule as
# toast/customize) and affect_css/affect_js join only the gated
# assembly. data comes from DATA.affect (authed /api/dashboard/data,
# server-fetched in _sections-live.js); absent data = hidden, fetch
# failure = neutral unavailable line, never fake numbers.
assert '<div class="chips" id="chips"></div>' in body, 'glance chips missing from export body'
body = body.replace('<div class="chips" id="chips"></div>',
  '<div class="chips" id="chips"></div>\n        <div class="affect" id="affectReadout" hidden></div>', 1)
assert 'id="affectReadout"' in body, 'affect readout injection failed'

affect_css = """
/* ---- affect readout (track-1 shadow, dec 21 2026): labels + arrows
   + words, never color alone (protanomaly); 2-col minmax(0,1fr) grid
   so 390px never overflows ---- */
.affect{margin-top:12px;border-top:1px dashed var(--line);padding-top:10px;min-width:0}
.affect-head{font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1px;margin:0 0 8px;overflow-wrap:break-word}
.affect-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 14px}
.affect-dim{display:flex;flex-wrap:wrap;gap:2px 6px;align-items:baseline;min-width:0;font-size:13px}
.affect-dim .al{color:var(--muted);overflow-wrap:anywhere}
.affect-dim .ap{font-weight:700}
.affect-dim .ae{color:var(--muted);font-size:11px}
.affect-cross{margin:8px 0 0;padding:0;list-style:none;font-size:13px}
.affect-cross li{overflow-wrap:break-word}
.affect-meta{margin:8px 0 0;font-size:12px;color:var(--muted);overflow-wrap:break-word}
@media (max-width:640px){.affect-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
"""

affect_js = """
/* affect readout (track-1 slice B, shadow only, dec 21 2026):
   renders DATA.affect from the authed data route. shadow-labeled,
   generated-at shown, stale named past stale_after_seconds (server
   computes stale; the label here just says it). percentages carry
   labels and threshold arrows, never color alone. unavailable =
   neutral line with last-read time, no numbers invented. */
var AFFECT_ORDER = ['uncertainty','friction','staleness','load','momentum','unexamined_agreement'];
function affectTime(iso){
  if(!iso) return 'never';
  try{
    return new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(iso));
  }catch(e){ return String(iso); }
}
function renderAffect(){
  var el = document.getElementById('affectReadout');
  if(!el) return;
  var a = DATA && DATA.affect;
  if(!a){ el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  var shadowTag = a.shadow === false ? '' : ' \\u2014 shadow, not in force';
  if(!a.available){
    el.innerHTML = '<p class="affect-head">tacitus affect' + shadowTag + '</p>'
      + '<p class="affect-meta">state unavailable, last read ' + esc(affectTime(a.lastReadAt)) + '</p>';
    return;
  }
  var crossed = {};
  (a.crossings || []).forEach(function(c){ crossed[c.dim] = c; });
  var cells = AFFECT_ORDER.map(function(dim){
    var label = dim === 'unexamined_agreement' ? 'agreement' : dim;
    var pct = a.percentages ? a.percentages[dim] : null;
    var d = (a.dimensions && a.dimensions[dim]) || {};
    var arrow = crossed[dim] ? ' \\u2191' : '';
    var ev = [];
    if(d.evidence != null) ev.push(d.evidence + ' ev');
    if(d.confidence) ev.push(d.confidence);
    return '<div class="affect-dim"><span class="al">' + esc(label) + '</span>'
      + '<span class="ap">' + esc(pct == null ? '?' : pct + '%') + arrow + '</span>'
      + (ev.length ? '<span class="ae">' + esc(ev.join(' \\u00B7 ')) + '</span>' : '')
      + '</div>';
  }).join('');
  var cross = (a.crossings || []).length
    ? '<ul class="affect-cross">' + a.crossings.map(function(c){
        return '<li>' + esc(c.text) + '</li>'; }).join('') + '</ul>'
    : '';
  var meta = 'generated ' + affectTime(a.generatedAt)
    + (a.stale ? ' \\u2014 stale (past ' + Math.round((a.staleAfterSeconds || 3600) / 60) + ' min window)' : '')
    + (a.eventsConsidered != null ? ' \\u00B7 ' + a.eventsConsidered + ' events' : '')
    + (a.note ? ' \\u00B7 ' + a.note : '');
  el.innerHTML = '<p class="affect-head">tacitus affect' + shadowTag + (a.stale ? ' \\u00B7 stale' : '') + '</p>'
    + '<div class="affect-grid">' + cells + '</div>' + cross
    + '<p class="affect-meta">' + esc(meta) + '</p>';
}
(function(){
  var origRenderAll = renderAll;
  renderAll = function(){ origRenderAll(); renderAffect(); };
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

/* passkey (dec 17, 2026): webauthn alongside the passcode gate;
   passcode stays as fallback. rp casuconsulto.click. enrollment only
   from a signed-in dash (topbar button); sign-in from the gate.
   shared cross-device shape (oz dec 20, 2026): residentKey required,
   transports [internal, hybrid] preserved end-to-end so desktop
   offers the cross-device qr path; a platform-bound non-synced
   desktop credential not appearing on the phone is explained in
   the gate note + failure copy, never a silent fail. */
function b64uToBuf(s){s=String(s).replace(/-/g,'+').replace(/_/g,'/');while(s.length%4)s+='=';var bin=atob(s),b=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++)b[i]=bin.charCodeAt(i);return b.buffer;}
function bufToB64u(buf){var b=new Uint8Array(buf),s='';for(var i=0;i<b.length;i++)s+=String.fromCharCode(b[i]);return btoa(s).replace(/\\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
function passkeyTransports(reported){var out=['internal','hybrid'];(reported||[]).forEach(function(t){if(typeof t==='string'&&out.indexOf(t)===-1)out.push(t);});return out;}
function passkeyDescriptors(list){(list||[]).forEach(function(c){c.id=b64uToBuf(c.id);c.transports=passkeyTransports(c.transports);});return list;}
var PASSKEY_NOT_SYNCED='no passkey was offered on this device. a passkey enrolled on desktop in a platform-bound, non-synced provider (windows hello, or a browser profile that does not sync to this phone) cannot appear here. unlock with the passcode, then enroll once on this phone with a synced provider (icloud, google, or your password manager) \u2014 that resident credential is for this surface and syncs from there.';
async function passkeyCall(payload){
  var res=await fetch('/api/dashboard/passkey',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  var j={};try{j=await res.json();}catch(e){}
  if(!res.ok)throw new Error(j.error||('server said '+res.status));
  return j;
}
(function(){
  if(!window.PublicKeyCredential||!navigator.credentials)return;
  var note=document.getElementById('passkeyNote');if(note)note.classList.remove('hidden');
  var btn=document.getElementById('passkeyBtn');
  if(btn){btn.classList.remove('hidden');btn.addEventListener('click',async function(){
    gateError('');btn.disabled=true;
    try{
      var o=await passkeyCall({action:'login-options'});
      var opts=o.options;opts.challenge=b64uToBuf(opts.challenge);
      opts.allowCredentials=passkeyDescriptors(opts.allowCredentials||[]);
      var cred;
      try{cred=await navigator.credentials.get({publicKey:opts});}
      catch(e){if(e&&(e.name==='NotAllowedError'||e.name==='AbortError'))throw new Error(PASSKEY_NOT_SYNCED);throw e;}
      await passkeyCall({action:'login',token:o.token,credential:{id:cred.id,response:{clientDataJSON:bufToB64u(cred.response.clientDataJSON),authenticatorData:bufToB64u(cred.response.authenticatorData),signature:bufToB64u(cred.response.signature)}}});
      await loadData(true);
    }catch(e){gateError('passkey sign-in failed — '+errText(e)+'. passcode still works.');}
    finally{btn.disabled=false;}
  });}
  var enroll=document.getElementById('passkeyEnrollBtn');
  if(enroll){enroll.classList.remove('hidden');enroll.addEventListener('click',async function(){
    enroll.disabled=true;
    try{
      var o=await passkeyCall({action:'register-options'});
      var opts=o.options;opts.challenge=b64uToBuf(opts.challenge);opts.user.id=b64uToBuf(opts.user.id);
      opts.excludeCredentials=passkeyDescriptors(opts.excludeCredentials||[]);
      opts.authenticatorSelection=opts.authenticatorSelection||{};
      opts.authenticatorSelection.residentKey='required';
      opts.authenticatorSelection.requireResidentKey=true;
      var cred;
      try{cred=await navigator.credentials.create({publicKey:opts});}
      catch(e){
        if(e&&e.name==='InvalidStateError')throw new Error('this authenticator already holds a casuconsulto.click passkey \u2014 try unlock with passkey; if the phone offers nothing, enroll here with a synced provider (icloud, google, or your password manager)');
        if(e&&(e.name==='NotAllowedError'||e.name==='AbortError'))throw new Error('enrollment cancelled, or no resident (discoverable, synced) credential could be created here \u2014 pick a synced provider (icloud, google, or your password manager) when asked where to save it');
        throw e;
      }
      var transports=[];try{if(cred.response.getTransports)transports=cred.response.getTransports();}catch(e){}
      var r=await passkeyCall({action:'register',token:o.token,label:navigator.platform||'',transports:passkeyTransports(transports),credential:{id:cred.id,response:{clientDataJSON:bufToB64u(cred.response.clientDataJSON),attestationObject:bufToB64u(cred.response.attestationObject)}}});
      enroll.textContent=r.already?'passkey already enrolled':'passkey enrolled ✓';
      enroll.title='resident casuconsulto.click passkey; it syncs only if the provider you saved it in syncs (icloud, google, password manager) \u2014 a platform-bound desktop credential will not appear on the phone';
    }catch(e){enroll.textContent='passkey enroll failed: '+errText(e);}
    finally{enroll.disabled=false;}
  });}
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
<meta name="description" content="your muse dash — oz's personal dashboard. passcode-gated." />
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png" />
<title>your muse dash</title>
""" + head_theme_script + """<style>
""" + export_css + extra_vars + gate_css + cad_css + refresh_css + travel_css + affect_css + """</style>
""" + EMBED_HEAD + """</head>
<body>
""" + gate_html + body + """<script>
"use strict";
/* shell only \\u2014 no dashboard data lives in this file. everything below
   renders from the JSON returned by GET /api/dashboard/data after auth.
   layout, colours, copy and rendering logic are a faithful copy of the
   in-app muse dash artifact (slug your-muse-dash),
   plus the passcode gate and the CAD/PEMS section (shell additions). */
""" + js + cad_js + counts_js + refresh_js + travel_refresh_js('/api/dashboard/data') + affect_js + auth_js + """</script>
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
assert 'og:title' in html and 'rel="canonical"' in html and 'href="data:,"' not in html, 'gated shell lost casu embed identity (casu.json)'
# login hardening (dec 11, 2026): trim on submit, error banner above the
# form, loadData never silent.
assert ".value.trim()" in html, 'gated shell lost passcode trim'
assert html.index('id="gateErr"') < html.index('id="gateForm"'), 'gate error must sit above the form'
assert 'failed to render' in html and "session didn't stick" in html, 'gated shell lost visible load-failure errors'
assert 'per-bus depart/arrive (oz dec 24, 2026)' in html, 'gated shell lost per-bus travel legs'
assert 'canonical travel (oz dec 26, 2026)' in html, 'gated shell lost canonical travel rendering'
assert 'travel live refresh (oz dec 24, 2026)' in html and "TRAVEL_ENDPOINT = '/api/dashboard/data'" in html, 'gated shell lost travel live refresh'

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
# affect readout is authed-only (dec 21 2026): strip the container
# from the public body entirely, not a CSS hide.
_aff = re.search(r'<div class="affect" id="affectReadout" hidden></div>', view_body)
assert _aff, 'affect readout container not found in body'
view_body = view_body.replace(_aff.group(0), '', 1)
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
<meta name="description" content="your muse dash — read-only view." />
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png" />
<title>your muse dash (read-only)</title>
""" + head_theme_script + """<style>
""" + export_css + extra_vars + view_css + cad_css + refresh_css + travel_css + """</style>
""" + EMBED_HEAD + """</head>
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
""" + js + cad_js + counts_js + refresh_js + travel_refresh_js('/api/dashboard/view-data') + view_js + """</script>
</body>
</html>
"""

assert 'window.DASH_READONLY = true;' in view_html, 'view shell missing DASH_READONLY flag'
assert 'id="gate"' not in view_html and 'gateForm' not in view_html, 'view shell must not contain gate markup'
assert 'affectReadout' not in view_html and 'renderAffect' not in view_html, 'view shell must not contain the authed-only affect readout'
assert 'DASHBOARD_' not in view_html, 'view shell must not contain DASHBOARD_ env names'
assert '/api/dashboard/view-data' in view_html, 'view shell missing view-data wiring'
assert 'per-bus depart/arrive (oz dec 24, 2026)' in view_html, 'view shell lost per-bus travel legs'
assert 'canonical travel (oz dec 26, 2026)' in view_html, 'view shell lost canonical travel rendering'
assert 'travel live refresh (oz dec 24, 2026)' in view_html and "TRAVEL_ENDPOINT = '/api/dashboard/view-data'" in view_html, 'view shell lost travel live refresh'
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
assert 'og:title' in view_html and 'rel="canonical"' in view_html and 'href="data:,"' not in view_html, 'view shell lost casu embed identity (casu.json)'
open(VIEW_SHELL, 'w', encoding='utf-8').write(view_html)
print('wrote', VIEW_SHELL, len(view_html), 'chars')
