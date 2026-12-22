#!/usr/bin/env python3
"""regenerate shared/css/themes-hub.css from the central themes.

the hub-language properties (hub, plates, essays, journal,
living-wiki, lyrics, markus, suno, ipa, barback, daily) speak the
shared direction-04 css variable vocabulary, so one vendored
stylesheet reskins all of them: every catalogue theme generated
from ozmos343/themes (casuconsulto/themes) with the hub-language
adapter, plus the canonical --theme-* aliases selector.css needs,
the vendored font faces, the data-font stack mapping, and the
material layer (material.css from the themes repo, appended
verbatim at the tail — dec 13 2026 pilot: structure tokens were
emitted as vars nothing rendered, so themes felt like palette
swaps; material.css is the renderer, CONTRACT.md "the material
layer").

usage: python3 build-themes-hub.py [--themes-repo PATH]
then:  python3 sync-themes.py   (copies css/js/fonts to adopters)
contract: CONTRACT.md in the themes repo.
"""

import argparse
import os
import subprocess
import sys

ORDER = [
    "hub", "phosphor", "terminal", "bbs", "classic", "gameboy",
    "c64", "vhs", "paper", "midnight", "synthwave", "studio",
    "helm", "playa",
    # extracted from trackist dec 13 2026, origin trackist; same
    # ids everywhere, so a trackist pick is the same cookie value
    # here (CONTRACT.md, material layer).
    "lsdj", "nanoloop",
    # remaining trackist themes, material batch dec 13 2026.
    "renoise", "fasttracker2", "impulse", "protracker",
    "milky", "famitracker", "deflemask", "sunvox",
]

# font slugs vendored per adopter (assets/fonts/, copied by
# sync-themes.py from gigglebitch's set; provenance there in
# FONTS.md). system needs no file. symbols is fallback-only,
# never a selectable slug.
FONTS = [
    "gohu", "bigblueterm", "shuretechmono", "system", "proggyclean",
    "3270", "lekton", "daddytimemono", "hack", "fantasquesansm",
    "mononoki", "heavydata", "departuremono", "monoid",
]

HEADER = """/* themes-hub.css — vendored from ozmos343/themes (central repo
   casuconsulto/themes) with the hub-language adapter, dec 13 2026
   rollout. all 24 catalogue themes for every hub-language
   property, plus the material layer (material.css from the
   themes repo, appended verbatim at the tail: it binds the
   --theme-* material vars to panels/controls/separators/
   headings/texture, so themes feel different, not palette
   swaps); regenerate, don't hand-edit:
     python3 shared/build-themes-hub.py && python3 shared/sync-themes.py
   link AFTER the property's own site.css/static.css so theme vars
   win. model: theme = reskin, palette = color scheme inside a
   theme, font follows theme. contract: CONTRACT.md (themes repo).
   fonts are self-hosted woff2 in ../../fonts/ relative to this
   file's synced home (assets/shared/css/); no external font loads.
   font faces/stacks are fonts.css from ozmos343/themes fonts/,
   appended verbatim below (subset-first, unicode-range). */

"""

# canonical aliases + font faces/stacks + selector panel + the
# generic structure layer. font files live in each adopter's
# assets/fonts/ (sync-themes.py copies the set there).
TAIL = """
/* canonical --theme-* aliases: selector.css tints itself from
   canonical tokens only; the hub-language adapter speaks hub var
   names, so alias (dashboard-adoption lesson, CONTRACT.md). */
:root{
  --theme-background:var(--bg); --theme-surface:var(--surface);
  --theme-surface-raised:var(--surface-2); --theme-separator:var(--line);
  --theme-border:var(--line); --theme-border-strong:var(--line-strong);
  --theme-dim:var(--dim); --theme-text:var(--ink);
  --theme-muted:var(--muted); --theme-positive:var(--green);
  --theme-warning:var(--amber); --theme-attention:var(--amber-bg);
  --theme-highlight:var(--magenta); --theme-info:var(--cyan);
  --theme-danger:var(--red); --theme-tint:var(--green-bg);
  --theme-tint-active:var(--surface-3);
  --theme-on-positive:var(--accent-ink); --theme-on-info:var(--on-cyan);
  --theme-on-highlight:var(--on-pink);
}
/* structure layer: a theme is a reskin, so structure tokens land
   on the shared chrome, not just colors. --border is the legacy
   shorthand properties consume (border:var(--border)); it speaks
   the panel role now. the full role bindings (controls,
   separators, headings, texture, selection, focus) are
   material.css, appended after this tail by build-themes-hub.py
   — its ::selection uses the generator-rendered
   --theme-selection-bg/fg, replacing the token-name vars
   (--theme-selection-background: highlight/text/…) this tail
   used to substitute raw, which was invalid for most themes. */
:root{--border:var(--theme-card-border-width,2px) var(--theme-border-panel-style,solid) var(--line-strong);}
body{background:var(--bg);color:var(--ink);}
/* selector panel (shared/js/theme-selector.js builds it). */
.casu-theme-panel{position:fixed;inset:auto 0 0 0;z-index:9999;max-height:92dvh;overflow:auto;background:var(--surface);color:var(--ink);border-top:var(--theme-card-border-width,2px) var(--theme-border-panel-style,solid) var(--line-strong);border-radius:var(--theme-radius-sheet,14px) var(--theme-radius-sheet,14px) 0 0;box-shadow:var(--theme-card-shadow,var(--shadow));padding:1rem;}
@media (min-width:720px){.casu-theme-panel{inset:4dvh auto auto 50%;transform:translateX(-50%);width:min(46rem,94vw);max-height:92dvh;border:var(--theme-card-border-width,2px) var(--theme-border-panel-style,solid) var(--line-strong);border-radius:var(--theme-radius-sheet,14px);}}
.casu-theme-panel[hidden]{display:none;}
.casu-theme-panel .casu-theme-head{display:flex;justify-content:space-between;align-items:center;gap:1rem;margin-bottom:.75rem;}
.casu-theme-panel .casu-theme-head h2{margin:0;font-size:1rem;text-transform:lowercase;}
.casu-theme-panel button{min-height:2.75rem;}
.casu-theme-panel .casu-unavailable{color:var(--ink-dim);font-size:.9rem;}
/* hub easter egg: the pet mini-glitch, upper left. poking it
   (theme-selector.js counts) reveals the selector button. */
.casu-pet{position:fixed;top:2px;left:2px;width:56px;height:56px;min-height:56px;display:grid;place-items:center;z-index:9998;background:none;border:0;color:var(--green);font-family:var(--font-mono,monospace);font-size:1rem;line-height:1;padding:0;cursor:pointer;opacity:.85;touch-action:manipulation;-webkit-tap-highlight-color:transparent;}
.casu-pet:hover{opacity:1;}
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--themes-repo",
        default=os.path.expanduser("~/workspace/themes"))
    args = parser.parse_args()
    here = os.path.dirname(os.path.abspath(__file__))
    out = os.path.join(here, "css", "themes-hub.css")
    chunks = [HEADER]
    for theme_id in ORDER:
        definition = os.path.join(
            args.themes_repo, "themes", f"{theme_id}.json")
        result = subprocess.run(
            [sys.executable,
             os.path.join(args.themes_repo, "generate.py"),
             definition, "--adapter", "hub-language"],
            capture_output=True, text=True)
        if result.returncode != 0:
            print(f"error: {theme_id}: {result.stderr.strip()}",
                  file=sys.stderr)
            return 1
        chunks.append(result.stdout)
    chunks.append(TAIL)
    # font layer: canonical subset-first fonts.css from the
    # themes repo (fonts/), appended verbatim like material.css.
    # subset faces (5-42kb) lead every stack; full vendored faces
    # stay in each adopter's assets/fonts/ for out-of-range glyphs.
    fonts_css = os.path.join(args.themes_repo, "fonts", "fonts.css")
    try:
        with open(fonts_css) as f:
            chunks.append(
                "\n/* ==== font layer: fonts/fonts.css from "
                "ozmos343/themes, verbatim ==== */\n" + f.read())
    except OSError as e:
        print(f"error: fonts/fonts.css: {e}", file=sys.stderr)
        return 1
    # material layer: one source, in the themes repo. appended
    # last so its role bindings win over the tail above at equal
    # specificity; a property's own css (linked before this file)
    # overrides it only with higher specificity, which is exactly
    # what the pilot audit looks for (hardcoded 999px/solid).
    material = os.path.join(args.themes_repo, "material.css")
    try:
        with open(material) as f:
            chunks.append(
                "\n/* ==== material layer: material.css from "
                "ozmos343/themes, verbatim ==== */\n" + f.read())
    except OSError as e:
        print(f"error: material.css: {e}", file=sys.stderr)
        return 1
    with open(out, "w") as f:
        f.write("\n".join(chunks))
    print(f"wrote {out} ({len(ORDER)} themes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
