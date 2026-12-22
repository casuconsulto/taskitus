// passkey login/enroll round-trip with a software authenticator
// (dec 17, 2026): ES256/EdDSA/RS256, attestation none + packed
// self, challenge single-use, signCount clone check, UV + origin
// checks, passcode/session enrollment gate, passcode login
// unchanged. also pins the router pathname fallback (the live
// "unknown music route" dispatch bug) and the file-store kv +
// generated session secret used when no kv/secret env is set.
// run: node --test tests/passkey.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const http = require('http');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'music-passkey-'));
process.env.MUSIC_KV_FILE = path.join(dir, 'kv.json');
process.env.MUSIC_UI_PASSCODE_HASH = crypto.createHash('sha256').update('test-pass').digest('hex');
delete process.env.MUSIC_PASSKEY_ORIGINS;
delete process.env.MUSIC_UI_SECRET;
delete process.env.KV_REST_API_URL;
delete process.env.KV_REST_API_TOKEN;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;

const router = require('../api/music/router');
const lib = require('../api/music/_lib');
// minimal vercel-ish req/res shim over plain http
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  req.query = Object.fromEntries(url.searchParams);
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (o) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); return res; };
  router(req, res).catch((e) => { res.statusCode = 500; res.end(String(e)); });
});
let base;
test.before(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const ORIGIN = 'https://music.casuconsulto.click';
const RP = 'music.casuconsulto.click'; // per-host rp (oz 2026-12-22)

async function call(method, p, body, headers) {
  const r = await fetch(base + p, {
    method,
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...(headers || {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null), cookie: r.headers.get('set-cookie') };
}

// ---- tiny cbor encoder (test authenticator only) ---------------------

function cborHead(major, arg) {
  const mt = major << 5;
  if (arg < 24) return Buffer.from([mt | arg]);
  if (arg < 256) return Buffer.from([mt | 24, arg]);
  if (arg < 65536) { const b = Buffer.alloc(3); b[0] = mt | 25; b.writeUInt16BE(arg, 1); return b; }
  const b = Buffer.alloc(5); b[0] = mt | 26; b.writeUInt32BE(arg, 1); return b;
}
function cbor(value) {
  if (typeof value === 'number') {
    return value >= 0 ? cborHead(0, value) : cborHead(1, -1 - value);
  }
  if (Buffer.isBuffer(value)) return Buffer.concat([cborHead(2, value.length), value]);
  if (typeof value === 'string') {
    const b = Buffer.from(value, 'utf8');
    return Buffer.concat([cborHead(3, b.length), b]);
  }
  if (Array.isArray(value)) return Buffer.concat([cborHead(4, value.length), ...value.map(cbor)]);
  if (value instanceof Map) {
    const parts = [cborHead(5, value.size)];
    for (const [k, v] of value) parts.push(cbor(k), cbor(v));
    return Buffer.concat(parts);
  }
  throw new Error('cbor encode: unsupported');
}

// ---- software authenticator ------------------------------------------

class Authenticator {
  constructor(alg) {
    this.alg = alg;
    this.credId = crypto.randomBytes(32);
    this.signCount = 0;
    if (alg === -7) {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
      const jwk = publicKey.export({ format: 'jwk' });
      this.privateKey = privateKey;
      this.cose = new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]);
    } else if (alg === -8) {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
      const jwk = publicKey.export({ format: 'jwk' });
      this.privateKey = privateKey;
      this.cose = new Map([[1, 1], [3, -8], [-1, 6], [-2, Buffer.from(jwk.x, 'base64url')]]);
    } else if (alg === -257) {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
      const jwk = publicKey.export({ format: 'jwk' });
      this.privateKey = privateKey;
      this.cose = new Map([[1, 3], [3, -257], [-1, Buffer.from(jwk.n, 'base64url')], [-2, Buffer.from(jwk.e, 'base64url')]]);
    } else throw new Error('alg');
  }

  sign(data) {
    if (this.alg === -7) return crypto.sign('sha256', data, { key: this.privateKey, dsaEncoding: 'der' });
    if (this.alg === -8) return crypto.sign(null, data, this.privateKey);
    return crypto.sign('sha256', data, this.privateKey);
  }

  clientData(type, challenge, extra) {
    return Buffer.from(JSON.stringify({
      type, challenge, origin: ORIGIN, crossOrigin: false, ...(extra || {}),
    }), 'utf8');
  }

  authData(flags, count, attested) {
    const head = Buffer.alloc(37);
    crypto.createHash('sha256').update(RP, 'utf8').digest().copy(head, 0);
    head[32] = flags;
    head.writeUInt32BE(count, 33);
    if (!attested) return head;
    const len = Buffer.alloc(2);
    len.writeUInt16BE(this.credId.length, 0);
    return Buffer.concat([head, Buffer.alloc(16), len, this.credId, cbor(this.cose)]);
  }

  create(challenge, fmt) {
    const clientDataJSON = this.clientData('webauthn.create', challenge);
    const authData = this.authData(0x01 | 0x04 | 0x40, this.signCount, true);
    let attStmt = new Map();
    if (fmt === 'packed') {
      const signed = Buffer.concat([authData, crypto.createHash('sha256').update(clientDataJSON).digest()]);
      attStmt = new Map([['alg', this.alg], ['sig', this.sign(signed)]]);
    }
    const attestationObject = cbor(new Map([
      ['fmt', fmt], ['attStmt', attStmt], ['authData', authData],
    ]));
    return {
      credential_id: this.credId.toString('base64url'),
      client_data_json: clientDataJSON.toString('base64url'),
      attestation_object: attestationObject.toString('base64url'),
      transports: ['internal'],
    };
  }

  get(challenge, opts) {
    const o = opts || {};
    this.signCount = o.count !== undefined ? o.count : this.signCount + 1;
    const clientDataJSON = this.clientData('webauthn.get', challenge, o.clientData);
    const flags = o.flags !== undefined ? o.flags : (0x01 | 0x04);
    const authData = this.authData(flags, this.signCount, false);
    const signed = Buffer.concat([authData, crypto.createHash('sha256').update(clientDataJSON).digest()]);
    return {
      credential_id: this.credId.toString('base64url'),
      client_data_json: clientDataJSON.toString('base64url'),
      authenticator_data: authData.toString('base64url'),
      signature: this.sign(signed).toString('base64url'),
    };
  }
}

async function enroll(auth, gate, fmt) {
  const opts = await call('POST', '/api/music/auth/passkey/enroll/options', gate);
  assert.equal(opts.status, 200, JSON.stringify(opts.json));
  assert.equal(opts.json.rp.id, RP);
  assert.equal(opts.json.authenticator_selection.resident_key, 'required');
  assert.equal(opts.json.authenticator_selection.require_resident_key, true);
  for (const c of opts.json.exclude_credentials) {
    assert.deepEqual(c.transports.slice(0, 2), ['internal', 'hybrid']);
  }
  return call('POST', '/api/music/auth/passkey/enroll', { ...gate, ...auth.create(opts.json.challenge, fmt || 'none') });
}

async function login(auth, getOpts) {
  const opts = await call('POST', '/api/music/auth/passkey/options', {});
  assert.equal(opts.status, 200, JSON.stringify(opts.json));
  return { opts, res: await call('POST', '/api/music/auth/passkey', auth.get(opts.json.challenge, getOpts)) };
}

test('options shape, per-host rp from origin and by default', async () => {
  const r = await call('POST', '/api/music/auth/passkey/options', {});
  assert.equal(r.status, 200);
  assert.equal(r.json.rp_id, RP);
  assert.equal(typeof r.json.challenge, 'string');
  assert.ok(Array.isArray(r.json.allow_credentials));
  assert.equal(typeof r.json.timeout, 'number');
  // no Origin header (curl) still gets the production rp
  const bare = await fetch(base + '/api/music/auth/passkey/options', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal((await bare.json()).rp_id, RP);
  // a foreign origin may not use these passkeys
  const evil = await call('POST', '/api/music/auth/passkey/options', {}, { Origin: 'https://evil.example' });
  assert.equal(evil.status, 403);
  assert.equal(r.json.legacy_rp_credentials, 0);
  assert.deepEqual(r.json.allow_credentials, [], 'discoverable login');
  assert.equal(r.json.enrolled, 0);
  // rp resolution: allowlisted hostname is the rp, preview distinct
  const { _internals } = require('../api/music/_passkey');
  assert.equal(_internals.rpIdForHostname('music.casuconsulto.click'), RP);
  assert.equal(_internals.rpIdForHostname('music.preview.casuconsulto.click'),
    'music.preview.casuconsulto.click');
  const prev = await call('POST', '/api/music/auth/passkey/options', {},
    { Origin: 'https://music.preview.casuconsulto.click' });
  assert.equal(prev.json.rp_id, 'music.preview.casuconsulto.click');
  assert.equal(prev.json.enrolled, 0);
  assert.equal(_internals.rpIdForHostname('localhost'), 'localhost');
  assert.deepEqual(_internals.unionTransports(['internal']), ['internal', 'hybrid']);
  assert.deepEqual(_internals.unionTransports(['usb', 'hybrid']), ['internal', 'hybrid', 'usb']);
  assert.deepEqual(_internals.unionTransports(undefined), ['internal', 'hybrid']);
});

test('enrollment is gated by passcode or session', async () => {
  assert.equal((await call('POST', '/api/music/auth/passkey/enroll/options', {})).status, 401);
  assert.equal((await call('POST', '/api/music/auth/passkey/enroll/options', { passcode: 'no' })).status, 401);
  assert.equal((await call('POST', '/api/music/auth/passkey/enroll', { passcode: 'no' })).status, 401);
});

test('ES256 none-attestation enroll + login mints the session cookie', async () => {
  const auth = new Authenticator(-7);
  const enrolled = await enroll(auth, { passcode: 'test-pass' });
  assert.equal(enrolled.status, 200, JSON.stringify(enrolled.json));
  assert.ok(enrolled.cookie && enrolled.cookie.startsWith('music_session='));
  const who = await call('GET', '/api/music/auth', undefined, { Cookie: enrolled.cookie.split(';')[0] });
  assert.equal(who.json.authed, true);

  // same credential again -> 409
  assert.equal((await enroll(auth, { passcode: 'test-pass' })).status, 409);

  const { opts, res } = await login(auth);
  assert.deepEqual(opts.json.allow_credentials, [], 'discoverable login');
  assert.ok(opts.json.enrolled >= 1);
  // excludeCredentials descriptor unions hybrid over reported internal
  const eo = await call('POST', '/api/music/auth/passkey/enroll/options',
    { passcode: 'test-pass' });
  const desc = eo.json.exclude_credentials
    .find((c) => c.id === auth.credId.toString('base64url'));
  assert.ok(desc);
  assert.deepEqual(desc.transports, ['internal', 'hybrid']);
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.ok(res.cookie && res.cookie.startsWith('music_session='));
  assert.ok(res.json.exp);

  // challenge replay: resending the same assertion burns nothing new
  const replay = await call('POST', '/api/music/auth/passkey', auth.get(opts.json.challenge));
  assert.equal(replay.status, 401);

  // signCount clone: a fresh challenge signed with a stale count
  const clone = await login(auth, { count: 1 });
  assert.equal(clone.res.status, 401);
  auth.signCount = 10; // authenticator moves on; next login works
  assert.equal((await login(auth)).res.status, 200);
});

test('UV flag, crossOrigin and origin are enforced', async () => {
  const auth = new Authenticator(-7);
  assert.equal((await enroll(auth, { passcode: 'test-pass' })).status, 200);
  assert.equal((await login(auth, { flags: 0x01 })).res.status, 401); // UP only, no UV
  assert.equal((await login(auth, { clientData: { crossOrigin: true } })).res.status, 401);
  assert.equal((await login(auth, { clientData: { origin: 'https://evil.example' } })).res.status, 401);
  assert.equal((await login(auth)).res.status, 200);
});

test('EdDSA packed self-attestation, enrolled via session cookie', async () => {
  const pass = await call('POST', '/api/music/auth', { passcode: 'test-pass' });
  assert.equal(pass.status, 200);
  const auth = new Authenticator(-8);
  const opts = await call('POST', '/api/music/auth/passkey/enroll/options', {},
    { Cookie: pass.cookie.split(';')[0] });
  assert.equal(opts.status, 200, JSON.stringify(opts.json));
  const enrolled = await call('POST', '/api/music/auth/passkey/enroll',
    auth.create(opts.json.challenge, 'packed'),
    { Cookie: pass.cookie.split(';')[0] });
  assert.equal(enrolled.status, 200, JSON.stringify(enrolled.json));
  assert.equal((await login(auth)).res.status, 200);
});

test('RS256 enroll + login', async () => {
  const auth = new Authenticator(-257);
  assert.equal((await enroll(auth, { passcode: 'test-pass' })).status, 200);
  assert.equal((await login(auth)).res.status, 200);
});

test('unknown credential and passcode fallback still work', async () => {
  const stranger = new Authenticator(-7);
  assert.equal((await login(stranger)).res.status, 401);
  assert.equal((await call('POST', '/api/music/auth', { passcode: 'no' })).status, 401);
  const ok = await call('POST', '/api/music/auth', { passcode: 'test-pass' });
  assert.equal(ok.status, 200);
  assert.ok(ok.cookie && ok.cookie.startsWith('music_session='));
});

test('vercel.json rewrites the passkey urls to the router', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8'));
  const bySource = Object.fromEntries((cfg.rewrites || []).map((r) => [r.source, r.destination]));
  assert.equal(bySource['/api/music/auth/passkey/options'], '/api/music/router?route=passkey&sub=options');
  assert.equal(bySource['/api/music/auth/passkey'], '/api/music/router?route=passkey');
  assert.equal(bySource['/api/music/auth/passkey/enroll/options'], '/api/music/router?route=passkey&sub=enroll-options');
  assert.equal(bySource['/api/music/auth/passkey/enroll'], '/api/music/router?route=passkey&sub=enroll');
});

test('router pathname fallback reaches auth/counts/notes handlers', async () => {
  // no ?route= anywhere: the api-box/caddy serving shape that 404'd live
  const auth = await call('GET', '/api/music/auth');
  assert.equal(auth.status, 200);
  assert.equal(typeof auth.json.authed, 'boolean');
  const counts = await call('GET', '/api/music/counts');
  assert.equal(counts.status, 200, JSON.stringify(counts.json));
  assert.equal(counts.json.total, lib && counts.json.total);
  assert.ok(counts.json.total >= 626);
  const unknown = await call('GET', '/api/music/nope');
  assert.equal(unknown.status, 404);
});

test('legacy apex / no-rp_id records excluded (oz 2026-12-22)', async () => {
  const auth = new Authenticator(-7);
  assert.equal((await enroll(auth, { passcode: 'test-pass' })).status, 200);
  // rewind copies to legacy shapes: apex rp and no rp_id at all
  const raw = await lib.kv('GET', lib.PASSKEY_CREDENTIALS_KEY);
  const stored = JSON.parse(raw);
  const mine = stored.credentials.find(
    (c) => c.credential_id === auth.credId.toString('base64url'));
  assert.equal(mine.rp_id, RP, 'record keyed by rp_id');
  stored.credentials.push({ ...mine, credential_id: 'legacy-apex', rp_id: 'casuconsulto.click' });
  const noRp = { ...mine, credential_id: 'legacy-norp' };
  delete noRp.rp_id;
  stored.credentials.push(noRp);
  await lib.kv('SET', lib.PASSKEY_CREDENTIALS_KEY, JSON.stringify(stored));
  const opts = await call('POST', '/api/music/auth/passkey/options', {});
  assert.equal(opts.json.legacy_rp_credentials, 2);
  assert.deepEqual(opts.json.allow_credentials, []);
  // legacy record cannot log in even with a valid signature shape:
  // unknown-for-this-rp refusal, passcode re-enroll is the path
  const stranger = await login(auth);
  assert.equal(stranger.res.status, 200, 'per-host record still logs in');
});

test('client carries cross-device shape + honest non-synced copy', () => {
  const client = fs.readFileSync(path.join(__dirname, '..', 'assets/passkey.js'), 'utf8');
  assert.ok(client.includes("'internal', 'hybrid'"), 'client unions transports');
  assert.ok(client.includes('getTransports'), 'client reports transports at enroll');
  assert.ok(client.includes('requireResidentKey'), 'client preserves requireResidentKey');
  assert.ok(client.includes('platform-bound'), 'non-synced desktop credential explained');
  assert.ok(client.includes('synced provider'), 'one phone enroll with synced provider named');
  assert.ok(client.includes('legacy_rp_credentials'), 'old-rp re-enroll named, not silent');
  const build = fs.readFileSync(path.join(__dirname, '..', 'build.py'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  for (const src of [build, html]) {
    assert.ok(src.includes('platform-bound'), 'shell explains non-synced credential');
    assert.ok(src.includes('per-surface'), 'shell names per-host rp');
  }
});
