// pads.js — touch pads view over a meta instrument's mapping
// (phase 1c). one pane in the sidebar tab bar, mobile-first:
// a grid of large touch targets, each labelled with the child
// instrument name, its note, and its choke group — never
// color alone. tapping a pad auditions it through the meta
// instrument (choke groups apply); with record armed and the
// pattern cursor on a note column, the tap also writes the
// pad note + meta instrument at the cursor and advances,
// exactly like the piano. otherwise audition only.
import { isMetaInstrument, metaPads } from './meta.js';
import { midiNoteToString } from './model.js';

function el(id) { return document.getElementById(id); }
function app() { return window.trackerApp || null; }

// write rules, shared with the piano: record armed + cursor on
// a note column writes note + instrument and advances.
export function writePadNote(a, midi, instIdx) {
  if (!a || !a.song) return 'audition';
  if (a.editMode && a.cursor && a.cursor.colType === 'note' &&
      typeof a.setCellData === 'function') {
    a.setCellData('note', midiNoteToString(midi));
    a.setCellData('inst', String(instIdx).padStart(2, '0'));
    if (typeof a.advanceEditCursor === 'function') a.advanceEditCursor();
    return 'pattern';
  }
  return 'audition';
}

export function pressPad(a, pad, instIdx, code) {
  if (a && typeof a.startAudition === 'function') {
    a.startAudition(code, instIdx, pad.midi);
  }
  return writePadNote(a, pad.midi, instIdx);
}

export function padsHintText(a) {
  if (a && a.editMode && a.cursor && a.cursor.colType === 'note') {
    return 'rec on: pads write at the pattern cursor and advance.';
  }
  if (a && a.editMode) {
    return 'audition only — move the cursor to a note column to write.';
  }
  return 'audition only — turn rec on to write notes.';
}

function currentMeta(a) {
  if (!a || !a.song) return null;
  const inst = a.song.instruments[a.currentInstrumentIdx];
  if (isMetaInstrument(inst)) return a.currentInstrumentIdx;
  const first = a.song.instruments.findIndex(isMetaInstrument);
  return first >= 0 ? first : null;
}

export function renderPads() {
  const grid = el('pads-grid');
  const title = el('pads-title');
  const hint = el('pads-hint');
  const picker = el('pads-picker');
  if (!grid) return;
  const a = app();
  grid.innerHTML = '';
  if (picker) picker.innerHTML = '';
  if (hint) hint.textContent = padsHintText(a);
  if (!a || !a.song) {
    if (title) title.textContent = 'pads';
    return;
  }
  const metaIdx = currentMeta(a);
  if (metaIdx === null) {
    if (title) title.textContent = 'pads';
    const empty = document.createElement('div');
    empty.className = 'pads-empty';
    empty.textContent = 'no meta instrument in this song';
    grid.appendChild(empty);
    return;
  }
  const inst = a.song.instruments[metaIdx];
  if (title) {
    title.textContent =
      `${String(metaIdx).padStart(2, '0')} ${inst.name} — ` +
      `${inst.meta.mapping.type}`;
  }
  // picker: every meta instrument in the song, current marked
  // with text + pressed state, not color alone.
  if (picker) {
    a.song.instruments.forEach((candidate, i) => {
      if (!isMetaInstrument(candidate)) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pads-picker-btn' +
        (i === metaIdx ? ' active' : '');
      btn.setAttribute('aria-pressed', i === metaIdx ? 'true' : 'false');
      btn.textContent = `${String(i).padStart(2, '0')} ${candidate.name}`;
      btn.addEventListener('click', () => {
        a.currentInstrumentIdx = i;
        a.currentSampleIdx = 0;
        if (typeof a.renderInstruments === 'function') {
          a.renderInstruments();
        }
        renderPads();
      });
      picker.appendChild(btn);
    });
  }
  for (const pad of metaPads(a.song.instruments, metaIdx)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pad-btn';
    btn.dataset.midi = String(pad.midi);
    btn.dataset.note = pad.note;
    btn.setAttribute('aria-label',
      `pad ${pad.label}, note ${pad.note}` +
      (pad.choke ? `, choke group ${pad.choke}` : ''));
    const label = document.createElement('span');
    label.className = 'pad-label';
    label.textContent = pad.label;
    const sub = document.createElement('span');
    sub.className = 'pad-sub';
    sub.textContent = pad.note +
      (pad.choke ? ` · choke ${pad.choke}` : '');
    btn.appendChild(label);
    btn.appendChild(sub);
    const code = `pad-${metaIdx}-${pad.midi}`;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      btn.classList.add('active');
      pressPad(a, pad, metaIdx, code);
      if (hint) hint.textContent = padsHintText(a);
    });
    const release = () => {
      btn.classList.remove('active');
      if (a && typeof a.stopAudition === 'function') {
        a.stopAudition(code);
      }
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointerleave', release);
    btn.addEventListener('pointercancel', release);
    grid.appendChild(btn);
  }
}

function wire() {
  const a = app();
  const tabPads = el('tab-pads');
  const panelPads = el('panel-pads');
  if (!a || !tabPads || !panelPads) return;
  tabPads.addEventListener('click', () => a.switchSidebarTab('pads'));
  // teach the app's tab switcher about pads, nano-style: wrap
  // whatever switcher is current (nano may have wrapped first).
  const origSwitch = a.switchSidebarTab.bind(a);
  a.switchSidebarTab = (tab) => {
    if (tab === 'pads') {
      a.activeSidebarTab = 'pads';
      for (const t of ['matrix', 'inst', 'sampler', 'mixer', 'nano']) {
        const tabEl = el(`tab-${t}`);
        const panelEl = el(`panel-${t}`);
        if (tabEl) tabEl.classList.remove('active');
        if (panelEl) panelEl.style.display = 'none';
      }
      tabPads.classList.add('active');
      panelPads.style.display = 'flex';
      renderPads();
      return;
    }
    origSwitch(tab);
    tabPads.classList.remove('active');
    panelPads.style.display = 'none';
  };
  window.addEventListener('trackist:song-loaded', renderPads);
}

function waitForApp(tries = 0) {
  if (window.trackerApp) {
    wire();
    return;
  }
  if (tries < 100) setTimeout(() => waitForApp(tries + 1), 100);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.TrackistPads = { render: renderPads, pressPad, writePadNote };
  waitForApp();
}
