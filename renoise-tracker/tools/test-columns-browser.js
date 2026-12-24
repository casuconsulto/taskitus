// test-columns-browser.js — headless proof for jobs 2+3 UI:
// grouped multi-column project opens, headers carry cols
// steppers + group controls, ctrl+a selection is visible,
// inspector is a bottom sheet at 390px and docked right on
// desktop, no horizontal page overflow either way.
// usage: node tools/test-columns-browser.js
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const DIR = path.resolve(__dirname, '..');
const PORT = 8127;
const PID = 'p-columns1';
const CHROME = process.env.CHROME_BIN ||
  '/home/hatch/tmp-browsers/chrome-linux64/chrome';
const PROFILE = fs.mkdtempSync('/tmp/trackist-col-profile-');
const MIME = { '.html': 'text/html', '.css': 'text/css',
  '.js': 'text/javascript', '.json': 'application/json',
  '.woff2': 'font/woff2', '.png': 'image/png',
  '.xrns': 'application/zip',
  '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let p = path.join(DIR, (url === '/' ||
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
  else {
    fail++;
    console.log('FAIL', name,
      extra === undefined ? '' : JSON.stringify(extra));
  }
}

const project = { ok: true, project: {
  id: PID, title: 'grouped phonk', version: 2, song: {
    schema: 'trackist-project-song/1', title: 'grouped phonk',
    bpm: 140, lpb: 4,
    tracks: [
      { name: 'drums bus', group: true, volume: 0.9 },
      { name: 'drums', parentIndex: 0, noteColumns: 3,
        defaultInstrument: 0 },
      { name: 'sub bass', parentIndex: 0,
        defaultInstrument: 1 },
      { name: 'bell lead', defaultInstrument: 2 },
    ],
    instruments: [
      { name: 'phonk kit', kind: 'meta', mapping: {
        type: 'kit', pads: [
          { note: 36, child: 'kick' },
          { note: 42, child: 'closed-hat' },
          { note: 56, child: 'cowbell' } ] } },
      { name: 'reese bass', kind: 'synth',
        engine: 'subtractive', preset: 'reese' },
      { name: 'fm bell', kind: 'synth', engine: 'fm',
        params: {} },
    ],
    instrumentPool: [
      { id: 'kick', name: 'kick', kind: 'synth',
        engine: 'drum', preset: 'kick-808' },
      { id: 'closed-hat', name: 'closed hat', kind: 'synth',
        engine: 'drum', preset: 'hat-closed' },
      { id: 'cowbell', name: 'cowbell', kind: 'synth',
        engine: 'drum', preset: 'cowbell' },
    ],
    patterns: [{ name: 'loop', numberOfLines: 16, tracks: [
      {},
      { lines: { '0': { notes: [
        { note: 'C-3', column: 0 },
        { note: 'F#3', column: 1 },
        { note: 'G#4', column: 2 } ] } } },
      { lines: { '0': { notes: [{ note: 'C-2' }] } } },
      { lines: { '8': { notes: [{ note: 'C-5' }] } } },
    ] }],
    sequence: [{ pattern: 0 }],
  } } };

async function main() {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox',
    '--disable-gpu', `--user-data-dir=${PROFILE}`,
    '--remote-debugging-port=9226', '--window-size=390,844',
    '--autoplay-policy=no-user-gesture-required',
    `http://127.0.0.1:${PORT}/${PID}`], { stdio: 'ignore' });
  try {
    let targets;
    for (let i = 0; i < 60; i++) {
      await sleep(300);
      try {
        targets = await (await fetch(
          'http://127.0.0.1:9226/json/list')).json();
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
        let body;
        if (url.endsWith('/proposals')) {
          body = Buffer.from(JSON.stringify({ proposals: [] }));
        } else if (url.endsWith('/api/session')) {
          body = Buffer.from(JSON.stringify(
            { ok: true, who: 'oz' }));
        } else if (url.endsWith('/save')) {
          const saved = JSON.parse(JSON.stringify(project));
          saved.project.version = 3;
          body = Buffer.from(JSON.stringify(
            { ok: true, project: saved.project,
              warnings: [] }));
        } else {
          body = Buffer.from(JSON.stringify(project));
        }
        send('Fetch.fulfillRequest', {
          requestId: d.params.requestId, responseCode: 200,
          responseHeaders: [
            { name: 'content-type', value: 'application/json' },
            { name: 'access-control-allow-origin',
              value: `http://127.0.0.1:${PORT}` },
            { name: 'access-control-allow-credentials',
              value: 'true' }],
          body: body.toString('base64'),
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
        { expression: expr, awaitPromise: true,
          returnByValue: true });
      if (r.result.exceptionDetails) {
        throw new Error(JSON.stringify(
          r.result.exceptionDetails).slice(0, 600));
      }
      return r.result.result.value;
    };
    let state = null;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      state = await evalJs(`(() => {
        const a = window.trackerApp;
        return {
          ready: !!(a && a.song && a.currentLibraryItem &&
            a.currentLibraryItem.source === 'project'),
          tracks: a && a.song ? a.song.tracks.map(t =>
            t.type + ':' + t.name + ':' +
            (t.visibleNoteColumns || 0)) : null,
          headers: [...document.querySelectorAll(
            '.track-header')].map(h => h.textContent
              .replace(/\\s+/g, ' ').trim().slice(0, 60)),
          overflow: document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
          selBar: !!document.getElementById('selection-bar'),
          saveBtn: (() => { const b = document
            .getElementById('btn-save-project');
            return b ? !b.hidden : null; })(),
        }; })()`);
      if (state.ready) break;
    }
    console.log(JSON.stringify(state));
    check('grouped project loads', state.ready);
    check('group + 3-column drums track in model',
      state.tracks[0].startsWith('SequencerGroupTrack') &&
      state.tracks[1].endsWith(':3'), state.tracks);
    check('headers name group + cols steppers',
      state.headers.some((h) => h.includes('drums bus (2)')) &&
      state.headers.some((h) => h.includes('cols 3')),
      state.headers);
    check('390px no page horizontal overflow',
      state.overflow <= 0, state.overflow);
    check('selection bar + save version button present',
      state.selBar && state.saveBtn === true, state);

    const sel = await evalJs(`(() => {
      const a = window.trackerApp;
      a.cursor.trackIdx = 1; a.cursor.lineIdx = 0;
      a.cursor.colType = 'note'; a.cursor.colIndex = 1;
      window.dispatchEvent(new KeyboardEvent('keydown',
        { key: 'a', code: 'KeyA', ctrlKey: true,
          bubbles: true }));
      const first = a.selection && a.selection.level;
      window.dispatchEvent(new KeyboardEvent('keydown',
        { key: 'a', code: 'KeyA', ctrlKey: true,
          bubbles: true }));
      return {
        first, level: a.selection && a.selection.level,
        label: document.getElementById('selection-label')
          .textContent,
        highlighted: document.querySelectorAll(
          '.cell-token.in-selection').length,
      }; })()`);
    check('ctrl+a escalates column -> track, cells marked',
      sel.first === 'column' && sel.level === 'track' &&
      sel.highlighted > 0 && /sel/.test(sel.label), sel);

    const insp = await evalJs(`(async () => {
      const a = window.trackerApp;
      a.currentInstrumentIdx = 0;
      a.inspector.open();
      await new Promise(r => setTimeout(r, 200));
      const el = document.getElementById('inspector');
      const rect = el.getBoundingClientRect();
      const out = {
        hidden: el.hidden,
        title: document.getElementById('inspector-title')
          .textContent,
        tabs: [...document.querySelectorAll('.inspector-tab')]
          .map(t => t.textContent),
        pads: document.querySelectorAll('.insp-map-row').length,
        position: getComputedStyle(el).position,
        width: Math.round(rect.width),
        viewport: innerWidth,
        overflow: document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      };
      // follow selection to a pool sub
      const poolIdx = a.song.instruments.findIndex(i => i.pool);
      a.currentInstrumentIdx = poolIdx;
      a.inspector.refresh();
      await new Promise(r => setTimeout(r, 100));
      out.poolTitle = document.getElementById('inspector-title')
        .textContent;
      out.poolTabs = [...document.querySelectorAll(
        '.inspector-tab')].map(t => t.textContent);
      out.sliders = document.querySelectorAll(
        '#inspector-body input[type=range]').length;
      return out;
    })()`);
    check('inspector bottom sheet at 390px, meta mapping rows',
      insp.hidden === false && insp.position === 'fixed' &&
      insp.width <= insp.viewport && insp.pads === 3 &&
      insp.tabs.includes('mapping'), insp);
    check('inspector follows pool sub selection',
      /\(pool\)/.test(insp.poolTitle) &&
      insp.poolTabs.includes('params') && insp.sliders > 0,
      insp);
    check('390px inspector open: still no page overflow',
      insp.overflow <= 0, insp.overflow);

    await send('Emulation.setDeviceMetricsOverride',
      { width: 1280, height: 800, deviceScaleFactor: 1,
        mobile: false });
    await sleep(400);
    const desk = await evalJs(`(() => {
      const el = document.getElementById('inspector');
      const rect = el.getBoundingClientRect();
      return {
        position: getComputedStyle(el).position,
        right: Math.round(innerWidth - rect.right),
        width: Math.round(rect.width),
        overflow: document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      }; })()`);
    check('inspector docked right on desktop',
      desk.position !== 'fixed' && desk.right <= 2 &&
      desk.width >= 280 && desk.overflow <= 0, desk);

    const saved = await evalJs(`(async () => {
      const a = window.trackerApp;
      a.triggerAutosave();
      const dirty = a.projectDirty;
      await a.saveProject();
      return { dirty, dirtyAfter: a.projectDirty,
        version: a.currentLibraryItem.version };
    })()`);
    check('save-back posts and lands new version',
      saved.dirty === true && saved.dirtyAfter === false &&
      saved.version === 3, saved);

    check('no page exceptions', errors.length === 0, errors);
    ws.close();
  } finally {
    chrome.kill();
    server.close();
  }
  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
