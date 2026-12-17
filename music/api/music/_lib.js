// api/music/_lib.js — shared helpers for the music notes api.
// mirrors api/dashboard/_lib.js in structure and behaviour, adapted for
// the music project: MUSIC_* env names, music_session cookie, music:notes:
// kv prefix. zero dependencies: kv goes through the upstash rest api with
// global fetch, so there is no persistent tcp socket anywhere in
// serverless, and no npm install step.
//
// env:
//   KV_REST_API_URL / UPSTASH_REDIS_REST_URL
//   KV_REST_API_TOKEN / UPSTASH_REDIS_REST_TOKEN
//   MUSIC_UI_PASSCODE_HASH — sha256 hex of the ui passcode
//   MUSIC_UI_SECRET        — hmac secret for session cookies (falls back
//                           to the passcode hash, then to a generated
//                           secret persisted in the store — see
//                           ensureSessionSecret)
//   MUSIC_KV_FILE          — file-store path used when no kv env is set
//                           (the api-box/caddy serving path has no kv
//                           env; dec 17, 2026). defaults to
//                           <tmpdir>/music-explorer-kv.json. when kv
//                           env IS set, kv wins and the file is unused.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX_BODY_BYTES = 256 * 1024;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24h

const NOTES_KEY_PREFIX = 'music:notes:';
const PASSKEY_CREDENTIALS_KEY = 'music:passkey:credentials';
const PASSKEY_CHALLENGE_PREFIX = 'music:passkey:challenge:';
const SESSION_SECRET_KEY = 'music:session-secret';
const SESSION_COOKIE_NAME = 'music_session';
const SESSION_COOKIE_PATH = '/api/music';

// ---------------------------------------------------------------- kv ---

function kvConfig() {
  const url = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, '');
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
  return { url, token };
}

function kvConfigured() {
  // always true: without kv env the file store below takes over, so
  // handlers never 503 just because the serving path lacks kv env.
  return true;
}

function kvEnvConfigured() {
  const { url, token } = kvConfig();
  return Boolean(url && token);
}

// ---------------------------------------------------------- file kv ---
// minimal redis-shaped fallback (GET/SET/GETDEL/SCAN) over one json
// file, used only when no kv env is configured. values are strings,
// EX is honoured. the whole file is read+rewritten per command —
// this store holds notes/passkey registry/challenges, all small.

function kvFilePath() {
  return process.env.MUSIC_KV_FILE
    || path.join(os.tmpdir(), 'music-explorer-kv.json');
}

function kvFileLoad() {
  try {
    const data = JSON.parse(fs.readFileSync(kvFilePath(), 'utf8'));
    return data && typeof data === 'object' ? data : {};
  } catch { return {}; }
}

function kvFileSave(data) {
  const file = kvFilePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

function kvFileCommand(data, command) {
  const [op, key, value, ...rest] = command.map((c) => String(c));
  const now = Date.now();
  const live = (k) => {
    const entry = data[k];
    if (!entry) return null;
    if (entry.exp && entry.exp <= now) { delete data[k]; return null; }
    return entry;
  };
  switch (op.toUpperCase()) {
    case 'GET': { const e = live(key); return e ? e.v : null; }
    case 'GETDEL': { const e = live(key); delete data[key]; return e ? e.v : null; }
    case 'DEL': { const had = live(key) ? 1 : 0; delete data[key]; return had; }
    case 'SET': {
      const entry = { v: value };
      const exAt = rest.findIndex((r) => r.toUpperCase() === 'EX');
      if (exAt >= 0) entry.exp = now + Number(rest[exAt + 1]) * 1000;
      data[key] = entry;
      return 'OK';
    }
    default:
      throw Object.assign(new Error(`file kv: unsupported command ${op}`), { status: 502 });
  }
}

function kvFilePipeline(commands) {
  const data = kvFileLoad();
  const results = commands.map((c) => kvFileCommand(data, c));
  kvFileSave(data);
  return results;
}

function kvFileScan(matchPrefix) {
  const data = kvFileLoad();
  const now = Date.now();
  const keys = Object.keys(data).filter((k) => {
    const entry = data[k];
    return k.startsWith(matchPrefix) && !(entry.exp && entry.exp <= now);
  });
  return ['0', keys];
}

// run one or more redis commands via the rest pipeline endpoint.
// commands: array of arrays, e.g. [['SET','music:notes:1','{...}'],['GET','music:notes:1']]
// returns the array of `result` values, in order.
async function kvPipeline(commands) {
  const { url, token } = kvConfig();
  if (!url || !token) return kvFilePipeline(commands);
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

// one raw rest call for commands the pipeline shape does not cover (SCAN).
async function kvRaw(path) {
  const { url, token } = kvConfig();
  if (!url || !token) {
    // only SCAN goes through kvRaw: /scan/<cursor>/match/<enc>/count/<n>
    const m = /^\/scan\/\d+\/match\/([^/]+)\/count\/\d+$/.exec(path);
    if (!m) throw Object.assign(new Error('file kv: unsupported raw path'), { status: 502 });
    const pattern = decodeURIComponent(m[1]);
    return kvFileScan(pattern.replace(/\*$/, ''));
  }
  const res = await fetch(`${url}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw Object.assign(new Error(`kv request failed: ${res.status}`), { status: 502 });
  const data = await res.json();
  if (data.error) throw Object.assign(new Error(`kv error: ${data.error}`), { status: 502 });
  return data.result;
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
// and plain node.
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
    process.env.MUSIC_UI_SECRET ||
    process.env.MUSIC_UI_PASSCODE_HASH ||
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

function passcodeMatches(passcode) {
  if (typeof passcode !== 'string' || !passcode) return false;
  const hash = process.env.MUSIC_UI_PASSCODE_HASH;
  if (hash) {
    const digest = crypto.createHash('sha256').update(passcode).digest('hex');
    return timingSafeEqual(digest, hash.toLowerCase());
  }
  return false;
}

// when neither MUSIC_UI_SECRET nor the passcode hash is configured
// (the passcode hash was removed from prod env dec 7, 2026), a
// passkey-minted cookie would sign with an empty secret and never
// verify. generate one secret, persist it in the store, and pin it
// into the process env so sign/verify agree across restarts.
async function ensureSessionSecret() {
  if (sessionSecret()) return sessionSecret();
  let secret = await kv('GET', SESSION_SECRET_KEY);
  if (!secret) {
    secret = crypto.randomBytes(32).toString('hex');
    await kv('SET', SESSION_SECRET_KEY, secret);
    // a racing instance may have won; prefer the stored value
    secret = (await kv('GET', SESSION_SECRET_KEY)) || secret;
  }
  process.env.MUSIC_UI_SECRET = secret;
  return secret;
}

// mint the same session the passcode mints; sets the cookie.
async function mintSession(req, res) {
  await ensureSessionSecret();
  const exp = Date.now() + SESSION_TTL_MS;
  const token = signSession(exp);
  res.setHeader('Set-Cookie', sessionCookie(token, req));
  return { exp };
}

module.exports = {
  MAX_BODY_BYTES, SESSION_TTL_MS,
  NOTES_KEY_PREFIX, PASSKEY_CREDENTIALS_KEY, PASSKEY_CHALLENGE_PREFIX,
  SESSION_COOKIE_NAME, SESSION_COOKIE_PATH,
  kv, kvPipeline, kvRaw, kvConfigured, kvEnvConfigured,
  sendJson, sendError, readJson,
  timingSafeEqual, parseCookies, signSession, verifySession,
  sessionCookie, clearSessionCookie, isHttps,
  authedUi, requireUi, passcodeMatches, ensureSessionSecret, mintSession,
};
