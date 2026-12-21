// test-pattern-perf.js — pattern-change main-thread budget
// (oz dec 21 2026: dead feelings audio stalls, solnedgang
// "totally freezes on pattern changes"). pattern advance used
// to rebuild the whole pattern DOM (21k nodes at 32ch, a click
// listener per token) and re-scan it repeatedly for player
// AUTO display, blocking the main thread 200-390ms in this
// harness — past the 0.1s audio schedule-ahead, so the
// scheduler starved and audio gapped at every pattern change.
//
// checks, real headless chromium, solnedgang (xm-278, 32ch)
// playing in player mode across >=2 pattern transitions:
//  - position callback (pattern render) stays under budget
//  - token DOM nodes are reused across pattern changes
//    (same structure => update text, never rebuild)
//  - AUTO display still updates per pattern (empty-track
//    count changes / dataset stamped, no stale display)
//  - playback position keeps advancing, no page errors
// usage: node tools/test-pattern-perf.js
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const DIR = path.resolve(__dirname, '..');
const PORT = 8131;
const CHROME = process.env.CHROME_BIN ||
  '/home/hatch/tmp-browsers/chrome-linux64/chrome';
const PROFILE = fs.mkdtempSync(
  '/home/hatch/workspace/.trackist-perf-profile-');
const MIME = { '.html': 'text/html', '.css': 'text/css',
  '.js': 'text/javascript', '.json': 'application/json',
  '.woff2': 'font/woff2', '.png': 'image/png',
  '.xrns': 'application/zip',
  '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let p = path.join(DIR, (url === '/' || url === '/player' ||
    /^\/(player|tracker)\//.test(url) ||
    /^\/([0-9A-Za-z]{8}|[a-z0-9]+(?:-[a-z0-9]+)+)$/.test(url))
    ? 'index.html' : url);
  if (!p.startsWith(DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type':
      MIME[path.extname(p)] || 'application/octet-stream' });
    res.end(data);
  });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ?? ''); }
}

async function main() {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    `--user-data-dir=${PROFILE}`, '--remote-debugging-port=9231',
    '--window-size=1280,900',
    '--autoplay-policy=no-user-gesture-required',
    `http://127.0.0.1:${PORT}/player/EfRSxkNe`, // solnedgang
  ], { stdio: 'ignore' });
  try {
    let targets;
    for (let i = 0; i < 60; i++) {
      await sleep(300);
      try {
        targets = await (await fetch(
          'http://127.0.0.1:9231/json/list')).json();
        break;
      } catch { /* not up yet */ }
    }
    if (!targets) throw new Error('chrome devtools did not come up');
    const page = targets.find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let id = 0;
    const pending = new Map();
    const events = [];
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg); pending.delete(msg.id);
      } else if (msg.method) events.push(msg);
    };
    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const mid = ++id;
        const timer = setTimeout(() => {
          pending.delete(mid);
          reject(new Error(`CDP timeout: ${method}`));
        }, 30000);
        pending.set(mid, (msg) => {
          clearTimeout(timer); resolve(msg);
        });
        ws.send(JSON.stringify({ id: mid, method, params }));
      });
    const evalJs = async (expr) => {
      const r = await send('Runtime.evaluate', {
        expression: expr, returnByValue: true, awaitPromise: true });
      if (r.result?.exceptionDetails) {
        return { error: r.result.exceptionDetails.exception
          ?.description || r.result.exceptionDetails.text };
      }
      return r.result?.result?.value;
    };
    await send('Page.enable');
    await send('Runtime.enable');
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      const s = await evalJs(
        `window.trackerApp?.currentLibraryItem?.id`);
      if (s === 'xm-278') break;
      if (i === 39) throw new Error(`solnedgang not loaded: ${s}`);
    }
    await evalJs(`(() => {
      const a = window.trackerApp, e = a.audio;
      window.__perf = { posCb: [], renders: [], token: null,
        emptyCounts: [] };
      const origRender = a.renderPattern.bind(a);
      a.renderPattern = () => {
        const t0 = performance.now();
        origRender();
        window.__perf.renders.push({
          dur: performance.now() - t0, pat: a.currentPatIdx,
          nodes: document.querySelectorAll('#pattern-grid *').length,
          sameToken: window.__perf.token ===
            document.getElementById('token-0-0-note-0'),
        });
        window.__perf.token =
          document.getElementById('token-0-0-note-0');
      };
      const origPos = e.onPositionChange;
      e.onPositionChange = (p) => {
        const t0 = performance.now();
        if (origPos) origPos(p);
        window.__perf.posCb.push({
          dur: performance.now() - t0, ...p });
      };
      return true;
    })()`);
    await evalJs(`window.trackerApp.audio.play()`);
    // 64 lines * speed 4 @132bpm = ~4.85s per pattern; wait
    // for two transitions (seq >= 2) with a hard cap.
    let seq = 0;
    for (let i = 0; i < 40 && seq < 2; i++) {
      await sleep(500);
      seq = await evalJs(
        `window.trackerApp.audio.currentSeqIndex`) || 0;
    }
    await sleep(600); // let AUTO raf land after last transition
    const out = await evalJs(`(() => {
      const p = window.__perf;
      const transitions = p.posCb.filter((x) => x.lineIndex === 0 &&
        x.sequenceIndex > 0);
      return {
        seq: window.trackerApp.audio.currentSeqIndex,
        playing: window.trackerApp.audio.isPlaying,
        transitions: transitions.map((x) => ({
          seq: x.sequenceIndex, dur: Math.round(x.dur) })),
        renders: p.renders.map((x) => ({
          pat: x.pat, dur: Math.round(x.dur), nodes: x.nodes,
          sameToken: x.sameToken })),
        emptyTracks:
          document.documentElement.dataset.playerEmptyTracks,
        visibleTracks:
          document.documentElement.dataset.playerVisibleTracks,
        lag: window.trackerApp.audio.nextNoteTime -
          window.trackerApp.audio.ctx.currentTime,
      };
    })()`);
    console.log(JSON.stringify(out));
    check('solnedgang advanced >=2 patterns playing',
      out.seq >= 2 && out.playing, JSON.stringify(out));
    check('pattern-change callback under 100ms budget',
      out.transitions.length >= 2 &&
        out.transitions.every((t) => t.dur < 100),
      JSON.stringify(out.transitions));
    check('token DOM reused across pattern changes',
      out.renders.length >= 2 &&
        out.renders.slice(1).every((r) => r.sameToken),
      JSON.stringify(out.renders));
    check('AUTO display stamped for current pattern',
      out.emptyTracks !== undefined &&
        Number(out.visibleTracks) > 0,
      JSON.stringify(out));
    check('scheduler ahead of audio clock (not starved)',
      out.lag > 0, `lag=${out.lag}`);
    const errs = events.filter((e) =>
      e.method === 'Runtime.exceptionThrown');
    check('no page exceptions', errs.length === 0,
      JSON.stringify(errs.slice(0, 2)).slice(0, 500));
    await evalJs(`window.trackerApp.audio.stop()`);
    ws.close();
  } finally {
    chrome.kill('SIGKILL');
    server.close();
    fs.rmSync(PROFILE, { recursive: true, force: true });
  }
  console.log(`pattern perf: ${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
