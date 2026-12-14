#!/usr/bin/env python3
"""themes — validate theme definitions and generate vendored css.

a theme is a reskin (a visual language), not a recolor; a palette is
a color scheme inside a theme; font follows theme. definitions live
in themes/<id>.json against the token schema in schema.md. projects
vendor the generated css at build time (no hotlinking, no runtime
dependency), the same way they self-host fonts.

usage:
    python3 generate.py themes/playa.json --out assets/themes-playa.css
    python3 generate.py themes/playa.json --adapter player \\
        --out assets/themes-playa.css
    python3 generate.py themes/playa.json --check   # validate only

canonical output: every resolved token as a --theme-* custom
property under :root[data-theme="<id>"], one rule per palette, the
universal structural rules the tokens imply (selection, focus,
heading case/spacing), then any escape-hatch css verbatim.

adapter output (--adapter <name>, adapters/<name>.json): the
project's own variable names instead of --theme-*, in the adapter's
declared order, so a project can vendor a theme without renaming its
stylesheet. adapters map colors only; structure remains the
project's language layer until that project migrates it.

validation is strict on purpose: unknown keys are rejected, because
a typo'd token that silently does nothing is how recolorings happen.
it also gates contrast: text and muted must each clear 4.5:1 (wcag)
against background and surface, in the theme colors and in every
palette's resolved colors. a definition that fails does not generate.
"""
import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))

# --- the schema, as data -------------------------------------------------
# schema.md is the human reference; this is the same schema in the
# form the validator and generator consume. keep them in step.

COLOR_TOKENS = [
    "background", "surface", "surfaceRaised", "separator", "border",
    "borderStrong", "dim", "text", "muted", "positive", "warning",
    "attention", "highlight", "info", "danger", "tint", "tintActive",
    "onPositive", "onInfo", "onHighlight",
]

# the contrast gate: text and muted each clear this wcag ratio
# against background and surface, in the theme colors and in every
# palette's resolved colors. 4.5:1 is wcag aa for body text and the
# floor trackist's generator already gates its palettes at; the
# dashboard audit standard (ink/paper, muted/paper >= ~5.7:1) is the
# aim, this is the floor. playa clears it with room (text 18.8/18.3,
# muted 8.2/7.9 against background/surface), so it is an error, not
# a warning: a definition that fails validation does not generate.
CONTRAST_MIN = 4.5
CONTRAST_PAIRS = [("text", "background"), ("text", "surface"),
                  ("muted", "background"), ("muted", "surface")]

# structure defaults: the neutral middle (playa-shaped). a theme
# states only what makes it itself.
STRUCTURE_DEFAULTS = {
    "radius": {"card": "8px", "control": "8px", "sheet": "14px"},
    # border role styles (panel/control/separator) are the material
    # layer: one legacy style for everything is how dotted settings
    # borders stayed a local hack. defaults here are placeholders —
    # resolved_structure inherits the legacy style per role.
    "border": {"width": "1px", "style": "solid", "emphasisWidth": "1px",
               "panelStyle": "solid", "controlStyle": "solid",
               "separatorStyle": "solid"},
    "shadow": {"style": "soft", "value": "0 8px 28px rgba(0,0,0,.65)"},
    "overlay": {"kind": "none", "intensity": 0.2},
    "background": {"kind": "flat"},
    "typography": {
        "headingCase": "none", "headingLetterSpacing": "0",
        "buttonCase": "none", "buttonLetterSpacing": "0",
        "headingShadow": "none", "lineHeight": 1.5,
    },
    "markers": {"section": "", "groupClosed": "", "groupOpen": "",
                "cursor": "none"},
    "selection": {"background": "default", "color": "default"},
    "focus": {"outlineWidth": "2px", "outlineColor": "info",
              "outlineOffset": "2px"},
    "density": {"scale": "normal", "rowPaddingY": "12px"},
    "chrome": {"topbar": "plain", "card": "plain", "cardBlur": "0"},
    # material layer (dec 13 2026 pilot): texture is the surface
    # grain (tracking lines, ruled paper, halftone dots), motion is
    # how that grain moves. intensity is capped at 0.6 — past that
    # the texture stops being material and starts eating the text.
    # living texture (dec 13 2026, oz): kind "living" is
    # engine-backed material — the hub's primary identity is the
    # living background, halftone only its resting texture.
    # density/glyph/effects/resting are the engine's parameters;
    # they are rejected on static textures (dead tokens).
    "texture": {"kind": "none", "intensity": 0.2, "scale": "6px",
                "density": 0.16, "glyph": "text",
                "effects": "pockets ripples matrix scan vhs",
                "resting": "halftone"},
    "motion": {"kind": "none", "duration": "8s"},
}

# legibility cap for texture.intensity (schema.md, material layer)
TEXTURE_INTENSITY_MAX = 0.6

# living texture caps/tiers (schema.md, living texture): density
# is glyph-field fill; past 0.4 the field is a wall, not weather.
LIVING_DENSITY_MAX = 0.4
LIVING_EFFECTS = ["pockets", "ripples", "matrix", "scan", "vhs"]
LIVING_TOKENS = ("density", "glyph", "effects", "resting")

# animation slots (dec 13 2026 pilot, oz approved): per-theme
# animation per interaction. texture is what a theme is made of;
# slots are how it moves when something happens. every slot is
# optional — omitted is stillness identity (paper has no hover,
# on purpose), not a missing feature. drag is explicitly out of
# the pilot: pointer-tracked continuous motion is not a slot
# animation with a duration. caps are validated, not clamped,
# same as texture intensity. spec: schema.md "animation slots".
ANIMATION_SLOTS = ["ambient", "theme-enter", "hover", "press",
                   "focus", "open", "close", "select", "toggle"]

# the named library: name -> slots it may play in. keyframes live
# in material.css as @keyframes theme-anim-<name>, bound to
# generic roles through vars only. every library keyframe
# animates only transform/opacity/filter/clip-path/
# background-position — no layout shift, pointer events intact.
ANIMATION_LIBRARY = {
    "grid-scroll": ["ambient"],
    "tracking-roll": ["ambient"],
    "flicker": ["ambient"],
    "grid-rush": ["theme-enter", "open"],
    "crt-warmup": ["theme-enter", "open"],
    "tracking-settle": ["theme-enter", "open", "close"],
    "ink-bleed": ["theme-enter", "open", "close"],
    "page-unfold": ["open", "close", "theme-enter"],
    "glow-bloom": ["hover", "focus", "select", "toggle", "open"],
    "chroma-jitter": ["hover", "press", "select", "toggle"],
    "scan-crawl": ["focus", "hover", "select"],
    "sprite-hop": ["theme-enter", "hover", "press", "select",
                   "toggle"],
    "shadow-collapse": ["press", "toggle", "select", "close"],
    # batch (dec 13 2026, oz approved ~20:49 cst): remaining
    # nineteen themes; spec schema.md "animation batch
    # identities". shared mechanisms share names (type-in,
    # load-stripes, bevel-press, blink, accent-slide,
    # soft-pulse) and differentiate by duration/easing/
    # intensity/iteration in the definition.
    "raster-bar": ["ambient"],
    "radar-sweep": ["ambient"],
    "scanline-drift": ["ambient"],
    "dot-drift": ["ambient"],
    "dither-shimmer": ["ambient"],
    "glyph-settle": ["theme-enter", "open"],
    "type-in": ["theme-enter", "open"],
    "window-unfold": ["open", "close", "theme-enter"],
    "load-stripes": ["theme-enter", "open"],
    "glass-sheen": ["open", "hover", "theme-enter"],
    "sweep-in": ["open", "theme-enter", "close"],
    "tide-in": ["theme-enter", "open"],
    "pattern-settle": ["theme-enter", "open"],
    "panel-drop": ["theme-enter", "open", "close"],
    "workbench-open": ["theme-enter", "open", "close"],
    "grid-pop": ["theme-enter", "select", "toggle", "hover"],
    "chip-boot": ["theme-enter", "open"],
    "marker-flip": ["select", "toggle"],
    "blink": ["focus", "hover", "select", "toggle"],
    "bevel-press": ["press", "toggle", "select"],
    "ripple": ["press", "toggle", "select"],
    "bevel-highlight": ["hover", "focus", "select"],
    "accent-slide": ["hover", "select", "focus"],
    "vu-bounce": ["hover", "select", "toggle"],
    "wave-sway": ["hover", "select", "toggle"],
    "reticle-crawl": ["focus", "hover"],
    "accent-flash": ["select", "toggle", "press"],
    "soft-pulse": ["select", "toggle", "hover"],
}

# duration ceilings per slot (ms): interaction animation that
# outstays the interaction is lag with branding. ambient has a
# floor instead of a tight ceiling — a cycle faster than 2s is
# flashing, not weather (strobe guard).
ANIMATION_DURATION_MAX_MS = {
    "ambient": 120000, "theme-enter": 1600, "hover": 600,
    "press": 600, "focus": 600, "open": 900, "close": 900,
    "select": 600, "toggle": 600,
}
ANIMATION_AMBIENT_MIN_MS = 2000
# delay ceilings: interactive slots answer fast or not at all.
ANIMATION_DELAY_MAX_MS = {
    "ambient": 1000, "theme-enter": 1000, "hover": 150,
    "press": 150, "focus": 150, "open": 300, "close": 300,
    "select": 150, "toggle": 150,
}
# ambient paints under the text forever; its intensity cap
# matches texture's legibility cap.
ANIMATION_AMBIENT_INTENSITY_MAX = 0.6
ANIMATION_INFINITE_SLOTS = ("ambient", "focus")
ANIMATION_DIRECTIONS = ["normal", "reverse", "alternate",
                        "alternate-reverse"]
ANIMATION_EASINGS = ["linear", "ease", "ease-in", "ease-out",
                     "ease-in-out", "step-start", "step-end"]
ANIMATION_FIELDS = {"name", "keyframes", "duration", "easing",
                    "intensity", "direction", "delay", "iteration"}
# custom keyframes may only animate these — a theme must never
# move the page furniture (layout properties are rejected).
ANIMATION_KEYFRAME_PROPS = ["transform", "opacity", "filter",
                            "clip-path", "background-position"]
ANIMATION_KEYFRAME_VARS = {"--theme-anim-intensity",
                           "--theme-texture-opacity"}
# fill is generator-owned per slot: looping slots none,
# enter/open backwards (no permanent containing block from a
# stale trigger class), close forwards (app hides on
# animationend), state slots both (end holds while state holds).
ANIMATION_FILL = {
    "ambient": "none", "theme-enter": "backwards",
    "hover": "both", "press": "both", "focus": "none",
    "open": "backwards", "close": "forwards", "select": "both",
    "toggle": "both",
}
# legacy motion token -> ambient name (migration), and the
# reverse for deriving --theme-motion-animation for old vendored
# material.css copies.
MOTION_TO_AMBIENT = {"tracking-drift": "tracking-roll",
                     "flicker": "flicker"}
AMBIENT_TO_LEGACY = {"grid-scroll": ("theme-tracking-drift",
                                     "linear"),
                     "tracking-roll": ("theme-tracking-drift",
                                       "linear"),
                     "flicker": ("theme-flicker",
                                 "steps(1, end)")}

# the css-native border-style family. groove/ridge/inset/outset are
# the bevels: they render from the border color alone, no extra
# tokens, which is why the role enum is exactly this set.
BORDER_STYLES = ["solid", "dashed", "dotted", "double", "groove",
                 "ridge", "inset", "outset", "none"]

ENUMS = {
    "scheme": ["dark", "light", "auto"],
    "structure.border.style": ["solid", "double", "dashed", "dotted"],
    "structure.border.panelStyle": BORDER_STYLES,
    "structure.border.controlStyle": BORDER_STYLES,
    "structure.border.separatorStyle": BORDER_STYLES,
    "structure.shadow.style": ["none", "hard", "soft", "glow", "inset"],
    "structure.overlay.kind": ["none", "scanlines", "halftone",
                               "halftone-scanlines", "grid-floor", "frame"],
    "structure.background.kind": ["flat", "halftone", "gradient"],
    "structure.typography.headingCase": ["none", "uppercase", "lowercase"],
    "structure.typography.buttonCase": ["none", "uppercase", "lowercase"],
    "structure.typography.headingShadow": ["none", "chroma", "glow",
                                           "offset"],
    "structure.markers.cursor": ["none", "block-blink"],
    "structure.density.scale": ["compact", "normal", "roomy"],
    "structure.chrome.topbar": ["plain", "pane", "boxed", "titlebar-dots"],
    "structure.chrome.card": ["plain", "flat", "boxed", "beveled",
                              "accent-edge", "glass", "boxed-sections"],
    "structure.texture.kind": ["none", "halftone", "ruled",
                               "scanlines", "tracking", "grid",
                               "paper", "living"],
    "structure.texture.resting": ["none", "halftone", "ruled",
                                  "scanlines", "tracking", "grid",
                                  "paper"],
    "structure.motion.kind": ["none", "tracking-drift", "flicker"],
}

TOP_KEYS = {"id", "name", "description", "origin", "scheme",
            "font", "colors", "animation",
            "colorsDark", "structure", "palettes", "defaultPalette",
            "escapeHatch"}

SLUG = re.compile(r"^[a-z0-9][a-z0-9-]*$")
COLOR = re.compile(
    r"^(#[0-9a-fA-F]{3,8}|rgba?\([\d\s.,%]+\)|color-mix\(.+\)|"
    r"var\(--[a-z0-9-]+\)|transparent)$")
LENGTH = re.compile(r"^-?(\d+(\.\d+)?|\.\d+)(px|em|rem|%|vh|vw)?$")
TIME = re.compile(r"^(\d+(\.\d+)?|\.\d+)(ms|s)$")


class ThemeError(Exception):
    """a theme definition that does not validate."""


def _check_color(value, where):
    if not isinstance(value, str) or not COLOR.match(value.strip()):
        raise ThemeError(f"{where}: not a css color: {value!r}")


def _check_colors(colors, where, required):
    if not isinstance(colors, dict):
        raise ThemeError(f"{where}: colors must be an object")
    unknown = set(colors) - set(COLOR_TOKENS)
    if unknown:
        raise ThemeError(f"{where}: unknown color tokens {sorted(unknown)}")
    if required:
        missing = [t for t in COLOR_TOKENS if t not in colors]
        if missing:
            raise ThemeError(f"{where}: missing color tokens {missing}")
    for token, value in colors.items():
        _check_color(value, f"{where}.{token}")


def _parse_color(value):
    """parse a css color to (r, g, b, a), channels 0-255, a 0-1.

    handles what can be resolved statically: #rgb, #rgba, #rrggbb,
    #rrggbbaa, rgb()/rgba() (comma or space syntax, % channels and
    % alpha). returns None for anything else — color-mix(), var(),
    transparent, malformed hex lengths. callers decide what None
    means; the contrast gate rejects it (see _contrast_failures).
    """
    if not isinstance(value, str):
        return None
    value = value.strip().lower()
    if value.startswith("#"):
        digits = value[1:]
        if len(digits) in (3, 4):
            digits = "".join(c * 2 for c in digits)
        if len(digits) not in (6, 8) or \
                not re.fullmatch(r"[0-9a-f]+", digits):
            return None
        r, g, b = (int(digits[i:i + 2], 16) for i in (0, 2, 4))
        a = int(digits[6:8], 16) / 255 if len(digits) == 8 else 1.0
        return (float(r), float(g), float(b), a)
    m = re.fullmatch(r"rgba?\(([^)]*)\)", value)
    if m:
        inner = m.group(1)
        parts = ([p.strip() for p in inner.split(",")]
                 if "," in inner else inner.split())
        if len(parts) not in (3, 4):
            return None
        try:
            channels = []
            for part in parts[:3]:
                if part.endswith("%"):
                    channels.append(255 * float(part[:-1]) / 100)
                else:
                    channels.append(float(part))
            if len(parts) == 4:
                alpha = parts[3]
                a = (float(alpha[:-1]) / 100 if alpha.endswith("%")
                     else float(alpha))
            else:
                a = 1.0
        except ValueError:
            return None
        r, g, b = (min(255.0, max(0.0, c)) for c in channels)
        return (r, g, b, min(1.0, max(0.0, a)))
    return None


def _composite(rgba, ground_rgb):
    """rgba over an opaque ground, as an rgb tuple."""
    r, g, b, a = rgba
    return tuple(a * c + (1 - a) * ground
                 for c, ground in zip((r, g, b), ground_rgb))


def _relative_luminance(rgb):
    """wcag 2.x relative luminance of an rgb tuple (channels 0-255)."""
    def linear(channel):
        c = channel / 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = (linear(c) for c in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def _contrast_ratio(rgb, other_rgb):
    """wcag contrast ratio between two rgb tuples, 1.0-21.0."""
    hi, lo = sorted((_relative_luminance(rgb),
                     _relative_luminance(other_rgb)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def _contrast_failures(colors, where):
    """contrast-gate failures for one resolved color set, as strings.

    every CONTRAST_PAIRS pair must clear CONTRAST_MIN. alpha is
    composited, not ignored: a translucent foreground is measured
    over its ground, a translucent surface over the background
    (glass cards). a translucent background is rejected — what
    shows through a page ground is unknowable here.

    unparseable values in the gated tokens (color-mix(), var(),
    transparent) are rejected, not skipped. skipping would make the
    gate opt-out by spelling: write muted as a color-mix and no pair
    is ever checked. the schema stores resolved colors, not recipes
    (schema.md), so the fix is always available: resolve the value
    to hex/rgb in the definition, where the gate can see it.
    """
    failures = []
    parsed = {}
    for token in ("text", "muted", "background", "surface"):
        parsed[token] = _parse_color(colors[token])
        if parsed[token] is None:
            failures.append(
                f"{where}.{token}: contrast gate cannot resolve "
                f"{colors[token]!r} — gated tokens must be resolved "
                f"hex/rgb colors, not color-mix()/var()/transparent")
    # effective grounds, composited to opaque rgb where knowable.
    grounds = {"background": None, "surface": None}
    background = parsed["background"]
    if background is not None:
        if background[3] < 1:
            failures.append(
                f"{where}.background: translucent page ground "
                f"{colors['background']!r} — contrast against what "
                f"shows through it is unknowable; use an opaque color")
        else:
            grounds["background"] = background[:3]
    surface = parsed["surface"]
    if surface is not None:
        if surface[3] >= 1:
            grounds["surface"] = surface[:3]
        elif grounds["background"] is not None:
            grounds["surface"] = _composite(surface,
                                             grounds["background"])
    for fg_token, ground_token in CONTRAST_PAIRS:
        fg, ground = parsed[fg_token], grounds[ground_token]
        if fg is None or ground is None:
            continue  # root cause already reported above
        ratio = _contrast_ratio(_composite(fg, ground), ground)
        if ratio < CONTRAST_MIN:
            failures.append(
                f"{where}: {fg_token} {colors[fg_token]!r} on "
                f"{ground_token} {colors[ground_token]!r} is "
                f"{ratio:.2f}:1, below the {CONTRAST_MIN}:1 gate")
    return failures


def _check_structure(structure):
    if structure is None:
        return
    if not isinstance(structure, dict):
        raise ThemeError("structure: must be an object")
    unknown = set(structure) - set(STRUCTURE_DEFAULTS)
    if unknown:
        raise ThemeError(f"structure: unknown groups {sorted(unknown)}")
    for group, values in structure.items():
        if not isinstance(values, dict):
            raise ThemeError(f"structure.{group}: must be an object")
        unknown = set(values) - set(STRUCTURE_DEFAULTS[group])
        if unknown:
            raise ThemeError(
                f"structure.{group}: unknown tokens {sorted(unknown)}")
        for token, value in values.items():
            path = f"structure.{group}.{token}"
            if path in ENUMS:
                if value not in ENUMS[path]:
                    raise ThemeError(
                        f"{path}: {value!r} not in {ENUMS[path]}")
            elif group == "texture" and token == "density":
                if not isinstance(value, (int, float)) or \
                        isinstance(value, bool) or \
                        not 0 <= value <= LIVING_DENSITY_MAX:
                    raise ThemeError(
                        f"{path}: living density must be a number "
                        f"0-{LIVING_DENSITY_MAX}")
            elif group == "texture" and token == "glyph":
                if value not in COLOR_TOKENS:
                    raise ThemeError(
                        f"{path}: must be a color token name, "
                        f"got {value!r}")
            elif group == "texture" and token == "effects":
                tiers = value.split() if isinstance(value, str) \
                    else []
                if not tiers or len(set(tiers)) != len(tiers) or \
                        any(t not in LIVING_EFFECTS for t in tiers):
                    raise ThemeError(
                        f"{path}: must be a space-separated subset "
                        f"of {LIVING_EFFECTS}, got {value!r}")
            elif token in ("intensity", "lineHeight"):
                if not isinstance(value, (int, float)) or \
                        isinstance(value, bool):
                    raise ThemeError(f"{path}: must be a number")
                if group == "texture" and token == "intensity" and \
                        not 0 <= value <= TEXTURE_INTENSITY_MAX:
                    raise ThemeError(
                        f"{path}: texture intensity must be "
                        f"0-{TEXTURE_INTENSITY_MAX} (legibility cap)")
                if token == "intensity" and not 0 <= value <= 1:
                    raise ThemeError(f"{path}: intensity must be 0-1")
            elif group == "motion" and token == "duration":
                if not isinstance(value, str) or not TIME.match(value):
                    raise ThemeError(
                        f"{path}: not a css time: {value!r}")
            elif group == "markers":
                if not isinstance(value, str):
                    raise ThemeError(f"{path}: must be a string")
            elif group in ("selection",) or token == "outlineColor":
                if value != "default" and value not in COLOR_TOKENS:
                    raise ThemeError(
                        f"{path}: must be a color token name or "
                        f"'default', got {value!r}")
            elif token == "value":  # shadow.value: free-form css
                if not isinstance(value, str) or not value.strip():
                    raise ThemeError(f"{path}: must be a css shadow")
            else:  # lengths
                if not isinstance(value, str) or not LENGTH.match(value):
                    raise ThemeError(f"{path}: not a css length: {value!r}")
    # living parameters on a static texture are dead tokens — the
    # exact failure the material layer exists to kill. reject.
    tex = structure.get("texture") or {}
    if tex.get("kind", "none") != "living":
        dead = [t for t in LIVING_TOKENS if t in tex]
        if dead:
            raise ThemeError(
                f"structure.texture: {dead} only meaningful with "
                f"kind 'living' (dead tokens on a static texture)")


def _time_ms(value):
    """css time string -> milliseconds, or None if not a time."""
    if not isinstance(value, str) or not TIME.match(value.strip()):
        return None
    value = value.strip()
    if value.endswith("ms"):
        return float(value[:-2])
    return float(value[:-1]) * 1000


def _check_easing(value, where):
    if value in ANIMATION_EASINGS:
        return
    if isinstance(value, str):
        m = re.fullmatch(
            r"steps\(\s*(\d+)\s*(?:,\s*(start|end)\s*)?\)",
            value)
        if m and 1 <= int(m.group(1)) <= 60:
            return
        m = re.fullmatch(
            r"cubic-bezier\(\s*([\d.]+)\s*,\s*(-?[\d.]+)\s*,"
            r"\s*([\d.]+)\s*,\s*(-?[\d.]+)\s*\)", value)
        if m and 0 <= float(m.group(1)) <= 1 and \
                0 <= float(m.group(3)) <= 1:
            return
    raise ThemeError(
        f"{where}: unknown easing {value!r} (named easings, "
        f"steps(n[, start|end]), or cubic-bezier with x in 0-1)")


def _check_keyframes(keyframes, where):
    """constrained custom keyframes: whitelisted properties only,
    values safe to emit verbatim into generated css."""
    if not isinstance(keyframes, dict) or len(keyframes) < 2:
        raise ThemeError(
            f"{where}: keyframes must be an object with at least "
            f"two stops")
    seen = set()
    for stop, decls in keyframes.items():
        pct = _keyframe_pct(stop)
        if pct is None:
            raise ThemeError(
                f"{where}: bad keyframe stop {stop!r} "
                f"(from/to/percentage 0-100)")
        if pct in seen:
            raise ThemeError(
                f"{where}: duplicate keyframe stop {stop!r}")
        seen.add(pct)
        if not isinstance(decls, dict) or not decls:
            raise ThemeError(
                f"{where}[{stop!r}]: must be a non-empty object")
        for prop, value in decls.items():
            at = f"{where}[{stop!r}].{prop}"
            if prop not in ANIMATION_KEYFRAME_PROPS:
                raise ThemeError(
                    f"{at}: property not allowed in custom "
                    f"keyframes (only "
                    f"{ANIMATION_KEYFRAME_PROPS}; layout "
                    f"properties would move the page furniture)")
            if isinstance(value, bool) or \
                    not isinstance(value, (str, int, float)):
                raise ThemeError(f"{at}: must be a string or number")
            text = str(value).strip()
            # safe emission: no statement breakers, no url()/
            # expression()/!important, var() only for the two
            # animation vars the binding guarantees.
            if not re.fullmatch(r"[a-zA-Z0-9\s.,()%\-+/*#]+", text):
                raise ThemeError(
                    f"{at}: unsafe keyframe value {value!r}")
            for var in re.findall(r"var\(\s*(--[a-z0-9-]+)", text):
                if var not in ANIMATION_KEYFRAME_VARS:
                    raise ThemeError(
                        f"{at}: var({var}) not allowed in custom "
                        f"keyframes (only "
                        f"{sorted(ANIMATION_KEYFRAME_VARS)})")
            if re.search(r"url\s*\(|expression\s*\(", text):
                raise ThemeError(
                    f"{at}: unsafe keyframe value {value!r}")
            if prop == "opacity":
                try:
                    number = float(text)
                except ValueError:
                    number = None
                if number is not None and not 0 <= number <= 1:
                    raise ThemeError(
                        f"{at}: opacity must be 0-1, got {value!r}")


def _keyframe_pct(stop):
    if stop == "from":
        return 0.0
    if stop == "to":
        return 100.0
    m = re.fullmatch(r"(\d+(?:\.\d+)?)%", str(stop))
    if m and 0 <= float(m.group(1)) <= 100:
        return float(m.group(1))
    return None


def _check_animation(theme):
    """validate the top-level animation slot map (schema.md).

    strict like everything else: unknown slots/names/fields are
    rejected, caps are ceilings not clamps, infinite iteration
    only where looping is the point (ambient/focus), and stating
    both animation.ambient and a non-none motion token is
    ambiguity, not layering (migration rule 1).
    """
    animation = theme.get("animation")
    if animation is None:
        return
    if not isinstance(animation, dict):
        raise ThemeError("animation: must be an object of slots")
    unknown = set(animation) - set(ANIMATION_SLOTS)
    if unknown:
        raise ThemeError(
            f"animation: unknown slots {sorted(unknown)} "
            f"(slots are {ANIMATION_SLOTS}; drag is out of the "
            f"pilot)")
    motion = (theme.get("structure") or {}).get("motion") or {}
    if "ambient" in animation and \
            motion.get("kind", "none") != "none":
        raise ThemeError(
            "animation.ambient + structure.motion: two ambient "
            "definitions — remove the motion token (migration: "
            "schema.md animation slots)")
    for slot, spec in animation.items():
        where = f"animation.{slot}"
        if not isinstance(spec, dict):
            raise ThemeError(f"{where}: must be an object")
        unknown = set(spec) - ANIMATION_FIELDS
        if unknown:
            raise ThemeError(
                f"{where}: unknown fields {sorted(unknown)}")
        has_name = "name" in spec
        has_keyframes = "keyframes" in spec
        if has_name == has_keyframes:
            raise ThemeError(
                f"{where}: exactly one of name / keyframes")
        if has_name:
            name = spec["name"]
            if name not in ANIMATION_LIBRARY:
                raise ThemeError(
                    f"{where}.name: unknown animation {name!r} "
                    f"(library: {sorted(ANIMATION_LIBRARY)}, or "
                    f"state custom keyframes)")
            if slot not in ANIMATION_LIBRARY[name]:
                raise ThemeError(
                    f"{where}.name: {name!r} does not play in "
                    f"the {slot} slot (declared for "
                    f"{ANIMATION_LIBRARY[name]})")
        else:
            _check_keyframes(spec["keyframes"],
                             f"{where}.keyframes")
        duration = _time_ms(spec.get("duration"))
        if duration is None or duration <= 0:
            raise ThemeError(
                f"{where}.duration: required css time, got "
                f"{spec.get('duration')!r}")
        cap = ANIMATION_DURATION_MAX_MS[slot]
        if duration > cap:
            raise ThemeError(
                f"{where}.duration: {spec['duration']} over the "
                f"{slot} cap of {cap}ms (caps are ceilings, not "
                f"clamps — schema.md animation slots)")
        if slot == "ambient" and \
                duration < ANIMATION_AMBIENT_MIN_MS:
            raise ThemeError(
                f"{where}.duration: ambient cycle under "
                f"{ANIMATION_AMBIENT_MIN_MS}ms is flashing, not "
                f"weather (strobe guard)")
        if "easing" in spec:
            _check_easing(spec["easing"], f"{where}.easing")
        if "intensity" in spec:
            intensity = spec["intensity"]
            if not isinstance(intensity, (int, float)) or \
                    isinstance(intensity, bool):
                raise ThemeError(
                    f"{where}.intensity: must be a number")
            limit = ANIMATION_AMBIENT_INTENSITY_MAX \
                if slot == "ambient" else 1
            if not 0 < intensity <= limit:
                raise ThemeError(
                    f"{where}.intensity: must be >0 and "
                    f"<={limit} for {slot} (0 is a dead token — "
                    f"omit the slot for stillness)")
        if "direction" in spec and \
                spec["direction"] not in ANIMATION_DIRECTIONS:
            raise ThemeError(
                f"{where}.direction: not in "
                f"{ANIMATION_DIRECTIONS}")
        if "delay" in spec:
            delay = _time_ms(spec["delay"])
            if delay is None or delay < 0 or \
                    delay > ANIMATION_DELAY_MAX_MS[slot]:
                raise ThemeError(
                    f"{where}.delay: must be a css time "
                    f"0-{ANIMATION_DELAY_MAX_MS[slot]}ms for "
                    f"{slot}, got {spec['delay']!r}")
        if "iteration" in spec:
            iteration = spec["iteration"]
            if iteration == "infinite":
                if slot not in ANIMATION_INFINITE_SLOTS:
                    raise ThemeError(
                        f"{where}.iteration: infinite only for "
                        f"{ANIMATION_INFINITE_SLOTS} — a looping "
                        f"{slot} is ambient wearing a costume")
            elif not isinstance(iteration, (int, float)) or \
                    isinstance(iteration, bool) or \
                    not 0 < iteration <= 10:
                raise ThemeError(
                    f"{where}.iteration: number >0 and <=10, or "
                    f"'infinite' where allowed")


def resolved_animation(theme):
    """slot -> resolved definition, defaults filled, ambient
    synthesized from the legacy motion token when unstated
    (migration rule 2). omitted slots are absent here; the
    generator emits stillness vars for them."""
    given = theme.get("animation") or {}
    out = {}
    for slot in ANIMATION_SLOTS:
        spec = given.get(slot)
        if spec is None and slot == "ambient":
            motion = (theme.get("structure") or {}).get(
                "motion") or {}
            kind = motion.get("kind", "none")
            if kind != "none":
                spec = {
                    "name": MOTION_TO_AMBIENT[kind],
                    "duration": motion.get("duration", "8s"),
                    "easing": "steps(1, end)" if kind == "flicker"
                    else "linear",
                    "intensity": 0.5,
                }
        if spec is None:
            continue
        custom = "keyframes" in spec
        out[slot] = {
            "name": "custom" if custom else spec["name"],
            "css_name": f"theme-anim-{theme['id']}-{slot}"
            if custom else f"theme-anim-{spec['name']}",
            "keyframes": spec.get("keyframes"),
            "duration": spec["duration"],
            "easing": spec.get(
                "easing",
                "linear" if slot == "ambient" else "ease-out"),
            "intensity": spec.get("intensity", 0.5),
            "direction": spec.get("direction", "normal"),
            "delay": spec.get("delay", "0ms"),
            "iteration": spec.get(
                "iteration",
                "infinite" if slot in ANIMATION_INFINITE_SLOTS
                else 1),
            "fill": ANIMATION_FILL[slot],
        }
    return out


def animation_vars(theme):
    """--theme-anim-* vars for every slot, stated or still.

    stillness is stated as vars (none/0ms/ease/0) so material.css
    and adopter css can read slots unconditionally, and the
    distinctness signature can count slot names.
    """
    resolved = resolved_animation(theme)
    out = {}
    for slot in ANIMATION_SLOTS:
        spec = resolved.get(slot)
        if spec is None:
            out[f"--theme-anim-{slot}"] = "none"
            out[f"--theme-anim-{slot}-name"] = "none"
            out[f"--theme-anim-{slot}-duration"] = "0ms"
            out[f"--theme-anim-{slot}-easing"] = "ease"
            out[f"--theme-anim-{slot}-intensity"] = "0"
        else:
            iteration = spec["iteration"]
            if iteration != "infinite":
                iteration = f"{iteration:g}"
            out[f"--theme-anim-{slot}"] = (
                f"{spec['css_name']} {spec['duration']} "
                f"{spec['easing']} {spec['delay']} {iteration} "
                f"{spec['direction']} {spec['fill']}")
            out[f"--theme-anim-{slot}-name"] = spec["name"]
            out[f"--theme-anim-{slot}-duration"] = spec["duration"]
            out[f"--theme-anim-{slot}-easing"] = spec["easing"]
            out[f"--theme-anim-{slot}-intensity"] = \
                f"{spec['intensity']:g}"
    return out


def custom_keyframes_css(theme):
    """namespaced @keyframes for custom slot definitions, so two
    themes' custom hovers never collide in a vendored bundle."""
    lines = []
    for slot, spec in resolved_animation(theme).items():
        if not spec["keyframes"]:
            continue
        lines.append(f"/* {theme['id']} custom {slot} keyframes "
                     f"(constrained escape hatch) */")
        lines.append(f"@keyframes {spec['css_name']} {{")
        stops = sorted(spec["keyframes"].items(),
                       key=lambda kv: _keyframe_pct(kv[0]))
        for stop, decls in stops:
            pct = _keyframe_pct(stop)
            label = f"{pct:g}%"
            body = "; ".join(
                f"{prop}: {decls[prop]}"
                for prop in ANIMATION_KEYFRAME_PROPS
                if prop in decls)
            lines.append(f"  {label} {{ {body}; }}")
        lines.append("}")
        lines.append("")
    return lines


def validate(theme):
    """validate a parsed theme definition; raise ThemeError if bad.

    strict on purpose: unknown keys anywhere are rejected, all 19
    color tokens are required in `colors`, palette ids are unique
    slugs, enums hold only their declared values, and text/muted
    clear the CONTRAST_MIN gate against background/surface in the
    theme colors and in every palette's resolved colors.
    """
    if not isinstance(theme, dict):
        raise ThemeError("theme definition must be a json object")
    unknown = set(theme) - TOP_KEYS
    if unknown:
        raise ThemeError(f"unknown top-level keys {sorted(unknown)}")
    for key in ("id", "name", "origin", "font", "colors"):
        if key not in theme:
            raise ThemeError(f"missing required field {key!r}")
    if not isinstance(theme["id"], str) or not SLUG.match(theme["id"]):
        raise ThemeError(f"id: not a slug: {theme['id']!r}")
    if not isinstance(theme["name"], str) or not theme["name"].strip():
        raise ThemeError("name: must be a non-empty string")
    # origin: the project that originated the theme (oz, dec 11:
    # selectors segregate themes by origin project, host first).
    if not isinstance(theme["origin"], str) or not re.fullmatch(
            r"[a-z0-9][a-z0-9.-]*", theme["origin"]):
        raise ThemeError(
            "origin: must be a project slug like 'dashboard' or "
            "'la.playa'")
    if theme.get("scheme", "dark") not in ENUMS["scheme"]:
        raise ThemeError(f"scheme: not in {ENUMS['scheme']}")
    font = theme["font"]
    if not isinstance(font, dict) or set(font) - {"preferred"}:
        raise ThemeError("font: object with only 'preferred'")
    if not SLUG.match(str(font.get("preferred", ""))):
        raise ThemeError("font.preferred: must be a font slug")
    _check_colors(theme["colors"], "colors", required=True)
    if theme.get("colorsDark") is not None:
        # classic (scheme auto) carries a full dark color set; the
        # dark set is a subset override like a palette's, resolved
        # over `colors`, emitted under prefers-color-scheme: dark.
        if theme.get("scheme", "dark") != "auto":
            raise ThemeError(
                "colorsDark: only meaningful with scheme 'auto'")
        _check_colors(theme["colorsDark"], "colorsDark",
                      required=False)
    _check_structure(theme.get("structure"))
    _check_animation(theme)
    palettes = theme.get("palettes", [])
    if not isinstance(palettes, list):
        raise ThemeError("palettes: must be an array")
    seen = set()
    for i, palette in enumerate(palettes):
        where = f"palettes[{i}]"
        if not isinstance(palette, dict):
            raise ThemeError(f"{where}: must be an object")
        unknown = set(palette) - {"id", "name", "colors", "scheme"}
        if unknown:
            raise ThemeError(f"{where}: unknown keys {sorted(unknown)}")
        pid = palette.get("id", "")
        if not SLUG.match(str(pid)):
            raise ThemeError(f"{where}.id: not a slug: {pid!r}")
        if pid in seen:
            raise ThemeError(f"{where}.id: duplicate palette id {pid!r}")
        seen.add(pid)
        if not str(palette.get("name", "")).strip():
            raise ThemeError(f"{where}.name: must be non-empty")
        # terminal's light palettes set color-scheme per palette.
        if palette.get("scheme") not in (None, "dark", "light"):
            raise ThemeError(
                f"{where}.scheme: must be 'dark' or 'light'")
        _check_colors(palette.get("colors", {}), where, required=False)
    default = theme.get("defaultPalette")
    if default is not None and default not in seen:
        raise ThemeError(f"defaultPalette {default!r} is not a palette id")
    # the contrast gate, on the theme colors and on every palette's
    # resolved colors (a palette that only breaks muted-on-surface
    # still breaks). all failures at once, so fixing a definition
    # is one pass, not one error per run.
    failures = _contrast_failures(theme["colors"], "colors")
    if theme.get("colorsDark"):
        dark = dict(theme["colors"])
        dark.update(theme["colorsDark"])
        failures += _contrast_failures(dark, "colorsDark")
    for palette in palettes:
        failures += _contrast_failures(
            resolved_colors(theme, palette),
            f"palette {palette['id']!r}")
    if failures:
        raise ThemeError("contrast gate:\n  " + "\n  ".join(failures))
    hatch = theme.get("escapeHatch")
    if hatch is not None:
        if not isinstance(hatch, dict) or set(hatch) - {"reason", "css"}:
            raise ThemeError("escapeHatch: object with reason + css")
        if not str(hatch.get("reason", "")).strip():
            raise ThemeError("escapeHatch.reason: required — say why no "
                             "token covers this")
        if not str(hatch.get("css", "")).strip():
            raise ThemeError("escapeHatch.css: must be non-empty")
    return theme


def resolved_structure(theme):
    """structure tokens with defaults filled in (deep, two levels)."""
    out = {}
    given = theme.get("structure") or {}
    for group, defaults in STRUCTURE_DEFAULTS.items():
        out[group] = dict(defaults)
        out[group].update(given.get(group) or {})
    # border roles inherit the legacy style when omitted, so every
    # pre-material definition keeps its exact borders (paper dashed
    # everywhere, bbs double everywhere) until it states roles.
    given_border = given.get("border") or {}
    for role in ("panelStyle", "controlStyle", "separatorStyle"):
        if role not in given_border:
            out["border"][role] = out["border"]["style"]
    return out


def resolved_colors(theme, palette=None):
    """colors for the bare rule (default palette) or one palette."""
    colors = dict(theme["colors"])
    if palette is None:
        palettes = theme.get("palettes") or []
        default = theme.get("defaultPalette")
        for p in palettes:
            if p["id"] == default:
                colors.update(p.get("colors") or {})
                break
    else:
        colors.update(palette.get("colors") or {})
    return colors


def _kebab(name):
    return re.sub(r"(?<!^)(?=[A-Z])", "-", name).lower()


def _header(theme, adapter):
    cmd = f"python3 generate.py themes/{theme['id']}.json"
    if adapter:
        cmd += f" --adapter {adapter}"
    return [
        f"/* {theme['id']} theme — generated from ozmos343/themes",
        f"   (themes/{theme['id']}.json). regenerate, don't hand-edit:",
        f"   {cmd} --out <this file>",
        "   model: theme = reskin, palette = color scheme inside a",
        f"   theme, font follows theme (preferred: "
        f"{theme['font']['preferred']}). */",
        "",
    ]


def _mix(color, pct):
    """color at pct% over transparent, as a css color-mix."""
    return f"color-mix(in srgb, {color} {pct}%, transparent)"


def material_vars(structure, colors, animation=None):
    """rendered material vars: tokens -> css material.css can paint.

    the diagnosis behind the material layer (dec 13 2026): structure
    tokens were emitted as vars and then nothing rendered them, so
    themes felt like palette+font swaps. these vars are the rendered
    form — gradient recipes, animation shorthands, text shadows —
    computed here so material.css needs no per-theme selectors and
    no knowledge of token semantics. recipes bake the resolved
    colors in (adapter output has no --theme-* color vars to
    reference); palette switches recolor components but not the
    grain, which is acceptable: grain is identity, not palette.

    alpha is capped twice: recipe colors sit at fixed mixes and
    --theme-texture-opacity carries texture.intensity (<= 0.6), so
    the layer can never out-shout the text above it.
    """
    tex = structure["texture"]
    kind, scale = tex["kind"], tex["scale"]
    # living is engine-backed: the static recipe emitted here is
    # the resting texture (hub: halftone), painted by surfaces
    # without the engine, engine-off, and reduced-motion. the
    # engine parameters ride as --theme-living-* vars below.
    living = kind == "living"
    if living:
        kind = tex["resting"]
    text, info = colors["text"], colors["info"]
    highlight, danger = colors["highlight"], colors["danger"]
    if kind == "none":
        image, size, opacity = "none", "auto", "0"
    elif kind == "scanlines":
        image = (f"repeating-linear-gradient(0deg, "
                 f"{_mix(text, 65)} 0 1px, transparent 1px {scale})")
        size, opacity = "auto", str(tex["intensity"])
    elif kind == "tracking":
        # vhs: a fat mis-tracked band in the hot accent crawling
        # over fine scanlines in the info accent. two layers, one
        # drift animation (motion.tracking-drift) moves both.
        image = (
            f"repeating-linear-gradient(0deg, "
            f"{_mix(highlight, 50)} 0 2px, transparent 2px "
            f"calc({scale} * 14)), "
            f"repeating-linear-gradient(0deg, "
            f"{_mix(info, 45)} 0 1px, transparent 1px {scale})")
        size, opacity = "auto", str(tex["intensity"])
    elif kind == "halftone":
        image = (f"radial-gradient(circle, {_mix(text, 60)} 1px, "
                 f"transparent 1.6px)")
        size, opacity = f"{scale} {scale}", str(tex["intensity"])
    elif kind == "grid":
        line = _mix(text, 45)
        image = (f"linear-gradient({line} 1px, transparent 1px), "
                 f"linear-gradient(90deg, {line} 1px, "
                 f"transparent 1px)")
        size, opacity = f"{scale} {scale}", str(tex["intensity"])
    elif kind == "ruled":
        # notebook ruling plus the margin rule: a vertical line in
        # the danger accent at a fixed 3.5rem. fixed, not tokenized
        # — margin position is page furniture, and a token nobody
        # varies is dead weight.
        image = (
            f"linear-gradient(90deg, transparent 0 3.5rem, "
            f"{_mix(danger, 55)} 3.5rem calc(3.5rem + 1px), "
            f"transparent calc(3.5rem + 1px)), "
            f"repeating-linear-gradient(0deg, transparent 0 "
            f"calc({scale} - 1px), {_mix(info, 55)} "
            f"calc({scale} - 1px) {scale})")
        size, opacity = "auto", str(tex["intensity"])
    else:  # paper: fibrous cross-hatch, much fainter than ruling
        image = (
            f"repeating-linear-gradient(0deg, {_mix(text, 20)} "
            f"0 1px, transparent 1px 3px), "
            f"repeating-linear-gradient(90deg, {_mix(text, 14)} "
            f"0 1px, transparent 1px 4px)")
        size, opacity = "auto", str(tex["intensity"])

    # legacy motion var: old vendored material.css copies read
    # --theme-motion-animation, so it keeps emitting — from the
    # motion token when stated, else derived from a stated
    # ambient with a legacy equivalent (migration rule 4).
    motion = structure["motion"]
    if motion["kind"] == "tracking-drift":
        legacy_animation = (f"theme-tracking-drift "
                            f"{motion['duration']} linear infinite")
    elif motion["kind"] == "flicker":
        legacy_animation = (f"theme-flicker {motion['duration']} "
                            f"steps(1, end) infinite")
    else:
        ambient = (animation or {}).get("ambient") or {}
        legacy = AMBIENT_TO_LEGACY.get(ambient.get("name"))
        legacy_animation = (
            f"{legacy[0]} {ambient['duration']} {legacy[1]} "
            f"infinite" if legacy else "none")

    heading_shadow = {
        "none": "none",
        "chroma": (f"2px 0 {_mix(highlight, 75)}, "
                   f"-2px 0 {_mix(info, 75)}"),
        "glow": (f"0 0 12px {_mix(info, 65)}, "
                 f"0 0 3px {_mix(info, 65)}"),
        # offset: the hard-shadow themes' heading treatment — a
        # solid misregistered copy, no blur (gameboy/lsdj).
        "offset": f"3px 3px 0 {_mix(highlight, 80)}",
    }[structure["typography"]["headingShadow"]]

    chrome = structure["chrome"]
    shadow = structure["shadow"]
    base_shadow = shadow["value"] if shadow["style"] != "none" \
        else "none"
    card = chrome["card"]
    if card == "flat":
        card_shadow, backdrop = "none", "none"
        card_background = colors["surface"]
        card_border_width = structure["border"]["width"]
        card_border_color = colors["border"]
    elif card == "glass":
        blur = chrome["cardBlur"] if chrome["cardBlur"] != "0" \
            else "5px"
        card_shadow, backdrop = base_shadow, f"blur({blur})"
        card_background = _mix(colors["surface"], 72)
        card_border_width = structure["border"]["width"]
        card_border_color = colors["borderStrong"]
    elif card == "beveled":
        bevel = (f"inset 1px 1px 0 {_mix(colors['surfaceRaised'], 90)}, "
                 f"inset -1px -1px 0 {_mix(colors['borderStrong'], 90)}")
        card_shadow = bevel if base_shadow == "none" \
            else f"{bevel}, {base_shadow}"
        backdrop = "none"
        card_background = colors["surface"]
        card_border_width = structure["border"]["emphasisWidth"]
        card_border_color = colors["borderStrong"]
    elif card == "accent-edge":
        edge = (f"inset {structure['border']['emphasisWidth']} 0 0 "
                f"{highlight}")
        card_shadow = edge if base_shadow == "none" \
            else f"{edge}, {base_shadow}"
        backdrop = "none"
        card_background = colors["surface"]
        card_border_width = structure["border"]["width"]
        card_border_color = colors["border"]
    elif card in ("boxed", "boxed-sections"):
        card_shadow, backdrop = base_shadow, "none"
        card_background = colors["surface"]
        card_border_width = structure["border"]["emphasisWidth"]
        card_border_color = colors["borderStrong"]
    else:  # plain
        card_shadow, backdrop = base_shadow, "none"
        card_background = colors["surface"]
        card_border_width = structure["border"]["width"]
        card_border_color = colors["border"]

    selection = structure["selection"]
    # rendered selection/focus colors: the token vars carry token
    # *names* (selection.background: "text"), which css cannot
    # paint. default selection maps to the system colors so
    # material.css can bind ::selection unconditionally.
    sel_bg = colors[selection["background"]] \
        if selection["background"] != "default" else "Highlight"
    sel_fg = colors[selection["color"]] \
        if selection["color"] != "default" else "HighlightText"

    return {
        "--theme-texture-image": image,
        "--theme-texture-size": size,
        "--theme-texture-opacity": opacity,
        "--theme-motion-animation": legacy_animation,
        "--theme-heading-text-shadow": heading_shadow,
        "--theme-card-shadow": card_shadow,
        "--theme-card-backdrop-filter": backdrop,
        "--theme-card-background": card_background,
        "--theme-card-border-width": card_border_width,
        "--theme-card-border-color": card_border_color,
        "--theme-control-border-color": colors["borderStrong"],
        "--theme-separator-color": colors["separator"],
        "--theme-selection-bg": sel_bg,
        "--theme-selection-fg": sel_fg,
        "--theme-focus-color":
            colors[structure["focus"]["outlineColor"]],
        # living engine parameters (neutral on static themes, so
        # the engine can read vars unconditionally and retune
        # derivation keys off texture kind, not var presence)
        "--theme-living-density":
            str(tex["density"]) if living else "0",
        "--theme-living-glyph": colors[tex["glyph"]],
        "--theme-living-effects":
            tex["effects"] if living else "none",
        "--theme-living-resting":
            tex["resting"] if living else "none",
    }


# names an adapter _structureVars entry may bind with "@<name>"
# (rendered material vars have no group.token path).
MATERIAL_VAR_NAMES = {
    "texture-image", "texture-size", "texture-opacity",
    "motion-animation", "heading-text-shadow", "card-shadow",
    "card-backdrop-filter", "card-background", "card-border-width",
    "card-border-color", "control-border-color", "separator-color",
    "selection-bg", "selection-fg", "focus-color",
    "living-density", "living-glyph", "living-effects",
    "living-resting",
} | {f"anim-{slot}{suffix}" for slot in ANIMATION_SLOTS
     for suffix in ("", "-name", "-duration", "-easing",
                    "-intensity")}


def generate(theme, adapter=None):
    """generate vendored css for a validated theme definition.

    canonical (adapter=None): --theme-* vars + universal structural
    rules. with an adapter mapping (dict of canonical token -> css
    var name, plus optional "_order"): the project's variable names
    in the adapter's order for colors, structure tokens still as
    --theme-* vars (the reskin layer is canonical), universal rules
    referencing the adapter's names. adapter "_derived" declares
    project vars computed from resolved colors ("{token}" templates);
    "_structureVars" binds project vars to structure tokens
    ("group.token" paths, e.g. dashboard --shadow/--radius).
    """
    validate(theme)
    tid = theme["id"]
    lines = _header(theme, adapter.get("_name") if adapter else None)
    palettes = theme.get("palettes") or []

    def var_ref(token):
        if adapter and token in adapter:
            return f"var({adapter[token]})"
        return f"var(--theme-{_kebab(token)})"

    def color_rule(selector, colors, comment, scheme=None):
        lines.append(f"/* {comment} */")
        lines.append(f"{selector} {{")
        if scheme:
            lines.append(f"  color-scheme: {scheme};")
        if adapter:
            order = adapter.get("_order") or COLOR_TOKENS
            for token in order:
                if token in adapter:
                    lines.append(f"  {adapter[token]}: {colors[token]};")
            for var, template in (adapter.get("_derived")
                                  or {}).items():
                value = template
                for token in COLOR_TOKENS:
                    value = value.replace("{" + token + "}",
                                          colors[token])
                lines.append(f"  {var}: {value};")
        else:
            for token in COLOR_TOKENS:
                lines.append(f"  --theme-{_kebab(token)}: {colors[token]};")
        lines.append("}")
        lines.append("")

    desc = theme.get("description") or theme["name"]
    color_rule(f':root[data-theme="{tid}"]', resolved_colors(theme),
               f"{tid}: {desc}")
    for palette in palettes:
        color_rule(
            f':root[data-theme="{tid}"][data-palette="{palette["id"]}"]',
            resolved_colors(theme, palette),
            f"{tid} / {palette['name']}",
            scheme=palette.get("scheme"))
    if theme.get("colorsDark"):
        dark = dict(theme["colors"])
        dark.update(theme["colorsDark"])
        lines.append("@media (prefers-color-scheme: dark) {")
        color_rule(f':root[data-theme="{tid}"]', dark,
                   f"{tid} dark (scheme auto)")
        lines.append("}")
        lines.append("")

    if True:
        # structure tokens as vars, then the universal rules. emitted
        # in adapter mode too: structure is canonical even when the
        # project's color names are not.
        structure = resolved_structure(theme)
        lines.append(f"/* {tid} structure tokens (the reskin layer; "
                     "projects map these onto their components) */")
        lines.append(f':root[data-theme="{tid}"] {{')
        if theme.get("scheme", "dark") != "auto":
            lines.append(f"  color-scheme: {theme.get('scheme', 'dark')};")
        for group in STRUCTURE_DEFAULTS:
            for token, value in structure[group].items():
                if group == "markers" and token != "cursor":
                    value = json.dumps(value, ensure_ascii=False)  # content strings; css has no \u escapes
                lines.append(
                    f"  --theme-{group}-{_kebab(token)}: {value};")
        rendered = material_vars(structure,
                                 resolved_colors(theme),
                                 resolved_animation(theme))
        rendered.update(animation_vars(theme))
        for var, value in rendered.items():
            lines.append(f"  {var}: {value};")
        if adapter:
            for var, path in (adapter.get("_structureVars")
                              or {}).items():
                if path.startswith("@"):
                    # rendered material var, aliased for projects
                    # whose css speaks other names
                    lines.append(f"  {var}: var(--theme-{path[1:]});")
                else:
                    group, _, token = path.partition(".")
                    lines.append(f"  {var}: {structure[group][token]};")
        lines.append("}")
        lines.append("")
        sel = structure["selection"]
        if sel["background"] != "default" or sel["color"] != "default":
            decls = []
            if sel["background"] != "default":
                decls.append(f"background: {var_ref(sel['background'])}")
            if sel["color"] != "default":
                decls.append(f"color: {var_ref(sel['color'])}")
            lines.append(f':root[data-theme="{tid}"] ::selection'
                         f"{{{';'.join(decls)}}}")
        focus = structure["focus"]
        lines.append(
            f':root[data-theme="{tid}"] :focus-visible{{outline:'
            f"{focus['outlineWidth']} solid "
            f"{var_ref(focus['outlineColor'])};"
            f"outline-offset:{focus['outlineOffset']}}}")
        typo = structure["typography"]
        if typo["headingCase"] != "none" or \
                typo["headingLetterSpacing"] != "0":
            decls = []
            if typo["headingCase"] != "none":
                decls.append(f"text-transform:{typo['headingCase']}")
            if typo["headingLetterSpacing"] != "0":
                decls.append(
                    f"letter-spacing:{typo['headingLetterSpacing']}")
            lines.append(f':root[data-theme="{tid}"] h1,'
                         f':root[data-theme="{tid}"] h2'
                         f"{{{';'.join(decls)}}}")
        if typo["buttonCase"] != "none" or \
                typo["buttonLetterSpacing"] != "0":
            decls = []
            if typo["buttonCase"] != "none":
                decls.append(f"text-transform:{typo['buttonCase']}")
            if typo["buttonLetterSpacing"] != "0":
                decls.append(
                    f"letter-spacing:{typo['buttonLetterSpacing']}")
            lines.append(f':root[data-theme="{tid}"] button'
                         f"{{{';'.join(decls)}}}")
        lines.append("")
        lines.extend(custom_keyframes_css(theme))

    hatch = theme.get("escapeHatch")
    if hatch:
        lines.append(f"/* escape hatch: {hatch['reason']} */")
        lines.append(hatch["css"].rstrip())
        lines.append("")
    return "\n".join(lines)


def load_adapter(name):
    """load adapters/<name>.json (canonical token -> project var)."""
    path = os.path.join(HERE, "adapters", f"{name}.json")
    with open(path) as f:
        adapter = json.load(f)
    adapter["_name"] = name
    unknown = set(adapter) - set(COLOR_TOKENS) - {
        "_order", "_name", "_comment", "_derived", "_structureVars"}
    if unknown:
        raise ThemeError(f"adapter {name}: unknown tokens {sorted(unknown)}")
    for var, template in (adapter.get("_derived") or {}).items():
        if not var.startswith("--") or not isinstance(template, str):
            raise ThemeError(f"adapter {name}: bad _derived {var!r}")
        for ref in re.findall(r"\{(\w+)\}", template):
            if ref not in COLOR_TOKENS:
                raise ThemeError(
                    f"adapter {name}: _derived {var} references "
                    f"unknown token {ref!r}")
    for var, path in (adapter.get("_structureVars") or {}).items():
        path = str(path)
        if path.startswith("@"):
            ok = path[1:] in MATERIAL_VAR_NAMES
        else:
            group, _, token = path.partition(".")
            ok = token in STRUCTURE_DEFAULTS.get(group, {})
        if not var.startswith("--") or not ok:
            raise ThemeError(
                f"adapter {name}: bad _structureVars {var!r}: {path!r}")
    return adapter


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("definition", help="themes/<id>.json")
    parser.add_argument("--adapter", help="adapter name (adapters/<name>.json)")
    parser.add_argument("--out", help="write css here (default: stdout)")
    parser.add_argument("--check", action="store_true",
                        help="validate only, generate nothing")
    args = parser.parse_args(argv)
    with open(args.definition) as f:
        theme = json.load(f)
    try:
        validate(theme)
        if args.check:
            print(f"{theme['id']}: valid")
            return 0
        adapter = load_adapter(args.adapter) if args.adapter else None
        css = generate(theme, adapter)
    except ThemeError as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    if args.out:
        with open(args.out, "w") as f:
            f.write(css)
        print(f"wrote {args.out}")
    else:
        sys.stdout.write(css)
    return 0


if __name__ == "__main__":
    sys.exit(main())
