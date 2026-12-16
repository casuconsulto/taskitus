// editor-services probe (bacchus-nauer gap 4): the swapped
// services — did-you-mean correction, number span, written-form
// stepping — run the generated bacchus driver through src/dsl.ts.
// bundles dsl.ts with esbuild (devDependency) and exercises the
// same exports the playground uses; source checks pin that the
// old ts machinery (editDistance, spanFromParts, decimalText) is
// deleted, not left as a dual path.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const root = join(HERE, "..");
execSync(
  "node_modules/.bin/esbuild src/dsl.ts --bundle --format=esm " +
    "--outfile=/tmp/kinesys-dsl-probe.mjs --loader:.css=empty",
  { cwd: root, stdio: "pipe" },
);
const dsl = await import("/tmp/kinesys-dsl-probe.mjs");

let pass = 0, fail = 0;
function check(name, ok, extra = "") {
  if (ok) { pass++; console.log("pass  " + name + "  " + extra); }
  else { fail++; console.log("FAIL  " + name + "  " + extra); }
}

// number span: driver-backed, lexer-parity shapes
let span = dsl.numberSpanAt("opacity: 0 -> 1, 0.35s fixed", 19);
check("span: seconds literal", !!span && span.start === 17 && span.end === 22 &&
  span.unit === "s" && span.decimals === 2 && span.rnum === 7 && span.rden === 20,
  JSON.stringify(span));
span = dsl.numberSpanAt("rotation: pivot (50%, -120%)", 18);
check("span: percent in points", !!span && span.value === 50 && span.form === "percent",
  JSON.stringify(span));
span = dsl.numberSpanAt("stagger 1/8", 9);
check("span: fraction step unit", !!span && span.fraction &&
  span.unitNum === 1 && span.unitDen === 8, JSON.stringify(span));
check("span: string contents don't count",
  dsl.numberSpanAt('use "the 2 slam"', 9) === null, "");
check("span: comment doesn't count",
  dsl.numberSpanAt("# comment 42\nopacity: .5", 10) === null, "");
check("span: regex contents don't count",
  dsl.numberSpanAt("content replace /a1/ with \"b\"", 18) === null, "");
check("span: hex color doesn't count",
  dsl.numberSpanAt("palette: #a1b2c3", 12) === null, "");

// stepping: driver arithmetic, ide policy
check("step: fraction remembered unit reduces display",
  dsl.stepNumberText("1/4", 1, { mult: 1, fractionUnit: [1, 8],
    reduceFraction: true, fractionInteger: true }) === "3/8", "");
check("step: fraction to whole writes integer",
  dsl.stepNumberText("7/8", 1, { mult: 1, fractionUnit: [1, 8],
    reduceFraction: true, fractionInteger: true }) === "1", "");
check("step: percent points",
  dsl.stepNumberText("50%", 1, { step: 5 }) === "55%", "");
check("step: decimal written precision",
  dsl.stepNumberText("2.4s", 1, { mult: 1 }) === "2.5s" &&
  dsl.stepNumberText("0.35s", 1, { mult: 10 }) === "0.45s", "");
check("step: leading dot preserved",
  dsl.stepNumberText(".5", 1, { mult: 1 }) === ".6", "");

// correction: driver damerau over the machine's valid set
const env = { strategies: [], songs: [] };
const popup = dsl.dslPopupAt("opacity: 0 -> 1, ease ease-out-bak", 34, env);
check("correction: near-miss easing suggests ease-out-back",
  !!popup && popup.kind === "correction" && popup.suggestion === "ease-out-back",
  JSON.stringify(popup));
const complete = dsl.dslPopupAt("opacity: 0 -> 1, ease ", 22, env);
check("completion: easing values still offered by the machine",
  !!complete && complete.kind === "complete" &&
  complete.items.some((i) => i.label.startsWith("ease-")),
  JSON.stringify(complete && complete.items.map((i) => i.label)));
check("completion: exactly seven easings incl. ease-in-cubic + snap",
  !!complete && complete.kind === "complete" &&
  JSON.stringify(complete.items.map((i) => i.label)) === JSON.stringify([
    "linear", "ease-out-quad", "ease-out-cubic", "ease-in-out-cubic",
    "ease-out-back", "ease-in-cubic", "snap",
  ]),
  JSON.stringify(complete && complete.items.map((i) => i.label)));

// stepping through the same policy the ui passes (App.tsx stepNumber):
// 0.35s decimal, 50% percent points, 1/8 fraction with the unit
// remembered across a display reduction (1/8 -> 1/4 -> 3/8, not 1/2)
check("step: 0.35s moves by written precision",
  dsl.stepNumberText("0.35s", 1, { mult: 1 }) === "0.36s" &&
  dsl.stepNumberText("0.35s", -1, { mult: 1 }) === "0.34s", "");
check("step: 50% moves in percent points",
  dsl.stepNumberText("50%", 1, { step: 1 }) === "51%" &&
  dsl.stepNumberText("50%", 1, { step: 5 }) === "55%", "");
{
  const unit = [1, 8]; // remembered from the written 1/8
  const first = dsl.stepNumberText("1/8", 1,
    { mult: 1, fractionUnit: unit, reduceFraction: true, fractionInteger: true });
  const second = dsl.stepNumberText(first, 1,
    { mult: 1, fractionUnit: unit, reduceFraction: true, fractionInteger: true });
  check("step: 1/8 remembered unit survives reduction to 1/4",
    first === "1/4" && second === "3/8", `${first} -> ${second}`);
}

// pinning: swapped paths call the driver; old machinery deleted
const dslSrc = readFileSync(join(root, "src/dsl.ts"), "utf8");
const appSrc = readFileSync(join(root, "src/App.tsx"), "utf8");
check("pinning: dsl.ts imports the driver services",
  dslSrc.includes('from "./bacchus-driver.mjs"') &&
  dslSrc.includes("driverCorrection") &&
  dslSrc.includes("driverNumberSpanAt") &&
  dslSrc.includes("driverStepNumberText"), "");
check("pinning: old ts machinery deleted",
  !dslSrc.includes("function editDistance") &&
  !dslSrc.includes("function spanFromParts") &&
  !appSrc.includes("function decimalText"), "");
check("pinning: preview badge hostname-gated",
  readFileSync(join(root, "src/main.tsx"), "utf8")
    .includes("preview — under development"), "");
// wired in the ui, not just probe-proven: App.tsx drives the popup
// (correction + completion), the number span, and stepping with the
// remembered fraction unit through these exports
check("pinning: App.tsx wires popup/span/stepping into the editor",
  appSrc.includes("dslPopupAt(source, caret, env)") &&
  appSrc.includes('popup?.kind === "correction"') &&
  appSrc.includes("numberSpanAt(source, caretRef.current)") &&
  appSrc.includes("stepNumberText(spanText, dir") &&
  appSrc.includes("stepMemRef"), "");

// clauses (bacchus-nauer slice 2, spec §16): the declaration now
// carries the trailing clause list + prefix clauses, fake ease slots
// and valueGrammar hooks are gone (kinesys 0/10). completion state
// machines stay ts machinery (§14.3 deviation) over the new tables;
// the driver clause services are exercised directly on the vendored
// tables/driver the bundle ships.
{
  const tables = await import("../src/bacchus-tables.mjs");
  const driver = await import("../src/bacchus-driver.mjs");
  check("clauses: declaration hash + hook count",
    tables.DECLARATION_HASH === "04694042ec8d7ce0" &&
    tables.HOOK_COUNT === 0 &&
    tables.CLAUSES.length === 9,
    `${tables.DECLARATION_HASH} hooks=${tables.HOOK_COUNT} ` +
    `clauses=${tables.CLAUSES.map((c) => c.id).join(",")}`);
  check("clauses: fake ease slots deleted (34 slots, none named ease)",
    tables.TABLES.prims.every((p) =>
      (p.slots || []).every((s) => s.name !== "ease")) &&
    tables.TABLES.prims.reduce(
      (n, p) => n + (p.slots || []).length, 0) === 34, "");
  // ui popup: clause completion after a comma, bare easings included
  const afterComma = dsl.dslPopupAt("opacity: 0 -> 1, s", 18, env);
  check("clauses: popup after comma offers bare snap + stagger/stretch",
    !!afterComma && afterComma.kind === "complete" &&
    ["snap", "stagger", "stretch"].every((label) =>
      afterComma.items.some((i) => i.label === label)),
    JSON.stringify(afterComma && afterComma.items.map((i) => i.label)));
  const easePrefix = dsl.dslPopupAt("opacity: 0 -> 1, ease-", 22, env);
  check("clauses: popup offers bare ease-in-cubic",
    !!easePrefix && easePrefix.kind === "complete" &&
    easePrefix.items.some((i) => i.label === "ease-in-cubic"),
    JSON.stringify(easePrefix && easePrefix.items.map((i) => i.label)));
  const bak = dsl.dslPopupAt("opacity: 0 -> 1, ease-out-bak", 29, env);
  check("clauses: bare near-miss easing corrects to ease-out-back",
    !!bak && bak.kind === "correction" &&
    bak.suggestion === "ease-out-back", JSON.stringify(bak));
  const pivot = dsl.dslPopupAt("rotation: piv", 13, env);
  check("clauses: pivot prefix completion before the value",
    !!pivot && pivot.kind === "complete" &&
    pivot.items.some((i) => i.label === "pivot"),
    JSON.stringify(pivot && pivot.items.map((i) => i.label)));
  // driver clause services on the vendored tables
  const cont = driver.continuations(
    tables.TABLES, "opacity: 0 -> 1, ", 17);
  check("clauses: driver continuations after comma carry clause vocab",
    ["duration", "ease", "snap", "ease-in-cubic", "hold", "stagger",
     "on", "offset", "pair"].every((name) =>
      cont.some((c) => c.name === name)),
    cont.map((c) => c.name).join(","));
  const pivotCont = driver.continuations(tables.TABLES, "rotation: ", 10);
  check("clauses: driver offers pivot prefix with example insert",
    pivotCont.some((c) => c.name === "pivot" &&
      c.insertText.startsWith("pivot (")), JSON.stringify(pivotCont));
  const pivotDocs = driver.docsAtCaret(
    tables.TABLES, "rotation: pivot (50%, -120%), -38deg -> 0deg", 12);
  check("clauses: docs-at-caret names the pivot clause",
    !!pivotDocs && pivotDocs.found && pivotDocs.kind === "clause" &&
    pivotDocs.name === "pivot", JSON.stringify(pivotDocs));
  const dup = driver.diagnostics(
    tables.TABLES, "opacity: 0 -> 1, hold 0.2s, hold 0.3s");
  check("clauses: duplicate optional clause is a diagnostic",
    dup.some((d) => d.code === "duplicate-clause"),
    JSON.stringify(dup));
  // stepping clause numbers: hold duration, stagger ratio, offset px
  const holdSpan = dsl.numberSpanAt("opacity: 0 -> 1, hold 0.2s", 24);
  check("clauses: hold number span + step",
    !!holdSpan && holdSpan.unit === "s" &&
    dsl.stepNumberText("0.2s", 1, { mult: 1 }) === "0.3s",
    JSON.stringify(holdSpan));
  const staggerSpan = dsl.numberSpanAt("opacity: 0 -> 1, stagger 0.5", 28);
  check("clauses: stagger number span + step",
    !!staggerSpan && staggerSpan.value === 0.5 &&
    dsl.stepNumberText("0.5", 1, { mult: 1 }) === "0.6",
    JSON.stringify(staggerSpan));
  const offsetSpan = dsl.numberSpanAt(
    "position: x 0px -> 10px, offset (4px, -2px)", 38);
  check("clauses: offset coord number span + step",
    !!offsetSpan && offsetSpan.value === -2 && offsetSpan.unit === "px" &&
    dsl.stepNumberText("-2px", 1, { mult: 1 }) === "-1px",
    JSON.stringify(offsetSpan));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
