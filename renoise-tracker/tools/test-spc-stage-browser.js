// test-spc-stage-browser.js — headless spc full-stage check
// (oz dec 21 2026): /player/spc-590 at 390 + desktop, pattern
// workspace gone, 8 voice cards fill stage, canvas painted,
// mute/solo gate, module player unchanged after switching.
// screenshots to /tmp. usage: node tools/test-spc-stage-browser.js
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const DIR = path.resolve(__dirname, '..');
const PORT = 8126;
const CHROME = process.env.CHROME_BIN ||
  '/home/hatch/tmp-browsers/chrome-linux64/chrome';
const PROFILE = fs.mkdtempSync('/home/hatch/workspace/.trackist-stage-profile-');
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra === undefined ? '' : extra); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIME = { '.html': 'text/html', '.css': 'text/css',
  '.js': 'text/javascript', '.json': 'application/json',
  '.wasm': 'application/wasm', '.woff2': 'font/woff2',
  '.png': 'image/png', '.xrns': 'application/zip',
  '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let p = path.join(DIR, (url === '/' || url === '/player' ||
    /^\/(player|tracker)\//.test(url) ||
    /^\/[A-Za-z0-9_-]+$/.test(url)) ? 'index.html' : url);
  if (!p.startsWith(DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type':
      MIME[path.extname(p)] || 'application/octet-stream' });
    res.end(data);
  });
});

async function main() {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    `--user-data-dir=${PROFILE}`, '--remote-debugging-port=9225',
    '--window-size=390,844',
    '--autoplay-policy=no-user-gesture-required',
    `http://127.0.0.1:${PORT}/player/spc-590`,
  ], { stdio: 'ignore' });
  try {
    let targets;
    for (let i = 0; i < 50; i++) {
      await sleep(300);
      try {
        targets = await (await fetch(
          'http://127.0.0.1:9225/json/list')).json();
        break;
      } catch { /* not up yet */ }
    }
    if (!targets) throw new Error('chrome devtools did not come up');
    const page = targets.find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg); pending.delete(msg.id);
      }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const mid = ++id;
      const timer = setTimeout(() => {
        pending.delete(mid);
        reject(new Error(`CDP timeout: ${method}`));
      }, 30000);
      pending.set(mid, (msg) => { clearTimeout(timer); resolve(msg); });
      ws.send(JSON.stringify({ id: mid, method, params }));
    });
    const evalJs = async (expr) => {
      const r = await send('Runtime.evaluate', {
        expression: expr, returnByValue: true, awaitPromise: true });
      if (r.result && r.result.exceptionDetails) {
        return { error: r.result.exceptionDetails.text + ' ' +
          (r.result.exceptionDetails.exception?.description || '') };
      }
      return r.result?.result?.value;
    };
    const shot = async (file) => {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(file,
        Buffer.from(r.result.data, 'base64'));
    };
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride',
      { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(6000);

    const mobile = await evalJs(`(async () => {
      const app = window.trackerApp; const out = {};
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      for (let i = 0; i < 40 && !app.spcPlayer; i++) await wait(500);
      out.hasSpc = !!app.spcPlayer;
      document.getElementById('btn-play').click();
      await wait(3000);
      out.engine = document.documentElement.dataset.engine;
      out.workspace = getComputedStyle(
        document.querySelector('.main-workspace')).display;
      out.fields = getComputedStyle(
        document.querySelector('.player-field-toggles')).display;
      out.mixer = getComputedStyle(
        document.getElementById('player-mixer')).display;
      out.vizH = document.querySelector('.player-viz-wrap')
        .getBoundingClientRect().height;
      out.cards = [...document.querySelectorAll('.spc-voice-card')]
        .filter((c) => !c.hidden).length;
      const grid = document.querySelector('.spc-voice-grid');
      out.gridH = grid.getBoundingClientRect().height;
      out.viewH = window.innerHeight;
      out.overflow = document.documentElement.scrollWidth > 390;
      out.readouts = [...document.querySelectorAll('.spc-voice-card')]
        .filter((c) => !c.hidden)
        .map((c) => c.querySelector('.spc-voice-readout').textContent);
      out.envWidths = [...document.querySelectorAll('.spc-voice-env-fill')]
        .map((e) => e.style.width);
      let painted = 0;
      for (const wave of document.querySelectorAll('.spc-voice-wave')) {
        if (!wave.width) continue;
        const px = wave.getContext('2d')
          .getImageData(0, 0, wave.width, wave.height).data;
        for (let i = 3; i < px.length; i += 16) if (px[i]) painted++;
      }
      out.painted = painted;
      document.querySelectorAll('.spc-voice-solo')[1].click();
      await wait(200);
      out.soloGates = app.spcPlayer.engine.voices[1].muted === false &&
        app.spcPlayer.engine.voices[0].muted === true;
      document.querySelectorAll('.spc-voice-solo')[1].click();
      document.querySelectorAll('.spc-voice-mute')[0].click();
      await wait(200);
      out.muteGates = app.spcPlayer.engine.voices[0].muted === true &&
        app.spcPlayer.engine.voices[1].muted === false;
      document.querySelectorAll('.spc-voice-mute')[0].click();
      out.position = app.spcPlayer.position;
      out.playing = app.isCurrentPlaying();
      return out;
    })()`);
    console.log(JSON.stringify(mobile, null, 1));
    check('mobile: spc stage replaces pattern/fields/mixer, viz stays',
      mobile && mobile.hasSpc && mobile.engine === 'spc' &&
      mobile.workspace === 'none' && mobile.fields === 'none' &&
      mobile.mixer === 'none' && mobile.vizH > 30,
      JSON.stringify(mobile));
    check('mobile: 8 cards fill stage, no overflow, painted, readouts',
      mobile && mobile.cards === 8 &&
      mobile.gridH > mobile.viewH * 0.35 && !mobile.overflow &&
      mobile.painted > 100 &&
      mobile.readouts.every((t) => /p:[0-9a-f]{4}/.test(t)),
      JSON.stringify(mobile));
    check('mobile: mute/solo gate, playback sustained',
      mobile && mobile.soloGates && mobile.muteGates &&
      mobile.playing && mobile.position > 2,
      JSON.stringify(mobile));
    await shot('/tmp/spc-stage-390.png');

    await send('Emulation.setDeviceMetricsOverride',
      { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(1500);
    const desktop = await evalJs(`(() => {
      const grid = document.querySelector('.spc-voice-grid');
      const cs = getComputedStyle(grid);
      return {
        cols: cs.gridTemplateColumns.split(' ').length,
        gridH: grid.getBoundingClientRect().height,
        viewH: window.innerHeight,
        overflow: document.documentElement.scrollWidth > 1280,
      };
    })()`);
    console.log(JSON.stringify(desktop));
    check('desktop: 4-col voice grid fills stage, no overflow',
      desktop && desktop.cols === 4 &&
      desktop.gridH > desktop.viewH * 0.4 && !desktop.overflow,
      JSON.stringify(desktop));
    await shot('/tmp/spc-stage-desktop.png');

    // module player unchanged: load dead feelings, stage leaves
    await send('Page.navigate',
      { url: `http://127.0.0.1:${PORT}/player/xm-138` });
    await sleep(6000);
    const mod = await evalJs(`(async () => {
      const app = window.trackerApp;
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      for (let i = 0; i < 40 && !(app.song && !app.spcPlayer); i++) {
        await wait(500);
      }
      return {
        engine: document.documentElement.dataset.engine || null,
        workspace: getComputedStyle(
          document.querySelector('.main-workspace')).display,
        stageHidden: document.getElementById('spc-stage')
          ? document.getElementById('spc-stage').hidden : true,
        patternRows: document.querySelectorAll('.pattern-row').length,
      };
    })()`);
    console.log(JSON.stringify(mod));
    check('module: stage gone, pattern workspace back',
      mod && mod.engine === null && mod.workspace !== 'none' &&
      mod.stageHidden && mod.patternRows > 0,
      JSON.stringify(mod));
    ws.close();
  } finally {
    chrome.kill();
    server.close();
    try {
      fs.rmSync(PROFILE,
        { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch { /* chrome profile cleanup race, harmless */ }
  }
  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error('HARNESS ERROR', e); process.exit(2); });
