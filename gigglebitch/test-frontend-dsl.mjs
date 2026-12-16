// Node harness: extract the frontend's pure DSL functions from index.html
// and test them against the bundle + the API registry. No DOM needed:
// the editor's DOM-facing parts (highlightDSL, the completion popup
// rendering) are NOT covered here — they get a browser check.
// nudgeAtCaret runs against a stub textarea. since the bacchus-nauer
// gap-4 swap, slotItems/describeAtCaret/stepNumText/rename run the
// real generated driver (assets/bacchus-driver.mjs + tables) injected
// as window.BACCHUS with call counters, so the tests pin the swapped
// paths actually calling the driver — not dead code beside the old
// machinery, which is deleted.
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// paths resolve relative to this file, so the harness runs from a
// clean checkout of this directory alone — it used to read the
// registry from an untracked primitives.json in the gigglebitch-api
// checkout, which broke any checkout without that stray file.
const HERE = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(HERE, "index.html"), "utf8");
const mainJs = html.match(/<script>([\s\S]*?)<\/script>/g)
  .map((s) => s.replace(/^<script>/, "").replace(/<\/script>$/, ""))
  .find((s) => s.includes("const FX = "));

// --- extract a top-level const/function source by brace matching ---
// string- and comment-aware: a `}` inside a string literal (e.g. the
// block parser's `"}"`) must not close the function.
function extract(src, startRe) {
  const m = src.match(startRe);
  if (!m) throw new Error("not found: " + startRe);
  let i = m.index + m[0].length;
  let depth = 0, started = false;
  let str = null; // "'", '"', or "`"
  for (; i < src.length; i++) {
    const c = src[i];
    if (str) {
      if (c === "\\") { i++; continue; }
      if (c === str) str = null;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") { str = c; continue; }
    if (c === "/" && src[i + 1] === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && src[i + 1] === "*") { i += 2; while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++; i++; continue; }
    if (c === "{") { depth++; started = true; }
    else if (c === "}") { depth--; if (started && depth === 0) { i++; break; } }
  }
  return src.slice(m.index, i);
}
function extractLine(src, startRe) {
  const m = src.match(startRe);
  if (!m) throw new Error("not found: " + startRe);
  const end = src.indexOf(";\n", m.index);
  return src.slice(m.index, end + 1);
}
function extractArray(src, startRe) {
  const m = src.match(startRe);
  if (!m) throw new Error("not found: " + startRe);
  const end = src.indexOf("];", m.index);
  return src.slice(m.index, end + 2);
}
function extractFn(src, name) {
  return extract(src, new RegExp(`(async )?function ${name}\\s*\\(`));
}
function extractConst(src, name) {
  return extract(src, new RegExp(`const ${name} = `));
}

const pieces = [
  extractConst(mainJs, "PALETTES"),
  extractLine(mainJs, /const PALETTE_KEYS = /),
  extractArray(mainJs, /const BLENDS = /),
  extractArray(mainJs, /const DETECTORS = /),
  extractConst(mainJs, "FX"),
  extractFn(mainJs, "mulberry32"),
  extractFn(mainJs, "makeRng"),
  extractLine(mainJs, /const clamp = /),
  extractLine(mainJs, /const clamp01 = /),
  extractFn(mainJs, "fmtNum"),
  extractFn(mainJs, "stepCount"),
  extractFn(mainJs, "sampleRange"),
  extractFn(mainJs, "defaultStored"),
  extractFn(mainJs, "newLayer"),
  extractFn(mainJs, "cloneLayer"),
  extractFn(mainJs, "touchParam"),
  extractFn(mainJs, "parseNumToken"),
  extractFn(mainJs, "parseValueToken"),
  extractFn(mainJs, "tokenizeDslLine"),
  extractFn(mainJs, "logicalDslLines"),
  extractFn(mainJs, "stripDslComment"),
  extractFn(mainJs, "dslLineNumbers"),
  extractFn(mainJs, "sliceParenText"),
  extractFn(mainJs, "scanParenPairs"),
  extractFn(mainJs, "singleParam"),
  extractFn(mainJs, "bareValuePlausible"),
  extractFn(mainJs, "parseDSL"),
  extractFn(mainJs, "parseDslLine"),
  extractFn(mainJs, "lookupName"),
  extractFn(mainJs, "parseUseLine"),
  extractFn(mainJs, "parseAliasDef"),
  extractFn(mainJs, "parseReferenceLine"),
  extractFn(mainJs, "tokenPlausibleFor"),
  extractFn(mainJs, "checkValueToken"),
  extractFn(mainJs, "parseDollarArg"),
  extractFn(mainJs, "bindSubArgValue"),
  extractFn(mainJs, "bindAliasArgValue"),
  extractFn(mainJs, "subArgValuePlausible"),
  extractFn(mainJs, "bindSubArgs"),
  extractFn(mainJs, "bindAliasArgs"),
  extractFn(mainJs, "parseSubSignature"),
  extractFn(mainJs, "collectSubBody"),
  extractFn(mainJs, "collectArgSlots"),
  extractFn(mainJs, "parseSubDefinition"),
  extractFn(mainJs, "aliasArgsToParams"),
  extractFn(mainJs, "valueParam"),
  extractFn(mainJs, "argsToPairs"),
  extractFn(mainJs, "parseLayerLine"),
  extractFn(mainJs, "parseAliasLayerLine"),
  extractFn(mainJs, "refDefinition"),
  extractFn(mainJs, "syncAliasArgs"),
  extractFn(mainJs, "aliasParamToken"),
  extractFn(mainJs, "subArgToken"),
  extractFn(mainJs, "syncSubArgs"),
  extractFn(mainJs, "fadeParts"),
  extractFn(mainJs, "paramValueText"),
  extractFn(mainJs, "parenSetValue"),
  extractFn(mainJs, "layerToLineInner"),
  extractFn(mainJs, "layerToLine"),
  extractFn(mainJs, "stackToDSL"),
  extractFn(mainJs, "resolveAllRanges"),
  extractFn(mainJs, "parseRange"),
  extractFn(mainJs, "isNumToken"),
  extractFn(mainJs, "classifyLine"),
  extractFn(mainJs, "currentLineInfo"),
  extractLine(mainJs, /const BLEND_SEMANTICS = /),
  extractFn(mainJs, "blendSection"),
  extractFn(mainJs, "argsSection"),
  extractFn(mainJs, "escHtml"),
  extractFn(mainJs, "docStripHtml"),
  extractFn(mainJs, "describeAtCaret"),
  extractFn(mainJs, "insertArgAtCaret"),
  extractFn(mainJs, "scrollTopForItem"),
  extractFn(mainJs, "moveCompletionSel"),
  extractFn(mainJs, "stepNumText"),
  extractFn(mainJs, "findNumberAt"),
  extractFn(mainJs, "numberSpanAtCaret"),
  extractFn(mainJs, "nudgeAtCaret"),
  extractFn(mainJs, "canonDsl"),
  extractFn(mainJs, "canonLayer"),
  extractFn(mainJs, "mirrorStackFromText"),
  extractFn(mainJs, "refreshDslState"),
  extractFn(mainJs, "syncDsl"),
  extractFn(mainJs, "setValidation"),
  extractLine(mainJs, /let dslDirty = /),
  extractFn(mainJs, "topLevelLineIndexes"),
  extractFn(mainJs, "spliceMuteLine"),
  extractFn(mainJs, "spliceDuplicateLine"),
  extractFn(mainJs, "deleteLayerRow"),
  extractFn(mainJs, "findDefinitionLine"),
  extractFn(mainJs, "goToDefinition"),
  extractFn(mainJs, "findAllUses"),
  extractFn(mainJs, "renameName"),
  extractLine(mainJs, /let sliderActive = /),
  extractFn(mainJs, "paramEditStart"),
  extractFn(mainJs, "paramEditEnd"),
  extractFn(mainJs, "bacchus"),
  extractFn(mainJs, "bacchusTables"),
  extractFn(mainJs, "bacchusRangeString"),
  extractFn(mainJs, "bacchusEffects"),
  extractFn(mainJs, "regEffects"),
  extractFn(mainJs, "regEffect"),
  extractFn(mainJs, "isEffect"),
  extractLine(mainJs, /const SLIDER_MAX = /),
  extractLine(mainJs, /const PX_PARAMS = /),
  extractFn(mainJs, "pxParams"),
  extractFn(mainJs, "regDefault"),
  extractFn(mainJs, "randomRange"),
  extractFn(mainJs, "fxSpec"),
  extractFn(mainJs, "paramDisplayValue"),
  extractFn(mainJs, "paramValueFromRaw"),
  extractFn(mainJs, "exampleValue"),
  extractFn(mainJs, "slotItems"),
  extractFn(mainJs, "completionAnchorValid"),
  extractFn(mainJs, "acceptCompletion"),
  extractFn(mainJs, "hideCompletion"),
  extractLine(mainJs, /let compState = /),
  extractFn(mainJs, "fxPickerEntries"),
  extractFn(mainJs, "regParam"),
  extractFn(mainJs, "isParamOf"),
  extractFn(mainJs, "regBlends"),
  extractFn(mainJs, "regPalettes"),
  extractFn(mainJs, "regKeywords"),
  extractFn(mainJs, "regDetectors"),
  extractLine(mainJs, /const BUILDER_LS_USER = /),
  extractLine(mainJs, /const BUILDER_LS_SESSION = /),
  extractLine(mainJs, /const BUILDER_TTL_MS = /),
  extractLine(mainJs, /const BUILDER_MAX_TURNS = /),
  extractFn(mainJs, "builderWebUserId"),
  extractFn(mainJs, "builderStoredSessionParse"),
  extractFn(mainJs, "builderSessionExpired"),
  extractFn(mainJs, "builderTurnPayload"),
  extractFn(mainJs, "builderPreviewUrl"),
  extractLine(mainJs, /const AUTH_LS_SESSION = /),
  extractFn(mainJs, "authB64urlEncode"),
  extractFn(mainJs, "authB64urlDecode"),
  extractFn(mainJs, "authSessionGet"),
  extractFn(mainJs, "authSessionSet"),
  extractFn(mainJs, "authSessionClear"),
  extractFn(mainJs, "authConfiguredProviders"),
  extractFn(mainJs, "authHandleValid"),
  extractFn(mainJs, "authEmailValid"),
  extractFn(mainJs, "authPasswordValid"),
  extractFn(mainJs, "authProviderName"),
  extractFn(mainJs, "authWebAuthnOptions"),
  extractFn(mainJs, "authCredentialToJson"),
  extractLine(mainJs, /const LAYOUT_LS_KEY = /),
  extractLine(mainJs, /const LAYOUT_MOBILE_MAX = /),
  extractFn(mainJs, "layoutStored"),
  extractFn(mainJs, "layoutStore"),
  extractFn(mainJs, "layoutInitial"),
  extractFn(mainJs, "layoutOther"),
  extractArray(mainJs, /const CASU_FONTS = /),
  extractFn(mainJs, "casuMountConfig"),
  extractFn(mainJs, "mixedReplaceBoundary"),
  extractFn(mainJs, "createMixedReplaceParser"),
  extractFn(mainJs, "buildParamControl"),
  extractFn(mainJs, "buildFxPicker"),
  extractFn(mainJs, "drawBitmap"),
  extractFn(mainJs, "drawOriginal"),
  extractFn(mainJs, "renderStreamed"),
  extractFn(mainJs, "renderNow"),
  extractLine(mainJs, /let renderToken = /),
  extractFn(mainJs, "mintRenderSessionId"),
  extractLine(mainJs, /const RENDER_SESSION_ID = /),
  extractLine(mainJs, /let renderTimer = /),
  extractLine(mainJs, /const RENDER_DEBOUNCE_MS = /),
  extractLine(mainJs, /let renderAbort = /),
  extractLine(mainJs, /let RENDER_TIMEOUT_MS = /),
  extractLine(mainJs, /const IDE_STATE_KEY = /),
  extractLine(mainJs, /const IDE_IDB_NAME = /),
  extractLine(mainJs, /const IDE_IDB_STORE = /),
  extractLine(mainJs, /const IDE_IDB_KEY = /),
  extractLine(mainJs, /let ideSaveTimer = /),
  extractFn(mainJs, "buildIdeState"),
  extractFn(mainJs, "parseIdeState"),
  extractFn(mainJs, "applyIdeState"),
  extractFn(mainJs, "ideIdbOpen"),
  extractFn(mainJs, "ideIdbPut"),
  extractFn(mainJs, "ideIdbGet"),
  extractFn(mainJs, "ideIdbDelete"),
  extractFn(mainJs, "saveIdeState"),
  extractFn(mainJs, "scheduleIdeSave"),
  extractFn(mainJs, "restoreIdeState"),
  extractFn(mainJs, "setSource"),
  extractFn(mainJs, "loadDemo"),
].join("\n");

// bundle + registry as the page would see them
const bundleSrc = html.match(/const BUILTIN_PRESETS = (\{.*?\});\n/s)[1];
const PRESETS = JSON.parse(bundleSrc);
// the registry fixture is the generated primitives.json checked in
// beside this test (bacchus-nauer registry payload, spec §4.12 —
// same bytes as gigglebitch-core's package copy). its declaration
// hash must match the generated tables the page loads, so the two
// vendored artifacts cannot drift apart silently.
const REGISTRY = JSON.parse(readFileSync(join(HERE, "primitives.json"), "utf8"));
const tablesHash = readFileSync(join(HERE, "assets", "bacchus-tables.mjs"), "utf8")
  .match(/DECLARATION_HASH = "([0-9a-f]+)"/)?.[1];
if (!tablesHash || REGISTRY.declaration_hash !== tablesHash) {
  throw new Error(`primitives.json declaration_hash ${REGISTRY.declaration_hash} != bacchus-tables.mjs ${tablesHash} — regenerate both from the declaration`);
}

let layerSeq = 0;
const state = { seed: 343, layers: [], definitions: [] };

// the extracted code references PRESETS / REGISTRY / state as globals;
// run it inside a factory so its consts stay contained and the
// functions come back as an object. the nudge tests drive a stub
// textarea; onDslInput/scheduleRender are no-ops there.
const stubEl = { value: "", selectionStart: 0, selectionEnd: 0, focus() {},
  setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; } };
// a minimal DOM element for the panel-control tests (§27): the
// real buildParamControl / buildFxPicker run against it, so a
// slider drag, a number-box change, a chip click and a picker
// tile click drive the same handlers the live page does, and the
// test asserts on the DSL text — not on the serialiser alone.
function stubElement(tag) {
  const el = { tagName: (tag || "div").toUpperCase(), children: [], _handlers: {},
    className: "", textContent: "", value: "", type: "", min: "", max: "", step: "",
    placeholder: "", title: "", style: {}, _innerHTML: "",
    set innerHTML(v) { this._innerHTML = v; if (v === "") this.children.length = 0; },
    get innerHTML() { return this._innerHTML; },
    classList: { _set: new Set(),
      add(c) { this._set.add(c); }, remove(c) { this._set.delete(c); },
      toggle(c, f) { if (f === undefined) { if (this._set.has(c)) this._set.delete(c); else this._set.add(c); } else if (f) this._set.add(c); else this._set.delete(c); },
      contains(c) { return this._set.has(c); } },
    focus() { this._focused = true; }, select() { this._selected = true; },
    setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; },
    setAttribute(k, v) { this["attr:" + k] = v; },
    getAttribute(k) { return this["attr:" + k]; },
    addEventListener(t, fn) { (this._handlers[t] = this._handlers[t] || []).push(fn); },
    removeEventListener() {},
    appendChild(c) { this.children.push(c); return c; },
    replaceChild(n, o) { const i = this.children.indexOf(o); if (i >= 0) this.children[i] = n; else this.children.push(n); return o; },
    remove() {}, closest() { return null; }, contains() { return false; },
    getBoundingClientRect() { return { top: 0, left: 0, width: 600, height: 300 }; },
    offsetTop: 0, offsetLeft: 0, offsetHeight: 20, offsetWidth: 120,
    clientWidth: 600, clientHeight: 300, scrollTop: 0, scrollLeft: 0,
    hidden: false, disabled: false, dataset: {}, selectionStart: 0, selectionEnd: 0,
    append(...cs) { for (const c of cs) this.children.push(c); return this; },
    fire(t, ev) { for (const fn of (this._handlers[t] || [])) fn(ev || {}); },
  };
  return el;
}
function descendants(el) {
  const out = [];
  for (const c of (el.children || [])) { out.push(c); out.push(...descendants(c)); }
  return out;
}
const idElements = {};
// the browser's document, stubbed: execCommand("insertText")
// splices at the stub textarea's selection, the way the editing
// engine does, so the undoable-insert tests can assert on it.
const docStub = { calls: [],
  createElement(tag) { return stubElement(tag); },
  getElementById(id) { if (!idElements[id]) idElements[id] = stubElement("div"); return idElements[id]; },
  execCommand(cmd, ui, text) {
    this.calls.push([cmd, ui, text]);
    if (cmd !== "insertText") return false;
    const el = stubEl;
    el.value = el.value.slice(0, el.selectionStart) + text + el.value.slice(el.selectionEnd);
    const pos = el.selectionStart + text.length;
    el.setSelectionRange(pos, pos);
    return true;
  } };
// the render fetch, swappable per test: the factory's fetch param
// delegates to fetchImpl, so each render test can stub the api.
let fetchImpl = null;
const fetchStub = (url, opts) => fetchImpl(url, opts);
// the real driver, wrapped with call counters so the pinning
// checks at the end can prove the swapped services call it.
const bacchusCalls = {};
const bacchusTablesTop = await import("./assets/bacchus-tables.mjs");
const bacchusDriverTop = await import("./assets/bacchus-driver.mjs");
const BACCHUS = { TABLES: bacchusTablesTop.TABLES,
                  DECLARATION_HASH: bacchusTablesTop.DECLARATION_HASH };
for (const name of ["continuations", "docsAtCaret", "diagnostics", "nudge",
                    "definitions", "nameUses", "rename", "stepNumberText",
                    "numberSpanAt", "exampleValue", "primArgs", "enumList",
                    "slotDocs"]) {
  bacchusCalls[name] = 0;
  BACCHUS[name] = (...args) => {
    bacchusCalls[name]++;
    return bacchusDriverTop[name](...args);
  };
}
const windowStub = { BACCHUS };
const factory = new Function("PRESETS", "REGISTRY", "state", "dslTextEl", "document", "fetch", "window",
  "const API_BASE = \"https://api.casuconsulto.click\";\nfunction onDslInput(){}\nfunction scheduleRender(){}\nlet validateCalls = 0;\nfunction scheduleValidate(){ validateCalls++; }\nfunction $(id) { return document.getElementById(id); }\nfunction renderLayers(){}\nlet toastCalls = [];\nfunction toast(m){ toastCalls.push(m); }\nfunction highlightDSL(){}\nfunction refreshSpinner(){}\nconst dslErrorEl = (document && document.getElementById('dslError')) || { textContent: '' };\nfunction scheduleDocs(){}\nconst dslCompleteEl = { classList: { add(){}, remove(){} } };\nlet showCompletionCalls = 0;\nfunction showCompletion(){ showCompletionCalls++; return true; }\nlet busyOn = false;\nconst busyEl = { classList: { add(){ busyOn = true; }, remove(){ busyOn = false; } } };\nconst readoutEl = { textContent: \"\" };\nlet drawCalls = [];\nconst stage = { width: 0, height: 0 };\nconst stageCtx = { drawImage(bmp){ drawCalls.push(bmp); } };\nasync function createImageBitmap(blob){ return { width: 800, height: 533, close(){} }; }\nlet layerSeq = 0;\nlet validateTimer = null;\nconst dslStatusEl = { textContent: '' };\nlet dslErrorLines = new Set();\n" + pieces +
  "\nreturn { parseDSL, layerToLine, buildParamControl, buildFxPicker, touchParam, stackToDSL, classifyLine, parseNumToken, parseValueToken, parseRange, resolveAllRanges, cloneLayer, newLayer, stepNumText, numberSpanAtCaret, nudgeAtCaret, canonDsl, mirrorStackFromText, refreshDslState, syncDsl, dslDirtyValue: () => dslDirty, deleteLayerRow, spliceMuteLine, spliceDuplicateLine, setValidation, dslStatusText: () => dslStatusEl.textContent, topLevelLineIndexes, paramEditStart, paramEditEnd, regEffects, regBlends, regPalettes, regKeywords, regDetectors, pxParams, fxSpec, paramDisplayValue, paramValueFromRaw, fxPickerEntries, describeAtCaret, scrollTopForItem, moveCompletionSel, blendSection, docStripHtml, insertArgAtCaret, slotItems, completionAnchorValid, acceptCompletion, hideCompletion, setCompState: (v) => { compState = v; }, compStateValue: () => compState, showCompletionCalls: () => showCompletionCalls, renderNow, renderStreamed, mintRenderSessionId, renderSessionId: () => RENDER_SESSION_ID, readoutEl, busyOn: () => busyOn, toastCalls: () => toastCalls, drawCalls: () => drawCalls, setRenderTimeout: (ms) => { RENDER_TIMEOUT_MS = ms; }, builderWebUserId, builderStoredSessionParse, builderSessionExpired, builderTurnPayload, builderPreviewUrl, mixedReplaceBoundary, createMixedReplaceParser, validateCalls: () => validateCalls, goToDefinition, findAllUses, renameName, dslErrorText: () => dslErrorEl.textContent, buildIdeState, parseIdeState, applyIdeState, ideIdbOpen, ideIdbPut, ideIdbGet, ideIdbDelete, saveIdeState, scheduleIdeSave, restoreIdeState, setSource, loadDemo, stripDslComment, logicalDslLines, dslLineNumbers, authB64urlEncode, authB64urlDecode, authSessionGet, authSessionSet, authSessionClear, authConfiguredProviders, authHandleValid, authEmailValid, authPasswordValid, authProviderName, authWebAuthnOptions, authCredentialToJson, LAYOUT_LS_KEY, LAYOUT_MOBILE_MAX, layoutStored, layoutStore, layoutInitial, layoutOther, CASU_FONTS, casuMountConfig };");
const { parseDSL, layerToLine, buildParamControl, buildFxPicker, touchParam, stackToDSL, classifyLine, stepNumText, numberSpanAtCaret, nudgeAtCaret, canonDsl, mirrorStackFromText, refreshDslState, syncDsl, dslDirtyValue, deleteLayerRow, spliceMuteLine, spliceDuplicateLine, setValidation, dslStatusText, topLevelLineIndexes, paramEditStart, paramEditEnd, regEffects, regBlends, regPalettes, regKeywords, regDetectors, pxParams, fxSpec, paramDisplayValue, paramValueFromRaw, fxPickerEntries, describeAtCaret, scrollTopForItem, moveCompletionSel, blendSection, docStripHtml, insertArgAtCaret, slotItems, completionAnchorValid, acceptCompletion, hideCompletion, setCompState, compStateValue, showCompletionCalls, renderNow, renderStreamed, mintRenderSessionId, renderSessionId, readoutEl, busyOn, toastCalls, drawCalls, setRenderTimeout, newLayer, cloneLayer, builderWebUserId, builderStoredSessionParse, builderSessionExpired, builderTurnPayload, builderPreviewUrl, mixedReplaceBoundary, createMixedReplaceParser, parseRange, validateCalls, goToDefinition, findAllUses, renameName, dslErrorText, buildIdeState, parseIdeState, applyIdeState, ideIdbOpen, ideIdbPut, ideIdbGet, ideIdbDelete, saveIdeState, scheduleIdeSave, restoreIdeState, setSource, loadDemo, stripDslComment, logicalDslLines, dslLineNumbers, authB64urlEncode, authB64urlDecode, authSessionGet, authSessionSet, authSessionClear, authConfiguredProviders, authHandleValid, authEmailValid, authPasswordValid, authProviderName, authWebAuthnOptions, authCredentialToJson, LAYOUT_LS_KEY, LAYOUT_MOBILE_MAX, layoutStored, layoutStore, layoutInitial, layoutOther, CASU_FONTS, casuMountConfig } = factory(PRESETS, REGISTRY, state, stubEl, docStub, fetchStub, windowStub);

let pass = 0, fail = 0;
function check(name, ok, extra = "") {
  if (ok) { pass++; console.log("pass  " + name + "  " + extra); }
  else { fail++; console.log("FAIL  " + name + "  " + extra); }
}

// §31 — go-to-definition / find-all-uses / rename across both forms
// (spec §4): the delimiter tokenizer sees a name glued to `(`,
// and only name-position tokens count — a parameter named like
// the definition is untouched.
function dslSet(text) { stubEl.value = text; }
dslSet("alias softblur blur(radius: ?)\nsoftblur(radius: 8) normal 50%\nuse softblur\n");
findAllUses("softblur");
check("findAllUses finds a paren alias ref + its use", dslErrorText() === "softblur is used on lines 1, 2, 3.", dslErrorText());
dslSet("alias softblur blur(radius: ?)\nsoft as softblur 12\nblur(radius: 8) as soft\n");
findAllUses("soft");
check("findAllUses finds a name-first def + a trailing as", dslErrorText() === "soft is used on lines 2, 3.", dslErrorText());
findAllUses("softblur");
check("findAllUses finds an alias wrapped by a name-first layer", dslErrorText() === "softblur is used on lines 1, 2.", dslErrorText());
dslSet("sub celshade(edge: 30%) {\n  edges(mode: sobel, threshold: $edge)\n  blur(radius: 8)\n}\ncelshade\n");
findAllUses("celshade");
check("findAllUses finds a sub def + its bare ref", dslErrorText() === "celshade is used on lines 1, 5.", dslErrorText());
dslSet("alias mirror pixelate size ?\nlayer mirror vertical\nmirror 12\n");
findAllUses("mirror");
check("findAllUses skips the layer-escape-hatch effect but counts the shadowed refs", dslErrorText() === "mirror is used on lines 1, 3.", dslErrorText());
dslSet("blur(radius: 8) as soft\nsoft as blur(radius: 8)\n");
findAllUses("blur");
check("findAllUses does not count an effect after as", dslErrorText() === "blur is not used anywhere.", dslErrorText());
dslSet("alias softblur blur(radius: ?)\nsoftblur(radius: 8)\n");
renameName("softblur", "softy");
check("rename rewrites a paren alias def + its paren ref", stubEl.value === "alias softy blur(radius: ?)\nsofty(radius: 8)\n", JSON.stringify(stubEl.value));
dslSet("blur(radius: 8) as soft\nsoft as blur(radius: 8)\nlayer softblur radius 12\n");
renameName("soft", "velvet");
check("rename rewrites a trailing as + a name-first def, leaves the effect alone", stubEl.value === "blur(radius: 8) as velvet\nvelvet as blur(radius: 8)\nlayer softblur radius 12\n", JSON.stringify(stubEl.value));
dslSet("blur(radius: 8) as soft\nblur(radius: 8)\n");
renameName("radius", "velvet");
check("rename leaves a parameter named like the definition alone", stubEl.value === "blur(radius: 8) as soft\nblur(radius: 8)\n", JSON.stringify(stubEl.value));
dslSet("alias softblur blur(radius: ?)\nsoftblur 12\n");
goToDefinition("softblur");
check("goToDefinition lands on a paren alias def line", stubEl.selectionStart === 0, "sel=" + stubEl.selectionStart);
dslSet("sub celshade(edge: 30%) {\n  edges(mode: sobel, threshold: $edge)\n}\ncelshade\n");
goToDefinition("celshade");
check("goToDefinition lands on a sub def line", stubEl.selectionStart === 0, "sel=" + stubEl.selectionStart);
// name-position analysis is the driver's nameUses now (gap 4)
const nameUsesOf = (text, name) =>
  bacchusDriverTop.nameUses(bacchusTablesTop.TABLES, text, name).length;
check("nameUses: first token is a name", nameUsesOf("softblur(radius: 8)", "softblur") === 1, "");
check("nameUses: token after ( is not a name", nameUsesOf("softblur(radius: 8)", "radius") === 0, "");
check("nameUses: token after layer that is an effect is not a name", nameUsesOf("layer blur radius 8", "blur") === 0, "");
check("nameUses: token after layer that is an alias is a name", nameUsesOf("layer softblur radius 8", "softblur") === 1, "");
check("nameUses: token after as in a trailing as is a name", nameUsesOf("blur() as soft", "soft") === 1, "");
check("nameUses: token after as in a name-first line that is an effect is not", nameUsesOf("soft as blur", "blur") === 0, "");

// §32 — sub/alias panel write-back materialises a default arg
// (Dec 6, 2026): a panel edit to an argument that is not explicit
// in the call must land in the DSL text. the fill/param state
// alone is not the source of truth — the next mirror re-parses
// the text and drops an edit that never reached it. the Dec 6
// browser check caught a panel edit to 0.5 on a bare `celshade`
// vanishing exactly this way. the alias row had the same hole,
// plus a crash: an unfilled `?` leaves no param state, and
// buildParamControl read st.v unguarded.
const CEL_BARE = "sub celshade(edge: 30%) {\n  layer edges mode sobel threshold $edge\n  layer invert\n  layer blur mode gaussian radius 8\n}\ncelshade\n";
function subPanelEdit(text, arg, v) {
  const p = parseDSL(text, 343);
  if (p.errors.length) throw new Error("setup parse failed: " + p.errors.join("; "));
  const layer = p.layers[0];
  const st = layer.params[arg];
  st.v = v; st.range = null; st.set = true; st.raw = null;
  touchParam(layer, arg);
  state.layers = p.layers; state.definitions = p.definitions;
  return layer;
}
let sl = subPanelEdit(CEL_BARE, "edge", 0.5);
check("sub panel edit on a bare call materialises the arg", layerToLine(sl) === "celshade edge 0.5", layerToLine(sl));
check("sub panel edit on a bare call lands in the DSL text", stackToDSL().trimEnd().endsWith("celshade edge 0.5"), JSON.stringify(stackToDSL()));
sl = subPanelEdit(CEL_BARE.replace("celshade\n", "celshade blend soft_light 60%\n"), "edge", 0.5);
check("sub panel edit on a blend-only call materialises before the blend", layerToLine(sl) === "celshade edge 0.5 blend soft_light 60%", layerToLine(sl));
sl = subPanelEdit(CEL_BARE.replace("celshade\n", "celshade edge 30%\n"), "edge", 0.5);
check("sub panel edit on an explicit named pair rewrites in place", layerToLine(sl) === "celshade edge 0.5", layerToLine(sl));
sl = subPanelEdit(CEL_BARE.replace("celshade\n", "celshade 30%\n"), "edge", 0.5);
check("sub panel edit on a positional value rewrites in place", layerToLine(sl) === "celshade 0.5", layerToLine(sl));
sl = subPanelEdit(CEL_BARE.replace("celshade\n", "celshade()\n"), "edge", 0.5);
check("sub panel edit on an empty paren call appends the pair", layerToLine(sl) === "celshade(edge: 0.5)", layerToLine(sl));
sl = subPanelEdit(CEL_BARE.replace("celshade\n", "celshade(edge: 30%)\n"), "edge", 0.5);
check("sub panel edit on an explicit paren pair rewrites in place", layerToLine(sl) === "celshade(edge: 0.5)", layerToLine(sl));
const DUO = "sub duo(first: 10%, second: 20%) {\n  layer edges mode sobel threshold $first\n  layer invert\n}\nduo(\n  first: 30%\n)\n";
sl = subPanelEdit(DUO, "second", 0.5);
check("sub panel edit appends a line in a multi-line paren call", layerToLine(sl) === "duo(\n  first: 30%,\n  second: 0.5\n)", JSON.stringify(layerToLine(sl)));
// §32 leaves the shared state clean: the tests after it serialise
// from state and assume no stale definitions.
state.layers = []; state.definitions = [];
// the alias row: an unfilled hole must not crash the control,
// and a panel edit to it must materialise the hole.
let ap = parseDSL("alias softblur blur radius ?\nsoftblur\n", 343);
check("alias with an unfilled hole parses", ap.errors.length === 0 && ap.layers[0].aliasName === "softblur", JSON.stringify(ap.errors));
let aliasCtl = null, aliasCtlErr = null;
try { aliasCtl = buildParamControl(ap.layers[0], fxSpec("blur").params.find((x) => x.k === "radius")); } catch (e) { aliasCtlErr = e; }
check("alias row builds a control for an unfilled hole", aliasCtl !== null && aliasCtlErr === null, aliasCtlErr ? aliasCtlErr.message : "");
const aliasLayer = ap.layers[0];
aliasLayer.params.radius.v = 12; aliasLayer.params.radius.range = null; aliasLayer.params.radius.set = true; aliasLayer.params.radius.raw = null;
touchParam(aliasLayer, "radius");
check("alias panel edit on an unfilled hole materialises it", layerToLine(aliasLayer) === "softblur radius 12", layerToLine(aliasLayer));
ap = parseDSL("alias softblur blur radius ?\nsoftblur()\n", 343);
const aliasParen = ap.layers[0];
aliasParen.params.radius = { v: 12, range: null, set: true, raw: null };
touchParam(aliasParen, "radius");
check("alias panel edit on an empty paren call appends the pair", layerToLine(aliasParen) === "softblur(radius: 12)", layerToLine(aliasParen));
// rename through the direct path: validation still rejects.
// (state holds the parsed definitions, as the live mirror does —
// renameName reads its taken-set from there.)
dslSet("alias softblur blur(radius: ?)\nsoftblur(radius: 8)\nblur(radius: 8) as soft\n");
const rp = parseDSL(stubEl.value, 343);
state.definitions = rp.definitions; state.layers = rp.layers;
check("rename to an already-defined name errors and leaves the text alone", renameName("soft", "softblur") === "name 'softblur' is already defined." && stubEl.value === "alias softblur blur(radius: ?)\nsoftblur(radius: 8)\nblur(radius: 8) as soft\n", JSON.stringify(stubEl.value));
check("rename to an invalid name errors and leaves the text alone", renameName("soft", "Soft Blur") === "a name is lowercase letters, digits, _ and -." && stubEl.value === "alias softblur blur(radius: ?)\nsoftblur(radius: 8)\nblur(radius: 8) as soft\n", JSON.stringify(stubEl.value));
check("rename to the same name is a silent no-op", renameName("soft", "soft") === null && stubEl.value === "alias softblur blur(radius: ?)\nsoftblur(radius: 8)\nblur(radius: 8) as soft\n", JSON.stringify(stubEl.value));
state.layers = []; state.definitions = [];

// 1. every bundled preset parses clean and round-trips
let rtFail = [];
for (const [name, text] of Object.entries(PRESETS)) {
  const p = parseDSL(text, 343);
  if (p.errors.length) { rtFail.push(name + ": parse: " + p.errors.join("; ")); continue; }
  state.layers = p.layers;
  const back = stackToDSL();
  if (back !== text && back !== text + "\n" && back.replace(/\n$/, "") !== text.replace(/\n$/, "")) {
    rtFail.push(name + ": round-trip differs:\n  in:  " + JSON.stringify(text) + "\n  out: " + JSON.stringify(back));
  }
}
check("all 77 bundled presets parse + round-trip", rtFail.length === 0, rtFail.slice(0, 3).join("\n") || "");

// nested sub: the serialiser must emit the nested definition once.
// (regression: stackToDSL used to emit it twice — once hoisted into
// the definitions list, once inside the parent's text — so the
// round-tripped text failed to re-parse with "already defined", and
// the ide render of it failed the same way.)
const NESTED = "sub outer {\n  sub inner {\n    layer invert\n  }\n  inner\n}\nouter\n";
const np = parseDSL(NESTED, 343);
state.layers = np.layers; state.definitions = np.definitions;
const nestedBack = stackToDSL();
check("nested sub serialises its inner definition once", (nestedBack.match(/sub inner \{/g) || []).length === 1, JSON.stringify(nestedBack));
const np2 = parseDSL(nestedBack, 343);
check("nested sub round-trips through serialise + reparse", np2.errors.length === 0, JSON.stringify(np2.errors));
state.layers = []; state.definitions = [];

// 2. v2 features
function parseOk(text) {
  const p = parseDSL(text, 343);
  return { p, ok: p.errors.length === 0 };
}
let t = parseOk("layer ascii palette dense detector lightness cell 10 as grain\nuse grain\n");
check("named layer as/use", t.ok && t.p.layers.length === 2 && t.p.layers[0].name === "grain" && t.p.layers[1].use === "grain", JSON.stringify(t.p.errors));
t = parseOk("layer grain as ascii palette dense cell 10\nuse grain\n");
check("name-first layer", t.ok && t.p.layers[0].nameFirst && t.p.layers[0].name === "grain", JSON.stringify(t.p.errors));
t = parseOk("use preset vhs_ghost\n");
check("use preset", t.ok && t.p.layers[0].usePreset === "vhs_ghost", JSON.stringify(t.p.errors));
t = parseOk("layer ghost_ascii palette dense dim 35% fade screen 80%\n");
check("% values + fade %", t.ok && Math.abs(t.p.layers[0].params.dim.v - 0.35) < 1e-9 && Math.abs(t.p.layers[0].opacity - 0.8) < 1e-9 && t.p.layers[0].params.dim.raw === "35%" && t.p.layers[0].opacityRaw === "80%", JSON.stringify(t.p.errors));
t = parseOk("layer feedback decay 1/2 fade overlay 1/2\n");
check("fractions", t.ok && Math.abs(t.p.layers[0].params.decay.v - 0.5) < 1e-9 && Math.abs(t.p.layers[0].opacity - 0.5) < 1e-9, JSON.stringify(t.p.errors));
t = parseOk("layer ascii palette dense cell 10px\n");
check("px value", t.ok && t.p.layers[0].params.cell.v === 10 && t.p.layers[0].params.cell.raw === "10px", JSON.stringify(t.p.errors));
// 2b. new effects (Dec 5, 2026): blur, edges, invert
t = parseOk("layer blur mode gaussian radius 8\n");
check("blur parses (mode + radius)", t.ok && t.p.layers[0].fx === "blur" && t.p.layers[0].params.mode.v === "gaussian" && t.p.layers[0].params.radius.v === 8, JSON.stringify(t.p.errors));
t = parseOk("layer blur mode motion radius 16 angle 45\n");
check("blur motion parses (angle)", t.ok && t.p.layers[0].params.angle.v === 45, JSON.stringify(t.p.errors));
t = parseOk("layer blur mode box radius 12px\n");
check("blur radius takes px", t.ok && t.p.layers[0].params.radius.v === 12 && t.p.layers[0].params.radius.raw === "12px", JSON.stringify(t.p.errors));
t = parseOk("layer edges mode sobel threshold 50%\n");
check("edges parses (mode + threshold %)", t.ok && t.p.layers[0].fx === "edges" && Math.abs(t.p.layers[0].params.threshold.v - 0.5) < 1e-9 && t.p.layers[0].params.threshold.raw === "50%", JSON.stringify(t.p.errors));
t = parseOk("layer edges mode laplacian invert true\n");
check("edges invert bool parses", t.ok && t.p.layers[0].params.invert.v === true, JSON.stringify(t.p.errors));
t = parseOk("layer invert\n");
check("invert parses with no params", t.ok && t.p.layers[0].fx === "invert", JSON.stringify(t.p.errors));
t = parseOk("layer edges mode sobel\nlayer invert blend screen 50%\nlayer blur mode gaussian radius 8\n");
check("cel-shading stack parses (edges + invert + blur)", t.ok && t.p.layers.length === 3, JSON.stringify(t.p.errors));
state.layers = t.p.layers;
check("cel-shading stack round-trips", stackToDSL().trim() === "layer edges mode sobel\nlayer invert blend screen 50%\nlayer blur mode gaussian radius 8", stackToDSL());
check("newLayer blur has mode/radius/angle", (() => { const l = newLayer("blur"); return !!(l.params.mode && l.params.radius && l.params.angle); })(), "");
check("newLayer invert has no params", Object.keys(newLayer("invert").params).length === 0, "");
t = parseOk("layer ascii palette dense mode density\n");
check("mode word round-trips via extra", t.ok && t.p.layers[0].extra.mode === "density", JSON.stringify(t.p.errors));
state.layers = t.p.layers;
check("mode word serialises back", stackToDSL().trim() === "layer ascii palette dense mode density", stackToDSL());
t = parseOk("layer scanline bands 8..24 fade normal\n# a comment\n\nlayer dither levels 3\n");
check("ranges + comments + blank lines", t.ok && t.p.layers.length === 2 && t.p.layers[0].params.bands.range !== null, JSON.stringify(t.p.errors));
t = parseOk("layer channel_shift amount 0.03..0.07 fade screen 0.85\n");
check("float range round-trips raw", t.ok && t.p.layers[0].params.amount.raw === "0.03..0.07", JSON.stringify(t.p.errors));
state.layers = t.p.layers;
check("serialiser preserves written form", stackToDSL().trim() === "layer channel_shift amount 0.03..0.07 fade screen 0.85");

// 3. errors
t = parseDSL("layer nosuchfx bands 3\n", 343);
check("unknown effect errors", t.errors.length === 1 && /unknown effect/.test(t.errors[0]), t.errors.join(";"));
t = parseOk("scanline bands 3\n");
check("bare effect line is a layer (keyword optional)", t.ok && t.p.layers.length === 1 && t.p.layers[0].fx === "scanline" && t.p.layers[0].layerKeyword === false, JSON.stringify(t.p.errors));
state.layers = t.p.layers;
check("bare layer serialises without the keyword", stackToDSL().trim() === "scanline bands 3", stackToDSL());
t = parseDSL("layer scanline bands 3 fade nosuchblend\n", 343);
check("unknown blend errors", t.errors.length === 1 && /unknown blend/.test(t.errors[0]), t.errors.join(";"));
t = parseDSL("use grain\n", 343);
check("use of undefined name errors", t.errors.length === 1 && /unknown layer name/.test(t.errors[0]), t.errors.join(";"));
t = parseDSL("use preset nosuchpreset\n", 343);
check("use of unknown preset errors", t.errors.length === 1 && /unknown preset/.test(t.errors[0]), t.errors.join(";"));
t = parseDSL("layer scanline bands 3 as dup\nlayer dither levels 2 as dup\n", 343);
check("duplicate name errors", t.errors.length === 1 && /already used/.test(t.errors[0]), t.errors.join(";"));
t = parseDSL("layer scanline bands 3\nuse later\nlayer dither levels 2 as later\n", 343);
check("use-before-definition errors", t.errors.length === 1 && /defined before/.test(t.errors[0]), t.errors.join(";"));
t = parseDSL(Array.from({ length: 21 }, () => "layer dither levels 2").join("\n") + "\n", 343);
check("21 layers errors (20 cap)", t.errors.length === 1 && /more than 20/.test(t.errors[0]), t.errors.join(";"));

// 4. slider edit clears raw -> serialiser writes the new plain value
t = parseOk("layer ghost_ascii palette dense dim 35% fade screen 80%\n");
const layer = t.p.layers[0];
layer.params.dim.v = 0.42; layer.params.dim.raw = null; // what the slider apply() does
layer.opacity = 0.9; layer.opacityRaw = null; // what setFade() does
check("edited layer serialises plain", layerToLine(layer) === "layer ghost_ascii palette dense dim 0.42 fade screen 0.9", layerToLine(layer));

// 5. classifyLine roles
function roles(line) { return classifyLine(line).map((w) => w.role + ":" + w.text).join(" "); }
check("classify layer line", roles("layer scanline bands 12 fade screen 80%") === "keyword:layer effect:scanline param:bands value:12 keyword:fade blend:screen opacity:80%", roles("layer scanline bands 12 fade screen 80%"));
check("classify named + use", roles("layer ascii palette dense cell 10 as grain") === "keyword:layer effect:ascii param:palette value:dense param:cell value:10 keyword:as name:grain", roles("layer ascii palette dense cell 10 as grain"));
check("classify name-first", roles("layer grain as ascii palette dense cell 10") === "keyword:layer name:grain keyword:as effect:ascii param:palette value:dense param:cell value:10", roles("layer grain as ascii palette dense cell 10"));
check("classify use preset", roles("use preset vhs_ghost") === "keyword:use keyword:preset preset:vhs_ghost", roles("use preset vhs_ghost"));
check("classify mode word", roles("layer ascii palette dense mode density") === "keyword:layer effect:ascii param:palette value:dense keyword:mode mode-value:density", roles("layer ascii palette dense mode density"));
check("classify channel_smear mode param (not keyword)", roles("layer channel_smear window 40 mode max") === "keyword:layer effect:channel_smear param:window value:40 param:mode value:max", roles("layer channel_smear window 40 mode max"));
check("classify paren filter", roles("blur(radius: 8)") === "effect:blur paren:( param:radius punct:: value:8 paren:)", roles("blur(radius: 8)"));
check("classify paren + keyword-less blend", roles("blur(radius: 8) normal 50%") === "effect:blur paren:( param:radius punct:: value:8 paren:) blend:normal opacity:50%", roles("blur(radius: 8) normal 50%"));
check("classify paren + as", roles("blur(radius: 8) as soft") === "effect:blur paren:( param:radius punct:: value:8 paren:) keyword:as name:soft", roles("blur(radius: 8) as soft"));
check("classify name-first paren", roles("soft as blur(radius: 8)") === "name:soft keyword:as effect:blur paren:( param:radius punct:: value:8 paren:)", roles("soft as blur(radius: 8)"));
check("classify bare value", roles("mirror vertical") === "effect:mirror value:vertical", roles("mirror vertical"));
check("classify paren mode word", roles("layer ascii(palette: dense, mode: density)") === "keyword:layer effect:ascii paren:( param:palette punct:: value:dense punct:, keyword:mode punct:: mode-value:density paren:)", roles("layer ascii(palette: dense, mode: density)"));

// 6. nudging (drives the stub textarea; caret = index into the text)
function nudge(text, caret, dir, shift) {
  stubEl.value = text;
  stubEl.selectionStart = caret;
  stubEl.selectionEnd = caret;
  const handled = nudgeAtCaret(dir, !!shift);
  return { handled, text: stubEl.value };
}
let n = nudge("layer ghost_ascii palette dense dim 0.35", 38, 1, false);
check("nudge decimal up by 0.01", n.handled && n.text === "layer ghost_ascii palette dense dim 0.36", n.text);
n = nudge("layer ghost_ascii palette dense dim 0.35", 38, -1, false);
check("nudge decimal down by 0.01", n.handled && n.text === "layer ghost_ascii palette dense dim 0.34", n.text);
n = nudge("layer ghost_ascii palette dense dim 35%", 37, 1, false);
check("nudge percent up by 1 point", n.handled && n.text === "layer ghost_ascii palette dense dim 36%", n.text);
n = nudge("layer ghost_ascii palette dense dim 1/4", 38, 1, false);
check("nudge fraction up by 1/4, reduced to lowest terms", n.handled && n.text === "layer ghost_ascii palette dense dim 1/2", n.text);
n = nudge("layer ghost_ascii palette dense dim 0.5", 38, 1, false);
check("nudge decimal with one place steps fixed 0.01", n.handled && n.text === "layer ghost_ascii palette dense dim 0.51", n.text);
n = nudge("layer ghost_ascii palette dense dim 0.35", 38, 1, true);
check("nudge decimal with shift steps 0.1", n.handled && n.text === "layer ghost_ascii palette dense dim 0.45", n.text);
n = nudge("layer ghost_ascii palette dense dim 0.4", 37, 1, false);
check("nudge decimal 0.4 steps 0.01, not 0.1", n.handled && n.text === "layer ghost_ascii palette dense dim 0.41", n.text);
n = nudge("layer scanline bands 12", 22, 1, true);
check("nudge int with shift x10", n.handled && n.text === "layer scanline bands 22", n.text);
// the range limits come from the live registry (the range audit
// widened them while this work was running) — derive the
// expectations from it instead of hardcoding the old limits.
function regRange(fxName, paramName) {
  const fx = REGISTRY.effects.find((e) => e.name === fxName);
  const p = fx && fx.params.find((x) => x.name === paramName);
  const m = p && String(p.range || "").match(/(-?\d+(?:\.\d+)?)\s*to\s*(-?\d+(?:\.\d+)?)/);
  return m ? [parseFloat(m[1]), parseFloat(m[2])] : null;
}
const bandsMax = regRange("scanline", "bands")[1];
const bandsAtMax = "layer scanline bands " + bandsMax;
n = nudge(bandsAtMax, bandsAtMax.length, 1, false);
check("nudge stops at the range boundary", n.handled && n.text === bandsAtMax, n.text);
n = nudge("layer ascii palette dense cell 10px", 33, 1, false);
check("nudge px up by 1", n.handled && n.text === "layer ascii palette dense cell 11px", n.text);
n = nudge("layer scanline bands 12 fade screen 80%", 37, 1, false);
check("nudge fade opacity percent", n.handled && n.text === "layer scanline bands 12 fade screen 81%", n.text);
n = nudge("layer scanline bands 12", 10, 1, false);
check("nudge off a number does nothing", !n.handled && n.text === "layer scanline bands 12", n.text);
n = nudge("layer channel_shift amount 0.03..0.07", 36, 1, false);
check("nudge range end clamps to the param range", n.handled && n.text === "layer channel_shift amount 0.03.." + Math.min(0.08, regRange("channel_shift", "amount")[1]).toFixed(2), n.text);
n = nudge("layer scanline bands 8..24", "layer scanline bands 8..24".indexOf("..") + 1, 1, false);
check("nudge on .. steps both range ends", n.handled && n.text === "layer scanline bands 9..25", n.text);
n = nudge("layer scanline bands 8..24", "layer scanline bands 8..24".indexOf("..") + 1, 1, true);
check("nudge on .. with shift x10, top end clamps", n.handled && n.text === "layer scanline bands 18.." + Math.min(34, bandsMax), n.text);
n = nudge("layer feedback decay 1/4..3/4", "layer feedback decay 1/4..3/4".indexOf("..") + 1, 1, false);
function reduceFd(n, d) { const g = (a, b) => b === 0 ? a : g(b, a % b); const gg = g(Math.abs(n), d); return (n / gg) + "/" + (d / gg); }
check("nudge on .. with fractions, top end clamps, both ends reduced",
  n.handled && n.text === "layer feedback decay " + reduceFd(2, 4) + ".." + reduceFd(Math.floor(regRange("feedback", "decay")[1] * 4 + 1e-9), 4), n.text);

// 7. stepNumText — the single step the keys and the spinner share
check("stepNumText decimal", stepNumText("0.35", 1, false, null) === "0.36", String(stepNumText("0.35", 1, false, null)));
check("stepNumText decimal with one place steps fixed 0.01", stepNumText("0.5", 1, false, null) === "0.51", String(stepNumText("0.5", 1, false, null)));
check("stepNumText decimal 2.4 steps 0.01, not 0.1", stepNumText("2.4", 1, false, null) === "2.41", String(stepNumText("2.4", 1, false, null)));
check("stepNumText decimal with shift steps 0.1", stepNumText("0.35", 1, true, null) === "0.45", String(stepNumText("0.35", 1, true, null)));
check("stepNumText percent", stepNumText("35%", 1, false, [0, 100]) === "36%", String(stepNumText("35%", 1, false, [0, 100])));
check("stepNumText fraction reduces to lowest terms", stepNumText("1/4", 1, false, null) === "1/2", String(stepNumText("1/4", 1, false, null)));
check("stepNumText fraction 2/8 up stays reduced", stepNumText("2/8", 1, false, null) === "3/8", String(stepNumText("2/8", 1, false, null)));
check("stepNumText fraction down to zero is 0/1", stepNumText("1/2", -1, false, null) === "0/1", String(stepNumText("1/2", -1, false, null)));
check("stepNumText fraction 4/4 reduces to 1/1", stepNumText("3/4", 1, false, [0, 1]) === "1/1", String(stepNumText("3/4", 1, false, [0, 1])));
check("stepNumText fraction with zero denominator is null", stepNumText("1/0", 1, false, null) === null, String(stepNumText("1/0", 1, false, null)));
check("stepNumText px", stepNumText("10px", -1, false, null) === "9px", String(stepNumText("10px", -1, false, null)));
check("stepNumText at boundary is null", stepNumText("30", 1, false, [2, 30]) === null, String(stepNumText("30", 1, false, [2, 30])));
check("stepNumText clamps into range", stepNumText("0.07", -1, false, [0.005, 0.06]) === "0.06", String(stepNumText("0.07", -1, false, [0.005, 0.06])));

// 8. numberSpanAtCaret — what the spinner sits next to (stub caret)
function spanAt(text, caret) {
  stubEl.value = text;
  stubEl.selectionStart = caret;
  stubEl.selectionEnd = caret;
  return numberSpanAtCaret();
}
let s = spanAt("layer scanline bands 12", 22);
check("spinner span on a value", !!s && !s.both && s.sub.text === "12", JSON.stringify(s));
s = spanAt("layer scanline bands 8..24", "layer scanline bands 8..24".indexOf("..") + 1);
check("spinner span on .. is both-ends", !!s && s.both && s.tok.text === "8..24", JSON.stringify(s));
s = spanAt("layer scanline bands 12 fade screen 80%", 37);
check("spinner span on fade opacity", !!s && !s.both && s.sub.text === "80%", JSON.stringify(s));
s = spanAt("layer scanline bands 12", 10);
check("spinner span off a number is null", s === null, JSON.stringify(s));
s = spanAt("# layer scanline bands 12", 14);
check("spinner span in a comment is null", s === null, JSON.stringify(s));
s = spanAt("layer ascii palette dense cell 10 as grain2", 41);
check("spinner span in a layer name is null", s === null, JSON.stringify(s));

// 9. live mirror — the stack follows valid text, broken text never applies
function setStack(text) {
  const p = parseDSL(text, 343);
  if (p.errors.length) throw new Error("fixture won't parse: " + p.errors.join("; "));
  state.layers = p.layers;
  state.selectedId = p.layers.length ? p.layers[0].id : null;
  return p.layers;
}
setStack("layer scanline bands 12\n");
stubEl.value = "layer scanline bands 12\nlayer dither levels 3\n";
mirrorStackFromText();
check("mirror applies valid text to the stack", state.layers.length === 2 && state.layers[1].fx === "dither", "layers=" + state.layers.length);
const kept = state.layers;
stubEl.value = "layer scanline bands 12\nlayer nosuchfx levels 3\n";
mirrorStackFromText();
check("mirror leaves the stack untouched on broken syntax", state.layers === kept && state.layers.length === 2, "layers=" + state.layers.length);
stubEl.value = "";
mirrorStackFromText();
check("mirror clears the stack on empty text", state.layers.length === 0 && state.selectedId === null, "layers=" + state.layers.length);
setStack("layer scanline bands 12\nlayer dither levels 3\n");
const before = state.layers;
stubEl.value = "layer  scanline  bands 12\nlayer dither levels 3\n"; // re-spaced only
mirrorStackFromText();
check("mirror is a no-op for whitespace-only differences", state.layers === before, "rebuilt");
check("canonDsl ignores re-spacing", canonDsl("layer  scanline  bands 12\n") === canonDsl("layer scanline bands 12\n"), "");
// selection survives a mirror by index
setStack("layer scanline bands 12\nlayer dither levels 3\nlayer moire amp 0.2\n");
state.selectedId = state.layers[1].id;
stubEl.value = "layer scanline bands 12\nlayer dither levels 3\nlayer moire amp 0.3\n";
mirrorStackFromText();
check("mirror keeps the selected layer by index", state.selectedId === state.layers[1].id && state.layers[1].fx === "dither", "sel=" + state.selectedId);

// 9b. two-way live sync guard (Dec 5, 2026): a slider drag owns the
// panel — the mirror must not rebuild under it, and resumes after.
setStack("layer scanline bands 12\n");
stubEl.value = "layer scanline bands 12\nlayer dither levels 3\n";
paramEditStart();
mirrorStackFromText();
check("mirror skips while a slider drag is active", state.layers.length === 1, "layers=" + state.layers.length);
paramEditEnd();
mirrorStackFromText();
check("mirror applies after the drag ends", state.layers.length === 2 && state.layers[1].fx === "dither", "layers=" + state.layers.length);
check("paramEditStart cancels a pending validation (source)",
  mainJs.includes("clearTimeout(validateTimer)"), "");
check("mirror checks the guard (source)",
  /function mirrorStackFromText\(\) \{\n  if \(sliderActive\) return;/.test(mainJs), "");
check("slider input wires the guard (source)",
  html.includes('slider.addEventListener("pointerdown", paramEditStart)')
  && html.includes('slider.addEventListener("input", () => { paramEditStart(); apply(slider.value); })')
  && html.includes('slider.addEventListener("pointerup", paramEditEnd)'), "");
// the FX fallback (registry unreachable) still offers the new effects
const fb = factory(PRESETS, null, { seed: 343, layers: [], definitions: [] }, stubEl, docStub, fetchStub);
const fbEffects = fb.regEffects().map((e) => e.name);
check("FX fallback offers blur/edges/invert (registry down)",
  ["blur", "edges", "invert"].every((n) => fbEffects.includes(n)), fbEffects.join(","));
check("live registry lists every effect the registry advertises", regEffects().length === REGISTRY.effects.length, "got " + regEffects().length + ", registry has " + REGISTRY.effects.length);
// bacchus-nauer: generated tables + driver land in assets/, and the
// reg* offline fallbacks read them (live registry still wins above)
const bacchusTablesMod = await import("./assets/bacchus-tables.mjs");
const bacchusDriver = await import("./assets/bacchus-driver.mjs");
check("bacchus tables: hash stamp + 29 prims",
  bacchusTablesMod.DECLARATION_HASH === REGISTRY.declaration_hash && bacchusTablesMod.TABLES.prims.length === 29,
  bacchusTablesMod.DECLARATION_HASH);
const fb2 = factory(PRESETS, null, { seed: 343, layers: [], definitions: [] }, stubEl, docStub, fetchStub,
  { BACCHUS: { TABLES: bacchusTablesMod.TABLES, DECLARATION_HASH: bacchusTablesMod.DECLARATION_HASH } });
check("bacchus fallback: regEffects from generated tables (29, registry shape)",
  fb2.regEffects().length === 29
  && fb2.regEffects().find((e) => e.name === "scanline").params[0].range === "1 to 100"
  && fb2.regEffects().find((e) => e.name === "channel_shift").params[0].percent === true,
  fb2.regEffects().map((e) => e.name).join(","));
check("bacchus fallback: keywords include sub/alias/?/$/!/parens with docs",
  ["sub", "alias", "?", "$", "!", "parens"].every((k) => fb2.regKeywords().some((x) => x.name === k && x.description)),
  fb2.regKeywords().map((k) => k.name).join(","));
check("bacchus fallback: blends carry descriptions, palettes + detectors from tables",
  fb2.regBlends().length === 20 && fb2.regBlends().every((b) => b.description)
  && fb2.regPalettes().length === 16 && fb2.regDetectors().length === 4,
  fb2.regPalettes().join(","));
check("bacchus fallback: px params derive from slot units",
  ["cell", "wavelength", "window", "shift", "max_gap", "radius"].every((n) => fb2.pxParams().includes(n))
  && fb2.pxParams().length === 6,
  fb2.pxParams().join(","));
const conts = bacchusDriver.continuations(bacchusTablesMod.TABLES, "layer scanline ", 15);
check("bacchus driver: continuations after effect offer its slots",
  conts.some((c) => c.name === "bands"), JSON.stringify(conts.map((c) => c.name)));
const diag = bacchusDriver.diagnostics(bacchusTablesMod.TABLES, "layer scanlien bands 12");
check("bacchus driver: diagnostics carry stable codes",
  diag.length > 0 && diag[0].code === "unknown-prim", JSON.stringify(diag));
// nudging the new params follows the registry ranges
function nudgeAt(text, caret, dir) {
  stubEl.value = text;
  stubEl.selectionStart = caret;
  stubEl.selectionEnd = caret;
  nudgeAtCaret(dir, false);
  return stubEl.value;
}
check("nudge blur radius 8 -> 9",
  nudgeAt("layer blur mode gaussian radius 8", "layer blur mode gaussian radius 8".indexOf("8"), 1) === "layer blur mode gaussian radius 9", "");
check("nudge edges threshold 50% -> 51%",
  nudgeAt("layer edges mode sobel threshold 50%", "layer edges mode sobel threshold 50%".indexOf("50%") + 1, 1) === "layer edges mode sobel threshold 51%", "");
check("nudge blur radius has no cap in the registry (100 -> 101)",
  nudgeAt("layer blur mode gaussian radius 100", "layer blur mode gaussian radius 100".indexOf("100") + 1, 1) === "layer blur mode gaussian radius 101", "");

// 10. blend reference guide — the docs strip's blend section
// (drives the stub textarea; caret = index into the text)
function docAt(text, caret) {
  stubEl.value = text;
  stubEl.selectionStart = caret;
  stubEl.selectionEnd = caret;
  return describeAtCaret();
}
const fadeLine = "layer scanline bands 12 fade screen 80%";
const blendLine = "layer scanline bands 12 blend screen 80%";
let d = docAt(fadeLine, fadeLine.indexOf("fade") + 1);
check("fade keyword still shows the blend section with all registry blends", !!d && d.label === "blend" && Array.isArray(d.list) && d.list.length === REGISTRY.blends.length, JSON.stringify(d && d.list && d.list.map((b) => b.name)));
check("blend section lists the registry blends in order, with descriptions", !!d && d.list.every((b, i) => b.name === REGISTRY.blends[i].name && b.desc === REGISTRY.blends[i].description), JSON.stringify(d && d.list));
check("blend section says blend is HOW, % is HOW MUCH — transparency, relative", !!d && /HOW.*combine/.test(d.desc) && /HOW MUCH.*transparency relative to the original/.test(d.desc), d && d.desc);
check("blend section never describes opacity as brightness", !!d && !/bright/i.test(d.desc), d && d.desc);
check("blend section says also written fade", !!d && /also written fade/.test(d.desc), d && d.desc);
check("fade keyword carries no selection", !!d && d.list.every((b) => !b.sel), JSON.stringify(d && d.list));
d = docAt(blendLine, blendLine.indexOf("blend") + 1);
check("blend keyword shows the blend section too", !!d && d.label === "blend" && d.list.length === REGISTRY.blends.length, JSON.stringify(d && d.list && d.list.map((b) => b.name)));
d = docAt(fadeLine, fadeLine.indexOf("screen") + 1);
check("blend name highlights itself in the blend list", !!d && d.label === "blend screen" && d.list.filter((b) => b.sel).length === 1 && d.list.find((b) => b.sel).name === "screen", JSON.stringify(d && d.list && d.list.filter((b) => b.sel)));
check("blend case still lists the other blends", !!d && d.list.length === REGISTRY.blends.length, String(d && d.list && d.list.length));
d = docAt(fadeLine, fadeLine.indexOf("80%") + 1);
check("blend opacity shows the blend list with the line's blend selected", !!d && d.label === "blend opacity" && d.list.find((b) => b.sel).name === "screen", JSON.stringify(d && d.list && d.list.filter((b) => b.sel)));
check("opacity detail is relative to the original, not absolute", !!d && /full strength over the original/.test(d.detail || "") && /half-transparent relative/.test(d.detail || "") && !/bright/i.test(d.detail || ""), d && d.detail);
d = docAt("layer scanline bands 12 fade screen 80%", 10);
check("non-blend token has no blend list — the effect gets its arg list instead", !!d && d.listKind === "args" && d.list.length > 0, JSON.stringify(d));

// 11. dropdown keyboard scroll — the pure scroll-target computation
// renderCompletion() uses to keep the highlighted item in view
check("scroll: item below view scrolls just enough", scrollTopForItem(300, 30, 0, 200) === 130, String(scrollTopForItem(300, 30, 0, 200)));
check("scroll: item above view scrolls up to it", scrollTopForItem(0, 30, 100, 200) === 0, String(scrollTopForItem(0, 30, 100, 200)));
check("scroll: visible item leaves scroll alone", scrollTopForItem(50, 30, 0, 200) === 0, String(scrollTopForItem(50, 30, 0, 200)));
check("scroll: item exactly at the bottom edge stays", scrollTopForItem(170, 30, 0, 200) === 0, String(scrollTopForItem(170, 30, 0, 200)));
check("scroll: respects a list already scrolled by mouse", scrollTopForItem(500, 30, 400, 200) === 400, String(scrollTopForItem(500, 30, 400, 200)));
check("scroll: item just past the bottom after a mouse scroll", scrollTopForItem(580, 30, 400, 200) === 410, String(scrollTopForItem(580, 30, 400, 200)));
check("no-wrap: arrow down moves one", moveCompletionSel(0, 1, 5) === 1, String(moveCompletionSel(0, 1, 5)));
check("no-wrap: arrow up moves one", moveCompletionSel(2, -1, 5) === 1, String(moveCompletionSel(2, -1, 5)));
check("no-wrap: arrow down past the last item stays on the last", moveCompletionSel(4, 1, 5) === 4, String(moveCompletionSel(4, 1, 5)));
check("no-wrap: arrow up past the first item stays on the first", moveCompletionSel(0, -1, 5) === 0, String(moveCompletionSel(0, -1, 5)));
check("no-wrap: single-item list stays put either way", moveCompletionSel(0, 1, 1) === 0 && moveCompletionSel(0, -1, 1) === 0, "");

// 12. blend/fade synonym + footer Photoshop blend list
t = parseOk("layer scanline bands 12 blend screen 80%\n");
check("blend word parses like fade", t.ok && t.p.layers[0].blend === "screen" && Math.abs(t.p.layers[0].opacity - 0.8) < 1e-9 && t.p.layers[0].fadeWord === "blend", JSON.stringify(t.p.errors));
t = parseOk("layer scanline bands 12 fade screen 80%\n");
check("fade word still parses, keeps its word", t.ok && t.p.layers[0].blend === "screen" && t.p.layers[0].fadeWord === "fade", JSON.stringify(t.p.errors));
setStack("layer scanline bands 12 fade screen 80%\n");
check("serialiser keeps fade word", stackToDSL().trim() === "layer scanline bands 12 fade screen 80%", stackToDSL().trim());
setStack("layer scanline bands 12 blend screen 80%\n");
check("serialiser keeps blend word on a blend line", stackToDSL().trim() === "layer scanline bands 12 blend screen 80%", stackToDSL().trim());
check("new slider-built layer defaults to the blend word", newLayer("scanline").fadeWord === "blend", newLayer("scanline").fadeWord);
check("classify blend line", roles("layer scanline bands 12 blend screen 80%") === "keyword:layer effect:scanline param:bands value:12 keyword:blend blend:screen opacity:80%", roles("layer scanline bands 12 blend screen 80%"));
check("footer: no blend list anymore — plain help text, Photoshop named, count kept",
  !html.includes('id="blendModes"') && !html.includes('id="blendList"')
  && !html.includes("blending modes — the full list")
  && html.includes("Photoshop's blend mode suite") && html.includes('id="blendCount"')
  && !html.includes("7 blend modes"), "");
check("autocomplete offers blend before fade", (() => {
  stubEl.value = "layer scanline bands 12 ";
  stubEl.selectionStart = stubEl.selectionEnd = stubEl.value.length;
  const names = slotItems().items.map((i) => i.label);
  return names.indexOf("blend") >= 0 && names.indexOf("blend") < names.indexOf("fade");
})(), "");

// 13. guide blend list starts collapsed behind an expander
let dh = docStripHtml(docAt(fadeLine, fadeLine.indexOf("fade") + 1), false);
check("guide: collapsed by default — semantics + expander, no list",
  /HOW.*combine/.test(dh) && dh.includes("all 20 blends") && dh.includes('aria-expanded="false"')
  && !dh.includes('<ul class="doc-fades">') && !dh.includes("<li"), dh);
dh = docStripHtml(docAt(fadeLine, fadeLine.indexOf("fade") + 1), true);
check("guide: open expander shows all 20 registry blends, none selected",
  dh.includes('<ul class="doc-fades">') && REGISTRY.blends.every((b) => dh.includes("<b>" + b.name + "</b>"))
  && !dh.includes('class="sel"'), dh.slice(0, 200));
dh = docStripHtml(docAt(fadeLine, fadeLine.indexOf("screen") + 1), false);
check("guide: collapsed still shows the caret blend's detail",
  dh.includes('doc-blend-cur') && dh.includes("<b>screen</b>") && dh.includes(REGISTRY.blends.find((b) => b.name === "screen").description)
  && !dh.includes('<ul class="doc-fades">'), dh);
dh = docStripHtml(docAt(fadeLine, fadeLine.indexOf("screen") + 1), true);
check("guide: open list highlights the caret blend, exactly one sel",
  dh.includes('<ul class="doc-fades">') && (dh.match(/class="sel"/g) || []).length === 1
  && /<li class="sel"><b>screen<\/b>/.test(dh), dh.slice(0, 300));
dh = docStripHtml(docAt(fadeLine, fadeLine.indexOf("80%") + 1), false);
check("guide: opacity caret shows the line's blend detail, list stays collapsed",
  dh.includes('doc-blend-cur') && dh.includes("<b>screen</b>") && !dh.includes('<ul class="doc-fades">'), dh);
const dh2 = docStripHtml(docAt(blendLine, blendLine.indexOf("screen") + 1), true);
check("guide: expander state survives a caret move (open flag is render input, not DOM)",
  dh2.includes('<ul class="doc-fades">') && /<li class="sel"><b>screen<\/b>/.test(dh2), dh2.slice(0, 300));
check("guide: expander state is a module variable, toggled by a delegated listener",
  html.includes("let docBlendsOpen = false") && html.includes("docBlendsOpen = !docBlendsOpen")
  && html.includes('dslDocEl.addEventListener("click"') && html.includes(".doc-blends-toggle"), "");
check("guide: toggle mousedown keeps the textarea focused like the spinner",
  html.includes('dslDocEl.addEventListener("mousedown"'), "");

// ---- preview size (Dec 5, 2026): 800px working size, full-res export ----
check("preview: WORK_MAX is 800, EXPORT_MAX stays 4096",
  /const WORK_MAX = 800, EXPORT_MAX = 4096;/.test(html), "");
check("preview: downscale uses WORK_MAX, export uses EXPORT_MAX on the full-res blob",
  html.includes("WORK_MAX / Math.max(natW, natH)") && html.includes("EXPORT_MAX / Math.max(natW, natH)")
  && html.includes("createImageBitmap(state.srcBlob)"), "");
check("preview: no stale 1200 working size anywhere (the measurement comment may mention it)",
  !html.includes("WORK_MAX = 1200") && !/1200px preview/.test(html), "");

// 14. preset builder web chat panel (Dec 5, 2026) — pure helpers +
// wiring. the panel talks to the same /builder/* backend as the
// discord threads; the browser holds no token.
function stubStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null),
           setItem: (k, v) => { m.set(k, String(v)); },
           removeItem: (k) => { m.delete(k); } };
}
const bs = stubStorage();
const webId1 = builderWebUserId(bs);
check("builder: web user id is an 18-digit numeric id (snowflake-shaped)",
  /^\d{18}$/.test(webId1), webId1);
check("builder: web user id is stable per browser (stored, reused)",
  builderWebUserId(bs) === webId1, builderWebUserId(bs));
const bs2 = stubStorage();
bs2.setItem("gigglebitch-web-user", "not-a-number");
const webId2 = builderWebUserId(bs2);
check("builder: a stored non-numeric id is discarded and a fresh one minted",
  /^\d{18}$/.test(webId2) && webId2 !== "not-a-number", webId2);
check("builder: no stored id works too (nothing persisted)",
  /^\d{18}$/.test(builderWebUserId(null)), "");
const storedOk = builderStoredSessionParse(JSON.stringify({ id: "bld-ab12cd34", imageName: "tower.jpg", imageKind: "upload", createdAt: 1700000000000 }));
check("builder: stored session parses (id, image, kind, time)",
  !!storedOk && storedOk.id === "bld-ab12cd34" && storedOk.imageName === "tower.jpg" && storedOk.imageKind === "upload" && storedOk.createdAt === 1700000000000, JSON.stringify(storedOk));
check("builder: stored session with unknown kind defaults to demo",
  builderStoredSessionParse(JSON.stringify({ id: "bld-x", imageKind: "weird" })).imageKind === "demo", "");
check("builder: garbage stored session is null",
  builderStoredSessionParse("not json") === null && builderStoredSessionParse(JSON.stringify({ noId: 1 })) === null, "");
const NOW = 1796450000000;
check("builder: fresh session is not expired",
  builderSessionExpired({ createdAt: NOW - 1000 }, NOW) === false, "");
check("builder: 25h-old session is expired (24h ttl)",
  builderSessionExpired({ createdAt: NOW - 25 * 3600 * 1000 }, NOW) === true, "");
check("builder: session with no timestamp is expired",
  builderSessionExpired({ createdAt: 0 }, NOW) === true && builderSessionExpired(null, NOW) === true, "");
check("builder: turn payload is {user_id, message}",
  JSON.stringify(builderTurnPayload("123456789012345678", "make it vhs")) === JSON.stringify({ user_id: "123456789012345678", message: "make it vhs" }), "");
check("builder: preview url is the api preview with a turn cache-buster",
  builderPreviewUrl("bld-ab12cd34", 3) === "https://api.casuconsulto.click/builder/sessions/bld-ab12cd34/preview?t=3", builderPreviewUrl("bld-ab12cd34", 3));
check("builder: preview url encodes the session id",
  builderPreviewUrl("bld a/b", 0).includes("bld%20a%2Fb"), builderPreviewUrl("bld a/b", 0));
check("builder: panel markup exists (panel, log, input, image row, controls)",
  html.includes('id="builderPanel"') && html.includes('id="builderLog"')
  && html.includes('id="builderInput"') && html.includes('id="builderImageRow"')
  && html.includes('id="btnBuilderSend"') && html.includes('id="btnBuilderSave"')
  && html.includes('id="btnBuilderShowDsl"') && html.includes('id="btnBuilderReset"')
  && html.includes('id="btnBuilderDone"') && html.includes('id="btnBuilderImage"')
  && html.includes('id="builderTurns"'), "");
check("builder: topbar button toggles the panel",
  html.includes('id="btnBuilder"') && html.includes('builderOpen()') && html.includes('builderPanelEl.hidden = true'), "");
check("builder: panel starts hidden, in the side column",
  html.includes('<section class="panel" id="builderPanel" hidden'), "");
check("builder: no shared api token anywhere in the shipped page; bearer only for the per-user auth session (authFetch + authLink)",
  !html.includes("GIGGLE_API_TOKEN") && (html.match(/Bearer /g) || []).length === 2, "");
check("builder: create posts the session with the web user id, always uploading the 800px ide preview (demo included), demo source only when nothing is loaded",
  html.includes('builderApi("/builder/sessions", { method: "POST", body: fd })')
  && html.includes('fd.append("user_id", builder.userId)')
  && html.includes('fd.append("image", state.previewBlob, "builder.jpg")')
  && !html.includes('!== "demo tower"'), "");
check("builder: turn posts json {user_id, message} to the session turn endpoint",
  html.includes('/turn", {') && html.includes('JSON.stringify(builderTurnPayload(builder.userId, text))'), "");
check("builder: apply-to-editor loads the turn dsl through the existing mirror path",
  html.includes('loadStackFromText(dsl,') && html.includes('apply to editor'), "");
check("builder: save downloads a .glitch file, never calls the gated save endpoint",
  html.includes('download(name + ".glitch"') && !html.includes('/save", {'), "");
check("builder: reset + done post to the session endpoints",
  html.includes('/reset", {') && html.includes('/close", {'), "");
check("builder: resume reads the stored session and checks it is still open",
  html.includes('builderApi("/builder/sessions/" + encodeURIComponent(stored.id))')
  && html.includes('body.status === "open"'), "");
check("builder: 401 gets a plain blocker message, not a broken panel",
  html.includes("builderAuthBlocked") && html.includes("aren't open on the api yet"), "");
check("builder: change-image has a file input and a drop zone (drag & drop rule)",
  html.includes('id="fileBuilderImage"') && html.includes('setupDropZone($("builderImageRow")'), "");
check("builder: turn input caps at the server's 1000-char message limit",
  html.includes('maxlength="1000"'), "");
check("builder: session id persists in localStorage for refresh-resume",
  html.includes('localStorage.setItem(BUILDER_LS_SESSION') && html.includes('localStorage.getItem(BUILDER_LS_SESSION)'), "");

// 15. subs + aliases (Dec 5, 2026, rewritten Dec 6 for subs) — the
// frontend parser mirrors the python dsl: definitions, references,
// arguments, placeholders, caps.
const CEL = "sub celshade(edge: 30%) {\n  layer edges mode sobel threshold $edge\n  layer invert\n  layer blur mode gaussian radius 8\n}\ncelshade blend soft_light 60%\n";
t = parseOk(CEL);
check("sub: cel-shading definition + reference parses", t.ok && t.p.layers.length === 1 && t.p.layers[0].subRef === "celshade" && t.p.layers[0].blend === "soft_light" && Math.abs(t.p.layers[0].opacity - 0.6) < 1e-9, JSON.stringify(t.p.errors));
check("sub: definition captured (kind, name, args, expanded)", t.p.definitions.length === 1 && t.p.definitions[0].kind === "sub" && t.p.definitions[0].name === "celshade" && t.p.definitions[0].expanded === 3 && t.p.definitions[0].args.length === 1 && t.p.definitions[0].args[0].name === "edge" && t.p.definitions[0].args[0].default === "30%", JSON.stringify(t.p.definitions));
check("sub: slots captured", t.p.definitions[0].slots && t.p.definitions[0].slots.edge && t.p.definitions[0].slots.edge[0].param === "threshold" && t.p.definitions[0].slots.edge[0].effect === "edges", JSON.stringify(t.p.definitions[0].slots));
state.layers = t.p.layers; state.definitions = t.p.definitions;
check("sub: round-trips verbatim (definitions first)", stackToDSL() === CEL, stackToDSL());
check("sub: reference row serialises its blend", layerToLine(t.p.layers[0]) === "celshade blend soft_light 60%", layerToLine(t.p.layers[0]));
t = parseOk("sub softblur(radius: 12) {\n  layer blur mode gaussian radius $radius\n}\nsoftblur radius 12\n");
check("sub: named arg + named fill parses", t.ok && t.p.layers[0].subRef === "softblur" && t.p.layers[0].subFills.radius.v === 12, JSON.stringify(t.p.errors));
state.layers = t.p.layers; state.definitions = t.p.definitions;
check("sub: named fill round-trips", stackToDSL().trim() === "sub softblur(radius: 12) {\n  layer blur mode gaussian radius $radius\n}\nsoftblur radius 12", stackToDSL());
t = parseOk("sub softblur(radius) {\n  layer blur mode gaussian radius $radius\n}\nsoftblur 12\n");
check("sub: positional fill parses", t.ok && t.p.layers[0].subFills.radius.v === 12, JSON.stringify(t.p.errors));
t = parseOk("sub softblur(radius: 12) {\n  layer blur mode gaussian radius $radius\n}\nsoftblur(radius: 13)\n");
check("sub: paren named fill parses", t.ok && t.p.layers[0].subForm === "paren" && t.p.layers[0].subFills.radius.v === 13, JSON.stringify(t.p.errors));
state.layers = t.p.layers; state.definitions = t.p.definitions;
check("sub: paren named fill round-trips", stackToDSL().trim() === "sub softblur(radius: 12) {\n  layer blur mode gaussian radius $radius\n}\nsoftblur(radius: 13)", stackToDSL());
t = parseOk("sub softblur(radius: 12) {\n  layer blur mode gaussian radius $radius\n}\nsoftblur(13)\n");
check("sub: paren positional fill parses", t.ok && t.p.layers[0].subForm === "paren" && t.p.layers[0].subFills.radius.v === 13, JSON.stringify(t.p.errors));
t = parseOk("sub softblur(radius: 12) {\n  layer blur mode gaussian radius $radius\n}\nsoftblur(radius: 13) soft_light 60%\n");
check("sub: bare blend after a paren call parses", t.ok && t.p.layers[0].blend === "soft_light" && Math.abs(t.p.layers[0].opacity - 0.6) < 1e-9 && t.p.layers[0].fadeWord === "", JSON.stringify(t.p.errors));
t = parseOk("sub a {\n  layer invert\n}\nsub b {\n  a\n}\nb\n");
check("sub: nested sub reference parses, depth ok", t.ok && t.p.definitions.length === 2 && t.p.layers[0].subRef === "b", JSON.stringify(t.p.errors));
t = parseOk("sub a {\n  a\n}\na\n");
check("sub: self reference errors", t.p.errors.length >= 1 && /uses itself/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("sub a {\n  a\n}\n");
check("sub: cycle fires even when never used", t.p.errors.length >= 1 && /uses itself/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("sub celshade(edge!) {\n  layer edges mode sobel threshold $edge\n}\ncelshade\n");
check("sub: required unfilled errors", t.p.errors.length >= 1 && /needs a value for edge/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("sub celshade(edge: 30%) {\n  layer edges mode sobel threshold $edge\n}\ncelshade edge 50% extra 1\n");
check("sub: extra values error", t.p.errors.length >= 1 && /takes at most 1 values, got 3/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("sub celshade(edge: 30%) {\n  layer edges mode sobel threshold $edge\n}\ncelshade bogus 50%\n");
check("sub: unknown argument name errors", t.p.errors.length >= 1 && /has no argument called bogus/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("sub a {\n  layer invert\n}\nuse a\n");
check("sub: use of a sub errors", t.p.errors.length >= 1 && /not 'use a'/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("sub a {\n  layer invert\n}\na as grain\n");
check("sub: as on a sub reference errors", t.p.errors.length >= 1 && /can't be named as one layer/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("sub a {\n  layer invert\n}\nsub b {\n  a fade normal 50%\n}\nb\n");
check("sub: inner reference line with a fade parses", t.ok && t.p.definitions[1].template[0].subRef === "a" && Math.abs(t.p.definitions[1].template[0].opacity - 0.5) < 1e-9 && t.p.definitions[1].expanded === 1, JSON.stringify(t.p.errors));
t = parseOk("sub celshade(edge: 30%) {\n  layer edges mode sobel threshold $nope\n}\n");
check("sub: undeclared $ errors", t.p.errors.length >= 1 && /is not an argument of celshade/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("sub celshade(edge: 30%) {\n  layer edges mode sobel threshold $\n}\n");
check("sub: bare $ errors", t.p.errors.length >= 1 && /unexpected token '\$'/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("layer edges mode sobel threshold $edge\n");
check("sub: $ outside a sub errors", t.p.errors.length >= 1 && /only exist inside a sub/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("sub celshade {\n  layer edges mode sobel threshold ?\n}\n");
check("sub: ? in a sub body errors (alias-only)", t.p.errors.length >= 1 && /alias/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("sub celshade(edge: 30%) {\n  layer edges mode sobel threshold $edge\n}\ncelshade ?\n");
check("sub: ? as a use-site value errors", t.p.errors.length >= 1 && /\?/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("block celshade {\n  layer invert\n}\n");
check("block: removal error points at sub", t.p.errors.length >= 1 && /'block' is now 'sub'/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("sub celshade(edge!: 30%) {\n  layer edges threshold $edge\n}\n");
check("sub: required + default is a contradiction", t.p.errors.length >= 1 && /required/.test(t.p.errors.join("; ")) && /default/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("sub a {\n  layer invert\n}\nsub a {\n  layer dither levels 2\n}\n");
check("sub: duplicate name across kinds errors", t.p.errors.length >= 1 && /already defined/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("sub a {\n  layer invert\n}\nsub a {\n  layer dither levels 2\n}\na\n");
check("sub: broken duplicate is not registered — the reference still resolves to the first definition", t.p.errors.length === 1 && t.p.layers.length === 1 && t.p.layers[0].subRef === "a", t.p.errors.join("; "));
t = parseOk("sub a {\n  layer invert\n");
check("sub: unclosed sub errors", t.p.errors.length >= 1 && /missing its closing/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("sub a {\n}\na\n");
check("sub: empty sub errors", t.p.errors.length >= 1 && /has no layers/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("}\n");
check("sub: stray closing brace errors", t.p.errors.length >= 1 && /without a sub to close/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("sub a {\n  layer invert\n}\nlayer scanline bands 3 ->\n");
check("sub: -> is not syntax", t.p.errors.length >= 1 && /unexpected token '->'/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("sub a {\n  sub b {\n    layer invert\n  }\n  b\n}\na\n");
check("sub: nested definition parses (into the one global namespace)", t.ok && t.p.definitions.length === 2 && t.p.definitions[0].name === "b" && t.p.definitions[1].name === "a", JSON.stringify(t.p.errors));
t = parseOk("sub a {\n  layer invert\n}\nlayer scanline bands 12 as grain\ngrain 12\n");
check("sub: layer reference takes no arguments", t.p.errors.length >= 1 && /takes no arguments/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk(CEL + Array.from({ length: 7 }, () => "celshade").join("\n") + "\n");
check("sub: cap counts expanded layers (7 x 3 = 21 > 20)", t.p.errors.length >= 1 && /more than 20/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("sub a {\n  layer invert\n}\na\na\na\n");
check("sub: cap counts a sub reference as its expanded layers", t.ok && t.p.layers.length === 3, JSON.stringify(t.p.errors));
t = parseOk("alias softblur blur mode gaussian radius ?\nsoftblur 12\n");
check("alias: definition + bare reference parses", t.ok && t.p.layers[0].aliasName === "softblur" && t.p.layers[0].aliasForm === "bare" && t.p.layers[0].fx === "blur" && t.p.layers[0].params.radius.v === 12, JSON.stringify(t.p.errors));
check("alias: definition captured", t.p.definitions.length === 1 && t.p.definitions[0].kind === "alias" && t.p.definitions[0].fx === "blur", JSON.stringify(t.p.definitions));
state.layers = t.p.layers; state.definitions = t.p.definitions;
check("alias: bare form round-trips", stackToDSL().trim() === "alias softblur blur mode gaussian radius ?\nsoftblur 12", stackToDSL());
t = parseOk("alias softblur blur mode gaussian radius ?\nlayer softblur radius 12\n");
check("alias: layer form parses (param fills the placeholder)", t.ok && t.p.layers[0].aliasName === "softblur" && t.p.layers[0].aliasForm === "layer" && t.p.layers[0].params.radius.v === 12, JSON.stringify(t.p.errors));
state.layers = t.p.layers; state.definitions = t.p.definitions;
check("alias: layer form round-trips", stackToDSL().trim() === "alias softblur blur mode gaussian radius ?\nlayer softblur radius 12", stackToDSL());
t = parseOk("alias softblur blur mode gaussian radius ?\nsoftblur\n");
check("alias: unfilled hole is valid (optional, omitted)", t.ok && t.p.layers[0].aliasName === "softblur" && !("radius" in t.p.layers[0].params), JSON.stringify(t.p.errors));
t = parseOk("alias softblur blur mode gaussian radius ?\nsoftblur 12 13\n");
check("alias: extra values dropped silently", t.ok && t.p.layers[0].params.radius.v === 12, JSON.stringify(t.p.errors));
t = parseOk("alias softblur blur mode gaussian radius ?\nsoftblur 12 as grain\n");
check("alias: bare form with as parses, names the layer", t.ok && t.p.layers[0].name === "grain", JSON.stringify(t.p.errors));
t = parseOk("alias softblur blur mode gaussian radius _\nsoftblur 12\n");
check("alias: _ is not a placeholder", t.p.errors.length >= 1 && /not a placeholder/.test(t.p.errors.join("; ")), t.p.errors.join(";"));
t = parseOk("layer scanline bands 12 as grain\ngrain fade normal 50%\n");
check("layer ref: bare name with a fade override parses", t.ok && t.p.layers[1].layerRef === "grain" && Math.abs(t.p.layers[1].opacity - 0.5) < 1e-9 && t.p.layers[1].refFx === "scanline", JSON.stringify(t.p.errors));
state.layers = t.p.layers; state.definitions = t.p.definitions;
check("layer ref: round-trips", stackToDSL().trim() === "layer scanline bands 12 as grain\ngrain fade normal 50%", stackToDSL());
t = parseOk("layer scanline bands 12 as grain\ngrain\n");
check("layer ref: bare name without a fade parses", t.ok && t.p.layers[1].layerRef === "grain", JSON.stringify(t.p.errors));
check("classify sub header", roles("sub celshade(edge: 30%) {") === "keyword:sub defname:celshade paren:( argname:edge punct:: value:30% paren:) brace:{", roles("sub celshade(edge: 30%) {"));
check("classify alias header", roles("alias softblur blur mode gaussian radius ?") === "keyword:alias defname:softblur effect:blur param:mode value:gaussian param:radius placeholder:?", roles("alias softblur blur mode gaussian radius ?"));
check("classify closing brace", roles("}") === "brace:}", roles("}"));
check("classify bare sub reference", (() => {
  const p = parseDSL(CEL, 343); state.definitions = p.definitions;
  return roles("celshade blend soft_light 60%");
})() === "ref:celshade keyword:blend blend:soft_light opacity:60%", roles("celshade blend soft_light 60%"));
check("classify $edge in a sub body", (() => {
  const p = parseDSL(CEL, 343); state.definitions = p.definitions;
  return roles("  layer edges mode sobel threshold $edge");
})() === "keyword:layer effect:edges param:mode value:sobel param:threshold argref:$edge", roles("  layer edges mode sobel threshold $edge"));
check("classify alias bare reference with a positional arg", (() => {
  const p = parseDSL("alias softblur blur mode gaussian radius ?\nsoftblur 12\n", 343); state.definitions = p.definitions;
  return roles("softblur 12");
})() === "ref:softblur value:12", roles("softblur 12"));
check("classify alias bare reference with a named arg", (() => {
  const p = parseDSL("alias softblur blur mode gaussian radius ?radius\nsoftblur radius 12\n", 343); state.definitions = p.definitions;
  return roles("softblur radius 12");
})() === "ref:softblur param:radius value:12", roles("softblur radius 12"));
check("classify sub bare reference with a named arg", (() => {
  const p = parseDSL(CEL, 343); state.definitions = p.definitions;
  return roles("celshade edge 50%");
})() === "ref:celshade param:edge value:50%", roles("celshade edge 50%"));
check("describe: sub reference names the sub and its args", (() => {
  const p = parseDSL(CEL, 343); state.definitions = p.definitions;
  const d = docAt("celshade blend soft_light 60%", 4);
  return d && d.label === "sub celshade" && /edge: 30%/.test(d.desc);
})(), "");
check("describe: $edge shows the $ docs", (() => {
  const p = parseDSL(CEL, 343); state.definitions = p.definitions;
  const d = docAt("  layer edges mode sobel threshold $edge", 38);
  return d && /\$/.test(d.label) && /argument/.test(d.desc);
})(), "");
check("describe: ? token shows the placeholder docs", (() => {
  const d = docAt("alias softblur blur mode gaussian radius ?", 42);
  return d && d.label === "?" && /placeholder/.test(d.desc);
})(), "");
check("describe: alias reference names the alias and its effect", (() => {
  const p = parseDSL("alias softblur blur mode gaussian radius ?\nsoftblur 12\n", 343); state.definitions = p.definitions;
  const d = docAt("softblur 12", 4);
  return d && d.label === "alias softblur" && /parametrized blur/.test(d.desc);
})(), "");
check("findAllUses finds a sub def + its bare ref", (() => {
  const p = parseDSL(CEL, 343); state.definitions = p.definitions;
  stubEl.value = CEL;
  findAllUses("celshade");
  return dslErrorText() === "celshade is used on lines 1, 6.";
})(), dslErrorText());
check("mirror sets state.definitions from the text", (() => {
  setStack("layer scanline bands 12\n");
  stubEl.value = CEL;
  mirrorStackFromText();
  return state.definitions.length === 1 && state.definitions[0].name === "celshade" && state.layers.length === 1 && state.layers[0].subRef === "celshade";
})(), "definitions=" + JSON.stringify(state.definitions));
check("mirror keeps definitions verbatim (stackToDSL includes them)", (() => {
  return stackToDSL() === CEL;
})(), stackToDSL());
check("registry keywords now include sub, alias, ?, $, !", REGISTRY.keywords.some((k) => k.name === "sub") && REGISTRY.keywords.some((k) => k.name === "alias") && REGISTRY.keywords.some((k) => k.name === "?") && REGISTRY.keywords.some((k) => k.name === "$") && REGISTRY.keywords.some((k) => k.name === "!") && !REGISTRY.keywords.some((k) => k.name === "block"), REGISTRY.keywords.map((k) => k.name).join(","));
check("dsl_syntax teaches subs + aliases", /sub/.test(REGISTRY.dsl_syntax) && /alias/.test(REGISTRY.dsl_syntax) && /sealed/.test(REGISTRY.dsl_syntax), REGISTRY.dsl_syntax.slice(0, 120));
// 16. preview streaming (Dec 5, 2026) — the multipart/x-mixed-replace
// parser renderNow draws from, driven on canned bodies. the parser is
// pure bytes in / parts out; drawing (createImageBitmap) stays in the
// browser, so the live-API check covers the draw side instead.
const enc16 = new TextEncoder();
function cannedStream(boundary, parts) {
  const chunks = [];
  for (const p of parts) {
    chunks.push(enc16.encode("--" + boundary + "\r\nContent-Type: " + p.type + "\r\nContent-Length: " + p.bytes.length + "\r\n\r\n"));
    chunks.push(p.bytes);
    chunks.push(enc16.encode("\r\n"));
  }
  chunks.push(enc16.encode("--" + boundary + "--\r\n"));
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
function collectParts(body, chunkSizes) {
  const got = [];
  const parser = createMixedReplaceParser("frame-boundary", (part) => got.push(part));
  if (!chunkSizes) { parser.feed(body); return got; }
  let o = 0;
  for (const n of chunkSizes) { parser.feed(body.slice(o, o + n)); o += n; }
  if (o < body.length) parser.feed(body.slice(o));
  return got;
}
const streamParts = [
  { type: "image/jpeg", bytes: new Uint8Array([1, 2, 3]) },
  { type: "image/jpeg", bytes: new Uint8Array([4, 5]) },
  { type: "image/png", bytes: new Uint8Array([6, 7, 8, 9]) },
];
const canned = cannedStream("frame-boundary", streamParts);
function partsMatch(got) {
  return got.length === 3
    && got[0].contentType === "image/jpeg" && got[0].bytes.join(",") === "1,2,3"
    && got[1].contentType === "image/jpeg" && got[1].bytes.join(",") === "4,5"
    && got[2].contentType === "image/png" && got[2].bytes.join(",") === "6,7,8,9";
}
check("stream: canned body parses to 3 frames in order (jpeg, jpeg, final png)",
  partsMatch(collectParts(canned)), JSON.stringify(collectParts(canned).map((p) => p.contentType)));
check("stream: 7-byte chunks parse identically (boundaries split across feeds)",
  partsMatch(collectParts(canned, Array(Math.ceil(canned.length / 7)).fill(7))), "");
check("stream: 1-byte chunks parse identically",
  partsMatch(collectParts(canned, Array(canned.length).fill(1))), "");
check("stream: a feed ending mid-boundary still resolves",
  partsMatch(collectParts(canned, [canned.indexOf(45, 30) + 3])), "");
check("stream: trailing -- end marker yields no phantom part",
  collectParts(canned).length === 3, "");
check("stream: empty stream (just --boundary--) yields no parts",
  collectParts(cannedStream("frame-boundary", [])).length === 0, "");
check("stream: preamble junk before the first boundary is discarded",
  (() => {
    const junk = enc16.encode("preamble\r\n");
    const body = new Uint8Array(junk.length + canned.length);
    body.set(junk, 0); body.set(canned, junk.length);
    return partsMatch(collectParts(body));
  })(), "");
check("stream: boundary reads from the response content-type, quoted or bare",
  mixedReplaceBoundary("multipart/x-mixed-replace; boundary=frame-boundary") === "frame-boundary"
  && mixedReplaceBoundary('multipart/x-mixed-replace; boundary="frame-boundary"') === "frame-boundary"
  && mixedReplaceBoundary("multipart/x-mixed-replace; boundary=frame-boundary; charset=utf-8") === "frame-boundary"
  && mixedReplaceBoundary("image/png") === null, "");
check("stream: renderNow tries /preview/stream first, falls back to buffered /render",
  html.includes('fetch(API_BASE + "/preview/stream"') && html.includes('fetch(API_BASE + "/render"'),
  "");
check("stream: export still uses buffered /render only (no stream on the export path)",
  (html.match(/fetch\(API_BASE \+ "\/preview\/stream"/g) || []).length === 1
  && (html.match(/API_BASE \+ "\/render"/g) || []).length === 2, "");
check("stream: a failed stream degrades to buffered, never to a blank canvas (source)",
  mainJs.includes("if (streamed) {") && mainJs.includes("const res = await fetch(API_BASE + \"/render\""),
  "");
check("stream: the busy notice is untouched by the streaming change",
  html.includes('id="busy"') && html.includes("rendering…"), "");

// 17. deletion-as-text-edit (Dec 5, 2026) — a row deletion deletes
// the row's line from the text, and the mirror rebuilds the panel.
// deleting only the panel model used to let the next mirror
// resurrect the row. drives the stub textarea; deleteLayerRow is
// the handler the ✕ button calls.
function delSetup(text) {
  const p = parseDSL(text, 343);
  if (p.errors.length) throw new Error("fixture won't parse: " + p.errors.join("; "));
  state.layers = p.layers;
  state.definitions = p.definitions;
  state.selectedId = p.layers.length ? p.layers[0].id : null;
  stubEl.value = text;
  return p.layers;
}
let dl = delSetup("layer scanline bands 12\nlayer dither levels 3\n");
deleteLayerRow(dl[0]);
check("delete: plain layer line leaves the text", stubEl.value === "layer dither levels 3\n", JSON.stringify(stubEl.value));
check("delete: plain layer leaves the panel via the mirror", state.layers.length === 1 && state.layers[0].fx === "dither", "layers=" + state.layers.length);
dl = delSetup("layer ascii palette dense cell 10 as grain\nuse grain\n");
deleteLayerRow(dl[1]);
check("delete: use row deletes only the use line", stubEl.value === "layer ascii palette dense cell 10 as grain\n", JSON.stringify(stubEl.value));
check("delete: use row leaves the named layer", state.layers.length === 1 && state.layers[0].name === "grain", "layers=" + state.layers.length);
dl = delSetup("sub celshade(edge: 30%) {\n  layer edges mode sobel threshold $edge\n  layer invert\n}\ncelshade blend soft_light 60%\nlayer scanline bands 12\n");
deleteLayerRow(dl[0]);
check("delete: sub reference deletes only its own line, not the definition",
  stubEl.value === "sub celshade(edge: 30%) {\n  layer edges mode sobel threshold $edge\n  layer invert\n}\nlayer scanline bands 12\n", JSON.stringify(stubEl.value));
check("delete: sub reference leaves the plain layer", state.layers.length === 1 && state.layers[0].fx === "scanline", "layers=" + state.layers.length);
dl = delSetup("alias softblur blur mode gaussian radius ?\nsoftblur 12\n");
deleteLayerRow(dl[0]);
check("delete: bare alias use deletes only the use line, not the definition",
  stubEl.value === "alias softblur blur mode gaussian radius ?\n", JSON.stringify(stubEl.value));
check("delete: bare alias use empties the stack", state.layers.length === 0, "layers=" + state.layers.length);
dl = delSetup("alias softblur blur mode gaussian radius ?\nlayer softblur radius 12\n");
deleteLayerRow(dl[0]);
check("delete: alias layer form deletes only the use line",
  stubEl.value === "alias softblur blur mode gaussian radius ?\n", JSON.stringify(stubEl.value));
dl = delSetup("layer dither levels 3\nlayer dither levels 3\n");
deleteLayerRow(dl[1]);
check("delete: duplicate lines — deleting the second keeps one", stubEl.value === "layer dither levels 3\n" && state.layers.length === 1, JSON.stringify(stubEl.value));
dl = delSetup("layer dither levels 3\nlayer dither levels 3\n");
deleteLayerRow(dl[0]);
check("delete: duplicate lines — deleting the first keeps one", stubEl.value === "layer dither levels 3\n" && state.layers.length === 1, JSON.stringify(stubEl.value));
dl = delSetup("sub celshade(edge: 30%) {\n  layer edges mode sobel threshold $edge\n}\ncelshade blend normal\nlayer edges mode sobel threshold 30%\n");
deleteLayerRow(dl[1]);
check("delete: a sub body line identical to the row survives",
  stubEl.value === "sub celshade(edge: 30%) {\n  layer edges mode sobel threshold $edge\n}\ncelshade blend normal\n", JSON.stringify(stubEl.value));
check("delete: the sub reference survives that deletion", state.layers.length === 1 && !!state.layers[0].subRef, "layers=" + state.layers.length);
dl = delSetup("layer scanline bands 12\nlayer dither levels 3\nlayer moire amp 0.2\n");
state.selectedId = dl[1].id;
deleteLayerRow(dl[1]);
check("delete: selection moves to the neighbour by index",
  state.selectedId === state.layers[1].id && state.layers[1].fx === "moire", "sel=" + state.selectedId);
dl = delSetup("layer scanline bands 12\nlayer dither levels 3\n");
stubEl.value = "layer scanline bands 99\nlayer dither levels 3\n"; // un-applied text edit
deleteLayerRow(dl[0]);
check("delete: a row whose line changed in un-applied text is left alone",
  stubEl.value === "layer scanline bands 99\nlayer dither levels 3\n" && state.layers.length === 2, JSON.stringify(stubEl.value));
// the mirror resets the dirty flag once the text is applied —
// without this, the next slider edit cannot write the text and
// its value is lost at the next mirror (proven by probe, Dec 5).
setStack("layer scanline bands 12\n");
stubEl.value = "layer scanline bands 13\n";
mirrorStackFromText();
check("mirror: the dirty flag resets once the text is applied", dslDirtyValue() === false, String(dslDirtyValue()));
state.layers[0].params.bands.v = 20; state.layers[0].params.bands.raw = null; state.layers[0].params.bands.set = true;
syncDsl();
check("mirror: a slider edit writes the text after a mirror", stubEl.value.trim() === "layer scanline bands 20", JSON.stringify(stubEl.value));

// 19. registry-driven picker (Dec 5, 2026) — the "+ add effect"
// picker renders from the live registry when it is loaded (all 29
// effects, registry descriptions) and falls back to the bundled
// table (21) when the api is unreachable. the bundled table is
// NOT extended with the parity effects. fxSpec is the single
// spec lookup every consumer uses: the registry is the source
// of truth for params and ranges, the bundled table only fills
// display hints (step, unit, label, blurb, auto bounds) — see
// section 20 for the flip and its audit.
const PARITY = ["grayscale", "pixelate", "rotate", "mirror", "lcd", "polygon", "noise", "scan"];
const entries = fxPickerEntries();
check("picker: registry loaded lists all 29 effects", entries.length === 29, "got " + entries.length);
check("picker: all 8 parity effects are listed", PARITY.every((n) => entries.some((e) => e.name === n)), entries.map((e) => e.name).join(","));
check("picker: blurbs are the registry descriptions",
  entries.every((e) => e.blurb === (REGISTRY.effects.find((r) => r.name === e.name) || {}).description), "");
check("picker: names are unique", new Set(entries.map((e) => e.name)).size === entries.length, "");
const { fxPickerEntries: fxPickerEntriesOffline, fxSpec: fxSpecOffline } = factory(PRESETS, null, state, stubEl, docStub, fetchStub);
const offEntries = fxPickerEntriesOffline();
check("picker: registry missing falls back to the bundled 21", offEntries.length === 21, "got " + offEntries.length);
check("picker: fallback has no parity effects", PARITY.every((n) => !offEntries.some((e) => e.name === n)), "");
check("picker: fallback keeps the bundled order", offEntries[0].name === "channel_shift" && offEntries[offEntries.length - 1].name === "invert", offEntries[0].name + ".." + offEntries[offEntries.length - 1].name);
check("picker: fallback blurb is the bundled blurb", offEntries[0].blurb.startsWith("Roll each RGB channel"), offEntries[0].blurb);
check("fxSpec: pixelate converts from the registry", JSON.stringify(fxSpec("pixelate").params) === JSON.stringify([{ k: "size", label: "size", type: "int", def: 8, min: 1, max: 64, step: 1 }]), JSON.stringify(fxSpec("pixelate").params));
check("fxSpec: mirror axis is an enum with registry options", JSON.stringify(fxSpec("mirror").params[0].options) === JSON.stringify(["horizontal", "vertical"]) && fxSpec("mirror").params[0].def === "horizontal", JSON.stringify(fxSpec("mirror").params));
check("fxSpec: grayscale has no params", fxSpec("grayscale").params.length === 0, "");
check("fxSpec: scan converts all three params", fxSpec("scan").params.length === 3 && fxSpec("scan").params[0].min === 8 && fxSpec("scan").params[0].max === 512 && fxSpec("scan").params[2].max === 360, JSON.stringify(fxSpec("scan").params));
check("fxSpec: noise amount keeps its percent flag", fxSpec("noise").params[0].percent === true && fxSpec("noise").params[0].def === 0.2, "");
check("fxSpec: pixel_sort thresh keeps its auto range", JSON.stringify(fxSpec("pixel_sort").params.find((p) => p.k === "thresh").auto) === JSON.stringify([80, 180]), JSON.stringify(fxSpec("pixel_sort").params.find((p) => p.k === "thresh")));
check("fxSpec: bundled table wins — moire angle keeps unit and step", fxSpec("moire").params[2].unit === "deg" && fxSpec("moire").params[2].step === 1, JSON.stringify(fxSpec("moire").params[2]));
check("fxSpec: unknown effect is null", fxSpec("nope") === null, "");
check("fxSpec: offline, a parity effect is null", fxSpecOffline("pixelate") === null, "");
check("fxSpec: offline, a bundled effect still resolves", fxSpecOffline("scanline").params[0].k === "bands", "");
const pixLayer = newLayer("pixelate");
check("newLayer: a parity layer builds from registry defaults", pixLayer.params.size.v === 8 && pixLayer.fx === "pixelate", JSON.stringify(pixLayer.params));
const grayLayer = newLayer("grayscale");
check("newLayer: a param-less parity layer has no params", Object.keys(grayLayer.params).length === 0, "");
let pp = parseDSL("layer pixelate size 12\nlayer grayscale\n", 343);
check("parse: parity layers parse clean", pp.errors.length === 0 && pp.layers.length === 2, pp.errors.join("; "));
state.layers = pp.layers;
check("parse: a parity layer round-trips through the serialiser", layerToLine(pp.layers[0]) === "layer pixelate size 12", layerToLine(pp.layers[0]));
pp = parseDSL("alias softpix pixelate size ?\nsoftpix 24\n", 343);
check("parse: an alias can wrap a parity effect", pp.errors.length === 0 && pp.layers.length === 1, pp.errors.join("; "));
pp = parseDSL("layer softpix size 24\n", 343); // alias not in this file — must fail cleanly, not crash
check("parse: unknown alias still errors, no crash", pp.errors.length === 1, pp.errors.join("; "));
setStack("layer pixelate size 12\n");
stubEl.value = "layer pixelate size 24\n";
mirrorStackFromText();
check("mirror: a parity layer survives the mirror", state.layers.length === 1 && state.layers[0].fx === "pixelate" && state.layers[0].params.size.v === 24, "layers=" + state.layers.length);

// 20. registry-first fxSpec (Dec 5, 2026) — the slider range fix.
// oz hit it live on ascii: the bundled table said cell 4-32, the
// registry says 4-20, the slider let him past 20 and the render
// 400'd. the flip: params and ranges come from the registry, the
// bundled table only fills display hints (step, unit, label,
// blurb, auto bounds). the audit below proves the flip against
// every registry effect, and the fallback factory proves the
// offline path (bundled table, fabricated registry) agrees.
function specParam(name, k) {
  const s = fxSpec(name);
  return s ? s.params.find((p) => p.k === k) : null;
}
function specNames(name) { const s = fxSpec(name); return s ? s.params.map((p) => p.k) : null; }
check("ascii cell slider max is 20 from the registry", (() => { const c = specParam("ascii", "cell"); return c && c.min === 4 && c.max === 20; })());
check("ascii panel offers the registry's full param list", JSON.stringify(specNames("ascii")) === JSON.stringify(["palette", "palette_mode", "second_detector", "detector", "cell", "color", "stochastic", "jitter", "jitter_dist", "rotation", "font_size"]));
check("ghost_ascii cell slider max is 20 from the registry", (() => { const c = specParam("ghost_ascii", "cell"); return c && c.min === 4 && c.max === 20; })());
check("ghost_ascii panel offers the registry's full param list", JSON.stringify(specNames("ghost_ascii")) === JSON.stringify(["palette", "palette_mode", "second_detector", "detector", "cell", "dim", "glyph_opacity", "stochastic", "jitter", "jitter_dist", "rotation", "font_size"]));
check("channel_smear channel is int 0-2, no auto option", (() => { const c = specParam("channel_smear", "channel"); return c && c.type === "int" && c.min === 0 && c.max === 2 && !c.options && JSON.stringify(c.auto) === "[0,2]" && c.autoInt === true; })());
check("moire angle is 0-360 degrees (registry radians converted)", (() => { const a = specParam("moire", "angle"); return a && a.unit === "deg" && a.min === 0 && Math.abs(a.max - 6.28 * 180 / Math.PI) < 1e-9; })());
check("uncapped params get a slider display cap, not a value cap", (() => {
  const b = specParam("block_displace", "blocks");
  const r = specParam("blur", "radius");
  const j = specParam("ascii", "jitter");
  const rot = specParam("ascii", "rotation");
  return b && b.max === Infinity && b.sliderMax === 100 && r && r.max === Infinity && r.sliderMax === 100 && j && j.max === Infinity && j.sliderMax === 10 && rot && rot.max === Infinity && rot.sliderMax === 360;
})());
check("ascii and ghost_ascii offer palette random", (() => {
  const a = specParam("ascii", "palette"), g = specParam("ghost_ascii", "palette");
  return a && a.options.indexOf("random") >= 0 && g && g.options.indexOf("random") >= 0;
})());
// precedence: the registry wins over the bundled table even when
// they disagree — mutate the registry and the spec follows it.
const regAscii = REGISTRY.effects.find((e) => e.name === "ascii");
const savedCellRange = regAscii.params.find((p) => p.name === "cell").range;
regAscii.params.find((p) => p.name === "cell").range = "4 to 99";
const mutatedMax = specParam("ascii", "cell").max;
regAscii.params.find((p) => p.name === "cell").range = savedCellRange;
check("fxSpec follows the registry, not the bundled table", mutatedMax === 99 && specParam("ascii", "cell").max === 20);
// audit: every registry effect's params come through fxSpec with
// the registry's names, ranges, defaults, options and percent.
let auditFail = [];
for (const eff of REGISTRY.effects) {
  const spec = fxSpec(eff.name);
  if (!spec) { auditFail.push(eff.name + ": no spec"); continue; }
  const regNames = (eff.params || []).map((p) => p.name);
  const gotNames = spec.params.map((p) => p.k);
  if (JSON.stringify(regNames) !== JSON.stringify(gotNames)) { auditFail.push(eff.name + ": param names " + JSON.stringify(gotNames) + " != " + JSON.stringify(regNames)); continue; }
  for (const p of eff.params || []) {
    const sp = spec.params.find((q) => q.k === p.name);
    if (!sp) { auditFail.push(eff.name + "." + p.name + ": missing"); continue; }
    const r = parseRange(p.range);
    if (r) {
      const deg = sp.unit === "deg";
      const expMin = deg ? r[0] * 180 / Math.PI : r[0];
      const expMax = deg ? r[1] * 180 / Math.PI : r[1];
      const close = (a, b) => (a === b) || (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 1e-9);
      if (!close(sp.min, expMin) || !close(sp.max, expMax)) auditFail.push(eff.name + "." + p.name + ": range [" + sp.min + "," + sp.max + "] != [" + expMin + "," + expMax + "]");
    }
    if (typeof p.default === "number" || typeof p.default === "boolean") {
      if (sp.def !== p.default) auditFail.push(eff.name + "." + p.name + ": def " + sp.def + " != " + p.default);
    } else if (typeof p.default === "string") {
      if (Array.isArray(p.values) && p.values.indexOf(p.default) >= 0) {
        if (sp.def !== p.default) auditFail.push(eff.name + "." + p.name + ": def " + sp.def + " != " + p.default);
      } else if (sp.def !== null) {
        auditFail.push(eff.name + "." + p.name + ": def " + sp.def + " should be null for '" + p.default + "'");
      }
      const rr = p.default.match(/random\s+(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)/);
      if (rr) {
        const lo = parseFloat(rr[1]), hi = parseFloat(rr[2]);
        const got = sp.auto || sp.autoFrac;
        if (!got || got[0] !== lo || got[1] !== hi) auditFail.push(eff.name + "." + p.name + ": auto " + JSON.stringify(got) + " != [" + lo + "," + hi + "]");
      }
    }
    if (Array.isArray(p.values)) {
      const exp = (p.name === "palette" && p.values.indexOf("random") < 0) ? p.values.concat(["random"]) : p.values;
      if (JSON.stringify(sp.options) !== JSON.stringify(exp)) auditFail.push(eff.name + "." + p.name + ": options " + JSON.stringify(sp.options) + " != " + JSON.stringify(exp));
    }
    if (p.percent && !sp.percent) auditFail.push(eff.name + "." + p.name + ": percent missing");
    if (!p.percent && sp.percent) auditFail.push(eff.name + "." + p.name + ": percent should not be set");
  }
}
check("fxSpec audit: every registry param matches the registry", auditFail.length === 0, auditFail.slice(0, 5).join("; "));
// the offline fallback (bundled table, fabricated registry) agrees
// with the live registry on the disagreements the flip fixed.
check("fallback: ascii cell max is 20", (() => { const c = fb.fxSpec("ascii").params.find((p) => p.k === "cell"); return c && c.min === 4 && c.max === 20; })());
check("fallback: block_displace blocks uncapped with slider cap 100", (() => { const b = fb.fxSpec("block_displace").params.find((p) => p.k === "blocks"); return b && b.max === Infinity && b.sliderMax === 100; })());
check("fallback: moire angle is 0-360 degrees", (() => { const a = fb.fxSpec("moire").params.find((p) => p.k === "angle"); return a && a.unit === "deg" && a.min === 0 && Math.abs(a.max - 360) < 1e-9; })());
check("fallback: channel_smear channel is int 0-2", (() => { const c = fb.fxSpec("channel_smear").params.find((p) => p.k === "channel"); return c && c.type === "int" && c.min === 0 && c.max === 2 && !c.options; })());

// 21. validity count (Dec 5, 2026) — the picker-add undercount.
// adding parameter-less pixelate left the validity line reading
// "2 layers" for a 3-line stack: the picker path writes the text
// through syncDsl, and only a keystroke (onDslInput) scheduled
// validation. syncDsl schedules it now, so the count refreshes
// with the stack edit.
setStack("layer scanline bands 12\nlayer block_displace blocks 8\n");
stubEl.value = "layer scanline bands 12\nlayer block_displace blocks 8\n";
const vBefore = validateCalls();
state.layers = parseDSL("layer scanline bands 12\nlayer block_displace blocks 8\nlayer pixelate\n", 343).layers;
syncDsl();
check("syncDsl schedules validation after a stack edit", validateCalls() === vBefore + 1 && stubEl.value.indexOf("layer pixelate") >= 0, "calls=" + validateCalls() + " before=" + vBefore);
const vBefore2 = validateCalls();
syncDsl(); syncDsl(); syncDsl();
check("each stack edit schedules its own validation check", validateCalls() === vBefore2 + 3, "calls=" + validateCalls() + " before=" + vBefore2);

// 22. filter-name arg dropdown (Dec 5, 2026) — when the caret is
// on/after a filter name, the guide strip shows that filter's
// arguments (name + type + default + range, from the registry)
// collapsed behind an expander, mirroring the blend list; a click
// inserts the argument's name at the caret.
const blurDesc = docAt("layer blur radius 8", "layer blur radius 8".indexOf("blur") + 1);
check("effect caret returns the filter's arg list", !!blurDesc && blurDesc.listKind === "args" && JSON.stringify(blurDesc.list.map((a) => a.name)) === JSON.stringify(["mode", "radius", "angle"]), JSON.stringify(blurDesc && blurDesc.list));
check("arg items carry type + default + range", !!blurDesc && /enum, one of gaussian, box, motion, radial, default gaussian/.test(blurDesc.list[0].desc) && /float, default 8, range 0 and up/.test(blurDesc.list[1].desc) && /range 0 to 360/.test(blurDesc.list[2].desc), JSON.stringify(blurDesc && blurDesc.list));
check("arg list starts collapsed behind an expander", (() => { const h = docStripHtml(blurDesc, false, false); return h.includes("all 3 args") && h.includes('aria-expanded="false"') && !h.includes('<ul class="doc-args">'); })());
check("open arg expander lists every arg with its name", (() => { const h = docStripHtml(blurDesc, false, true); return h.includes('<ul class="doc-args">') && ["mode", "radius", "angle"].every((n) => h.includes('data-param="' + n + '"')); })());
check("a parameter-less effect has no arg list", (() => { const dd = docAt("layer invert", "layer invert".indexOf("invert") + 1); return !!dd && dd.listKind === "args" && dd.list.length === 0; })());
check("arg expander state is a module variable, toggled by a delegated listener",
  html.includes("let docArgsOpen = false") && html.includes("docArgsOpen = !docArgsOpen")
  && html.includes(".doc-args-toggle") && html.includes(".doc-arg"), "");
stubEl.value = "layer blur ";
stubEl.selectionStart = stubEl.selectionEnd = "layer blur ".length;
docStub.calls.length = 0;
insertArgAtCaret("radius");
check("click-to-insert inserts the param name at the caret", stubEl.value === "layer blur radius " && stubEl.selectionStart === "layer blur radius ".length, JSON.stringify(stubEl.value) + " caret=" + stubEl.selectionStart);
check("click-to-insert goes through execCommand (undoable)", docStub.calls.length === 1 && docStub.calls[0][0] === "insertText" && docStub.calls[0][2] === "radius ", JSON.stringify(docStub.calls));

// 23. undoable autocomplete + anchor dismissal (Dec 5, 2026).
// (a) accepting a completion goes through the editing engine, so
// ctrl+z undoes it — a direct value splice creates no undo entry.
// (b) the dropdown only lives while the caret stays inside the
// token it opened for — oz's threshold repro.
function openCompletionAtCaret() {
  const slot = slotItems();
  setCompState({ items: slot.items, sel: 0, replaceStart: slot.replaceStart, replaceEnd: slot.replaceEnd });
  return slot;
}
stubEl.value = "layer scanline bands 1";
stubEl.selectionStart = stubEl.selectionEnd = stubEl.value.length;
let slot = openCompletionAtCaret();
const valueItem = slot.items.find((i) => i.text === "12 ");
check("completion opens for the partial value", !!valueItem && slot.partial === "1" && slot.replaceStart === stubEl.value.length - 1, JSON.stringify(slot));
docStub.calls.length = 0;
acceptCompletion(valueItem);
check("accept splices the completion in", stubEl.value === "layer scanline bands 12 " && stubEl.selectionStart === stubEl.value.length, JSON.stringify(stubEl.value));
check("accept goes through execCommand (undoable)", docStub.calls.length === 1 && docStub.calls[0][0] === "insertText" && docStub.calls[0][2] === "12 ", JSON.stringify(docStub.calls));
check("accept clears the dropdown state", compStateValue() === null, "");
// the fallback: no editing engine, a direct splice instead.
const noDoc = factory(PRESETS, REGISTRY, state, stubEl, undefined, fetchStub, windowStub);
stubEl.value = "layer scanline bands 1";
stubEl.selectionStart = stubEl.selectionEnd = stubEl.value.length;
const slot2 = noDoc.slotItems();
noDoc.setCompState({ items: slot2.items, sel: 0, replaceStart: slot2.replaceStart, replaceEnd: slot2.replaceEnd });
noDoc.acceptCompletion(slot2.items.find((i) => i.text === "12 "));
check("accept falls back to a direct splice without execCommand", stubEl.value === "layer scanline bands 12 ", JSON.stringify(stubEl.value));
// oz's repro: text has "threshold 1"; arrow inside "threshold",
// delete "e", retype "e", arrow outside "threshold" — the
// dropdown must keep completing while the caret is inside the
// token and dismiss the moment it leaves it.
stubEl.value = "layer edges threshold 1";
stubEl.selectionStart = stubEl.selectionEnd = 16; // inside "threshold"
slot = openCompletionAtCaret();
check("dropdown stays while the caret is inside the token", completionAnchorValid() === true, JSON.stringify(slot));
stubEl.value = "layer edges thrshold 1"; // delete the "e"
stubEl.selectionStart = stubEl.selectionEnd = 15;
slot = openCompletionAtCaret(); // the input event refreshes the anchor
check("delete inside the token keeps the dropdown", completionAnchorValid() === true, JSON.stringify(slot));
stubEl.value = "layer edges threshold 1"; // retype the "e"
stubEl.selectionStart = stubEl.selectionEnd = 16;
slot = openCompletionAtCaret();
check("retype inside the token keeps the dropdown", completionAnchorValid() === true, JSON.stringify(slot));
stubEl.selectionStart = stubEl.selectionEnd = 22; // past the space after the token
check("arrowing out of the token dismisses the dropdown", completionAnchorValid() === false, "");
stubEl.selectionStart = stubEl.selectionEnd = 11; // the space before the token
check("arrowing before the token dismisses the dropdown", completionAnchorValid() === false, "");
stubEl.selectionStart = stubEl.selectionEnd = 23; // after the next token "1"
check("arrowing into the next token dismisses the dropdown", completionAnchorValid() === false, "");
stubEl.selectionStart = stubEl.selectionEnd = 12; // the token's start boundary
check("caret at the token's start boundary is still inside it", completionAnchorValid() === true, "");
stubEl.selectionStart = 12; stubEl.selectionEnd = 16; // a selection, not a caret
check("a selection dismisses the dropdown", completionAnchorValid() === false, "");
// Enter after arrowing out must not accept: the anchor is invalid,
// so the keydown guard hides the dropdown and Enter inserts a
// plain newline instead of the completion.
stubEl.selectionStart = stubEl.selectionEnd = 22;
check("Enter after arrowing out does not accept (anchor invalid)", completionAnchorValid() === false, "");

// 24. the stuck "rendering…" pill (Dec 5, 2026) — the pill must
// clear on every exit path, and a stalled connection cannot hold
// it up forever (60s client timeout, matching the server's).
// the server side is ruled out: the sidecar reports 637 renders
// / 0 failed and 320 previews / 0 failed, so this is the
// frontend notice not clearing.
function renderSetup(layers) {
  state.layers = layers || parseDSL("layer ascii cell 10\n", 343).layers;
  state.srcBlob = new Blob([new Uint8Array([1, 2, 3])]);
  state.previewBlob = new Blob([new Uint8Array([1, 2, 3])]);
  state.srcPreview = { width: 800, height: 533 };
  state.resultBitmap = { width: 800, height: 533, close(){} }; // the last good render
  readoutEl.textContent = "";
  toastCalls().length = 0; drawCalls().length = 0;
}
function streamResponse(parts, boundary) {
  const chunks = [];
  for (const [ct, bytes] of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Type: ${ct}\r\n\r\n`));
    chunks.push(Buffer.from(bytes));
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  const body = Buffer.concat(chunks);
  return {
    ok: true,
    headers: { get: (n) => n.toLowerCase() === "content-type" ? `multipart/x-mixed-replace; boundary=${boundary}` : null },
    body: { getReader() { let sent = false; return { async read() { if (sent) return { done: true, value: undefined }; sent = true; return { done: false, value: new Uint8Array(body) }; }, cancel(){} }; } },
  };
}
function errorResponse(status, detail, errors) {
  return { ok: false, status, json: async () => ({ detail, errors: errors || [] }) };
}
function imageResponse() {
  return { ok: true, headers: { get: () => "image/png" }, blob: async () => new Blob([new Uint8Array([1])]) };
}
// a stream that ends with no final part falls back to buffered
// /render; when that 400s too, the pill clears and the error
// shows, and the intermediate frame still drew on the way.
renderSetup();
fetchImpl = async (url, opts) => {
  if (url.endsWith("/preview/stream")) return streamResponse([["image/jpeg", [0xff, 0xd8]]], "b1");
  return errorResponse(400, "invalid dsl", ["dsl:1:18: ascii cell is 32, outside its range 4 to 20"]);
};
await renderNow();
check("stream with no final part: pill clears", busyOn() === false, "");
check("stream with no final part: error surfaces", /render failed/.test(readoutEl.textContent), readoutEl.textContent);
check("stream with no final part: the intermediate frame still drew", drawCalls().length === 1, "draws=" + drawCalls().length);
// the exact case oz hit: layer ascii cell 32 — the stream 400s
// and the buffered fallback 400s. the pill must clear, the error
// must surface, and the image must stay at the last good render
// (the slider wrote the out-of-range value straight into the
// stack, bypassing the parser — which is why the stack, not the
// text, carries it).
const badLayer = newLayer("ascii");
badLayer.params.cell.v = 32; badLayer.params.cell.set = true;
renderSetup([badLayer]);
let seenDsl = null;
fetchImpl = async (url, opts) => {
  if (url.endsWith("/preview/stream")) { seenDsl = opts.body.get("dsl"); return errorResponse(400, "invalid dsl", ["dsl:1:18: ascii cell is 32, outside its range 4 to 20"]); }
  return errorResponse(400, "invalid dsl", ["dsl:1:18: ascii cell is 32, outside its range 4 to 20"]);
};
const beforeBitmap = state.resultBitmap;
await renderNow();
check("cell 32: stream 400s and fallback 400s with the exact dsl", seenDsl && seenDsl.trim() === "layer ascii cell 32", seenDsl);
check("cell 32: pill clears on failure", busyOn() === false, "");
check("cell 32: error surfaces", /render failed — invalid dsl/.test(readoutEl.textContent), readoutEl.textContent);
check("cell 32: image stays at the last good render", drawCalls().length === 0 && state.resultBitmap === beforeBitmap, "draws=" + drawCalls().length);
// a stale render (superseded by a newer one) must not hold the
// pill: the newer render aborts it, and the current render clears
// the pill when it finishes.
renderSetup();
let streamCalls = 0;
fetchImpl = (url, opts) => {
  if (url.endsWith("/preview/stream")) {
    streamCalls++;
    if (streamCalls === 1) {
      // the first render stalls — the second render aborts it
      return new Promise((_, reject) => { opts.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))); });
    }
    // the second render: slow enough for the pill to show, then done
    return new Promise((resolve) => setTimeout(() => resolve(imageResponse()), 200));
  }
  return imageResponse();
};
const rp1 = renderNow();
const rp2 = renderNow();
await Promise.all([rp1, rp2]);
check("stale render cancelled: pill clears", busyOn() === false, "");
check("stale render cancelled: current render completes", /via api/.test(readoutEl.textContent) && drawCalls().length >= 1, readoutEl.textContent);
// a fetch that throws (api unreachable) clears the pill and
// reports it, with no retry.
renderSetup();
fetchImpl = async () => { throw new Error("network down"); };
await renderNow();
check("fetch throwing: pill clears", busyOn() === false, "");
check("fetch throwing: error surfaces, no retry", /could not reach the api/.test(readoutEl.textContent) && toastCalls().length === 1, readoutEl.textContent + " toasts=" + toastCalls().length);
// a stalled connection cannot hold the pill forever: the client
// timeout aborts it (shortened here so the test runs; the pill
// shows at 120ms and the abort lands at 200ms).
renderSetup();
setRenderTimeout(200);
// a real fetch rejects immediately when its signal is already
// aborted — the stub must too, or the buffered fallback after the
// stream's abort would never settle.
function abortableNever(signal) {
  return new Promise((_, reject) => {
    if (signal.aborted) { reject(new DOMException("aborted", "AbortError")); return; }
    signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  });
}
fetchImpl = (url, opts) => abortableNever(opts.signal);
await renderNow();
check("stalled fetch: pill clears after the timeout", busyOn() === false, "");
check("stalled fetch: timeout surfaces", /timed out/.test(readoutEl.textContent), readoutEl.textContent);
setRenderTimeout(60000);

// 24b. render session token (Dec 5, 2026, spec: render-session-token
// §1, §6 step 5) — the tab mints one 18-digit session id on load
// and sends it as X-Giggle-Session on both render fetches, so the
// sidecar can abandon this tab's stale renders. a reload mints a
// fresh one: the mint runs once per page load and never repeats.
const mintedA = mintRenderSessionId();
const mintedB = mintRenderSessionId();
check("session token: 18 digits, leading digit non-zero",
  /^\d{18}$/.test(mintedA) && mintedA[0] !== "0", mintedA);
check("session token: a fresh mint differs (reload is a new session)",
  mintedB !== mintedA, mintedA + " vs " + mintedB);
check("session token: the tab's id is the minted shape",
  /^\d{18}$/.test(renderSessionId()) && renderSessionId()[0] !== "0",
  renderSessionId());
// the header rides on both fetches, same value: the stream returns
// no final part, so renderNow falls back to buffered /render and
// both calls are observed.
renderSetup();
const seenSessions = [];
fetchImpl = async (url, opts) => {
  seenSessions.push([url, opts.headers && opts.headers["X-Giggle-Session"]]);
  if (url.endsWith("/preview/stream")) return streamResponse([["image/jpeg", [0xff, 0xd8]]], "b1");
  return imageResponse();
};
await renderNow();
const streamSession = (seenSessions.find(([u]) => u.endsWith("/preview/stream")) || [])[1];
const renderSession = (seenSessions.find(([u]) => u.endsWith("/render")) || [])[1];
check("session token: /preview/stream sends X-Giggle-Session",
  typeof streamSession === "string" && /^\d{18}$/.test(streamSession), String(streamSession));
check("session token: /render fallback sends the same X-Giggle-Session",
  renderSession === streamSession, String(renderSession) + " vs " + String(streamSession));
check("session token: the sent value is this tab's id",
  streamSession === renderSessionId(), String(streamSession) + " vs " + renderSessionId());

// 25. debounce render submissions (Dec 5, 2026) — tick-by-tick
// must not resubmit a job per tick. the old 90ms trailing
// debounce only coalesced rapid-fire events; arrow keys, spinner
// clicks and slider steps each land more than 90ms apart, so
// each fired its own render. the new shape is 250ms trailing
// with a 600ms max wait: a burst coalesces into one render after
// a pause, continuous ticking still produces a periodic render,
// and a single discrete edit still renders promptly. this uses
// its own small factory (a counting renderNow stub) so the real
// render never runs here — the main factory keeps its no-op
// scheduleRender stub because mirrorStackFromText calls it.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const debounceFactory = new Function(
  extractLine(mainJs, /let renderTimer = /) + "\n" +
  extractLine(mainJs, /const RENDER_DEBOUNCE_MS = /) + "\n" +
  extractFn(mainJs, "scheduleRender") + "\n" +
  "let renderCalls = 0;\nfunction renderNow(){ renderCalls++; }\n" +
  "return { scheduleRender, renderCalls: () => renderCalls };");
const { scheduleRender: scheduleDebounced, renderCalls } = debounceFactory();
// a burst of rapid ticks produces one render after a pause
for (let i = 0; i < 10; i++) scheduleDebounced();
check("burst of 10 rapid ticks: no render before the pause ends", renderCalls() === 0, "calls=" + renderCalls());
await sleep(400);
check("burst of 10 rapid ticks: exactly one render after the pause", renderCalls() === 1, "calls=" + renderCalls());
// a single discrete edit still renders promptly (250ms after it)
const beforeSingle = renderCalls();
scheduleDebounced();
await sleep(100);
check("single edit: no render inside the debounce window", renderCalls() === beforeSingle, "calls=" + renderCalls());
await sleep(300);
check("single edit: one render after the window", renderCalls() === beforeSingle + 1, "calls=" + renderCalls());
// continuous ticking at ~100ms intervals: the max wait fires a
// periodic render, far fewer than one per tick
const beforeTicks = renderCalls();
let tickCount = 0;
const ticker = setInterval(() => { tickCount++; scheduleDebounced(); }, 100);
await sleep(1500);
clearInterval(ticker);
await sleep(400);
const tickRenders = renderCalls() - beforeTicks;
check("continuous ticks: periodic renders, far fewer than the tick count", tickRenders >= 2 && tickRenders <= 4 && tickRenders < tickCount, "ticks=" + tickCount + " renders=" + tickRenders);

// 26. arg click-to-insert spacing + unset no-default params (Dec 5, 2026).
// (a) the caret can sit directly after the effect name with no
// trailing space — clicking "radius" inserted "radius " there and
// glued it to the name ("layer blurradius", unknown effect).
stubEl.value = "layer blur";
stubEl.selectionStart = stubEl.selectionEnd = stubEl.value.length;
docStub.calls.length = 0;
insertArgAtCaret("radius");
check("click-to-insert after an effect name keeps a separating space", stubEl.value === "layer blur radius " && stubEl.selectionStart === "layer blur radius ".length, JSON.stringify(stubEl.value) + " caret=" + stubEl.selectionStart);
check("click-to-insert with no preceding space inserts a leading space", docStub.calls.length === 1 && docStub.calls[0][0] === "insertText" && docStub.calls[0][2] === " radius ", JSON.stringify(docStub.calls));
stubEl.value = "layer blur";
stubEl.selectionStart = stubEl.selectionEnd = stubEl.value.length;
noDoc.insertArgAtCaret("radius");
check("click-to-insert fallback also keeps the separating space", stubEl.value === "layer blur radius ", JSON.stringify(stubEl.value));
// (b) font_size: registry range 4-64, default None — the panel
// showed the slider at 34 (a range input's midpoint fallback
// for a null value) and the number box at 0 (Math.round(null)),
// out of range. an unset no-default param must display no
// value in either control, and a slider move must write a real
// value into the DSL.
const fsSp = fxSpec("ascii").params.find((p) => p.k === "font_size");
check("font_size has no concrete default, range 4-64", !!fsSp && fsSp.def === null && fsSp.min === 4 && fsSp.max === 64 && fsSp.type === "int", JSON.stringify(fsSp));
check("ghost_ascii font_size is the same unset case", (() => { const g = fxSpec("ghost_ascii").params.find((p) => p.k === "font_size"); return !!g && g.def === null && g.min === 4 && g.max === 64; })(), "");
const fsLayer = newLayer("ascii");
check("a fresh ascii layer leaves font_size unset", fsLayer.params.font_size.v === null, JSON.stringify(fsLayer.params.font_size));
check("unset no-default param displays no value", paramDisplayValue(fsSp, fsLayer.params.font_size) === null, "");
check("set param displays its value", paramDisplayValue(fsSp, { v: 20 }) === 20, "");
check("unset param with a default displays the default", paramDisplayValue(fxSpec("ascii").params.find((p) => p.k === "cell"), { v: null }) === 10, "");
check("slider raw value parses to a valid number", paramValueFromRaw(fsSp, "34") === 34, "");
check("slider raw value clamps to the range", paramValueFromRaw(fsSp, "100") === 64 && paramValueFromRaw(fsSp, "1") === 4, "");
check("slider raw value rounds for ints", paramValueFromRaw(fsSp, "20.6") === 21, "");
check("slider raw value rejects non-numbers", paramValueFromRaw(fsSp, "abc") === null, "");
check("unset font_size is omitted from the DSL", layerToLine(fsLayer) === "layer ascii", JSON.stringify(layerToLine(fsLayer)));
fsLayer.params.font_size.v = 20; fsLayer.params.font_size.set = true;
check("set font_size is written to the DSL", layerToLine(fsLayer) === "layer ascii font_size 20", JSON.stringify(layerToLine(fsLayer)));
check("panel controls read the display value, not null", html.includes("paramDisplayValue(sp, st)") && html.includes("paramValueFromRaw(sp, raw)"), "");
const siteCss = readFileSync(join(HERE, "assets", "site.css"), "utf8");
check("unset slider reads as inactive", siteCss.includes('.param.unset input[type="range"]'), "");

// 27. blank line poisons dslDirty + arg click inserts a value (Dec 5, 2026).
// the browser check of 27e65e5 typed a new line after the preset's
// trailing newline, leaving a blank line in the text — and from then
// on every panel write (slider, number box, auto chip, picker add)
// was silently dropped: canonDsl kept the blank line, the stack
// never has one, so dslDirty stayed true forever, syncDsl never
// wrote, and the next mirror discarded the panel change. the
// picker add is the same root cause, not a 27e65e5 regression —
// 27e65e5 never touched the picker or syncDsl, and the earlier
// browser runs (no blank line in the text) added layers fine.
// these tests drive the real panel controls against the stub DOM
// and assert on the DSL text — the §26 serialiser-only checks
// passed last time while live failed, so they are not proof here.
const BLANK_TEXT = "layer channel_shift amount 0.01..0.05 fade screen 0.8\nlayer scanline bands 8..24 fade normal\nlayer block_displace blocks 3..6 fade hard_light 0.35\n\nlayer blur radius 8\nlayer ascii\n";
check("canonDsl ignores blank lines", canonDsl(BLANK_TEXT) === canonDsl("layer channel_shift amount 0.01..0.05 fade screen 0.8\nlayer scanline bands 8..24 fade normal\nlayer block_displace blocks 3..6 fade hard_light 0.35\nlayer blur radius 8\nlayer ascii"), "");
check("canonDsl still fires on a real un-applied edit", canonDsl("layer scanline bands 12\nlayer dither levels 3\n") !== canonDsl("layer scanline bands 12\n"), "");
const blankParsed = parseDSL(BLANK_TEXT, 343);
check("blank line parses clean", blankParsed.errors.length === 0 && blankParsed.layers.length === 5, JSON.stringify(blankParsed.errors));
state.layers = parseDSL(PRESETS.vhs_ghost, 343).layers; state.definitions = [];
stubEl.value = BLANK_TEXT;
mirrorStackFromText();
check("mirror with a blank line in the text rebuilds the stack", state.layers.length === 5, "layers=" + state.layers.length);
check("dslDirty clears after a mirror with a blank line in the text", dslDirtyValue() === false, "dslDirty=" + dslDirtyValue());
// (a) slider drag on a fresh ascii layer, blank line in the text.
let asciiLayer = state.layers.find((l) => l.fx === "ascii");
const fsSp27 = fxSpec("ascii").params.find((p) => p.k === "font_size");
let wrap27 = buildParamControl(asciiLayer, fsSp27);
let slider27 = descendants(wrap27).find((e) => e.type === "range");
slider27.value = "22";
slider27.fire("pointerdown");
slider27.fire("input");
slider27.fire("pointerup");
check("slider drag writes font_size into the DSL text", stubEl.value.includes("layer ascii font_size 22"), JSON.stringify(stubEl.value));
mirrorStackFromText();
check("slider-written font_size survives the mirror", state.layers.find((l) => l.fx === "ascii").params.font_size.v === 22, JSON.stringify(state.layers.find((l) => l.fx === "ascii").params.font_size));
// the mirror rebuilds the stack, and live renderLayers rebuilds
// the panel with it — so the harness rebuilds the control too,
// the way the live page does, instead of driving a stale one.
asciiLayer = state.layers.find((l) => l.fx === "ascii");
wrap27 = buildParamControl(asciiLayer, fsSp27);
const num27 = descendants(wrap27).find((e) => e.type === "number");
num27.value = "30";
num27.fire("change");
check("number-box entry writes font_size into the DSL text", stubEl.value.includes("layer ascii font_size 30"), JSON.stringify(stubEl.value));
asciiLayer = state.layers.find((l) => l.fx === "ascii");
wrap27 = buildParamControl(asciiLayer, fsSp27);
const chip27 = descendants(wrap27).find((e) => e.className === "auto-chip");
check("set-value font_size shows a set-auto chip", !!chip27 && chip27.textContent === "set auto", chip27 ? chip27.textContent : "no chip");
chip27.fire("click");
check("set-auto click removes font_size from the DSL text", !stubEl.value.includes("font_size"), JSON.stringify(stubEl.value));
check("set-auto click leaves font_size unset in the stack", state.layers.find((l) => l.fx === "ascii").params.font_size.v === null, "");
// (b) "+ add effect" with the blank line in the text — the
// browser's exact item-2 setup: 4 layers, blank line, add ascii.
const PICKER_TEXT = "layer channel_shift amount 0.01..0.05 fade screen 0.8\nlayer scanline bands 8..24 fade normal\nlayer block_displace blocks 3..6 fade hard_light 0.35\n\nlayer blur radius 8\n";
state.layers = parseDSL(PICKER_TEXT, 343).layers; state.definitions = [];
stubEl.value = PICKER_TEXT;
mirrorStackFromText();
check("dslDirty clears on the picker setup text", dslDirtyValue() === false, "dslDirty=" + dslDirtyValue());
const grid27 = docStub.getElementById("fxGrid");
const picker27 = docStub.getElementById("fxPicker");
picker27.classList.add("on");
buildFxPicker();
const asciiTile27 = grid27.children.find((b) => b.children.some((c) => c.textContent === "ascii"));
check("picker lists ascii", !!asciiTile27, "tiles=" + grid27.children.length);
asciiTile27.fire("click");
check("picker add writes the layer into the DSL text with a blank line present", stubEl.value.includes("layer ascii") && state.layers.length === 5, JSON.stringify(stubEl.value));
check("picker closes after adding", !picker27.classList.contains("on"), "");
check("picker resets the add button label", docStub.getElementById("btnAddFx").textContent === "+ add effect", JSON.stringify(docStub.getElementById("btnAddFx").textContent));
// (c) arg-dropdown click inserts name + value, value selected.
stubEl.value = "layer blur";
stubEl.selectionStart = stubEl.selectionEnd = stubEl.value.length;
insertArgAtCaret("radius", "blur");
check("arg click inserts the param with its default value", stubEl.value === "layer blur radius 8", JSON.stringify(stubEl.value));
check("arg click selects the inserted value", stubEl.value.slice(stubEl.selectionStart, stubEl.selectionEnd) === "8" && stubEl.selectionStart === "layer blur radius ".length, "sel=" + stubEl.selectionStart + "-" + stubEl.selectionEnd);
const argParsed = parseDSL(stubEl.value, 343);
check("arg-clicked line validates", argParsed.errors.length === 0 && argParsed.layers.length === 1, JSON.stringify(argParsed.errors));
stubEl.value = "layer blur";
stubEl.selectionStart = stubEl.selectionEnd = stubEl.value.length;
noDoc.insertArgAtCaret("radius", "blur");
check("arg click fallback also inserts name + value, value selected", stubEl.value === "layer blur radius 8" && stubEl.value.slice(stubEl.selectionStart, stubEl.selectionEnd) === "8", JSON.stringify(stubEl.value) + " sel=" + stubEl.selectionStart + "-" + stubEl.selectionEnd);
stubEl.value = "layer ascii";
stubEl.selectionStart = stubEl.selectionEnd = stubEl.value.length;
insertArgAtCaret("palette", "ascii");
check("arg click on a no-default param inserts the name alone", stubEl.value === "layer ascii palette ", JSON.stringify(stubEl.value));
stubEl.value = "layer blur";
stubEl.selectionStart = stubEl.selectionEnd = stubEl.value.length;
const strip27 = docStripHtml(describeAtCaret(), false, true);
check("arg rows carry their effect in data-fx", strip27.includes('data-fx="blur"') && strip27.includes('data-param="radius"'), strip27.slice(0, 200));


// 28. paren form + layer-optional (Dec 5, 2026) — the frontend parser
// mirrors dsl.py: parenthesised filters, keyword-less blends, bare
// values, shadowing, and the verbatim paren serialiser.
t = parseOk("blur(radius: 8)\n");
check("paren filter parses", t.ok && t.p.layers[0].form === "paren" && t.p.layers[0].parenText === "radius: 8" && t.p.layers[0].params.radius.v === 8, JSON.stringify(t.p.errors));
check("paren value span recorded", t.p.layers[0].parenSpans.radius.start === 8 && t.p.layers[0].parenSpans.radius.end === 9, JSON.stringify(t.p.layers[0].parenSpans));
state.layers = t.p.layers;
check("paren filter serialises verbatim", stackToDSL().trim() === "blur(radius: 8)", stackToDSL());
t = parseOk("blur(radius: 8) normal 50%\n");
check("keyword-less blend after paren", t.ok && t.p.layers[0].fadeWord === "" && t.p.layers[0].blend === "normal" && t.p.layers[0].opacity === 0.5, JSON.stringify(t.p.errors));
state.layers = t.p.layers;
check("keyword-less blend serialises bare", stackToDSL().trim() === "blur(radius: 8) normal 50%", stackToDSL());
t = parseOk("blur(radius: 8) fade overlay 60%\n");
check("fade word after paren kept", t.ok && t.p.layers[0].fadeWord === "fade" && t.p.layers[0].blend === "overlay", JSON.stringify(t.p.errors));
t = parseOk("blur(radius: 8) as soft\n");
check("as after paren", t.ok && t.p.layers[0].name === "soft", JSON.stringify(t.p.errors));
t = parseOk("soft as blur(radius: 8)\n");
check("name-first paren", t.ok && t.p.layers[0].name === "soft" && t.p.layers[0].nameFirst, JSON.stringify(t.p.errors));
t = parseOk("blur(\n  mode: gaussian,\n  radius: 8\n)\n");
check("multi-line paren parses", t.ok && t.p.layers[0].params.mode.v === "gaussian" && t.p.layers[0].params.radius.v === 8, JSON.stringify(t.p.errors));
state.layers = t.p.layers;
check("multi-line paren round-trips verbatim", stackToDSL().trim() === "blur(\n  mode: gaussian,\n  radius: 8\n)", stackToDSL());
t = parseOk("blur()\n");
check("empty parens valid", t.ok && t.p.layers[0].form === "paren" && t.p.layers[0].parenText === "", JSON.stringify(t.p.errors));
t = parseOk("blur(radius: 8, mode: gaussian)\n");
check("comma-separated pairs", t.ok && t.p.layers[0].params.mode.v === "gaussian", JSON.stringify(t.p.errors));
t = parseDSL("blur(radius: 8 mode: gaussian)\n", 343);
check("missing separator errors", t.errors.length === 1 && /need a comma or a newline/.test(t.errors[0]), t.errors.join(";"));
t = parseDSL("blur(radius: 8\n", 343);
check("unclosed paren errors", t.errors.length === 1 && /missing its closing/.test(t.errors[0]), t.errors.join(";"));
t = parseDSL("blur radius 8)\n", 343);
check("stray close paren errors", t.errors.length === 1 && /without a filter to close/.test(t.errors[0]), t.errors.join(";"));
t = parseDSL("blur(radius 8)\n", 343);
check("missing colon errors", t.errors.length === 1 && /needs a ':' after it/.test(t.errors[0]), t.errors.join(";"));
t = parseDSL("blur radius: 8\n", 343);
check("colon outside parens errors", t.errors.length === 1 && /has no meaning outside/.test(t.errors[0]), t.errors.join(";"));
t = parseDSL("blur(8)\n", 343);
check("value where a name belongs errors", t.errors.length === 1 && /expected a parameter name/.test(t.errors[0]), t.errors.join(";"));
t = parseOk("mirror vertical\n");
check("bare enum value", t.ok && t.p.layers[0].bareParam === "axis" && t.p.layers[0].params.axis.v === "vertical", JSON.stringify(t.p.errors));
state.layers = t.p.layers;
check("bare value serialises bare", stackToDSL().trim() === "mirror vertical", stackToDSL());
t = parseOk("pixelate 12\n");
check("bare numeric value", t.ok && t.p.layers[0].bareParam === "size" && t.p.layers[0].params.size.v === 12, JSON.stringify(t.p.errors));
t = parseDSL("blur 8\n", 343);
check("bare value on a multi-param effect errors", t.errors.length === 1 && /needs a value/.test(t.errors[0]), t.errors.join(";"));
t = parseOk("mirror verticall\n");
check("bare near-miss is a value attempt", t.ok && t.p.layers[0].bareParam === "axis", JSON.stringify(t.p.errors));
t = parseOk("alias softblur blur(radius: ?)\nsoftblur 12\n");
check("alias def in paren form", t.ok && t.p.definitions.length === 1 && t.p.definitions[0].placeholders.length === 1 && t.p.layers[0].aliasName === "softblur", JSON.stringify(t.p.errors));
t = parseOk("sub celshade(edge) {\n  edges(mode: sobel, threshold: $edge)\n  invert\n  blur(mode: gaussian, radius: 8)\n}\ncelshade 30%\n");
check("sub with paren layers + $ arg", t.ok && t.p.definitions[0].args.length === 1 && t.p.layers[0].subRef === "celshade", JSON.stringify(t.p.errors));
t = parseOk("alias mirror pixelate size ?\nmirror 12\n");
check("shadowing: definition wins + warning", t.ok && t.p.warnings.length === 1 && /definition wins/.test(t.p.warnings[0]) && t.p.layers[0].aliasName === "mirror", JSON.stringify(t.p.errors) + " " + JSON.stringify(t.p.warnings));
t = parseOk("alias mirror pixelate size ?\nlayer mirror vertical\n");
check("shadowing escape hatch: layer keyword is the effect", t.ok && t.p.warnings.length === 0 && t.p.layers[0].fx === "mirror" && t.p.layers[0].bareParam === "axis", JSON.stringify(t.p.errors));
t = parseDSL(Array.from({ length: 21 }, () => "blur(radius: 8)").join("\n") + "\n", 343);
check("21 paren layers errors (20 cap)", t.errors.length === 1 && /more than 20/.test(t.errors[0]), t.errors.join(";"));
t = parseOk("blur(radius: 8)\n");
const pl = t.p.layers[0];
pl.params.radius.v = 12; pl.params.radius.raw = null;
touchParam(pl, "radius");
check("paren slider edit rewrites only the value", pl.parenText === "radius: 12", pl.parenText);
state.layers = [pl];
check("paren slider edit serialises", stackToDSL().trim() === "blur(radius: 12)", stackToDSL());
t = parseOk("blur(radius: 8)\n");
const pl2 = t.p.layers[0];
pl2.params.angle = { v: 30, range: null, set: true, raw: null, unit: null };
touchParam(pl2, "angle");
check("paren edit appends a missing param", pl2.parenText === "radius: 8, angle: 30", pl2.parenText);
t = parseOk("blur(\n  radius: 8\n)\n");
const pl3 = t.p.layers[0];
pl3.params.angle = { v: 30, range: null, set: true, raw: null, unit: null };
touchParam(pl3, "angle");
check("paren edit appends a line in a multi-line paren", pl3.parenText === "\n  radius: 8,\n  angle: 30\n", JSON.stringify(pl3.parenText));


// 29. model canon + span deletion (Dec 5, 2026) — canonDsl compares
// over the model, so paren whitespace never marks dirty; a row
// deletion removes a multi-line paren layer's whole span.
check("canonDsl ignores re-spacing inside parens", canonDsl("blur(radius:  8)\n") === canonDsl("blur(radius: 8)\n"), "");
check("canonDsl fires on a real paren value change", canonDsl("blur(radius: 8)\n") !== canonDsl("blur(radius: 9)\n"), "");
check("canonDsl fires on a paren pair reorder", canonDsl("blur(radius: 8, mode: gaussian)\n") !== canonDsl("blur(mode: gaussian, radius: 8)\n"), "");
check("canonDsl fires on a keyword change", canonDsl("layer blur radius 8\n") !== canonDsl("blur radius 8\n"), "");
check("canonDsl fires on a typed 0.5 vs a stored 50%", canonDsl("layer ghost_ascii dim 0.5\n") !== canonDsl("layer ghost_ascii dim 50%\n"), "");
setStack("blur(radius: 8)\n");
stubEl.value = "blur(radius:  8)\n"; // re-spaced only, inside the parens
mirrorStackFromText();
check("mirror is a no-op for paren re-spacing", state.layers.length === 1 && state.layers[0].form === "paren", "rebuilt");
stubEl.value = "blur(radius: 9)\n";
mirrorStackFromText();
check("mirror applies a real paren value change", state.layers[0].params.radius.v === 9, "v=" + state.layers[0].params.radius.v);
dl = delSetup("blur(\n  mode: gaussian,\n  radius: 8\n)\nlayer scanline bands 12\n");
deleteLayerRow(dl[0]);
check("delete: multi-line paren row removes the whole span",
  stubEl.value === "layer scanline bands 12\n", JSON.stringify(stubEl.value));
check("delete: multi-line paren row leaves the other layer",
  state.layers.length === 1 && state.layers[0].fx === "scanline", "layers=" + state.layers.length);
dl = delSetup("blur(radius: 8)\nlayer blur(radius: 8)\n");
deleteLayerRow(dl[1]);
check("delete: duplicate paren rows — deleting the second keeps one",
  stubEl.value === "blur(radius: 8)\n" && state.layers.length === 1, JSON.stringify(stubEl.value));
check("topLevelLineIndexes counts a multi-line paren as one line",
  (() => { const idx = topLevelLineIndexes(["blur(", "  radius: 8", ")", "layer scanline bands 12"]); return idx.size === 2 && idx.has(0) && idx.has(3); })(), "");


// 30. paren IDE: docs strip, completion slots, arg insertion
// (Dec 5, 2026) — the docs strip shows the parens entry on the
// delimiters; autocomplete is slot-aware inside parens; the arg
// dropdown inserts `name: <default>` on a paren filter.
const parenLine = "blur(radius: 8)";
d = docAt(parenLine, parenLine.indexOf("(") + 1);
check("docs strip shows the parens entry on (", !!d && d.label === "parens" && /parenthesised filter/.test(d.desc), JSON.stringify(d));
d = docAt(parenLine, parenLine.indexOf(")") + 1);
check("docs strip shows the parens entry on )", !!d && d.label === "parens", JSON.stringify(d));
d = docAt(parenLine, parenLine.indexOf(":") + 1);
check("docs strip shows the parens entry on :", !!d && d.label === "parens", JSON.stringify(d));
function slotAt(text) {
  stubEl.value = text;
  stubEl.selectionStart = stubEl.selectionEnd = text.length;
  return slotItems();
}
slot = slotAt("blur(");
check("completion after ( offers paren params", slot.items.some((i) => i.text === "radius: 8") && slot.items.some((i) => i.text === "mode: "), JSON.stringify(slot.items.map((i) => i.text)));
check("completion after ( selects the inserted value", (() => { const it = slot.items.find((i) => i.text === "radius: 8"); return it && it.select && it.select[0] === 8 && it.select[1] === 9; })(), "");
slot = slotAt("blur(radius: 8, ");
check("completion after , offers the unused params", slot.items.some((i) => i.text === "mode: ") && !slot.items.some((i) => i.text.indexOf("radius:") === 0), JSON.stringify(slot.items.map((i) => i.text)));
slot = slotAt("blur(radius ");
check("completion after a param name offers :", slot.items.some((i) => i.text === ": "), JSON.stringify(slot.items.map((i) => i.text)));
slot = slotAt("blur(radius: ");
check("completion after : offers the param's values", slot.items.some((i) => i.text === "8 "), JSON.stringify(slot.items.map((i) => i.text)));
slot = slotAt("blur(radius: 8) ");
check("completion after ) offers blends and as", slot.items.some((i) => i.text === "normal ") && slot.items.some((i) => i.text === "as "), JSON.stringify(slot.items.map((i) => i.text)));
slot = slotAt("blur(\n  radius: 8,\n  ");
check("completion on a multi-line paren's new line offers params", slot.items.some((i) => i.text === "mode: ") && !slot.items.some((i) => i.text.indexOf("radius:") === 0), JSON.stringify(slot.items.map((i) => i.text)));
slot = slotAt("blur(rad");
check("completion mid-word inside parens offers the pair", slot.items.some((i) => i.text === "radius: 8"), JSON.stringify(slot.items.map((i) => i.text)));
stubEl.value = "blur(";
stubEl.selectionStart = stubEl.selectionEnd = stubEl.value.length;
docStub.calls.length = 0;
insertArgAtCaret("radius", "blur");
check("arg click on a paren inserts name: value", stubEl.value === "blur(radius: 8" && stubEl.selectionStart === "blur(radius: ".length && stubEl.selectionEnd === "blur(radius: ".length + 1, JSON.stringify(stubEl.value) + " sel=" + stubEl.selectionStart + "-" + stubEl.selectionEnd);
check("arg click on a paren goes through execCommand", docStub.calls.length === 1 && docStub.calls[0][2] === "radius: 8", JSON.stringify(docStub.calls));
stubEl.value = "blur(radius: 8)";
stubEl.selectionStart = stubEl.selectionEnd = stubEl.value.length - 1;
docStub.calls.length = 0;
insertArgAtCaret("angle", "blur");
check("arg click after a paren value separates with a comma", stubEl.value === "blur(radius: 8, angle: 0)" && stubEl.selectionStart === "blur(radius: 8, angle: ".length && stubEl.selectionEnd === "blur(radius: 8, angle: ".length + 1, JSON.stringify(stubEl.value));

// §33 — batch item 6 (Dec 6, 2026). (a) the "first in Xms" readout
// is wall-clock from the triggering edit to the first painted
// frame — it used to start at the response headers, so a render
// the user waited 400ms for read "first in 2ms".
renderSetup();
fetchImpl = async (url, opts) => {
  await sleep(150); // request + server queue, before any header
  if (url.endsWith("/preview/stream")) return streamResponse([["image/jpeg", [0xff, 0xd8]], ["image/png", [0x89, 0x50]]], "b1");
  return imageResponse();
};
await renderNow();
const firstIn1 = readoutEl.textContent.match(/streamed 2 frames, first in (\d+)ms/);
check("first-in includes the time before the response headers", !!firstIn1 && Number(firstIn1[1]) >= 100, readoutEl.textContent);
// (b) an explicit trigger in the past is honoured: renderNow with
// a trigger 250ms ago (the debounce a real edit went through)
// reports at least that, even when the fetch itself is fast.
renderSetup();
fetchImpl = async (url, opts) => {
  if (url.endsWith("/preview/stream")) return streamResponse([["image/jpeg", [0xff, 0xd8]], ["image/png", [0x89, 0x50]]], "b1");
  return imageResponse();
};
await renderNow(performance.now() - 250);
const firstIn2 = readoutEl.textContent.match(/streamed 2 frames, first in (\d+)ms/);
check("first-in honours a trigger from before the fetch", !!firstIn2 && Number(firstIn2[1]) >= 200, readoutEl.textContent);
// (c) scheduleRender threads the edit time into renderNow: a
// small factory with a capturing renderNow stub, like the §25
// debounce factory.
const threadFactory = new Function(
  extractLine(mainJs, /let renderTimer = /) + "\n" +
  extractLine(mainJs, /const RENDER_DEBOUNCE_MS = /) + "\n" +
  extractFn(mainJs, "scheduleRender") + "\n" +
  "let renderArgs = [];\nfunction renderNow(t){ renderArgs.push(t); }\n" +
  "return { scheduleRender, renderArgs: () => renderArgs };");
const { scheduleRender: scheduleThreaded, renderArgs } = threadFactory();
const tBefore = performance.now();
scheduleThreaded();
await sleep(400);
check("scheduleRender threads the edit time into renderNow", renderArgs().length === 1 && renderArgs()[0] >= tBefore - 50 && renderArgs()[0] <= tBefore + 200, "args=" + JSON.stringify(renderArgs()));

// (d) voronoi slider/spinbox precision: a max_shift sampled from
// a 0.02..0.05 range is a full-precision float (0.02005…), and
// the slider used to show the raw value while the number box
// rounded to 4 decimals (0.0201) — two numbers for one param.
// both controls now show the same step-quantised value, while
// the stored value and the DSL keep the exact sample / range.
const vorText = "layer voronoi_shatter cells 6..12 max_shift 0.02..0.05\n";
state.layers = parseDSL(vorText, 343).layers; state.definitions = [];
stubEl.value = vorText;
mirrorStackFromText();
let vorLayer = state.layers.find((l) => l.fx === "voronoi_shatter");
const msSp = fxSpec("voronoi_shatter").params.find((p) => p.k === "max_shift");
let vorWrap = buildParamControl(vorLayer, msSp);
let vorSlider = descendants(vorWrap).find((e) => e.type === "range");
let vorNum = descendants(vorWrap).find((e) => e.type === "number");
check("range-sampled max_shift: slider and number box agree", String(vorSlider.value) === String(vorNum.value), "slider=" + vorSlider.value + " num=" + vorNum.value);
check("range-sampled max_shift: the agreed value is on the step grid", Number(vorNum.value) / 0.005 === Math.round(Number(vorNum.value) / 0.005), "num=" + vorNum.value);
check("range-sampled max_shift: the stored value is still the exact sample", vorLayer.params.max_shift.v !== Number(vorNum.value) && vorLayer.params.max_shift.raw === "0.02..0.05", "v=" + vorLayer.params.max_shift.v);
check("range-sampled max_shift: the DSL still writes the raw range", stubEl.value.includes("max_shift 0.02..0.05"), JSON.stringify(stubEl.value));
// the same quirk on another float param with a range: the shared
// control builder is the fix, not a per-effect patch.
const csText = "layer channel_shift amount 0.01..0.05\n";
state.layers = parseDSL(csText, 343).layers; state.definitions = [];
stubEl.value = csText;
mirrorStackFromText();
let csLayer = state.layers.find((l) => l.fx === "channel_shift");
const csSp = fxSpec("channel_shift").params.find((p) => p.k === "amount");
let csWrap = buildParamControl(csLayer, csSp);
let csSlider = descendants(csWrap).find((e) => e.type === "range");
let csNum = descendants(csWrap).find((e) => e.type === "number");
check("range-sampled channel_shift amount: slider and number box agree", String(csSlider.value) === String(csNum.value), "slider=" + csSlider.value + " num=" + csNum.value);
// (e) a typed off-step value: the panel display rounds to the
// step grid in both controls, while the stored value and the
// DSL keep exactly what was typed.
state.layers = parseDSL(vorText, 343).layers; state.definitions = [];
stubEl.value = vorText;
mirrorStackFromText();
vorLayer = state.layers.find((l) => l.fx === "voronoi_shatter");
vorWrap = buildParamControl(vorLayer, msSp);
vorNum = descendants(vorWrap).find((e) => e.type === "number");
vorNum.value = "0.0637";
vorNum.fire("change");
vorWrap = buildParamControl(vorLayer, msSp);
vorSlider = descendants(vorWrap).find((e) => e.type === "range");
vorNum = descendants(vorWrap).find((e) => e.type === "number");
check("typed off-step max_shift: both controls show the step value", String(vorSlider.value) === "0.065" && String(vorNum.value) === "0.065", "slider=" + vorSlider.value + " num=" + vorNum.value);
check("typed off-step max_shift: the stored value keeps what was typed", vorLayer.params.max_shift.v === 0.0637, "v=" + vorLayer.params.max_shift.v);
check("typed off-step max_shift: the DSL keeps what was typed", stubEl.value.includes("max_shift 0.0637"), JSON.stringify(stubEl.value));
// (f) on-grid drags are unchanged: slider and box stay exact.
vorWrap = buildParamControl(vorLayer, msSp);
vorSlider = descendants(vorWrap).find((e) => e.type === "range");
vorSlider.value = "0.065";
vorSlider.fire("pointerdown");
vorSlider.fire("input");
vorSlider.fire("pointerup");
vorWrap = buildParamControl(vorLayer, msSp);
vorNum = descendants(vorWrap).find((e) => e.type === "number");
check("on-grid drag: both controls show the dragged value", String(vorSlider.value) === "0.065" && String(vorNum.value) === "0.065", "slider=" + vorSlider.value + " num=" + vorNum.value);
check("on-grid drag: the DSL writes the dragged value", stubEl.value.includes("max_shift 0.065"), JSON.stringify(stubEl.value));
// (g) int params are untouched by the quantisation.
const cellsSp = fxSpec("voronoi_shatter").params.find((p) => p.k === "cells");
vorWrap = buildParamControl(vorLayer, cellsSp);
let cellsSlider = descendants(vorWrap).find((e) => e.type === "range");
let cellsNum = descendants(vorWrap).find((e) => e.type === "number");
cellsSlider.value = "13";
cellsSlider.fire("pointerdown");
cellsSlider.fire("input");
cellsSlider.fire("pointerup");
check("int param drag: slider and number box agree", String(cellsSlider.value) === "13" && String(cellsNum.value) === "13", "slider=" + cellsSlider.value + " num=" + cellsNum.value);

// 34. ide state restore: the whole setup survives a closed tab.
// localStorage holds the text state, indexeddb the uploaded
// image bytes, the demo reloads by name. the store and the
// indexeddb are injected fakes here; the live browser check
// proves the real ones.
function fakeStore() {
  const data = new Map();
  return {
    getItem(k) { return data.has(k) ? data.get(k) : null; },
    setItem(k, v) { data.set(k, String(v)); },
    removeItem(k) { data.delete(k); },
    _data: data,
  };
}
function fakeIdb() {
  const data = new Map();
  const store = {
    put(v, k) { data.set(k, v); const r = {}; setTimeout(() => { if (r.onsuccess) r.onsuccess(); }, 0); return r; },
    get(k) { const r = { result: data.has(k) ? data.get(k) : undefined }; setTimeout(() => { if (r.onsuccess) r.onsuccess(); }, 0); return r; },
    delete(k) { data.delete(k); const r = {}; setTimeout(() => { if (r.onsuccess) r.onsuccess(); }, 0); return r; },
  };
  const db = {
    transaction() { return { objectStore() { return store; }, oncomplete: null, onerror: null }; },
    close() {},
    createObjectStore() {},
  };
  return {
    open() {
      const r = { result: db };
      setTimeout(() => { if (r.onupgradeneeded) r.onupgradeneeded(); if (r.onsuccess) r.onsuccess(); }, 0);
      return r;
    },
    _data: data,
  };
}
// parse: valid, corrupt, old version, missing dsl, defaults.
check("ide state parses a valid record", (() => { const s = parseIdeState(JSON.stringify({ v: 1, dsl: "layer invert\n", name: "x", seed: 7, imageKind: "demo", imageName: "demo tower", off: [0], livingBg: false })); return s && s.seed === 7 && s.off.length === 1 && s.livingBg === false; })(), "");
check("ide state rejects corrupt json", parseIdeState("{nope") === null, "");
check("ide state rejects an old version", parseIdeState(JSON.stringify({ v: 0, dsl: "layer invert\n" })) === null, "");
check("ide state rejects a missing dsl", parseIdeState(JSON.stringify({ v: 1 })) === null, "");
check("ide state defaults a missing seed", parseIdeState(JSON.stringify({ v: 1, dsl: "layer invert\n" })).seed === 343, "");
// build + apply round-trip: dsl, seed, name, muted layers.
state.seed = 343; state.layers = []; state.definitions = []; stubEl.value = "";
docStub.getElementById("dslName").value = "";
const DSL_R = "layer scanline bands 12\nlayer invert\n";
const apR = applyIdeState({ v: 1, dsl: DSL_R, name: "restore-test", seed: 99, imageKind: "demo", imageName: "", off: [1], livingBg: true });
check("restore comments the saved-off line in the text", stubEl.value === "layer scanline bands 12\n# layer invert\n", JSON.stringify(stubEl.value));
check("restore applies the seed", state.seed === 99 && docStub.getElementById("seedInput").value === 99, "seed=" + state.seed);
check("restore applies the preset name", docStub.getElementById("dslName").value === "restore-test", "");
check("restore parses without errors", apR.errors.length === 0, JSON.stringify(apR.errors));
check("restore mutes the saved-off layers", state.layers.length === 2 && state.layers[0].on === true && state.layers[1].on === false, JSON.stringify(state.layers.map((l) => l.on)));
const built = buildIdeState();
check("build reads the restored state back", built.dsl === "layer scanline bands 12\n# layer invert\n" && built.seed === 99 && built.off.length === 1 && built.off[0] === 1, JSON.stringify(built));
check("build keeps comments in the dsl", (() => { stubEl.value = "# a comment\nlayer invert\n"; const b = buildIdeState(); return b.dsl.includes("# a comment"); })(), "");
state.layers = []; state.definitions = []; stubEl.value = "";
docStub.getElementById("dslName").value = "";
// save: text state to the store, upload bytes to indexeddb;
// a demo save clears the stored upload.
const store1 = fakeStore();
const idb1 = fakeIdb();
state.seed = 42; state.layers = []; state.definitions = [];
stubEl.value = "layer invert\n";
state.srcBlob = { fake: "blob" }; state.srcName = "mine.png"; state.srcKind = "upload";
saveIdeState(store1, idb1);
await sleep(20);
const savedJson = store1._data.get("gigglebitch.ide.state.v1");
check("save writes the state to the store", !!savedJson && JSON.parse(savedJson).seed === 42 && JSON.parse(savedJson).imageKind === "upload", String(savedJson));
check("save stores the upload bytes in indexeddb", idb1._data.get("upload") && idb1._data.get("upload").fake === "blob", "");
stubEl.value = "layer scanline bands 3\n";
scheduleIdeSave(0, store1, idb1);
await sleep(20);
check("debounced save lands", JSON.parse(store1._data.get("gigglebitch.ide.state.v1")).dsl === "layer scanline bands 3\n", "");
state.srcBlob = { fake: "blob" }; state.srcName = "demo tower"; state.srcKind = "demo";
saveIdeState(store1, idb1);
await sleep(20);
check("demo save clears the stored upload", !idb1._data.has("upload"), "");
// restore: nothing saved -> false, default init runs instead.
const store2 = fakeStore();
const idb2 = fakeIdb();
check("restore with nothing saved reports false", (await restoreIdeState(store2, idb2)) === false, "");
// restore: demo state -> true, dsl + seed + off applied.
state.layers = []; state.definitions = []; stubEl.value = "";
store2.setItem("gigglebitch.ide.state.v1", JSON.stringify({ v: 1, dsl: "layer invert\nlayer scanline bands 5\n", name: "demo-restore", seed: 5, imageKind: "demo", imageName: "demo tower", off: [0], livingBg: true }));
check("restore with a demo state reports true", (await restoreIdeState(store2, idb2)) === true, "");
check("restore applies the saved dsl with the off line commented", stubEl.value === "# layer invert\nlayer scanline bands 5\n", JSON.stringify(stubEl.value));
check("restore applies the saved seed", state.seed === 5, "seed=" + state.seed);
check("restore mutes the saved-off layer", state.layers.length === 2 && state.layers[0].on === false && state.layers[1].on === true, JSON.stringify(state.layers.map((l) => l.on)));
// restore: upload state with a blob -> true, dsl applied (the
// image load falls back gracefully in the harness — no canvas).
state.layers = []; state.definitions = []; stubEl.value = "";
const store3 = fakeStore();
const idb3 = fakeIdb();
idb3._data.set("upload", { fake: "blob" });
store3.setItem("gigglebitch.ide.state.v1", JSON.stringify({ v: 1, dsl: "layer dither levels 3\n", name: "up", seed: 11, imageKind: "upload", imageName: "mine.png", off: [], livingBg: true }));
check("restore with an upload state reports true", (await restoreIdeState(store3, idb3)) === true, "");
check("restore applies the upload state's dsl", stubEl.value === "layer dither levels 3\n", JSON.stringify(stubEl.value));
// restore: upload state with no blob -> still true, dsl applied,
// image falls back to the demo.
state.layers = []; state.definitions = []; stubEl.value = "";
const store4 = fakeStore();
const idb4 = fakeIdb();
store4.setItem("gigglebitch.ide.state.v1", JSON.stringify({ v: 1, dsl: "layer invert\n", name: "up2", seed: 12, imageKind: "upload", imageName: "gone.png", off: [], livingBg: true }));
check("restore with a missing upload blob still reports true", (await restoreIdeState(store4, idb4)) === true, "");
check("restore applies the dsl even when the blob is missing", stubEl.value === "layer invert\n", JSON.stringify(stubEl.value));
state.seed = 343; state.layers = []; state.definitions = []; stubEl.value = "";
state.srcBlob = null; state.srcName = ""; state.srcKind = "demo";
docStub.getElementById("dslName").value = "";

// 35. trailing comments: # runs to end of line, anywhere.
check("trailing comment: logical lines drop the comment part", (() => {
  const g = logicalDslLines(["layer scanline bands 12 # the bands", "layer invert # tail"]);
  return g.length === 2 && g[0].raws[0].raw.trim() === "layer scanline bands 12"
    && !g[0].raws[0].raw.includes("#") && g[1].raws[0].raw.trim() === "layer invert";
})(), "");
check("trailing comment: strip helper cuts at the first #", stripDslComment("layer invert # a # b") === "layer invert ", "");
check("trailing comment: a layer line with a trailing comment parses", (() => {
  const p = parseDSL("layer scanline bands 12 # the bands\nlayer invert # tail\n", 343);
  return p.errors.length === 0 && p.layers.length === 2;
})(), "");
check("trailing comment: parens inside a comment do not unbalance the join", (() => {
  const p = parseDSL("layer blur( # (open\n  radius: 8 # (still open)\n)\n", 343);
  return p.errors.length === 0 && p.layers.length === 1;
})(), "");
check("trailing comment: a closing brace with a trailing comment still closes the sub", (() => {
  const p = parseDSL("sub soft {\n  layer blur radius 8\n} # done\nsoft\n", 343);
  return p.errors.length === 0 && p.layers.length === 1;
})(), "");
check("trailing comment: full-line comment + trailing comment together", (() => {
  const p = parseDSL("# only a comment\nlayer invert # tail\n", 343);
  return p.errors.length === 0 && p.layers.length === 1;
})(), "");

// 36. line numbers: one number per logical line of the dsl text.
check("line numbers: empty text is one line", dslLineNumbers("") === "1", "");
check("line numbers: a single line", dslLineNumbers("layer invert") === "1", "");
check("line numbers: two lines", dslLineNumbers("layer scanline bands 12\nlayer invert") === "1\n2", "");
check("line numbers: a trailing newline adds the empty last line", dslLineNumbers("layer invert\n") === "1\n2", "");
check("line numbers: blank lines in the middle count", dslLineNumbers("layer invert\n\nlayer scanline bands 12") === "1\n2\n3", "");
check("line numbers: 152 lines number 1..152", dslLineNumbers("x\n".repeat(151) + "x") === Array.from({ length: 152 }, (_, i) => i + 1).join("\n"), "");

// 37. auth helpers (community step 1): base64url, session storage,
// provider filtering, handle validation, webauthn json conversion.
check("auth b64url: encode hello", authB64urlEncode(new TextEncoder().encode("hello")) === "aGVsbG8");
check("auth b64url: encode drops padding and swaps +/", authB64urlEncode(new Uint8Array([0xff, 0xfe, 0xfb])) === "__77", authB64urlEncode(new Uint8Array([0xff, 0xfe, 0xfb])));
check("auth b64url: decode round-trips every byte", (() => {
  const bytes = new Uint8Array(256); for (let i = 0; i < 256; i++) bytes[i] = i;
  const back = authB64urlDecode(authB64urlEncode(bytes));
  return back.length === 256 && back.every((b, i) => b === i);
})(), "");
check("auth b64url: decode accepts unpadded input", authB64urlDecode("aGVsbG8").length === 5 && authB64urlDecode("aGVsbG8")[0] === 104);
check("auth b64url: decode handles - and _", (() => {
  const back = authB64urlDecode("__77");
  return back.length === 3 && back[0] === 0xff && back[1] === 0xfe && back[2] === 0xfb;
})(), "");
function fakeStorage() {
  const m = new Map();
  return { getItem(k) { return m.has(k) ? m.get(k) : null; }, setItem(k, v) { m.set(k, String(v)); }, removeItem(k) { m.delete(k); } };
}
check("auth session: empty storage reads null", authSessionGet(fakeStorage()) === null);
check("auth session: set then get round-trips", (() => {
  const st = fakeStorage(); authSessionSet(st, "tok-123"); return authSessionGet(st) === "tok-123";
})(), "");
check("auth session: clear removes it", (() => {
  const st = fakeStorage(); authSessionSet(st, "tok-123"); authSessionClear(st); return authSessionGet(st) === null;
})(), "");
check("auth session: get tolerates a throwing store", authSessionGet({ getItem() { throw new Error("no"); } }) === null);
check("auth providers: keeps only configured", JSON.stringify(authConfiguredProviders([
  { provider: "discord", configured: true }, { provider: "github", configured: false }, { provider: "google", configured: true },
])) === JSON.stringify(["discord", "google"]));
check("auth providers: non-array is empty", authConfiguredProviders(null).length === 0 && authConfiguredProviders({}).length === 0);
check("auth providers: all unconfigured is empty", authConfiguredProviders([{ provider: "discord", configured: false }]).length === 0);
check("auth handle: plain handle ok", authHandleValid("oz") === true && authHandleValid("a-b_c9") === true);
check("auth handle: empty / spaces / too long rejected",
  authHandleValid("") === false && authHandleValid("  ") === false && authHandleValid("a b") === false &&
  authHandleValid("x".repeat(65)) === false && authHandleValid("x".repeat(64)) === true);
check("auth provider name: string, object, junk", authProviderName("github") === "github" && authProviderName({ provider: "discord" }) === "discord" && authProviderName({}) === "" && authProviderName(null) === "");
check("auth webauthn options: challenge + user.id + allowCredentials decode", (() => {
  const o = authWebAuthnOptions({ challenge: "aGVsbG8", rp: { id: "casuconsulto.click" },
    user: { id: "d29ybGQ", name: "oz" }, allowCredentials: [{ id: "AAEC", type: "public-key" }] });
  return o.challenge instanceof Uint8Array && o.challenge[0] === 104 &&
    o.user.id instanceof Uint8Array && o.user.id[0] === 119 &&
    o.allowCredentials[0].id instanceof Uint8Array && o.allowCredentials[0].id[2] === 2 &&
    o.rp.id === "casuconsulto.click";
})(), "");
check("auth webauthn options: nested publicKey unwrapped", (() => {
  const o = authWebAuthnOptions({ publicKey: { challenge: "aGVsbG8" } });
  return o.challenge instanceof Uint8Array && o.challenge[0] === 104 && !o.publicKey;
})(), "");
check("auth webauthn options: excludeCredentials decode, rest passes through", (() => {
  const o = authWebAuthnOptions({ challenge: "AA", excludeCredentials: [{ id: "AQID" }], timeout: 60000 });
  return o.excludeCredentials[0].id[1] === 2 && o.timeout === 60000;
})(), "");
check("auth credential to json: attestation fields base64url", (() => {
  const cred = { id: "abc", rawId: new Uint8Array([1, 2, 3]).buffer, type: "public-key",
    response: { clientDataJSON: new Uint8Array([104, 105]).buffer, attestationObject: new Uint8Array([9, 8]).buffer, userHandle: null } };
  const j = authCredentialToJson(cred);
  return j.id === "abc" && j.rawId === "AQID" && j.type === "public-key" &&
    j.response.clientDataJSON === "aGk" && j.response.attestationObject === "CQg" &&
    j.response.userHandle === null && !("signature" in j.response);
})(), "");
check("auth credential to json: assertion fields base64url", (() => {
  const cred = { id: "xyz", rawId: new Uint8Array([255]).buffer, type: "public-key",
    response: { clientDataJSON: new Uint8Array([1]).buffer, authenticatorData: new Uint8Array([2]).buffer,
      signature: new Uint8Array([3]).buffer, userHandle: new Uint8Array([4]).buffer } };
  const j = authCredentialToJson(cred);
  return j.rawId === "_w" && j.response.authenticatorData === "Ag" && j.response.signature === "Aw" && j.response.userHandle === "BA";
})(), "");

// §36 — layout: mobile / desktop (Dec 7, 2026, the kinesys pattern).
// the stored choice wins over auto-detect: a stored desktop on a
// phone is honoured, never forced back to mobile. the threshold is
// the kinesys 820px.
check("layout: threshold is the kinesys 820px", LAYOUT_MOBILE_MAX === 820, "got " + LAYOUT_MOBILE_MAX);
check("layout: nothing stored reads null", layoutStored(fakeStorage()) === null);
check("layout: stored mobile reads back", (() => {
  const st = fakeStorage(); layoutStore(st, "mobile"); return layoutStored(st) === "mobile";
})(), "");
check("layout: stored desktop reads back", (() => {
  const st = fakeStorage(); layoutStore(st, "desktop"); return layoutStored(st) === "desktop";
})(), "");
check("layout: junk stored value reads null", (() => {
  const st = fakeStorage(); st.setItem(LAYOUT_LS_KEY, "phone"); return layoutStored(st) === null;
})(), "");
check("layout: store ignores a junk kind", (() => {
  const st = fakeStorage(); layoutStore(st, "phone"); return layoutStored(st) === null;
})(), "");
check("layout: stored desktop wins over a narrow viewport", (() => {
  const st = fakeStorage(); layoutStore(st, "desktop"); return layoutInitial(st, 390) === "desktop";
})(), "");
check("layout: stored mobile wins over a wide viewport", (() => {
  const st = fakeStorage(); layoutStore(st, "mobile"); return layoutInitial(st, 1440) === "mobile";
})(), "");
check("layout: no stored choice, narrow viewport is mobile", layoutInitial(fakeStorage(), 390) === "mobile");
check("layout: no stored choice, 820 is mobile", layoutInitial(fakeStorage(), 820) === "mobile");
check("layout: no stored choice, 821 is desktop", layoutInitial(fakeStorage(), 821) === "desktop");
check("layout: no stored choice, wide viewport is desktop", layoutInitial(fakeStorage(), 1440) === "desktop");
check("layout: get tolerates a throwing store", layoutStored({ getItem() { throw new Error("no"); } }) === null);
check("layout: store tolerates a throwing store", (() => {
  layoutStore({ setItem() { throw new Error("no"); } }, "mobile"); return true;
})(), "");
check("layout: toggle flips both ways", layoutOther("mobile") === "desktop" && layoutOther("desktop") === "mobile");
check("layout: toggle of junk lands on mobile", layoutOther("phone") === "mobile");

// 38. email signup validators (spec §3.8): the client pre-checks mirror
// the server's EMAIL_RE and MIN_PASSWORD_LEN=8 — the server still
// enforces them, these only keep the panel from sending junk.
check("auth email: plain address ok", authEmailValid("oz@example.test") === true && authEmailValid("a.b+c@d.co") === true);
check("auth email: missing @ / dot / spaces rejected",
  authEmailValid("not-an-email") === false && authEmailValid("a@b") === false && authEmailValid("@example.test") === false &&
  authEmailValid("a b@example.test") === false && authEmailValid("") === false && authEmailValid(null) === false);
check("auth email: trims and lowercases before checking", authEmailValid("  OZ@Example.TEST  ") === true);
check("auth password: 8+ chars ok", authPasswordValid("correct-horse-battery") === true && authPasswordValid("12345678") === true);
check("auth password: short / empty / non-string rejected",
  authPasswordValid("1234567") === false && authPasswordValid("") === false && authPasswordValid(null) === false);

// 39. layer mute (Dec 10, 2026): a muted layer is a `#` comment of
// its line in the DSL text — the api ignores the line, the editor
// shows it greyed, and a re-parse restores the layer muted.
function muteSet(text, seed) {
  const p = parseDSL(text, seed || 343);
  if (p.errors.length) throw new Error("setup parse failed: " + p.errors.join("; "));
  state.layers = p.layers; state.definitions = p.definitions;
  return p;
}
let mp = muteSet("layer scanline bands 12\nlayer invert\nlayer blur radius 8\n");
check("mute: three layers parse on", mp.layers.length === 3 && mp.layers.every((l) => l.on === true), JSON.stringify(mp.layers.map((l) => l.on)));
mp.layers[1].on = false;
check("mute: stackToDSL comments the muted line", stackToDSL() === "layer scanline bands 12\n# layer invert\nlayer blur radius 8\n", JSON.stringify(stackToDSL()));
mp = muteSet(stackToDSL());
check("mute: a commented line parses back as a muted layer", mp.layers.length === 3 && mp.layers[1].on === false && mp.layers[0].on === true && mp.layers[2].on === true, JSON.stringify(mp.layers.map((l) => l.on)));
check("mute: serialize-parse-serialize round-trips", stackToDSL() === "layer scanline bands 12\n# layer invert\nlayer blur radius 8\n", JSON.stringify(stackToDSL()));
check("mute: unmuting removes the #", (() => { mp.layers[1].on = true; return stackToDSL() === "layer scanline bands 12\nlayer invert\nlayer blur radius 8\n"; })(), JSON.stringify(stackToDSL()));
// a muted named layer does not register its name — a `use` of it
// must fail here exactly as it fails at the api.
mp = muteSet("layer blur radius 8 as grain\nuse grain\n");
check("mute: named layer registers, use resolves", mp.errors.length === 0 && mp.layers.length === 2, JSON.stringify(mp.errors));
mp.layers[0].on = false;
state.layers = mp.layers; state.definitions = mp.definitions;
check("mute: named muted line comments out", stackToDSL() === "# layer blur radius 8 as grain\nuse grain\n", JSON.stringify(stackToDSL()));
const mpUse = parseDSL(stackToDSL(), 343);
check("mute: use of a muted name errors like the api", mpUse.errors.length === 1 && /unknown layer name/.test(mpUse.errors[0]), JSON.stringify(mpUse.errors));
// muted layers do not count toward the 20-layer cap.
const twenty = Array.from({ length: 20 }, () => "layer invert").join("\n") + "\n# layer blur radius 8\n";
const mpCap = parseDSL(twenty, 343);
check("mute: 20 active + 1 muted does not trip the cap", mpCap.errors.length === 0 && mpCap.layers.length === 21 && mpCap.layers[20].on === false, JSON.stringify(mpCap.errors));
const twentyOne = Array.from({ length: 21 }, () => "layer invert").join("\n") + "\n";
const mpCap21 = parseDSL(twentyOne, 343);
check("mute: 21 active still trips the cap", mpCap21.errors.length === 1 && /more than 20 layers/.test(mpCap21.errors[0]), JSON.stringify(mpCap21.errors));
// pure comments and commented definitions stay comments.
const mpPure = parseDSL("# just a note\nlayer invert\n", 343);
check("mute: a pure # comment stays dropped", mpPure.errors.length === 0 && mpPure.layers.length === 1 && mpPure.layers[0].on === true, JSON.stringify(mpPure.layers.map((l) => l.on)));
const mpSub = parseDSL("# sub foo() {\n# layer invert\n# }\nlayer invert\n", 343);
check("mute: a commented sub stays a comment", mpSub.errors.length === 0 && mpSub.layers.length === 2 && mpSub.layers[0].on === false && mpSub.layers[1].on === true && mpSub.definitions.length === 0, JSON.stringify({ e: mpSub.errors, d: mpSub.definitions.length }));
// canonDsl carries the mute, so text and stack agree after a toggle.
mp = muteSet("layer scanline bands 12\n# layer invert\n");
check("mute: canonDsl keeps the mute, so text and stack agree", canonDsl("layer scanline bands 12\n# layer invert\n") === canonDsl(stackToDSL()), "");
check("mute: canonDsl distinguishes muted from on", canonDsl("layer scanline bands 12\n# layer invert\n") !== canonDsl("layer scanline bands 12\nlayer invert\n"), "");
// a commented line inside a sub body stays out of the template
// (the api ignores it) but its `# ` survives in the stored text.
const mpBody = parseDSL("sub celshade(edge: 30%) {\n  layer edges mode sobel threshold $edge\n  # layer invert\n  layer blur mode gaussian radius 8\n}\ncelshade\n", 343);
check("mute: a commented line in a sub body stays out of the template", mpBody.errors.length === 0 && mpBody.definitions.length === 1 && mpBody.definitions[0].template.length === 2 && mpBody.definitions[0].expanded === 2, JSON.stringify(mpBody.definitions[0] && { t: mpBody.definitions[0].template.length, e: mpBody.definitions[0].expanded }));
check("mute: the sub's stored text keeps the # line", mpBody.definitions[0].text.includes("# layer invert"), JSON.stringify(mpBody.definitions[0].text));
// spliceMuteLine: the panel toggle's surgical text edit for a dirty editor.
function spliceSet(text) {
  const p = parseDSL(text, 343);
  if (p.errors.length) throw new Error("setup parse failed: " + p.errors.join("; "));
  state.layers = p.layers; state.definitions = p.definitions;
  stubEl.value = text;
  return p;
}
let sp = spliceSet("layer scanline bands 12\nlayer invert\nlayer blur radius 8\n");
const spLayer = sp.layers[1];
const spBefore = layerToLine(spLayer);
spLayer.on = false;
const spAfter = layerToLine(spLayer);
check("splice: prefixes the matching line", spliceMuteLine(spLayer, spBefore, spAfter) === true && stubEl.value === "layer scanline bands 12\n# layer invert\nlayer blur radius 8\n", JSON.stringify(stubEl.value));
const spBefore2 = layerToLine(spLayer);
spLayer.on = true;
const spAfter2 = layerToLine(spLayer);
check("splice: unprefixes when unmuting", spliceMuteLine(spLayer, spBefore2, spAfter2) === true && stubEl.value === "layer scanline bands 12\nlayer invert\nlayer blur radius 8\n", JSON.stringify(stubEl.value));
stubEl.value = "layer scanline bands 12\nlayer dither levels 3\n";
check("splice: returns false when the line is not found", spliceMuteLine(spLayer, "layer invert", "# layer invert") === false && stubEl.value === "layer scanline bands 12\nlayer dither levels 3\n", JSON.stringify(stubEl.value));
// duplicates: the span hint mutes the right row; with the hint
// cleared the nth fallback finds the second identical line.
sp = spliceSet("layer invert\nlayer invert\nlayer blur radius 8\n");
const dupLayer = sp.layers[1];
const dupBefore = layerToLine(dupLayer);
dupLayer.on = false;
check("splice: duplicate mutes the right row", spliceMuteLine(dupLayer, dupBefore, layerToLine(dupLayer)) === true && stubEl.value === "layer invert\n# layer invert\nlayer blur radius 8\n", JSON.stringify(stubEl.value));
sp = spliceSet("layer invert\nlayer invert\nlayer blur radius 8\n");
const dup2 = sp.layers[1];
dup2.startLine = null; dup2.endLine = null;
const dup2Before = layerToLine(dup2);
dup2.on = false;
check("splice: duplicate fallback picks the nth identical line", spliceMuteLine(dup2, dup2Before, layerToLine(dup2)) === true && stubEl.value === "layer invert\n# layer invert\nlayer blur radius 8\n", JSON.stringify(stubEl.value));
// a multi-line parenthesised duplicate with no span mutes the
// nth identical block in the text, not the first.
sp = spliceSet("layer blur(\n  radius: 8\n)\nlayer blur(\n  radius: 8\n)\nlayer invert\n");
const dupParen = sp.layers[1];
dupParen.startLine = null; dupParen.endLine = null;
const dupParenBefore = layerToLine(dupParen);
dupParen.on = false;
check("splice: multi-line duplicate mutes the nth block", spliceMuteLine(dupParen, dupParenBefore, layerToLine(dupParen)) === true && stubEl.value === "layer blur(\n  radius: 8\n)\n# layer blur(\n  radius: 8\n)\nlayer invert\n", JSON.stringify(stubEl.value));
// 40. duplicate-then-mute (Dec 10, 2026): duplicating a layer
// while the editor holds un-applied typed edits must still put
// the duplicated row in the text, so muting it shows the `# `
// on the duplicated line and the next mirror keeps the muted
// duplicate instead of dropping it. the two handlers below are
// the panel's duplicate and mute click handlers, verbatim.
function doDuplicate(layer) {
  const c = cloneLayer(layer);
  state.layers.splice(state.layers.indexOf(layer) + 1, 0, c);
  state.selectedId = c.id;
  if (dslDirtyValue()) spliceDuplicateLine(layer, c);
  syncDsl();
  return c;
}
function doMuteToggle(layer) {
  const before = layerToLine(layer);
  layer.on = !layer.on;
  const after = layerToLine(layer);
  if (dslDirtyValue()) spliceMuteLine(layer, before, after);
  syncDsl();
}
sp = spliceSet("layer scanline bands 12\nlayer invert\nlayer blur radius 8\n");
let dupClean = doDuplicate(sp.layers[1]);
check("dup-mute: clean duplicate writes the row", stubEl.value === "layer scanline bands 12\nlayer invert\nlayer invert\nlayer blur radius 8\n", JSON.stringify(stubEl.value));
doMuteToggle(dupClean);
check("dup-mute: clean mute shows # on the duplicated line", stubEl.value === "layer scanline bands 12\nlayer invert\n# layer invert\nlayer blur radius 8\n", JSON.stringify(stubEl.value));
doMuteToggle(dupClean);
check("dup-mute: clean unmute strips the #", stubEl.value === "layer scanline bands 12\nlayer invert\nlayer invert\nlayer blur radius 8\n", JSON.stringify(stubEl.value));
// the editor is dirty from a typed edit on another line.
sp = spliceSet("layer scanline bands 12\nlayer invert\nlayer blur radius 8\n");
stubEl.value = "layer scanline bands 13\nlayer invert\nlayer blur radius 8\n";
refreshDslState();
let dupDirty = doDuplicate(sp.layers[1]);
check("dup-mute: dirty duplicate splices the row into the text", stubEl.value === "layer scanline bands 13\nlayer invert\nlayer invert\nlayer blur radius 8\n", JSON.stringify(stubEl.value));
doMuteToggle(dupDirty);
check("dup-mute: dirty mute shows # on the duplicated line", stubEl.value === "layer scanline bands 13\nlayer invert\n# layer invert\nlayer blur radius 8\n", JSON.stringify(stubEl.value));
mirrorStackFromText();
check("dup-mute: the mirror keeps the muted duplicate", state.layers.length === 4 && state.layers[2].on === false && stubEl.value === "layer scanline bands 13\nlayer invert\n# layer invert\nlayer blur radius 8\n", JSON.stringify({ n: state.layers.length, on: state.layers.map((l) => l.on), text: stubEl.value }));
doMuteToggle(state.layers[2]);
check("dup-mute: dirty unmute strips the #", stubEl.value === "layer scanline bands 13\nlayer invert\nlayer invert\nlayer blur radius 8\n", JSON.stringify(stubEl.value));
// the typed edit is on the source row itself, and the row is a
// multi-line parenthesised filter: the duplicate still lands,
// the mute prefixes its block, and the typed edit survives.
sp = spliceSet("layer blur(\n  radius: 8\n)\nlayer invert\n");
stubEl.value = "layer blur(\n  radius: 9\n)\nlayer invert\n";
refreshDslState();
let dupParenDirty = doDuplicate(sp.layers[0]);
doMuteToggle(dupParenDirty);
check("dup-mute: dirty paren mute shows # on the duplicated block", stubEl.value === "layer blur(\n  radius: 9\n)\n# layer blur(\n  radius: 8\n)\nlayer invert\n", JSON.stringify(stubEl.value));
doMuteToggle(dupParenDirty);
check("dup-mute: dirty paren unmute strips the # and keeps the typed edit", stubEl.value === "layer blur(\n  radius: 9\n)\nlayer blur(\n  radius: 8\n)\nlayer invert\n", JSON.stringify(stubEl.value));
// restore reconcile: the text is the authority when it carries
// commented lines; the off list is only for old saves.
state.layers = []; state.definitions = []; stubEl.value = "";
const apNew = applyIdeState({ v: 1, dsl: "layer scanline bands 12\n# layer invert\n", name: "recon-new", seed: 99, imageKind: "demo", imageName: "", off: [0], livingBg: true });
check("restore: a stale off index does not re-mute an on line", state.layers.length === 2 && state.layers[0].on === true && state.layers[1].on === false, JSON.stringify(state.layers.map((l) => l.on)));
check("restore: the text is left alone when it carries the mute", stubEl.value === "layer scanline bands 12\n# layer invert\n", JSON.stringify(stubEl.value));
state.layers = []; state.definitions = []; stubEl.value = "";
const apOld = applyIdeState({ v: 1, dsl: "layer scanline bands 12\nlayer invert\n", name: "recon-old", seed: 99, imageKind: "demo", imageName: "", off: [1], livingBg: true });
check("restore: an old save's off list still mutes", state.layers.length === 2 && state.layers[0].on === true && state.layers[1].on === false, JSON.stringify(state.layers.map((l) => l.on)));
check("restore: the old save's text gains the # line", stubEl.value === "layer scanline bands 12\n# layer invert\n", JSON.stringify(stubEl.value));
// setValidation: the validity line names the muted count.
state.seed = 343;
stubEl.value = "layer scanline bands 12\n# layer invert\n";
state.layers = parseDSL(stubEl.value, 343).layers; state.definitions = [];
setValidation({ valid: true, layers: 1, errors: [] });
check("validity: muted count is named, not dropped", dslStatusText() === "✓ valid — 1 layer (1 muted)", JSON.stringify(dslStatusText()));
setValidation({ valid: true, layers: 2, errors: [], local: true });
check("validity: local count normalises the muted out", dslStatusText() === "✓ valid — 1 layer (1 muted) (local check — api unreachable)", JSON.stringify(dslStatusText()));
stubEl.value = "layer scanline bands 12\nlayer invert\n";
state.layers = parseDSL(stubEl.value, 343).layers;
setValidation({ valid: true, layers: 2, errors: [] });
check("validity: no muted suffix when nothing is muted", dslStatusText() === "✓ valid — 2 layers", JSON.stringify(dslStatusText()));
state.layers = []; state.definitions = [];

// §37 — global theme set adoption (Dec 11, 2026). what the harness
// can cover: mount config, boot-snippet resolution against stubs
// (cookie / legacy / unknown values), vendored css + font presence,
// canonical aliases, editor font pin. what it cannot: the hosted
// selector component itself (themes repo suite + browser check),
// actual reskin rendering, glyph tinting on canvas.
{
  const cfg = casuMountConfig();
  check("theme: mount host is gigglebitch", cfg.host === "gigglebitch");
  check("theme: mount default is hub", cfg.defaultTheme === "hub");
  check("theme: mount mode both (palette+font in theme interface)",
    cfg.mode === "both");
  check("theme: mount offers no subset (whole catalogue)",
    !("themes" in cfg));
  check("theme: vendored fonts are the 11 preferred slugs",
    JSON.stringify(cfg.fonts) === JSON.stringify(
      ["gohu", "bigblueterm", "shuretechmono", "system",
       "proggyclean", "3270", "lekton", "daddytimemono", "hack",
       "fantasquesansm", "mononoki"]), JSON.stringify(cfg.fonts));
  check("theme: symbols is fallback-only, never selectable",
    !CASU_FONTS.includes("symbols"));

  // boot snippet: extract the pasted script and run it on stubs
  const bootMatch = html.match(
    /<script data-host="gigglebitch"[^>]*>([\s\S]*?)<\/script>/);
  check("theme: boot snippet pasted inline with gigglebitch config",
    !!bootMatch && html.includes('data-default-theme="hub"'));
  const bootSrc = bootMatch ? bootMatch[1] : "";
  function runBoot({ cookie = "", legacy = null } = {}) {
    const dataset = {};
    const classes = new Set();
    const document = {
      cookie,
      currentScript: { dataset: {
        host: "gigglebitch", defaultTheme: "hub",
        fonts: CASU_FONTS.join(",") } },
      documentElement: { dataset, classList: {
        add: (c) => classes.add(c), remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c) } },
      readyState: "loading",
      addEventListener: () => {},
      dispatchEvent: () => {},
      body: null,
    };
    const window = { localStorage: {
      getItem: (k) => (k === "casuconsulto-theme" ? legacy : null),
    } };
    new Function("window", "document", "CustomEvent", "setTimeout",
      bootSrc)(window, document,
        class { constructor(type, opts) {
          this.type = type; this.detail = opts && opts.detail; } },
        () => 0);
    return { dataset, cookie: document.cookie, classes: [...classes] };
  }
  const cookieFor = (state) => "casu-theme=" +
    encodeURIComponent(JSON.stringify(state));
  let b = runBoot({ cookie: cookieFor({
    v: 1, theme: "hub", random: false, palettes: {},
    font: null, fontLock: false }) });
  check("theme boot: hub enter class (animation batch glyph-settle)",
    b.classes.includes("theme-enter"), JSON.stringify(b.classes));
  b = runBoot({ cookie: cookieFor({
    v: 1, theme: "milky", random: false, palettes: {},
    font: null, fontLock: false }) });
  check("theme boot: milky stillness, no enter class",
    !b.classes.includes("theme-enter"), JSON.stringify(b.classes));
  b = runBoot({ legacy: "light" });
  check("theme boot: legacy light paints paper + its font",
    b.dataset.theme === "paper" &&
    b.dataset.font === "daddytimemono", JSON.stringify(b.dataset));
  check("theme boot: legacy paint writes no cookie", b.cookie === "");
  b = runBoot({ legacy: "dark" });
  check("theme boot: legacy dark paints hub + gohu",
    b.dataset.theme === "hub" && b.dataset.font === "gohu",
    JSON.stringify(b.dataset));
  b = runBoot({});
  check("theme boot: no cookie, no legacy -> hub default",
    b.dataset.theme === "hub" && b.dataset.font === "gohu");
  b = runBoot({ legacy: "light", cookie: cookieFor({
    v: 1, theme: "vhs", random: false, palettes: {},
    font: null, fontLock: false }) });
  check("theme boot: cookie wins over legacy",
    b.dataset.theme === "vhs" && b.dataset.font === "hack",
    JSON.stringify(b.dataset));
  b = runBoot({ cookie: cookieFor({
    v: 1, theme: "terminal", random: false,
    palettes: { terminal: "dracula" },
    font: "hack", fontLock: true }) });
  check("theme boot: palette + locked font resolve",
    b.dataset.theme === "terminal" &&
    b.dataset.palette === "dracula" && b.dataset.font === "hack",
    JSON.stringify(b.dataset));
  b = runBoot({ cookie: cookieFor({
    v: 1, theme: "lsdj", random: false, palettes: {},
    font: "nope", fontLock: true }) });
  // lsdj is a catalogue theme since the material batch; its
  // preferred font (heavydata) is not in gigglebitch's offered
  // 11, so font stays unset rather than inventing one.
  check("theme boot: lsdj resolves, unoffered preferred font unset",
    b.dataset.theme === "lsdj" && !b.dataset.font &&
    b.classes.includes("theme-enter"),
    JSON.stringify(b.dataset));
  b = runBoot({ cookie: cookieFor({
    v: 1, theme: "nope-not-a-theme", random: false, palettes: {},
    font: "nope", fontLock: true }) });
  check("theme boot: unknown theme/font fall back to hub/gohu",
    b.dataset.theme === "hub" && b.dataset.font === "gohu",
    JSON.stringify(b.dataset));
  b = runBoot({ legacy: "light", cookie: cookieFor({
    v: 99, theme: "vhs" }) });
  check("theme boot: unknown-version cookie blocks legacy paint",
    b.dataset.theme === "hub", JSON.stringify(b.dataset));

  // vendored css: whole catalogue, palettes, hub/paper identity
  const themeCss = readFileSync(
    join(HERE, "assets", "themes-gigglebitch.css"),
    "utf8");
  const themeIds = ["hub", "phosphor", "terminal", "bbs", "classic",
    "gameboy", "c64", "vhs", "paper", "midnight", "synthwave",
    "studio", "helm", "playa"];
  check("theme css: all 14 themes vendored",
    themeIds.every((id) =>
      themeCss.includes(`:root[data-theme="${id}"]`)));
  check("theme css: terminal carries 34 palettes, bbs 8",
    (themeCss.match(/\[data-theme="terminal"\]\[data-palette=/g) || [])
      .length === 34 &&
    (themeCss.match(/\[data-theme="bbs"\]\[data-palette=/g) || [])
      .length === 8);
  check("theme css: hub ground/ink match the old dark look",
    themeCss.includes("--bg: #050505;") &&
    themeCss.includes("--ink: #eceade;"));
  check("theme css: paper is the light scheme",
    /data-theme="paper"[\s\S]{0,400}color-scheme: light;/
      .test(themeCss) ||
    themeCss.includes(':root[data-theme="paper"]') &&
    themeCss.includes("color-scheme: light;"));

  // fonts: files for every slug but system, stacks for every slug
  const fontFiles = {
    gohu: "gohufont-uni-14.woff2",
    bigblueterm: "bigblueterm-regular.woff2",
    shuretechmono: "shuretechmono-regular.woff2",
    proggyclean: "proggyclean-regular.woff2",
    "3270": "3270-regular.woff2",
    lekton: "lekton-regular.woff2",
    daddytimemono: "daddytimemono-regular.woff2",
    hack: "hack-regular.woff2",
    fantasquesansm: "fantasquesansm-regular.woff2",
    mononoki: "mononoki-regular.woff2",
  };
  check("theme fonts: woff2 vendored for every non-system slug",
    Object.values(fontFiles).every((f) => existsSync(
      join(HERE, "assets", "fonts", f))));
  check("theme fonts: symbols fallback vendored",
    existsSync(join(HERE, "assets", "fonts", "symbols-regular.woff2")));
  check("theme fonts: data-font stack per slug",
    CASU_FONTS.every((slug) =>
      html.includes(`:root[data-font="${slug}"]`)));
  check("theme fonts: no external font loads",
    !/fonts\.googleapis|fonts\.gstatic/.test(html));

  // wiring: hosted selector, canonical aliases, old toggle retired
  check("theme: hosted selector css+js included",
    html.includes("https://themes.casuconsulto.click/selector.css") &&
    html.includes("https://themes.casuconsulto.click/selector.js"));
  check("theme: vendored theme css linked",
    html.includes('/assets/themes-gigglebitch.css'));
  check("theme: canonical aliases for selector tinting",
    html.includes("--theme-background:var(--bg)") &&
    html.includes("--theme-text:var(--ink)") &&
    html.includes("--theme-positive:var(--green)"));
  check("theme: old paper toggle retired",
    !html.includes('id="themeToggle"') &&
    !html.includes("theme-toggle.js") &&
    !html.includes('data-theme="light"'));
  check("theme: selector entry point + panel present",
    html.includes('id="btnTheme"') &&
    html.includes('id="themePanel"') &&
    html.includes('id="themeSelector"'));
  check("theme: editor stays gohu 14px (alignment surface)",
    /#dslText, #dslHighlight\{\s*font-family:"GohuFont"/.test(html));
  check("theme: no autocomplete=off anywhere",
    !html.includes('autocomplete="off"'));
}

// gap-4 pinning: the swapped editor services actually call the
// generated driver, and the old ide analysis machinery is gone
// (no dual paths silently diverging).
{
  const before = { ...bacchusCalls };
  stubEl.value = "layer scanline bands 12 fade screen 80%";
  stubEl.selectionStart = stubEl.selectionEnd = stubEl.value.length;
  slotItems();
  stubEl.selectionStart = stubEl.selectionEnd = 10;
  describeAtCaret();
  stepNumText("0.35", 1, false, null);
  stubEl.value = "alias softblur blur(radius: ?)\nsoftblur 12\n";
  findAllUses("softblur");
  renameName("softblur", "softy");
  check("gap4: slotItems calls driver continuations",
    bacchusCalls.continuations > before.continuations, JSON.stringify(bacchusCalls));
  check("gap4: describeAtCaret calls driver docsAtCaret",
    bacchusCalls.docsAtCaret > before.docsAtCaret, "");
  check("gap4: stepNumText calls driver stepNumberText",
    bacchusCalls.stepNumberText > before.stepNumberText, "");
  check("gap4: findAllUses calls driver nameUses",
    bacchusCalls.nameUses > before.nameUses, "");
  check("gap4: renameName calls driver rename",
    bacchusCalls.rename > before.rename, "");
  check("gap4: old ide analysis machinery deleted",
    !html.includes("function isNameUse") &&
    !html.includes("function reduceFraction") &&
    !html.includes("function numericHint") &&
    !html.includes("function definedLayerNames") &&
    !html.includes("const offerEffects = () => {\n    for (const fx of regEffects())"), "");
  check("gap4: preview badge is hostname-gated to vercel.app",
    html.includes("preview — under development") &&
    html.includes("\\.vercel\\.app$"), "");
}

// dom/event seam (2026-12-15 preview smoke): the four editor
// services all died in a real browser while every function-level
// test stayed green — the vendored driver threw at module
// evaluation (`process` does not exist in a browser), so
// window.BACCHUS never landed and each swapped service silently
// answered empty. these checks run the real extracted wiring
// (input/keydown/keyup/click/spinner/rename handlers, real
// showCompletion/renderCompletion/refreshSpinner/refreshDslDoc)
// against a stub dom, and load the driver+tables with no
// `process` global, the way a browser evaluates them.
{
  // the module-load seam itself: fresh evaluation, no process.
  const savedProcess = globalThis.process;
  let browserDriver = null, browserTables = null, loadError = null;
  try {
    delete globalThis.process;
    browserDriver = await import("./assets/bacchus-driver.mjs?browser-sim=1");
    browserTables = await import("./assets/bacchus-tables.mjs?browser-sim=1");
  } catch (e) { loadError = e; }
  finally { globalThis.process = savedProcess; }
  check("browser-sim: driver+tables evaluate with no process global",
    !loadError && typeof browserDriver.continuations === "function" &&
    browserTables.DECLARATION_HASH === tablesHash,
    loadError ? String(loadError) : "");
  check("browser-sim: module script announces bacchus-ready after landing BACCHUS",
    html.includes('window.dispatchEvent(new Event("bacchus-ready"))') &&
    html.includes('window.addEventListener("bacchus-ready"'), "");

  const editor2 = stubElement("textarea");
  const complete2 = stubElement("div");
  const doc2 = stubElement("div");
  const spinner2 = stubElement("div"); spinner2.hidden = true;
  const spinUp2 = stubElement("button"), spinDown2 = stubElement("button");
  const wrap2 = stubElement("div");
  const byId2 = { defList: stubElement("ol"), defSection: stubElement("details"),
                  dslError: stubElement("div") };
  const document2 = { _handlers: {}, body: stubElement("body"),
    createElement(tag) { return stubElement(tag); },
    getElementById(id) { if (!byId2[id]) byId2[id] = stubElement("div"); return byId2[id]; },
    addEventListener(t, fn) { (this._handlers[t] = this._handlers[t] || []).push(fn); },
    execCommand(cmd, ui, text) {
      if (cmd !== "insertText") return false;
      const el = editor2;
      el.value = el.value.slice(0, el.selectionStart) + text + el.value.slice(el.selectionEnd);
      const pos = el.selectionStart + text.length;
      el.setSelectionRange(pos, pos);
      el.fire("input", {}); // the editing engine fires input, like the browser
      return true;
    } };
  const window2 = { _handlers: {},
    addEventListener(t, fn) { (this._handlers[t] = this._handlers[t] || []).push(fn); },
    dispatchEvent(ev) { for (const fn of (this._handlers[ev.type] || [])) fn(ev); return true; } };
  const state2 = { seed: 343, layers: [], definitions: [] };
  const wiringLine = (re) => {
    const m = mainJs.match(re);
    if (!m) throw new Error("wiring not found: " + re);
    return m[0];
  };
  const domPieces = [
    extractLine(mainJs, /let docBlendsOpen = /),
    extractLine(mainJs, /let docArgsOpen = /),
    extractFn(mainJs, "refreshDslDoc"),
    extractFn(mainJs, "caretCoords"),
    extractFn(mainJs, "renderCompletion"),
    extractFn(mainJs, "showCompletion"),
    extractFn(mainJs, "refreshSpinner"),
    extractFn(mainJs, "onDslInput"),
    extractFn(mainJs, "renderDefinitions"),
    extractFn(mainJs, "startRename"),
    wiringLine(/dslTextEl\.addEventListener\("input", onDslInput\);/),
    wiringLine(/if \(typeof window !== "undefined" && window\.addEventListener\)\n\s+window\.addEventListener\("bacchus-ready", \(\) => onDslInput\(\)\);/),
    wiringLine(/dslTextEl\.addEventListener\("scroll", \(\) => \{[^}]*\}\);/),
    wiringLine(/dslTextEl\.addEventListener\("keyup",[^\n]*\n/),
    wiringLine(/dslTextEl\.addEventListener\("click",[^\n]*\n/),
    wiringLine(/dslTextEl\.addEventListener\("focus", refreshSpinner\);/),
    wiringLine(/dslTextEl\.addEventListener\("blur",[^\n]*\n/),
    wiringLine(/dslSpinUpEl\.addEventListener\("mousedown",[^\n]*\n/),
    wiringLine(/dslSpinDownEl\.addEventListener\("mousedown",[^\n]*\n/),
    extract(mainJs, /dslTextEl\.addEventListener\("keydown", \(e\) => /) + ");",
    wiringLine(/document\.addEventListener\("click",[^\n]*\n/),
  ].join("\n");
  const domFactory = new Function("PRESETS", "REGISTRY", "state", "dslTextEl",
    "document", "fetch", "window", "getComputedStyle", "dslCompleteEl",
    "dslDocEl", "dslSpinnerEl", "dslSpinUpEl", "dslSpinDownEl", "dslEditorWrap",
    "const API_BASE = \"https://api.casuconsulto.click\";\n" +
    "function scheduleRender(){}\nfunction scheduleValidate(){}\n" +
    "function scheduleIdeSave(){}\nfunction highlightDSL(){}\n" +
    "function renderLayers(){}\nfunction toast(){}\nfunction scheduleDocs(){}\n" +
    "function $(id) { return document.getElementById(id); }\n" +
    "const dslErrorEl = document.getElementById('dslError');\n" +
    "const dslStatusEl = { textContent: '' };\n" +
    "const dslHighlightEl = { innerHTML: '', scrollTop: 0, scrollLeft: 0 };\n" +
    "const dslGutterEl = { textContent: '', scrollTop: 0 };\n" +
    "let layerSeq = 0;\nlet validateTimer = null;\nlet dslErrorLines = new Set();\n" +
    pieces + "\n" + domPieces +
    "\nreturn { compStateValue: () => compState, renderDefinitions, parseDSL };");
  const dom = domFactory(PRESETS, REGISTRY, state2, editor2, document2,
    fetchStub, window2,
    () => ({ fontFamily: "monospace", fontSize: "14px", lineHeight: "22px", padding: "8px" }),
    complete2, doc2, spinner2, spinUp2, spinDown2, wrap2);
  const key = (k, extra) => {
    const ev = { key: k, code: k === " " ? "Space" : k, prevented: false,
                 preventDefault() { this.prevented = true; }, ...(extra || {}) };
    editor2.fire("keydown", ev);
    return ev;
  };
  const type = (text) => {
    for (const ch of text) {
      const ev = key(ch);
      if (!ev.prevented) {
        const el = editor2;
        el.value = el.value.slice(0, el.selectionStart) + ch + el.value.slice(el.selectionEnd);
        el.setSelectionRange(el.selectionStart + 1, el.selectionStart + 1);
        el.fire("input", {});
      }
      editor2.fire("keyup", {});
    }
  };
  const setEditor = (text, caret) => {
    editor2.value = text;
    editor2.setSelectionRange(caret, caret);
    editor2._focused = true;
  };
  const compLabels = () => complete2.children.map((b) => b.children[0] && b.children[0].textContent);

  // 1. completion appears while typing, tab accepts, focus stays.
  window2.BACCHUS = BACCHUS;
  setEditor("", 0);
  type("layer ch");
  check("dom: completion list appears typing 'layer ch'",
    complete2.classList.contains("on") && compLabels().includes("channel_shift"),
    JSON.stringify(compLabels()));
  const tabEv = key("Tab");
  check("dom: tab accepts completion instead of moving focus",
    tabEv.prevented && editor2.value.startsWith("layer channel_shift") &&
    editor2._focused === true, JSON.stringify(editor2.value));
  setEditor("layer scanli", "layer scanli".length);
  editor2.fire("input", {});
  check("dom: completion offers scanline for 'layer scanli'",
    complete2.classList.contains("on") && compLabels().includes("scanline"),
    JSON.stringify(compLabels()));
  setEditor("layer scanline ba", "layer scanline ba".length);
  editor2.fire("input", {});
  check("dom: completion offers bands for 'layer scanline ba'",
    complete2.classList.contains("on") && compLabels().includes("bands"),
    JSON.stringify(compLabels()));
  setEditor("layer ", 6);
  const csEv = key(" ", { ctrlKey: true });
  check("dom: ctrl+space opens completion explicitly",
    csEv.prevented && complete2.classList.contains("on") && complete2.children.length > 0,
    JSON.stringify(compLabels().slice(0, 4)));

  // late module arrival: typed before BACCHUS landed, ready event
  // refreshes without another keystroke.
  delete window2.BACCHUS;
  setEditor("layer ch", 8);
  editor2.fire("input", {});
  const deadBefore = !complete2.classList.contains("on");
  window2.BACCHUS = BACCHUS;
  window2.dispatchEvent({ type: "bacchus-ready" });
  check("dom: bacchus-ready refresh revives completion for half-typed text",
    deadBefore && complete2.classList.contains("on") &&
    compLabels().includes("channel_shift"), JSON.stringify(compLabels()));

  // 2. docs strip for prim and param names at the caret.
  const docLine = "layer channel_shift amount 0.35 fade screen 35%";
  setEditor(docLine, docLine.indexOf("channel_shift") + 3);
  editor2.fire("click", {});
  check("dom: docs strip shows prim docs with caret in channel_shift",
    doc2.innerHTML.includes("<b>channel_shift</b>") && doc2.innerHTML.length > 60,
    doc2.innerHTML.slice(0, 120));
  setEditor(docLine, docLine.indexOf("amount") + 2);
  editor2.fire("keyup", {});
  check("dom: docs strip shows param docs with caret in amount",
    doc2.innerHTML.includes("channel_shift amount") && doc2.innerHTML.length > 60,
    doc2.innerHTML.slice(0, 120));

  // 3. nudge keys + spinner, through the real keydown handler.
  setEditor(docLine, docLine.indexOf("0.35") + 2);
  editor2.fire("keyup", {});
  check("dom: spinner appears with caret in a number", spinner2.hidden === false, "");
  const upEv = key("ArrowUp");
  check("dom: arrowup nudges 0.35 to 0.36 and is prevented",
    upEv.prevented && editor2.value.includes("amount 0.36"), editor2.value);
  setEditor(docLine, docLine.indexOf("35%") + 1);
  const plusEv = key("+", { shiftKey: true });
  check("dom: + nudges 35% to 36% without inserting a plus (shift types +, not x10)",
    plusEv.prevented && editor2.value.includes("screen 36%") &&
    !editor2.value.includes("+"), editor2.value);
  setEditor(docLine, docLine.indexOf("35%") + 1);
  key("+", { shiftKey: true, code: "NumpadAdd" });
  check("dom: numpad shift-+ still steps x10 to 45%",
    editor2.value.includes("screen 45%"), editor2.value);
  const fracLine = "layer channel_shift amount 1/4 fade screen 1/8";
  setEditor(fracLine, fracLine.indexOf("1/8") + 1);
  key("ArrowUp");
  check("dom: arrowup nudges 1/8 an eighth to 1/4",
    editor2.value.includes("screen 1/4"), editor2.value);
  setEditor(fracLine, fracLine.indexOf("1/4") + 1);
  key("ArrowUp");
  check("dom: arrowup nudges 1/4 by its written denominator to 1/2 (pre-swap parity)",
    editor2.value.includes("amount 1/2"), editor2.value);

  // 4. panel rename: button opens the inline field, enter commits
  // definition + every use.
  const renText = "alias soft blur radius 8\nlayer soft fade normal\n" +
                  "layer soft fade screen 50%\nlayer soft fade difference\n";
  setEditor(renText, 0);
  state2.definitions = dom.parseDSL(renText, 343).definitions;
  dom.renderDefinitions();
  const renBtn = descendants(byId2.defList)
    .find((el) => el.tagName === "BUTTON" && el.textContent === "rename");
  check("dom: definitions panel renders a rename button", !!renBtn, "");
  if (renBtn) {
    renBtn.fire("click", {});
    const input = descendants(byId2.defList)
      .find((el) => el.className === "rename-input");
    check("dom: rename button opens inline field with current name",
      !!input && input.value === "soft" && input._focused === true,
      input ? JSON.stringify(input.value) : "no input");
    if (input) {
      input.value = "mist";
      input.fire("keydown", { key: "Enter", preventDefault() {} });
      check("dom: panel rename rewrites definition + all three uses",
        editor2.value === renText.replaceAll("soft", "mist"),
        JSON.stringify(editor2.value));
    }
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

