// api/music/_passkey.js — webauthn passkey login for oz (dec 17, 2026).
//
// passkey sign-in alongside the passcode on the music explorer, per
// oz's passkey-everywhere ruling; the passcode (_auth.js) stays as
// the fallback and as the enrollment bootstrap. a passkey login
// mints the SAME music_session cookie as the passcode, so downstream
// consumers see no difference. adapted from the player's
// api/player/_passkey.js (58558d71) — same zero-dependency node
// crypto verification: ES256/EdDSA/RS256, attestation none + packed
// self, clientData type/challenge/origin/crossOrigin, rpIdHash,
// UP+UV, signCount monotonic.
//
// routes (public urls; vercel.json rewrites + router pathname
// fallback for the api-box/caddy serving path):
//   POST /api/music/auth/passkey/options
//   POST /api/music/auth/passkey
//   POST /api/music/auth/passkey/enroll/options   { passcode } | session
//   POST /api/music/auth/passkey/enroll           { passcode } | session
//
// rp_id is the property host itself (oz 2026-12-22: shared apex rp
// casuconsulto.click superseded — same rp + same user handle = one
// resident slot, enrolling one surface overwrites another).
// music and music.preview are separate rps; residentKey required,
// transports [internal, hybrid] preserved end-to-end. records are
// keyed by rp_id; ceremonies/exclude scoped per rp; login is
// discoverable (empty allow_credentials). legacy apex records and
// records with no rp_id are excluded — login-options counts them
// as legacy_rp_credentials so the ui can say re-enroll via
// passcode honestly; enroll-options does not exclude them, so the
// same authenticator can mint this host's credential. (records
// enrolled under the pre-apex music host rp match this rp again
// and work as-is.) MUSIC_PASSKEY_ORIGINS replaces the allowlist.
// storage is the store the music api already uses (lib.kv — file
// store on the shim box when no kv env, see _lib.js):
//   music:passkey:credentials, music:passkey:challenge:<sha256>
'use strict';

const crypto = require('crypto');
const lib = require('./_lib');

const TIMEOUT_MS = 120000;
const CHALLENGE_TTL_SECONDS = 300;
const DEFAULT_ORIGIN = 'https://music.casuconsulto.click';
const APEX_RP_ID = 'casuconsulto.click'; // legacy only, never issued
// cross-device transports every descriptor carries, unioned with
// whatever the authenticator reported at enrollment, so desktop
// offers the hybrid (qr) path to a phone instead of local-only.
const CROSS_DEVICE_TRANSPORTS = ['internal', 'hybrid'];
function unionTransports(reported) {
  const out = [...CROSS_DEVICE_TRANSPORTS];
  if (Array.isArray(reported)) {
    for (const t of reported) {
      if (typeof t === 'string' && t.length <= 32 && !out.includes(t)) out.push(t);
    }
  }
  return out.slice(0, 8);
}
const DEFAULT_ORIGINS = [
  'https://music.casuconsulto.click',
  'https://music.preview.casuconsulto.click',
];
const PUB_KEY_CRED_PARAMS = [
  { type: 'public-key', alg: -7 },   // ES256
  { type: 'public-key', alg: -8 },   // EdDSA
  { type: 'public-key', alg: -257 }, // RS256
];

// ---- b64url ---------------------------------------------------------

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

function unb64url(value, what) {
  if (typeof value !== 'string' || !value || value.length > 16384
      || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) {
    throw Object.assign(new Error(`passkey: bad ${what}`), { status: 400 });
  }
  return Buffer.from(value, 'base64url');
}

// ---- origin / rp ----------------------------------------------------

function allowedOrigins() {
  const env = (process.env.MUSIC_PASSKEY_ORIGINS || '').trim();
  if (env) return env.split(',').map((s) => s.trim()).filter(Boolean);
  return DEFAULT_ORIGINS;
}

// -> { origin, rp_id } or null when the Origin header names a site
// that may not use these passkeys.
function rpIdForHostname(hostname) {
  // per-host rp: the allowlisted origin's hostname is the rp.
  return hostname;
}

function resolveOrigin(req) {
  const header = req.headers && (req.headers.origin || req.headers.Origin);
  if (!header) return { origin: DEFAULT_ORIGIN, rp_id: rpIdForHostname(new URL(DEFAULT_ORIGIN).hostname) };
  let url;
  try { url = new URL(String(header)); } catch (e) { return null; }
  const origin = url.origin;
  const isLocal = url.protocol === 'http:'
    && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  if (!isLocal && !allowedOrigins().includes(origin)) return null;
  return { origin, rp_id: rpIdForHostname(url.hostname) };
}

// ---- minimal cbor decoder -------------------------------------------
// attestation objects + COSE keys only: definite and indefinite
// lengths, int/text/bytes/array/map, simple + float. maps keep their
// integer keys (JS Map) because COSE labels are ints.

function cborDecode(buf, offset) {
  let pos = offset || 0;
  function readByte() {
    if (pos >= buf.length) throw new Error('cbor: truncated');
    return buf[pos++];
  }
  function readArg(ai) {
    if (ai < 24) return ai;
    if (ai === 24) return readByte();
    if (ai === 25) { const v = buf.readUInt16BE(pos); pos += 2; return v; }
    if (ai === 26) { const v = buf.readUInt32BE(pos); pos += 4; return v; }
    if (ai === 27) {
      const v = buf.readBigUInt64BE(pos); pos += 8;
      if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('cbor: int too large');
      return Number(v);
    }
    throw new Error('cbor: bad additional info');
  }
  function decode() {
    const initial = readByte();
    const major = initial >> 5;
    const ai = initial & 0x1f;
    switch (major) {
      case 0: return readArg(ai);
      case 1: return -1 - readArg(ai);
      case 2:
      case 3: {
        if (ai === 31) { // indefinite: chunks until break
          const parts = [];
          while (buf[pos] !== 0xff) parts.push(decode());
          pos += 1;
          return major === 2 ? Buffer.concat(parts) : parts.join('');
        }
        const len = readArg(ai);
        const slice = buf.subarray(pos, pos + len);
        if (slice.length !== len) throw new Error('cbor: truncated string');
        pos += len;
        return major === 2 ? Buffer.from(slice) : slice.toString('utf8');
      }
      case 4: {
        const out = [];
        if (ai === 31) {
          while (buf[pos] !== 0xff) out.push(decode());
          pos += 1;
        } else {
          const len = readArg(ai);
          for (let i = 0; i < len; i += 1) out.push(decode());
        }
        return out;
      }
      case 5: {
        const out = new Map();
        if (ai === 31) {
          while (buf[pos] !== 0xff) { const k = decode(); out.set(k, decode()); }
          pos += 1;
        } else {
          const len = readArg(ai);
          for (let i = 0; i < len; i += 1) { const k = decode(); out.set(k, decode()); }
        }
        return out;
      }
      case 6: readArg(ai); return decode(); // tag: value follows
      case 7: {
        if (ai === 20) return false;
        if (ai === 21) return true;
        if (ai === 22 || ai === 23) return null;
        if (ai === 25) { const v = buf.readUInt16BE(pos); pos += 2; return halfToFloat(v); }
        if (ai === 26) { const v = buf.readFloatBE(pos); pos += 4; return v; }
        if (ai === 27) { const v = buf.readDoubleBE(pos); pos += 8; return v; }
        if (ai === 24) { readByte(); return null; }
        throw new Error('cbor: bad simple value');
      }
      default: throw new Error('cbor: bad major type');
    }
  }
  const value = decode();
  return { value, next: pos };
}

function halfToFloat(h) {
  const sign = (h >> 15) & 1 ? -1 : 1;
  const exp = (h >> 10) & 0x1f;
  const frac = h & 0x3ff;
  if (exp === 0) return sign * (frac / 1024) * Math.pow(2, -14);
  if (exp === 31) return frac ? NaN : sign * Infinity;
  return sign * (1 + frac / 1024) * Math.pow(2, exp - 15);
}

// ---- COSE key -> JWK ------------------------------------------------

function coseToJwk(cose) {
  if (!(cose instanceof Map)) throw new Error('passkey: cose key is not a map');
  const kty = cose.get(1);
  const alg = cose.get(3);
  const bytes = (label) => {
    const v = cose.get(label);
    if (!Buffer.isBuffer(v) || !v.length) throw new Error('passkey: cose key missing field');
    return b64url(v);
  };
  let jwk;
  if (kty === 2) { // EC2
    const crv = cose.get(-1);
    if (crv !== 1) throw new Error('passkey: unsupported ec curve');
    jwk = { kty: 'EC', crv: 'P-256', x: bytes(-2), y: bytes(-3) };
    if (alg !== undefined && alg !== -7) throw new Error('passkey: ec key alg is not ES256');
    return { jwk, alg: -7 };
  }
  if (kty === 1) { // OKP
    if (cose.get(-1) !== 6) throw new Error('passkey: unsupported okp curve');
    jwk = { kty: 'OKP', crv: 'Ed25519', x: bytes(-2) };
    if (alg !== undefined && alg !== -8) throw new Error('passkey: okp key alg is not EdDSA');
    return { jwk, alg: -8 };
  }
  if (kty === 3) { // RSA
    jwk = { kty: 'RSA', n: bytes(-1), e: bytes(-2) };
    if (alg !== undefined && alg !== -257) throw new Error('passkey: rsa key alg is not RS256');
    return { jwk, alg: -257 };
  }
  throw new Error('passkey: unsupported cose key type');
}

function verifySignature(alg, jwk, data, signature) {
  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  if (alg === -7 || alg === -257) return crypto.verify('sha256', data, key, signature);
  if (alg === -8) return crypto.verify(null, data, key, signature);
  throw new Error('passkey: unsupported alg');
}

// ---- authenticator data ---------------------------------------------

function parseAuthData(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 37) throw new Error('passkey: authenticator data too short');
  const rpIdHash = buf.subarray(0, 32);
  const flags = buf[32];
  const signCount = buf.readUInt32BE(33);
  const out = { rpIdHash, flags, signCount, attested: null };
  if (flags & 0x40) { // AT: attested credential data follows
    if (buf.length < 55) throw new Error('passkey: attested data truncated');
    const credIdLen = buf.readUInt16BE(53);
    const credIdStart = 55;
    const credIdEnd = credIdStart + credIdLen;
    if (buf.length < credIdEnd) throw new Error('passkey: credential id truncated');
    const credentialId = buf.subarray(credIdStart, credIdEnd);
    const { value: coseKey } = cborDecode(buf, credIdEnd);
    out.attested = { credentialId: Buffer.from(credentialId), coseKey };
  }
  return out;
}

function checkAuthData(auth, rpId) {
  const wantHash = crypto.createHash('sha256').update(rpId, 'utf8').digest();
  if (!crypto.timingSafeEqual(Buffer.from(auth.rpIdHash), wantHash)) {
    throw Object.assign(new Error('passkey: rp id hash mismatch'), { status: 401 });
  }
  if (!(auth.flags & 0x01)) {
    throw Object.assign(new Error('passkey: user presence not asserted'), { status: 401 });
  }
  if (!(auth.flags & 0x04)) {
    throw Object.assign(new Error('passkey: user verification required'), { status: 401 });
  }
}

// ---- registry + challenges (existing kv / file store) ---------------

async function loadCredentials() {
  const raw = await lib.kv('GET', lib.PASSKEY_CREDENTIALS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed.credentials) ? parsed.credentials : [];
  } catch (e) { return []; }
}

async function saveCredentials(credentials) {
  await lib.kv('SET', lib.PASSKEY_CREDENTIALS_KEY, JSON.stringify({ credentials }));
}

async function issueChallenge(purpose, origin, rpId) {
  const challenge = b64url(crypto.randomBytes(32));
  const key = lib.PASSKEY_CHALLENGE_PREFIX
    + crypto.createHash('sha256').update(challenge, 'utf8').digest('hex');
  await lib.kv('SET', key, JSON.stringify({
    purpose, origin, rp_id: rpId, created_at: new Date().toISOString(),
  }), 'EX', String(CHALLENGE_TTL_SECONDS));
  return challenge;
}

// parse + validate clientDataJSON and burn its challenge (single
// use, even on later failure). -> { clientData, record }
async function consumeChallenge(clientDataJsonBuf, expectedType, purpose) {
  let clientData;
  try { clientData = JSON.parse(clientDataJsonBuf.toString('utf8')); } catch (e) {
    throw Object.assign(new Error('passkey: bad client data'), { status: 400 });
  }
  if (!clientData || clientData.type !== expectedType) {
    throw Object.assign(new Error('passkey: wrong client data type'), { status: 401 });
  }
  if (clientData.crossOrigin) {
    throw Object.assign(new Error('passkey: cross-origin ceremony refused'), { status: 401 });
  }
  if (typeof clientData.challenge !== 'string' || !clientData.challenge) {
    throw Object.assign(new Error('passkey: missing challenge'), { status: 400 });
  }
  const key = lib.PASSKEY_CHALLENGE_PREFIX
    + crypto.createHash('sha256').update(clientData.challenge, 'utf8').digest('hex');
  const raw = await lib.kv('GETDEL', key);
  if (!raw) {
    throw Object.assign(new Error('passkey: challenge expired or already used'), { status: 401 });
  }
  let record;
  try { record = JSON.parse(raw); } catch (e) { record = null; }
  if (!record || record.purpose !== purpose) {
    throw Object.assign(new Error('passkey: challenge purpose mismatch'), { status: 401 });
  }
  if (clientData.origin !== record.origin) {
    throw Object.assign(new Error('passkey: origin mismatch'), { status: 401 });
  }
  return { clientData, record };
}

// enrollment bootstrap: the passcode, or an already-valid session
// (adding a second passkey from a logged-in device).
async function bootstrapAuthed(req, body) {
  if (body && lib.passcodeMatches(body.passcode)) return true;
  return lib.authedUi(req);
}

function credentialDescriptor(cred) {
  return {
    id: cred.credential_id, type: 'public-key',
    transports: unionTransports(cred.transports),
  };
}

// ---- handlers --------------------------------------------------------

async function loginOptions(req, res) {
  const resolved = resolveOrigin(req);
  if (!resolved) return lib.sendError(res, 403, 'passkey: origin not allowed');
  const all = await loadCredentials();
  const credentials = all.filter((c) => c.rp_id === resolved.rp_id);
  // legacy apex / no-rp_id / sibling-host records: unusable here;
  // the count lets the ui name the one-time re-enroll instead of a
  // silent "no passkey found".
  const legacy = all.length - credentials.length;
  const challenge = await issueChallenge('login', resolved.origin, resolved.rp_id);
  return lib.sendJson(res, 200, {
    ok: true,
    challenge,
    rp_id: resolved.rp_id,
    // discoverable login: empty allow list, rp scopes the picker.
    allow_credentials: [],
    enrolled: credentials.length,
    legacy_rp_credentials: legacy,
    timeout: TIMEOUT_MS,
  });
}

async function loginFinish(req, res, body) {
  const credentialId = String(body.credential_id || '');
  const clientDataJson = unb64url(body.client_data_json, 'client_data_json');
  const authDataBuf = unb64url(body.authenticator_data, 'authenticator_data');
  const signature = unb64url(body.signature, 'signature');
  const { record } = await consumeChallenge(clientDataJson, 'webauthn.get', 'login');
  const credentials = await loadCredentials();
  const cred = credentials.find((c) => c.credential_id === credentialId);
  if (!cred) return lib.sendError(res, 401, 'passkey: unknown credential');
  if (cred.rp_id !== record.rp_id) {
    return lib.sendError(res, 401, 'passkey: credential is for another rp');
  }
  const auth = parseAuthData(authDataBuf);
  checkAuthData(auth, record.rp_id);
  const signed = Buffer.concat([
    authDataBuf,
    crypto.createHash('sha256').update(clientDataJson).digest(),
  ]);
  let ok = false;
  try { ok = verifySignature(cred.alg, cred.public_key_jwk, signed, signature); } catch (e) { ok = false; }
  if (!ok) return lib.sendError(res, 401, 'passkey: signature verification failed');
  const stored = Number(cred.sign_count) || 0;
  if ((stored > 0 || auth.signCount > 0) && auth.signCount <= stored) {
    return lib.sendError(res, 401, 'passkey: sign count did not increase (possible clone)');
  }
  cred.sign_count = auth.signCount;
  cred.last_used_at = new Date().toISOString();
  await saveCredentials(credentials);
  const { exp } = await lib.mintSession(req, res);
  return lib.sendJson(res, 200, { ok: true, exp });
}

async function enrollOptions(req, res, body) {
  const resolved = resolveOrigin(req);
  if (!resolved) return lib.sendError(res, 403, 'passkey: origin not allowed');
  if (!await bootstrapAuthed(req, body)) {
    return lib.sendError(res, 401, 'passkey enrollment needs the passcode or a logged-in session');
  }
  const credentials = (await loadCredentials())
    .filter((c) => c.rp_id === resolved.rp_id);
  const challenge = await issueChallenge('enroll', resolved.origin, resolved.rp_id);
  return lib.sendJson(res, 200, {
    ok: true,
    challenge,
    rp: { id: resolved.rp_id, name: resolved.rp_id },
    rp_id: resolved.rp_id,
    user: { id: b64url(crypto.createHash('sha256')
      .update('oz:' + resolved.rp_id).digest().subarray(0, 16)),
      name: 'oz@' + resolved.rp_id,
      display_name: 'oz@' + resolved.rp_id },
    pub_key_cred_params: PUB_KEY_CRED_PARAMS,
    timeout: TIMEOUT_MS,
    attestation: 'none',
    authenticator_selection: {
      resident_key: 'required',
      require_resident_key: true,
      user_verification: 'required',
    },
    exclude_credentials: credentials.map(credentialDescriptor),
  });
}

async function enrollFinish(req, res, body) {
  if (!await bootstrapAuthed(req, body)) {
    return lib.sendError(res, 401, 'passkey enrollment needs the passcode or a logged-in session');
  }
  const credentialId = String(body.credential_id || '');
  const clientDataJson = unb64url(body.client_data_json, 'client_data_json');
  const attestationObject = unb64url(body.attestation_object, 'attestation_object');
  const { record } = await consumeChallenge(clientDataJson, 'webauthn.create', 'enroll');
  let att;
  try { att = cborDecode(attestationObject).value; } catch (e) {
    return lib.sendError(res, 400, 'passkey: bad attestation object');
  }
  if (!(att instanceof Map)) return lib.sendError(res, 400, 'passkey: bad attestation object');
  const fmt = att.get('fmt');
  const attStmt = att.get('attStmt');
  const authDataBuf = att.get('authData');
  if (!Buffer.isBuffer(authDataBuf)) return lib.sendError(res, 400, 'passkey: missing auth data');
  const auth = parseAuthData(authDataBuf);
  checkAuthData(auth, record.rp_id);
  if (!auth.attested) return lib.sendError(res, 400, 'passkey: no attested credential data');
  if (b64url(auth.attested.credentialId) !== credentialId) {
    return lib.sendError(res, 401, 'passkey: credential id mismatch');
  }
  const { jwk, alg } = coseToJwk(auth.attested.coseKey);
  // the stored key must be usable before we trust the registry entry
  crypto.createPublicKey({ key: jwk, format: 'jwk' });
  if (fmt === 'none') {
    if (attStmt instanceof Map && attStmt.size > 0) {
      return lib.sendError(res, 400, 'passkey: none attestation with a statement');
    }
  } else if (fmt === 'packed') {
    // self-attestation only: no x5c chain, signature by the
    // credential key itself over authData || sha256(clientData).
    if (!(attStmt instanceof Map) || attStmt.get('x5c')) {
      return lib.sendError(res, 400, 'passkey: only packed self-attestation is accepted');
    }
    const sig = attStmt.get('sig');
    const stmtAlg = attStmt.get('alg');
    if (!Buffer.isBuffer(sig) || stmtAlg !== alg) {
      return lib.sendError(res, 400, 'passkey: bad packed attestation statement');
    }
    const signed = Buffer.concat([
      authDataBuf,
      crypto.createHash('sha256').update(clientDataJson).digest(),
    ]);
    let ok = false;
    try { ok = verifySignature(alg, jwk, signed, sig); } catch (e) { ok = false; }
    if (!ok) return lib.sendError(res, 401, 'passkey: attestation signature verification failed');
  } else {
    return lib.sendError(res, 400, `passkey: unsupported attestation format ${String(fmt)}`);
  }
  const credentials = await loadCredentials();
  if (credentials.some((c) => c.credential_id === credentialId && c.rp_id === record.rp_id)) {
    return lib.sendError(res, 409, 'passkey: credential already enrolled');
  }
  const transports = unionTransports(body.transports);
  credentials.push({
    credential_id: credentialId,
    public_key_jwk: jwk,
    alg,
    sign_count: auth.signCount,
    transports,
    rp_id: record.rp_id,
    created_at: new Date().toISOString(),
    last_used_at: null,
  });
  await saveCredentials(credentials);
  const { exp } = await lib.mintSession(req, res);
  return lib.sendJson(res, 200, { ok: true, credential_id: credentialId, exp });
}

function subOf(req) {
  if (req.query && typeof req.query.sub === 'string' && req.query.sub) return req.query.sub;
  // path shape: /api/music/auth/passkey[/options|/enroll[/options]]
  try {
    const parts = new URL(req.url || '/', 'http://localhost').pathname.split('/').filter(Boolean);
    const i = parts.indexOf('passkey');
    if (i >= 0) {
      const rest = parts.slice(i + 1).join('/');
      if (rest === 'options') return 'options';
      if (rest === 'enroll') return 'enroll';
      if (rest === 'enroll/options') return 'enroll-options';
      if (rest === '') return '';
    }
  } catch (e) { /* fall through */ }
  return '';
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return lib.sendError(res, 405, 'method not allowed');
  }
  if (!lib.kvConfigured()) return lib.sendError(res, 503, 'kv not configured');
  let body;
  try {
    body = await lib.readJson(req);
  } catch (e) {
    return lib.sendError(res, e.status || 400, 'invalid json');
  }
  try {
    switch (subOf(req)) {
      case 'options': return await loginOptions(req, res);
      case 'enroll-options': return await enrollOptions(req, res, body);
      case 'enroll': return await enrollFinish(req, res, body);
      case '': return await loginFinish(req, res, body);
      default: return lib.sendError(res, 404, 'unknown passkey route');
    }
  } catch (e) {
    return lib.sendError(res, e.status || 400, e.message || 'passkey failed');
  }
};

// exported for tests (software authenticator round-trip)
module.exports._internals = { cborDecode, coseToJwk, parseAuthData, b64url, resolveOrigin, rpIdForHostname, unionTransports, credentialDescriptor, APEX_RP_ID };
