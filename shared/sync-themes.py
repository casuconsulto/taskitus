#!/usr/bin/env python3
"""copy the theme adoption files to opted-in hub-language properties.

shared/css/themes-hub.css + shared/js/theme-selector.js are the
single source; each adopter gets copies under assets/shared/
(the path its index.html links) plus the vendored font set under
assets/fonts/: full faces from gigglebitch/assets/fonts
(provenance in that dir's FONTS.md) and the 17 subset faces from
the themes repo fonts/ (~/workspace/themes/fonts, canonical
there; dec 16 2026 fonts everywhere — themes-hub.css references
subsets first, full faces for out-of-range glyphs). only properties listed in ADOPTERS are touched —
unlike sync-shared.py this never rewrites living-background or
theme-toggle copies, so it is safe around other chats' dirty work.

usage: python3 sync-themes.py [--check] [property ...]
"""
import hashlib, os, shutil, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHARED = os.path.join(ROOT, "shared")
FONT_SRC = os.path.join(ROOT, "gigglebitch", "assets", "fonts")
SUBSET_SRC = os.path.expanduser("~/workspace/themes/fonts")
ADOPTERS = [
    "projects-hub", "art-plates", "essays-reader", "journal-reader",
    "living-wiki-explorer", "lyrics-database", "markus-mirror",
    "suno-explorer", "ipa-playground", "rhymecrafter",
]
FILES = ["css/themes-hub.css", "js/theme-selector.js"]
FONTS = [
    "gohufont-uni-14.woff2", "bigblueterm-regular.woff2",
    "shuretechmono-regular.woff2", "proggyclean-regular.woff2",
    "3270-regular.woff2", "lekton-regular.woff2", "lekton-bold.woff2",
    "daddytimemono-regular.woff2", "hack-regular.woff2",
    "hack-bold.woff2", "fantasquesansm-regular.woff2",
    "fantasquesansm-bold.woff2", "mononoki-regular.woff2",
    "mononoki-bold.woff2", "symbols-regular.woff2",
    "heavydata-regular.woff2",  # lsdj preferred (dec 13 2026)
    "departuremono-regular.woff2", "monoid-regular.woff2",
    "monoid-bold.woff2",  # famitracker/sunvox preferred (batch)
]
# subset faces, canonical in ~/workspace/themes/fonts (generated
# by tools/subset-fonts.py there); gohu/system/symbols have none.
SUBSETS = [
    "3270-regular-subset.woff2", "bigblueterm-regular-subset.woff2",
    "daddytimemono-regular-subset.woff2",
    "departuremono-regular-subset.woff2",
    "fantasquesansm-bold-subset.woff2",
    "fantasquesansm-regular-subset.woff2",
    "hack-bold-subset.woff2", "hack-regular-subset.woff2",
    "heavydata-regular-subset.woff2", "lekton-bold-subset.woff2",
    "lekton-regular-subset.woff2", "monoid-bold-subset.woff2",
    "monoid-regular-subset.woff2", "mononoki-bold-subset.woff2",
    "mononoki-regular-subset.woff2",
    "proggyclean-regular-subset.woff2",
    "shuretechmono-regular-subset.woff2",
]

def md5(path):
    h = hashlib.md5()
    with open(path, "rb") as f:
        h.update(f.read())
    return h.hexdigest()[:12]

def main():
    check = "--check" in sys.argv
    props = [a for a in sys.argv[1:] if not a.startswith("--")] or ADOPTERS
    bad = 0
    for prop in props:
        pairs = [(os.path.join(SHARED, rel),
                  os.path.join(ROOT, prop, "assets", "shared", rel))
                 for rel in FILES]
        pairs += [(os.path.join(FONT_SRC, fn),
                   os.path.join(ROOT, prop, "assets", "fonts", fn))
                  for fn in FONTS]
        pairs += [(os.path.join(SUBSET_SRC, fn),
                   os.path.join(ROOT, prop, "assets", "fonts", fn))
                  for fn in SUBSETS]
        for src, dst in pairs:
            rel = os.path.relpath(dst, os.path.join(ROOT, prop))
            if check:
                if not os.path.exists(dst):
                    print(f"{prop}: MISSING {rel}"); bad += 1
                elif md5(dst) != md5(src):
                    print(f"{prop}: STALE {rel}"); bad += 1
            else:
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                if not os.path.exists(dst) or md5(dst) != md5(src):
                    shutil.copy2(src, dst)
                    print(f"{prop}: synced {rel}")
    if check:
        print("check clean" if not bad else f"{bad} problem(s)")
        return 1 if bad else 0
    return 0

if __name__ == "__main__":
    sys.exit(main())
