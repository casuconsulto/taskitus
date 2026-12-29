// api/dashboard/_lib.js — shared helpers for the dashboard api.
// mirrors api/bouncer/_lib.js exactly in structure and behaviour, adapted
// for the dashboard project: DASHBOARD_* env names, dashboard_session
// cookie, dashboard:data kv key. zero dependencies: kv goes through the
// upstash rest api with global fetch, so there is no persistent tcp socket
// anywhere in serverless, and no npm install step. works with vercel kv
// (KV_REST_API_*) or a plain upstash redis database (UPSTASH_REDIS_REST_*).
//
// env:
//   KV_REST_API_URL / UPSTASH_REDIS_REST_URL
//   KV_REST_API_TOKEN / UPSTASH_REDIS_REST_TOKEN
//   DASHBOARD_REFRESH_TOKEN  — bearer token for the ingest route
//   DASHBOARD_UI_PASSCODE_HASH — sha256 hex of the ui passcode (preferred)
//   DASHBOARD_UI_SECRET      — hmac secret for session cookies (falls back
//                              to the passcode hash)

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAX_BODY_BYTES = 256 * 1024;
const MAX_DASHBOARD_BODY_BYTES = 1024 * 1024; // 1 MB cap on ingest bodies
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24h

const DASHBOARD_DATA_KEY = 'dashboard:data'; // legacy blob, read-only migration fallback (dec 18, 2026)
const DASHBOARD_FALLBACK_KEY = 'dashboard:fallback'; // last-good sections, ingest-merged
const DASHBOARD_SHARED_KEY = 'dashboard:shared'; // shared-section override row
const SESSION_COOKIE_NAME = 'dashboard_session';
const SESSION_COOKIE_PATH = '/api/dashboard';

// ---------------------------------------------------------------- kv ---

function kvConfig() {
  const url = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, '');
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
  return { url, token };
}

function kvConfigured() {
  const { url, token } = kvConfig();
  return Boolean((url && token) || process.env.DASHBOARD_STORE_FILE);
}

// file-store kv (dec 18 2026 vercel exit): upstash creds were
// secret-type vercel env, unrecoverable on pull. when
// DASHBOARD_STORE_FILE is set and no kv creds exist, GET/SET
// (incl. SET ... EX) run against a json file, atomic rename.
let storeCache = null;
let storeStamp = null; // {mtimeMs, size} of the file storeCache came from
function storeLoad() {
  const file = process.env.DASHBOARD_STORE_FILE;
  let stamp = null;
  try {
    const st = fs.statSync(file);
    stamp = { mtimeMs: st.mtimeMs, size: st.size };
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  // external replace (tenant flip copy, restore) must win over a
  // resident cache: a stale cache saved later erases whatever
  // landed on disk after this process loaded (passkeys included,
  // oz 2026-12-26). reload whenever the file stamp moved.
  if (storeCache && stamp && storeStamp
      && stamp.mtimeMs === storeStamp.mtimeMs
      && stamp.size === storeStamp.size) return storeCache;
  if (!stamp) { storeCache = {}; storeStamp = null; return storeCache; }
  // corrupt store is a refusal, never an empty store: treating
  // parse failure as {} then saving wipes every key.
  try {
    storeCache = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw Object.assign(new Error('dashboard store corrupt'),
      { status: 503 });
  }
  if (!storeCache || typeof storeCache !== 'object') {
    throw Object.assign(new Error('dashboard store corrupt'),
      { status: 503 });
  }
  storeStamp = stamp;
  return storeCache;
}
function storeSave() {
  const file = process.env.DASHBOARD_STORE_FILE;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(storeCache), { mode: 0o600 });
  fs.renameSync(tmp, file);
  const st = fs.statSync(file);
  storeStamp = { mtimeMs: st.mtimeMs, size: st.size };
}
function fileKv(command) {
  const store = storeLoad();
  const [op, key, value, exFlag, exSec] = command;
  if (op === 'GET') {
    const entry = store[key];
    if (!entry) return null;
    if (entry.exp && entry.exp < Date.now()) { delete store[key]; storeSave(); return null; }
    return entry.value;
  }
  if (op === 'SET') {
    store[key] = { value: String(value) };
    if (exFlag === 'EX' && exSec) store[key].exp = Date.now() + Number(exSec) * 1000;
    storeSave();
    return 'OK';
  }
  if (op === 'DEL') { const had = key in store; delete store[key]; storeSave(); return had ? 1 : 0; }
  throw Object.assign(new Error(`unsupported kv command ${op}`), { status: 501 });
}

// run one or more redis commands via the rest pipeline endpoint.
// commands: array of arrays, e.g. [['SET','dashboard:data','{...}'],['GET','dashboard:data']]
// returns the array of `result` values, in order.
async function kvPipeline(commands) {
  const { url, token } = kvConfig();
  if ((!url || !token) && process.env.DASHBOARD_STORE_FILE) {
    return commands.map((c) => fileKv(c));
  }
  if (!url || !token) throw Object.assign(new Error('kv not configured'), { status: 503 });
  const res = await fetch(`${url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
  });
  if (!res.ok) throw Object.assign(new Error(`kv pipeline failed: ${res.status}`), { status: 502 });
  const data = await res.json();
  if (data.error) throw Object.assign(new Error(`kv error: ${data.error}`), { status: 502 });
  return (Array.isArray(data) ? data : [data]).map((r) => (r && 'result' in r ? r.result : r));
}

async function kv(...command) {
  const [result] = await kvPipeline([command]);
  return result;
}

// ---------------------------------------------------------------- http ---

function sendJson(res, status, obj) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json(obj);
}

function sendError(res, status, message) {
  sendJson(res, status, { ok: false, error: message });
}

// read a json body. vercel pre-parses req.body for application/json, but
// fall back to reading the stream so the handlers also work under `vercel dev`
// and plain node. maxBytes caps the streamed body (default 256 KB; the
// ingest route passes 1 MB).
async function readJson(req, maxBytes = MAX_BODY_BYTES) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') return req.body ? JSON.parse(req.body) : {};
    if (typeof req.body === 'object') return req.body;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  return JSON.parse(raw);
}

// ------------------------------------------------------------- auth ---

function timingSafeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function sessionSecret() {
  return (
    process.env.DASHBOARD_UI_SECRET ||
    process.env.DASHBOARD_UI_PASSCODE_HASH ||
    ''
  );
}

function signSession(exp) {
  const payload = Buffer.from(JSON.stringify({ v: 1, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySession(token) {
  if (!token || !sessionSecret()) return false;
  const [payload, sig] = String(token).split('.');
  if (!payload || !sig) return false;
  const want = crypto.createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
  if (!timingSafeEqual(sig, want)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data.v === 1 && typeof data.exp === 'number' && data.exp > Date.now();
  } catch {
    return false;
  }
}

function sessionCookie(token, req) {
  const secure = isHttps(req) ? '; Secure' : '';
  return `${SESSION_COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=${SESSION_COOKIE_PATH}; Max-Age=${SESSION_TTL_MS / 1000}${secure}`;
}

function clearSessionCookie(req) {
  const secure = isHttps(req) ? '; Secure' : '';
  return `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=${SESSION_COOKIE_PATH}; Max-Age=0${secure}`;
}

function isHttps(req) {
  const proto = req.headers['x-forwarded-proto'] || '';
  const host = req.headers.host || '';
  return proto === 'https' || (!host.startsWith('localhost') && !host.startsWith('127.'));
}

// the ui session: cookie first, bearer session token as a fallback.
function authedUi(req) {
  const cookies = parseCookies(req);
  if (verifySession(cookies[SESSION_COOKIE_NAME])) return true;
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ') && verifySession(auth.slice(7).trim())) return true;
  return false;
}

function requireUi(req, res) {
  if (authedUi(req)) return true;
  sendError(res, 401, 'unauthorized');
  return false;
}

// the ingest bearer token: DASHBOARD_REFRESH_TOKEN, timing-safe compare.
function authedRefresh(req) {
  const token = process.env.DASHBOARD_REFRESH_TOKEN || '';
  if (!token) return false;
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return false;
  return timingSafeEqual(auth.slice(7).trim(), token);
}

// travel-read bearer: DASHBOARD_TRAVEL_TOKEN, timing-safe compare.
// scoped to GET /api/dashboard/travel only; grants nothing else.
function authedTravel(req) {
  const token = process.env.DASHBOARD_TRAVEL_TOKEN || '';
  if (!token) return false;
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return false;
  return timingSafeEqual(auth.slice(7).trim(), token);
}

function requireRefresh(req, res) {
  if (authedRefresh(req)) return true;
  sendError(res, 401, 'unauthorized');
  return false;
}

function passcodeMatches(passcode) {
  if (typeof passcode !== 'string') return false;
  // copy-paste hardening (dec 11, 2026): a pasted passcode often carries
  // leading/trailing whitespace or a trailing newline. the passcode itself
  // never starts or ends with whitespace, so trim before hashing — the
  // client trims too; this is the belt to its suspenders.
  const code = passcode.trim();
  if (!code) return false;
  const hash = process.env.DASHBOARD_UI_PASSCODE_HASH;
  if (hash) {
    const digest = crypto.createHash('sha256').update(code).digest('hex');
    return timingSafeEqual(digest, hash.toLowerCase());
  }
  return false;
}

module.exports = {
  MAX_BODY_BYTES, MAX_DASHBOARD_BODY_BYTES, SESSION_TTL_MS,
  DASHBOARD_DATA_KEY, DASHBOARD_FALLBACK_KEY, DASHBOARD_SHARED_KEY,
  SESSION_COOKIE_NAME, SESSION_COOKIE_PATH,
  kv, kvPipeline, kvConfigured,
  sendJson, sendError, readJson,
  timingSafeEqual, parseCookies, signSession, verifySession,
  sessionCookie, clearSessionCookie, isHttps,
  authedUi, requireUi, authedRefresh, requireRefresh, authedTravel, passcodeMatches,
  sessionSecret,
};
