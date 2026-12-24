// test-sid-browser.js — real headless-chromium .sid check
// (oz dec 23 2026 "next"): serves renoise-tracker, opens player
// mode, drops a synthetic .sid (inline hand-assembled psid)
// through the real drop handler, verifies explorer group,
// 3-voice stage, queue context, stream-route next-while-
// playing audible (oz dec 21 iphone bug class), mute, search,
// 390px + desktop no-overflow. usage: node tools/test-sid-browser.js
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const DIR = path.resolve(__dirname, '..');
const PORT = 8127;
const CHROME = process.env.CHROME_BIN ||
  '/home/hatch/tmp-browsers/chrome-linux64/chrome';
const PROFILE = fs.mkdtempSync('/home/hatch/workspace/.trackist-sid-profile-');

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

// synthetic psid v2, 2 subsongs, hand-assembled driver.
function syntheticSid() {
  const h = new Uint8Array(0x7c);
  const put = (o, t) => { for (let i = 0; i < t.length; i++)
    h[o + i] = t.charCodeAt(i); };
  const w = (o, v) => { h[o] = v >> 8; h[o + 1] = v & 255; };
  put(0, 'PSID'); w(4, 2); w(6, 0x7c); w(8, 0x1000);
  w(10, 0x1000); w(12, 0x1030); w(14, 2); w(16, 1);
  put(22, 'synthetic sid'); put(54, 'tacitus');
  put(86, '2026 test'); w(0x76, 0x14);
  const prog = new Uint8Array(0x40);
  prog.set([0x85, 0x02, 0xa9, 0x0f, 0x8d, 0x18, 0xd4,
    0xa5, 0x02, 0x0a, 0x0a, 0x0a, 0x0a, 0x18, 0x69, 0x40,
    0x8d, 0x00, 0xd4, 0xa9, 0x11, 0x8d, 0x01, 0xd4,
    0xa9, 0x00, 0x8d, 0x05, 0xd4, 0xa9, 0xf0, 0x8d, 0x06, 0xd4,
    0xa9, 0x21, 0x8d, 0x04, 0xd4, 0x60], 0);
  prog.set([0xe6, 0x02, 0x60], 0x30);
  return new Uint8Array([...h, ...prog]);
}

async function main() {
  const arcB64 = Buffer.from(syntheticSid()).toString('base64');

  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    `--user-data-dir=${PROFILE}`, '--remote-debugging-port=9226',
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
          'http://127.0.0.1:9226/json/list')).json();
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
      const file = new File([bytes], 'synthetic sid.sid');
      const dt = new DataTransfer();
      dt.items.add(file);
      const loaded = new Promise((r) =>
        window.addEventListener('trackist:sid-loaded',
          (e) => r(e.detail), { once: true }));
      window.dispatchEvent(new DragEvent('drop',
        { dataTransfer: dt, bubbles: true, cancelable: true }));
      const detail = await Promise.race([loaded,
        new Promise((r) => setTimeout(() => r(null), 15000))]);
      await new Promise((r) => setTimeout(r, 700));
      const group = document.querySelector('.vfs-sid-group');
      const cards = [...document.querySelectorAll('.spc-voice-card')];
      return {
        detail,
        sets: app.sidSets.length,
        trackRows: group
          ? group.querySelectorAll('.vfs-file-node').length : 0,
        groupText: group ? group.textContent.replace(/\\s+/g, ' ') : null,
        stage: !!document.getElementById('spc-stage') &&
          !document.getElementById('spc-stage').hidden,
        engine: document.documentElement.dataset.engine,
        kind: app.engineKind,
        visibleCards: cards.filter((c) => !c.hidden).length,
        labels: cards.filter((c) => !c.hidden)
          .map((c) => c.querySelector('.spc-voice-label').textContent),
        songTitle: document.getElementById('song-title')?.textContent,
        context: app.playbackContextItems().map((t) => t.title),
        currentVgmTrackId: app.currentVgmTrackId,
        duration: app.enginePlayer?.duration,
        pill: !!document.querySelector('.vfs-pill[data-fmt="SID"]'),
        accept: document.getElementById('file-input')?.accept,
        desktopOverflow: document.documentElement.scrollWidth >
          window.innerWidth + 1,
      };
    })()`);
    check('drop .sid: sid-loaded event with set identity',
      dropped && dropped.detail &&
      dropped.detail.containerTitle === 'synthetic sid' &&
      dropped.detail.trackCount === 2,
      JSON.stringify(dropped && dropped.detail));
    check('drop .sid: explorer group, two subsong rows',
      dropped && dropped.sets === 1 && dropped.trackRows === 2 &&
      /memory/.test(dropped.groupText || ''),
      JSON.stringify(dropped && dropped.groupText));
    check('drop .sid: 3-voice stage, engine=sid, pill+accept',
      dropped && dropped.stage && dropped.engine === 'sid' &&
      dropped.kind === 'sid' && dropped.visibleCards === 3 &&
      dropped.pill && /\.sid/.test(dropped.accept || '') &&
      dropped.labels[0] === 'voice 1' &&
      dropped.labels[2] === 'voice 3',
      JSON.stringify(dropped));
    check('drop .sid: title loaded, policy duration 180s',
      dropped && /synthetic sid/.test(dropped.songTitle || '') &&
      Math.abs(dropped.duration - 180) < 0.01 &&
      !dropped.desktopOverflow,
      JSON.stringify(dropped && dropped.songTitle));
    check('queue context is the sid subsongs',
      dropped && JSON.stringify(dropped.context) ===
        JSON.stringify(['synthetic sid #1', 'synthetic sid #2']),
      JSON.stringify(dropped && dropped.context));

    // next while playing on the iphone stream route: single-track
    // context wraps to itself; must stay audible, not silent
    // "playing" into a paused element (oz dec 21 bug class).
    const nextWhilePlaying = await evalJs(`(async () => {
      const app = window.trackerApp;
      const peakOver = async (ms) => {
        const an = app.audio.masterAnalyser;
        const buf = new Float32Array(an.fftSize);
        let p = 0;
        const end = performance.now() + ms;
        while (performance.now() < end) {
          an.getFloatTimeDomainData(buf);
          for (const v of buf) p = Math.max(p, Math.abs(v));
          await new Promise((r) => setTimeout(r, 50));
        }
        return p;
      };
      localStorage.setItem('trackistBgRoute', 'stream');
      await app.playCurrent();
      await new Promise((r) => setTimeout(r, 700));
      const before = {
        route: app.audio.outputRoute,
        elementPaused: app.audio.mediaElement?.paused,
        peak: await peakOver(500),
        position: app.enginePlayer.position,
      };
      document.getElementById('btn-next-song').click();
      await new Promise((r) => setTimeout(r, 900));
      const pos1 = app.enginePlayer.position;
      const after = {
        title: document.getElementById('song-title')?.textContent,
        playing: app.isCurrentPlaying(),
        audioPlaying: app.audio.isPlaying,
        wanted: app.audio._mediaPlayWanted,
        elementPaused: app.audio.mediaElement?.paused,
        peak: await peakOver(700),
        pos1, pos2: app.enginePlayer.position,
      };
      return { before, after };
    })()`);
    check('stream route: sid audible before next',
      nextWhilePlaying && nextWhilePlaying.before.route === 'stream' &&
      nextWhilePlaying.before.elementPaused === false &&
      nextWhilePlaying.before.peak > 0.005,
      JSON.stringify(nextWhilePlaying && nextWhilePlaying.before));
    check('next while playing: subsong 2, audible, element live',
      nextWhilePlaying && nextWhilePlaying.after.playing &&
      nextWhilePlaying.after.audioPlaying &&
      nextWhilePlaying.after.wanted &&
      nextWhilePlaying.after.elementPaused === false &&
      nextWhilePlaying.after.peak > 0.005 &&
      nextWhilePlaying.after.pos2 > nextWhilePlaying.after.pos1,
      JSON.stringify(nextWhilePlaying && nextWhilePlaying.after));

    const muteSearch = await evalJs(`(async () => {
      const app = window.trackerApp;
      const card = document.querySelectorAll('.spc-voice-card')[0];
      card.querySelector('.spc-voice-mute').click();
      const muted = app.enginePlayer.voiceMuted(0);
      card.querySelector('.spc-voice-mute').click();
      app.vfsSearchQuery = 'synthetic';
      app.renderVfsTree();
      const group = document.querySelector('.vfs-sid-group');
      const rows = group
        ? group.querySelectorAll('.vfs-file-node').length : 0;
      app.vfsSearchQuery = 'nomatchxyz';
      app.renderVfsTree();
      const group2 = document.querySelector('.vfs-sid-group');
      const rows2 = group2
        ? group2.querySelectorAll('.vfs-file-node').length : 0;
      app.vfsSearchQuery = '';
      app.renderVfsTree();
      return { muted, rows, rows2 };
    })()`);
    check('voice mute toggles, search narrows sid rows',
      muteSearch && muteSearch.muted && muteSearch.rows === 2 &&
      muteSearch.rows2 === 0,
      JSON.stringify(muteSearch));

    await send('Emulation.setDeviceMetricsOverride', {
      width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(600);
    const mobile = await evalJs(`(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      stage: !document.getElementById('spc-stage').hidden,
      visibleCards: [...document.querySelectorAll('.spc-voice-card')]
        .filter((c) => !c.hidden).length,
    }))()`);
    check('390px: no horizontal overflow, 3-voice stage visible',
      mobile && mobile.scrollWidth <= mobile.innerWidth + 1 &&
      mobile.stage && mobile.visibleCards === 3,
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
