// POST /api/dashboard/passkey — webauthn/passkey alongside the passcode
// gate (oz dec 17, 2026: passkey everywhere a passcode is required,
// passcode fallback stays). zero dependencies, like the rest of _lib:
// attestation format "none" only, minimal cbor reader for the
// attestation object + cose key, node crypto verifies assertions.
//
// actions (json body { action, ... }):
//   register-options  (session required) -> creation options + token
//   register          (session required) -> store public key in kv
//   login-options     (public)           -> request options + token
//   login             (public)           -> verify assertion, issue the
//                                           identical dashboard_session
//   list              (session required) -> enrolled credential metadata
//   remove            (session required) -> drop one credential
//
// storage: kv key dashboard:passkeys, a json array of
// { id, spki, alg, counter, created, label, transports } — public keys
// only, never anything secret. rp id is casuconsulto.click so one
// enrolled passkey can later serve every subdomain property
// (passkey-everywhere), while origins stay allowlisted per property.
// shared cross-device shape (oz dec 20, 2026): residentKey required
// (discoverable/synced credential, never a per-device non-resident
// one) and transports [internal, hybrid] preserved end-to-end —
// stored at enrollment, unioned into every allow/exclude descriptor
// so a desktop browser offers the cross-device (qr/hybrid) path to a
// phone instead of only looking locally. challenges are stateless:
// an hmac-signed token carrying purpose + expiry + nonce, 5 minutes.
'use strict';

const crypto = require('crypto');
const lib = require('./_lib');

const RP_ID = 'casuconsulto.click';
const RP_NAME = 'casuconsulto';
const USER_ID = Buffer.from('oz').toString('base64url');
const KV_KEY = 'dashboard:passkeys';
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const ORIGINS = new Set([
  'https://dashboard.casuconsulto.click',
  'https://dashboard.preview.casuconsulto.click',
]);
// COSE alg -> node verify params. -7 ES256, -8 EdDSA, -257 RS256.
const ALGS = [-7, -8, -257];
// cross-device transports every descriptor carries, unioned with
// whatever the authenticator reported at enrollment.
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
function credentialDescriptor(c) {
  return { type: 'public-key', id: c.id, transports: unionTransports(c.transports) };
}

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => Buffer.from(String(s || ''), 'base64url');

// ------------------------------------------------------------ challenge --
function challengeToken(purpose) {
  const nonce = crypto.randomBytes(32);
  const payload = Buffer.from(JSON.stringify({
    v: 1, purpose, exp: Date.now() + CHALLENGE_TTL_MS, n: b64u(nonce),
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', lib.sessionSecret())
    .update('passkey:' + payload).digest('base64url');
  return { challenge: b64u(nonce), token: `${payload}.${sig}` };
}

function verifyChallengeToken(token, purpose, challengeB64u) {
  if (!token || !lib.sessionSecret()) return false;
  const [payload, sig] = String(token).split('.');
  if (!payload || !sig) return false;
  const want = crypto.createHmac('sha256', lib.sessionSecret())
    .update('passkey:' + payload).digest('base64url');
  if (!lib.timingSafeEqual(sig, want)) return false;
  try {
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return d.v === 1 && d.purpose === purpose && d.exp > Date.now()
      && lib.timingSafeEqual(d.n, challengeB64u);
  } catch { return false; }
}

// ----------------------------------------------------------------- cbor --
// minimal reader: unsigned/negative int, bytes, text, array, map,
// bool/null. enough for attestationObject + cose keys, nothing more.
function cborRead(buf, off) {
  const head = buf[off];
  const major = head >> 5;
  let arg = head & 0x1f;
  off += 1;
  if (arg === 24) { arg = buf[off]; off += 1; }
  else if (arg === 25) { arg = buf.readUInt16BE(off); off += 2; }
  else if (arg === 26) { arg = buf.readUInt32BE(off); off += 4; }
  else if (arg === 27) { arg = Number(buf.readBigUInt64BE(off)); off += 8; }
  else if (arg > 27) throw new Error('cbor: indefinite/reserved');
  switch (major) {
    case 0: return [arg, off];
    case 1: return [-1 - arg, off];
    case 2: return [buf.subarray(off, off + arg), off + arg];
    case 3: return [buf.toString('utf8', off, off + arg), off + arg];
    case 4: {
      const arr = [];
      for (let i = 0; i < arg; i++) { const [v, n] = cborRead(buf, off); arr.push(v); off = n; }
      return [arr, off];
    }
    case 5: {
      const map = new Map();
      for (let i = 0; i < arg; i++) {
        const [k, n1] = cborRead(buf, off);
        const [v, n2] = cborRead(buf, n1);
        map.set(k, v); off = n2;
      }
      return [map, off];
    }
    case 7:
      if (arg === 20) return [false, off];
      if (arg === 21) return [true, off];
      if (arg === 22) return [null, off];
      throw new Error('cbor: simple/float unsupported');
    default: throw new Error('cbor: bad major');
  }
}

// ------------------------------------------------------------- authdata --
function parseAuthData(buf, withCredential) {
  if (buf.length < 37) throw new Error('authdata too short');
  const rpIdHash = buf.subarray(0, 32);
  const flags = buf[32];
  const counter = buf.readUInt32BE(33);
  const out = { rpIdHash, flags, counter };
  if (withCredential) {
    if (!(flags & 0x40)) throw new Error('no attested credential data');
    const credIdLen = buf.readUInt16BE(53);
    out.credId = buf.subarray(55, 55 + credIdLen);
    const [cose] = cborRead(buf, 55 + credIdLen);
    out.cose = cose;
  }
  return out;
}

function coseToSpki(cose) {
  const kty = cose.get(1);
  const alg = cose.get(3);
  let jwk;
  if (kty === 2) { // EC2
    const crv = cose.get(-1);
    const name = { 1: 'P-256', 2: 'P-384', 3: 'P-521' }[crv];
    if (!name) throw new Error('unsupported curve');
    jwk = { kty: 'EC', crv: name, x: b64u(cose.get(-2)), y: b64u(cose.get(-3)) };
  } else if (kty === 1) { // OKP (ed25519)
    jwk = { kty: 'OKP', crv: 'Ed25519', x: b64u(cose.get(-2)) };
  } else if (kty === 3) { // RSA
    jwk = { kty: 'RSA', n: b64u(cose.get(-1)), e: b64u(cose.get(-2)) };
  } else throw new Error('unsupported key type');
  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  return { spki: b64u(key.export({ type: 'spki', format: 'der' })), alg };
}

function checkClientData(clientDataJSON, type, token, purpose) {
  const cd = JSON.parse(Buffer.from(clientDataJSON).toString('utf8'));
  if (cd.type !== type) throw new Error('wrong clientdata type');
  if (!ORIGINS.has(cd.origin)) throw new Error('origin not allowed');
  if (!verifyChallengeToken(token, purpose, cd.challenge))
    throw new Error('challenge invalid or expired');
  return cd;
}

function checkRpAndFlags(auth) {
  const want = crypto.createHash('sha256').update(RP_ID).digest();
  if (!crypto.timingSafeEqual(Buffer.from(auth.rpIdHash), want))
    throw new Error('rp id mismatch');
  if (!(auth.flags & 0x01)) throw new Error('user presence missing');
}

// ------------------------------------------------------------------ kv ---
async function loadCreds() {
  const raw = await lib.kv('GET', KV_KEY);
  if (!raw) return [];
  const arr = JSON.parse(raw);
  return Array.isArray(arr) ? arr : [];
}
async function saveCreds(creds) {
  await lib.kv('SET', KV_KEY, JSON.stringify(creds));
}

// -------------------------------------------------------------- handler --
module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return lib.sendError(res, 405, 'method not allowed');
  }
  let body;
  try { body = await lib.readJson(req); }
  catch (e) { return lib.sendError(res, e.status || 400, 'invalid json'); }
  const action = body.action;

  try {
    if (action === 'login-options') {
      const { challenge, token } = challengeToken('login');
      let allow = [];
      try {
        allow = (await loadCreds()).map(credentialDescriptor);
      } catch { /* kv down: discoverable-credential flow still works */ }
      return lib.sendJson(res, 200, {
        ok: true, token,
        options: {
          challenge, rpId: RP_ID, timeout: 60000,
          userVerification: 'preferred', allowCredentials: allow,
        },
      });
    }

    if (action === 'login') {
      const cred = body.credential || {};
      const resp = cred.response || {};
      const clientDataJSON = unb64u(resp.clientDataJSON);
      const authData = unb64u(resp.authenticatorData);
      checkClientData(clientDataJSON, 'webauthn.get', body.token, 'login');
      const auth = parseAuthData(authData, false);
      checkRpAndFlags(auth);
      const creds = await loadCreds();
      const stored = creds.find((c) => c.id === cred.id);
      if (!stored) return lib.sendError(res, 401, 'unknown passkey');
      const key = crypto.createPublicKey({
        key: unb64u(stored.spki), format: 'der', type: 'spki',
      });
      const signed = Buffer.concat([
        authData, crypto.createHash('sha256').update(clientDataJSON).digest(),
      ]);
      const sig = unb64u(resp.signature);
      let ok = false;
      if (stored.alg === -7) ok = crypto.verify('sha256', signed, key, sig);
      else if (stored.alg === -8) ok = crypto.verify(null, signed, key, sig);
      else if (stored.alg === -257) ok = crypto.verify('sha256', signed, key, sig);
      if (!ok) return lib.sendError(res, 401, 'passkey verification failed');
      if (auth.counter > 0 && stored.counter > 0 && auth.counter <= stored.counter)
        return lib.sendError(res, 401, 'passkey counter regression');
      stored.counter = auth.counter;
      stored.lastUsed = new Date().toISOString();
      await saveCreds(creds);
      const exp = Date.now() + lib.SESSION_TTL_MS;
      res.setHeader('Set-Cookie', lib.sessionCookie(lib.signSession(exp), req));
      return lib.sendJson(res, 200, { ok: true, exp });
    }

    // everything below needs an existing session (enrollment is
    // bootstrapped by the passcode, which stays as fallback forever).
    if (!lib.requireUi(req, res)) return;

    if (action === 'register-options') {
      const { challenge, token } = challengeToken('register');
      const creds = await loadCreds();
      return lib.sendJson(res, 200, {
        ok: true, token,
        options: {
          challenge,
          rp: { id: RP_ID, name: RP_NAME },
          user: { id: USER_ID, name: 'oz', displayName: 'oz' },
          pubKeyCredParams: ALGS.map((alg) => ({ type: 'public-key', alg })),
          timeout: 60000,
          attestation: 'none',
          authenticatorSelection: {
            residentKey: 'required', requireResidentKey: true,
            userVerification: 'preferred',
          },
          excludeCredentials: creds.map(credentialDescriptor),
        },
      });
    }

    if (action === 'register') {
      const cred = body.credential || {};
      const resp = cred.response || {};
      const clientDataJSON = unb64u(resp.clientDataJSON);
      checkClientData(clientDataJSON, 'webauthn.create', body.token, 'register');
      const att = cborRead(unb64u(resp.attestationObject), 0)[0];
      if (att.get('fmt') !== 'none') throw new Error('attestation format unsupported');
      const auth = parseAuthData(att.get('authData'), true);
      checkRpAndFlags(auth);
      const { spki, alg } = coseToSpki(auth.cose);
      if (!ALGS.includes(alg)) throw new Error('unsupported alg');
      const id = b64u(auth.credId);
      const creds = await loadCreds();
      const transports = unionTransports(
        body.transports || (cred.response && cred.response.transports));
      const existing = creds.find((c) => c.id === id);
      if (existing) {
        // backfill transports on a pre-shape credential re-presented
        existing.transports = unionTransports(
          [...(existing.transports || []), ...transports]);
        await saveCreds(creds);
        return lib.sendJson(res, 200, { ok: true, id, already: true });
      }
      creds.push({
        id, spki, alg, counter: auth.counter, transports,
        created: new Date().toISOString(),
        label: String(body.label || '').slice(0, 80),
      });
      await saveCreds(creds);
      return lib.sendJson(res, 200, { ok: true, id, count: creds.length });
    }

    if (action === 'list') {
      const creds = await loadCreds();
      return lib.sendJson(res, 200, {
        ok: true,
        credentials: creds.map((c) => ({
          id: c.id, alg: c.alg, created: c.created,
          label: c.label || '', lastUsed: c.lastUsed || null,
          transports: unionTransports(c.transports),
        })),
      });
    }

    if (action === 'remove') {
      const creds = await loadCreds();
      const next = creds.filter((c) => c.id !== body.id);
      await saveCreds(next);
      return lib.sendJson(res, 200, { ok: true, count: next.length });
    }

    return lib.sendError(res, 400, 'unknown action');
  } catch (e) {
    return lib.sendError(res, e.status || 400, e.message || 'passkey error');
  }
};

module.exports._test = {
  cborRead, parseAuthData, coseToSpki, challengeToken,
  verifyChallengeToken, RP_ID, KV_KEY, unionTransports, credentialDescriptor,
};
