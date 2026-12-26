// passkey (webauthn) checks (dec 17, 2026): synthetic ES256
// authenticator end-to-end — register behind a session, login issues
// the identical dashboard_session cookie, bad signature / wrong origin
// / no-session enrollment all refuse. run: node --test tests/passkey.test.js
'use strict';
process.env.DASHBOARD_UI_SECRET = 'test-secret';
process.env.KV_REST_API_URL = 'https://kv.test';
process.env.KV_REST_API_TOKEN = 'test';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const lib = require(path.join(ROOT, 'api/dashboard/_lib.js'));
const passkey = require(path.join(ROOT, 'api/dashboard/_passkey.js'));

const store = new Map();
global.fetch = async (url, opts) => {
  const cmds = JSON.parse(opts.body);
  const results = cmds.map(([op, key, val]) => {
    if (op === 'GET') return { result: store.get(key) ?? null };
    if (op === 'SET') { store.set(key, val); return { result: 'OK' }; }
    return { result: null };
  });
  return { ok: true, json: async () => results };
};

function mockRes() {
  return {
    headers: {}, body: '', statusCode: 0,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(o) { this.body = JSON.stringify(o); return this; },
  };
}
async function call(body, cookie, origin) {
  const res = mockRes();
  const headers = { ...(cookie ? { cookie } : {}) };
  if (origin) headers.origin = origin;
  await passkey({ method: 'POST', headers, body }, res);
  return { res, json: JSON.parse(res.body || '{}') };
}
const sessionCookie = () =>
  'dashboard_session=' + lib.signSession(Date.now() + 60000);

// --- minimal cbor encoder for the synthetic attestation object ---
function cborHead(major, arg) {
  if (arg < 24) return Buffer.from([(major << 5) | arg]);
  if (arg < 256) return Buffer.from([(major << 5) | 24, arg]);
  const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(arg, 1);
  return b;
}
const cborInt = (n) => (n >= 0 ? cborHead(0, n) : cborHead(1, -1 - n));
const cborBytes = (b) => Buffer.concat([cborHead(2, b.length), b]);
const cborText = (s) => Buffer.concat([cborHead(3, Buffer.byteLength(s)), Buffer.from(s)]);
const cborMap = (pairs) => Buffer.concat(
  [cborHead(5, pairs.length), ...pairs.flatMap(([k, v]) => [k, v])]);

const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwk = publicKey.export({ format: 'jwk' });
const credId = crypto.randomBytes(32);
const RP = 'dashboard.casuconsulto.click'; // per-host rp (oz 2026-12-22)

function authData(counter, withCred, rp) {
  const head = Buffer.alloc(37);
  crypto.createHash('sha256').update(rp || RP).digest().copy(head, 0);
  head[32] = 0x01 | 0x04 | (withCred ? 0x40 : 0); // UP | UV | AT
  head.writeUInt32BE(counter, 33);
  if (!withCred) return head;
  const cose = cborMap([
    [cborInt(1), cborInt(2)], [cborInt(3), cborInt(-7)],
    [cborInt(-1), cborInt(1)],
    [cborInt(-2), cborBytes(Buffer.from(jwk.x, 'base64url'))],
    [cborInt(-3), cborBytes(Buffer.from(jwk.y, 'base64url'))],
  ]);
  const aaguid = Buffer.alloc(16);
  const len = Buffer.alloc(2); len.writeUInt16BE(credId.length);
  return Buffer.concat([head, aaguid, len, credId, cose]);
}
const clientData = (type, challenge, origin = 'https://dashboard.casuconsulto.click') =>
  Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

test('enrollment requires a session', async () => {
  const { res } = await call({ action: 'register-options' });
  assert.strictEqual(res.statusCode, 401);
});

test('register then login issues dashboard_session', async () => {
  const opts = await call({ action: 'register-options' }, sessionCookie());
  assert.strictEqual(opts.res.statusCode, 200);
  assert.strictEqual(opts.json.options.rp.id, RP);
  // shared cross-device shape (oz dec 20, 2026)
  assert.strictEqual(opts.json.options.authenticatorSelection.residentKey, 'required');
  assert.strictEqual(opts.json.options.authenticatorSelection.requireResidentKey, true);
  const att = cborMap([
    [cborText('fmt'), cborText('none')],
    [cborText('attStmt'), cborMap([])],
    [cborText('authData'), cborBytes(authData(0, true))],
  ]);
  const reg = await call({
    action: 'register', token: opts.json.token, label: 'test',
    transports: ['internal'],
    credential: {
      id: credId.toString('base64url'),
      response: {
        clientDataJSON: clientData('webauthn.create', opts.json.options.challenge).toString('base64url'),
        attestationObject: att.toString('base64url'),
      },
    },
  }, sessionCookie());
  assert.strictEqual(reg.res.statusCode, 200, reg.res.body);
  // stored: public key only
  const stored = JSON.parse(store.get('dashboard:passkeys'));
  assert.strictEqual(stored.length, 1);
  assert.ok(stored[0].spki && !JSON.stringify(stored).includes('private'));
  assert.strictEqual(stored[0].rp_id, RP, 'record keyed by rp_id');
  // reported transports stored unioned with [internal, hybrid]
  assert.deepStrictEqual(stored[0].transports, ['internal', 'hybrid']);

  const lo = await call({ action: 'login-options' });
  assert.deepStrictEqual(lo.json.options.allowCredentials, [],
    'discoverable login: empty allowCredentials');
  assert.strictEqual(lo.json.options.rpId, RP);
  assert.strictEqual(lo.json.enrolled, 1);
  assert.strictEqual(lo.json.legacy_rp_credentials, 0);
  // excludeCredentials still carry cross-device transports
  const ro = await call({ action: 'register-options' }, sessionCookie());
  assert.deepStrictEqual(ro.json.options.excludeCredentials[0].transports,
    ['internal', 'hybrid']);
  const cd = clientData('webauthn.get', lo.json.options.challenge);
  const ad = authData(1, false);
  const sig = crypto.sign('sha256', Buffer.concat(
    [ad, crypto.createHash('sha256').update(cd).digest()]), privateKey);
  const login = await call({
    action: 'login', token: lo.json.token,
    credential: {
      id: credId.toString('base64url'),
      response: {
        clientDataJSON: cd.toString('base64url'),
        authenticatorData: ad.toString('base64url'),
        signature: sig.toString('base64url'),
      },
    },
  });
  assert.strictEqual(login.res.statusCode, 200, login.res.body);
  assert.match(login.res.headers['Set-Cookie'], /^dashboard_session=/);
  const token = login.res.headers['Set-Cookie'].split(';')[0].split('=')[1];
  assert.ok(lib.verifySession(token), 'identical session issuance');
});

test('bad signature and wrong origin refuse', async () => {
  const lo = await call({ action: 'login-options' });
  const cd = clientData('webauthn.get', lo.json.options.challenge);
  const ad = authData(2, false);
  const bad = await call({
    action: 'login', token: lo.json.token,
    credential: {
      id: credId.toString('base64url'),
      response: {
        clientDataJSON: cd.toString('base64url'),
        authenticatorData: ad.toString('base64url'),
        signature: crypto.randomBytes(70).toString('base64url'),
      },
    },
  });
  assert.strictEqual(bad.res.statusCode, 401);

  const lo2 = await call({ action: 'login-options' });
  const cd2 = clientData('webauthn.get', lo2.json.options.challenge, 'https://evil.example');
  const sig2 = crypto.sign('sha256', Buffer.concat(
    [ad, crypto.createHash('sha256').update(cd2).digest()]), privateKey);
  const wrongOrigin = await call({
    action: 'login', token: lo2.json.token,
    credential: {
      id: credId.toString('base64url'),
      response: {
        clientDataJSON: cd2.toString('base64url'),
        authenticatorData: ad.toString('base64url'),
        signature: sig2.toString('base64url'),
      },
    },
  });
  assert.strictEqual(wrongOrigin.res.statusCode, 400);
});

test('legacy apex + preview rp excluded/scoped (oz 2026-12-22)', async () => {
  // seed a legacy apex record (no rp_id) beside the enrolled one
  const stored = JSON.parse(store.get('dashboard:passkeys'));
  stored.push({ ...stored[0], id: 'legacy-apex-id', rp_id: undefined });
  store.set('dashboard:passkeys', JSON.stringify(stored));
  const lo = await call({ action: 'login-options' });
  assert.strictEqual(lo.json.enrolled, 1);
  assert.strictEqual(lo.json.legacy_rp_credentials, 1);
  // list/remove scoped to this rp: legacy record invisible, unremovable here
  const list = await call({ action: 'list' }, sessionCookie());
  assert.strictEqual(list.json.credentials.length, 1);
  assert.strictEqual(list.json.rp_id, RP);
  await call({ action: 'remove', id: 'legacy-apex-id' }, sessionCookie());
  assert.strictEqual(JSON.parse(store.get('dashboard:passkeys')).length, 2);
  // preview host is its own rp: nothing enrolled there, challenge binds it
  const prev = 'https://dashboard.preview.casuconsulto.click';
  const plo = await call({ action: 'login-options' }, null, prev);
  assert.strictEqual(plo.json.options.rpId, 'dashboard.preview.casuconsulto.click');
  assert.strictEqual(plo.json.enrolled, 0);
  // prod credential cannot answer a preview ceremony (rp hash + scope)
  const cd = clientData('webauthn.get', plo.json.options.challenge, prev);
  const ad = authData(5, false);
  const sig = crypto.sign('sha256', Buffer.concat(
    [ad, crypto.createHash('sha256').update(cd).digest()]), privateKey);
  const cross = await call({
    action: 'login', token: plo.json.token,
    credential: {
      id: credId.toString('base64url'),
      response: {
        clientDataJSON: cd.toString('base64url'),
        authenticatorData: ad.toString('base64url'),
        signature: sig.toString('base64url'),
      },
    },
  }, null, prev);
  assert.strictEqual(cross.res.statusCode, 400, cross.res.body);
});

test('shell carries passkey gate button + enrollment, passcode stays', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(html.includes('id="passkeyBtn"'));
  assert.ok(html.includes('id="passkeyEnrollBtn"'));
  assert.ok(html.includes('autocomplete="current-password"'), 'passcode fallback stays');
  assert.ok(html.includes("'/api/dashboard/passkey'"));
  const build = fs.readFileSync(path.join(ROOT, 'build-shell.py'), 'utf8');
  assert.ok(build.includes('passkeyBtn') && build.includes('passkeyEnrollBtn'),
    'build-shell carries it durably');
  // cross-device shape + honest non-synced copy, shell and source
  for (const src of [html, build]) {
    assert.ok(src.includes("'internal','hybrid'"), 'client unions transports');
    assert.ok(src.includes('getTransports'), 'client reports transports at enroll');
    assert.ok(src.includes("residentKey='required'"), 'client forces residentKey required');
    assert.ok(src.includes('platform-bound'), 'non-synced desktop credential explained');
    assert.ok(src.includes('synced provider'), 'one phone enroll with synced provider named');
  }
});

test('file store reloads external replace, corrupt refuses (oz 2026-12-26)', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const { execFileSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-store-'));
  const file = path.join(dir, 'store.json');
  fs.writeFileSync(file, JSON.stringify(
    { 'dashboard:passkeys': { value: '[]' } }));
  const script = `
    const fs = require('fs');
    const lib = require(${JSON.stringify(path.join(ROOT, 'api/dashboard/_lib.js'))});
    (async () => {
      console.log(await lib.kv('GET', 'dashboard:passkeys'));
      // external replace (flip copy) while resident
      fs.writeFileSync(process.env.DASHBOARD_STORE_FILE, JSON.stringify(
        { 'dashboard:passkeys': { value: '[{"rp_id":"dashboard.casuconsulto.click"}]' },
          'dashboard:data': { value: 'kept' } }));
      const future = new Date(Date.now() + 5000);
      fs.utimesSync(process.env.DASHBOARD_STORE_FILE, future, future);
      console.log(await lib.kv('GET', 'dashboard:passkeys'));
      await lib.kv('SET', 'x', '1');
      console.log(await lib.kv('GET', 'dashboard:data'));
      fs.writeFileSync(process.env.DASHBOARD_STORE_FILE, '{corrupt');
      const later = new Date(Date.now() + 10000);
      fs.utimesSync(process.env.DASHBOARD_STORE_FILE, later, later);
      try { await lib.kv('GET', 'x'); console.log('no-throw'); }
      catch (e) { console.log('refused', e.status); }
    })();`;
  const out = execFileSync(process.execPath, ['-e', script], {
    env: { ...process.env, DASHBOARD_STORE_FILE: file,
      KV_REST_API_URL: '', KV_REST_API_TOKEN: '',
      UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '' },
    encoding: 'utf8' });
  assert.match(out, /\[\]/);
  assert.match(out, /dashboard\.casuconsulto\.click/);
  assert.match(out, /kept/);
  assert.match(out, /refused 503/);
});

test('register options name this surface (oz 2026-12-26)', async () => {
  const { json } = await call({ action: 'register-options' },
    sessionCookie(), 'https://dashboard.casuconsulto.click');
  assert.strictEqual(json.options.rp.name,
    'dashboard.casuconsulto.click');
  assert.strictEqual(json.options.user.name,
    'oz@dashboard.casuconsulto.click');
  assert.notStrictEqual(json.options.user.id,
    Buffer.from('oz').toString('base64url'));
});
