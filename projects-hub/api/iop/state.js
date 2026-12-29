// GET /api/iop/state — returns the shared slide number for the iop open mic deck.
// POST /api/iop/state {slide: N} — sets it. no auth, no login, no token.
// This one function also carries the demo-command channel, because the
// Vercel Hobby plan caps a deployment at 12 serverless functions and the
// hub already uses all 12 — a second iop route would break the deploy.
// The two channels stay separate: slide state lives under KV key
// `iop:slide`, demo commands under `iop:demo`, and they are never mixed.
//   GET  /api/iop/state?demo=1 — latest demo command {ok, cmd, arg, id, ts}
//   POST /api/iop/state {cmd, arg} — sets a demo command (cmd in
//          load/play/stop/pause/status/read-aloud/recording/daily-anchor), returns {ok, cmd, arg, id}
// shared state in a local json file under TENANT_DATA_DIR (one-box ec2;
// vercel kv is gone and the relay kv is not an upstash pipeline api).
const KEY_SLIDE = 'iop:slide';
const KEY_DEMO = 'iop:demo';
const TOTAL = 50;
const ALLOWED_CMDS = ['load', 'play', 'stop', 'pause', 'status', 'read-aloud', 'recording', 'daily-anchor'];

function sendJson(res, status, obj) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json(obj);
}

const fs = require('fs');
const path = require('path');
const os = require('os');

function storeFile() {
  const dir = process.env.TENANT_DATA_DIR || process.env.IOP_STATE_DIR || os.tmpdir();
  return path.join(dir, 'iop-state.json');
}
function readStore() {
  try { return JSON.parse(fs.readFileSync(storeFile(), 'utf8')); } catch (e) { return {}; }
}
function writeStore(store) {
  const file = storeFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store));
  fs.renameSync(tmp, file);
}
async function kvPipeline(commands) {
  const store = readStore();
  const out = commands.map(([op, key, val]) => {
    if (op === 'GET') return store[key] ?? null;
    if (op === 'SET') { store[key] = val; return 'OK'; }
    throw Object.assign(new Error('unknown store op'), { status: 500 });
  });
  if (commands.some(([op]) => op === 'SET')) writeStore(store);
  return out;
}

async function readJson(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') return req.body ? JSON.parse(req.body) : {};
    if (typeof req.body === 'object') return req.body;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function clamp(n) {
  n = parseInt(n, 10);
  if (!Number.isFinite(n)) return 1;
  return Math.min(TOTAL, Math.max(1, n));
}

module.exports = async (req, res) => {
  try {
    if (req.method === 'GET') {
      if (req.query && (req.query.demo === '1' || req.query.demo === 1)) {
        const [raw] = await kvPipeline([['GET', KEY_DEMO]]);
        if (!raw) return sendJson(res, 200, { ok: true, cmd: null, arg: null, id: null, ts: null });
        try {
          const d = JSON.parse(raw);
          return sendJson(res, 200, { ok: true, cmd: d.cmd || null, arg: d.arg || null, id: d.id || null, ts: d.ts || null });
        } catch (e) {
          return sendJson(res, 200, { ok: true, cmd: null, arg: null, id: null, ts: null });
        }
      }
      const [raw] = await kvPipeline([['GET', KEY_SLIDE]]);
      return sendJson(res, 200, { ok: true, slide: clamp(raw), total: TOTAL });
    }
    if (req.method === 'POST') {
      const body = await readJson(req);
      if (body.cmd !== undefined && body.cmd !== null) {
        const cmd = String(body.cmd).trim().toLowerCase();
        if (ALLOWED_CMDS.indexOf(cmd) === -1) return sendJson(res, 400, { ok: false, error: 'unknown demo command' });
        const arg = body.arg === undefined || body.arg === null ? null : String(body.arg);
        const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
        await kvPipeline([['SET', KEY_DEMO, JSON.stringify({ cmd, arg, id, ts: Date.now() })]]);
        return sendJson(res, 200, { ok: true, cmd, arg, id });
      }
      const slide = clamp(body.slide);
      await kvPipeline([['SET', KEY_SLIDE, String(slide)]]);
      return sendJson(res, 200, { ok: true, slide, total: TOTAL });
    }
    res.setHeader('Allow', 'GET, POST');
    return sendJson(res, 405, { ok: false, error: 'method not allowed' });
  } catch (e) {
    return sendJson(res, e.status || 502, { ok: false, error: 'state unavailable' });
  }
};
