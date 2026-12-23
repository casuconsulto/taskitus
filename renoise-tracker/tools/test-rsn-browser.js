// test-rsn-browser.js — real headless-chromium .rsn check
// (oz dec 21 2026): serves renoise-tracker, opens player mode,
// drops a synthetic .rsn (tools/rsn-fixture.js) through the
// real drop handler, and verifies the lazy worker decoder,
// set -> tracks explorer group, spc panel, queue context, and
// 390px no-overflow. usage: node tools/test-rsn-browser.js
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const DIR = path.resolve(__dirname, '..');
const PORT = 8124;
const CHROME = process.env.CHROME_BIN ||
  '/home/hatch/tmp-browsers/chrome-linux64/chrome';
const PROFILE = fs.mkdtempSync('/home/hatch/workspace/.trackist-rsn-profile-');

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
    /^\/(player|tracker)\//.test(url)) ? 'index.html' : url);
  if (!p.startsWith(DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type':
      MIME[path.extname(p)] || 'application/octet-stream' });
    res.end(data);
  });
});

async function main() {
  // synthetic set bytes, built by the same fixture module the
  // node suite uses
  const { buildRar4, makeSyntheticSpc } = await import(
    'file://' + path.join(DIR, 'tools/rsn-fixture.js'));
  const arc = buildRar4([
    { name: '01 title.spc',
      data: makeSyntheticSpc('title theme', 'synthetic game', 'tacitus') },
    { name: 'readme.txt', data: new TextEncoder().encode('notes') },
    { name: '02 boss.spc',
      data: makeSyntheticSpc('boss theme', 'synthetic game', 'tacitus') },
  ], { solid: true });
  const arcB64 = Buffer.from(arc).toString('base64');

  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    `--user-data-dir=${PROFILE}`, '--remote-debugging-port=9223',
    '--window-size=1280,900',
    '--autoplay-policy=no-user-gesture-required',
    `http://127.0.0.1:${PORT}/player`,
  ], { stdio: 'ignore' });
  try {
    let targets;
    for (let i = 0; i < 50; i++) {
      await sleep(300);
      try {
        targets = await (await fetch(
          'http://127.0.0.1:9223/json/list')).json();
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
    await send('Page.enable');
    await send('Runtime.enable');
    await sleep(4000);

    const dropped = await evalJs(`(async () => {
      const app = window.trackerApp;
      if (!app) return { error: 'no app' };
      const bin = atob(${JSON.stringify(arcB64)});
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const file = new File([bytes], 'synthetic.rsn');
      const dt = new DataTransfer();
      dt.items.add(file);
      const loaded = new Promise((r) =>
        window.addEventListener('trackist:rsn-loaded',
          (e) => r(e.detail), { once: true }));
      window.dispatchEvent(new DragEvent('drop',
        { dataTransfer: dt, bubbles: true, cancelable: true }));
      const detail = await Promise.race([loaded,
        new Promise((r) => setTimeout(() => r(null), 15000))]);
      await new Promise((r) => setTimeout(r, 500));
      const group = document.querySelector('.vfs-rsn-group');
      return {
        detail,
        sets: app.rsnSets.length,
        tracks: app.rsnSets[0]?.tracks.map((t) => t.title),
        skipped: app.rsnSets[0]?.skipped,
        groupText: group ? group.textContent.replace(/\\s+/g, ' ') : null,
        trackRows: group
          ? group.querySelectorAll('.vfs-file-node').length : 0,
        spcPanel: !!document.getElementById('spc-stage') &&
          !document.getElementById('spc-stage').hidden &&
          [...document.querySelectorAll('.spc-voice-card')]
            .filter((c) => !c.hidden).length === 8,
        songTitle: document.getElementById('song-title')?.textContent,
        context: app.playbackContextItems().map((t) => t.title),
        currentRsnTrackId: app.currentRsnTrackId,
      };
    })()`);
    check('drop .rsn: rsn-loaded event with set identity',
      dropped && dropped.detail &&
      dropped.detail.containerTitle === 'synthetic game' &&
      dropped.detail.trackCount === 2 &&
      dropped.detail.solid === true,
      JSON.stringify(dropped && dropped.detail));
    check('drop .rsn: set -> tracks group in explorer',
      dropped && dropped.sets === 1 && dropped.trackRows === 2 &&
      /synthetic game/.test(dropped.groupText || '') &&
      /memory only/.test(dropped.groupText || ''),
      JSON.stringify(dropped && dropped.groupText));
    check('drop .rsn: skipped readme named in explorer',
      dropped && /readme\.txt/.test(dropped.groupText || ''),
      JSON.stringify(dropped && dropped.skipped));
    check('drop .rsn: first track loaded in spc player',
      dropped && dropped.spcPanel &&
      /title theme/.test(dropped.songTitle || ''),
      JSON.stringify(dropped && dropped.songTitle));
    check('queue context is the set tracks',
      dropped && JSON.stringify(dropped.context) ===
        JSON.stringify(['title theme', 'boss theme']),
      JSON.stringify(dropped && dropped.context));

    const next = await evalJs(`(async () => {
      const app = window.trackerApp;
      const second = app.rsnSets[0].tracks[1];
      const ok = await app.loadVfsItem(second);
      await app.playCurrent();
      await new Promise((r) => setTimeout(r, 300));
      return {
        ok,
        title: document.getElementById('song-title')?.textContent,
        playing: app.isCurrentPlaying(),
        current: app.currentRsnTrackId === second.id,
        context: app.playbackContextItems().map((t) => t.title),
      };
    })()`);
    check('second set track loads + plays, context stays the set',
      next && next.ok && next.playing && next.current &&
      /boss theme/.test(next.title || '') &&
      next.context.length === 2,
      JSON.stringify(next));

    // search within set narrows explorer + queue context
    const searched = await evalJs(`(async () => {
      const app = window.trackerApp;
      app.vfsSearchQuery = 'boss';
      app.renderVfsTree();
      const group = document.querySelector('.vfs-rsn-group');
      const rows = group
        ? group.querySelectorAll('.vfs-file-node').length : 0;
      const context = app.playbackContextItems().map((t) => t.title);
      app.vfsSearchQuery = '';
      app.renderVfsTree();
      return { rows, context };
    })()`);
    check('search within set narrows rows + queue',
      searched && searched.rows === 1 &&
      JSON.stringify(searched.context) === JSON.stringify(['boss theme']),
      JSON.stringify(searched));

    // 390px: no horizontal overflow with the rsn section open
    await send('Emulation.setDeviceMetricsOverride', {
      width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(500);
    const mobile = await evalJs(`(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      rsnGroup: !!document.querySelector('.vfs-rsn-group'),
    }))()`);
    check('390px: no horizontal overflow',
      mobile && mobile.scrollWidth <= mobile.innerWidth + 1,
      JSON.stringify(mobile));

    const errors = events.filter((e) =>
      e.method === 'Runtime.exceptionThrown');
    check('no page exceptions', errors.length === 0,
      JSON.stringify(errors.slice(0, 2)));
    ws.close();
  } finally {
    chrome.kill();
    server.close();
  }
  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
