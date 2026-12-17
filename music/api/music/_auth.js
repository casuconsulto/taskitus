// POST /api/music/auth — exchange the ui passcode for a session cookie.
// consolidated dec 11, 2026: underscore module dispatched by router.js;
// the public url is unchanged (vercel.json rewrite).
// body: { "passcode": "..." }
// success: 200 { ok: true, exp } + HttpOnly, SameSite=Strict cookie (Secure on https).
// failure: 401 { ok: false, error: "unauthorized" }.
// DELETE /api/music/auth — log out (clears the cookie).
// GET /api/music/auth — session status: 200 { ok: true, authed: bool }.
// the passcode is checked against MUSIC_UI_PASSCODE_HASH (sha256 hex).
// the secret that signs the session is MUSIC_UI_SECRET, falling back to
// the passcode hash.

const lib = require('./_lib');

module.exports = async (req, res) => {
  if (req.method === 'GET') {
    return lib.sendJson(res, 200, { ok: true, authed: lib.authedUi(req) });
  }
  if (req.method === 'DELETE') {
    res.setHeader('Set-Cookie', lib.clearSessionCookie(req));
    return lib.sendJson(res, 200, { ok: true });
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST, DELETE');
    return lib.sendError(res, 405, 'method not allowed');
  }
  let body;
  try {
    body = await lib.readJson(req);
  } catch (e) {
    return lib.sendError(res, e.status || 400, 'invalid json');
  }
  if (!lib.passcodeMatches(body.passcode)) {
    return lib.sendError(res, 401, 'unauthorized');
  }
  const { exp } = await lib.mintSession(req, res);
  return lib.sendJson(res, 200, { ok: true, exp });
};
