// screenshot-material-batch.js — material-layer batch visual
// matrix (dec 13 2026): trackist x all ten trackist themes +
// hub, desktop 1280 + mobile 390, demo song loaded, nano view.
// output: ~/workspace/themes/batch-screenshots/ (never /tmp).
// lives in trackist tools/ rather than extending the themes
// repo's screenshot-pilot.cjs so batch workers don't collide
// on that file. usage: node tools/screenshot-material-batch.js
const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const { spawn } = require('child_process');

const DIR = path.resolve(__dirname, '..');
const OUT = path.join(os.homedir(), 'workspace', 'themes', 'batch-screenshots');
const PORT = 8126;
const CHROME = process.env.CHROME_BIN || '/home/hatch/tmp-browsers/chrome-linux64/chrome';
const PROFILE = fs.mkdtempSync('/home/hatch/workspace/.trackist-batch-chrome-');
const THEMES = ['renoise', 'fasttracker2', 'impulse', 'protracker', 'milky',
  'lsdj', 'famitracker', 'deflemask', 'sunvox', 'nanoloop', 'hub'];

const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.xrns': 'application/zip', '.webmanifest': 'application/json' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  const p = path.join(DIR, url === '/' ? 'index.html' : url);
  if (!p.startsWith(DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    res.end(data);
  });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    `--user-data-dir=${PROFILE}`, '--remote-debugging-port=9226',
    '--window-size=1280,900', '--autoplay-policy=no-user-gesture-required',
    `http://127.0.0.1:${PORT}/`,
  ], { stdio: 'ignore' });
  try {
    let targets;
    for (let i = 0; i < 50; i++) {
      await sleep(300);
      try { targets = await (await fetch('http://127.0.0.1:9226/json/list')).json(); break; }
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
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const mid = ++id;
      const timer = setTimeout(() => { pending.delete(mid); reject(new Error(`CDP timeout: ${method}`)); }, 20000);
      pending.set(mid, (msg) => { clearTimeout(timer); resolve(msg); });
      ws.send(JSON.stringify({ id: mid, method, params }));
    });
    const evalJs = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.result && r.result.exceptionDetails) {
        throw new Error(r.result.exceptionDetails.text + ' ' +
          (r.result.exceptionDetails.exception?.description || ''));
      }
      return r.result?.result?.value;
    };
    const shot = async (name) => {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      const file = path.join(OUT, name);
      fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
      console.log('wrote', file);
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await sleep(4000);
    await evalJs(`window.confirm = () => true;
      document.getElementById('btn-menu').click();
      setTimeout(() => document.querySelector('.vfs-demo-node[data-vfs-id="demo-xrns"]').click(), 900);`);
    await sleep(3500);
    await evalJs(`document.getElementById('btn-menu-close').click();
      document.getElementById('tab-nano').click();`);
    await sleep(600);

    for (const theme of THEMES) {
      await evalJs(`window.TrackistThemes.applyTheme('${theme}')`);
      await sleep(theme === 'hub' ? 2600 : 700);
      // computed material evidence: vars + a few rendered roles
      const probe = await evalJs(`(() => {
        const cs = getComputedStyle(document.documentElement);
        const v = (n) => cs.getPropertyValue(n).trim();
        const header = getComputedStyle(document.querySelector('header'));
        const btn = getComputedStyle(document.querySelector('header button'));
        const logo = getComputedStyle(document.querySelector('.logo-badge'));
        const tex = getComputedStyle(document.body, '::before');
        return {
          theme: document.documentElement.dataset.theme,
          panel: v('--theme-border-panel-style'),
          control: v('--theme-border-control-style'),
          separator: v('--theme-border-separator-style'),
          radiusControl: v('--theme-radius-control'),
          textureOpacity: v('--theme-texture-opacity'),
          headerBorderBottom: header.borderBottomWidth + ' ' + header.borderBottomStyle,
          buttonRadius: btn.borderRadius,
          logoTransform: logo.textTransform,
          textureLayerOpacity: tex.opacity,
        };
      })()`);
      console.log('probe', JSON.stringify(probe));
      await shot(`trackist-desktop-${theme}.png`);
    }

    await send('Emulation.setDeviceMetricsOverride',
      { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    for (const theme of THEMES) {
      await evalJs(`window.TrackistThemes.applyTheme('${theme}')`);
      await sleep(theme === 'hub' ? 2200 : 700);
      await shot(`trackist-mobile-${theme}.png`);
    }
    ws.close();
  } finally {
    chrome.kill();
    server.close();
    try { fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {}
  }
  console.log('screenshots in', OUT);
}
main().catch((e) => { console.error('HARNESS ERROR', e); process.exit(2); });
