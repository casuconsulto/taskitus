// tests for negotiated model selection + provider preference in
// api/respond.js (mocked list; port of tests/test_model_negotiation.py)
// plus http surface parity. run: bun tests/test-model-negotiation.mjs
import assert from "node:assert";
import * as respond from "../api/respond.js";

const FAKE_MODELS = [
  { name: "models/gemini-9-flash-lite-image", supportedGenerationMethods: ["generateContent"], inputTokenLimit: 1048576, outputTokenLimit: 65536 },
  { name: "models/gemini-9-flash-tts", supportedGenerationMethods: ["generateContent"], inputTokenLimit: 1048576, outputTokenLimit: 65536 },
  { name: "models/gemini-9-embedding", supportedGenerationMethods: ["embedContent"], inputTokenLimit: 2048, outputTokenLimit: 1 },
  { name: "models/gemini-flash-latest", supportedGenerationMethods: ["generateContent"], inputTokenLimit: 1048576, outputTokenLimit: 65536 },
  { name: "models/other-family-flash-lite", supportedGenerationMethods: ["generateContent"], inputTokenLimit: 1048576, outputTokenLimit: 65536 },
  { name: "models/gemini-9-pro", supportedGenerationMethods: ["generateContent"], inputTokenLimit: 131072, outputTokenLimit: 8192 },
  { name: "models/gemini-9-plain", supportedGenerationMethods: ["generateContent"], inputTokenLimit: 262144, outputTokenLimit: 8192 },
  { name: "models/gemini-9-flash", supportedGenerationMethods: ["generateContent", "countTokens"], inputTokenLimit: 1048576, outputTokenLimit: 65536 },
  { name: "models/gemini-9-flash-lite", supportedGenerationMethods: ["generateContent"], inputTokenLimit: 1048576, outputTokenLimit: 65536 },
  { name: "models/gemini-8-flash-lite", supportedGenerationMethods: ["generateContent"], inputTokenLimit: 32768, outputTokenLimit: 1024 },
];

const resetCache = () => { respond.modelCache.models = null; respond.modelCache.fetchedAt = 0; };
const collect = async (gen) => { const out = []; for await (const e of gen) out.push(e); return out; };

function testRankingAndFilters() {
  const rank = respond.rankGeminiModels;
  assert.deepEqual(rank(FAKE_MODELS, 131072, 8192),
    ["gemini-9-flash-lite", "gemini-9-flash", "gemini-9-plain", "gemini-9-pro"]);
  assert.equal(rank(FAKE_MODELS)[0], "gemini-8-flash-lite");
  assert.deepEqual(rank(FAKE_MODELS, 1e9, 0), []);
  assert.deepEqual(rank([]), []);
  assert.deepEqual(rank(null), []);
  console.log("ranking/filters ok");
}

async function testPinWinsAndSurvivesListOutage() {
  respond.deps.fetchGeminiModels = async () => FAKE_MODELS;
  resetCache();
  const got = await respond.negotiatedModels("k", {
    pins: ["operator-pin"],
    minInputTokens: respond.MIN_INPUT_TOKENS,
    minOutputTokens: respond.MIN_OUTPUT_TOKENS,
  });
  assert.equal(got[0], "operator-pin");
  assert.equal(got[1], "gemini-9-flash-lite");
  respond.deps.fetchGeminiModels = async () => { throw new Error("list endpoint down"); };
  resetCache();
  assert.deepEqual(await respond.negotiatedModels("k", { pins: ["operator-pin"] }),
    ["operator-pin"]);
  console.log("pin wins ok");
}

async function testLoudFailureWithoutPin() {
  respond.deps.fetchGeminiModels = async (key) => {
    throw new Error(`GET https://example.invalid/models?key=${key} failed`);
  };
  resetCache();
  await assert.rejects(respond.negotiatedModels("sekrit-key"), (e) => {
    assert.match(e.message, /negotiation failed/);
    assert.ok(!e.message.includes("sekrit-key"), "key leaked into error");
    return true;
  });
  respond.deps.fetchGeminiModels = async () => [];
  resetCache();
  await assert.rejects(respond.negotiatedModels("k"), /no advertised/);
  console.log("loud failure ok");
}

async function testCache() {
  let calls = 0;
  respond.deps.fetchGeminiModels = async () => { calls++; return FAKE_MODELS; };
  resetCache();
  await respond.negotiatedModels("k");
  await respond.negotiatedModels("k");
  assert.equal(calls, 1);
  console.log("cache ok");
}

async function testStreamFallsThrough() {
  respond.deps.fetchGeminiModels = async () => FAKE_MODELS;
  resetCache();
  process.env.GEMINI_API_KEY = "k";
  delete process.env.GEMINI_MODEL;
  delete process.env.HARNESS_TOKEN;
  const tried = [];
  respond.deps.streamingCall = async function* (apiKey, payload, model) {
    tried.push(model);
    if (model === "gemini-9-flash-lite") throw new Error("404 retired");
    yield "hello ";
  };
  respond.deps.nonstreamingCall = async () => { throw new Error("404 retired"); };
  const events = await collect(respond.queryMirrorStream([], "hi"));
  assert.deepEqual(tried, ["gemini-9-flash-lite", "gemini-9-flash"]);
  assert.deepEqual(events, [["served", "gemini/gemini-9-flash"], ["delta", "hello "]]);
  process.env.GEMINI_MODEL = "operator-pin";
  tried.length = 0;
  await collect(respond.queryMirrorStream([], "hi"));
  assert.equal(tried[0], "operator-pin");
  delete process.env.GEMINI_MODEL;
  console.log("stream fallthrough ok");
}

async function testNegotiationFailureIsErrorEvent() {
  respond.deps.fetchGeminiModels = async () => { throw new Error("down"); };
  resetCache();
  process.env.GEMINI_API_KEY = "k";
  delete process.env.GEMINI_MODEL;
  delete process.env.HARNESS_TOKEN;
  const events = await collect(respond.queryMirrorStream([], "hi"));
  assert.equal(events.length, 1);
  assert.equal(events[0][0], "error");
  assert.match(events[0][1], /negotiation failed/);
  console.log("error event ok");
}

async function testHarnessPreferredThenFallback() {
  respond.deps.fetchGeminiModels = async () => FAKE_MODELS;
  resetCache();
  process.env.GEMINI_API_KEY = "k";
  process.env.HARNESS_TOKEN = "t";
  delete process.env.GEMINI_MODEL;
  respond.deps.harnessCall = async () => ["ultra reply", "nvidia-ultra/some-model"];
  let events = await collect(respond.queryMirrorStream([], "hi"));
  assert.deepEqual(events, [["served", "nvidia-ultra/some-model"], ["delta", "ultra reply"]]);
  respond.deps.harnessCall = async () => { throw new Error("ultra timed out"); };
  respond.deps.streamingCall = async function* () { yield "gemini reply"; };
  events = await collect(respond.queryMirrorStream([], "hi"));
  assert.equal(events[0][0], "served");
  assert.ok(events[0][1].startsWith("gemini/"));
  assert.deepEqual(events[1], ["delta", "gemini reply"]);
  process.env.GEMINI_MODEL = "operator-pin";
  respond.deps.harnessCall = async () => { throw new Error("harness must not run when pin set"); };
  events = await collect(respond.queryMirrorStream([], "hi"));
  assert.deepEqual(events[0], ["served", "gemini/operator-pin"]);
  delete process.env.GEMINI_MODEL;
  delete process.env.HARNESS_TOKEN;
  console.log("harness preference/fallback/pin ok");
}

async function testHttpSurface() {
  const get = (path) => respond.handleApi(new Request(`http://x${path}`));
  let resp = await get("/healthz");
  assert.equal(resp.status, 200);
  assert.equal(await resp.text(), '{"status": "ok", "service": "markus-mirror"}');
  resp = await get("/api/respond");
  assert.equal(resp.status, 200);
  assert.match(await resp.text(), /markus mirror endpoint/);
  const post = (body) => respond.handleApi(new Request("http://x/api/respond", {
    method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
  }));
  resp = await post("{nope");
  assert.equal(resp.status, 400);
  assert.equal(await resp.text(), '{"error": "bad json"}');
  resp = await post({ prompt: "  " });
  assert.equal(resp.status, 400);
  assert.equal(await resp.text(), '{"error": "prompt is required"}');
  // offline: no harness token, no gemini key -> error event + [DONE], no served header
  delete process.env.HARNESS_TOKEN;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_MODEL;
  resp = await post({ prompt: "hi", history: "not-a-list" });
  assert.equal(resp.status, 200);
  assert.equal(resp.headers.get("content-type"), "text/event-stream");
  assert.equal(resp.headers.get("x-markus-served"), null);
  const text = await resp.text();
  assert.match(text, /data: \{"error": "the mirror is offline/);
  assert.ok(text.endsWith("data: [DONE]\n\n"));
  // served header rides the sse response
  process.env.HARNESS_TOKEN = "t";
  respond.deps.harnessCall = async () => ["reply", "nvidia-ultra/m"];
  resp = await post({ prompt: "hi" });
  assert.equal(resp.headers.get("x-markus-served"), "nvidia-ultra/m");
  assert.equal(await resp.text(),
    'data: {"served": "nvidia-ultra/m"}\n\ndata: {"delta": "reply"}\n\ndata: [DONE]\n\n');
  delete process.env.HARNESS_TOKEN;
  console.log("http surface ok");
}

testRankingAndFilters();
await testPinWinsAndSurvivesListOutage();
await testLoudFailureWithoutPin();
await testCache();
await testStreamFallsThrough();
await testNegotiationFailureIsErrorEvent();
await testHarnessPreferredThenFallback();
await testHttpSurface();
console.log("all tests passed");
