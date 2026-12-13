// theme adoption test — dec 13, 2026 rollout (batch c1).
// node fs only: boot snippet, hosted selector wiring, 14 vendored
// themes, canonical aliases, font slugs, no autocomplete="off".
// run: node tests/test-theme-adoption.mjs
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const html = readFileSync(join(root, "index.html"), "utf8");
const css = readFileSync(join(root, "assets/themes-recomp-launcher.css"), "utf8");
const adapter = JSON.parse(readFileSync(
  join(root, "..", "..", "themes", "adapters", "recomp-launcher.json"), "utf8"));
const build = readFileSync(join(root, "build-themes.py"), "utf8");

let pass = 0, fail = 0;
function check(name, ok) {
  if (ok) { pass++; } else { fail++; console.log("FAIL:", name); }
}

// boot snippet: inline in head, before the theme css
check("boot host", html.includes('data-host="recomp-launcher"'));
check("boot default hub", html.includes('data-default-theme="hub"'));
check("boot before theme css",
  html.indexOf("data-host=") < html.indexOf("assets/themes-recomp-launcher.css"));
check("boot reads casu-theme cookie", html.includes("casu-theme="));

// hosted selector component
check("selector.css hosted",
  html.includes("https://themes.casuconsulto.click/selector.css"));
check("selector.js hosted defer",
  html.includes('src="https://themes.casuconsulto.click/selector.js" defer'));
check("mount mode both", html.includes('mode: "both"'));
check("onApply closes", html.includes("onApply"));
check("destroy on close reverts draft", html.includes(".destroy()"));
check("legacy adoption guarded by legacy key",
  html.includes('getItem("casuconsulto-theme")'));
check("theme button", html.includes('id="btnTheme"') && html.includes("◐ theme"));
check("selector panel", html.includes('id="themePanel"') &&
  html.includes('id="themeSelector"'));

// vendored css: all 14 themes, body vars actually reskin
const THEMES = ["hub","phosphor","terminal","bbs","classic","gameboy",
  "c64","vhs","paper","midnight","synthwave","studio","helm","playa"];
for (const t of THEMES)
  check(`theme ${t} vendored`, css.includes(`data-theme="${t}"`));
function varFor(theme, name) {
  const block = css.match(new RegExp(
    `:root\\[data-theme="${theme}"\\] \\{([^}]*)\\}`));
  if (!block) return null;
  const m = block[1].match(new RegExp(name + ":\\s*([^;]+);"));
  return m && m[1].trim();
}
const bgs = ["hub", "paper", "terminal"].map(t => varFor(t, "--bg-main"));
const texts = ["hub", "paper", "terminal"].map(t => varFor(t, "--text-main"));
check("hub/paper/terminal bg vars present", bgs.every(Boolean));
check("hub/paper/terminal bg vars differ", new Set(bgs).size === 3);
check("hub/paper/terminal text vars differ", new Set(texts).size === 3);

// adapter: every mapped/derived var is emitted in the vendored css
for (const [token, v] of Object.entries(adapter)) {
  if (token.startsWith("_")) continue;
  check(`adapter ${token} -> ${v} emitted`, css.includes(v + ":"));
}
for (const v of Object.keys(adapter._derived || {}))
  check(`derived ${v} emitted`, css.includes(v + ":"));
check("build-themes uses adapter", build.includes('"recomp-launcher"'));

// canonical aliases for selector.css
for (const a of ["background","surface","surface-raised","separator",
    "border","border-strong","dim","text","muted","positive","warning",
    "attention","highlight","info","danger","tint","tint-active",
    "on-positive","on-info","on-highlight"])
  check(`alias --theme-${a}`, html.includes(`--theme-${a}:`));

// fonts: slugs offered in boot + data-font stacks
const bootFonts = html.match(/data-fonts="([^"]+)"/)[1].split(",");
check("font slug count", bootFonts.length === 11);
for (const f of bootFonts)
  check(`data-font stack ${f}`, html.includes(`data-font="${f}"`));
for (const f of ["gohufont-uni-14.woff2","bigblueterm-regular.woff2",
    "shuretechmono-regular.woff2","proggyclean-regular.woff2",
    "3270-regular.woff2","lekton-regular.woff2","daddytimemono-regular.woff2",
    "hack-regular.woff2","fantasquesansm-regular.woff2",
    "mononoki-regular.woff2","symbols-regular.woff2"])
  check(`font file ${f}`, existsSync(join(root, "assets", "fonts", f)));

check('no autocomplete="off"', !html.includes('autocomplete="off"'));

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
