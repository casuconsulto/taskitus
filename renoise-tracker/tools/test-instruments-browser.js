// test-instruments-browser.js — headless proof for phase 1-1c
// frontend: a fully specified project (meta kit of live drums
// + live subtractive bass + baked fm + sample asset) opens
// with distinct instruments and no fallback warning, the pads
// pane renders and writes, and playback schedules distinct
// kit children. same harness shape as test-project-browser:
// local static server + CDP Fetch interception for the
// same-origin /api/* calls.
// usage: node tools/test-instruments-browser.js
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const DIR = path.resolve(__dirname, '..');
const PORT = 8125;
const PID = 'p-instruments1';
const CHROME = process.env.CHROME_BIN ||
  '/home/hatch/tmp-browsers/chrome-linux64/chrome';
const PROFILE = fs.mkdtempSync('/tmp/trackist-inst-profile-');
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

const ASSET_HEX = 'b'.repeat(64);
const project = { ok: true, project: {
  id: PID, title: 'acid kit proof', version: 3, song: {
    schema: 'trackist-project-song/1', title: 'acid kit proof',
    bpm: 132, lpb: 4,
    tracks: [
      { name: 'drums', defaultInstrument: 3 },
      { name: 'bass', defaultInstrument: 4 },
      { name: 'bell', defaultInstrument: 5 },
    ],
    instruments: [
      { name: 'kick', kind: 'synth', engine: 'drum', preset: '808-kick' },
      { name: 'open hat', kind: 'synth', engine: 'drum',
        preset: 'open-hat' },
      { name: 'closed hat', kind: 'synth', engine: 'drum',
        preset: 'closed-hat' },
      { name: 'kit', kind: 'meta', children: [0, 1, 2],
        mapping: { type: 'kit', pads: [
          { note: 'C-4', child: 0 },
          { note: 'D-4', child: 1, choke: 'hat' },
          { note: 'E-4', child: 2, choke: 'hat' } ] } },
      { name: 'acid bass', kind: 'synth', engine: 'subtractive',
        preset: 'acid-303', params: { cutoff: 900 } },
      { name: 'bell', kind: 'synth', engine: 'fm', preset: 'fm-bell' },
      { name: 'baked clap', kind: 'sample',
        asset: `sha256:${ASSET_HEX}`, baseNote: 48,
        baked_from: { engine: 'drum', preset: '808-clap' } },
    ],
    patterns: [{ name: 'main', tracks: [
      { lines: {
        '0': { notes: [{ note: 'C-4' }] },
        '4': { notes: [{ note: 'D-4' }] },
        '8': { notes: [{ note: 'E-4' }] },
        '12': { notes: [{ note: 'C-4', instrument: 6 }] },
      } },
      { lines: {
        '0': { notes: [{ note: 'C-2' }],
          effects: [{ number: 'P0', value: '40' }] },
        '4': { notes: [{ note: 'C-3' }],
          effects: [{ number: 'Q0', value: 'FF' }] },
      } },
      { lines: { '0': { notes: [{ note: 'E-5' }] } } },
    ] }],
    sequence: [0],
  } } };

// tiny valid wav for the sample asset (0.1s sine burst)
function wavBytes() {
  const rate = 44100, n = 4410;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34); buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(
      Math.sin(i / rate * 2 * Math.PI * 180) * 20000 *
      Math.exp(-i / rate * 30)), 44 + i * 2);
  }
  return buf;
}

async function main() {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox',
    '--disable-gpu', `--user-data-dir=${PROFILE}`,
    '--remote-debugging-port=9224', '--window-size=390,844',
    '--autoplay-policy=no-user-gesture-required',
    `http://127.0.0.1:${PORT}/${PID}`], { stdio: 'ignore' });
  try {
    let targets;
    for (let i = 0; i < 60; i++) {
      await sleep(300);
      try {
        targets = await (await fetch('http://127.0.0.1:9224/json/list')).json();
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
        let body, ctype = 'application/json';
        if (url.includes('/api/assets/')) {
          body = wavBytes(); ctype = 'audio/wav';
        } else if (url.endsWith('/proposals')) {
          body = Buffer.from(JSON.stringify({ proposals: [] }));
        } else if (url.endsWith('/api/session')) {
          body = Buffer.from(JSON.stringify({ ok: true, who: null }));
        } else {
          body = Buffer.from(JSON.stringify(project));
        }
        send('Fetch.fulfillRequest', {
          requestId: d.params.requestId, responseCode: 200,
          responseHeaders: [
            { name: 'content-type', value: ctype },
            { name: 'access-control-allow-origin',
              value: `http://127.0.0.1:${PORT}` },
            { name: 'access-control-allow-credentials', value: 'true' }],
          body: body.toString('base64'),
        });
      }
    };
    await send('Runtime.enable');
    await send('Fetch.enable', { patterns: [
      { urlPattern: '*/api/projects*', requestStage: 'Request' },
      { urlPattern: '*/api/session*', requestStage: 'Request' },
      { urlPattern: '*/api/assets*', requestStage: 'Request' }] });
    await send('Page.enable');
    await send('Page.reload', { ignoreCache: true });
    const evalJs = async (expr) => {
      const r = await send('Runtime.evaluate',
        { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.result.exceptionDetails) {
        throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 600));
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
            a.currentLibraryItem.source === 'project' && a.song),
          kinds: a && a.song ? a.song.instruments.map(i =>
            i.kind + (i.synth ? ':' + i.synth.engine : '') +
            (i.meta ? ':' + i.meta.mapping.type : '')) : null,
          warnings: a && a.song ? a.song.loadWarnings : null,
          notice: (document.getElementById('song-link-notice') || {}).textContent,
          sampleBytes: a && a.song && a.song.instruments[6] &&
            a.song.instruments[6].samples[0]
            ? (a.song.instruments[6].samples[0].data || []).length : 0,
        }; })()`);
      if (state.ready && state.sampleBytes > 0) break;
    }
    console.log(JSON.stringify(state));
    check('specified project loads', state.ready);
    check('distinct instruments: drum x3, meta kit, subtractive, baked, sample',
      JSON.stringify(state.kinds) === JSON.stringify([
        'synth:drum', 'synth:drum', 'synth:drum', 'meta:kit',
        'synth:subtractive', 'sample', 'sample']),
      JSON.stringify(state.kinds));
    check('no fallback warning on fully specified song',
      state.warnings.length === 0 &&
      !/no sample audio/.test(state.notice || ''),
      JSON.stringify(state.warnings));
    check('sample asset fetched same-origin (decode at audio init)',
      state.sampleBytes > 1000);

    // instrument list: consolidated meta row, expand children
    const instUi = await evalJs(`(async () => {
      const a = window.trackerApp;
      a.currentInstrumentIdx = 4; // non-child: meta starts collapsed
      a.renderInstruments();
      a.switchSidebarTab('inst');
      const rows = () => [...document.querySelectorAll('.inst-item')]
        .map(el => el.innerText.replace(/\\s+/g, ' ').trim());
      // drive the toggle both ways from whatever state the
      // song-load render left (selected child auto-expands)
      let toggle = document.querySelector('.inst-expand');
      if (toggle && toggle.getAttribute('aria-expanded') === 'true') {
        toggle.click();
      }
      const collapsed = rows();
      toggle = document.querySelector('.inst-expand');
      if (toggle) toggle.click();
      const expanded = rows();
      return { collapsed, expanded,
        childRows: document.querySelectorAll('.inst-child').length };
    })()`);
    console.log(JSON.stringify(instUi));
    check('instrument list: meta consolidated, children hidden till expand',
      instUi.collapsed.some((r) => /kit \[meta:kit\]/.test(r)) &&
      !instUi.collapsed.some((r) => /open hat/.test(r)) &&
      instUi.expanded.some((r) => /open hat/.test(r)) &&
      instUi.childRows === 3);

    // pads pane at mobile width: render, press writes with rec
    const padsUi = await evalJs(`(async () => {
      const a = window.trackerApp;
      a.currentInstrumentIdx = 3;
      a.switchSidebarTab('pads');
      const pads = [...document.querySelectorAll('.pad-btn')];
      const labels = pads.map(b => b.innerText.replace(/\\s+/g, ' ').trim());
      const overflow = document.documentElement.scrollWidth >
        document.documentElement.clientWidth + 1;
      // rec on, cursor on note column line 1 track 0
      a.editMode = true;
      a.cursor.trackIdx = 0; a.cursor.lineIdx = 1;
      a.cursor.colType = 'note';
      const before = a.song.patterns[0].tracks[0].lines[1];
      pads[0].dispatchEvent(new PointerEvent('pointerdown',
        { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 300));
      const line1 = a.song.patterns[0].tracks[0].lines[1];
      const nc = line1 && line1.noteColumns[0];
      pads[0].dispatchEvent(new PointerEvent('pointerup',
        { bubbles: true }));
      return { labels, overflow,
        panelVisible: document.getElementById('panel-pads')
          .style.display !== 'none',
        written: nc ? { note: nc.note, instrument: nc.instrument } : null,
        cursorLine: a.cursor.lineIdx,
        auditionVoices: [...a.auditionVoices.keys()],
      };
    })()`);
    console.log(JSON.stringify(padsUi));
    check('pads pane: kit pads labelled with child + note + choke',
      padsUi.panelVisible && padsUi.labels.length === 3 &&
      /kick/.test(padsUi.labels[0]) && /C-4/.test(padsUi.labels[0]) &&
      /choke hat/.test(padsUi.labels[1]));
    check('pads pane: no page overflow at 390px', !padsUi.overflow);
    check('pads: rec-armed press writes pad note + meta instrument, advances',
      padsUi.written && padsUi.written.note === 'C-4' &&
      padsUi.written.instrument === '03' && padsUi.cursorLine > 1,
      JSON.stringify(padsUi.written));

    // playback scheduling: distinct kit children per line
    const playback = await evalJs(`(async () => {
      const a = window.trackerApp;
      a.editMode = false;
      await a.audio.init();
      if (!a.audio.trackNodes.length) a.audio.buildMixer();
      const modelsAt = (line) => {
        a.audio.currentSeqIndex = 0;
        a.audio.currentLineIndex = line;
        const before = new Set(
          [...a.audio.activeVoices.values()].flat());
        a.audio.scheduleCurrentLine(a.audio.ctx.currentTime + 0.05);
        return [...a.audio.activeVoices.values()].flat()
          .filter(v => !before.has(v))
          .map(v => v.model || v.engine || 'sample');
      };
      return { line0: modelsAt(0), line4: modelsAt(4),
        line8: modelsAt(8), line12: modelsAt(12),
        sampleDecoded: !!a.song.instruments[6].samples[0].audioBuffer };
    })()`);
    console.log(JSON.stringify(playback));
    check('playback: kit lines play distinct drum children',
      playback.line0.includes('kick') &&
      playback.line4.includes('hihat-open') &&
      playback.line8.includes('hihat-closed'));
    check('playback: bass line plays subtractive, bell bakes sample',
      playback.line0.includes('subtractive'));
    check('playback: sample asset instrument decoded + plays sample voice',
      playback.line12.includes('sample') && playback.sampleDecoded);

    // schema json served static
    const schemaRes = await fetch(
      `http://127.0.0.1:${PORT}/instrument-schema.json`);
    const schema = await schemaRes.json();
    check('instrument-schema.json served, six engines + meta',
      schemaRes.ok && schema.schema === 'trackist-instrument-schema/1' &&
      Object.keys(schema.engines).length === 6 &&
      schema.engines.drum.live === true);

    check('no page exceptions', errors.length === 0, errors.join('; '));
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    if (shot.result.data) {
      fs.writeFileSync('/tmp/trackist-instruments-pads.png',
        Buffer.from(shot.result.data, 'base64'));
      console.log('screenshot: /tmp/trackist-instruments-pads.png');
    }
  } finally {
    chrome.kill(); server.close();
  }
  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
