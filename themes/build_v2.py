#!/usr/bin/env python3
"""Generate the v2 directory bundles + manifest (SPEC-V2.md slice 1).

Splits the existing catalogue into per-theme bundles:

    v2/themes/<id>/theme.json   byte copy of themes/<id>.json
    v2/themes/<id>/style.css    generate.py canonical css, verbatim
    v2/manifest.json            picker-facing index (spec schema)

The v1 definitions in themes/<id>.json stay the authoring source of
truth for slice 1; v2/ is generated output, committed like
themes-all.css, and CI checks it is current. Regenerate after any
definition change:

    python3 build_v2.py

Manifest semantics mirror selector/catalogue.mjs (canonical ORDER,
swatch tokens, enter timing, palette/font derivation) so the v1
catalogue and the v2 manifest cannot disagree about a theme; the
node suite cross-checks the two. Unknown theme ids append
alphabetically after ORDER, same rule as the catalogue.

The css hash is sha256(style.css)[:12]; the manifest's css path is
the immutable hashed url the router serves. The hashed file itself
is deliberately NOT written to disk: on vercel a static file at
that path would shadow the router (filesystem wins over rewrites,
the /material.css precedent) and lose the immutable cache header.

`generated` is preserved across regenerations when nothing else in
the manifest changed, so a no-op rebuild is byte-identical and the
CI currency check stays meaningful.
"""

import argparse
import hashlib
import json
import pathlib
import re
import sys
from datetime import datetime, timezone

ROOT = pathlib.Path(__file__).parent
sys.path.insert(0, str(ROOT))

import generate as gen  # noqa: E402  (generate.py, the validator)
from build_themes_all import ORDER  # noqa: E402  (canonical order)

# swatch tokens shown on theme cards — mirror of SWATCH_TOKENS in
# selector/catalogue.mjs; keep the two lists in step.
SWATCH_TOKENS = [
    "background", "surface", "text", "positive", "highlight", "info",
]

HASH_LEN = 12


def css_hash(css_bytes):
    return hashlib.sha256(css_bytes).hexdigest()[:HASH_LEN]


def _time_ms(value):
    """css time string -> ms, mirroring catalogue.mjs enterTiming."""
    if value is None:
        return 0
    text = str(value).strip()
    number = float(re.match(r"[\d.]+", text).group(0))
    ms = number if text.endswith("ms") else number * 1000
    return int(ms) if ms == int(ms) else ms


def enter_timing(theme):
    slot = (theme.get("animation") or {}).get("theme-enter")
    if not slot:
        return None
    return {
        "durationMs": _time_ms(slot.get("duration")),
        "delayMs": _time_ms(slot.get("delay")),
    }


def material_kind(theme):
    """spec material kind: css | living | engine.

    Slice 1 definitions carry no explicit material field yet
    (generate.py's schema does not know it), so the kind derives
    from the texture token: living texture is the engine-backed
    material, everything else is css. An explicit material.kind in
    a future definition wins.
    """
    explicit = (theme.get("material") or {}).get("kind")
    if explicit:
        return explicit
    texture = ((theme.get("structure") or {}).get("texture") or {})
    return "living" if texture.get("kind") == "living" else "css"


def manifest_theme(theme, css_bytes):
    palettes = [
        {
            "id": p["id"],
            "name": p["name"],
            "scheme": p.get("scheme") or theme.get("scheme") or "dark",
        }
        for p in theme.get("palettes") or []
    ]
    return {
        "id": theme["id"],
        "name": theme["name"],
        "description": theme.get("description") or "",
        "origin": theme["origin"],
        "scheme": theme.get("scheme") or "dark",
        "font": theme["font"]["preferred"],
        "swatches": {t: theme["colors"][t] for t in SWATCH_TOKENS},
        # defaultPalette + palette scheme are additive to the spec's
        # illustrative entry: the picker needs them (the v1 catalogue
        # carries both), and dropping them would force slice 2 to
        # keep reading the v1 catalogue.
        "defaultPalette": theme.get("defaultPalette")
        or (palettes[0]["id"] if palettes else None),
        "palettes": palettes,
        "material": material_kind(theme),
        "enter": enter_timing(theme),
        "css": f"/v2/themes/{theme['id']}/style.{css_hash(css_bytes)}.css",
        "bytes": len(css_bytes),
    }


def load_definitions():
    """themes/*.json in canonical order; unknown ids append alpha."""
    by_id = {}
    for path in sorted((ROOT / "themes").glob("*.json")):
        theme = json.loads(path.read_text())
        by_id[theme["id"]] = (path, theme)
    ordered = []
    for theme_id in ORDER:
        if theme_id not in by_id:
            raise SystemExit(f"missing definition: themes/{theme_id}.json")
        ordered.append(by_id.pop(theme_id))
    for theme_id in sorted(by_id):
        ordered.append(by_id[theme_id])
    return ordered


def build(out_dir):
    """write bundles + manifest under out_dir; return the manifest."""
    entries = []
    for path, theme in load_definitions():
        gen.validate(theme)  # contrast gate etc. — fails the build
        css = gen.generate(theme).encode()
        bundle = out_dir / "themes" / theme["id"]
        bundle.mkdir(parents=True, exist_ok=True)
        (bundle / "theme.json").write_bytes(path.read_bytes())
        (bundle / "style.css").write_bytes(css)
        entries.append(manifest_theme(theme, css))

    manifest = {
        "v": 2,
        "generated": None,  # filled below, preserved if unchanged
        "themes": entries,
        # fonts list from the catalogue: sorted unique preferred
        # slugs. subset/full urls land with the tier-1 font build
        # (SPEC-V2.md "font subsets"); slice 1 lists slugs only
        # rather than pointing at files that do not exist yet.
        "fonts": [{"slug": slug} for slug in
                  sorted({t["font"] for t in entries})],
        "order": [t["id"] for t in entries],
    }

    manifest_path = out_dir / "manifest.json"
    previous = None
    if manifest_path.exists():
        try:
            previous = json.loads(manifest_path.read_text())
        except json.JSONDecodeError:
            previous = None
    if previous and {k: v for k, v in previous.items()
                     if k != "generated"} == \
            {k: v for k, v in manifest.items() if k != "generated"}:
        manifest["generated"] = previous.get("generated")
    if not manifest["generated"]:
        manifest["generated"] = datetime.now(timezone.utc).strftime(
            "%Y-%m-%dT%H:%M:%SZ")

    out_dir.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    return manifest


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--out", default=str(ROOT / "v2"),
        help="output directory (default: v2/ in this repo)")
    args = parser.parse_args(argv)
    manifest = build(pathlib.Path(args.out))
    total = sum(t["bytes"] for t in manifest["themes"])
    print(f"wrote {args.out}: {len(manifest['themes'])} themes, "
          f"{len(manifest['fonts'])} fonts, {total} css bytes")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
