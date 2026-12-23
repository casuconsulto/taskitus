// test-project-browser.js — headless proof that a p-<id> link
// loads the server project into the editor (oz dec 23).
// Serves the tracker locally, intercepts the same-origin
// /api/projects calls over CDP and fulfills them with the live smoke
// project json (fetched by node; fixture fallback offline) —
// headless chrome here has no direct egress, and the backend
// CORS allowlist deliberately excludes localhost. Live CORS +
// preview deploy token are verified separately by curl/driver.
// usage: node tools/test-project-browser.js
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const DIR = path.resolve(__dirname, '..');
const PORT = 8124;
const PID = 'p-b5a714f73e2555cfd4cc';
const API = 'https://trackist.preview.casuconsulto.click';
const CHROME = process.env.CHROME_BIN ||
  '/home/hatch/tmp-browsers/chrome-linux64/chrome';
const PROFILE = fs.mkdtempSync('/tmp/trackist-proj-profile-');
const MIME = { '.html': 'text/html', '.css': 'text/css',
  '.js': 'text/javascript', '.json': 'application/json',
  '.woff2': 'font/woff2', '.png': 'image/png',
  '.xrns': 'application/zip', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let p = path.join(DIR, (url === '/' ||
    /^\/(player|tracker)\//.test(url) ||
    /^\/([0-9A-Za-z]{8}|[a-z0-9]+(?:-[a-z0-9]+)+)$/.test(url))
    ? 'index.html' : url);
  if (!p.startsWith(DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200,
      { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    res.end(data);
  });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra === undefined ? '' : extra); }
}
async function apiJson(pathname, fallback) {
  try {
    const r = await fetch(API + pathname);
    if (r.ok) return await r.json();
  } catch (e) { /* offline: fixture */ }
  return fallback;
}
async function main() {
  const project = await apiJson(`/api/projects/${PID}`, { ok: true,
    project: { id: PID, title: 'smoke phonk loop', version: 1, song: {
      bpm: 140, tracks: [{ name: 'drums' }, { name: 'cowbell' }],
      patterns: [{ name: 'intro',
        lines: { '0': { notes: [{ note: 'C-4' }] } } }],
      sequence: [{ pattern: 0 }] } } });
  const proposals = await apiJson(`/api/projects/${PID}/proposals`,
    { proposals: [{ id: 1, title: 'bassline v2', rationale: 'smoke',
      author: 'agent', status: 'pending' }] });
  const session = await apiJson('/api/session', { ok: true, who: null });

  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox',
    '--disable-gpu', `--user-data-dir=${PROFILE}`,
    '--remote-debugging-port=9223', '--window-size=1280,900',
    '--autoplay-policy=no-user-gesture-required',
    `http://127.0.0.1:${PORT}/${PID}`], { stdio: 'ignore' });
  try {
    let targets;
    for (let i = 0; i < 60; i++) {
      await sleep(300);
      try {
        targets = await (await fetch('http://127.0.0.1:9223/json/list')).json();
        if (targets.find((t) => t.type === 'page')) break;
      } catch {}
    }
    const page = targets.find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let id = 0; const pending = new Map(); const errors = [];
    const send = (method, params = {}) => new Promise((r) => {
      const i = ++id; pending.set(i, r);
      ws.send(JSON.stringify({ id: i, method, params }));
    });
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.id && pending.has(d.id)) {
        pending.get(d.id)(d); pending.delete(d.id);
      }
      if (d.method === 'Runtime.exceptionThrown') {
        errors.push(d.params.exceptionDetails.text || 'exception');
      }
      if (d.method === 'Fetch.requestPaused') {
        const url = d.params.request.url;
        const body = url.endsWith('/proposals') ? proposals
          : url.endsWith('/api/session') ? session : project;
        send('Fetch.fulfillRequest', {
          requestId: d.params.requestId, responseCode: 200,
          responseHeaders: [
            { name: 'content-type', value: 'application/json' },
            { name: 'access-control-allow-origin',
              value: `http://127.0.0.1:${PORT}` },
            { name: 'access-control-allow-credentials', value: 'true' }],
          body: Buffer.from(JSON.stringify(body)).toString('base64'),
        });
      }
    };
    await send('Runtime.enable');
    await send('Fetch.enable', { patterns: [
      { urlPattern: '*/api/projects*', requestStage: 'Request' },
      { urlPattern: '*/api/session*', requestStage: 'Request' }] });
    await send('Page.enable');
    await send('Page.reload', { ignoreCache: true });
    const evalJs = async (expr) => {
      const r = await send('Runtime.evaluate',
        { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.result.exceptionDetails) {
        throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
      }
      return r.result.result.value;
    };
    let state = null;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      state = await evalJs(`(() => {
        const a = window.trackerApp;
        return {
          ready: !!(a && a.currentLibraryItem &&
            a.currentLibraryItem.source === 'project'),
          id: a && a.currentLibraryItem && a.currentLibraryItem.id,
          title: a && a.song ? a.song.global.songName : null,
          bpm: a && a.song ? a.song.global.bpm : null,
          tracks: a && a.song ? a.song.tracks.map(t => t.name) : null,
          note: a && a.song && a.song.patterns[0] &&
            a.song.patterns[0].tracks[0].lines[0]
            ? a.song.patterns[0].tracks[0].lines[0].noteColumns[0].note
            : null,
          gridHasC4: document.body.innerText.includes('C-4'),
          notice: (document.getElementById('song-link-notice') || {}).textContent,
          proposals: (document.getElementById('project-proposals') || {}).innerText || '',
          proposalButtons: document.querySelectorAll('.project-proposal-btn').length,
          loginLink: !!document.querySelector('#project-proposals a'),
          docTitle: document.title, url: location.href,
          bodyStart: document.body.innerText.slice(0, 200),
        }; })()`);
      if (state.ready && state.proposals.includes('bassline v2')) break;
    }
    console.log(JSON.stringify(state));
    check('project item loaded by p-id', state.ready && state.id === PID);
    check('title smoke phonk loop, bpm 140',
      state.title === 'smoke phonk loop' && state.bpm === 140);
    check('tracks drums/cowbell/master',
      JSON.stringify(state.tracks) ===
        JSON.stringify(['drums', 'cowbell', 'Master']));
    check('grid note C-4', state.note === 'C-4' && state.gridHasC4);
    check('synth-saw warning notice', /no sample audio/.test(state.notice || ''));
    check('pending proposal visible, no buttons logged out, login link',
      state.proposals.includes('bassline v2') &&
      state.proposalButtons === 0 && state.loginLink);
    check('no page exceptions', errors.length === 0, errors.join('; '));
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    if (shot.result.data) {
      fs.writeFileSync('/tmp/trackist-project-preview.png',
        Buffer.from(shot.result.data, 'base64'));
      console.log('screenshot: /tmp/trackist-project-preview.png');
    }
  } finally {
    chrome.kill(); server.close();
  }
  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
