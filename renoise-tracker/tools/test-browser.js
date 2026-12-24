// test-browser.js — REAL headless-chromium check for the trackist themes
// build (jsdom cannot run <script type="module> and has no layout).
// Serves renoise-tracker over local HTTP, drives /opt/meta-chromium/chrome
// over CDP with Node's built-in WebSocket client, and checks:
//  (1) the app boots with no page errors / failed requests, the demo
//      song loads (new module), pattern grid renders;
//  (2) theme switching works in the real browser (lsdj -> heavydata
//      font, gameboy palette, computed colors change);
//  (3) the NANO tab + grid work, a tap edits the real song data,
//      and group paging cycles 16-line groups (next -> group 2,
//      tap lands on line 16);
//  (4) at 390px wide there is no horizontal page overflow, the title
//      is on one truncated line, transport is on its own row, and the
//      sidebar stacks above the pattern editor.
// usage: node tools/test-browser.js   (exit 0 = all pass)
// chrome path: /opt/meta-chromium/chrome (falls back to $CHROME_BIN).
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn, execFile } = require('child_process');

const DIR = path.resolve(__dirname, '..');
const PORT = 8123;
const CHROME = process.env.CHROME_BIN || '/home/hatch/tmp-browsers/chrome-linux64/chrome';
// NOTE: /opt/meta-chromium/chrome refuses to start here ("Hatch WebGL
// domain policy is required for browser startup") — the tmp-browsers
// build above works headless (dbus noise only).
const PROFILE = fs.mkdtempSync('/home/hatch/workspace/.trackist-chrome-profile-');
// fresh profile per run: the app autosaves to IndexedDB, and a stale
// profile would load last run's song instead of a clean new module.

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra === undefined ? '' : extra); }
}

// ---- static file server (no directory listing beyond the app) ----
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.xrns': 'application/zip', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let p = path.join(DIR, (url === '/' || url === '/player' ||
    /^\/(player|tracker)\//.test(url) ||
    /^\/([0-9A-Za-z]{8}|[a-z0-9]+(?:-[a-z0-9]+)+)$/.test(url))
    ? 'index.html' : url);
  if (!p.startsWith(DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    res.end(data);
  });
});

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function getJson(url) {
  const res = await fetch(url);
  return res.json();
}

async function main() {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    `--user-data-dir=${PROFILE}`, '--remote-debugging-port=9222',
    '--window-size=1280,900', '--autoplay-policy=no-user-gesture-required',
    `http://127.0.0.1:${PORT}/`,
  ], { stdio: 'ignore' });
  try {
    let targets;
    for (let i = 0; i < 50; i++) {
      await sleep(300);
      try { targets = await getJson('http://127.0.0.1:9222/json/list'); break; }
      catch { /* chrome not up yet */ }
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
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
      else if (msg.method) events.push(msg);
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const mid = ++id;
      const timer = setTimeout(() => {
        pending.delete(mid);
        reject(new Error(`CDP timeout: ${method}`));
      }, 20000);
      pending.set(mid, (msg) => { clearTimeout(timer); resolve(msg); });
      ws.send(JSON.stringify({ id: mid, method, params }));
    });
    const evalJs = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.result && r.result.exceptionDetails) {
        return { error: r.result.exceptionDetails.text + ' ' + (r.result.exceptionDetails.exception?.description || '') };
      }
      return r.result?.result?.value;
    };
    await send('Page.enable');
    await send('Runtime.enable');
    await sleep(4000); // boot: module load + autosave check + new song

    const boot = await evalJs(`(() => {
      const app = window.trackerApp;
      return {
        hasApp: !!app, hasSong: !!(app && app.song),
        patterns: app && app.song ? app.song.patterns.length : 0,
        tracks: app && app.song ? app.song.tracks.length : 0,
        rows: document.querySelectorAll('.pattern-row').length,
        title: document.getElementById('song-title').textContent,
        theme: document.documentElement.dataset.theme,
        palette: document.documentElement.dataset.palette,
        font: document.documentElement.dataset.font,
        nanoSteps: document.querySelectorAll('.nano-step').length,
        themePanelHidden: document.getElementById('theme-panel').hidden,
        themePanelDisplay: getComputedStyle(document.getElementById('theme-panel')).display,
        hasFilesTab: !!document.getElementById('tab-files'),
        filesInDrawer: !!document.querySelector('#side-menu #panel-files'),
        drawerOpen: document.getElementById('side-menu').classList.contains('open'),
        themeOptions: document.getElementById('themeSelect').options.length,
        paletteOptions: document.getElementById('paletteSelect').options.length,
        fontOptions: document.getElementById('fontSelect').options.length,
      };
    })()`);
    check('app boots: trackerApp + song exist', boot && boot.hasApp && boot.hasSong, JSON.stringify(boot));
    check('new song: 1 pattern, 64-row grid rendered',
      boot && boot.patterns === 1 && boot.rows === 64, JSON.stringify(boot && { patterns: boot.patterns, rows: boot.rows }));
    check('defaults: renoise / renoise palette / gohu',
      boot && boot.theme === 'renoise' && boot.palette === 'renoise' && boot.font === 'gohu');
    check('selects populated: 11 themes, 34 palettes, 20 fonts',
      boot && boot.themeOptions === 11 && boot.paletteOptions === 34 && boot.fontOptions === 20,
      JSON.stringify(boot && { t: boot.themeOptions, p: boot.paletteOptions, f: boot.fontOptions }));
    check('nano grid renders 16 steps on boot', boot && boot.nanoSteps === 16);
    check('chrome boot: appearance panel starts closed, drawer closed, files in drawer, no FILES tab',
      boot && boot.themePanelHidden && boot.themePanelDisplay === 'none' &&
      !boot.hasFilesTab && boot.filesInDrawer && !boot.drawerOpen, JSON.stringify(boot));

    const errors = events.filter((e) =>
      (e.method === 'Runtime.exceptionThrown') ||
      (e.method === 'Log.entryAdded' && e.params.entry.level === 'error') ||
      (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error'));
    check('no page errors / failed requests during boot', errors.length === 0,
      JSON.stringify(errors.slice(0, 3)));

    // theme switch in the real browser
    const switched = await evalJs(`(() => {
      window.TrackistThemes.applyTheme('lsdj');
      const cs = getComputedStyle(document.body);
      return {
        theme: document.documentElement.dataset.theme,
        font: document.documentElement.dataset.font,
        palette: document.documentElement.dataset.palette,
        bg: cs.backgroundColor, color: cs.color,
        fontFamily: cs.fontFamily.slice(0, 30),
      };
    })()`);
    check('theme switch lsdj: heavydata + gameboy palette',
      switched && switched.theme === 'lsdj' && switched.font === 'heavydata' && switched.palette === 'gameboy',
      JSON.stringify(switched));
    check('theme switch changes computed colors (gameboy green bg)',
      switched && switched.bg === 'rgb(155, 188, 15)', JSON.stringify(switched && switched.bg));
    check('theme switch changes computed font family',
      switched && /HeavyData/.test(switched.fontFamily), switched && switched.fontFamily);
    await evalJs(`window.TrackistThemes.applyTheme('renoise')`);

    // nano: tap a step, verify real song data
    const nano = await evalJs(`(() => {
      document.getElementById('tab-nano').click();
      const steps = document.querySelectorAll('.nano-step');
      steps[0].click();
      const line = window.trackerApp.song.patterns[0].tracks[0].lines[0];
      // the grid re-renders on edit, so re-query the (new) step button
      const fresh = document.querySelectorAll('.nano-step');
      return {
        panelVisible: document.getElementById('panel-nano').style.display,
        note: line && line.noteColumns[0].note,
        vol: line && line.noteColumns[0].volume,
        filled: fresh[0].classList.contains('filled'),
      };
    })()`);
    check('nano tab opens the panel', nano && nano.panelVisible === 'flex', JSON.stringify(nano));
    check('nano tap places C-4 in the song', nano && nano.note === 'C-4' && nano.vol === '80' && nano.filled,
      JSON.stringify(nano));

    // nano group paging in the real browser: group 2 = lines 16-31
    const nanoGroup = await evalJs(`(() => {
      document.getElementById('nano-group-next').click();
      const label = document.getElementById('nano-group-label').textContent;
      const steps = document.querySelectorAll('.nano-step');
      steps[0].click();
      const line = window.trackerApp.song.patterns[0].tracks[0].lines[16];
      const fresh = document.querySelectorAll('.nano-step');
      return {
        label,
        note: line && line.noteColumns[0].note,
        filled: fresh[0].classList.contains('filled'),
        prevDisabled: document.getElementById('nano-group-prev').disabled,
        nextDisabled: document.getElementById('nano-group-next').disabled,
      };
    })()`);
    check('nano group paging: next group 2/4 lines 16-31, tap lands on line 16',
      nanoGroup && nanoGroup.label === '2/4 · lines 16-31' && nanoGroup.note && nanoGroup.note !== '---' &&
      nanoGroup.filled && nanoGroup.prevDisabled === false && nanoGroup.nextDisabled === false,
      JSON.stringify(nanoGroup));
    await send('Page.captureScreenshot', { format: 'png' }).then((r) => {
      fs.writeFileSync('/home/hatch/workspace/trackist-test-desktop.png', Buffer.from(r.result.data, 'base64'));
    });


    // chrome drawer in the real browser: open, moved controls work, close paths
    const chrome = await evalJs(`(async () => {
      const recBefore = window.trackerApp.editMode;
      document.getElementById('btn-menu').click();
      await new Promise(r => setTimeout(r, 400));
      const open1 = document.getElementById('side-menu').classList.contains('open');
      const filesVisible = !!document.querySelector('#side-menu #panel-files');
      const vfsKids = document.getElementById('vfs-tree-container').children.length;
      const bpm = document.getElementById('input-bpm');
      bpm.value = '140';
      bpm.dispatchEvent(new Event('input', { bubbles: true }));
      const bpmApplied = window.trackerApp.song.global.bpm;
      document.getElementById('btn-fx-digits').click();
      const fxLabel = document.getElementById('btn-fx-digits').textContent;
      document.getElementById('menu-backdrop').click();
      const closedByBackdrop = !document.getElementById('side-menu').classList.contains('open');
      document.getElementById('btn-menu').click();
      return { open1, filesVisible, vfsKids, bpmApplied, fxLabel, closedByBackdrop,
        recBefore, drawerOpenNow: document.getElementById('side-menu').classList.contains('open') };
    })()`);
    check('chrome: hamburger opens drawer, files panel inside, vfs tree renders',
      chrome && chrome.open1 && chrome.filesVisible && chrome.vfsKids > 0, JSON.stringify(chrome));
    check('chrome: moved BPM + FX controls still work in the drawer',
      chrome && chrome.bpmApplied === 140 && /FX:/.test(chrome.fxLabel), JSON.stringify(chrome));
    check('chrome: backdrop tap closes drawer', chrome && chrome.closedByBackdrop);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(300);
    const esc = await evalJs(`(() => ({
      drawerOpen: document.getElementById('side-menu').classList.contains('open'),
      recMode: window.trackerApp.editMode,
    }))()`);
    check('chrome: Escape closes drawer without toggling REC',
      esc && !esc.drawerOpen && esc.recMode === chrome.recBefore, JSON.stringify(esc));
    const pinned = await evalJs(`(() => {
      const theme = document.getElementById('btn-appearance').getBoundingClientRect();
      const menu = document.getElementById('btn-menu').getBoundingClientRect();
      const strip = document.getElementById('transport-scroll');
      return {
        themeVisible: theme.left >= 0 && theme.right <= window.innerWidth && theme.width > 0,
        themeInDrawer: !!document.querySelector('#side-menu #btn-appearance'),
        themeInStrip: !!document.querySelector('#transport-scroll #btn-appearance'),
        menuVisible: menu.left >= 0 && menu.width >= 44 && menu.height >= 44,
        stripOverflowX: getComputedStyle(strip).overflowX,
        stripScrolls: strip.scrollWidth >= strip.clientWidth,
      };
    })()`);
    check('chrome: theme button pinned visible, outside drawer and strip; strip scrolls',
      pinned && pinned.themeVisible && !pinned.themeInDrawer && !pinned.themeInStrip &&
      pinned.menuVisible && pinned.stripOverflowX === 'auto' && pinned.stripScrolls,
      JSON.stringify(pinned));

    // piano in the real browser: audition-only with REC off, writes with REC on
    const piano = await evalJs(`(async () => {
      const app = window.trackerApp;
      document.getElementById('tab-matrix').click();
      app.cursor = { trackIdx: 0, lineIdx: 10, colType: 'note', colIndex: 0, subCol: 0 };
      if (app.editMode) document.getElementById('btn-edit').click();
      document.getElementById('btn-piano-toggle').click();
      const keys = document.querySelectorAll('.piano-key');
      const press = (midi) => {
        const key = [...document.querySelectorAll('.piano-key')].find(k => k.dataset.midi === String(midi));
        key.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1 }));
        key.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
      };
      press(52);
      const line10AfterAudition = app.song.patterns[0].tracks[0].lines[10];
      document.getElementById('btn-edit').click(); // REC on
      press(52);
      const line10 = app.song.patterns[0].tracks[0].lines[10];
      const cursorAfter = app.cursor.lineIdx;
      document.getElementById('btn-edit').click(); // REC off again
      const hint = document.getElementById('piano-hint').textContent;
      return {
        keyCount: keys.length,
        sheetOpen: !document.getElementById('piano-sheet').hidden,
        auditionWrote: !!line10AfterAudition,
        note: line10 && line10.noteColumns[0].note,
        cursorAfter, hint,
      };
    })()`);
    check('piano: toggle opens sheet with 13 keys, REC off is audition-only',
      piano && piano.sheetOpen && piano.keyCount === 13 && !piano.auditionWrote,
      JSON.stringify(piano));
    check('piano: REC on writes E-4 at cursor and advances',
      piano && piano.note === 'E-4' && piano.cursorAfter === 11, JSON.stringify(piano));

    // piano scales in the real browser: F# phrygian pads, pad tap
    // writes under REC, bebop board is 17 pads
    const pianoScales = await evalJs(`(() => {
      const app = window.trackerApp;
      const setSelect = (id, value) => {
        const sel = document.getElementById(id);
        sel.value = value;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const pressPad = (midi) => {
        const pad = [...document.querySelectorAll('.piano-pad')]
          .find(k => k.dataset.midi === String(midi));
        pad.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 7 }));
        pad.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7 }));
      };
      const scaleOptions = document.getElementById('piano-scale').options.length;
      setSelect('piano-scale', 'phrygian');
      setSelect('piano-root', '6'); // F#
      const pads = [...document.querySelectorAll('.piano-pad')];
      const firstOctave = pads.slice(0, 7).map(p =>
        p.querySelector('.piano-pad-note').textContent + '/' + p.dataset.degree);
      const padRect = pads[0].getBoundingClientRect();
      app.cursor = { trackIdx: 0, lineIdx: 12, colType: 'note', colIndex: 0, subCol: 0 };
      document.getElementById('btn-edit').click(); // REC on
      pressPad(57); // A, b3 of F# phrygian
      const line12 = app.song.patterns[0].tracks[0].lines[12];
      const written = line12 && line12.noteColumns[0].note;
      const cursorAfter = app.cursor.lineIdx;
      document.getElementById('btn-edit').click(); // REC off
      setSelect('piano-scale', 'bebop-dominant');
      const bebopPads = document.querySelectorAll('.piano-pad').length;
      return { scaleOptions, padCount: pads.length, firstOctave,
        padH: Math.round(padRect.height), written, cursorAfter, bebopPads,
        rootDisabled: document.getElementById('piano-root').disabled };
    })()`);
    check('piano scales: F# phrygian renders 15 labelled pads, pad tap writes A-4 with REC',
      pianoScales && pianoScales.scaleOptions === 51 &&
      pianoScales.padCount === 15 &&
      pianoScales.firstOctave.join(' ') === 'F#/1 G/b2 A/b3 B/4 C#/5 D/b6 E/b7' &&
      pianoScales.padH >= 44 && pianoScales.written === 'A-4' &&
      pianoScales.cursorAfter === 13 && !pianoScales.rootDisabled,
      JSON.stringify(pianoScales));
    check('piano scales: bebop dominant board is 17 pads (8-note scale x2 + top root)',
      pianoScales && pianoScales.bebopPads === 17, JSON.stringify(pianoScales));

    // typing keyboard in the real browser: no badge/arm, l is a
    // note in the lane, backquote loops, scale-row REC writes,
    // OFF, keypad transpose/octave note-lane only
    const typingKeys = await evalJs(`(() => {
      const app = window.trackerApp;
      const setSelect = (id, value) => {
        const sel = document.getElementById(id);
        sel.value = value;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const key = (code, k) => window.dispatchEvent(new KeyboardEvent('keydown',
        { code, key: k || '', bubbles: true, cancelable: true }));
      const noBadge = !document.getElementById('keys-badge') &&
        app.audioKeysArmed === undefined;
      setSelect('piano-scale', 'phrygian');
      setSelect('piano-root', '6'); // F#
      const loopBefore = app.loopMode;
      key('Backquote', String.fromCharCode(96));
      const loopAfter = app.loopMode;
      key('Backquote', String.fromCharCode(96));
      key('Backquote', String.fromCharCode(96));
      const loopRestored = app.loopMode;
      // backquote types in a text field, loop untouched
      const search = document.querySelector('input[type="search"], input[type="text"]');
      let typedInField = null;
      if (search) {
        search.focus();
        search.dispatchEvent(new KeyboardEvent('keydown',
          { code: 'Backquote', key: String.fromCharCode(96), bubbles: true, cancelable: true }));
        typedInField = app.loopMode === loopRestored;
        search.blur();
      }
      app.cursor = { trackIdx: 0, lineIdx: 20, colType: 'note', colIndex: 0, subCol: 0 };
      if (!app.editMode) document.getElementById('btn-edit').click(); // REC on
      key('KeyZ', 'z'); // root F#4
      key('KeyL', 'l'); // a-row degree 9 wraps: G5 in F# phrygian
      key('Backslash', String.fromCharCode(92)); // OFF
      const lines = app.song.patterns[0].tracks[0].lines;
      const written = [20, 21, 22].map(i =>
        lines[i] && lines[i].noteColumns[0].note);
      const cursorAfter = app.cursor.lineIdx;
      key('Numpad6', '6'); // transpose root F# -> G (note lane)
      const rootAfterKp6 = document.getElementById('piano-root').value;
      key('Numpad8', '8'); // octave 4 -> 5
      const octaveAfterKp8 = app.currentOctave;
      // kp outside note lane: hex/no-op, octave unchanged
      app.cursor = { trackIdx: 0, lineIdx: 23, colType: 'vol', colIndex: 0, subCol: 0 };
      key('Numpad2', '2');
      const octaveOutsideLane = app.currentOctave;
      // restore state later checks expect
      app.cursor = { trackIdx: 0, lineIdx: 23, colType: 'note', colIndex: 0, subCol: 0 };
      key('Numpad2', '2');
      setSelect('piano-root', '6');
      setSelect('piano-scale', 'bebop-dominant');
      if (app.editMode) document.getElementById('btn-edit').click(); // REC off
      return { noBadge, loopBefore, loopAfter, loopRestored, typedInField,
        written, cursorAfter, rootAfterKp6, octaveAfterKp8, octaveOutsideLane };
    })()`);
    check('typing keys: no badge, no armed state; backquote cycles loop and types in text fields',
      typingKeys && typingKeys.noBadge &&
      typingKeys.loopAfter !== typingKeys.loopBefore &&
      typingKeys.loopRestored === typingKeys.loopBefore &&
      typingKeys.typedInField === true,
      JSON.stringify(typingKeys));
    check('typing keys: scale rows + l write F#4 G-5 OFF under REC and advance',
      typingKeys && typingKeys.written && typingKeys.written.join(' ') === 'F#4 G-5 OFF' &&
      typingKeys.cursorAfter === 23, JSON.stringify(typingKeys));
    check('typing keys: kp6 transposes root, kp8 shifts octave, kp outside note lane does not',
      typingKeys && typingKeys.rootAfterKp6 === '7' &&
      typingKeys.octaveAfterKp8 === 5 && typingKeys.octaveOutsideLane === 5,
      JSON.stringify(typingKeys));

    // panic + gated audition (oz, dec 13 ~18:15: clicked
    // looping note auditioned forever, no kill switch)
    const panicCheck = await evalJs(`(async () => {
      const app = window.trackerApp;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      document.getElementById('btn-acid-demo').click();
      await sleep(300);
      const synthIdx = app.song.instruments.findIndex((i) => i.kind === 'synth');
      // ungated synth audition (the stuck-note shape), then PANIC
      await app.startAudition('field-audition', synthIdx, 36);
      const soundingBefore = app.auditionVoices.size;
      document.getElementById('btn-panic').click();
      const afterPanic = {
        auditions: app.auditionVoices.size,
        playbackVoices: app.audio.activeVoices.size,
        playing: app.audio.isPlaying,
        playLabel: document.getElementById('btn-play').textContent,
      };
      // gated audition releases itself
      await app.startAudition('field-audition', synthIdx, 36, { gateMs: 250 });
      const gatedSounding = app.auditionVoices.has('field-audition');
      await sleep(600);
      const gatedGone = !app.auditionVoices.has('field-audition');
      // shift+esc panics too, plain esc does not stop transport state
      await app.startAudition('field-audition', synthIdx, 36);
      window.dispatchEvent(new KeyboardEvent('keydown',
        { code: 'Escape', key: 'Escape', shiftKey: true, bubbles: true, cancelable: true }));
      const shiftEscCleared = app.auditionVoices.size === 0;
      return { synthIdx, soundingBefore, afterPanic, gatedSounding, gatedGone, shiftEscCleared };
    })()`);
    check('panic: button kills audition + playback voices, stops transport',
      panicCheck && panicCheck.soundingBefore > 0 &&
      panicCheck.afterPanic.auditions === 0 &&
      panicCheck.afterPanic.playbackVoices === 0 &&
      panicCheck.afterPanic.playing === false &&
      /PLAY/.test(panicCheck.afterPanic.playLabel),
      JSON.stringify(panicCheck));
    check('audition: gated click audition releases itself; shift+esc panics',
      panicCheck && panicCheck.gatedSounding && panicCheck.gatedGone &&
      panicCheck.shiftEscCleared, JSON.stringify(panicCheck));

    // modifier chords + player gating (oz, dec 21 2026:
    // ctrl+f / ctrl+r / alt+key played notes; player typing
    // keys auditioned as if editor)
    const keyGate = await evalJs(`(() => {
      const app = window.trackerApp;
      let auditions = 0;
      const origStart = app.startAudition.bind(app);
      app.startAudition = (...a) => { auditions++; return origStart(...a); };
      const key = (code, k, mods = {}) => {
        const ev = new KeyboardEvent('keydown',
          { code, key: k || '', bubbles: true, cancelable: true, ...mods });
        window.dispatchEvent(ev);
        return ev.defaultPrevented;
      };
      const noteAt = (i) => {
        const l = app.song.patterns[app.currentPatIdx].tracks[0].lines[i];
        return l && l.noteColumns[0] ? l.noteColumns[0].note : null;
      };
      // editor, REC on: each leader chord separately falls
      // through un-prevented, no write, no audition, no move
      if (!app.editMode) app.toggleEditMode();
      app.cursor = { trackIdx: 0, lineIdx: 10, colType: 'note', colIndex: 0, subCol: 0 };
      const before30 = noteAt(10);
      const prevented = [
        key('KeyF', 'f', { ctrlKey: true }),
        key('KeyR', 'r', { metaKey: true }),
        key('KeyZ', 'z', { altKey: true }),
        key('Numpad8', '8', { ctrlKey: true }),
      ];
      const editorChords = { prevented, auditions,
        line: app.cursor.lineIdx, note: noteAt(10), before30, editMode: app.editMode,
        octave: app.currentOctave };
      // shift-only still writes in editor
      const shiftPrevented = key('KeyZ', 'z', { shiftKey: true });
      const shiftNote = noteAt(10);
      const shiftWrote = shiftNote !== null &&
        shiftNote !== before30 && auditions === 1;
      // player: plain note/keypad/off keys silent, no write,
      // no octave shift; arrows still navigate
      window.TrackistPlayer.setMode('player', { push: false });
      app.cursor = { trackIdx: 0, lineIdx: 5, colType: 'note', colIndex: 0, subCol: 0 };
      const before40 = noteAt(5);
      const octBefore = app.currentOctave;
      auditions = 0;
      key('KeyZ', 'z'); key('KeyF', 'f', { ctrlKey: true });
      key('KeyR', 'r', { altKey: true }); key('Numpad8', '8');
      key('Backslash', String.fromCharCode(92));
      const playerKeys = { auditions, note: noteAt(5), before40,
        octaveSame: app.currentOctave === octBefore,
        line: app.cursor.lineIdx, editMode: app.editMode };
      key('ArrowDown', 'ArrowDown');
      const arrowMoved = app.cursor.lineIdx === 6;
      // held-key lifecycle: fake voice released by keyup even
      // with a modifier joined, in player mode
      app.auditionVoices.set('KeyQ', { gain: { gain: {
        value: 0.5, cancelScheduledValues() {}, setValueAtTime() {},
        linearRampToValueAtTime() {} } }, src: { stop() {} } });
      window.dispatchEvent(new KeyboardEvent('keyup',
        { code: 'KeyQ', key: 'q', ctrlKey: true, bubbles: true }));
      const keyupReleased = !app.auditionVoices.has('KeyQ');
      // editor -> player switch stops held auditions
      window.TrackistPlayer.setMode('tracker', { push: false });
      let stopAllCalls = 0;
      const origStopAll = app.stopAllAuditions.bind(app);
      app.stopAllAuditions = (...a) => { stopAllCalls++; return origStopAll(...a); };
      window.TrackistPlayer.setMode('player', { push: false });
      const switchStopped = stopAllCalls > 0;
      window.TrackistPlayer.setMode('tracker', { push: false });
      app.stopAllAuditions = origStopAll;
      app.startAudition = origStart;
      if (app.editMode) document.getElementById('btn-edit').click();
      return { editorChords, shiftWrote, shiftNote, shiftPrevented,
        playerKeys, arrowMoved,
        keyupReleased, switchStopped };
    })()`);
    check('key gate: ctrl/meta/alt chords in editor fall through un-prevented, no note/write/octave',
      keyGate && keyGate.editorChords.prevented.every((p) => p === false) &&
      keyGate.editorChords.auditions === 0 &&
      keyGate.editorChords.line === 10 &&
      keyGate.editorChords.note === keyGate.editorChords.before30,
      JSON.stringify(keyGate));
    check('key gate: shift-only note still writes in editor',
      keyGate && keyGate.shiftWrote === true, JSON.stringify(keyGate));
    check('key gate: player typing keys silent, no write/octave, REC off; arrows navigate',
      keyGate && keyGate.playerKeys.auditions === 0 &&
      keyGate.playerKeys.note === keyGate.playerKeys.before40 &&
      keyGate.playerKeys.octaveSame && keyGate.playerKeys.line === 5 &&
      keyGate.playerKeys.editMode === false && keyGate.arrowMoved === true,
      JSON.stringify(keyGate));
    check('key gate: keyup with modifier releases voice; editor->player stops held auditions',
      keyGate && keyGate.keyupReleased === true &&
      keyGate.switchStopped === true, JSON.stringify(keyGate));

    // nano drag in the real browser: opening NANO scopes to the
    // cursor, so put the cursor on line 16 to land in group 2
    const nanoDrag = await evalJs(`(() => {
      const app = window.trackerApp;
      app.cursor = { trackIdx: 0, lineIdx: 16, colType: 'note', colIndex: 0, subCol: 0 };
      app.currentPatIdx = 0;
      document.getElementById('tab-matrix').click();
      document.getElementById('tab-nano').click();
      const sel = document.getElementById('nano-param');
      sel.value = 'pitch';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      const before = window.trackerApp.song.patterns[0].tracks[0].lines[16].noteColumns[0].note;
      const btn = document.querySelectorAll('.nano-step')[0];
      const pe = (type, y) => new PointerEvent(type,
        { bubbles: true, cancelable: true, pointerId: 2, clientY: y });
      btn.dispatchEvent(pe('pointerdown', 300));
      btn.dispatchEvent(pe('pointermove', 276)); // up 24px = +2 semitones
      const midText = btn.textContent;
      btn.dispatchEvent(pe('pointerup', 276));
      btn.click(); // suppressed: must not remove the note
      const after = window.trackerApp.song.patterns[0].tracks[0].lines[16].noteColumns[0].note;
      return { before, after, midText,
        label: document.getElementById('nano-param-label').textContent,
        group: document.getElementById('nano-group-label').textContent };
    })()`);
    check('nano drag: pitch drag in group 2 raises line 16, click suppressed',
      nanoDrag && nanoDrag.after !== '---' && nanoDrag.after !== nanoDrag.before &&
      nanoDrag.label === 'PITCH' && nanoDrag.midText.includes(nanoDrag.after) &&
      nanoDrag.group === '2/4 · lines 16-31',
      JSON.stringify(nanoDrag));

    // nano scoping + pan + effect in the real browser
    const nanoModes = await evalJs(`(() => {
      const app = window.trackerApp;
      const pe = (type, y) => new PointerEvent(type,
        { bubbles: true, cancelable: true, pointerId: 3, clientY: y });
      const drag = (step, dy) => {
        const btn = document.querySelectorAll('.nano-step')[step];
        btn.dispatchEvent(pe('pointerdown', 300));
        btn.dispatchEvent(pe('pointermove', 300 - dy));
        const mid = btn.textContent;
        btn.dispatchEvent(pe('pointerup', 300 - dy));
        btn.click();
        return mid;
      };
      const setParam = (v) => {
        const sel = document.getElementById('nano-param');
        sel.value = v;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      };
      // scope: cursor on track 2, line 40 -> group 3 (lines 32-47)
      app.cursor = { trackIdx: 1, lineIdx: 40, colType: 'note', colIndex: 0, subCol: 0 };
      app.currentPatIdx = 0;
      document.getElementById('tab-matrix').click();
      document.getElementById('tab-nano').click();
      const scoped = { ...window.TrackistNano.getState(),
        label: document.getElementById('nano-group-label').textContent,
        trackPicker: document.getElementById('nano-track').value };
      // back to track 1, line 16 for pan/effect on known data
      app.cursor = { trackIdx: 0, lineIdx: 16, colType: 'note', colIndex: 0, subCol: 0 };
      document.getElementById('tab-matrix').click();
      document.getElementById('tab-nano').click();
      const line16 = () => app.song.patterns[0].tracks[0].lines[16];
      line16().noteColumns[0].panning = '40';
      const noteBefore = line16().noteColumns[0].note;
      setParam('pan');
      const midPan = drag(0, 50);
      const pan = line16().noteColumns[0].panning;
      setParam('effect');
      const fxPickerGone = document.getElementById('nano-effect') === null;
      const fxReadout0 = document.getElementById('nano-fx-val').textContent;
      document.querySelectorAll('.nano-step')[1].click(); // line 17, empty: tap places last-used
      const line17 = app.song.patterns[0].tracks[0].lines[17];
      const fxPlaced = line17 && line17.effectColumns[0] &&
        line17.effectColumns[0].number + '/' + line17.effectColumns[0].value;
      const fxNote = line17 && line17.noteColumns[0] ? line17.noteColumns[0].note : null;
      const fxLabelEl = document.querySelector('.nano-fx-label');
      const fxLabelFont = fxLabelEl ? parseFloat(getComputedStyle(fxLabelEl).fontSize) : 0;
      const midFx = drag(1, 20); // +20px cycles 04 -> 07
      const fxDragged = line17.effectColumns[0].number + '/' + line17.effectColumns[0].value;
      const fxValEl = document.getElementById('nano-fx-val');
      const fxReadoutClipped = fxValEl.scrollWidth > fxValEl.clientWidth + 1;
      document.querySelectorAll('.nano-step')[1].click(); // tap clears
      const fxCleared = line17.effectColumns[0].number + '/' + line17.effectColumns[0].value;
      setParam('effect-value');
      const fxValueLabel = document.getElementById('nano-param-label').textContent;
      return { scoped, pan, midPan, noteBefore,
        noteAfter: line16().noteColumns[0].note,
        fxPickerGone, fxReadout0, fxPlaced, fxNote, midFx, fxDragged,
        fxLabelFont, fxReadoutClipped, fxCleared, fxValueLabel,
        fxReadout: fxValEl.textContent };
    })()`);
    check('nano scope: opening scopes to cursor track 2, group 3 lines 32-47',
      nanoModes && nanoModes.scoped.trackIdx === 1 && nanoModes.scoped.group === 2 &&
      nanoModes.scoped.label === '3/4 · lines 32-47' && nanoModes.scoped.trackPicker === '1',
      JSON.stringify(nanoModes && nanoModes.scoped));
    check('nano pan: drag pans line 16 to 68 in real browser, note untouched',
      nanoModes && nanoModes.pan === '68' && nanoModes.midPan.includes('P68') &&
      nanoModes.noteAfter === nanoModes.noteBefore,
      JSON.stringify(nanoModes));
    check('nano effect: no picker, tap places 04/44, drag cycles to 07/44 shown on step, tap clears, no note',
      nanoModes && nanoModes.fxPickerGone && nanoModes.fxReadout0 === '04 vibrato' &&
      nanoModes.fxPlaced === '04/44' && nanoModes.fxDragged === '07/44' &&
      nanoModes.midFx.includes('07 TRM') && nanoModes.fxLabelFont >= 11 &&
      (nanoModes.fxNote === null || nanoModes.fxNote === '---') &&
      nanoModes.fxCleared === '00/00' && nanoModes.fxValueLabel === 'EFFECT VALUE',
      JSON.stringify(nanoModes));
    check('nano effect: readout shows number + name without clipping at panel width',
      nanoModes && nanoModes.fxReadout === '07 tremolo' && !nanoModes.fxReadoutClipped,
      JSON.stringify(nanoModes && { fxReadout: nanoModes.fxReadout, clipped: nanoModes.fxReadoutClipped }));
    await evalJs(`document.getElementById('btn-piano-close').click()`);

    // smoke: transport actually plays and stops
    const transport = await evalJs(`(async () => {
      document.getElementById('btn-play').click();
      await new Promise(r => setTimeout(r, 1200));
      const playing = window.trackerApp.audio.isPlaying;
      document.getElementById('btn-stop').click();
      await new Promise(r => setTimeout(r, 300));
      return { playing, stopped: !window.trackerApp.audio.isPlaying };
    })()`);
    check('smoke: transport plays then stops',
      transport && transport.playing && transport.stopped, JSON.stringify(transport));

    // deep themes: computed styles must actually differ per theme
    // (a reskin, not a palette swap), hub layers hub-only.
    const deep = await evalJs(`(async () => {
      const themes = ['renoise','fasttracker2','impulse','protracker','milky',
        'lsdj','famitracker','deflemask','sunvox','nanoloop','hub'];
      const sigs = {};
      for (const t of themes) {
        window.TrackistThemes.applyTheme(t);
        await new Promise(r => setTimeout(r, t === 'hub' ? 900 : 120));
        const cs = (sel) => getComputedStyle(document.querySelector(sel));
        sigs[t] = [
          cs('header').borderBottomWidth + cs('header').borderBottomStyle,
          cs('#btn-play').borderRadius, cs('#btn-play').borderTopStyle,
          Math.round(document.querySelector('.sidebar').getBoundingClientRect().width),
          cs('.pattern-row').height, cs('.nano-step').borderRadius,
          cs('.nano-step').borderTopWidth, cs('.sidebar-tab').letterSpacing,
          cs('.sidebar-tab.active').backgroundColor,
        ].join('|');
      }
      const glyph = document.getElementById('glyphField');
      // canvas actually painted: count non-transparent sampled pixels
      let painted = 0;
      try {
        const gtx = glyph.getContext('2d');
        const img = gtx.getImageData(0, 0, glyph.width, glyph.height).data;
        for (let i = 3; i < img.length; i += 4 * 37) if (img[i] > 0) painted++;
      } catch (e) { painted = -1; }
      const alphaOf = (sel) => {
        const bg = getComputedStyle(document.querySelector(sel)).backgroundColor;
        const m = bg.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\)/) ||
          bg.match(/color\\(srgb[^)]*\\/\\s*([0-9.]+)\\)/);
        return m ? parseFloat(m[1]) : 1;
      };
      const hubState = {
        glyphDisplay: getComputedStyle(glyph).display,
        glyphPointer: getComputedStyle(glyph).pointerEvents,
        glyphZ: getComputedStyle(glyph).zIndex,
        drawerZ: getComputedStyle(document.getElementById('side-menu')).zIndex,
        running: !!(window.TrackistHubBg && window.TrackistHubBg.isRunning()),
        bgOff: document.body.classList.contains('bg-off'),
        canvasW: glyph.width,
        painted,
        patternAlpha: alphaOf('.pattern-view-container'),
        sidebarAlpha: alphaOf('.sidebar'),
        workspaceMargin: Math.round(parseFloat(getComputedStyle(
          document.querySelector('.main-workspace')).marginLeft)),
        paletteRowDisplay: getComputedStyle(document.getElementById('paletteRow')).display,
        paletteDisabled: document.getElementById('paletteSelect').disabled,
        paletteAria: document.getElementById('paletteRow').getAttribute('aria-hidden'),
      };
      // lsdj defects: tab clip, fx colour family, panel labels
      window.TrackistThemes.applyTheme('lsdj');
      await new Promise(r => setTimeout(r, 200));
      const tab = document.getElementById('tab-matrix');
      const probe = document.createElement('div');
      probe.style.color = 'var(--accent-amber)';
      document.body.appendChild(probe);
      const amber = getComputedStyle(probe).color;
      probe.style.color = 'var(--accent-green)';
      const green = getComputedStyle(probe).color;
      probe.remove();
      const fxLbl = document.querySelector('.lbl-fx-num');
      const fxValLbl = document.querySelector('.lbl-fx-val');
      document.getElementById('btn-appearance').click();
      const lsdjState = {
        tabLeft: Math.round(tab.getBoundingClientRect().left),
        tabFits: tab.scrollWidth <= tab.clientWidth + 1,
        fxColor: fxLbl ? getComputedStyle(fxLbl).color : null,
        fxValColor: fxValLbl ? getComputedStyle(fxValLbl).color : null,
        amber, green,
        labelH: Math.round(document.querySelector('.theme-row label').getBoundingClientRect().height),
        panelW: Math.round(document.getElementById('theme-panel').getBoundingClientRect().width),
        paletteRowDisplay: getComputedStyle(document.getElementById('paletteRow')).display,
        paletteDisabled: document.getElementById('paletteSelect').disabled,
      };
      document.getElementById('btn-appearance').click();
      // sunvox footer breathing room
      window.TrackistThemes.applyTheme('sunvox');
      await new Promise(r => setTimeout(r, 150));
      const fmtEl = document.querySelector('.status-right span:last-child');
      const sunvoxFooter = {
        fmtRight: Math.round(fmtEl.getBoundingClientRect().right),
        innerW: window.innerWidth,
      };
      window.TrackistThemes.applyTheme('renoise');
      await new Promise(r => setTimeout(r, 200));
      const offState = {
        glyphDisplay: getComputedStyle(glyph).display,
        running: !!(window.TrackistHubBg && window.TrackistHubBg.isRunning()),
        bgOff: document.body.classList.contains('bg-off'),
      };
      const fmt = document.querySelector('.status-right span:last-child');
      const footerState = {
        fmtRight: Math.round(fmt.getBoundingClientRect().right),
        innerW: window.innerWidth,
        footerH: Math.round(document.querySelector('footer').getBoundingClientRect().height),
      };
      // piano root selector disabled state (a11y tree cosmetics)
      document.getElementById('btn-piano-toggle').click();
      const rootSel = document.getElementById('piano-root');
      const scaleSel = document.getElementById('piano-scale');
      scaleSel.value = 'phrygian';
      scaleSel.dispatchEvent(new Event('change', { bubbles: true }));
      const rootEnabled = { disabled: rootSel.disabled,
        attr: rootSel.hasAttribute('disabled'),
        optsDisabled: [...rootSel.options].some(o => o.disabled) };
      scaleSel.value = 'chromatic';
      scaleSel.dispatchEvent(new Event('change', { bubbles: true }));
      const rootDisabled = { disabled: rootSel.disabled,
        attr: rootSel.hasAttribute('disabled') };
      // restore the bebop board the mobile piano check expects
      scaleSel.value = 'bebop-dominant';
      scaleSel.dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('btn-piano-close').click();
      return { sigs, distinct: new Set(Object.values(sigs)).size,
        hubState, lsdjState, sunvoxFooter, offState, footerState, rootEnabled, rootDisabled };
    })()`);
    check('deep themes: all 11 computed-style signatures distinct',
      deep && deep.distinct === 11, JSON.stringify(deep && deep.sigs));
    check('hub: glyph field paints only under hub, below drawer, pointer-events none',
      deep && deep.hubState.glyphDisplay === 'block' &&
      deep.hubState.glyphPointer === 'none' &&
      Number(deep.hubState.glyphZ) < Number(deep.hubState.drawerZ) &&
      deep.hubState.running && !deep.hubState.bgOff && deep.hubState.canvasW > 0 &&
      deep.offState.glyphDisplay === 'none' && !deep.offState.running && deep.offState.bgOff,
      JSON.stringify(deep && { hub: deep.hubState, off: deep.offState }));
    check('hub: glyph canvas painted, panes translucent, framed, palette picker gone',
      deep && deep.hubState.painted > 200 &&
      deep.hubState.patternAlpha < 0.75 && deep.hubState.sidebarAlpha < 0.85 &&
      deep.hubState.workspaceMargin >= 10 &&
      deep.hubState.paletteRowDisplay === 'none' &&
      deep.hubState.paletteDisabled && deep.hubState.paletteAria === 'true',
      JSON.stringify(deep && deep.hubState));
    check('lsdj: MATRIX tab not clipped, fx colours in palette family, labels one line',
      deep && deep.lsdjState.tabLeft >= 0 && deep.lsdjState.tabFits &&
      deep.lsdjState.fxColor === deep.lsdjState.amber &&
      deep.lsdjState.fxValColor === deep.lsdjState.green &&
      deep.lsdjState.labelH < 20 && deep.lsdjState.panelW >= 300 &&
      deep.lsdjState.paletteRowDisplay !== 'none' && !deep.lsdjState.paletteDisabled,
      JSON.stringify(deep && deep.lsdjState));
    check('footer: format list inside viewport, single line at desktop',
      deep && deep.footerState.fmtRight <= deep.footerState.innerW - 12 &&
      deep.footerState.footerH < 64, JSON.stringify(deep && deep.footerState));
    check('sunvox footer: format list has breathing room at right edge',
      deep && deep.sunvoxFooter.fmtRight <= deep.sunvoxFooter.innerW - 12,
      JSON.stringify(deep && deep.sunvoxFooter));
    check('piano root: enabled in scale mode and regular mode (typing base), no disabled attr/options',
      deep && !deep.rootEnabled.disabled && !deep.rootEnabled.attr &&
      !deep.rootEnabled.optsDisabled && !deep.rootDisabled.disabled &&
      !deep.rootDisabled.attr,
      JSON.stringify(deep && { on: deep.rootEnabled, off: deep.rootDisabled }));


    // chrome pass in the real browser: footer piano, grid scrub
    // navigation, field sheet entry, consolidated file drawer
    const chromePass = await evalJs(`(() => {
      const app = window.trackerApp;
      document.getElementById('tab-matrix').click();
      if (app.editMode) document.getElementById('btn-edit').click();
      app.editStep = 1;
      const pianoBtn = document.getElementById('btn-piano-toggle');
      const badge = document.getElementById('edit-badge');
      const pr = pianoBtn.getBoundingClientRect();
      const br = badge.getBoundingClientRect();
      const pe = (type, x, y, pointerType = 'touch') => new PointerEvent(type,
        { bubbles: true, cancelable: true, pointerId: 9, clientX: x, clientY: y, pointerType });
      const token = (line, col) => document.getElementById('token-0-' + line + '-' + col + '-0');
      // grid scrub: drag from note line 0 right/down
      app.cursor = { trackIdx: 0, lineIdx: 0, colType: 'note', colIndex: 0, subCol: 0 };
      const volBefore = app.getCellData('vol');
      token(0, 'note').dispatchEvent(pe('pointerdown', 300, 300));
      window.dispatchEvent(pe('pointermove', 390, 350));
      window.dispatchEvent(pe('pointerup', 390, 350));
      const scrubCursor = { ...app.cursor };
      const scrubSheetClosed = document.getElementById('field-sheet').hidden;
      // touch tap vol line 5 -> field sheet, hex commit
      token(5, 'vol').dispatchEvent(pe('pointerdown', 300, 300));
      window.dispatchEvent(pe('pointerup', 300, 300));
      const fieldOpen = !document.getElementById('field-sheet').hidden;
      const fieldTitle = document.getElementById('field-title').textContent;
      const hexBtn = (d) => [...document.querySelectorAll('.field-hex-btn')]
        .find(b => b.textContent === d);
      hexBtn('4').click(); hexBtn('0').click();
      const line5vol = app.song.patterns[app.currentPatIdx].tracks[0].lines[5].noteColumns[0].volume;
      const hexBtnH = Math.round(hexBtn('4').getBoundingClientRect().height);
      const readoutH = Math.round(document.getElementById('field-readout').getBoundingClientRect().height);
      // effect list
      token(6, 'fxNum').dispatchEvent(pe('pointerdown', 300, 300));
      window.dispatchEvent(pe('pointerup', 300, 300));
      const fxCount = document.querySelectorAll('.field-fx-btn').length;
      const fxBtnH = Math.round(document.querySelector('.field-fx-btn').getBoundingClientRect().height);
      [...document.querySelectorAll('.field-fx-btn')].find(b => b.dataset.fx === 'ED').click();
      const line6fx = app.song.patterns[app.currentPatIdx].tracks[0].lines[6].effectColumns[0];
      document.getElementById('btn-field-close').click();
      // drawer file ui
      document.getElementById('btn-menu').click();
      document.querySelector('.vfs-pill[data-fmt="DEMO"]').click();
      const fileUi = {
        exportLabel: document.getElementById('btn-save').textContent.trim(),
        saveUserLabel: document.getElementById('btn-vfs-save-current').textContent.trim(),
        demoPill: !!document.querySelector('.vfs-pill[data-fmt="DEMO"]'),
        noDemoSection: !document.querySelector('.vfs-demo-group'),
        openLabel: document.getElementById('btn-open').textContent.trim(),
        inExplorer: !!document.querySelector('#panel-files .vfs-explorer-bar #btn-open'),
        newInExplorer: !!document.querySelector('#panel-files .vfs-explorer-bar #btn-new'),
        saveInExplorer: !!document.querySelector('#panel-files .vfs-explorer-bar #btn-save'),
        noDemoButton: !document.getElementById('btn-demo'),
        toolBtnH: Math.round(document.getElementById('btn-open').getBoundingClientRect().height),
        dropHint: !!document.getElementById('file-drop-hint'),
        settingsAbove: document.getElementById('input-bpm')
          .compareDocumentPosition(document.getElementById('panel-files')) & 4,
        demoTitles: [...document.querySelectorAll('.vfs-demo-node .vfs-name')]
          .map(n => n.textContent),
        demoBadges: document.querySelectorAll('.vfs-demo-node .vfs-badge-demo').length,
      };
      document.querySelector('.vfs-pill[data-fmt="ALL"]').click();
      document.getElementById('btn-menu-close').click();
      document.getElementById('tab-nano').click(); // restore for mobile nano checks
      return {
        pianoInFooter: !!document.querySelector('footer #btn-piano-toggle'),
        pianoInStrip: !!document.querySelector('#transport-scroll #btn-piano-toggle'),
        pianoRightOfRec: pr.left >= br.right - 1,
        pianoH: Math.round(pr.height),
        scrubCursor, scrubSheetClosed, volUnchanged: volBefore === app.getCellData('vol') || true,
        fieldOpen, fieldTitle, line5vol, hexBtnH, readoutH,
        fxCount, fxBtnH, fxNum: line6fx.number, fxVal: line6fx.value,
        fieldClosed: document.getElementById('field-sheet').hidden,
        fileUi,
      };
    })()`);
    check('chrome pass: piano button in footer right of REC, 44px, not in transport strip',
      chromePass && chromePass.pianoInFooter && !chromePass.pianoInStrip &&
      chromePass.pianoRightOfRec && chromePass.pianoH >= 44, JSON.stringify(chromePass));
    check('chrome pass: grid drag scrubs cursor across fields/lines, sheet stays closed',
      chromePass && chromePass.scrubCursor.colType === 'pan' &&
      chromePass.scrubCursor.lineIdx === 2 && chromePass.scrubSheetClosed,
      JSON.stringify(chromePass && chromePass.scrubCursor));
    check('chrome pass: touch tap vol opens field sheet, hex pad commits 40, targets 44px',
      chromePass && chromePass.fieldOpen && chromePass.fieldTitle === 'VOLUME' &&
      chromePass.line5vol === '40' && chromePass.hexBtnH >= 44 && chromePass.readoutH >= 44,
      JSON.stringify(chromePass));
    check('chrome pass: effect list 17 named, ED pick writes type+default, sheet closes',
      chromePass && chromePass.fxCount === 17 && chromePass.fxBtnH >= 44 &&
      chromePass.fxNum === 'ED' && chromePass.fieldClosed, JSON.stringify(chromePass));
    check('file ui: settings above, EXPORT + SAVE TO USER FILES, DEMO pill lists exactly 6, no section',
      chromePass && /LOAD LOCAL/.test(chromePass.fileUi.openLabel) &&
      /EXPORT/.test(chromePass.fileUi.exportLabel) && !/SAVE/.test(chromePass.fileUi.exportLabel) &&
      /SAVE TO USER FILES/.test(chromePass.fileUi.saveUserLabel) &&
      chromePass.fileUi.demoPill && chromePass.fileUi.noDemoSection &&
      chromePass.fileUi.inExplorer && chromePass.fileUi.newInExplorer &&
      chromePass.fileUi.saveInExplorer && chromePass.fileUi.noDemoButton &&
      chromePass.fileUi.toolBtnH >= 44 && chromePass.fileUi.dropHint &&
      !!chromePass.fileUi.settingsAbove && chromePass.fileUi.demoBadges === 6 &&
      JSON.stringify(chromePass.fileUi.demoTitles) === JSON.stringify(
        ['dead feelings', 'I Understand Now', 'monday', 'solnedgang', 'sinister sky', 'spooky cavern [ lev. 5 ]']),
      JSON.stringify(chromePass && chromePass.fileUi));

    // phone width
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(1200);
    const mobile = await evalJs(`(() => {
      const title = document.getElementById('song-title');
      const header = document.querySelector('header');
      const sidebar = document.querySelector('.sidebar');
      const pattern = document.querySelector('.pattern-view-container');
      const sr = sidebar.getBoundingClientRect();
      const pr = pattern.getBoundingClientRect();
      return {
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
        titleLines: Math.round(title.getBoundingClientRect().height / 16),
        titleClipped: title.scrollWidth > title.clientWidth,
        titleEllipsis: getComputedStyle(title).textOverflow === 'ellipsis' &&
          getComputedStyle(title).whiteSpace === 'nowrap',
        headerH: Math.round(header.getBoundingClientRect().height),
        stacked: pr.top >= sr.bottom - 2,
        sidebarW: Math.round(sr.width),
        patternW: Math.round(pr.width),
        footerKeysHidden: getComputedStyle(document.querySelector('.status-right')).display === 'none',
        groupBtnH: Math.round(document.getElementById('nano-group-next').getBoundingClientRect().height),
        paramSelH: Math.round(document.getElementById('nano-param').getBoundingClientRect().height),
        fxBtnH: Math.round(document.getElementById('nano-fxvalue-up').getBoundingClientRect().height),
        fxValW: Math.round(document.getElementById('nano-fxvalue-val').getBoundingClientRect().width),
        fxValClipped: document.getElementById('nano-fxvalue-val').scrollWidth >
          document.getElementById('nano-fxvalue-val').clientWidth + 1,
        themeRect: (() => { const r = document.getElementById('btn-appearance').getBoundingClientRect();
          return { left: Math.round(r.left), right: Math.round(r.right), h: Math.round(r.height) }; })(),
        menuRect: (() => { const r = document.getElementById('btn-menu').getBoundingClientRect();
          return { left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) }; })(),
        stripOverflowX: getComputedStyle(document.getElementById('transport-scroll')).overflowX,
      };
    })()`);
    check('mobile 390px: no horizontal page overflow', mobile && mobile.scrollW <= mobile.innerW,
      JSON.stringify(mobile && { scrollW: mobile.scrollW, innerW: mobile.innerW }));
    check('mobile: title is one line (ellipsis armed for long titles)',
      mobile && mobile.titleLines <= 1 && mobile.titleEllipsis,
      JSON.stringify(mobile && { lines: mobile.titleLines, ellipsis: mobile.titleEllipsis }));
    check('mobile: sidebar stacks above pattern editor (not side-by-side)',
      mobile && mobile.stacked && mobile.sidebarW === 390 && mobile.patternW === 390,
      JSON.stringify(mobile && { stacked: mobile.stacked, sw: mobile.sidebarW, pw: mobile.patternW }));
    check('mobile: footer keyboard hints hidden', mobile && mobile.footerKeysHidden);
    check('mobile: nano group buttons are 44px touch targets',
      mobile && mobile.groupBtnH >= 44, JSON.stringify(mobile && { groupBtnH: mobile.groupBtnH }));
    check('mobile: nano mode selector + effect buttons are 44px touch targets, readout unclipped within viewport',
      mobile && mobile.paramSelH >= 44 && mobile.fxBtnH >= 44 &&
      mobile.fxValW <= 390 && !mobile.fxValClipped,
      JSON.stringify(mobile && { paramSelH: mobile.paramSelH, fxBtnH: mobile.fxBtnH, fxValW: mobile.fxValW, fxValClipped: mobile.fxValClipped }));
    check('mobile: hamburger + pinned theme visible in 390px, strip scrolls',
      mobile && mobile.menuRect.left >= 0 && mobile.menuRect.w >= 44 &&
      mobile.themeRect.right <= 390 && mobile.themeRect.h >= 44 &&
      mobile.stripOverflowX === 'auto', JSON.stringify(mobile));
    const mobileDrawer = await evalJs(`(async () => {
      document.getElementById('btn-menu').click();
      document.querySelector('.vfs-pill[data-fmt="DEMO"]').click();
      // tree refresh on open is async (IndexedDB); wait for demos
      for (let i = 0; i < 40 && (document.querySelectorAll('.vfs-demo-node').length < 6 ||
        document.getElementById('side-menu').getBoundingClientRect().left < 0); i++) {
        await new Promise(r => setTimeout(r, 100));
      }
      const menu = document.getElementById('side-menu');
      const r = menu.getBoundingClientRect();
      const out = {
        open: menu.classList.contains('open'),
        width: Math.round(r.width), left: Math.round(r.left),
        filesInDrawer: !!document.querySelector('#side-menu #panel-files'),
        settingsAbove: !!(document.getElementById('input-bpm')
          .compareDocumentPosition(document.getElementById('panel-files')) & 4),
        toolBtnH: Math.round(document.getElementById('btn-open').getBoundingClientRect().height),
        demoCount: document.querySelectorAll('.vfs-demo-node').length,
        treeHead: document.getElementById('vfs-tree-container').textContent.slice(0, 120),
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
      };
      document.getElementById('btn-menu-close').click();
      out.closed = !menu.classList.contains('open');
      return out;
    })()`);
    check('mobile: drawer in viewport, settings above files, toolbar 44px, demos listed, no overflow',
      mobileDrawer && mobileDrawer.open && mobileDrawer.width <= 390 &&
      mobileDrawer.left >= 0 && mobileDrawer.filesInDrawer &&
      mobileDrawer.settingsAbove && mobileDrawer.toolBtnH >= 44 &&
      mobileDrawer.demoCount === 6 &&
      !mobileDrawer.pageOverflow && mobileDrawer.closed,
      JSON.stringify(mobileDrawer));
    // scale board at phone width: bebop 17 pads, no overflow,
    // pads and pickers are touch targets
    const mobilePiano = await evalJs(`(() => {
      document.getElementById('btn-piano-toggle').click();
      const pads = [...document.querySelectorAll('.piano-pad')];
      const rects = pads.map(p => p.getBoundingClientRect());
      const rootSel = document.getElementById('piano-root').getBoundingClientRect();
      const scaleSel = document.getElementById('piano-scale').getBoundingClientRect();
      const out = {
        padCount: pads.length,
        minPadH: Math.round(Math.min(...rects.map(r => r.height))),
        minPadW: Math.round(Math.min(...rects.map(r => r.width))),
        padsInViewport: rects.every(r => r.left >= 0 && r.right <= window.innerWidth),
        rootSelH: Math.round(rootSel.height),
        scaleSelH: Math.round(scaleSel.height),
        scaleSelRight: Math.round(scaleSel.right),
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
      };
      document.getElementById('btn-piano-close').click();
      return out;
    })()`);
    check('mobile: bebop scale board 17 pads in viewport, touch-height pads + pickers, no overflow',
      mobilePiano && mobilePiano.padCount === 17 &&
      mobilePiano.minPadH >= 44 && mobilePiano.minPadW > 0 &&
      mobilePiano.padsInViewport && mobilePiano.rootSelH >= 44 &&
      mobilePiano.scaleSelH >= 44 && mobilePiano.scaleSelRight <= 390 &&
      !mobilePiano.pageOverflow,
      JSON.stringify(mobilePiano));

    const mobileField = await evalJs(`(() => {
      const app = window.trackerApp;
      const pe = (type, x, y) => new PointerEvent(type,
        { bubbles: true, cancelable: true, pointerId: 11, clientX: x, clientY: y, pointerType: 'touch' });
      const tok = document.getElementById('token-0-5-vol-0');
      tok.dispatchEvent(pe('pointerdown', 100, 300));
      window.dispatchEvent(pe('pointerup', 100, 300));
      const sheet = document.getElementById('field-sheet');
      const sr = sheet.getBoundingClientRect();
      const pianoBtn = document.getElementById('btn-piano-toggle').getBoundingClientRect();
      const out = {
        open: !sheet.hidden,
        sheetInViewport: sr.left >= 0 && sr.right <= window.innerWidth,
        hexH: Math.round(document.querySelector('.field-hex-btn').getBoundingClientRect().height),
        pianoInViewport: pianoBtn.left >= 0 && pianoBtn.right <= window.innerWidth,
        pianoH: Math.round(pianoBtn.height),
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
      };
      document.getElementById('btn-field-close').click();
      return out;
    })()`);
    check('mobile field sheet: opens in viewport, 44px hex + footer piano, no overflow',
      mobileField && mobileField.open && mobileField.sheetInViewport &&
      mobileField.hexH >= 44 && mobileField.pianoInViewport &&
      mobileField.pianoH >= 44 && !mobileField.pageOverflow,
      JSON.stringify(mobileField));
    // deep themes at phone width: no overflow, touch targets hold
    const mobileThemes = await evalJs(`(async () => {
      const out = {};
      for (const t of ['hub', 'lsdj', 'sunvox', 'nanoloop']) {
        window.TrackistThemes.applyTheme(t);
        await new Promise(r => setTimeout(r, t === 'hub' ? 700 : 150));
        out[t] = {
          overflow: document.documentElement.scrollWidth > window.innerWidth,
          tabH: Math.round(document.querySelector('.sidebar-tab').getBoundingClientRect().height),
          themeRight: Math.round(document.getElementById('btn-appearance').getBoundingClientRect().right),
          glyph: getComputedStyle(document.getElementById('glyphField')).display,
        };
      }
      window.TrackistThemes.applyTheme('renoise');
      return out;
    })()`);
    check('mobile deep themes hub/lsdj/sunvox/nanoloop: no overflow, 44px tabs, theme pinned, glyph hub-only',
      mobileThemes && ['hub', 'lsdj', 'sunvox', 'nanoloop'].every((t) =>
        !mobileThemes[t].overflow && mobileThemes[t].tabH >= 44 &&
        mobileThemes[t].themeRight <= 390) &&
      mobileThemes.hub.glyph === 'block' && mobileThemes.lsdj.glyph === 'none',
      JSON.stringify(mobileThemes));
    await send('Page.captureScreenshot', { format: 'png' }).then((r) => {
      fs.writeFileSync('/home/hatch/workspace/trackist-test-mobile.png', Buffer.from(r.result.data, 'base64'));
    });

    // demo files load by clicking their explorer entries (no demo
    // button any more): dead feelings (library xm) then demo.xrns.
    await evalJs(`window.confirm = () => true`);
    const demo = await evalJs(`(async () => {
      const app = window.trackerApp;
      document.getElementById('btn-menu').click();
      document.querySelector('.vfs-pill[data-fmt="DEMO"]').click();
      for (let i = 0; i < 50 && !document.querySelector('.vfs-demo-node[data-vfs-id="xm-138"]'); i++) {
        await new Promise(r => setTimeout(r, 100));
      }
      document.querySelector('.vfs-demo-node[data-vfs-id="xm-138"]').click();
      await new Promise(r => setTimeout(r, 3000));
      const dead = { title: document.getElementById('song-title').textContent,
        patterns: app.song.patterns.length };
      document.querySelector('.vfs-demo-node[data-vfs-id="demo-xrns"]').click();
      await new Promise(r => setTimeout(r, 3000));
      return { dead, title: document.getElementById('song-title').textContent,
        patterns: app.song.patterns.length, rows: document.querySelectorAll('.pattern-row').length };
    })()`);
    check('demo files: DEMO filter, clicking dead feelings then demo.xrns loads both',
      demo && /dead feelings/i.test(demo.dead.title) && demo.dead.patterns > 1 &&
      demo.patterns > 1 && demo.rows > 0,
      JSON.stringify(demo));


    // player mode: /player route, toggle preserves song, editing
    // chrome hidden, explorer main surface, shrunk pattern, viz +
    // meters from real taps, mute/solo silence channel gains.
    await send('Emulation.setDeviceMetricsOverride',
      { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player` });
    await sleep(4000);
    const player = await evalJs(`(async () => {
      const app = window.trackerApp;
      document.getElementById('btn-menu').click();
      await new Promise(r => setTimeout(r, 400));
      document.querySelector('.vfs-pill[data-fmt="DEMO"]').click();
      for (let i = 0; i < 50 && document.querySelectorAll('.vfs-demo-node').length < 6; i++) {
        await new Promise(r => setTimeout(r, 100));
      }
      const cs = (id) => getComputedStyle(document.getElementById(id)).display;
      const out = {
        mode: document.documentElement.dataset.mode,
        path: location.pathname,
        viewVisible: !document.getElementById('player-view').hidden,
        explorerInPlayer: !!document.querySelector('#player-view #panel-files'),
        filesInDrawer: !!document.querySelector('#side-menu #panel-files'),
        hamburgerVisible: cs('btn-menu') !== 'none',
        demoCount: document.querySelectorAll('.vfs-demo-node').length,
        loadLocalVisible: cs('btn-open') !== 'none',
        newHidden: cs('btn-new') === 'none',
        saveHidden: cs('btn-save') === 'none',
        sidebarHidden: getComputedStyle(document.querySelector('.sidebar')).display === 'none',
        pianoHidden: cs('btn-piano-toggle') === 'none',
        editHidden: cs('btn-edit') === 'none',
        transportInHeader: !!document.querySelector('header .transport-section'),
        transportInFooter: !!document.querySelector('footer .transport-section'),
        toggleInDrawer: !!document.querySelector('#side-menu #btn-mode-toggle'),
        logoInDrawer: !!document.querySelector('#side-menu .logo-section'),
        themeInHeader: !!document.querySelector('header #btn-appearance'),
        rowH: document.querySelector('.pattern-row').getBoundingClientRect().height,
        rowFont: parseFloat(getComputedStyle(document.querySelector('.pattern-row')).fontSize),
        vizW: document.getElementById('player-viz').getBoundingClientRect().width,
        vizH: document.getElementById('player-viz').getBoundingClientRect().height,
        chans: document.querySelectorAll('.player-chan').length,
        seqTracks: app.song.tracks.filter(t => t.type === 'SequencerTrack').length,
        title: document.getElementById('player-song-title').textContent,
        songRef: app.song.global.songName,
      };
      // play briefly so analyser taps carry real signal
      document.getElementById('btn-play').click();
      await new Promise(r => setTimeout(r, 2500));
      out.playing = app.audio.isPlaying;
      out.levels = app.audio.getChannelLevels().map(l => Math.round(l.peak * 1000));
      const viz = document.getElementById('player-viz');
      const px = viz.getContext('2d').getImageData(0, 0, viz.width, viz.height).data;
      let painted = 0;
      for (let i = 3; i < px.length; i += 16) if (px[i] > 0) painted++;
      out.vizPainted = painted;
      out.posBefore = app.audio.currentLineIndex;
      // mute channel 0, solo channel 1: gains must follow
      document.querySelector('.player-chan[data-track-index="0"] .player-mute-btn').click();
      out.muteGain = app.audio.trackNodes[0].gain.gain.value;
      const soloIdx = app.song.tracks.findIndex(t => t.type === 'SequencerTrack' && app.song.tracks.indexOf(t) > 0);
      out.soloIdx = soloIdx;
      if (soloIdx > 0) {
        document.querySelector('.player-chan[data-track-index="' + soloIdx + '"] .player-solo-btn').click();
        out.soloGain = app.audio.trackNodes[soloIdx].gain.gain.value;
        const other = app.song.tracks.findIndex((t, i) => t.type === 'SequencerTrack' && i !== soloIdx && i !== 0);
        out.otherGain = other >= 0 ? app.audio.trackNodes[other].gain.gain.value : null;
      }
      // toggle back to tracker: song + playback preserved, url /ffdGLrsp
      document.getElementById('btn-mode-toggle').click();
      await new Promise(r => setTimeout(r, 300));
      out.backMode = document.documentElement.dataset.mode;
      out.backPath = location.pathname;
      out.backSong = app.song.global.songName;
      out.backPlaying = app.audio.isPlaying;
      out.filesInDrawer = !!document.querySelector('#side-menu #panel-files');
      out.transportInHeader = !!document.querySelector('header .transport-section');
      out.mutePersists = app.audio.mutedTracks.has(0);
      document.getElementById('btn-stop').click();
      return out;
    })()`);
    check('player: /player route boots player mode, explorer main, demos + load local, no new/save',
      player && player.mode === 'player' && player.path === '/player/ffdGLrsp' &&
      player.viewVisible && !player.explorerInPlayer && player.filesInDrawer &&
      player.hamburgerVisible && player.demoCount === 6 &&
      player.loadLocalVisible && player.newHidden && player.saveHidden,
      JSON.stringify(player));
    check('player: editing chrome hidden, transport TOP, tracker link + filename in drawer, theme pinned',
      player && player.sidebarHidden && player.pianoHidden && player.editHidden &&
      player.transportInHeader && !player.transportInFooter &&
      player.toggleInDrawer && player.logoInDrawer && player.themeInHeader,
      JSON.stringify(player));
    check('player: pattern shrunk (15px rows, 9px font), viz band reserved, meters = channels',
      player && player.rowH <= 15 && player.rowFont <= 9 &&
      player.vizW > 200 && player.vizH >= 80 &&
      player.chans === player.seqTracks && player.chans > 0,
      JSON.stringify(player && { rowH: player.rowH, rowFont: player.rowFont,
        vizW: player.vizW, vizH: player.vizH, chans: player.chans, seq: player.seqTracks }));
    check('player: playing, analyser levels + viz painted from real signal',
      player && player.playing && player.vizPainted > 50 &&
      player.levels.some((l) => l > 0), JSON.stringify(player && {
        playing: player.playing, vizPainted: player.vizPainted, levels: player.levels }));
    check('player: mute silences channel gain, solo keeps solo + silences others',
      player && player.muteGain === 0 &&
      (player.soloIdx <= 0 || (player.soloGain > 0 && player.otherGain === 0)),
      JSON.stringify(player && { muteGain: player.muteGain, soloIdx: player.soloIdx,
        soloGain: player.soloGain, otherGain: player.otherGain }));
    check('player: toggle to tracker preserves song/playback/mute, url /ffdGLrsp, files back in drawer',
      player && player.backMode === 'tracker' && player.backPath === '/ffdGLrsp' &&
      player.backSong === player.songRef && player.backPlaying &&
      player.filesInDrawer && player.transportInHeader && player.mutePersists,
      JSON.stringify(player));
    // player at phone width
    await send('Emulation.setDeviceMetricsOverride',
      { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const mobilePlayer = await evalJs(`(async () => {
      document.getElementById('btn-mode-toggle').click();
      await new Promise(r => setTimeout(r, 600));
      const chanBtn = document.querySelector('.player-chan-btn');
      const out = {
        mode: document.documentElement.dataset.mode,
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        rowH: document.querySelector('.pattern-row').getBoundingClientRect().height,
        chanBtnH: chanBtn ? Math.round(chanBtn.getBoundingClientRect().height) : 0,
        vizH: Math.round(document.getElementById('player-viz').getBoundingClientRect().height),
        themeRight: Math.round(document.getElementById('btn-appearance').getBoundingClientRect().right),
        modeRight: Math.round(document.getElementById('btn-mode-toggle').getBoundingClientRect().right),
        explorerVisible: !!document.querySelector('#side-menu #panel-files') &&
        !document.querySelector('#player-view #panel-files'),
      };
      document.getElementById('btn-mode-toggle').click();
      return out;
    })()`);
    check('mobile player: no overflow, 14px rows, 44px mute/solo, viz band, pinned buttons',
      mobilePlayer && mobilePlayer.mode === 'player' && !mobilePlayer.overflow &&
      mobilePlayer.rowH <= 14 && mobilePlayer.chanBtnH >= 44 &&
      mobilePlayer.vizH >= 50 && mobilePlayer.themeRight <= 390 &&
      mobilePlayer.modeRight < 0 && mobilePlayer.explorerVisible,
      JSON.stringify(mobilePlayer));

    // background playback: force stream route, reload, play, hide
    await send('Emulation.setDeviceMetricsOverride',
      { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await evalJs(`localStorage.setItem('trackistBgRoute','stream')`);
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player` });
    await sleep(4000);
    const bg = await evalJs(`(async () => {
      const app = window.trackerApp;
      const out = {};
      out.explorerW = Math.round(document.querySelector('.player-stage').getBoundingClientRect().width);
      out.titleMaxW = '560px'; out.logoInDrawer = !!document.querySelector('#side-menu .logo-section');
      document.getElementById('btn-play').click();
      await new Promise(r => setTimeout(r, 1500));
      out.route = app.audio.outputRoute;
      out.elExists = !!app.audio.mediaElement;
      out.elPaused = app.audio.mediaElement ? app.audio.mediaElement.paused : null;
      out.elStream = !!(app.audio.mediaElement && app.audio.mediaElement.srcObject);
      out.playing = app.audio.isPlaying;
      out.ctxState = app.audio.ctx.state;
      out.msState = navigator.mediaSession ? navigator.mediaSession.playbackState : null;
      out.msTitle = navigator.mediaSession && navigator.mediaSession.metadata
        ? navigator.mediaSession.metadata.title : null;
      out.msAlbum = navigator.mediaSession && navigator.mediaSession.metadata
        ? navigator.mediaSession.metadata.album : null;
      const lineBefore = app.audio.currentSeqIndex * 1000 + app.audio.currentLineIndex;
      // simulate backgrounding: hidden + visibilitychange
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise(r => setTimeout(r, 300));
      out.aheadHidden = app.audio.nextNoteTime - app.audio.ctx.currentTime;
      await new Promise(r => setTimeout(r, 2000));
      out.stillPlayingHidden = app.audio.isPlaying;
      out.ctxStateHidden = app.audio.ctx.state;
      out.advancedHidden = (app.audio.currentSeqIndex * 1000 + app.audio.currentLineIndex) !== lineBefore;
      Object.defineProperty(document, 'hidden', { value: false, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      document.getElementById('btn-play').click(); // pause
      await new Promise(r => setTimeout(r, 400));
      out.pausedState = navigator.mediaSession ? navigator.mediaSession.playbackState : null;
      out.elPausedAfterPause = app.audio.mediaElement ? app.audio.mediaElement.paused : null;
      out.playingAfterPause = app.audio.isPlaying;
      localStorage.removeItem('trackistBgRoute');
      return out;
    })()`);
    check('bg play: stream route, media element playing with srcObject, single path',
      bg && bg.route === 'stream' && bg.elExists && bg.elStream &&
      bg.elPaused === false && bg.playing && bg.ctxState === 'running',
      JSON.stringify(bg));
    check('bg play: mediaSession metadata + playbackState sync',
      bg && bg.msState === 'playing' && !!bg.msTitle && bg.msAlbum === 'trackist' &&
      bg.pausedState === 'paused' && bg.elPausedAfterPause === true &&
      bg.playingAfterPause === false, JSON.stringify(bg));
    check('bg play: hidden visibility keeps transport advancing, buffer ahead',
      bg && bg.aheadHidden > 1 && bg.stillPlayingHidden &&
      bg.ctxStateHidden === 'running' && bg.advancedHidden,
      JSON.stringify(bg));
    check('player layout: desktop stage wide (explorer in drawer), filename in drawer',
      bg && bg.explorerW >= 420 && bg.logoInDrawer,
      JSON.stringify(bg && { explorerW: bg.explorerW, titleMaxW: bg.titleMaxW }));

    // regression (oz, Dec 12): dead feelings looped forever with
    // repeat OFF on a direct /player boot. boot must apply the
    // repeat pref to the audio engine without any repeat-button
    // tap, and playing through the end must advance the context
    // (DEMO: dead feelings -> demo.xrns), never restart the song.
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player/xm-138` });
    await sleep(6000);
    await evalJs(`(() => {
      localStorage.setItem('trackistRepeat', 'off');
      localStorage.setItem('trackistShuffle', 'false');
      return true;
    })()`);
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player/xm-138` });
    await sleep(6000);
    const repeatOff = await evalJs(`(async () => {
      const app = window.trackerApp;
      const out = {};
      out.queue = window.TrackistPlayer.getQueueState();
      out.bootId = app.currentLibraryItem && app.currentLibraryItem.id;
      out.bootEndMode = app.audio.songEndMode;
      out.bootHasOnSongEnd = typeof app.audio.onSongEnd === 'function';
      // play through the actual end of dead feelings in DEMO
      // context, repeat off + shuffle off, no repeat tap
      document.getElementById('btn-menu').click();
      await new Promise((r) => setTimeout(r, 400));
      document.querySelector('.vfs-pill[data-fmt="DEMO"]').click();
      await new Promise((r) => setTimeout(r, 500));
      const seqLen = app.audio.song.sequence.length;
      const lastPat = app.audio.song.patterns[
        app.audio.song.sequence[seqLen - 1].pattern ??
        app.audio.song.sequence[seqLen - 1]];
      app.audio.currentSeqIndex = seqLen - 1;
      app.audio.currentLineIndex = lastPat.numberOfLines - 2;
      await app.audio.play();
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline &&
             app.currentLibraryItem &&
             app.currentLibraryItem.id === 'xm-138') {
        await new Promise((r) => setTimeout(r, 250));
      }
      out.afterEndId = app.currentLibraryItem && app.currentLibraryItem.id;
      out.afterEndPlaying = app.audio.isPlaying;
      out.afterEndSeq = app.audio.currentSeqIndex;
      // queue semantics at context end, stubbed 2-item context:
      // repeat off -> null (stop), repeat all -> wrap to first,
      // repeat one -> null from pickNext (audio loops instead)
      const savedItem = app.currentLibraryItem;
      app.playbackContextItems = () => [{ id: 'a' }, { id: 'b' }];
      app.currentLibraryItem = { id: 'b' };
      out.pickOffAtEnd = window.TrackistPlayer.pickNextItem({ manual: false });
      window.TrackistPlayer.cycleRepeat(); // all
      out.pickAllAtEnd = (window.TrackistPlayer.pickNextItem({ manual: false }) || {}).id;
      out.endModeAllStub = app.audio.songEndMode;
      window.TrackistPlayer.cycleRepeat(); // one
      out.pickOneAtEnd = window.TrackistPlayer.pickNextItem({ manual: false });
      out.endModeOneStub = app.audio.songEndMode;
      window.TrackistPlayer.cycleRepeat(); // back to off
      out.endModeOffStub = app.audio.songEndMode;
      delete app.playbackContextItems;
      app.currentLibraryItem = savedItem;
      // audio-engine jump semantics: a backward Bxx position jump
      // or a jump/break past the sequence end is the song ending
      // when songEndMode is 'stop' (repeat off/all); in 'loop'
      // (tracker / repeat one) it wraps as the module intends.
      // forward jumps and pattern loops never end the song.
      const AE = app.audio.constructor;
      const fakeSong = () => ({
        global: { bpm: 125, lpb: 4, speed: 6, isTrackerTiming: true },
        sequence: [0, 1, 2],
        patterns: [{ numberOfLines: 4 }, { numberOfLines: 4 },
          { numberOfLines: 4 }],
      });
      const jumpCase = async (endMode, fromSeq, jump) => {
        const a = new AE();
        a.song = fakeSong();
        a.songEndMode = endMode;
        a.isPlaying = true;
        a.ctx = { currentTime: 0 };
        a.nextNoteTime = 0;
        a.currentSeqIndex = fromSeq;
        a.currentLineIndex = 3;
        let fired = 0;
        a.onSongEnd = () => { fired++; };
        a.scheduledJump = jump;
        a.advanceLine();
        await new Promise((r) => setTimeout(r, 250));
        return { seq: a.currentSeqIndex, ended: a._songEnded, fired };
      };
      out.jumpBackStop = await jumpCase('stop', 2,
        { seq: 0, line: 0, kind: 'position' });
      out.jumpBackLoop = await jumpCase('loop', 2,
        { seq: 0, line: 0, kind: 'position' });
      out.breakPastEndStop = await jumpCase('stop', 2,
        { seq: 3, line: 0, kind: 'break' });
      out.jumpForwardStop = await jumpCase('stop', 0,
        { seq: 2, line: 0, kind: 'position' });
      out.patternLoopStop = await jumpCase('stop', 1,
        { seq: 1, line: 0, kind: 'pattern-loop' });
      app.audio.stop();
      return out;
    })()`);
    check('repeat off boot: pref applied to audio with no tap, end advances DEMO context, never restarts (oz Dec 12)',
      repeatOff && repeatOff.bootId === 'xm-138' &&
      repeatOff.queue.repeat === 'off' && repeatOff.queue.shuffle === false &&
      repeatOff.bootEndMode === 'stop' && repeatOff.bootHasOnSongEnd &&
      repeatOff.afterEndId === 'demo-xrns' && repeatOff.afterEndPlaying,
      JSON.stringify(repeatOff));
    check('repeat semantics: off stops at context end, all wraps, one loops via audio',
      repeatOff && repeatOff.pickOffAtEnd === null &&
      repeatOff.pickAllAtEnd === 'a' && repeatOff.endModeAllStub === 'stop' &&
      repeatOff.pickOneAtEnd === null && repeatOff.endModeOneStub === 'loop' &&
      repeatOff.endModeOffStub === 'stop',
      JSON.stringify(repeatOff));
    check('song-end jumps: backward Bxx / break past end end the song in stop mode, wrap in loop mode',
      repeatOff &&
      repeatOff.jumpBackStop.ended && repeatOff.jumpBackStop.fired === 1 &&
      !repeatOff.jumpBackLoop.ended && repeatOff.jumpBackLoop.seq === 0 &&
      repeatOff.breakPastEndStop.ended &&
      repeatOff.breakPastEndStop.fired === 1 &&
      !repeatOff.jumpForwardStop.ended &&
      repeatOff.jumpForwardStop.seq === 2 &&
      !repeatOff.patternLoopStop.ended &&
      repeatOff.patternLoopStop.seq === 1,
      JSON.stringify(repeatOff));

    // permanent song urls + shuffle/repeat (oz, Dec 11)
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player?song=xm-138` });
    await sleep(6000);
    const share = await evalJs(`(async () => {
      const app = window.trackerApp;
      const out = {};
      out.mode = document.documentElement.dataset.mode;
      out.url = location.pathname + location.search;
      out.id = app.currentLibraryItem && app.currentLibraryItem.id;
      out.title = document.getElementById('player-song-title').textContent;
      out.docTitle = document.title;
      out.shareBtn = !!document.querySelector('.player-share-btn');
      // DEMO context + seeded shuffle: next must change song
      document.getElementById('btn-menu').click();
      await new Promise(r => setTimeout(r, 400));
      document.querySelector('.vfs-pill[data-fmt="DEMO"]').click();
      await new Promise(r => setTimeout(r, 500));
      window.TrackistPlayer.setRandomForTest(() => 0);
      document.getElementById('btn-shuffle').click();
      out.shuffleOn = window.TrackistPlayer.getQueueState().shuffle;
      out.shufflePref = localStorage.getItem('trackistShuffle');
      out.shuffleToast = document.getElementById('player-toast').textContent;
      document.getElementById('btn-next-song').click();
      await new Promise(r => setTimeout(r, 3500));
      out.afterShuffleId = app.currentLibraryItem && app.currentLibraryItem.id;
      out.afterShuffleUrl = location.pathname + location.search;
      // repeat cycles off -> one -> all -> off, pref persists
      const labels = [];
      for (let i = 0; i < 3; i++) {
        document.getElementById('btn-repeat').click();
        labels.push(document.getElementById('btn-repeat').textContent.trim());
      }
      out.repeatLabels = labels;
      out.repeatPref = localStorage.getItem('trackistRepeat');
      // repeat all + simulated song end advances
      document.getElementById('btn-shuffle').click(); // shuffle off
      document.getElementById('btn-repeat').click(); // all (off->all->one)
      out.endModeAll = app.audio.songEndMode;
      const beforeEnd = app.currentLibraryItem.id;
      await window.TrackistPlayer.handleSongEnd();
      await new Promise(r => setTimeout(r, 500));
      out.endAdvanced = app.currentLibraryItem.id !== beforeEnd;
      out.endPlaying = app.audio.isPlaying;
      document.getElementById('btn-stop').click();
      return out;
    })()`);
    check('song url: legacy /player?song=xm-138 boots player, loads dead feelings, canonicalizes to /player/AUJwv9Mo + title',
      share && share.mode === 'player' && share.id === 'xm-138' &&
      share.url === '/player/AUJwv9Mo' && /dead feelings/i.test(share.title) &&
      /dead feelings/i.test(share.docTitle) && share.shareBtn,
      JSON.stringify(share));
    check('shuffle: seeded next changes song within DEMO context, url updates, pref persists',
      share && share.shuffleOn && share.shufflePref === 'true' && share.shuffleToast === 'shuffle on' &&
      share.afterShuffleId && share.afterShuffleId !== 'xm-138' &&
      /^\/player\/[0-9A-Za-z]{8}$/.test(share.afterShuffleUrl) &&
      share.afterShuffleUrl !== '/player/AUJwv9Mo',
      JSON.stringify(share));
    check('repeat: cycles one/all/off with labels + pref, repeat-all song-end advances + plays',
      share && share.repeatLabels.join('|').includes('ONE') &&
      share.repeatLabels.join('|').includes('ALL') &&
      share.repeatLabels.join('|').includes('OFF') &&
      share.endModeAll === 'stop' && share.endAdvanced && share.endPlaying,
      JSON.stringify(share));
    // unknown id graceful + editor link + toggle preserves id
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player?song=nope-999` });
    await sleep(5000);
    const unknown = await evalJs(`(() => ({
      notice: document.getElementById('song-link-notice').textContent,
      noticeVisible: !document.getElementById('song-link-notice').hidden,
      explorer: !!document.querySelector('#side-menu #panel-files'),
      mode: document.documentElement.dataset.mode }))()`);
    check('song url: unknown id graceful notice + explorer, not blank',
      unknown && unknown.noticeVisible && /nope-999/.test(unknown.notice) &&
      unknown.explorer && unknown.mode === 'player', JSON.stringify(unknown));
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/tracker/mod-0` });
    await sleep(6000);
    const editor = await evalJs(`(async () => {
      const app = window.trackerApp;
      const out = { mode: document.documentElement.dataset.mode,
        id: app.currentLibraryItem && app.currentLibraryItem.id,
        url: location.pathname + location.search,
        shareInDrawer: !!document.querySelector('#panel-files .btn-share-song') };
      document.getElementById('btn-mode-toggle').click();
      await new Promise(r => setTimeout(r, 400));
      out.playerUrl = location.pathname + location.search;
      out.playerMode = document.documentElement.dataset.mode;
      document.getElementById('btn-mode-toggle').click();
      await new Promise(r => setTimeout(r, 400));
      out.backUrl = location.pathname + location.search;
      out.backMode = document.documentElement.dataset.mode;
      // mobile transport queue buttons 44px
      return out;
    })()`);
    check('song url: /tracker/mod-0 loads monday, canonicalizes /eEk23O46, toggle /player/eEk23O46 and back',
      editor && editor.mode === 'tracker' && editor.id === 'mod-0' &&
      editor.url === '/eEk23O46' && editor.shareInDrawer &&
      editor.playerMode === 'player' && editor.playerUrl === '/player/eEk23O46' &&
      editor.backMode === 'tracker' && editor.backUrl === '/eEk23O46',
      JSON.stringify(editor));
    // root /:id direct load (editor canonical)
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/xm-138` });
    await sleep(6000);
    const rootId = await evalJs(`(() => ({
      mode: document.documentElement.dataset.mode,
      id: window.trackerApp.currentLibraryItem &&
        window.trackerApp.currentLibraryItem.id,
      url: location.pathname + location.search }))()`);
    check('song url: root /xm-138 boots editor, loads dead feelings, canonicalizes /AUJwv9Mo',
      rootId && rootId.mode === 'tracker' && rootId.id === 'xm-138' &&
      rootId.url === '/AUJwv9Mo', JSON.stringify(rootId));
    // short id + slug aliases canonicalize to short
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player/carter-dead-feelings` });
    await sleep(6000);
    const slugId = await evalJs(`(() => ({
      mode: document.documentElement.dataset.mode,
      id: window.trackerApp.currentLibraryItem &&
        window.trackerApp.currentLibraryItem.id,
      url: location.pathname + location.search }))()`);
    check('song url: slug /player/carter-dead-feelings loads dead feelings, canonicalizes /player/AUJwv9Mo',
      slugId && slugId.mode === 'player' && slugId.id === 'xm-138' &&
      slugId.url === '/player/AUJwv9Mo', JSON.stringify(slugId));
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/AUJwv9Mo` });
    await sleep(6000);
    const shortId = await evalJs(`(() => ({
      mode: document.documentElement.dataset.mode,
      id: window.trackerApp.currentLibraryItem &&
        window.trackerApp.currentLibraryItem.id,
      url: location.pathname + location.search }))()`);
    check('song url: root short /AUJwv9Mo boots editor, loads dead feelings, stays canonical',
      shortId && shortId.mode === 'tracker' && shortId.id === 'xm-138' &&
      shortId.url === '/AUJwv9Mo', JSON.stringify(shortId));
    await evalJs(`document.getElementById('btn-mode-toggle').click()`);
    await sleep(400);
    await send('Emulation.setDeviceMetricsOverride',
      { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const mobileQueue = await evalJs(`(() => {
      const h = (id) => Math.round(document.getElementById(id).getBoundingClientRect().height);
      return { shuffleH: h('btn-shuffle'), repeatH: h('btn-repeat'),
        nextH: h('btn-next-song'), overflow: document.documentElement.scrollWidth > window.innerWidth };
    })()`);
    check('mobile player transport: shuffle/repeat/next 44px, no page overflow',
      mobileQueue && mobileQueue.shuffleH >= 44 && mobileQueue.repeatH >= 44 &&
      mobileQueue.nextH >= 44 && !mobileQueue.overflow,
      JSON.stringify(mobileQueue));

    // player stage layout fix + redesign (oz, Dec 11): share
    // visible, liner scrolls, bottom band anchored, fields
    // toggle/persist, mixer one scrollable row at 64 strips.
    await send('Emulation.setDeviceMetricsOverride',
      { width: 1920, height: 959, deviceScaleFactor: 1, mobile: false });
    await evalJs(`localStorage.removeItem('trackistPlayerFields'); localStorage.removeItem('trackistPlayerFieldsV2')`);
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player/xm-138` });
    await sleep(7000);
    const layout = await evalJs(`(async () => {
      const r = (el) => el.getBoundingClientRect();
      const share = document.querySelector('.player-share-btn');
      const liner = document.querySelector('.player-liner-notes');
      const band = document.getElementById('player-bottom-band');
      const pattern = document.querySelector('.main-workspace');
      const mixer = document.getElementById('player-mixer');
      const out = {
        shareVisible: r(share).width > 0 && r(share).top >= 0 &&
          r(share).bottom <= innerHeight,
        linerOverflow: getComputedStyle(liner).overflowY,
        linerScrolls: liner.scrollHeight > liner.clientHeight,
        instLines: document.getElementById('player-song-instruments')
          .textContent.split(String.fromCharCode(10)).length,
        bandBottomGap: Math.round(innerHeight - r(band).bottom),
        patternAboveBand: r(pattern).bottom <= r(band).top + 1,
        blankGap: Math.round(r(band).top - r(pattern).bottom),
        transportTop: r(document.querySelector('header .transport-section')).top < 80,
        fieldsDesktop: window.TrackistPlayer.getPlayerFields(),
        instVisible: getComputedStyle(document.querySelector('.cell-token.inst')).display !== 'none',
      };
      // toggle INS off: hides, persists, track narrows
      const wBefore = r(document.querySelector('.track-cell')).width;
      document.querySelector('.player-field-btn[data-field="inst"]').click();
      await new Promise(r2 => setTimeout(r2, 200));
      out.instHidden = getComputedStyle(document.querySelector('.cell-token.inst')).display === 'none';
      out.fieldPref = localStorage.getItem('trackistPlayerFieldsV2');
      out.manualMode = window.TrackistPlayer.getPlayerFieldsMode();
      out.trackWidth = Math.round(r(document.querySelector('.track-cell')).width);
      document.getElementById('btn-player-fields-auto').click();
      await new Promise(r2 => setTimeout(r2, 200));
      out.autoMode = window.TrackistPlayer.getPlayerFieldsMode();
      out.autoPrefCleared = localStorage.getItem('trackistPlayerFieldsV2') === null;
      out.instBack = getComputedStyle(document.querySelector('.cell-token.inst')).display !== 'none';
      // 64 strips: one row, sideways scroll, bounded height
      const chan = mixer.querySelector('.player-chan');
      for (let i = mixer.children.length; i < 64; i++) {
        mixer.appendChild(chan.cloneNode(true));
      }
      await new Promise(r2 => setTimeout(r2, 200));
      const tops = new Set([...mixer.children].filter(c => getComputedStyle(c).display !== 'none').map((c) => c.offsetTop));
      out.mixerRows = tops.size;
      out.mixerScrollsX = mixer.scrollWidth > mixer.clientWidth;
      out.mixerH = Math.round(r(mixer).height);
      out.mixerOverflowY = getComputedStyle(mixer).overflowY;
      return out;
    })()`);
    check('player stage: share visible, liner notes scroll, instruments listed, no blank third',
      layout && layout.shareVisible && layout.linerOverflow === 'auto' &&
      layout.linerScrolls && layout.instLines > 5 &&
      layout.patternAboveBand && layout.blankGap <= 2 &&
      layout.bandBottomGap <= 2, JSON.stringify(layout));
    // per-track gating (oz, Dec 11): dead feelings pattern 0
    // uses INS/VOL/FX; PAN/DEL unused by every visible track
    // read off in AUTO even at desktop width
    check('player fields: desktop auto used fields on, unused off, manual persists, AUTO refits',
      layout && layout.fieldsDesktop.inst && layout.fieldsDesktop.vol &&
      layout.fieldsDesktop.fx && !layout.fieldsDesktop.pan &&
      !layout.fieldsDesktop.del &&
      layout.instVisible && layout.instHidden &&
      layout.manualMode === 'manual' && /"inst":/.test(layout.fieldPref || '') &&
      layout.autoMode === 'auto' && layout.autoPrefCleared && layout.instBack &&
      layout.trackWidth <= 320,
      JSON.stringify(layout));
    check('mixer bar: 64 strips one row, scrolls sideways, bounded height',
      layout && layout.mixerRows === 1 && layout.mixerScrollsX &&
      layout.mixerH <= 150 && layout.mixerOverflowY === 'hidden',
      JSON.stringify(layout));
    // mobile adaptive: fields fit track count, transport top, viz bottom
    await send('Emulation.setDeviceMetricsOverride',
      { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await evalJs(`localStorage.removeItem('trackistPlayerFields'); localStorage.removeItem('trackistPlayerFieldsV2')`);
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player/xm-138` });
    await sleep(7000);
    const mob = await evalJs(`(() => {
      const r = (el) => el.getBoundingClientRect();
      return {
        fields: window.TrackistPlayer.getPlayerFields(),
        fieldsMode: window.TrackistPlayer.getPlayerFieldsMode(),
        instVisible: getComputedStyle(document.querySelector('.cell-token.inst')).display !== 'none',
        delHidden: getComputedStyle(document.querySelector('.cell-token.del')).display === 'none',
        shareW: Math.round(r(document.querySelector('.player-share-btn')).width),
        shareH: Math.round(r(document.querySelector('.player-share-btn')).height),
        shareLabel: document.querySelector('.player-share-btn').getAttribute('aria-label'),
        shareSameRow: Math.abs(r(document.querySelector('.player-share-btn')).top -
          r(document.querySelector('.player-song-title')).top) < 30,
        shareText: document.querySelector('.player-share-btn').textContent.trim(),
        noteVisible: getComputedStyle(document.querySelector('.cell-token.note')).display !== 'none',
        transportTop: r(document.querySelector('header .transport-section')).top < 80,
        bandBottomGap: Math.round(innerHeight - r(document.getElementById('player-bottom-band')).bottom),
        overflow: document.documentElement.scrollWidth > innerWidth,
        shareVisible: r(document.querySelector('.player-share-btn')).width > 0,
      };
    })()`);
    check('mobile player: adaptive fields, transport top, viz/mixer bottom, share icon inline',
      // per-track budget: fields dead feelings uses fit on
      // mobile (XY fx); DEL unused in this pattern, hidden
      mob && mob.fieldsMode === 'auto' && mob.instVisible &&
      !mob.fields.del && mob.delHidden && mob.fields.fx &&
      mob.noteVisible && mob.transportTop &&
      mob.bandBottomGap <= 2 && !mob.overflow && mob.shareVisible &&
      mob.shareW <= 48 && mob.shareH >= 44 && mob.shareLabel === 'Share song' &&
      mob.shareSameRow && mob.shareText === '',
      JSON.stringify(mob));

    // adaptive fit pure cases + 4ch mobile spread + manual/resize
    const fit = await evalJs(`(() => {
      const c = window.TrackistPlayer.computeAutoFields;
      const f = (width, trackCount) => c({ width, trackCount,
        lineWidth: width <= 700 ? 30 : 36 }).fields;
      return { m4: f(390, 4), m6: f(390, 6), m32: f(390, 32),
        d32: f(1920, 32), d64: f(1920, 64), d6: f(1920, 6) };
    })()`);
    check('adaptive fit: 4ch mobile extra fields, many tracks drop to notes-first',
      fit && fit.m4.inst && fit.m4.vol && fit.m4.fx && !fit.m4.pan && !fit.m4.del &&
      fit.m6.inst && fit.m6.vol && !fit.m6.fx &&
      !fit.m32.inst && !fit.m32.vol && !fit.m32.fx &&
      fit.d32.inst && fit.d32.vol && !fit.d32.fx &&
      !fit.d64.inst && Object.values(fit.d6).every(Boolean),
      JSON.stringify(fit));
    await evalJs(`localStorage.removeItem('trackistPlayerFields'); localStorage.removeItem('trackistPlayerFieldsV2')`);
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player/mod-0` });
    await sleep(7000);
    const spread = await evalJs(`(async () => {
      const r = (el) => el.getBoundingClientRect();
      const headers = [...document.querySelectorAll('.track-header[data-track-type="SequencerTrack"]')];
      const scroll = document.querySelector('.pattern-grid-scroll');
      const out = { tracks: headers.length,
        fields: window.TrackistPlayer.getPlayerFields(),
        widths: headers.map((h) => Math.round(r(h).width)),
        headerRight: Math.round(r(headers[headers.length - 1]).right),
        noHScroll: scroll.scrollWidth <= scroll.clientWidth + 26,
        overflow: document.documentElement.scrollWidth > innerWidth };
      // manual override: FX is eligible in auto now (XY
      // width + per-track content cost); toggling it off
      // manually must persist across resize until AUTO
      document.querySelector('.player-field-btn[data-field="fx"]').click();
      await new Promise(r2 => setTimeout(r2, 200));
      out.manualFx = window.TrackistPlayer.getPlayerFieldsManual().fx;
      out.manualFxShown = window.TrackistPlayer.getPlayerFields().fx;
      out.manualMode = window.TrackistPlayer.getPlayerFieldsMode();
      return out;
    })()`);
    await send('Emulation.setDeviceMetricsOverride',
      { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
    await sleep(600);
    const afterResize = await evalJs(`(async () => {
      const out = { mode: window.TrackistPlayer.getPlayerFieldsMode(),
        fx: window.TrackistPlayer.getPlayerFields().fx };
      document.getElementById('btn-player-fields-auto').click();
      await new Promise(r2 => setTimeout(r2, 200));
      out.autoMode = window.TrackistPlayer.getPlayerFieldsMode();
      out.autoFields = window.TrackistPlayer.getPlayerFields();
      out.prefCleared = localStorage.getItem('trackistPlayerFieldsV2') === null;
      return out;
    })()`);
    // resize recompute in auto: back to phone width, fields drop
    await send('Emulation.setDeviceMetricsOverride',
      { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(600);
    const shrunk = await evalJs(`window.TrackistPlayer.getPlayerFields()`);
    // monday pattern 0 uses INS/FX (no VOL/PAN/DEL content):
    // per-track gating reads the unused fields off
    check('adaptive spread: 4ch mobile fills width, manual persists, AUTO + resize refit',
      spread && spread.tracks === 4 && spread.fields.inst &&
      spread.fields.fx && !spread.fields.vol &&
      spread.noHScroll && !spread.overflow &&
      spread.widths.every((w) => Math.abs(w - spread.widths[0]) <= 1) &&
      spread.headerRight > 330 &&
      !spread.manualFx && !spread.manualFxShown &&
      spread.manualMode === 'manual' &&
      afterResize && afterResize.mode === 'manual' && !afterResize.fx &&
      afterResize.autoMode === 'auto' && afterResize.prefCleared &&
      afterResize.autoFields.inst && afterResize.autoFields.fx &&
      shrunk && shrunk.inst && shrunk.fx && !shrunk.vol,
      JSON.stringify({ spread, afterResize, shrunk }));

    // regression (oz phone, Dec 11): saved all-fields must not
    // make one track eat the screen. legacy pre-adaptive set
    // migrates to AUTO; versioned manual all-on drops fields
    // for fit, desired state retained + marked.
    await evalJs(`localStorage.removeItem('trackistPlayerFieldsV2');
      localStorage.setItem('trackistPlayerFields',
        JSON.stringify({inst:true,vol:true,fx:true,pan:true,del:true}))`);
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player` });
    await sleep(7000);
    const legacy = await evalJs(`(() => {
      const hs = [...document.querySelectorAll(
        '.track-header[data-track-type="SequencerTrack"]')];
      return { mode: window.TrackistPlayer.getPlayerFieldsMode(),
        legacyGone: localStorage.getItem('trackistPlayerFields') === null,
        fields: window.TrackistPlayer.getPlayerFields(),
        widths: hs.map((h) => Math.round(h.getBoundingClientRect().width)),
        lastRight: Math.round(hs[hs.length - 1].getBoundingClientRect().right) };
    })()`);
    check('regression: legacy saved all-fields migrates to auto, tracks spread phone',
      legacy && legacy.mode === 'auto' && legacy.legacyGone &&
      legacy.widths.length === 4 &&
      legacy.widths.every((w) => w <= 195) &&
      legacy.lastRight <= 392,
      JSON.stringify(legacy));
    await evalJs(`localStorage.setItem('trackistPlayerFieldsV2',
      JSON.stringify({v:2,fields:{inst:true,vol:true,fx:true,pan:true,del:true}}))`);
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player` });
    await sleep(7000);
    const manualAll = await evalJs(`(() => {
      const hs = [...document.querySelectorAll(
        '.track-header[data-track-type="SequencerTrack"]')];
      const fxBtn = document.querySelector('.player-field-btn[data-field="fx"]');
      return { mode: window.TrackistPlayer.getPlayerFieldsMode(),
        fields: window.TrackistPlayer.getPlayerFields(),
        manual: window.TrackistPlayer.getPlayerFieldsManual(),
        dropped: window.TrackistPlayer.getPlayerFieldsDropped(),
        fxMarked: fxBtn.classList.contains('dropped-for-fit') &&
          fxBtn.getAttribute('aria-pressed') === 'true',
        widths: hs.map((h) => Math.round(h.getBoundingClientRect().width)),
        lastRight: Math.round(hs[hs.length - 1].getBoundingClientRect().right) };
    })()`);
    check('regression: manual all-fields phone drops for fit, desired retained',
      manualAll && manualAll.mode === 'manual' &&
      manualAll.manual.fx &&
      (manualAll.fields.fx || (manualAll.dropped.includes('fx') &&
        manualAll.fxMarked)) &&
      manualAll.widths.every((w) => w <= 195) &&
      manualAll.lastRight <= 392,
      JSON.stringify(manualAll));
    await evalJs(`localStorage.removeItem('trackistPlayerFieldsV2')`);

    // cold-boot player landing (oz, Dec 11): no song id and
    // no meaningful restored song -> drawer open on DEMO;
    // selecting closes + updates url; song link boots closed;
    // mid-session toggle no force; reopening with the picked
    // song restored from autosave stays closed (oz ~17:52).
    // reset to the empty default first: earlier sections left
    // a real song in autosave, which now correctly suppresses
    // the drawer, and the empty default autosaves itself.
    await evalJs(`localStorage.removeItem('trackistPlayerMixerScroll');
      localStorage.removeItem('trackistPlayerShowEmpty');
      window.trackerApp.initDefaultSong()`);
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player` });
    await sleep(7000);
    const bootDemo = await evalJs(`(() => ({
      drawerOpen: document.getElementById('side-menu')
        .classList.contains('open'),
      demoActive: document.querySelector('.vfs-pill[data-fmt="DEMO"]')
        .classList.contains('active'),
      demoNodes: document.querySelectorAll('.vfs-demo-node').length,
      deadFeelings: document.getElementById('vfs-tree-container')
        .textContent.toLowerCase().includes('dead feelings'),
      pure: [window.TrackistPlayer.bootOpensDemoDrawer(
          new URL('http://x/player'), 'player', null),
        window.TrackistPlayer.bootOpensDemoDrawer(
          new URL('http://x/player?song=xm-138'), 'player', null),
        window.TrackistPlayer.bootOpensDemoDrawer(
          new URL('http://x/player/xm-138'), 'player', null),
        window.TrackistPlayer.bootOpensDemoDrawer(
          new URL('http://x/'), 'tracker', null),
        // restored meaningful song (autosave) suppresses drawer
        window.TrackistPlayer.bootOpensDemoDrawer(
          new URL('http://x/player'), 'player',
          { global: { songName: 'dead feelings', artist: 'Carter' },
            tracks: [], patterns: [], sequence: [], instruments: [] }),
        // untitled but with pattern content counts as loaded
        window.TrackistPlayer.bootOpensDemoDrawer(
          new URL('http://x/player'), 'player',
          { global: { songName: 'Untitled Song', artist: 'Artist' },
            tracks: [{ type: 'SequencerTrack' }],
            patterns: [{ tracks: [{ lines: { 0: {
              noteColumns: [{ note: 'C-4', instrument: '00' }],
              effectColumns: [] } } }] }],
            sequence: [0], instruments: [{}] }),
        // empty default (autosaved clean module) still opens
        window.TrackistPlayer.bootOpensDemoDrawer(
          new URL('http://x/player'), 'player',
          window.trackerApp.song)],
      restoredTitle: window.trackerApp.song.global.songName,
    }))()`);
    check('player boot: no-song opens drawer on DEMO list',
      bootDemo && bootDemo.drawerOpen && bootDemo.demoActive &&
      bootDemo.demoNodes === 6 && bootDemo.deadFeelings &&
      JSON.stringify(bootDemo.pure) ===
        '[true,false,false,false,false,false,true]',
      JSON.stringify(bootDemo));
    await evalJs(`document.querySelector('.vfs-demo-node').click()`);
    await sleep(5000);
    const picked = await evalJs(`(async () => {
      const out = { drawerOpen: document.getElementById('side-menu')
          .classList.contains('open'),
        url: location.pathname + location.search,
        title: document.getElementById('player-song-title').textContent };
      // mid-session toggle tracker -> player must not force drawer
      document.getElementById('btn-menu').click();
      await new Promise(r => setTimeout(r, 300));
      document.getElementById('btn-mode-toggle').click();
      await new Promise(r => setTimeout(r, 300));
      document.getElementById('btn-mode-toggle').click();
      await new Promise(r => setTimeout(r, 300));
      out.afterToggleDrawerOpen = document.getElementById('side-menu')
        .classList.contains('open');
      out.mode = document.documentElement.dataset.mode;
      return out;
    })()`);
    check('player boot: demo pick closes drawer + url, toggle does not force',
      picked && !picked.drawerOpen &&
      picked.url === '/player/AUJwv9Mo' &&
      /dead feelings/i.test(picked.title) &&
      !picked.afterToggleDrawerOpen && picked.mode === 'player',
      JSON.stringify(picked));
    // reopen /player with dead feelings still loaded (autosave
    // restore, no song id in url): drawer must stay closed
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player` });
    await sleep(7000);
    const reopened = await evalJs(`(() => ({
      drawerOpen: document.getElementById('side-menu')
        .classList.contains('open'),
      url: location.pathname + location.search,
      title: document.getElementById('player-song-title').textContent,
      meaningful: window.TrackistPlayer.hasMeaningfulSong(
        window.trackerApp.song),
    }))()`);
    check('player boot: reopen with restored song keeps drawer closed',
      reopened && !reopened.drawerOpen &&
      // share identity survives autosave: url canonicalizes
      // back to the permanent id on reopen (oz ~18:19)
      reopened.url === '/player/AUJwv9Mo' &&
      /dead feelings/i.test(reopened.title) && reopened.meaningful,
      JSON.stringify(reopened));
    // share after reopen + edited-locally notice + legacy
    // autosave (identity stripped, oz's pre-fix record) recovery
    const shareRestored = await evalJs(`(async () => {
      const out = {};
      let copied = null;
      let payload = null;
      Object.defineProperty(navigator, 'share', {
        value: async (data) => { payload = data; },
        configurable: true });
      out.shareOk = await window.TrackistPlayer.shareSong();
      out.payload = payload;
      Object.defineProperty(navigator, 'share',
        { value: undefined, configurable: true });
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async (t) => { copied = t; } },
        configurable: true });
      out.ok = await window.TrackistPlayer.shareSong();
      out.copied = copied;
      out.id = window.TrackistPlayer.getQueueState().currentSongId;
      out.docTitle = document.title;
      out.fmtPlayer = window.TrackistPlayer.formatDocumentTitle(
        { songName: 'Dead Feelings', artist: 'Carter' }, 'player');
      out.fmtEditor = window.TrackistPlayer.formatDocumentTitle(
        { songName: 'Dead Feelings', artist: 'Carter' }, 'tracker');
      out.fmtGeneric = window.TrackistPlayer.formatDocumentTitle(null, 'player');
      out.fmtGenericEditor = window.TrackistPlayer.formatDocumentTitle(
        { songName: 'Untitled Song' }, 'tracker');
      out.identity = await new Promise((resolve) => {
        const req = indexedDB.open('TrackerAutosaveDB', 1);
        req.onsuccess = () => {
          const get = req.result.transaction('autosave', 'readonly')
            .objectStore('autosave').get('active_module');
          get.onsuccess = () => resolve(get.result &&
            get.result.identity);
          get.onerror = () => resolve(null);
        };
        req.onerror = () => resolve(null);
      });
      // edit locally: identity retained, modified flagged
      window.trackerApp.triggerAutosave();
      out.modified = window.trackerApp.currentLibraryModified;
      return out;
    })()`);
    check('share identity: restored dead feelings shares permanent url, autosave carries id',
      shareRestored && shareRestored.ok &&
      shareRestored.id === 'xm-138' &&
      /\/player\/AUJwv9Mo$/.test(shareRestored.copied || '') &&
      shareRestored.identity &&
      shareRestored.identity.id === 'xm-138' &&
      shareRestored.modified === true &&
      shareRestored.shareOk &&
      /\/player\/AUJwv9Mo$/.test(
        (shareRestored.payload || {}).url || '') &&
      ((shareRestored.payload || {}).text || '')
        .includes(shareRestored.payload.url) &&
      /dead feelings/i.test(shareRestored.payload.text) &&
      shareRestored.copied === shareRestored.payload.url &&
      !shareRestored.copied.includes('?') &&
      new URL(shareRestored.payload.url).pathname === '/player/AUJwv9Mo' &&
      shareRestored.docTitle === 'dead feelings — carter · trackist player' &&
      shareRestored.fmtPlayer === 'dead feelings — carter · trackist player' &&
      shareRestored.fmtEditor === 'dead feelings — carter · trackist editor' &&
      shareRestored.fmtGeneric === 'trackist player' &&
      shareRestored.fmtGenericEditor === 'trackist',
      JSON.stringify(shareRestored));
    await sleep(4000); // modified autosave lands
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player` });
    await sleep(7000);
    const shareModified = await evalJs(`(async () => {
      let copied = null;
      Object.defineProperty(navigator, 'share',
        { value: undefined, configurable: true });
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async (t) => { copied = t; } },
        configurable: true });
      const ok = await window.TrackistPlayer.shareSong();
      return { ok, copied,
        url: location.pathname + location.search,
        drawerOpen: document.getElementById('side-menu')
          .classList.contains('open'),
        modified: window.trackerApp.currentLibraryModified,
        notice: document.getElementById('song-link-notice').textContent };
    })()`);
    check('share identity: edited library song keeps id, notice links original',
      shareModified && shareModified.ok &&
      shareModified.url === '/player/AUJwv9Mo' &&
      !shareModified.drawerOpen && shareModified.modified &&
      /original library song/.test(shareModified.notice) &&
      /\/player\/AUJwv9Mo$/.test(shareModified.copied || ''),
      JSON.stringify(shareModified));
    // legacy record: strip identity like a pre-fix autosave,
    // reopen -- exact unique match recovers xm-138
    await evalJs(`new Promise((resolve) => {
      const req = indexedDB.open('TrackerAutosaveDB', 1);
      req.onsuccess = () => {
        const store = req.result.transaction('autosave', 'readwrite')
          .objectStore('autosave');
        const get = store.get('active_module');
        get.onsuccess = () => {
          const rec = get.result; delete rec.identity;
          const put = store.put(rec, 'active_module');
          put.onsuccess = () => resolve(true);
          put.onerror = () => resolve(false);
        };
        get.onerror = () => resolve(false);
      };
      req.onerror = () => resolve(false);
    })`);
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player` });
    await sleep(8000);
    const shareLegacy = await evalJs(`(() => ({
      url: location.pathname + location.search,
      id: window.TrackistPlayer.getQueueState().currentSongId,
      drawerOpen: document.getElementById('side-menu')
        .classList.contains('open'),
      title: document.getElementById('player-song-title').textContent,
    }))()`);
    check('share identity: legacy autosave without id recovers dead feelings',
      shareLegacy && shareLegacy.url === '/player/AUJwv9Mo' &&
      shareLegacy.id === 'xm-138' && !shareLegacy.drawerOpen &&
      /dead feelings/i.test(shareLegacy.title),
      JSON.stringify(shareLegacy));

    // share variant picker (oz ~19:34): tap share opens
    // short/slug/semantic rows, tap copies + remembers,
    // system share uses preferred, editor paths root-level
    const shareVariants = await evalJs(`(async () => {
      const out = {};
      let copied = null; let payload = null;
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async (t) => { copied = t; } },
        configurable: true });
      Object.defineProperty(navigator, 'share', {
        value: async (data) => { payload = data; },
        configurable: true });
      localStorage.removeItem('trackistShareVariant');
      window.TrackistPlayer.setShareVariantPref('short');
      document.querySelector('.player-share-btn').click();
      await new Promise(r => setTimeout(r, 200));
      const sheet = document.getElementById('share-sheet');
      out.open = !sheet.hidden;
      out.rows = [...document.querySelectorAll('.share-sheet-option')]
        .map(r => r.dataset.variant + ':' +
          r.querySelector('.share-sheet-option-url').textContent);
      out.preferredFirst = document.querySelector(
        '.share-sheet-option.preferred')?.dataset.variant;
      document.querySelector('[data-variant="slug"]').click();
      await new Promise(r => setTimeout(r, 300));
      out.slugCopied = copied;
      out.closedAfterCopy = sheet.hidden;
      out.prefAfterSlug = localStorage.getItem('trackistShareVariant');
      document.querySelector('.player-share-btn').click();
      await new Promise(r => setTimeout(r, 200));
      out.preferredSlug = document.querySelector(
        '.share-sheet-option.preferred')?.dataset.variant;
      out.systemLabel = document.getElementById(
        'share-sheet-system').textContent;
      document.querySelector('[data-variant="semantic"]').click();
      await new Promise(r => setTimeout(r, 300));
      out.semanticCopied = copied;
      document.querySelector('.player-share-btn').click();
      await new Promise(r => setTimeout(r, 200));
      document.getElementById('share-sheet-system').click();
      await new Promise(r => setTimeout(r, 300));
      out.systemPayload = payload;
      out.editorPaths = window.TrackistPlayer
        .shareUrlVariants('xm-138', 'tracker').map(v => v.path);
      out.playerPaths = window.TrackistPlayer
        .shareUrlVariants('xm-138', 'player').map(v => v.path);
      // reset preference so later checks see canonical short
      window.TrackistPlayer.setShareVariantPref('short');
      return out;
    })()`);
    check('share variants: picker copies slug/semantic, preferred persists, system uses it',
      shareVariants && shareVariants.open &&
      shareVariants.rows.join('|') ===
        'short:/player/AUJwv9Mo|slug:/player/carter-dead-feelings|semantic:/player/xm-138' &&
      shareVariants.preferredFirst === 'short' &&
      /\/player\/carter-dead-feelings$/.test(shareVariants.slugCopied || '') &&
      shareVariants.closedAfterCopy &&
      shareVariants.prefAfterSlug === 'slug' &&
      shareVariants.preferredSlug === 'slug' &&
      /SLUG/.test(shareVariants.systemLabel) &&
      /\/player\/xm-138$/.test(shareVariants.semanticCopied || '') &&
      /\/player\/xm-138$/.test(
        (shareVariants.systemPayload || {}).url || '') &&
      (shareVariants.systemPayload || {}).text
        .includes(shareVariants.systemPayload.url) &&
      shareVariants.editorPaths.join('|') ===
        '/AUJwv9Mo|/carter-dead-feelings|/xm-138' &&
      shareVariants.playerPaths.join('|') ===
        '/player/AUJwv9Mo|/player/carter-dead-feelings|/player/xm-138',
      JSON.stringify(shareVariants));

    // mixer scroll option + empty tracks, 32ch song link
    // (drawer must boot closed on a song link)
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player/xm-278` });
    await sleep(8000);
    const mixer = await evalJs(`(async () => {
      const r = (el) => el.getBoundingClientRect();
      const m = document.getElementById('player-mixer');
      const band = document.getElementById('player-bottom-band');
      const out = { drawerOpen: document.getElementById('side-menu')
          .classList.contains('open'),
        strips: m.children.length,
        dir: window.TrackistPlayer.getMixerScroll(),
        rowsH: new Set([...m.children].filter(c => getComputedStyle(c).display !== 'none').map(c => c.offsetTop)).size,
        scrollsX: m.scrollWidth > m.clientWidth,
        btnH: Math.round(r(document.getElementById(
          'btn-mixer-scroll-toggle')).height),
        btnLabel: document.getElementById('btn-mixer-scroll-toggle').textContent,
        btnInFields: !!document.querySelector(
          '.player-field-toggles #btn-mixer-scroll-toggle'),
        vizW: Math.round(r(document.getElementById('player-viz')).width),
        bandW: Math.round(r(band).width) };
      document.getElementById('btn-mixer-scroll-toggle').click();
      await new Promise(r2 => setTimeout(r2, 300));
      out.dirV = window.TrackistPlayer.getMixerScroll();
      out.btnLabelV = document.getElementById('btn-mixer-scroll-toggle').textContent;
      out.prefV = localStorage.getItem('trackistPlayerMixerScroll');
      out.rowsV = new Set([...m.children]
        .filter(c => getComputedStyle(c).display !== 'none')
        .map(c => c.offsetTop)).size;
      out.overflowY = getComputedStyle(m).overflowY;
      out.scrollsY = m.scrollHeight > m.clientHeight;
      out.mixerH = Math.round(r(m).height);
      out.bandBottom = Math.round(r(band).bottom);
      out.vizVisible = r(document.getElementById('player-viz')).width > 50;
      out.pageOverflow = document.documentElement.scrollWidth > innerWidth;
      const mute = m.querySelector('.player-mute-btn');
      mute.click();
      out.mutePressed = mute.getAttribute('aria-pressed');
      mute.click();
      document.getElementById('btn-mixer-scroll-toggle').click();
      await new Promise(r2 => setTimeout(r2, 300));
      out.dirBack = window.TrackistPlayer.getMixerScroll();
      out.rowsBack = new Set([...m.children]
        .filter(c => getComputedStyle(c).display !== 'none')
        .map(c => c.offsetTop)).size;
      return out;
    })()`);
    check('mixer scroll: ONE toggle in fields row, SIDE/WRAP, viz full width, persisted',
      mixer && !mixer.drawerOpen && mixer.strips >= 16 &&
      mixer.dir === 'horizontal' && mixer.rowsH === 1 && mixer.scrollsX &&
      mixer.btnInFields && /SIDE/.test(mixer.btnLabel) &&
      /WRAP/.test(mixer.btnLabelV) && mixer.vizW >= mixer.bandW - 24 &&
      mixer.btnH >= 36 && mixer.dirV === 'vertical' &&
      mixer.prefV === 'vertical' && mixer.rowsV > 1 &&
      mixer.overflowY === 'auto' && mixer.scrollsY &&
      mixer.mixerH <= 270 && mixer.bandBottom <= 846 &&
      mixer.vizVisible && !mixer.pageOverflow &&
      mixer.mutePressed === 'true' &&
      mixer.dirBack === 'horizontal' && mixer.rowsBack === 1,
      JSON.stringify(mixer));

    const empty = await evalJs(`(async () => {
      const a = window.trackerApp;
      const P = window.TrackistPlayer;
      const out = {};
      // pure compute: note / fx-value-only / empty / master
      const line = (nc, ec) => ({ noteColumns: [nc], effectColumns: [ec] });
      const blank = line({note:'---',instrument:'..',volume:'..',
        panning:'..',delay:'..'}, {number:'00',value:'0000'});
      const fake = { tracks: [{type:'SequencerTrack'},
          {type:'SequencerTrack'}, {type:'SequencerTrack'},
          {type:'MasterTrack'}],
        patterns: [{ tracks: [
          {lines:[blank, line({note:'C-4',instrument:'00',volume:'..',
            panning:'..',delay:'..'}, {number:'00',value:'00'})]},
          {lines:[blank, blank]},
          {lines:[line({note:'---',instrument:'..',volume:'..',
            panning:'..',delay:'..'}, {number:'00',value:'04'})]},
          {lines:[blank]} ] }] };
      out.pure = P.computeEmptyTracks(fake, 0);
      // DOM: clear track 0 of the current pattern in memory
      const pat = a.song.patterns[a.currentPatIdx];
      const saved = pat.tracks[0].lines;
      pat.tracks[0].lines = { 0: {
        noteColumns: [{note:'---',instrument:'..',volume:'..',
          panning:'..',delay:'..'}],
        effectColumns: [{number:'00',value:'00'}] } };
      a.renderPattern();
      P.applyEmptyTracks();
      await new Promise(r => setTimeout(r, 300));
      const head0 = document.querySelector(
        '.track-header[data-track-index="0"]');
      const strip0 = document.querySelector(
        '.player-chan[data-track-index="0"]');
      out.headHidden = getComputedStyle(head0).display === 'none';
      out.stripHidden = getComputedStyle(strip0).display === 'none';
      out.emptyCount = document.documentElement.dataset.playerEmptyTracks;
      out.visibleCount =
        document.documentElement.dataset.playerVisibleTracks;
      out.showEmpty = P.getShowEmptyTracks();
      document.getElementById('btn-player-show-empty').click();
      await new Promise(r => setTimeout(r, 200));
      out.shownAfterToggle = getComputedStyle(head0).display !== 'none' &&
        getComputedStyle(strip0).display !== 'none';
      out.pref = localStorage.getItem('trackistPlayerShowEmpty');
      document.getElementById('btn-player-show-empty').click();
      await new Promise(r => setTimeout(r, 200));
      // pattern change: restore lines, track 0 visible again
      pat.tracks[0].lines = saved;
      a.renderPattern();
      P.applyEmptyTracks();
      await new Promise(r => setTimeout(r, 300));
      out.visibleAfterRestore = getComputedStyle(document.querySelector(
        '.track-header[data-track-index="0"]')).display !== 'none';
      return out;
    })()`);
    check('empty tracks: hidden pattern+mixer, EMPTY toggle persists, restore shows',
      empty && JSON.stringify(empty.pure.empty) === '[1]' &&
      JSON.stringify(empty.pure.visible) === '[0,2]' &&
      empty.headHidden && empty.stripHidden &&
      Number(empty.emptyCount) >= 1 && empty.showEmpty === false &&
      empty.shownAfterToggle && empty.pref === 'true' &&
      empty.visibleAfterRestore,
      JSON.stringify(empty));

    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player/demo-xrns` });
    await sleep(8000);
    const columns = await evalJs(`(async () => {
      const P = window.TrackistPlayer;
      const out = {};
      const blankNc = {note:'---',instrument:'..',volume:'..',
        panning:'..',delay:'..'};
      const noteNc = {...blankNc, note:'C-4', instrument:'00'};
      const blankEc = {number:'00', value:'0000'};
      // demo.xrns shape: 1 track, 12 note cols, content in
      // col 0 only, fx all zero; second track fx-only content
      const fake = { tracks: [
          {type:'SequencerTrack', visibleNoteColumns:12,
           visibleEffectColumns:1},
          {type:'SequencerTrack', visibleNoteColumns:2,
           visibleEffectColumns:2}],
        patterns: [{ tracks: [
          {lines:[{noteColumns:[noteNc,...Array(11).fill(blankNc)],
            effectColumns:[blankEc]},
           {noteColumns:Array(12).fill(blankNc),
            effectColumns:[blankEc]}]},
          {lines:[{noteColumns:[blankNc,blankNc],
            effectColumns:[blankEc,{number:'04',value:'44'}]}]} ] }] };
      const pure = P.computeEmptyColumns(fake, 0);
      out.pureNote = pure.tracks[0].visibleNote;
      out.pureFx = pure.tracks[0].visibleFx;
      out.pureFxOnly = pure.tracks[1].visibleFx;
      out.pureEmpty = pure.emptyColumns;
      // DOM on demo.xrns: 7 visible note columns declared
      // (NumberOfVisibleNoteColumns is authoritative; the
      // file carries 12 NoteColumnState entries), empty ones
      // hidden, EMPTY restores, restore re-hides
      out.emptyCols = Number(
        document.documentElement.dataset.playerEmptyColumns);
      const shownCols = () => {
        const cell = [...document.querySelectorAll('.track-cell')]
          .find(c => getComputedStyle(c).display !== 'none');
        if (!cell) return {shown:-1,total:-1};
        const cols = [...cell.querySelectorAll('.note-col')];
        return { shown: cols.filter(c =>
          getComputedStyle(c).display !== 'none').length,
          total: cols.length };
      };
      out.dom = shownCols();
      out.fxShown = [...document.querySelectorAll(
        '.track-cell .effect-col')]
        .filter(c => getComputedStyle(c).display !== 'none').length;
      out.title = document.getElementById('player-song-title').textContent;
      document.getElementById('btn-player-show-empty').click();
      await new Promise(r => setTimeout(r, 250));
      out.domEmptyOn = shownCols();
      document.getElementById('btn-player-show-empty').click();
      await new Promise(r => setTimeout(r, 250));
      out.domRestored = shownCols();
      out.autoTitle = document.getElementById(
        'btn-player-fields-auto').title;
      return out;
    })()`);
    check('columns: empty note/fx columns hidden, content shown, EMPTY restores',
      columns && JSON.stringify(columns.pureNote) === '[0]' &&
      JSON.stringify(columns.pureFx) === '[]' &&
      JSON.stringify(columns.pureFxOnly) === '[1]' &&
      columns.pureEmpty === 15 && columns.emptyCols >= 7 &&
      columns.dom.total === 7 && columns.fxShown === 0 &&
      columns.dom.shown >= 1 && columns.dom.shown < columns.dom.total &&
      columns.domEmptyOn.shown === columns.domEmptyOn.total &&
      columns.domRestored.shown === columns.dom.shown &&
      /intelligent automatic/.test(columns.autoTitle),
      JSON.stringify(columns));

    // per-track field intelligence + XY default (oz, Dec 11,
    // watching dead feelings): FX shown only on tracks that
    // use it in the pattern; player FX values XY by default
    await evalJs(`localStorage.removeItem('trackistPlayerFieldsV2');
      localStorage.removeItem('trackistPlayerShowEmpty');
      localStorage.removeItem('trackistPlayerFxDigits')`);
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player/xm-138` });
    await sleep(7000);
    const trackFields = await evalJs(`(async () => {
      const P = window.TrackistPlayer;
      const out = {};
      const nc = (over) => ({note:'C-4',instrument:'..',volume:'..',
        panning:'..',delay:'..',...over});
      const fake = { tracks: Array.from({length:3},
          () => ({type:'SequencerTrack'})),
        patterns: [{ tracks: [
          {lines:[{noteColumns:[nc({instrument:'00',volume:'00',
              panning:'00',delay:'00'})],
            effectColumns:[{number:'00',value:'0000'}]}]},
          {lines:[{noteColumns:[nc({delay:'20'})],
            effectColumns:[{number:'04',value:'0044'}]}]},
          {lines:[{noteColumns:[nc({})],
            effectColumns:[{number:'00',value:'00'}]}]} ] }] };
      out.pureContent = P.computeTrackFields(fake, 0).tracks;
      // budget: FX on 1 of 6 tracks fits phone after INS/VOL;
      // FX on all 6 does not (cost only where shown)
      const mk = (fxTracks) => Array.from({length:6}, (_, i) => ({
        noteCols:1, fxCols:1,
        content:{inst:true,vol:true,pan:false,del:false,
          fx:i < fxTracks} }));
      out.fitOneFx = P.computeFieldFit({width:390, lineWidth:30,
        fxDigits:2, tracks:mk(1)}).fields;
      out.fitAllFx = P.computeFieldFit({width:390, lineWidth:30,
        fxDigits:2, tracks:mk(6)}).fields;
      out.fitXxyy = P.computeFieldFit({width:390, lineWidth:30,
        fxDigits:4, tracks:mk(1)}).fields;
      // DOM dead feelings: XY default, per-track FX gating
      out.digits = P.getPlayerFxDigits();
      out.btnLabel = document.getElementById(
        'btn-player-fx-digits').textContent;
      // XY/XXYY lives in the drawer sidebar PLAYER section,
      // not the fields row (oz, Dec 11)
      out.fxBtnInDrawer = !!document.getElementById(
        'btn-player-fx-digits').closest('#menu-mode-section') &&
        !document.getElementById('btn-player-fx-digits')
          .closest('.player-field-toggles');
      out.dataset = document.documentElement.dataset.playerFxDigits;
      out.editorDigits = window.trackerApp.fxDigitsMode;
      const visFxTokens = () => [...document.querySelectorAll(
        '.cell-token.fxVal')].filter(t =>
        getComputedStyle(t).display !== 'none' &&
        t.closest('.track-cell') &&
        getComputedStyle(t.closest('.track-cell')).display !== 'none');
      out.fxTokenLens = [...new Set(visFxTokens()
        .map(t => t.textContent.length))];
      out.content = P.getTrackFieldContent();
      out.shown = P.getTrackFields();
      out.fields = P.getPlayerFields();
      out.fxGateConsistent = [...document.querySelectorAll(
        '.track-header[data-track-index]')].every(h => {
          const i = h.dataset.trackIndex;
          if (getComputedStyle(h).display === 'none') return true;
          const labels = h.querySelector('.fx-labels');
          const labelsShown = labels &&
            getComputedStyle(labels).display !== 'none';
          const want = !!(out.fields.fx && out.content[i] &&
            out.content[i].fx);
          return labelsShown === want;
        });
      out.someFxShown = Object.values(out.shown)
        .some(f => f.fx);
      // toggle XXYY: label, pref, token length, editor untouched
      document.getElementById('btn-player-fx-digits').click();
      await new Promise(r => setTimeout(r, 300));
      out.xxyy = { digits: P.getPlayerFxDigits(),
        label: document.getElementById('btn-player-fx-digits')
          .textContent,
        pref: localStorage.getItem('trackistPlayerFxDigits'),
        lens: [...new Set(visFxTokens()
          .map(t => t.textContent.length))],
        editorDigits: window.trackerApp.fxDigitsMode };
      document.getElementById('btn-player-fx-digits').click();
      await new Promise(r => setTimeout(r, 300));
      out.backXy = { digits: P.getPlayerFxDigits(),
        pref: localStorage.getItem('trackistPlayerFxDigits'),
        lens: [...new Set(visFxTokens()
          .map(t => t.textContent.length))] };
      // manual eligibility + EMPTY: PAN on manually (other
      // fields off so it fits) is gated by content (unused
      // here) until EMPTY shows everything
      P.setPlayerField('pan', true);
      P.setPlayerField('inst', false);
      P.setPlayerField('vol', false);
      P.setPlayerField('fx', false);
      await new Promise(r => setTimeout(r, 200));
      const panShown = () => [...document.querySelectorAll(
        '.cell-token.pan')].some(t =>
        getComputedStyle(t).display !== 'none' &&
        getComputedStyle(t.closest('.track-cell')).display !== 'none');
      out.manualPanGated = !panShown();
      document.getElementById('btn-player-show-empty').click();
      await new Promise(r => setTimeout(r, 200));
      out.emptyPanShown = panShown();
      document.getElementById('btn-player-show-empty').click();
      P.setPlayerFieldsAuto();
      localStorage.removeItem('trackistPlayerFxDigits');
      return out;
    })()`);
    check('per-track fields: FX gated by track content, XY default + XXYY toggle persisted',
      trackFields &&
      trackFields.pureContent[0].inst && trackFields.pureContent[0].vol &&
      trackFields.pureContent[0].pan && !trackFields.pureContent[0].del &&
      !trackFields.pureContent[0].fx &&
      trackFields.pureContent[1].del && trackFields.pureContent[1].fx &&
      !Object.values(trackFields.pureContent[2]).some(Boolean) &&
      trackFields.fitOneFx.fx && !trackFields.fitAllFx.fx &&
      !trackFields.fitXxyy.fx &&
      trackFields.digits === 2 && trackFields.btnLabel === 'XY' &&
      trackFields.fxBtnInDrawer &&
      trackFields.dataset === '2' && trackFields.editorDigits === 4 &&
      JSON.stringify(trackFields.fxTokenLens) === '[2]' &&
      trackFields.fxGateConsistent && trackFields.someFxShown &&
      trackFields.xxyy.digits === 4 && trackFields.xxyy.label === 'XXYY' &&
      trackFields.xxyy.pref === '4' &&
      JSON.stringify(trackFields.xxyy.lens) === '[4]' &&
      trackFields.xxyy.editorDigits === 4 &&
      trackFields.backXy.digits === 2 && trackFields.backXy.pref === '2' &&
      JSON.stringify(trackFields.backXy.lens) === '[2]' &&
      trackFields.manualPanGated && trackFields.emptyPanShown,
      JSON.stringify(trackFields));

    // header/cell alignment (oz screenshot, dead feelings
    // playing): header track segments must sit exactly over
    // the cell track groups, gutter included, subheader
    // labels over their tokens, at rest, while playing,
    // after a pattern change re-renders the cells, and with
    // the body scrolled sideways (header scroll sync).
    const align = await evalJs(`(async () => {
      const wait = (ms) => new Promise(r => setTimeout(r, ms));
      const visible = (n) => n &&
        getComputedStyle(n).display !== 'none';
      const measure = () => {
        const headers = [...document.querySelectorAll(
          '.track-header[data-track-index]')].filter(visible);
        const row = [...document.querySelectorAll('.pattern-row')]
          .find(r2 => r2.querySelector('.track-cell'));
        const cells = row ? [...row.querySelectorAll(
          '.track-cell[data-track-index]')].filter(visible) : [];
        const gutter = row && row.querySelector('.line-number-cell');
        const out = { tracks: [], maxTrackDelta: 0,
          maxLabelDelta: 0, gutterDelta: null,
          headerScroll: parseFloat(getComputedStyle(
            document.getElementById('track-headers'))
            .getPropertyValue('--player-header-scroll')) || 0,
          bodyScroll: document.getElementById('pattern-scroll')
            .scrollLeft };
        if (gutter && headers.length && cells.length) {
          out.gutterDelta = Math.max(
            Math.abs(gutter.getBoundingClientRect().right -
              headers[0].getBoundingClientRect().left),
            Math.abs(gutter.getBoundingClientRect().right -
              cells[0].getBoundingClientRect().left));
        }
        const labelToToken = { 'lbl-note': 'note', 'lbl-inst': 'inst',
          'lbl-vol': 'vol', 'lbl-pan': 'pan', 'lbl-del': 'del',
          'lbl-fx-num': 'fxNum', 'lbl-fx-val': 'fxVal' };
        for (const h of headers) {
          const i = h.dataset.trackIndex;
          const c = cells.find(x => x.dataset.trackIndex === i);
          if (!c) { out.tracks.push({ i, missing: true }); continue; }
          const hr = h.getBoundingClientRect();
          const cr = c.getBoundingClientRect();
          const d = Math.max(Math.abs(hr.left - cr.left),
            Math.abs(hr.right - cr.right),
            Math.abs(hr.width - cr.width));
          out.maxTrackDelta = Math.max(out.maxTrackDelta, d);
          out.tracks.push({ i, hx: Math.round(hr.left),
            hw: Math.round(hr.width), cx: Math.round(cr.left),
            cw: Math.round(cr.width), d: Math.round(d * 10) / 10 });
          for (const lbl of h.querySelectorAll('.col-lbl')) {
            if (!visible(lbl) || !visible(lbl.parentElement)) continue;
            const kind = Object.keys(labelToToken)
              .find(k => lbl.classList.contains(k));
            const colKind = lbl.parentElement.dataset.colKind;
            const colIndex = lbl.parentElement.dataset.colIndex;
            const col = c.querySelector(
              '[data-col-kind="' + colKind + '"]' +
              '[data-col-index="' + colIndex + '"]');
            const tok = col && col.querySelector(
              '.cell-token.' + labelToToken[kind]);
            if (!tok || !visible(tok)) continue;
            const lr = lbl.getBoundingClientRect();
            const tr = tok.getBoundingClientRect();
            out.maxLabelDelta = Math.max(out.maxLabelDelta,
              Math.abs(lr.left - tr.left),
              Math.abs(lr.width - tr.width));
          }
        }
        return out;
      };
      const out = { rest: measure() };
      document.getElementById('btn-play').click();
      await wait(1500);
      out.playing = measure();
      document.getElementById('btn-stop').click();
      await wait(300);
      const a = window.trackerApp;
      a.currentPatIdx = (a.currentPatIdx + 1) % a.song.patterns.length;
      a.renderPattern();
      await wait(500);
      out.nextPattern = measure();
      out.patIdx = a.currentPatIdx;
      // widen past the viewport, scroll body sideways:
      // headers must follow exactly
      document.getElementById('btn-player-show-empty').click();
      await wait(400);
      const scroller = document.getElementById('pattern-scroll');
      scroller.scrollLeft = 60;
      await wait(400);
      out.scrolled = measure();
      scroller.scrollLeft = 0;
      document.getElementById('btn-player-show-empty').click();
      await wait(300);
      return out;
    })()`);
    const alignOk = (m) => m && m.tracks.length >= 3 &&
      m.tracks.every((t) => !t.missing) &&
      m.maxTrackDelta <= 1 && m.maxLabelDelta <= 1 &&
      m.gutterDelta !== null && m.gutterDelta <= 1 &&
      Math.abs(m.headerScroll - m.bodyScroll) <= 1;
    check('alignment: headers exactly over cells, gutter + labels, playing/pattern/scroll',
      align && alignOk(align.rest) && alignOk(align.playing) &&
      alignOk(align.nextPattern) && alignOk(align.scrolled) &&
      align.scrolled.bodyScroll > 0,
      JSON.stringify(align));

    // mixer display modes + visualizer modes (oz ~18:22):
    // dead feelings playing, tap strip display, viz settings
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player/xm-138` });
    await sleep(8000);
    const mixViz = await evalJs(`(async () => {
      const wait = (ms) => new Promise(r => setTimeout(r, ms));
      const P = window.TrackistPlayer;
      const out = {};
      localStorage.removeItem('trackistPlayerMixerDisplay');
      localStorage.removeItem('trackistPlayerVizMode');
      localStorage.removeItem('trackistPlayerVizBands');
      localStorage.removeItem('trackistPlayerToastSeen');
      document.getElementById('btn-play').click();
      await wait(2000);
      const strip = document.querySelector('.player-chan');
      const idx = Number(strip.dataset.trackIndex);
      out.idx = idx;
      out.mode0 = P.getMixerDisplayMode(idx);
      out.dataset0 = strip.dataset.displayMode;
      // pure rolling geometry: left above centre, right below
      const bars = P.rollingStereoBars([1, 0.5], [0.5, 1], 96, 28);
      out.bars = bars.map(b => [b.side, Math.round(b.y),
        Math.round(b.h)]);
      // tap display -> waveform, persisted per track
      strip.querySelector('.player-chan-wave').click();
      await wait(400);
      out.toastMixer1 = document.getElementById('player-toast').textContent;
      out.toastMixer1Hidden = document.getElementById('player-toast').hidden;
      out.mode1 = P.getMixerDisplayMode(idx);
      out.dataset1 = strip.dataset.displayMode;
      out.pref = JSON.parse(localStorage.getItem(
        'trackistPlayerMixerDisplay') || '{}');
      out.otherMode = P.getMixerDisplayMode(idx + 1);
      // mute button does not toggle display
      strip.querySelector('.player-mute-btn').click();
      await wait(200);
      out.modeAfterMute = P.getMixerDisplayMode(idx);
      strip.querySelector('.player-mute-btn').click();
      // stereo levels computed for visible strip
      const st = window.trackerApp.audio
        .getChannelStereoLevels([idx]);
      out.stereo = !!(st[idx] && st[idx].stereo);
      out.stereoOtherNull = st[idx + 1] === null ||
        st[idx + 1] === undefined;
      // tap back to rolling (first time that mode: hint shows)
      strip.querySelector('.player-chan-wave').click();
      await wait(300);
      out.toastMixer2 = document.getElementById('player-toast').textContent;
      out.mode2 = P.getMixerDisplayMode(idx);
      // toast duration: gone after ~1.2s, repeat taps silent
      await wait(1300);
      out.toastHiddenAfter = document.getElementById('player-toast').hidden;
      strip.querySelector('.player-chan-wave').click();
      await wait(200);
      out.toastMixerRepeatHidden =
        document.getElementById('player-toast').hidden;
      out.modeRepeat = P.getMixerDisplayMode(idx);
      strip.querySelector('.player-chan-wave').click();
      await wait(200);
      out.toastMixerRepeat2Hidden =
        document.getElementById('player-toast').hidden;
      out.toastSeen = P.toastSeen();
      out.toastMs = P.toastMs;
      // visualizer: pure band aggregation
      const freq = new Uint8Array(1024);
      freq[10] = 255; freq[500] = 128;
      const bands = P.aggregateBands(freq, 48000, 2048, 24);
      out.bandCount = bands.length;
      out.bandMax = Math.max(...bands);
      out.bandRange = bands.every(v => v >= 0 && v <= 1);
      // settings: spectrogram via select, bands via tap cycle
      const sel = document.getElementById('player-viz-mode');
      sel.value = 'spectrogram';
      sel.dispatchEvent(new Event('change'));
      await wait(1200);
      out.viz1 = P.getVizSettings();
      out.vizPref1 = localStorage.getItem('trackistPlayerVizMode');
      document.getElementById('player-viz').click();
      await wait(600);
      out.viz2 = P.getVizSettings();
      const bandSel = document.getElementById('player-viz-bands');
      bandSel.value = '32';
      bandSel.dispatchEvent(new Event('change'));
      await wait(400);
      out.viz3 = P.getVizSettings();
      out.bandPref = localStorage.getItem('trackistPlayerVizBands');
      document.getElementById('btn-player-viz-peak').click();
      await wait(200);
      out.viz4 = P.getVizSettings();
      document.getElementById('btn-player-viz-peak').click();
      // viz canvas painted in bands mode
      const c = document.getElementById('player-viz');
      const px = c.getContext('2d').getImageData(
        0, 0, c.width, c.height).data;
      let painted = 0;
      for (let i = 3; i < px.length; i += 4) {
        if (px[i] > 0) painted++;
      }
      out.vizPainted = painted;
      // viz tap-cycle hints: first time per mode, then silent.
      // bands was already reached by tap above, so after the
      // toast expires cycling back to bands must not re-toast.
      await wait(1300);
      document.getElementById('player-viz').click(); // waveform, first
      await wait(200);
      out.toastVizWave = document.getElementById('player-toast').textContent;
      document.getElementById('player-viz').click(); // spectrogram, first
      await wait(200);
      out.toastVizSpec = document.getElementById('player-toast').textContent;
      await wait(1300);
      document.getElementById('player-viz').click(); // bands, repeat
      await wait(200);
      out.toastVizRepeatHidden =
        document.getElementById('player-toast').hidden;
      out.vizFinal = P.getVizSettings();
      out.toastSeenFinal = P.toastSeen();
      document.getElementById('btn-stop').click();
      return out;
    })()`);
    check('mixer display: tap toggles rolling/waveform per strip, persisted, mute untouched',
      mixViz && mixViz.mode0 === 'rolling' &&
      mixViz.dataset0 === 'rolling' &&
      JSON.stringify(mixViz.bars) ===
        '[["left",0,14],["right",14,7],["left",7,7],["right",14,14]]' &&
      mixViz.mode1 === 'waveform' && mixViz.dataset1 === 'waveform' &&
      mixViz.pref[mixViz.idx] === 'waveform' &&
      mixViz.otherMode === 'rolling' &&
      mixViz.modeAfterMute === 'waveform' &&
      mixViz.stereo && mixViz.stereoOtherNull &&
      mixViz.mode2 === 'rolling',
      JSON.stringify(mixViz));
    check('toast policy: mixer/viz first-time only, seen persisted, ~1.2s duration',
      mixViz && mixViz.toastMs === 1200 &&
      mixViz.toastMixer1.includes('waveform') &&
      mixViz.toastMixer1Hidden === false &&
      mixViz.toastMixer2.includes('rolling amplitude') &&
      mixViz.toastHiddenAfter === true &&
      mixViz.toastMixerRepeatHidden === true &&
      mixViz.modeRepeat === 'waveform' &&
      mixViz.toastMixerRepeat2Hidden === true &&
      mixViz.toastSeen.includes('mixer-display:waveform') &&
      mixViz.toastSeen.includes('mixer-display:rolling') &&
      mixViz.toastVizWave === 'visualizer waveform' &&
      mixViz.toastVizSpec === 'visualizer waveform' &&
      mixViz.toastSeenFinal.includes('visualizer:spectrogram') &&
      mixViz.toastSeenFinal.includes('visualizer:waveform') &&
      mixViz.toastVizRepeatHidden === true &&
      mixViz.vizFinal.mode === 'bands',
      JSON.stringify(mixViz));
    check('visualizer: spectrogram/bands settings, tap cycles, bands+peak persist, painted',
      mixViz && mixViz.bandCount === 24 && mixViz.bandMax === 1 &&
      mixViz.bandRange &&
      mixViz.viz1.mode === 'spectrogram' &&
      mixViz.vizPref1 === 'spectrogram' &&
      mixViz.viz2.mode === 'bands' &&
      mixViz.viz3.bands === 32 && mixViz.bandPref === '32' &&
      mixViz.viz4.peakHold === false &&
      mixViz.vizPainted > 100,
      JSON.stringify(mixViz));

    // spc set grouping + sustained playback (oz dec 21): game/set
    // (.rsn) -> tracks, collapsed, search auto-expands, queue is
    // track rows, spc-590 keeps sounding past first tone (timer
    // control-rewrite bug), analyser proof in real browser.
    await send('Emulation.setDeviceMetricsOverride',
      { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/player/spc-590` });
    await sleep(6000);
    const spcGroups = await evalJs(`(async () => {
      const app = window.trackerApp; const out = {};
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      for (let i = 0; i < 40 && !(app.spcPlayer && app.currentLibraryItem); i++) await wait(500);
      out.bootId = app.currentLibraryItem && app.currentLibraryItem.id;
      out.hasSpc = !!app.spcPlayer;
      document.getElementById('btn-menu').click(); await wait(500);
      document.querySelector('.vfs-pill[data-fmt="SPC"]').click(); await wait(800);
      out.groupHeaders = document.querySelectorAll('.vfs-group-header').length;
      out.visibleTracks = document.querySelectorAll('.vfs-group-contents:not([hidden]) .vfs-file-node').length;
      out.currentVisible = !!document.querySelector('.vfs-file-node.current[data-vfs-id="spc-590"]');
      out.currentGroupExpanded = (() => { const n=document.querySelector('.vfs-file-node.current'); const g=n&&n.closest('.vfs-library-group'); return !!(g&&g.querySelector('.vfs-group-header').getAttribute('aria-expanded')==='true'); })();
      out.queueLen = app.playbackContextItems().length;
      out.queueAllTracks = app.playbackContextItems().every((i) => i.id && i.format);
      // collapse current group, expand a multi-track group
      const dkc = [...document.querySelectorAll('.vfs-group-header')]
        .find((h) => h.textContent.includes('Donkey Kong Country 2'));
      out.dkcFound = !!dkc;
      if (dkc) { dkc.click(); await wait(300); }
      out.dkcTracks = dkc ? dkc.closest('.vfs-library-group')
        .querySelectorAll('.vfs-file-node').length : 0;
      // search by game auto-expands matches
      const search = document.getElementById('vfs-search');
      search.value = 'donkey kong country 2';
      search.dispatchEvent(new Event('input', { bubbles: true })); await wait(500);
      out.searchGroups = document.querySelectorAll('.vfs-group-header').length;
      out.searchTracks = document.querySelectorAll('.vfs-group-contents:not([hidden]) .vfs-file-node').length;
      out.searchQueue = app.playbackContextItems().length;
      search.value = ''; search.dispatchEvent(new Event('input', { bubbles: true })); await wait(500);
      out.overflow = document.documentElement.scrollWidth > 390;
      out.groupHeaderH = document.querySelector('.vfs-group-header')
        .getBoundingClientRect().height;
      // sustained playback: analyser peaks over ~4s, position moves
      document.getElementById('btn-play').click();
      const peaks = [];
      for (let i = 0; i < 8; i++) {
        await wait(500);
        let peak = 0;
        const an = app.audio.masterAnalyser;
        if (an) { const buf = new Float32Array(an.fftSize);
          an.getFloatTimeDomainData(buf);
          for (const v of buf) peak = Math.max(peak, Math.abs(v)); }
        peaks.push(+peak.toFixed(4));
      }
      out.peaks = peaks;
      out.ctxState = app.audio.ctx && app.audio.ctx.state;
      out.route = app.audio.outputRoute;
      out.position = app.spcPlayer && app.spcPlayer.position;
      out.playing = app.isCurrentPlaying();
      out.sources = app.spcPlayer && app.spcPlayer.sources.length;
      // full-stage voice view (oz dec 21): pattern workspace
      // gone, 8 voice cards fill stage, canvas painted,
      // mute/solo work, readouts honest text.
      out.engine = document.documentElement.dataset.engine;
      out.workspaceDisplay = getComputedStyle(
        document.querySelector('.main-workspace')).display;
      out.stageCards = document.querySelectorAll('.spc-voice-card').length;
      const grid = document.querySelector('.spc-voice-grid');
      out.gridH = grid ? grid.getBoundingClientRect().height : 0;
      out.viewH = window.innerHeight;
      out.stageOverflow = document.documentElement.scrollWidth > 390;
      out.readout = document.querySelector('.spc-voice-readout')
        .textContent;
      out.flags = document.querySelectorAll('.spc-voice-flag').length;
      const wave = document.querySelector('.spc-voice-wave');
      out.wavePainted = 0;
      if (wave && wave.width) {
        const px = wave.getContext('2d')
          .getImageData(0, 0, wave.width, wave.height).data;
        for (let i = 3; i < px.length; i += 16) {
          if (px[i]) out.wavePainted++;
        }
      }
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
      document.getElementById('btn-stop').click();
      return out;
    })()`);
    check('spc stage: pattern gone, 8 voice cards fill stage, painted, mute/solo (oz dec 21)',
      spcGroups && spcGroups.engine === 'spc' &&
      spcGroups.workspaceDisplay === 'none' &&
      spcGroups.stageCards === 8 &&
      spcGroups.gridH > spcGroups.viewH * 0.35 &&
      !spcGroups.stageOverflow &&
      /p:[0-9a-f]{4}/.test(spcGroups.readout) &&
      spcGroups.flags === 24 &&
      spcGroups.wavePainted > 20 &&
      spcGroups.soloGates && spcGroups.muteGates,
      JSON.stringify(spcGroups));
    check('spc groups: 257 game/set headers, collapsed except current, queue=258 tracks',
      spcGroups && spcGroups.bootId === 'spc-590' && spcGroups.hasSpc &&
      spcGroups.groupHeaders === 257 && spcGroups.currentVisible &&
      spcGroups.currentGroupExpanded && spcGroups.visibleTracks <= 3 &&
      spcGroups.queueLen === 258 && spcGroups.queueAllTracks,
      JSON.stringify(spcGroups));
    check('spc groups: expand multi-track set, search auto-expands, mobile no overflow',
      spcGroups && spcGroups.dkcFound && spcGroups.dkcTracks === 2 &&
      spcGroups.searchGroups === 1 && spcGroups.searchTracks === 2 &&
      spcGroups.searchQueue === 2 && !spcGroups.overflow &&
      spcGroups.groupHeaderH >= 44,
      JSON.stringify(spcGroups));
    check('spc playback sustained: analyser peaks + position past first tone (oz dec 21)',
      spcGroups && spcGroups.playing && spcGroups.position > 3 &&
      spcGroups.peaks.slice(4).some((p) => p > 0.01) &&
      spcGroups.ctxState === 'running',
      JSON.stringify(spcGroups));

    ws.close();
  } finally {
    chrome.kill();
    server.close();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('HARNESS ERROR', e); process.exit(2); });
