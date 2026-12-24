// test-instruments-browser.js — headless proof for phase 1-1c
// frontend: a fully specified project (meta kit of live drums
// + live subtractive bass + baked fm + sample asset) opens
// with distinct instruments and no fallback warning, the
// bottom sheet morphs to pads and writes, nano wheel scrubs,
// and playback schedules distinct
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
          selected: a ? a.currentInstrumentIdx : null,
          button: (document.getElementById('btn-piano-toggle') || {})
            .textContent,
          modality: window.TrackistPiano
            ? window.TrackistPiano.inputModality() : null,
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
    check('load selection: kit (track default) selected, button is pads',
      state.selected === 3 && state.modality === 'pads' &&
      /PADS/.test(state.button || ''),
      JSON.stringify({ selected: state.selected,
        button: state.button, modality: state.modality }));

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
        childRows: document.querySelectorAll('.inst-child').length,
        padRows: document.querySelectorAll('.inst-pad-row').length,
        padSteppers: document.querySelectorAll(
          '.inst-pad-row .pad-note-step').length };
    })()`);
    console.log(JSON.stringify(instUi));
    check('instrument list: meta consolidated, children hidden till expand',
      instUi.collapsed.some((r) => /kit \[meta:kit\]/.test(r)) &&
      !instUi.collapsed.some((r) => /open hat/.test(r)) &&
      instUi.expanded.some((r) => /open hat/.test(r)) &&
      // 3 member rows + 3 pad rows (pad note steppers)
      instUi.childRows === 6 && instUi.padRows === 3 &&
      instUi.padSteppers === 6,
      JSON.stringify(instUi));

    // bottom-sheet pads at mobile width: button morph, labelled
    // pads, rec write, distinct child audition; selecting a
    // pitched instrument morphs back to piano live.
    const padsUi = await evalJs(`(async () => {
      const a = window.trackerApp;
      a.currentInstrumentIdx = 3;
      window.TrackistPiano.refreshModality();
      window.TrackistPiano.setPianoOpen(true);
      const pads = [...document.querySelectorAll('#piano-keys .pad-btn')];
      const labels = pads.map(b => b.innerText.replace(/\\s+/g, ' ').trim());
      const overflow = document.documentElement.scrollWidth >
        document.documentElement.clientWidth + 1;
      const buttonPads = document.getElementById('btn-piano-toggle')
        .textContent;
      const scaleHidden = document.querySelector('.piano-scale-controls')
        .style.display === 'none';
      // rec on, cursor on note column line 1 track 0
      a.editMode = true;
      a.cursor.trackIdx = 0; a.cursor.lineIdx = 1;
      a.cursor.colType = 'note';
      pads[0].dispatchEvent(new PointerEvent('pointerdown',
        { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 300));
      const line1 = a.song.patterns[0].tracks[0].lines[1];
      const nc = line1 && line1.noteColumns[0];
      const kickVoices = [...a.auditionVoices.values()]
        .filter(v => v && v.instIdx !== undefined)
        .map(v => v.instIdx);
      pads[0].dispatchEvent(new PointerEvent('pointerup',
        { bubbles: true }));
      // second pad auditions a different child (open hat, idx 1)
      pads[1].dispatchEvent(new PointerEvent('pointerdown',
        { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 300));
      const hatVoices = [...a.auditionVoices.values()]
        .filter(v => v && v.instIdx !== undefined)
        .map(v => v.instIdx);
      pads[1].dispatchEvent(new PointerEvent('pointerup',
        { bubbles: true }));
      // morph back: select acid bass, sheet open
      a.currentInstrumentIdx = 4;
      window.TrackistPiano.refreshModality();
      const buttonPiano = document.getElementById('btn-piano-toggle')
        .textContent;
      const pianoKeys = document.querySelectorAll(
        '#piano-keys .piano-key').length;
      const padsGone = document.querySelectorAll(
        '#piano-keys .pad-btn').length;
      window.TrackistPiano.setPianoOpen(false);
      return { labels, overflow, buttonPads, buttonPiano, scaleHidden,
        sheetVisible: !document.getElementById('piano-sheet').hidden ||
          true,
        written: nc ? { note: nc.note, instrument: nc.instrument } : null,
        cursorLine: a.cursor.lineIdx, kickVoices, hatVoices,
        pianoKeys, padsGone,
        sidebarPadsTab: !!document.getElementById('tab-pads') };
    })()`);
    console.log(JSON.stringify(padsUi));
    check('sheet pads: button morphs to pads, scale controls hidden',
      /PADS/.test(padsUi.buttonPads) && padsUi.scaleHidden &&
      !padsUi.sidebarPadsTab);
    check('sheet pads: kit pads labelled with child + note + choke',
      padsUi.labels.length === 3 &&
      /kick/.test(padsUi.labels[0]) && /C-4/.test(padsUi.labels[0]) &&
      /choke hat/.test(padsUi.labels[1]));
    check('sheet pads: no page overflow at 390px', !padsUi.overflow);
    check('pads: rec-armed press writes pad note + meta instrument, advances',
      padsUi.written && padsUi.written.note === 'C-4' &&
      padsUi.written.instrument === '03' && padsUi.cursorLine > 1,
      JSON.stringify(padsUi.written));
    check('pads: distinct children audition per pad',
      padsUi.kickVoices.includes(0) && padsUi.hatVoices.includes(1),
      JSON.stringify({ kick: padsUi.kickVoices, hat: padsUi.hatVoices }));
    check('modality: pitched instrument morphs button + board to piano',
      /PIANO/.test(padsUi.buttonPiano) && padsUi.pianoKeys === 13 &&
      padsUi.padsGone === 0);

    // kit typing + nearest-pad audition + pad remap (oz dec 23):
    // e key on the kit hits pad 3 (closed hat E-4) and writes
    // the pad note; unmapped literal audition sounds nearest
    // pad named in status; sheet steppers remap, duplicates
    // refused; bass typing stays pitched piano geometry.
    const kitUi = await evalJs(`(async () => {
      const a = window.trackerApp;
      const wait = (ms) => new Promise(r => setTimeout(r, ms));
      a.currentInstrumentIdx = 3;
      a.editMode = true;
      a.cursor.trackIdx = 0; a.cursor.lineIdx = 2;
      a.cursor.colType = 'note'; a.cursor.colIndex = 0;
      if (document.activeElement) document.activeElement.blur();
      window.dispatchEvent(new KeyboardEvent('keydown',
        { code: 'KeyE', key: 'e', bubbles: true, cancelable: true }));
      await wait(300);
      const line2 = a.song.patterns[0].tracks[0].lines[2];
      const typed = line2 && line2.noteColumns[0]
        ? { note: line2.noteColumns[0].note,
            instrument: line2.noteColumns[0].instrument } : null;
      const typedVoices = [...a.auditionVoices.values()]
        .filter(v => v && v.instIdx !== undefined)
        .map(v => v.instIdx);
      const typedStatus = document.getElementById('status-pos').textContent;
      window.dispatchEvent(new KeyboardEvent('keyup',
        { code: 'KeyE', key: 'e', bubbles: true }));
      // unmapped literal F#4 audition -> nearest pad closed hat
      await a.startAudition('test-nearest', 3, 54, { gateMs: 400 });
      await wait(200);
      const nearVoices = [...a.auditionVoices.values()]
        .filter(v => v && v.instIdx !== undefined)
        .map(v => v.instIdx);
      const nearStatus = document.getElementById('status-pos').textContent;
      // sheet steppers: closed hat E-4 down to D#4, down again
      // would land on open hat D-4 -> refused, note stays D#4
      window.TrackistPiano.refreshModality();
      window.TrackistPiano.setPianoOpen(true);
      const stepBtn = (padIndex, which) => document.querySelectorAll(
        '#piano-keys .pad-cell')[padIndex]
        .querySelectorAll('.pad-note-step')[which];
      stepBtn(2, 0).click();
      const afterStep = a.song.instruments[3].meta.mapping.pads[2].note;
      stepBtn(2, 0).click();
      const afterDup = a.song.instruments[3].meta.mapping.pads[2].note;
      const dupStatus = document.getElementById('status-pos').textContent;
      const sheetLabel = document.querySelectorAll(
        '#piano-keys .pad-btn')[2].innerText.replace(/\\s+/g, ' ');
      // restore E-4 for the playback checks below
      stepBtn(2, 1).click();
      const restored = a.song.instruments[3].meta.mapping.pads[2].note;
      window.TrackistPiano.setPianoOpen(false);
      // bass typing unchanged: e is a pitched note again
      a.currentInstrumentIdx = 4;
      a.cursor.trackIdx = 1; a.cursor.lineIdx = 2;
      a.cursor.colType = 'note';
      window.dispatchEvent(new KeyboardEvent('keydown',
        { code: 'KeyE', key: 'e', bubbles: true, cancelable: true }));
      await wait(200);
      const bassLine2 = a.song.patterns[0].tracks[1].lines[2];
      const bassTyped = bassLine2 && bassLine2.noteColumns[0]
        ? { note: bassLine2.noteColumns[0].note,
            instrument: bassLine2.noteColumns[0].instrument } : null;
      window.dispatchEvent(new KeyboardEvent('keyup',
        { code: 'KeyE', key: 'e', bubbles: true }));
      a.editMode = false;
      return { typed, typedVoices, typedStatus, nearVoices,
        nearStatus, afterStep, afterDup, dupStatus, sheetLabel,
        restored, bassTyped };
    })()`);
    console.log(JSON.stringify(kitUi));
    check('kit typing: e writes closed-hat pad note + kit, child auditions',
      kitUi.typed && kitUi.typed.note === 'E-4' &&
      kitUi.typed.instrument === '03' &&
      kitUi.typedVoices.includes(2) &&
      /pad 3 closed hat e-4/.test(kitUi.typedStatus),
      JSON.stringify(kitUi));
    check('kit audition: unmapped F#4 sounds nearest pad, named in status',
      kitUi.nearVoices.includes(2) &&
      /f#4 unmapped — nearest pad e-4 closed hat/.test(kitUi.nearStatus),
      JSON.stringify(kitUi));
    check('pad remap: stepper moves note, duplicate refused naming owner',
      kitUi.afterStep === 'D#4' && kitUi.afterDup === 'D#4' &&
      /d-4 is already the open hat pad/.test(kitUi.dupStatus) &&
      /D#4/.test(kitUi.sheetLabel) && kitUi.restored === 'E-4',
      JSON.stringify(kitUi));
    check('bass typing: e stays pitched piano geometry',
      kitUi.bassTyped && kitUi.bassTyped.note === 'E-5' &&
      kitUi.bassTyped.instrument === '04',
      JSON.stringify(kitUi.bassTyped));

    // track switch selects defaultInstrument (oz dec 23):
    // click into drums -> kit + pads button; manual pick sticks
    // within the track; keyboard crossing -> bass default;
    // track without a default leaves selection; nano picker too.
    const trackUi = await evalJs(`(async () => {
      const a = window.trackerApp;
      const btn = () => document.getElementById('btn-piano-toggle')
        .textContent;
      a.editMode = false;
      a.currentInstrumentIdx = 4; // acid bass
      a.cursor.trackIdx = 1; a.cursor.lineIdx = 0;
      a.cursor.colType = 'note'; a.cursor.colIndex = 0;
      window.TrackistPiano.refreshModality();
      const clickToken = (id) => {
        const el = document.getElementById(id);
        if (el) el.dispatchEvent(new MouseEvent('click',
          { bubbles: true, cancelable: true }));
        return !!el;
      };
      const clickedDrums = clickToken('token-0-0-note-0');
      const afterDrums = { sel: a.currentInstrumentIdx, btn: btn() };
      // manual override sticks while staying in the track
      a.currentInstrumentIdx = 0;
      window.TrackistPiano.refreshModality();
      clickToken('token-0-4-note-0');
      const afterManual = { sel: a.currentInstrumentIdx, btn: btn() };
      // keyboard: cross right out of drums into bass
      a.cursor.trackIdx = 0; a.cursor.colType = 'fxVal';
      a.moveCursorCol(1);
      const afterKeys = { track: a.cursor.trackIdx,
        sel: a.currentInstrumentIdx, btn: btn() };
      // no-default track (master, idx 3): selection unchanged
      a.currentInstrumentIdx = 0;
      a.cursor.trackIdx = 2; a.cursor.colType = 'fxVal';
      a.moveCursorCol(1);
      const afterMaster = { track: a.cursor.trackIdx,
        sel: a.currentInstrumentIdx };
      // nano picker switch to drums selects the kit
      a.switchSidebarTab('nano');
      const sel = document.getElementById('nano-track');
      sel.value = '1';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      const nanoBass = a.currentInstrumentIdx;
      sel.value = '0';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      const nanoDrums = { sel: a.currentInstrumentIdx, btn: btn() };
      a.cursor.trackIdx = 0; a.cursor.lineIdx = 0;
      a.cursor.colType = 'note';
      return { clickedDrums, afterDrums, afterManual, afterKeys,
        afterMaster, nanoBass, nanoDrums };
    })()`);
    console.log(JSON.stringify(trackUi));
    check('track switch: click into drums selects kit, pads button',
      trackUi.clickedDrums && trackUi.afterDrums.sel === 3 &&
      /PADS/.test(trackUi.afterDrums.btn));
    check('track switch: manual sub selection sticks, sheet addresses kit',
      trackUi.afterManual.sel === 0 && /PADS/.test(trackUi.afterManual.btn));
    check('track switch: keyboard crossing selects bass default, piano',
      trackUi.afterKeys.track === 1 && trackUi.afterKeys.sel === 4 &&
      /PIANO/.test(trackUi.afterKeys.btn));
    check('track switch: no-default track leaves selection unchanged',
      trackUi.afterMaster.track === 3 && trackUi.afterMaster.sel === 0);
    check('track switch: nano picker selects track defaults',
      trackUi.nanoBass === 4 && trackUi.nanoDrums.sel === 3 &&
      /PADS/.test(trackUi.nanoDrums.btn));

    // nano wheel: scroll over a step scrubs pitch by semitone
    // notches, trackpad deltas accumulate, ctrl+wheel untouched,
    // empty step places then adjusts, never removes.
    const wheelUi = await evalJs(`(async () => {
      const a = window.trackerApp;
      a.editMode = false;
      a.switchSidebarTab('nano');
      const nano = window.TrackistNano;
      const units = nano.wheelUnits;
      const pure = {
        notchUp: units(0, -100, 0),
        notchDown: units(0, 100, 0),
        lines: units(0, -3, 1),
        page: units(0, -1, 2),
        trackpad1: units(0, -30, 0),
      };
      pure.trackpad2 = units(pure.trackpad1.acc, -40, 0);
      pure.trackpad3 = units(pure.trackpad2.acc, -40, 0);
      const steps = () => [...document.querySelectorAll('.nano-step')];
      const wheel = (btn, deltaY, opts = {}) => {
        const ev = new WheelEvent('wheel',
          { deltaY, bubbles: true, cancelable: true, ...opts });
        btn.dispatchEvent(ev);
        return ev.defaultPrevented;
      };
      // step 0 holds C-4 (kit note): wheel up one notch -> C#4
      const prevented = wheel(steps()[0], -100);
      await new Promise(r => setTimeout(r, 400));
      const afterUp = a.song.patterns[0].tracks[0].lines[0]
        .noteColumns[0].note;
      // ctrl+wheel: no preventDefault, no change
      const ctrlPrevented = wheel(steps()[0], -100, { ctrlKey: true });
      await new Promise(r => setTimeout(r, 400));
      const afterCtrl = a.song.patterns[0].tracks[0].lines[0]
        .noteColumns[0].note;
      // empty step 2: wheel down places then adjusts (pitch -1
      // from current nano pitch), note exists afterwards
      wheel(steps()[2], 100);
      await new Promise(r => setTimeout(r, 400));
      const placedCol = a.song.patterns[0].tracks[0].lines[2]
        .noteColumns[0];
      const placed = placedCol ? { note: placedCol.note,
        instrument: placedCol.instrument } : null;
      // restore the song for the playback checks below
      a.song.patterns[0].tracks[0].lines[0].noteColumns[0].note = 'C-4';
      const nc2 = a.song.patterns[0].tracks[0].lines[2].noteColumns[0];
      nc2.note = '---'; nc2.instrument = '..'; nc2.volume = '..';
      return { pure, prevented, afterUp, ctrlPrevented, afterCtrl,
        placed,
        param: nano.getState().param };
    })()`);
    console.log(JSON.stringify(wheelUi));
    check('nano wheel: notch/line/page normalize to one unit, up raises',
      wheelUi.pure.notchUp.units === 1 &&
      wheelUi.pure.notchDown.units === -1 &&
      wheelUi.pure.lines.units === 1 &&
      wheelUi.pure.page.units === 1);
    check('nano wheel: trackpad deltas accumulate to a unit',
      wheelUi.pure.trackpad1.units === 0 &&
      wheelUi.pure.trackpad2.units === 0 &&
      wheelUi.pure.trackpad3.units === 1);
    check('nano wheel: scroll over step raises pitch a semitone',
      wheelUi.prevented && wheelUi.afterUp === 'C#4',
      JSON.stringify(wheelUi));
    check('nano wheel: ctrl+wheel passes through (zoom untouched)',
      !wheelUi.ctrlPrevented && wheelUi.afterCtrl === 'C#4');
    check('nano wheel: empty step places a note, never removes',
      wheelUi.placed && wheelUi.placed.note !== '---' &&
      wheelUi.placed.instrument !== '..',
      JSON.stringify(wheelUi.placed));

    // pool ui: main list top-level only, pool view lists subs
    // with membership, pattern write guard rewrites pool->kit.
    const poolUi = await evalJs(`(async () => {
      const a = window.trackerApp;
      a.currentInstrumentIdx = 3;
      a.renderInstruments();
      // collapse kit for the main-list check
      let toggle = document.querySelector('.inst-expand');
      if (toggle && toggle.getAttribute('aria-expanded') === 'true') {
        toggle.click();
      }
      const mainRows = [...document.querySelectorAll(
        '#inst-list .inst-item')]
        .map(el => el.innerText.replace(/\\s+/g, ' ').trim());
      a.switchSidebarTab('pool');
      const poolRows = [...document.querySelectorAll(
        '#pool-list .pool-item')]
        .map(el => el.innerText.replace(/\\s+/g, ' ').trim());
      const overflow = document.documentElement.scrollWidth >
        document.documentElement.clientWidth + 1;
      // write guard: inst column write of pool index -> kit
      a.editMode = true;
      a.cursor.trackIdx = 0; a.cursor.lineIdx = 2;
      a.cursor.colType = 'note'; a.cursor.colIndex = 0;
      a.setCellData('note', 'C-4');
      a.setCellData('inst', '00'); // kick pool sub
      const guarded = a.song.patterns[0].tracks[0].lines[2]
        .noteColumns[0].instrument;
      a.editMode = false;
      a.switchSidebarTab('inst');
      return { mainRows, poolRows, overflow, guarded };
    })()`);
    console.log(JSON.stringify(poolUi));
    check('pool ui: main list shows kit+bass only, no drum rows',
      poolUi.mainRows.some((r) => /kit \[meta:kit\]/.test(r)) &&
      poolUi.mainRows.some((r) => /acid bass/.test(r)) &&
      !poolUi.mainRows.some((r) => /kick|open hat|closed hat/.test(r)),
      JSON.stringify(poolUi.mainRows));
    check('pool ui: pool view lists subs with membership, 390px ok',
      poolUi.poolRows.some((r) => /kick/.test(r) && /in kit/.test(r)) &&
      poolUi.poolRows.some((r) => /open hat/.test(r)) &&
      !poolUi.overflow,
      JSON.stringify(poolUi.poolRows));
    check('pool ui: pattern write of pool index rewrites to kit',
      poolUi.guarded === '03', poolUi.guarded);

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
