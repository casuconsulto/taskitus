// screenshot-pilot.js — material-layer pilot visual matrix.
// serves plates / tunes settings / trackist locally, drives headless
// chrome over cdp, sets data-theme/data-font per pilot theme, and
// screenshots each surface x theme. output: pilot-screenshots/
// (never /tmp — it gets wiped). usage: node tools/screenshot-pilot.cjs
const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const { spawn } = require('child_process');

const HOME = os.homedir();
const OUT = path.join(__dirname, '..', 'pilot-screenshots');
const CHROME = process.env.CHROME_BIN ||
  path.join(HOME, 'tmp-browsers/chrome-linux64/chrome');
const PROFILE = fs.mkdtempSync(path.join(HOME, 'workspace/.pilot-chrome-'));

const SURFACES = [
  { name: 'plates', root: path.join(HOME, 'workspace/vercel-apps/art-plates'), url: '/' },
  { name: 'tunes-settings', root: path.join(HOME, 'workspace/vercel-apps/player'), url: '/settings/' },
  { name: 'trackist', root: path.join(HOME, 'workspace/trackist-themes-build/renoise-tracker'), url: '/' },
];
const THEMES = [
  ['hub', 'gohu'], ['playa', 'gohu'], ['vhs', 'hack'],
  ['gameboy', 'proggyclean'], ['paper', 'daddytimemono'],
  ['lsdj', 'heavydata'], ['nanoloop', 'gohu'],
];
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.xrns': 'application/octet-stream', '.webmanifest': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function serve(root, port) {
  const server = http.createServer((req, res) => {
    let url = decodeURIComponent(req.url.split('?')[0]);
    if (url.endsWith('/')) url += 'index.html';
    const p = path.join(root, url);
    if (!p.startsWith(root)) { res.writeHead(403); return res.end(); }
    fs.readFile(p, (err, data) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((r) => server.listen(port, '127.0.0.1', () => r(server)));
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const servers = [];
  for (let i = 0; i < SURFACES.length; i++) {
    servers.push(await serve(SURFACES[i].root, 8141 + i));
  }
  const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    `--user-data-dir=${PROFILE}`, '--remote-debugging-port=9224',
    '--window-size=1100,850', '--autoplay-policy=no-user-gesture-required',
    'about:blank',
  ], { stdio: 'ignore' });
  try {
    let targets;
    for (let i = 0; i < 50; i++) {
      await sleep(300);
      try { targets = await (await fetch('http://127.0.0.1:9224/json/list')).json(); break; }
      catch { /* not up yet */ }
    }
    if (!targets) throw new Error('chrome devtools did not come up');
    const page = targets.find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    };
    const send = (method, params = {}) => new Promise((resolve) => {
      const mid = ++id;
      pending.set(mid, resolve);
      ws.send(JSON.stringify({ id: mid, method, params }));
    });
    await send('Page.enable');
    await send('Runtime.enable');
    for (let i = 0; i < SURFACES.length; i++) {
      const s = SURFACES[i];
      await send('Page.navigate', { url: `http://127.0.0.1:${8141 + i}${s.url}` });
      await sleep(3500);
      for (const [theme, font] of THEMES) {
        await send('Runtime.evaluate', { expression:
          `document.documentElement.dataset.theme=${JSON.stringify(theme)};` +
          `document.documentElement.dataset.font=${JSON.stringify(font)};` +
          `delete document.documentElement.dataset.palette;` +
          `window.scrollTo(0,0); true` });
        await sleep(700);
        const shot = await send('Page.captureScreenshot', { format: 'png' });
        const file = path.join(OUT, `${s.name}-${theme}.png`);
        fs.writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
        console.log('wrote', file);
      }
    }
    ws.close();
  } finally {
    chrome.kill();
    servers.forEach((s) => s.close());
    try { fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {}
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
