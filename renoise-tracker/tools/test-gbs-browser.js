// test-gbs-browser.js — real headless-chromium .gbs check
// (oz dec 21 2026): serves renoise-tracker, opens player mode,
// drops a synthetic .gbs (tools/gbs-fixture.js) through the
// real drop handler, verifies file -> subsongs explorer group,
// 4-voice stage, queue context, next subsong, search, and
// 390px no-overflow. usage: node tools/test-gbs-browser.js
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const DIR = path.resolve(__dirname, '..');
const PORT = 8125;
const CHROME = process.env.CHROME_BIN ||
  '/home/hatch/tmp-browsers/chrome-linux64/chrome';
const PROFILE = fs.mkdtempSync('/home/hatch/workspace/.trackist-gbs-profile-');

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
  const { mainFixture } = await import(
    'file://' + path.join(DIR, 'tools/gbs-fixture.js'));
  const arcB64 = Buffer.from(mainFixture()).toString('base64');

  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    `--user-data-dir=${PROFILE}`, '--remote-debugging-port=9224',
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
          'http://127.0.0.1:9224/json/list')).json();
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
      const file = new File([bytes], 'synthetic quest.gbs');
      const dt = new DataTransfer();
      dt.items.add(file);
      const loaded = new Promise((r) =>
        window.addEventListener('trackist:gbs-loaded',
          (e) => r(e.detail), { once: true }));
      window.dispatchEvent(new DragEvent('drop',
        { dataTransfer: dt, bubbles: true, cancelable: true }));
      const detail = await Promise.race([loaded,
        new Promise((r) => setTimeout(() => r(null), 15000))]);
      await new Promise((r) => setTimeout(r, 700));
      const group = document.querySelector('.vfs-gbs-group');
      const cards = [...document.querySelectorAll('.spc-voice-card')];
      return {
        detail,
        sets: app.gbsSets.length,
        tracks: app.gbsSets[0]?.tracks.map((t) => t.title),
        groupText: group ? group.textContent.replace(/\s+/g, ' ') : null,
        trackRows: group
          ? group.querySelectorAll('.vfs-file-node').length : 0,
        stage: !!document.getElementById('spc-stage') &&
          !document.getElementById('spc-stage').hidden,
        engine: document.documentElement.dataset.engine,
        kind: app.engineKind,
        visibleCards: cards.filter((c) => !c.hidden).length,
        labels: cards.filter((c) => !c.hidden)
          .map((c) => c.querySelector('.spc-voice-label').textContent),
        songTitle: document.getElementById('song-title')?.textContent,
        context: app.playbackContextItems().map((t) => t.title),
        currentGbsTrackId: app.currentGbsTrackId,
        policy: app.enginePlayer?.policySeconds,
        pill: !!document.querySelector('.vfs-pill[data-fmt="GBS"]'),
      };
    })()`);
    check('drop .gbs: gbs-loaded event with set identity',
      dropped && dropped.detail &&
      dropped.detail.containerTitle === 'synthetic quest' &&
      dropped.detail.trackCount === 2,
      JSON.stringify(dropped && dropped.detail));
    check('drop .gbs: file -> subsongs group in explorer',
      dropped && dropped.sets === 1 && dropped.trackRows === 2 &&
      /ynthetic que/.test(dropped.groupText || '') &&
      /memory/.test(dropped.groupText || ''),
      JSON.stringify(dropped && dropped.groupText));
    check('drop .gbs: 4-voice stage, engine=gbs, pill present',
      dropped && dropped.stage && dropped.engine === 'gbs' &&
      dropped.kind === 'gbs' && dropped.visibleCards === 4 &&
      dropped.pill &&
      JSON.stringify(dropped.labels) ===
        JSON.stringify(['pulse 1', 'pulse 2', 'wave', 'noise']),
      JSON.stringify(dropped));
    check('drop .gbs: first subsong loaded, policy cap set',
      dropped && /synthetic quest #1/.test(dropped.songTitle || '') &&
      dropped.policy === 180,
      JSON.stringify(dropped && dropped.songTitle));
    check('queue context is the subsongs',
      dropped && JSON.stringify(dropped.context) ===
        JSON.stringify(['synthetic quest #1', 'synthetic quest #2']),
      JSON.stringify(dropped && dropped.context));

    // oz dec 21 iphone: next while playing -> acts playing,
    // silent. iphone uses the media-element stream route, so
    // force it: play subsong 1, click NEXT, subsong 2 must be
    // audibly playing (element unpaused + analyser peak), not
    // just engine.playing=true into a paused element.
    const nextWhilePlaying = await evalJs(`(async () => {
      const app = window.trackerApp;
      const peak = () => {
        const an = app.audio.masterAnalyser;
        if (!an) return 0;
        const buf = new Float32Array(an.fftSize);
        an.getFloatTimeDomainData(buf);
        let p = 0;
        for (const v of buf) p = Math.max(p, Math.abs(v));
        return p;
      };
      const peakOver = async (ms) => {
        let p = 0;
        const end = performance.now() + ms;
        while (performance.now() < end) {
          p = Math.max(p, peak());
          await new Promise((r) => setTimeout(r, 50));
        }
        return p;
      };
      localStorage.setItem('trackistBgRoute', 'stream');
      await app.playCurrent();
      await new Promise((r) => setTimeout(r, 900));
      const before = {
        subsong: app.enginePlayer.songIndex,
        route: app.audio.outputRoute,
        elementPaused: app.audio.mediaElement?.paused,
        peak: await peakOver(600),
      };
      document.getElementById('btn-next-song').click();
      await new Promise((r) => setTimeout(r, 900));
      const pos1 = app.enginePlayer.position;
      const after = {
        subsong: app.enginePlayer.songIndex,
        title: document.getElementById('song-title')?.textContent,
        playing: app.isCurrentPlaying(),
        audioPlaying: app.audio.isPlaying,
        wanted: app.audio._mediaPlayWanted,
        elementPaused: app.audio.mediaElement?.paused,
        ctxState: app.audio.ctx?.state,
        peak: await peakOver(800),
        pos1,
        pos2: app.enginePlayer.position,
      };
      // prev while playing, same contract back to subsong 1
      document.getElementById('btn-prev-song').click();
      await new Promise((r) => setTimeout(r, 900));
      const prev = {
        subsong: app.enginePlayer.songIndex,
        playing: app.isCurrentPlaying(),
        elementPaused: app.audio.mediaElement?.paused,
        peak: await peakOver(800),
      };
      return { before, after, prev };
    })()`);
    check('stream route: subsong 1 audible before next',
      nextWhilePlaying && nextWhilePlaying.before.route === 'stream' &&
      nextWhilePlaying.before.elementPaused === false &&
      nextWhilePlaying.before.peak > 0.01,
      JSON.stringify(nextWhilePlaying && nextWhilePlaying.before));
    check('next while playing: subsong 2 audible, element live',
      nextWhilePlaying && nextWhilePlaying.after.subsong === 1 &&
      nextWhilePlaying.after.playing &&
      nextWhilePlaying.after.audioPlaying &&
      nextWhilePlaying.after.wanted &&
      nextWhilePlaying.after.elementPaused === false &&
      nextWhilePlaying.after.peak > 0.01 &&
      nextWhilePlaying.after.pos2 > nextWhilePlaying.after.pos1,
      JSON.stringify(nextWhilePlaying && nextWhilePlaying.after));
    check('prev while playing: subsong 1 audible again',
      nextWhilePlaying && nextWhilePlaying.prev.subsong === 0 &&
      nextWhilePlaying.prev.playing &&
      nextWhilePlaying.prev.elementPaused === false &&
      nextWhilePlaying.prev.peak > 0.01,
      JSON.stringify(nextWhilePlaying && nextWhilePlaying.prev));

    // viz smoothness (oz chunky): stage draws every raf, not
    // 33ms cap; history window is the 256pt decimated ring.
    const viz = await evalJs(`(async () => {
      const stage = document.getElementById('spc-stage');
      const stats = stage._drawStats;
      const d0 = stats.draws;
      const t0 = performance.now();
      await new Promise((r) => setTimeout(r, 1000));
      const draws = stats.draws - d0;
      const elapsed = performance.now() - t0;
      const snap = window.trackerApp.enginePlayer.voiceSnapshot();
      return { draws, elapsed,
        fps: draws / (elapsed / 1000),
        histLen: snap[0].waveform.length };
    })()`);
    check('stage viz draws at raf rate, 256pt history',
      viz && viz.fps >= 40 && viz.histLen === 256,
      JSON.stringify(viz));

    // shuffle next + repeat-one at policy cap, stream route
    const shuffleRepeat = await evalJs(`(async () => {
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
      const beforeSub = app.enginePlayer.songIndex;
      document.getElementById('btn-shuffle').click();
      document.getElementById('btn-next-song').click();
      await new Promise((r) => setTimeout(r, 900));
      const shuffled = {
        from: beforeSub,
        subsong: app.enginePlayer.songIndex,
        playing: app.isCurrentPlaying(),
        elementPaused: app.audio.mediaElement?.paused,
        peak: await peakOver(600),
      };
      document.getElementById('btn-shuffle').click();
      const rp = document.getElementById('btn-repeat');
      rp.click(); rp.click(); // off -> all -> one
      const repeatText = rp.textContent;
      app.enginePlayer.policySeconds =
        app.enginePlayer.position + 1.0;
      await new Promise((r) => setTimeout(r, 2200));
      const repeated = {
        subsong: app.enginePlayer.songIndex,
        playing: app.isCurrentPlaying(),
        elementPaused: app.audio.mediaElement?.paused,
        position: app.enginePlayer.position,
        peak: await peakOver(600),
      };
      rp.click(); // one -> off
      app.enginePlayer.policySeconds = 180;
      return { shuffled, repeatText, repeated };
    })()`);
    check('shuffle next while playing: other subsong audible',
      shuffleRepeat &&
      shuffleRepeat.shuffled.subsong !== shuffleRepeat.shuffled.from &&
      shuffleRepeat.shuffled.playing &&
      shuffleRepeat.shuffled.elementPaused === false &&
      shuffleRepeat.shuffled.peak > 0.01,
      JSON.stringify(shuffleRepeat && shuffleRepeat.shuffled));
    check('repeat-one at cap: same subsong restarts audible',
      shuffleRepeat && /ONE/.test(shuffleRepeat.repeatText) &&
      shuffleRepeat.repeated.subsong ===
        shuffleRepeat.shuffled.subsong &&
      shuffleRepeat.repeated.playing &&
      shuffleRepeat.repeated.elementPaused === false &&
      shuffleRepeat.repeated.peak > 0.01,
      JSON.stringify(shuffleRepeat));

    const next = await evalJs(`(async () => {
      const app = window.trackerApp;
      const second = app.gbsSets[0].tracks[1];
      const ok = await app.loadVfsItem(second);
      await app.playCurrent();
      await new Promise((r) => setTimeout(r, 700));
      const snap = app.enginePlayer.voiceSnapshot();
      return {
        ok,
        title: document.getElementById('song-title')?.textContent,
        playing: app.isCurrentPlaying(),
        position: app.enginePlayer.position,
        current: app.currentGbsTrackId === second.id,
        subsong: app.enginePlayer.songIndex,
        voices: snap.length,
        context: app.playbackContextItems().map((t) => t.title),
      };
    })()`);
    check('second subsong loads + plays, context stays subsongs',
      next && next.ok && next.playing && next.current &&
      next.subsong === 1 && next.voices === 4 &&
      next.position > 0 &&
      /synthetic quest #2/.test(next.title || '') &&
      next.context.length === 2,
      JSON.stringify(next));

    const searched = await evalJs(`(async () => {
      const app = window.trackerApp;
      app.vfsSearchQuery = '#2';
      app.renderVfsTree();
      const group = document.querySelector('.vfs-gbs-group');
      const rows = group
        ? group.querySelectorAll('.vfs-file-node').length : 0;
      const context = app.playbackContextItems().map((t) => t.title);
      app.vfsSearchQuery = '';
      app.renderVfsTree();
      return { rows, context };
    })()`);
    check('search within set narrows rows + queue',
      searched && searched.rows === 1 &&
      JSON.stringify(searched.context) ===
        JSON.stringify(['synthetic quest #2']),
      JSON.stringify(searched));

    await send('Emulation.setDeviceMetricsOverride', {
      width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(500);
    const mobile = await evalJs(`(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      gbsGroup: !!document.querySelector('.vfs-gbs-group'),
      stage: !document.getElementById('spc-stage').hidden,
    }))()`);
    check('390px: no horizontal overflow, stage visible',
      mobile && mobile.scrollWidth <= mobile.innerWidth + 1 &&
      mobile.stage,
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
