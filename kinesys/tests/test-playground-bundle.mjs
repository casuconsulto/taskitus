// playground bundle smoke (regression, 2026-12-15 browser smoke):
// /playground rendered blank — theme button only, no editor, no
// preview pill. root cause: the vendored bacchus driver still had
// the unguarded node cli entry (`process.argv[1]` at module top
// level); in a browser `process` does not exist, module evaluation
// threw, and the whole bundle died before render. curl/node proof
// missed it because node has a `process`.
//
// this test evaluates the built bundle the way a browser would:
// jsdom globals, `process` undefined during module evaluation, on
// a vercel preview hostname. it asserts no top-level throw, the
// editor actually renders into the root, and the preview pill is
// present. it also pins the route/asset wiring: playground
// index.html references absolute /playground/assets/... paths
// (relative paths 404 at the no-trailing-slash /playground url)
// and every referenced asset exists in the deploy set.
//
// run: node tests/test-playground-bundle.mjs   (needs jsdom devDep)
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const HERE = dirname(fileURLToPath(import.meta.url));
const root = join(HERE, "..");

let pass = 0, fail = 0;
function check(name, ok, extra = "") {
  if (ok) { pass++; console.log("pass  " + name + "  " + extra); }
  else { fail++; console.log("FAIL  " + name + "  " + extra); }
}

// --- route/asset wiring -------------------------------------------
const html = readFileSync(join(root, "playground", "index.html"), "utf8");
const assetRefs = [...html.matchAll(/(?:src|href)="(\/playground\/assets\/[^"]+)"/g)]
  .map((m) => m[1]);
check("wiring: playground html references absolute asset paths",
  assetRefs.length >= 2 && assetRefs.some((r) => r.endsWith(".js")) &&
  assetRefs.some((r) => r.endsWith(".css")),
  assetRefs.join(", "));
check("wiring: no relative asset paths (404 at no-slash /playground)",
  !/(?:src|href)="\.\.?\//.test(html), "");
for (const ref of assetRefs) {
  check("wiring: referenced asset exists in deploy set: " + ref,
    existsSync(join(root, ref)), "");
}
check("wiring: root element the bundle mounts on is present",
  html.includes("data-generated-space-root"), "");

// --- the seam that broke: driver cli guard -------------------------
const driver = readFileSync(join(root, "src", "bacchus-driver.mjs"), "utf8");
check("driver: cli entry guards `process` before touching it",
  /typeof process !== "undefined" && process\.argv/.test(driver) &&
  !/^if \(import\.meta\.url === `file:\/\/\$\{process\.argv/m.test(driver),
  "");

// --- bundle smoke: browser-like evaluation -------------------------
const jsRef = assetRefs.find((r) => r.endsWith(".js"));
const dom = new JSDOM(
  `<!doctype html><html><head></head><body><div data-generated-space-root=""></div></body></html>`,
  { url: "https://kinesys-preview-test-ozmos.vercel.app/playground",
    pretendToBeVisual: true },
);
const { window } = dom;
window.matchMedia = (q) => ({ matches: false, media: q,
  addEventListener() {}, removeEventListener() {},
  addListener() {}, removeListener() {} });
window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
window.IntersectionObserver =
  class { observe() {} unobserve() {} disconnect() {} };
window.scrollTo = () => {};
// api unreachable (offline / preview): the shell must still render
window.fetch = () => Promise.reject(new Error("offline in bundle smoke"));

const setG = (k, v) => {
  try {
    Object.defineProperty(globalThis, k,
      { value: v, configurable: true, writable: true });
  } catch { try { globalThis[k] = v; } catch {} }
};
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try { setG(key, window[key]); } catch {}
}
setG("window", window);
setG("document", window.document);
setG("navigator", window.navigator);
setG("location", window.location);
setG("self", window);
setG("fetch", window.fetch);
setG("matchMedia", window.matchMedia);
setG("ResizeObserver", window.ResizeObserver);
setG("IntersectionObserver", window.IntersectionObserver);
setG("requestAnimationFrame", window.requestAnimationFrame.bind(window));
setG("cancelAnimationFrame", window.cancelAnimationFrame.bind(window));
setG("getComputedStyle", window.getComputedStyle.bind(window));
setG("localStorage", window.localStorage);
setG("sessionStorage", window.sessionStorage);
setG("HTMLElement", window.HTMLElement);
setG("Element", window.Element);
setG("Node", window.Node);
setG("MutationObserver", window.MutationObserver);
setG("CustomEvent", window.CustomEvent);
setG("Event", window.Event);
setG("KeyboardEvent", window.KeyboardEvent);
setG("MouseEvent", window.MouseEvent);

// unique copy: import cache must not serve a stale bundle
const tmpBundle = join(tmpdir(), `kinesys-playground-bundle-${Date.now()}.mjs`);
copyFileSync(join(root, jsRef), tmpBundle);

const realProcess = globalThis.process;
let threw = null;
try {
  // a browser has no `process`; this is the exact condition that
  // killed the 2026-12-15 preview bundle at module evaluation
  globalThis.process = undefined;
  await import(tmpBundle);
} catch (e) {
  threw = e;
} finally {
  globalThis.process = realProcess;
}
check("bundle: evaluates with no `process` global (browser condition)",
  threw === null, threw ? String(threw) : "");

await new Promise((r) => setTimeout(r, 3000));
const rootEl = window.document.querySelector("[data-generated-space-root]");
check("bundle: editor renders into the root (not blank)",
  !!rootEl && rootEl.innerHTML.length > 1000,
  rootEl ? `innerHTML ${rootEl.innerHTML.length} chars` : "no root");
check("bundle: rendered ui carries the editor surfaces",
  !!rootEl && /Strategy lab/.test(rootEl.textContent) &&
  /DSL studio/.test(rootEl.textContent),
  rootEl ? rootEl.textContent.slice(0, 80).replace(/\s+/g, " ") : "");
check("bundle: preview pill visible on vercel.app hostname",
  window.document.body.textContent.includes("preview — under development"),
  "");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
