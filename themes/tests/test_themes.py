"""tests for the themes repo: schema validation, the contrast gate,
generator output, token coverage, and playa equivalence with the
player's hand-set values. run: python3 -m unittest discover -s tests -v
"""
import copy
import glob
import json
import os
import re
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import generate as g  # noqa: E402


def load(name):
    with open(os.path.join(ROOT, "themes", name)) as f:
        return json.load(f)


def rule_vars(css, selector):
    """custom properties of one rule, as an ordered dict."""
    m = re.search(re.escape(selector) + r"\s*\{([^}]*)\}", css)
    assert m, f"rule {selector} not found"
    out = {}
    for decl in m.group(1).split(";"):
        decl = decl.strip()
        if decl.startswith("--"):
            name, _, value = decl.partition(":")
            out[name.strip()] = value.strip()
    return out


# playa's hand-set values in the player before extraction
# (tools/generate_themes.py EXTRA["playa"], assets/themes.css).
# the adapter output must reproduce these exactly.
PLAYA_PLAYER_VARS = {
    "--bg": "#050505", "--pane": "#0a0a0a", "--pane2": "#111111",
    "--row": "#111111", "--line": "#222222", "--line-strong": "#333333",
    "--dim": "#555555", "--text": "#d8ffe9", "--muted": "#9aa79f",
    "--green": "#00ff66", "--amber": "#ffb000", "--pink": "#ff00c8",
    "--cyan": "#00e5d0", "--red": "#ff5d8f", "--tint": "#131a13",
    "--tint2": "#0d2b18", "--on-green": "#050505",
    "--on-cyan": "#050505", "--on-pink": "#050505",
}


class TestDefinitions(unittest.TestCase):
    def test_every_definition_validates(self):
        paths = glob.glob(os.path.join(ROOT, "themes", "*.json"))
        self.assertTrue(paths, "no theme definitions found")
        for path in paths:
            with open(path) as f:
                g.validate(json.load(f))

    def test_playa_is_palette_less_with_gohu(self):
        playa = load("playa.json")
        self.assertEqual(playa["palettes"], [])
        self.assertEqual(playa["font"]["preferred"], "gohu")

    def test_schema_json_matches_generator_constants(self):
        with open(os.path.join(ROOT, "schema.json")) as f:
            schema = json.load(f)
        self.assertEqual(schema["properties"]["colors"]["required"],
                         g.COLOR_TOKENS)
        groups = schema["properties"]["structure"]["properties"]
        self.assertEqual(set(groups), set(g.STRUCTURE_DEFAULTS))
        for group, defaults in g.STRUCTURE_DEFAULTS.items():
            self.assertEqual(set(groups[group]["properties"]),
                             set(defaults), group)


class TestContrastGate(unittest.TestCase):
    """text/muted vs background/surface >= 4.5:1, base + palettes."""

    def test_playa_ratios_clear_the_gate_with_room(self):
        # the evidence for a hard gate over a warning: playa, the
        # only extracted theme, is nowhere near the floor.
        colors = load("playa.json")["colors"]
        expected = {("text", "background"): 18.83,
                    ("text", "surface"): 18.29,
                    ("muted", "background"): 8.15,
                    ("muted", "surface"): 7.92}
        for (fg, ground), ratio in expected.items():
            got = g._contrast_ratio(g._parse_color(colors[fg])[:3],
                                    g._parse_color(colors[ground])[:3])
            self.assertAlmostEqual(got, ratio, delta=0.01,
                                   msg=f"{fg} on {ground}")
            self.assertGreaterEqual(got, g.CONTRAST_MIN)
        g.validate(load("playa.json"))  # and it validates, of course

    def test_passing_light_definition_validates(self):
        theme = load("playa.json")
        theme["scheme"] = "light"
        theme["colors"].update({"background": "#ffffff",
                                "surface": "#f0f0f0",
                                "text": "#111111",
                                "muted": "#444444"})
        g.validate(theme)

    def test_short_hex_and_rgb_values_are_parsed(self):
        theme = load("playa.json")
        theme["colors"].update({"background": "#000",
                                "surface": "rgb(17, 17, 17)",
                                "text": "#fff",
                                "muted": "rgb(170 170 170)"})
        g.validate(theme)

    def test_failing_definition_is_rejected_and_does_not_generate(self):
        theme = load("playa.json")
        theme["colors"]["muted"] = "#555555"  # 2.73:1 on background
        with self.assertRaises(g.ThemeError) as caught:
            g.validate(theme)
        self.assertIn("muted", str(caught.exception))
        self.assertIn("4.5:1", str(caught.exception))
        with self.assertRaises(g.ThemeError):
            g.generate(theme)

    def test_palette_failure_rejected_even_when_base_passes(self):
        theme = load("playa.json")
        # base colors untouched and passing; this palette washes
        # muted out against its own background (1.00:1).
        theme["palettes"] = [{"id": "washed", "name": "Washed",
                              "colors": {"background": "#9aa79f"}}]
        with self.assertRaises(g.ThemeError) as caught:
            g.validate(theme)
        self.assertIn("palette 'washed'", str(caught.exception))
        self.assertIn("muted", str(caught.exception))

    def test_unparseable_gated_values_are_rejected_not_skipped(self):
        # color-mix()/var()/transparent in a gated token would make
        # the gate opt-out by spelling; the schema stores resolved
        # colors, so these must resolve in the definition.
        for value in ("color-mix(in srgb, #ffffff, #000000)",
                      "var(--ink)", "transparent"):
            theme = load("playa.json")
            theme["colors"]["text"] = value
            with self.subTest(value=value):
                with self.assertRaises(g.ThemeError) as caught:
                    g.validate(theme)
                self.assertIn("cannot resolve", str(caught.exception))

    def test_alpha_is_composited_not_ignored(self):
        theme = load("playa.json")
        theme["colors"]["text"] = "rgba(216, 255, 233, 0.9)"
        g.validate(theme)  # still bright over the near-black ground
        theme["colors"]["text"] = "rgba(216, 255, 233, 0.2)"
        with self.assertRaises(g.ThemeError):
            g.validate(theme)  # composited, it is mostly background

    def test_translucent_surface_composites_over_background(self):
        theme = load("playa.json")
        theme["colors"]["surface"] = "rgba(255, 255, 255, 0.05)"
        g.validate(theme)  # glass card over the page ground

    def test_translucent_background_is_rejected(self):
        theme = load("playa.json")
        theme["colors"]["background"] = "rgba(5, 5, 5, 0.5)"
        with self.assertRaises(g.ThemeError) as caught:
            g.validate(theme)
        self.assertIn("translucent page ground",
                      str(caught.exception))

    def test_schema_json_documents_the_gate(self):
        # json schema cannot express a cross-field contrast rule, so
        # schema.json carries it as prose; pin that it stays there.
        with open(os.path.join(ROOT, "schema.json")) as f:
            schema = json.load(f)
        self.assertIn("4.5:1", schema["description"])
        self.assertIn("4.5:1",
                      schema["properties"]["colors"]["description"])


class TestPlayaEquivalence(unittest.TestCase):
    def test_adapter_output_reproduces_hand_set_vars_exactly(self):
        css = g.generate(load("playa.json"), g.load_adapter("player"))
        got = rule_vars(css, ':root[data-theme="playa"]')
        self.assertEqual(got, PLAYA_PLAYER_VARS)
        # order too: the player's declared VAR_ORDER
        self.assertEqual(list(got), list(PLAYA_PLAYER_VARS))

    def test_adapter_output_also_emits_structure(self):
        # dec 11 dashboard migration: adapter mode emits the color
        # rule in project names PLUS the canonical structure-token
        # rule and universal rules (structure is canonical even when
        # color names are not). playa: color rule + structure rule +
        # focus rule.
        css = g.generate(load("playa.json"), g.load_adapter("player"))
        rules = re.findall(r":root[^{]+\{", css)
        self.assertEqual(len(rules), 3)
        self.assertIn("--theme-radius-card:", css)
        self.assertIn("outline:2px solid var(--cyan)", css)

    def test_canonical_playa_emits_no_selection_rule(self):
        # playa selection is the browser default; emitting a rule
        # would change rendering in adopting projects.
        css = g.generate(load("playa.json"))
        self.assertNotIn("::selection", css)


class TestGigglebitchAdapter(unittest.TestCase):
    """dec 11 gigglebitch adoption: the IDE's variable names,
    generated for the whole catalogue (oz: adopt the global set)."""

    def test_hub_maps_onto_ide_vars(self):
        css = g.generate(load("hub.json"),
                         g.load_adapter("gigglebitch"))
        got = rule_vars(css, ':root[data-theme="hub"]')
        self.assertEqual(got["--bg"], "#050505")
        self.assertEqual(got["--ink"], "#eceade")
        self.assertEqual(got["--green"], "#00ff66")
        self.assertEqual(got["--cyan"], "#00e5d0")
        # derived vocabulary follows resolved colors, so palettes
        # reskin the panel/chip/chroma vars too
        self.assertEqual(got["--panel"], "#0b0b0a")
        self.assertIn("color-mix", got["--chip"])
        self.assertIn("--radius: 3px;", css)
        self.assertIn("--shadow: 6px 6px 0", css)

    def test_whole_catalogue_generates(self):
        adapter = g.load_adapter("gigglebitch")
        paths = glob.glob(os.path.join(ROOT, "themes", "*.json"))
        self.assertEqual(len(paths), 24)
        for path in paths:
            with open(path) as f:
                theme = json.load(f)
            css = g.generate(theme, adapter)
            self.assertIn(f':root[data-theme="{theme["id"]}"]', css)
            self.assertIn("--bg:", css, theme["id"])
        terminal = g.generate(load("terminal.json"), adapter)
        self.assertEqual(terminal.count("[data-palette="), 34)


class TestHubLanguageAdapter(unittest.TestCase):
    """dec 13 rollout: hub-language adapter generalized from
    gigglebitch's for the direction-04 properties (hub, plates,
    essays, journal, living-wiki, lyrics, markus, suno, ipa,
    barback). one vendored stylesheet reskins all of them."""

    def test_hub_and_paper_map_onto_hub_vars(self):
        adapter = g.load_adapter("hub-language")
        hub = rule_vars(g.generate(load("hub.json"), adapter),
                        ':root[data-theme="hub"]')
        self.assertEqual(hub["--bg"], "#050505")
        self.assertEqual(hub["--ink"], "#eceade")
        self.assertEqual(hub["--acc"], "#00ff66")
        self.assertEqual(hub["--pane-bg"], "#0b0b0a")
        paper = rule_vars(g.generate(load("paper.json"), adapter),
                          ':root[data-theme="paper"]')
        # legacy light pole lands on paper: light ground, dark ink
        self.assertEqual(paper["--bg"], "#f7f2e7")
        self.assertEqual(paper["--ink"], "#26221a")

    def test_whole_catalogue_generates_with_palettes(self):
        adapter = g.load_adapter("hub-language")
        paths = glob.glob(os.path.join(ROOT, "themes", "*.json"))
        self.assertEqual(len(paths), 24)
        for path in paths:
            with open(path) as f:
                theme = json.load(f)
            css = g.generate(theme, adapter)
            self.assertIn(f':root[data-theme="{theme["id"]}"]', css)
            for var in ("--bg:", "--ink:", "--topbar-bg:", "--acc:"):
                self.assertIn(var, css, theme["id"])
        terminal = g.generate(load("terminal.json"), adapter)
        self.assertEqual(terminal.count("[data-palette="), 34)
        bbs = g.generate(load("bbs.json"), adapter)
        self.assertEqual(bbs.count("[data-palette="), 8)


class TestEveryAdapter(unittest.TestCase):
    """dec 13 rollout: every adapter in adapters/ must generate
    the whole catalogue (24 themes, palettes included) without
    error — a broken adapter is a project that silently stops
    reskinning on the next regeneration."""

    def test_every_adapter_generates_whole_catalogue(self):
        adapters = sorted(glob.glob(os.path.join(ROOT, "adapters", "*.json")))
        self.assertGreaterEqual(len(adapters), 10)
        themes = []
        for path in glob.glob(os.path.join(ROOT, "themes", "*.json")):
            with open(path) as f:
                themes.append(json.load(f))
        self.assertEqual(len(themes), 24)
        for apath in adapters:
            name = os.path.basename(apath)[:-5]
            adapter = g.load_adapter(name)
            for theme in themes:
                css = g.generate(theme, adapter)
                self.assertIn(f':root[data-theme="{theme["id"]}"]', css,
                              f"{name}/{theme['id']}")


class TestTokenCoverage(unittest.TestCase):
    def test_canonical_emits_every_token(self):
        css = g.generate(load("playa.json"))
        for token in g.COLOR_TOKENS:
            self.assertIn(f"--theme-{g._kebab(token)}:", css, token)
        for group, defaults in g.STRUCTURE_DEFAULTS.items():
            for token in defaults:
                self.assertIn(f"--theme-{group}-{g._kebab(token)}:", css,
                              f"{group}.{token}")

    def test_defaults_fill_omitted_structure(self):
        theme = load("playa.json")
        del theme["structure"]
        resolved = g.resolved_structure(theme)
        self.assertEqual(resolved["radius"]["card"], "8px")
        self.assertEqual(resolved["overlay"]["kind"], "none")
        css = g.generate(theme)  # still generates, fully covered
        self.assertIn("--theme-radius-card: 8px;", css)


class TestPalettes(unittest.TestCase):
    def synthetic(self):
        theme = load("playa.json")
        theme["id"] = "synthetic"
        theme["palettes"] = [
            {"id": "amber", "name": "Amber phosphor",
             "colors": {"background": "#120b00", "text": "#ffb000"}},
            {"id": "green", "name": "Green phosphor",
             "colors": {"background": "#001203"}},
        ]
        theme["defaultPalette"] = "amber"
        return theme

    def test_bare_rule_carries_default_palette(self):
        css = g.generate(self.synthetic())
        bare = rule_vars(css, ':root[data-theme="synthetic"]')
        self.assertEqual(bare["--theme-background"], "#120b00")
        self.assertEqual(bare["--theme-text"], "#ffb000")
        # untouched tokens inherit the theme colors
        self.assertEqual(bare["--theme-positive"], "#00ff66")

    def test_palette_rules_override_subset_and_inherit_rest(self):
        css = g.generate(self.synthetic())
        green = rule_vars(
            css, ':root[data-theme="synthetic"][data-palette="green"]')
        self.assertEqual(green["--theme-background"], "#001203")
        self.assertEqual(green["--theme-text"], "#d8ffe9")


class TestStructuralRules(unittest.TestCase):
    def test_selection_and_heading_rules_when_set(self):
        theme = load("playa.json")
        theme["structure"]["selection"] = {"background": "text",
                                           "color": "background"}
        theme["structure"]["typography"]["headingCase"] = "uppercase"
        theme["structure"]["typography"]["headingLetterSpacing"] = ".08em"
        css = g.generate(theme)
        self.assertIn("::selection{background: var(--theme-text);"
                      "color: var(--theme-background)}", css)
        self.assertIn("text-transform:uppercase", css)
        self.assertIn("letter-spacing:.08em", css)

    def test_escape_hatch_emitted_with_reason(self):
        theme = load("playa.json")
        theme["escapeHatch"] = {
            "reason": "a meter strip no token describes",
            "css": ':root[data-theme="playa"] .meter{height:6px}',
        }
        css = g.generate(theme)
        self.assertIn("escape hatch: a meter strip", css)
        self.assertIn(".meter{height:6px}", css)


class TestValidationRejects(unittest.TestCase):
    def setUp(self):
        self.theme = load("playa.json")

    def assert_rejected(self, mutate):
        theme = copy.deepcopy(self.theme)
        mutate(theme)
        with self.assertRaises(g.ThemeError):
            g.validate(theme)

    def test_unknown_top_level_key(self):
        self.assert_rejected(lambda t: t.update({"colour": {}}))

    def test_unknown_color_token(self):
        self.assert_rejected(lambda t: t["colors"].update({"bg": "#000"}))

    def test_missing_color_token(self):
        self.assert_rejected(lambda t: t["colors"].pop("muted"))

    def test_bad_color_value(self):
        self.assert_rejected(
            lambda t: t["colors"].update({"background": "blackish"}))

    def test_bad_enum(self):
        self.assert_rejected(lambda t: t["structure"]["overlay"].update(
            {"kind": "sparkles"}))

    def test_unknown_structure_token(self):
        self.assert_rejected(lambda t: t["structure"]["radius"].update(
            {"pill": "999px"}))

    def test_duplicate_palette_id(self):
        def mutate(t):
            t["palettes"] = [{"id": "amber", "name": "a", "colors": {}},
                             {"id": "amber", "name": "b", "colors": {}}]
        self.assert_rejected(mutate)

    def test_escape_hatch_needs_reason(self):
        self.assert_rejected(lambda t: t.update(
            {"escapeHatch": {"css": ".x{}"}}))

    def test_default_palette_must_exist(self):
        self.assert_rejected(lambda t: t.update(
            {"defaultPalette": "nope"}))


if __name__ == "__main__":
    unittest.main()


class TestSchemaExtensions(unittest.TestCase):
    """dec 11 dashboard-migration additions: colorsDark (classic),
    palette scheme (terminal light palettes), adapter _derived /
    _structureVars (dashboard --yellow/--shadow/--radius)."""

    def auto_theme(self):
        theme = load("playa.json")
        theme["id"] = "synthetic-auto"
        theme["scheme"] = "auto"
        theme["colorsDark"] = {"background": "#101010",
                               "surface": "#181818"}
        return theme

    def test_colors_dark_emits_media_rule(self):
        css = g.generate(self.auto_theme())
        self.assertIn("@media (prefers-color-scheme: dark)", css)
        self.assertIn("--theme-background: #101010;", css)

    def test_colors_dark_requires_auto_scheme(self):
        theme = self.auto_theme()
        theme["scheme"] = "dark"
        with self.assertRaises(g.ThemeError):
            g.validate(theme)

    def test_colors_dark_contrast_gated(self):
        theme = self.auto_theme()
        theme["colorsDark"] = {"background": "#d8ffe9"}  # text on text
        with self.assertRaises(g.ThemeError) as caught:
            g.validate(theme)
        self.assertIn("colorsDark", str(caught.exception))

    def test_palette_scheme_emits_color_scheme(self):
        theme = load("playa.json")
        theme["palettes"] = [{"id": "lite", "name": "Lite",
                              "scheme": "light",
                              "colors": {"background": "#fafafa",
                                         "surface": "#ffffff",
                                         "text": "#111111",
                                         "muted": "#444444"}}]
        css = g.generate(theme)
        self.assertIn("color-scheme: light;", css)
        theme["palettes"][0]["scheme"] = "auto"
        with self.assertRaises(g.ThemeError):
            g.validate(theme)

    def test_adapter_derived_and_structure_vars(self):
        adapter = {"_name": "synthetic", "background": "--paper",
                   "warning": "--warn", "surface": "--card",
                   "_derived": {
                       "--yellow":
                           "color-mix(in srgb, {warning} 22%, {surface})"},
                   "_structureVars": {"--radius": "radius.card",
                                      "--shadow": "shadow.value"}}
        css = g.generate(load("playa.json"), adapter)
        self.assertIn(
            "--yellow: color-mix(in srgb, #ffb000 22%, #0a0a0a);", css)
        self.assertIn("--radius: 8px;", css)
        self.assertIn("--shadow: 0 8px 28px rgba(0,0,0,.65);", css)

    def test_adapter_rejects_bad_refs(self):
        import tempfile
        for bad in ({"_derived": {"--x": "{nope}"}},
                    {"_structureVars": {"--x": "radius.nope"}}):
            with tempfile.TemporaryDirectory() as td:
                os.makedirs(os.path.join(td, "adapters"))
                with open(os.path.join(td, "adapters", "bad.json"),
                          "w") as f:
                    json.dump(bad, f)
                orig = g.HERE
                g.HERE = td
                try:
                    with self.assertRaises(g.ThemeError):
                        g.load_adapter("bad")
                finally:
                    g.HERE = orig


class TestOrigin(unittest.TestCase):
    """oz dec 11: selector segregates themes by origin project."""

    def test_every_definition_has_origin(self):
        for path in glob.glob(os.path.join(ROOT, "themes", "*.json")):
            with open(path) as f:
                theme = json.load(f)
            self.assertIn("origin", theme, path)
            g.validate(theme)

    def test_playa_origin_is_la_playa(self):
        self.assertEqual(load("playa.json")["origin"], "la.playa")

    def test_dashboard_thirteen_origin_dashboard(self):
        for tid in ("hub", "phosphor", "terminal", "bbs", "classic",
                    "gameboy", "c64", "vhs", "paper", "midnight",
                    "synthwave", "studio", "helm"):
            self.assertEqual(load(f"{tid}.json")["origin"], "dashboard")

    def test_origin_required_and_slug_shaped(self):
        theme = load("playa.json")
        del theme["origin"]
        with self.assertRaises(g.ThemeError):
            g.validate(theme)
        theme["origin"] = "La Playa!"
        with self.assertRaises(g.ThemeError):
            g.validate(theme)


class TestMaterialLayer(unittest.TestCase):
    """dec 13 2026 material-layer pilot (oz approved): themes felt
    like palette+font swaps because structure tokens were emitted
    as vars nobody rendered. border roles, texture, and motion are
    now tokens the generator renders into material vars, and the
    shared material.css binds them to generic roles."""

    def test_bad_material_values_rejected(self):
        cases = [
            {"border": {"panelStyle": "wavy"}},
            {"border": {"separatorStyle": "groovy"}},
            {"texture": {"kind": "sparkles"}},
            {"texture": {"kind": "scanlines", "intensity": 0.61}},
            {"texture": {"kind": "scanlines", "intensity": -0.1}},
            {"texture": {"scale": "huge"}},
            {"motion": {"kind": "spin"}},
            {"motion": {"kind": "flicker", "duration": "fast"}},
            {"chrome": {"card": "floating"}},
            {"typography": {"headingShadow": "neon"}},
        ]
        for structure in cases:
            theme = load("playa.json")
            theme["structure"].update(structure)
            with self.subTest(structure=structure):
                with self.assertRaises(g.ThemeError):
                    g.validate(theme)

    def test_texture_intensity_at_cap_validates(self):
        theme = load("playa.json")
        theme["structure"]["texture"] = {"kind": "tracking",
                                         "intensity": 0.6}
        g.validate(theme)

    def test_role_styles_inherit_legacy_border_style(self):
        theme = load("playa.json")
        theme["structure"]["border"] = {"style": "dotted"}
        resolved = g.resolved_structure(theme)["border"]
        self.assertEqual(resolved["panelStyle"], "dotted")
        self.assertEqual(resolved["controlStyle"], "dotted")
        self.assertEqual(resolved["separatorStyle"], "dotted")
        # an explicit role wins over the legacy style
        theme["structure"]["border"]["separatorStyle"] = "dashed"
        resolved = g.resolved_structure(theme)["border"]
        self.assertEqual(resolved["separatorStyle"], "dashed")
        self.assertEqual(resolved["panelStyle"], "dotted")
        # no border group at all: neutral solid
        del theme["structure"]["border"]
        resolved = g.resolved_structure(theme)["border"]
        self.assertEqual(resolved["panelStyle"], "solid")

    def test_material_vars_rendered_canonical_and_adapter(self):
        theme = load("playa.json")
        theme["structure"]["texture"] = {"kind": "tracking",
                                         "intensity": 0.4,
                                         "scale": "6px"}
        theme["structure"]["motion"] = {"kind": "tracking-drift",
                                        "duration": "7s"}
        theme["structure"]["typography"]["headingShadow"] = "chroma"
        for adapter in (None, g.load_adapter("hub-language")):
            css = g.generate(theme, adapter)
            for var in ("--theme-texture-image:",
                        "--theme-texture-size:",
                        "--theme-texture-opacity: 0.4;",
                        "--theme-motion-animation:",
                        "theme-tracking-drift 7s",
                        "--theme-heading-text-shadow:",
                        "--theme-card-shadow:",
                        "--theme-card-backdrop-filter:",
                        "--theme-border-panel-style:",
                        "--theme-border-control-style:",
                        "--theme-border-separator-style:"):
                self.assertIn(var, css, var)
        # texture recipe is baked from theme colors (adapter output
        # has no --theme-* color vars to reference)
        self.assertIn("#ff00c8", g.generate(
            theme, g.load_adapter("hub-language")))

    def test_neutral_defaults_render_neutral_material(self):
        css = g.generate(load("playa.json"))
        self.assertIn("--theme-texture-image: none;", css)
        self.assertIn("--theme-texture-opacity: 0;", css)
        self.assertIn("--theme-motion-animation: none;", css)
        self.assertIn("--theme-heading-text-shadow: none;", css)
        self.assertIn("--theme-card-backdrop-filter: none;", css)

    def test_material_css_contract(self):
        with open(os.path.join(ROOT, "material.css")) as f:
            css = f.read()
        self.assertIn("prefers-reduced-motion", css)
        self.assertIn("pointer-events: none", css)
        self.assertIn("body::before", css)
        self.assertIn("var(--theme-texture-image", css)
        self.assertIn("var(--theme-motion-animation", css)
        self.assertIn("@keyframes theme-tracking-drift", css)
        self.assertIn("@keyframes theme-flicker", css)
        # no per-theme selectors: material.css renders from vars only
        self.assertNotIn("data-theme", css)
        # no external fonts
        self.assertNotIn("@font-face", css)
        self.assertNotIn("http", css)


class TestPilotDistinctness(unittest.TestCase):
    """the pilot's whole point, as a signature test: the six pilot
    themes must differ from each other in at least four material
    properties. if a future edit collapses two of them back into
    palette swaps, this fails instead of oz noticing by eye."""

    MATERIAL_PROPS = [
        "--theme-border-panel-style", "--theme-border-control-style",
        "--theme-border-separator-style", "--theme-border-width",
        "--theme-radius-card", "--theme-texture-image",
        "--theme-texture-size", "--theme-texture-opacity",
        "--theme-motion-animation", "--theme-heading-text-shadow",
        "--theme-card-shadow", "--theme-card-backdrop-filter",
        "--theme-typography-heading-case",
        "--theme-typography-heading-letter-spacing",
        "--theme-density-row-padding-y", "--theme-selection-bg",
        # living material (dec 13 2026): kind + engine params are
        # material differences — hub's living field vs a static
        # halftone must count, not collapse into the resting recipe
        "--theme-texture-kind", "--theme-living-density",
        "--theme-living-effects",
    ]

    def signature(self, tid):
        css = g.generate(load(f"{tid}.json"))
        # structure rule is the second :root rule for the theme
        rules = re.findall(
            r':root\[data-theme="' + tid + r'"\] \{([^}]*)\}', css)
        vars_ = {}
        for rule in rules:
            for decl in rule.split(";"):
                decl = decl.strip()
                if decl.startswith("--"):
                    name, _, value = decl.partition(":")
                    vars_[name.strip()] = value.strip()
        return tuple(vars_[p] for p in self.MATERIAL_PROPS)

    def test_pilot_themes_pairwise_distinct(self):
        pilots = ["vhs", "gameboy", "paper", "lsdj", "nanoloop",
                  "playa"]
        sigs = {tid: self.signature(tid) for tid in pilots}
        for i, a in enumerate(pilots):
            for b in pilots[i + 1:]:
                differing = sum(1 for x, y in zip(sigs[a], sigs[b])
                                if x != y)
                self.assertGreaterEqual(
                    differing, 4,
                    f"{a} vs {b}: only {differing} material "
                    f"properties differ")

    def test_trackist_extractions(self):
        lsdj = load("lsdj.json")
        self.assertEqual(lsdj["origin"], "trackist")
        self.assertEqual(lsdj["font"]["preferred"], "heavydata")
        self.assertEqual(lsdj["colors"]["background"], "#9bbc0f")
        self.assertEqual(lsdj["colors"]["surface"], "#91b30f")
        self.assertEqual(lsdj["colors"]["text"], "#0f380f")
        self.assertEqual(lsdj["palettes"], [])
        nano = load("nanoloop.json")
        self.assertEqual(nano["origin"], "trackist")
        self.assertEqual(nano["font"]["preferred"], "gohu")
        self.assertEqual(nano["colors"]["background"], "#0a0a0a")
        self.assertEqual(nano["colors"]["text"], "#e8e8e8")
        self.assertEqual(nano["structure"]["texture"]["kind"], "none")


class TestMaterialAdapters(unittest.TestCase):
    """material pilot adapters: hub-language binds the material
    roles into hub vocabulary; trackist gets its own adapter so it
    can consume the shared lsdj/nanoloop definitions (the batch
    added the other eight + every adapter's material bindings;
    see TestEveryAdapterBindsMaterial)."""

    def test_hub_language_binds_material_roles(self):
        css = g.generate(load("vhs.json"),
                         g.load_adapter("hub-language"))
        self.assertIn("--border-panel-style: solid;", css)
        self.assertIn("--border-separator-style: dashed;", css)
        self.assertIn("--texture-image: var(--theme-texture-image);",
                      css)
        self.assertIn("--motion-animation: "
                      "var(--theme-motion-animation);", css)
        self.assertIn("--heading-text-shadow: "
                      "var(--theme-heading-text-shadow);", css)
        self.assertIn("--card-shadow: var(--theme-card-shadow);", css)

    def test_trackist_adapter_maps_lsdj_and_nanoloop(self):
        adapter = g.load_adapter("trackist")
        css = g.generate(load("lsdj.json"), adapter)
        got = rule_vars(css, ':root[data-theme="lsdj"]')
        self.assertEqual(got["--bg-dark"], "#9bbc0f")
        self.assertEqual(got["--bg-panel"], "#91b30f")
        self.assertEqual(got["--text-main"], "#0f380f")
        self.assertEqual(got["--border-color"], "#7c9f0f")
        self.assertEqual(got["--accent-green"], "#306230")
        self.assertEqual(got["--accent-cyan"], "#1f5a4a")
        self.assertEqual(got["--accent-red"], "#8a2a2a")
        self.assertEqual(got["--accent-pink"], "#7a3a5a")
        self.assertIn("--border-panel-style: solid;", css)
        self.assertIn("--texture-image: var(--theme-texture-image);",
                      css)
        nano = rule_vars(g.generate(load("nanoloop.json"), adapter),
                         ':root[data-theme="nanoloop"]')
        self.assertEqual(nano["--bg-dark"], "#0a0a0a")
        self.assertEqual(nano["--text-main"], "#e8e8e8")
        self.assertEqual(nano["--accent-amber"], "#e8c96a")

    def test_adapter_rejects_bad_material_binding(self):
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            os.makedirs(os.path.join(td, "adapters"))
            with open(os.path.join(td, "adapters", "bad.json"),
                      "w") as f:
                json.dump({"_structureVars": {"--x": "@nope"}}, f)
            orig = g.HERE
            g.HERE = td
            try:
                with self.assertRaises(g.ThemeError):
                    g.load_adapter("bad")
            finally:
                g.HERE = orig


# dec 13 2026 material batch (oz approved ~15:58 cst): the pilot
# proved the layer on six themes; the batch gives every remaining
# central theme a material identity, extracts trackist's remaining
# eight themes as central definitions, and binds the material roles
# in every adapter. these tests are the batch's spec, written
# before the definitions (red first, tdd process).
BATCH_CENTRAL = ["hub", "phosphor", "terminal", "bbs", "classic",
                 "c64", "midnight", "synthwave", "studio", "helm"]
BATCH_TRACKIST = ["renoise", "fasttracker2", "impulse", "protracker",
                  "milky", "famitracker", "deflemask", "sunvox"]
ALL_THEMES = (["hub", "phosphor", "terminal", "bbs", "classic",
               "gameboy", "c64", "vhs", "paper", "midnight",
               "synthwave", "studio", "helm", "playa", "lsdj",
               "nanoloop"] + BATCH_TRACKIST)


class TestBatchDistinctness(TestPilotDistinctness):
    """pairwise distinctness across the whole 24-theme catalogue,
    same sixteen material properties as the pilot signature.
    exceptions, if a pair ever needs one, are named here with the
    reason — silently lowering the floor is not an option."""

    # (a, b) -> reason the pair is allowed below four differing
    # properties. empty: the batch identities clear the floor
    # outright, tracker cousins included.
    EXCEPTIONS = {}

    def test_all_24_pairwise_distinct(self):
        sigs = {tid: self.signature(tid) for tid in ALL_THEMES}
        self.assertEqual(len(sigs), 24)
        for i, a in enumerate(ALL_THEMES):
            for b in ALL_THEMES[i + 1:]:
                differing = sum(1 for x, y in zip(sigs[a], sigs[b])
                                if x != y)
                floor = 0 if (a, b) in self.EXCEPTIONS else 4
                self.assertGreaterEqual(
                    differing, floor,
                    f"{a} vs {b}: only {differing} material "
                    f"properties differ")


class TestCentralMaterialIdentities(unittest.TestCase):
    """the ten remaining central themes state a material identity:
    border roles, texture, motion, and chrome are explicit in the
    definition (no neutral defaults left unexplained). pins are
    the identity's load-bearing tokens, not every value."""

    # tid -> (panel, control, separator, texture kind, motion kind,
    #         chrome card)
    IDENTITIES = {
        # hub texture: living, not halftone (oz dec 13 ~18:31 —
        # living background is the identity, halftone resting)
        "hub": ("solid", "solid", "solid", "living", "none",
                "boxed"),
        "phosphor": ("solid", "solid", "solid", "scanlines",
                     "flicker", "plain"),
        "terminal": ("solid", "solid", "solid", "scanlines", "none",
                     "flat"),
        "bbs": ("double", "solid", "double", "none", "none",
                "boxed"),
        "classic": ("groove", "outset", "ridge", "paper", "none",
                    "beveled"),
        "c64": ("solid", "solid", "double", "grid", "none",
                "boxed-sections"),
        "midnight": ("solid", "solid", "solid", "none", "none",
                     "glass"),
        "synthwave": ("solid", "solid", "dashed", "grid",
                      "tracking-drift", "plain"),
        "studio": ("groove", "outset", "groove", "halftone", "none",
                   "accent-edge"),
        "helm": ("solid", "solid", "dashed", "grid", "none",
                 "glass"),
    }

    def test_identities_stated_and_pinned(self):
        for tid, (panel, control, separator, texture, motion,
                  card) in self.IDENTITIES.items():
            theme = load(f"{tid}.json")
            structure = theme["structure"]
            with self.subTest(theme=tid):
                # stated, not inherited: the batch rule
                self.assertEqual(
                    structure["border"]["panelStyle"], panel)
                self.assertEqual(
                    structure["border"]["controlStyle"], control)
                self.assertEqual(
                    structure["border"]["separatorStyle"], separator)
                self.assertEqual(structure["texture"]["kind"],
                                 texture)
                self.assertEqual(structure["motion"]["kind"], motion)
                self.assertEqual(structure["chrome"]["card"], card)
                self.assertLessEqual(
                    structure["texture"]["intensity"],
                    g.TEXTURE_INTENSITY_MAX)


class TestTrackistBatchExtractions(unittest.TestCase):
    """trackist's remaining eight themes as central definitions:
    origin trackist, single default palette each (the 34-palette
    library stays trackist-local, open call), ids and fonts
    identical to trackist's js/themes.js THEMES, colors from each
    theme's default palette in tools/palettes.json through the
    gen-themes.py derivation (surface = bg toward text 7%, etc.),
    muted brightened where the derivation failed the contrast
    gate (documented in schema.md)."""

    # tid -> (font, background, text) from trackist source
    EXPECTED = {
        "renoise": ("gohu", "#121214", "#d0d0d8"),
        "fasttracker2": ("proggyclean", "#000000", "#ffffff"),
        "impulse": ("3270", "#1d1f21", "#c5c8c6"),
        "protracker": ("bigblueterm", "#0055aa", "#ffffff"),
        "milky": ("mononoki", "#21252b", "#abb2bf"),
        "famitracker": ("departuremono", "#101014", "#fcfcfc"),
        "deflemask": ("hack", "#011627", "#d6deeb"),
        "sunvox": ("monoid", "#161616", "#f2f4f8"),
    }

    # tid -> (panel, control, separator, texture, chrome card),
    # distilled from the deep reskins in trackist style.css
    IDENTITIES = {
        "renoise": ("solid", "solid", "solid", "none", "plain"),
        "fasttracker2": ("double", "inset", "double", "none",
                         "boxed"),
        "impulse": ("inset", "outset", "groove", "paper",
                    "beveled"),
        "protracker": ("solid", "outset", "solid", "halftone",
                       "boxed"),
        "milky": ("solid", "solid", "solid", "none", "plain"),
        "famitracker": ("solid", "solid", "solid", "scanlines",
                        "boxed"),
        "deflemask": ("solid", "solid", "solid", "grid",
                      "accent-edge"),
        "sunvox": ("dashed", "dashed", "dashed", "halftone",
                   "plain"),
    }

    def test_extractions(self):
        for tid, (font, background, text) in self.EXPECTED.items():
            theme = load(f"{tid}.json")
            with self.subTest(theme=tid):
                self.assertEqual(theme["id"], tid)
                self.assertEqual(theme["origin"], "trackist")
                self.assertEqual(theme["font"]["preferred"], font)
                self.assertEqual(theme["palettes"], [])
                self.assertEqual(theme["colors"]["background"],
                                 background)
                self.assertEqual(theme["colors"]["text"], text)
                g.validate(theme)  # contrast gate included
                panel, control, separator, texture, card = \
                    self.IDENTITIES[tid]
                structure = theme["structure"]
                self.assertEqual(
                    structure["border"]["panelStyle"], panel)
                self.assertEqual(
                    structure["border"]["controlStyle"], control)
                self.assertEqual(
                    structure["border"]["separatorStyle"], separator)
                self.assertEqual(structure["texture"]["kind"],
                                 texture)
                self.assertEqual(structure["chrome"]["card"], card)

    def test_trackist_adapter_maps_batch_themes(self):
        adapter = g.load_adapter("trackist")
        renoise = rule_vars(
            g.generate(load("renoise.json"), adapter),
            ':root[data-theme="renoise"]')
        self.assertEqual(renoise["--bg-dark"], "#121214")
        self.assertEqual(renoise["--text-main"], "#d0d0d8")
        self.assertEqual(renoise["--accent-amber"], "#e5a00d")
        sunvox = g.generate(load("sunvox.json"), adapter)
        self.assertIn("--border-panel-style: dashed;", sunvox)


class TestEveryAdapterBindsMaterial(unittest.TestCase):
    """batch: every adapter binds the hub-language material set
    (border roles/width, texture/motion/heading/card rendered
    vars, radius trio, shadow) so any project vendoring
    material.css reskins materially. hub-language was the pilot
    pattern; no adapter is left as a colors-only mapping."""

    MATERIAL_VARS = [
        "--radius", "--radius-control", "--radius-sheet",
        "--shadow", "--border-width", "--border-panel-style",
        "--border-control-style", "--border-separator-style",
        "--texture-image", "--texture-size", "--texture-opacity",
        "--motion-animation", "--heading-text-shadow",
        "--card-shadow", "--card-backdrop-filter",
    ]

    def test_every_adapter_binds_material_roles(self):
        for apath in sorted(glob.glob(
                os.path.join(ROOT, "adapters", "*.json"))):
            name = os.path.basename(apath)[:-5]
            adapter = g.load_adapter(name)
            bound = adapter.get("_structureVars") or {}
            for var in self.MATERIAL_VARS:
                self.assertIn(var, bound, f"{name} missing {var}")
            css = g.generate(load("vhs.json"), adapter)
            self.assertIn(
                "--texture-image: var(--theme-texture-image);", css,
                name)
            self.assertIn("--border-separator-style: dashed;", css,
                          name)


class TestLivingTexture(unittest.TestCase):
    """dec 13 2026 (oz ~18:31-18:51 cst): the hub's primary
    identity is the living background; halftone is its resting
    texture. texture.kind "living" is engine-backed material:
    density/glyph/effects/resting params in the definition,
    resting recipe emitted for non-engine surfaces. red first."""

    def living(self, **tex):
        theme = load("hub.json")
        base = {"kind": "living", "intensity": 0.25, "scale": "6px",
                "density": 0.16, "glyph": "text",
                "effects": "pockets ripples matrix scan vhs",
                "resting": "halftone"}
        base.update(tex)
        theme["structure"]["texture"] = base
        return theme

    def test_hub_definition_is_living(self):
        tex = load("hub.json")["structure"]["texture"]
        self.assertEqual(tex["kind"], "living")
        self.assertEqual(tex["resting"], "halftone")
        self.assertEqual(tex["density"], 0.16)
        self.assertEqual(set(tex["effects"].split()),
                         {"pockets", "ripples", "matrix", "scan",
                          "vhs"})

    def test_living_vars_and_resting_recipe_emitted(self):
        css = g.generate(self.living())
        self.assertIn("--theme-texture-kind: living;", css)
        self.assertIn("--theme-living-density: 0.16;", css)
        self.assertIn("--theme-living-effects: pockets ripples "
                      "matrix scan vhs;", css)
        self.assertIn("--theme-living-resting: halftone;", css)
        # glyph token resolved to the hub text color
        self.assertIn("--theme-living-glyph: #eceade;", css)
        # resting recipe paints where the engine doesn't run
        self.assertIn("--theme-texture-image: radial-gradient", css)
        self.assertIn("--theme-texture-opacity: 0.25;", css)

    def test_non_living_emits_neutral_living_vars(self):
        css = g.generate(load("vhs.json"))
        self.assertIn("--theme-living-density: 0;", css)
        self.assertIn("--theme-living-effects: none;", css)
        self.assertIn("--theme-living-resting: none;", css)

    def test_bad_living_values_rejected(self):
        cases = [
            {"density": 0.41},          # field becomes a wall
            {"density": -0.1},
            {"density": "dense"},
            {"glyph": "sparkle"},       # not a color token
            {"effects": "pockets lasers"},
            {"effects": "pockets pockets"},
            {"effects": ""},
            {"resting": "living"},      # resting must be static
            {"resting": "sparkles"},
            {"intensity": 0.61},        # shared legibility cap
        ]
        for tex in cases:
            with self.subTest(tex=tex):
                with self.assertRaises(g.ThemeError):
                    g.validate(self.living(**tex))

    def test_living_params_on_static_texture_rejected(self):
        # dead tokens: density stated where no engine will read it
        for token, value in (("density", 0.16), ("glyph", "text"),
                             ("effects", "pockets"),
                             ("resting", "halftone")):
            theme = load("vhs.json")
            theme["structure"]["texture"][token] = value
            with self.subTest(token=token):
                with self.assertRaises(g.ThemeError):
                    g.validate(theme)

    def test_living_at_caps_validates(self):
        g.validate(self.living(density=0.4, intensity=0.6))
        g.validate(self.living(effects="pockets"))
        g.validate(self.living(resting="none"))

    def test_adapter_can_bind_living_vars(self):
        adapter = g.load_adapter("hub-language")
        adapter["_structureVars"]["--living-density"] = \
            "@living-density"
        css = g.generate(self.living(), adapter)
        self.assertIn(
            "--living-density: var(--theme-living-density);", css)
