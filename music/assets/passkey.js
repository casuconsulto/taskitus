// assets/passkey.js — webauthn passkey login/enroll for the music
// explorer (dec 17, 2026). the server side is api/music/_passkey.js;
// a passkey login mints the same music_session cookie as the
// passcode. passcode stays the fallback everywhere this is offered.
// shared cross-device shape (oz dec 20, 2026): rp casuconsulto.click,
// residentKey required (discoverable/synced), transports
// [internal, hybrid] preserved end-to-end so desktop offers the
// cross-device qr path. a credential enrolled on desktop in a
// platform-bound, non-synced provider (windows hello, a browser
// profile that doesn't sync to the phone) will not appear on the
// phone — that is said out loud below, never a silent failure; the
// fix is one enroll on the phone with a synced provider.
(function () {
  'use strict';

  function supported() {
    return !!(window.PublicKeyCredential && navigator.credentials
      && navigator.credentials.get && navigator.credentials.create);
  }
  function b64urlToBuf(s) {
    var pad = '='.repeat((4 - (s.length % 4)) % 4);
    var raw = window.atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
    var buf = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) buf[i] = raw.charCodeAt(i);
    return buf.buffer;
  }
  function bufToB64url(buf) {
    var bytes = new Uint8Array(buf);
    var raw = '';
    for (var i = 0; i < bytes.length; i++) raw += String.fromCharCode(bytes[i]);
    return window.btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function post(path, body) {
    return fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    }).then(function (r) {
      return r.json().catch(function () { return {}; })
        .then(function (d) { return { status: r.status, d: d }; });
    });
  }
  // union [internal, hybrid] into every descriptor, preserving any
  // other reported transports — dropping hybrid is what makes a
  // desktop browser look locally only instead of offering qr.
  function unionTransports(reported) {
    var out = ['internal', 'hybrid'];
    (reported || []).forEach(function (t) {
      if (typeof t === 'string' && out.indexOf(t) === -1) out.push(t);
    });
    return out;
  }
  function descriptors(list) {
    return (list || []).map(function (c) {
      return { id: b64urlToBuf(c.id), type: 'public-key', transports: unionTransports(c.transports) };
    });
  }
  var NOT_SYNCED = 'no passkey was offered on this device. a passkey enrolled on '
    + 'desktop in a platform-bound, non-synced provider (windows hello, or a browser '
    + 'profile that does not sync to this phone) cannot appear here. log in with the '
    + 'passcode, then enroll once on this phone with a synced provider (icloud, '
    + 'google, or your password manager) — that resident credential is '
    + 'casuconsulto.click-wide and syncs from there.';

  // -> Promise<{}> ; rejects with a user-readable message. the
  // session rides the music_session cookie the server sets.
  function login() {
    if (!supported()) return Promise.reject(new Error('passkeys are not supported in this browser — use the passcode.'));
    return post('/api/music/auth/passkey/options', {}).then(function (out) {
      if (out.status !== 200) throw new Error((out.d && out.d.error) || 'passkey login is unavailable right now.');
      if (!out.d.allow_credentials || !out.d.allow_credentials.length) {
        if (out.d.legacy_rp_credentials) {
          throw new Error('the enrolled passkey is bound to the old '
            + 'music.casuconsulto.click address and cannot move to the shared '
            + 'casuconsulto.click one. log in with the passcode and enroll once '
            + 'here — the new resident credential syncs across devices with a '
            + 'synced provider (icloud, google, or your password manager).');
        }
        throw new Error('no passkey enrolled for music yet. ' + NOT_SYNCED);
      }
      return navigator.credentials.get({
        publicKey: {
          challenge: b64urlToBuf(out.d.challenge),
          rpId: out.d.rp_id,
          allowCredentials: descriptors(out.d.allow_credentials),
          timeout: out.d.timeout,
          userVerification: 'required',
        },
      }).catch(function (e) {
        if (e && (e.name === 'NotAllowedError' || e.name === 'AbortError')) {
          throw new Error(NOT_SYNCED);
        }
        throw e;
      });
    }).then(function (cred) {
      if (!cred) throw new Error('passkey login cancelled.');
      return post('/api/music/auth/passkey', {
        credential_id: bufToB64url(cred.rawId),
        client_data_json: bufToB64url(cred.response.clientDataJSON),
        authenticator_data: bufToB64url(cred.response.authenticatorData),
        signature: bufToB64url(cred.response.signature),
      });
    }).then(function (out) {
      if (out.status !== 200 || !out.d.ok) {
        throw new Error((out.d && out.d.error) || 'passkey login failed — the passcode still works.');
      }
      return {};
    });
  }

  // gate: { passcode } from the form, or {} when this device already
  // holds a session cookie. -> Promise<{credential_id}>
  function enroll(gate) {
    if (!supported()) return Promise.reject(new Error('passkeys are not supported in this browser.'));
    return post('/api/music/auth/passkey/enroll/options', gate).then(function (out) {
      if (out.status !== 200) throw new Error((out.d && out.d.error) || 'passkey enrollment is unavailable right now.');
      var o = out.d;
      return navigator.credentials.create({
        publicKey: {
          challenge: b64urlToBuf(o.challenge),
          rp: o.rp,
          user: {
            id: b64urlToBuf(o.user.id),
            name: o.user.name,
            displayName: o.user.display_name || o.user.name,
          },
          pubKeyCredParams: o.pub_key_cred_params,
          timeout: o.timeout,
          attestation: o.attestation || 'none',
          authenticatorSelection: {
            residentKey: (o.authenticator_selection || {}).resident_key || 'required',
            requireResidentKey: (o.authenticator_selection || {}).require_resident_key !== false,
            userVerification: 'required',
          },
          excludeCredentials: descriptors(o.exclude_credentials),
        },
      }).catch(function (e) {
        if (e && e.name === 'InvalidStateError') {
          throw new Error('this authenticator already holds a casuconsulto.click '
            + 'passkey — try log in with passkey. if the phone still offers '
            + 'nothing, the desktop credential is platform-bound/non-synced: '
            + 'enroll here with a synced provider (icloud, google, or your '
            + 'password manager).');
        }
        if (e && (e.name === 'NotAllowedError' || e.name === 'AbortError')) {
          throw new Error('passkey enrollment was cancelled or no resident '
            + '(discoverable, synced) credential could be created here. pick a '
            + 'synced provider (icloud, google, or your password manager) when '
            + 'the browser asks where to save it; the passcode still works.');
        }
        throw e;
      });
    }).then(function (cred) {
      if (!cred) throw new Error('passkey enrollment cancelled.');
      var body = {
        credential_id: bufToB64url(cred.rawId),
        client_data_json: bufToB64url(cred.response.clientDataJSON),
        attestation_object: bufToB64url(cred.response.attestationObject),
      };
      if (cred.response.getTransports) {
        try { body.transports = cred.response.getTransports(); } catch (e) { /* optional */ }
      }
      Object.keys(gate || {}).forEach(function (k) { body[k] = gate[k]; });
      return post('/api/music/auth/passkey/enroll', body);
    }).then(function (out) {
      if (out.status !== 200 || !out.d.ok) {
        throw new Error((out.d && out.d.error) || 'passkey enrollment failed.');
      }
      return { credential_id: out.d.credential_id };
    });
  }

  window.__musicPasskey = { supported: supported, login: login, enroll: enroll };
})();
