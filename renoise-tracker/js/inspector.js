// inspector.js — instrument inspector pane (job 3): one
// surface, docked right on desktop, bottom sheet on phone.
// follows the selected instrument, pool subs included.
// controls are generated from instrument-schema descriptors:
// param sliders grouped by scope, settings as segmented
// controls, preset picker + save-as-preset. meta instruments
// get a mapping editor (kit pads / layer rows / split zones).
// sample instruments get the sample settings panel. edits are
// live (ringing voices where the engine supports it), mark
// the project dirty, and autosave; p- projects persist via
// the editor save-back version.
import {
  ENGINE_DESCRIPTORS, META_PARAMS, META_MAPPING_TYPES,
  SETTING_DEFAULTS, enginePresets,
} from './instrument-schema.js';
import {
  isMetaInstrument, isPoolInstrument, resolveChildRef,
  remapPadNote, mappingChildren, validateMetaGraph,
  promotePoolInstrument, demoteToPool, deletePoolInstrument,
  poolIdForName,
} from './meta.js';
import { generateSampleFromEngine } from './synth-gen.js';
import { normalizeValue, denormalizeValue } from './synth.js';
import { Instrument, Sample, midiNoteToString } from './model.js';

const USER_PRESETS_KEY = 'trackist-user-presets';

function loadUserPresets() {
  try {
    return JSON.parse(localStorage.getItem(USER_PRESETS_KEY)) || {};
  } catch { return {}; }
}
function saveUserPresets(all) {
  try {
    localStorage.setItem(USER_PRESETS_KEY, JSON.stringify(all));
  } catch { /* private mode: presets just don't persist */ }
}

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

export function initInspector(app) {
  const root = document.getElementById('inspector');
  if (!root) return { refresh() {}, open() {}, close() {},
    toggle() {}, openContextMenu() {} };
  const titleEl = document.getElementById('inspector-title');
  const tabsEl = document.getElementById('inspector-tabs');
  const bodyEl = document.getElementById('inspector-body');
  let openState = false;
  let activeTab = null;
  let renderedKey = '';

  const inst = () => app.song
    ? app.song.instruments[app.currentInstrumentIdx] : null;

  function kindOf(i) {
    if (!i) return 'none';
    if (isMetaInstrument(i)) return 'meta';
    if (i.kind === 'synth' && i.synth) return 'synth';
    if (i.bakedFrom) return 'baked';
    return 'sample';
  }

  function tabsFor(i) {
    const kind = kindOf(i);
    if (kind === 'meta') return ['mapping', 'params'];
    if (kind === 'synth' || kind === 'baked') {
      return ['params', 'sample'];
    }
    return ['sample'];
  }

  function dirty() {
    app.triggerAutosave();
  }

  function audition(idx, midi) {
    app.auditionInstrument(idx, midi);
  }

  // ---- shared controls ----

  function sliderRow(def, value, onInput) {
    const row = el('div', 'insp-row');
    const label = el('label', null, def.label);
    label.title = def.id;
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '1000';
    slider.step = '1';
    slider.value = String(Math.round(
      normalizeValue(def, value) * 1000));
    slider.setAttribute('aria-label', def.label);
    const val = el('span', 'insp-val',
      formatVal(def, value));
    slider.addEventListener('input', () => {
      const v = denormalizeValue(def,
        Number(slider.value) / 1000);
      val.textContent = formatVal(def, v);
      onInput(v);
    });
    row.append(label, slider, val);
    return row;
  }

  function formatVal(def, v) {
    const n = Number(v);
    const text = Math.abs(n) >= 100 ? n.toFixed(0)
      : Math.abs(n) >= 10 ? n.toFixed(1)
      : n.toFixed(2);
    return def.unit ? `${text}${def.unit}` : text;
  }

  function segmentedRow(labelText, values, current, onPick) {
    const row = el('div', 'insp-row');
    row.appendChild(el('label', null, labelText));
    const seg = el('div', 'insp-segmented');
    for (const v of values) {
      const btn = el('button', String(v) === String(current)
        ? 'active' : null, String(v));
      btn.type = 'button';
      btn.setAttribute('aria-pressed',
        String(v) === String(current) ? 'true' : 'false');
      btn.addEventListener('click', () => onPick(v));
      seg.appendChild(btn);
    }
    row.appendChild(seg);
    return row;
  }

  function numberRow(labelText, value, min, max, step, onInput) {
    const row = el('div', 'insp-row');
    row.appendChild(el('label', null, labelText));
    const input = document.createElement('input');
    input.type = 'number';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.setAttribute('aria-label', labelText);
    input.addEventListener('change', () => {
      const v = Number(input.value);
      if (Number.isFinite(v)) {
        onInput(Math.max(min, Math.min(max, v)));
      }
    });
    row.appendChild(input);
    return row;
  }

  // ---- params panel (synth / baked / meta) ----

  function authoredOf(i) {
    // returns {engine, params, settings} live references into
    // the instrument, whichever shape it carries.
    if (isMetaInstrument(i)) {
      i.meta.params = i.meta.params || {};
      return { engine: 'meta', params: i.meta.params,
        settings: {} };
    }
    if (i.kind === 'synth' && i.synth) {
      i.synth.params = i.synth.params || {};
      i.synth.settings = i.synth.settings || {};
      return { engine: i.synth.engine, params: i.synth.params,
        settings: i.synth.settings };
    }
    if (i.bakedFrom) {
      i.bakedFrom.params = i.bakedFrom.params || {};
      i.bakedFrom.settings = i.bakedFrom.settings || {};
      return { engine: i.bakedFrom.engine,
        params: i.bakedFrom.params,
        settings: i.bakedFrom.settings };
    }
    return null;
  }

  function applyParamLive(i, def, value) {
    // ringing voices follow where the engine supports it;
    // runtime state carries the edit into the next notes.
    const idx = app.song.instruments.indexOf(i);
    if (idx < 0 || !app.audio) return;
    if (app.audio.synthRuntime) {
      const rt = app.audio.synthRuntime.get(idx) || {};
      rt[def.id] = value;
      app.audio.synthRuntime.set(idx, rt);
    }
    if (app.audio.synthVoices && app.audio.ctx) {
      for (const voice of app.audio.synthVoices(null, idx)) {
        if (voice.applyParam) {
          voice.applyParam(def.id, normalizeValue(def, value),
            app.audio.ctx.currentTime, 0.03, 12);
        }
      }
    }
  }

  let rebakeTimer = null;
  function rebake(i) {
    // baked engines: re-render the fallback sample from the
    // authored params (debounced while a slider drags).
    clearTimeout(rebakeTimer);
    rebakeTimer = setTimeout(() => {
      const a = authoredOf(i);
      if (!a || a.engine === 'meta') return;
      const bakeParams = { ...a.params, ...a.settings,
        name: i.name };
      if (a.engine === 'additive') {
        bakeParams.partials = [1, 2, 3, 4, 5, 6, 7, 8].map((h) =>
          a.params[`h${h}`] !== undefined ? a.params[`h${h}`]
            : ENGINE_DESCRIPTORS.additive.params[h - 1].default);
      }
      try {
        const baked = generateSampleFromEngine(a.engine,
          bakeParams);
        let samp = i.samples[0];
        if (!samp) {
          samp = new Sample(i.name, 0);
          i.addSample(samp);
        }
        samp.data = baked.wavBytes;
        samp.audioBuffer = null;
        samp.baseNote = baked.baseNote;
        samp.loopMode = baked.loopMode;
        samp.loopStart = baked.loopStart;
        samp.loopEnd = baked.loopEnd;
      } catch (e) {
        app.showStatusNote(`re-bake failed: ${e.message}`);
      }
    }, 180);
  }

  function renderParams(i) {
    const a = authoredOf(i);
    if (!a) return el('p', 'insp-hint', 'no parameters');
    const desc = a.engine === 'meta'
      ? { params: META_PARAMS, settings: {} }
      : ENGINE_DESCRIPTORS[a.engine];
    const frag = document.createDocumentFragment();

    // preset picker + save-as-preset (synth engines)
    if (a.engine !== 'meta') {
      const group = el('div', 'insp-group');
      group.appendChild(el('h4', null, `${a.engine} preset`));
      const row = el('div', 'insp-row');
      const select = el('select', 'insp-select');
      select.setAttribute('aria-label', 'preset');
      const user = (loadUserPresets()[a.engine] || []);
      const builtins = enginePresets(a.engine);
      const current = i.presetName ||
        (i.bakedFrom && i.bakedFrom.preset) || '';
      const none = el('option', null, '— preset —');
      none.value = '';
      select.appendChild(none);
      for (const p of builtins) {
        const opt = el('option', null, p.name || p.id);
        opt.value = `builtin:${p.id}`;
        if (p.id === current) opt.selected = true;
        select.appendChild(opt);
      }
      for (const p of user) {
        const opt = el('option', null, `${p.name} (yours)`);
        opt.value = `user:${p.id}`;
        select.appendChild(opt);
      }
      select.addEventListener('change', () => {
        if (!select.value) return;
        const [src, id] = select.value.split(/:(.*)/s)
          .filter(Boolean);
        const preset = (src === 'user' ? user : builtins)
          .find((p) => p.id === id);
        if (!preset) return;
        a.params = Object.assign(a.params, {});
        for (const key of Object.keys(a.params)) {
          delete a.params[key];
        }
        Object.assign(a.params, preset.params || {});
        for (const key of Object.keys(a.settings)) {
          delete a.settings[key];
        }
        Object.assign(a.settings, preset.settings || {});
        i.presetName = preset.id;
        if (i.bakedFrom) i.bakedFrom.preset = preset.id;
        if (kindOf(i) === 'baked') rebake(i);
        dirty();
        renderedKey = '';
        refresh();
        audition(app.currentInstrumentIdx, 48);
      });
      const saveBtn = el('button', 'btn-mini', 'save as preset');
      saveBtn.type = 'button';
      saveBtn.addEventListener('click', () => {
        const name = prompt('preset name', i.name);
        if (!name) return;
        const all = loadUserPresets();
        all[a.engine] = all[a.engine] || [];
        const id = name.toLowerCase()
          .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') ||
          'preset';
        const existing = all[a.engine]
          .findIndex((p) => p.id === id);
        const entry = { id, name,
          params: { ...a.params },
          settings: { ...a.settings } };
        if (existing >= 0) all[a.engine][existing] = entry;
        else all[a.engine].push(entry);
        saveUserPresets(all);
        i.presetName = id;
        app.showStatusNote(`preset "${name}" saved`);
        renderedKey = '';
        refresh();
      });
      row.append(select, saveBtn);
      group.appendChild(row);
      frag.appendChild(group);
    }

    // settings segmented controls
    const settingEntries = Object.entries(desc.settings || {});
    if (settingEntries.length) {
      const group = el('div', 'insp-group');
      group.appendChild(el('h4', null, 'settings'));
      const defaults = SETTING_DEFAULTS[a.engine] || {};
      for (const [key, values] of settingEntries) {
        const current = a.settings[key] !== undefined
          ? a.settings[key] : defaults[key];
        group.appendChild(segmentedRow(key, values, current,
          (v) => {
            a.settings[key] = v;
            if (kindOf(i) === 'baked') rebake(i);
            dirty();
            renderedKey = '';
            refresh();
          }));
      }
      frag.appendChild(group);
    }

    // param sliders grouped by scope
    const scopes = [...new Set(desc.params.map((p) => p.scope))];
    for (const scope of scopes) {
      const group = el('div', 'insp-group');
      group.appendChild(el('h4', null,
        scope === 'voice' ? 'voice' : 'instrument'));
      for (const def of desc.params.filter(
          (p) => p.scope === scope)) {
        const value = a.params[def.id] !== undefined
          ? a.params[def.id] : def.default;
        group.appendChild(sliderRow(def, value, (v) => {
          a.params[def.id] = v;
          applyParamLive(i, def, v);
          if (kindOf(i) === 'baked') rebake(i);
          dirty();
        }));
      }
      frag.appendChild(group);
    }
    return frag;
  }

  // ---- sample panel ----

  function renderSample(i) {
    const frag = document.createDocumentFragment();
    const group = el('div', 'insp-group');
    group.appendChild(el('h4', null, 'instrument'));
    group.appendChild(sliderRow(
      { id: 'volume', label: 'volume', min: 0, max: 1.5,
        curve: 'linear', unit: '' },
      i.volume ?? 1, (v) => {
        i.volume = v;
        if (i.samples[0]) i.samples[0].volume = v;
        dirty();
      }));
    group.appendChild(sliderRow(
      { id: 'panning', label: 'panning', min: 0, max: 1,
        curve: 'linear', unit: '' },
      i.panning ?? 0.5, (v) => {
        i.panning = v;
        if (i.samples[0]) i.samples[0].panning = v;
        dirty();
      }));
    frag.appendChild(group);

    const samp = i.samples[app.currentSampleIdx] || i.samples[0];
    if (!samp) {
      frag.appendChild(el('p', 'insp-hint', 'no sample'));
      return frag;
    }
    const sg = el('div', 'insp-group');
    sg.appendChild(el('h4', null, `sample — ${samp.name}`));
    sg.appendChild(numberRow('base note', samp.baseNote, 0, 127,
      1, (v) => { samp.baseNote = v; dirty(); refresh(); }));
    const noteRow = el('div', 'insp-row');
    noteRow.appendChild(el('label', null, ''));
    noteRow.appendChild(el('span', 'insp-note',
      midiNoteToString(samp.baseNote)));
    sg.appendChild(noteRow);
    sg.appendChild(numberRow('transpose', samp.transpose, -48, 48,
      1, (v) => { samp.transpose = v; dirty(); }));
    sg.appendChild(numberRow('finetune', samp.finetune, -128, 127,
      1, (v) => { samp.finetune = v; dirty(); }));
    sg.appendChild(segmentedRow('loop',
      ['Off', 'Forward', 'Backward', 'PingPong'], samp.loopMode,
      (v) => { samp.loopMode = v; dirty(); refresh(); }));
    sg.appendChild(numberRow('loop start', samp.loopStart || 0,
      0, 100000000, 1, (v) => { samp.loopStart = v; dirty(); }));
    sg.appendChild(numberRow('loop end', samp.loopEnd || 0,
      0, 100000000, 1, (v) => { samp.loopEnd = v; dirty(); }));
    const hear = el('button', 'btn-mini', '▶ hear sample');
    hear.type = 'button';
    hear.addEventListener('click', () =>
      audition(app.currentInstrumentIdx, samp.baseNote));
    sg.appendChild(hear);
    frag.appendChild(sg);
    return frag;
  }

  // ---- meta mapping editor ----

  function childName(ref) {
    const idx = resolveChildRef(app.song.instruments, ref);
    const child = idx >= 0 ? app.song.instruments[idx] : null;
    return child ? child.name : String(ref);
  }

  function poolPicker(currentRef, onPick) {
    const select = el('select', 'insp-select');
    select.setAttribute('aria-label', 'pool instrument');
    app.song.instruments.forEach((cand, idx) => {
      if (!isPoolInstrument(cand)) return;
      const opt = el('option', null, cand.name);
      opt.value = cand.poolId;
      if (String(currentRef) === cand.poolId) opt.selected = true;
      select.appendChild(opt);
    });
    if (!select.children.length) {
      const opt = el('option', null, '(pool is empty)');
      opt.value = '';
      select.appendChild(opt);
    }
    select.addEventListener('change', () => {
      if (select.value) onPick(select.value);
    });
    return select;
  }

  function syncChildren(i) {
    i.meta.children = mappingChildren(i.meta.mapping);
    const errors = validateMetaGraph(app.song.instruments);
    if (errors.length) {
      app.showStatusNote(errors[0].toLowerCase());
    }
    app.renderInstruments();
    app.renderPool();
    dirty();
  }

  function mapRowShell(name, hearFn, removeFn) {
    const row = el('div', 'insp-map-row');
    const head = el('div', 'insp-map-head');
    head.appendChild(el('span', 'insp-map-name', name));
    const hear = el('button', 'btn-mini', '▶');
    hear.type = 'button';
    hear.title = `hear ${name}`;
    hear.addEventListener('click', hearFn);
    const remove = el('button', 'btn-mini', 'remove');
    remove.type = 'button';
    remove.addEventListener('click', removeFn);
    head.append(hear, remove);
    row.appendChild(head);
    return row;
  }

  function renderMapping(i) {
    const frag = document.createDocumentFragment();
    const mapping = i.meta.mapping || { type: 'kit', pads: [] };
    const metaIdx = app.currentInstrumentIdx;

    const typeGroup = el('div', 'insp-group');
    typeGroup.appendChild(el('h4', null, 'mapping'));
    typeGroup.appendChild(segmentedRow('type',
      META_MAPPING_TYPES, mapping.type, (v) => {
        if (v === mapping.type) return;
        const rows = mapping.type === 'kit' ? mapping.pads
          : mapping.type === 'layer' ? mapping.layers
          : mapping.zones;
        const children = (rows || []).map((r) => r.child);
        const next = { type: v };
        let dropped = '';
        if (v === 'kit') {
          next.pads = children.map((child, n) => ({
            note: 36 + n, child, choke: '', velocity: 1,
            transpose: 0,
          }));
          dropped = 'pad notes reset from c-3 up';
        } else if (v === 'layer') {
          next.layers = children.map((child) => ({
            child, transpose: 0, detuneCents: 0, velocity: 1,
          }));
          dropped = 'notes/zones do not carry into layers';
        } else {
          const width = Math.max(1,
            Math.floor(72 / Math.max(1, children.length)));
          next.zones = children.map((child, n) => ({
            from: 24 + n * width,
            to: Math.min(96, 24 + (n + 1) * width - 1),
            child, transpose: 0, velocity: 1,
          }));
          dropped = 'zones split evenly from c-2';
        }
        i.meta.mapping = next;
        syncChildren(i);
        app.showStatusNote(
          `mapping is now ${v} — ${dropped}`);
        renderedKey = '';
        refresh();
      }));
    frag.appendChild(typeGroup);

    const group = el('div', 'insp-group');
    const rerender = () => { renderedKey = ''; refresh(); };

    if (mapping.type === 'kit') {
      group.appendChild(el('h4', null, 'pads'));
      (mapping.pads || []).forEach((pad, padIdx) => {
        const row = mapRowShell(childName(pad.child),
          () => audition(metaIdx, pad.note),
          () => {
            mapping.pads.splice(padIdx, 1);
            syncChildren(i);
            rerender();
          });
        const noteRow = el('div', 'insp-row');
        noteRow.appendChild(el('label', null, 'pad note'));
        const down = el('button', 'btn-mini insp-step', '−');
        down.type = 'button';
        const noteLabel = el('span', 'insp-note',
          midiNoteToString(pad.note));
        const up = el('button', 'btn-mini insp-step', '+');
        up.type = 'button';
        const remap = (delta) => {
          const result = remapPadNote(app.song.instruments,
            metaIdx, padIdx, pad.note + delta);
          if (!result.ok) {
            app.showStatusNote(result.error.toLowerCase());
            return;
          }
          syncChildren(i);
          rerender();
        };
        down.addEventListener('click', () => remap(-1));
        up.addEventListener('click', () => remap(1));
        noteRow.append(down, noteLabel, up);
        row.appendChild(noteRow);
        const pickRow = el('div', 'insp-row');
        pickRow.appendChild(el('label', null, 'sound'));
        pickRow.appendChild(poolPicker(pad.child, (poolId) => {
          pad.child = poolId;
          syncChildren(i);
          rerender();
        }));
        row.appendChild(pickRow);
        row.appendChild(numberRow('velocity',
          pad.velocity ?? 1, 0, 2, 0.05,
          (v) => { pad.velocity = v; dirty(); }));
        row.appendChild(numberRow('transpose',
          pad.transpose || 0, -48, 48, 1,
          (v) => { pad.transpose = v; dirty(); }));
        const chokeRow = el('div', 'insp-row');
        chokeRow.appendChild(el('label', null, 'choke group'));
        const choke = document.createElement('input');
        choke.type = 'text';
        choke.value = pad.choke || '';
        choke.placeholder = 'none';
        choke.setAttribute('aria-label', 'choke group');
        choke.addEventListener('change', () => {
          pad.choke = choke.value.trim();
          dirty();
        });
        chokeRow.appendChild(choke);
        row.appendChild(chokeRow);
        group.appendChild(row);
      });
      const add = el('button', 'btn-mini', '+ add pad');
      add.type = 'button';
      add.addEventListener('click', () => {
        const pool = app.song.instruments
          .find((c) => isPoolInstrument(c));
        if (!pool) {
          app.showStatusNote(
            'pool is empty — demote an instrument first');
          return;
        }
        const used = new Set(mapping.pads.map((p) => p.note));
        let note = 36;
        while (used.has(note) && note < 127) note++;
        mapping.pads.push({ note, child: pool.poolId,
          choke: '', velocity: 1, transpose: 0 });
        syncChildren(i);
        rerender();
      });
      group.appendChild(add);
    } else if (mapping.type === 'layer') {
      group.appendChild(el('h4', null, 'layers'));
      (mapping.layers || []).forEach((layer, layerIdx) => {
        const row = mapRowShell(childName(layer.child),
          () => audition(metaIdx, 48),
          () => {
            mapping.layers.splice(layerIdx, 1);
            syncChildren(i);
            rerender();
          });
        const pickRow = el('div', 'insp-row');
        pickRow.appendChild(el('label', null, 'sound'));
        pickRow.appendChild(poolPicker(layer.child, (poolId) => {
          layer.child = poolId;
          syncChildren(i);
          rerender();
        }));
        row.appendChild(pickRow);
        row.appendChild(numberRow('transpose',
          layer.transpose || 0, -48, 48, 1,
          (v) => { layer.transpose = v; dirty(); }));
        row.appendChild(numberRow('detune cents',
          layer.detuneCents || 0, -100, 100, 1,
          (v) => { layer.detuneCents = v; dirty(); }));
        row.appendChild(numberRow('velocity',
          layer.velocity ?? 1, 0, 2, 0.05,
          (v) => { layer.velocity = v; dirty(); }));
        group.appendChild(row);
      });
      const add = el('button', 'btn-mini', '+ add layer');
      add.type = 'button';
      add.addEventListener('click', () => {
        const pool = app.song.instruments
          .find((c) => isPoolInstrument(c));
        if (!pool) {
          app.showStatusNote(
            'pool is empty — demote an instrument first');
          return;
        }
        mapping.layers.push({ child: pool.poolId,
          transpose: 0, detuneCents: 0, velocity: 1 });
        syncChildren(i);
        rerender();
      });
      group.appendChild(add);
    } else {
      group.appendChild(el('h4', null, 'split zones'));
      (mapping.zones || []).forEach((zone, zoneIdx) => {
        const row = mapRowShell(childName(zone.child),
          () => audition(metaIdx,
            Math.round((zone.from + zone.to) / 2)),
          () => {
            mapping.zones.splice(zoneIdx, 1);
            syncChildren(i);
            rerender();
          });
        const pickRow = el('div', 'insp-row');
        pickRow.appendChild(el('label', null, 'sound'));
        pickRow.appendChild(poolPicker(zone.child, (poolId) => {
          zone.child = poolId;
          syncChildren(i);
          rerender();
        }));
        row.appendChild(pickRow);
        const zoneEdit = (key, v) => {
          const next = { ...zone, [key]: v };
          if (next.from > next.to) {
            app.showStatusNote(
              `zone ${midiNoteToString(next.from)}–` +
              `${midiNoteToString(next.to)} is empty — refused`);
            rerender();
            return;
          }
          const overlap = mapping.zones.find((z, zi) =>
            zi !== zoneIdx && next.from <= z.to &&
            z.from <= next.to);
          if (overlap) {
            app.showStatusNote(
              `zone overlaps ${childName(overlap.child)} ` +
              `(${midiNoteToString(overlap.from)}–` +
              `${midiNoteToString(overlap.to)}) — refused`);
            rerender();
            return;
          }
          zone[key] = v;
          dirty();
          rerender();
        };
        row.appendChild(numberRow('from', zone.from, 0, 127, 1,
          (v) => zoneEdit('from', v)));
        row.appendChild(numberRow('to', zone.to, 0, 127, 1,
          (v) => zoneEdit('to', v)));
        const rangeRow = el('div', 'insp-row');
        rangeRow.appendChild(el('label', null, ''));
        rangeRow.appendChild(el('span', 'insp-note',
          `${midiNoteToString(zone.from)}–` +
          midiNoteToString(zone.to)));
        row.appendChild(rangeRow);
        row.appendChild(numberRow('transpose',
          zone.transpose || 0, -48, 48, 1,
          (v) => { zone.transpose = v; dirty(); }));
        row.appendChild(numberRow('velocity',
          zone.velocity ?? 1, 0, 2, 0.05,
          (v) => { zone.velocity = v; dirty(); }));
        group.appendChild(row);
      });
      const add = el('button', 'btn-mini', '+ add zone');
      add.type = 'button';
      add.addEventListener('click', () => {
        const pool = app.song.instruments
          .find((c) => isPoolInstrument(c));
        if (!pool) {
          app.showStatusNote(
            'pool is empty — demote an instrument first');
          return;
        }
        const top = mapping.zones.reduce(
          (m, z) => Math.max(m, z.to), 35);
        if (top >= 127) {
          app.showStatusNote('no room above the top zone');
          return;
        }
        mapping.zones.push({ from: top + 1,
          to: Math.min(127, top + 12), child: pool.poolId,
          transpose: 0, velocity: 1 });
        syncChildren(i);
        rerender();
      });
      group.appendChild(add);
    }
    frag.appendChild(group);
    return frag;
  }

  // ---- context menu verbs ----

  function cloneInstrument(src) {
    const copy = new Instrument(`${src.name} copy`, 0);
    copy.kind = src.kind;
    copy.volume = src.volume;
    copy.panning = src.panning;
    copy.synth = src.synth
      ? JSON.parse(JSON.stringify(src.synth)) : null;
    copy.meta = src.meta
      ? JSON.parse(JSON.stringify(src.meta)) : null;
    copy.bakedFrom = src.bakedFrom
      ? JSON.parse(JSON.stringify(src.bakedFrom)) : null;
    copy.presetName = src.presetName;
    copy.asset = src.asset;
    for (const samp of src.samples) {
      const s2 = new Sample(samp.name, copy.samples.length);
      Object.assign(s2, {
        volume: samp.volume, panning: samp.panning,
        baseNote: samp.baseNote, transpose: samp.transpose,
        finetune: samp.finetune, loopMode: samp.loopMode,
        loopStart: samp.loopStart, loopEnd: samp.loopEnd,
        data: samp.data, audioBuffer: samp.audioBuffer,
        fileName: samp.fileName,
      });
      copy.addSample(s2);
    }
    return copy;
  }

  function duplicateInstrument(idx) {
    const src = app.song.instruments[idx];
    const copy = cloneInstrument(src);
    if (isPoolInstrument(src)) {
      const taken = new Set(app.song.instruments
        .filter((c) => isPoolInstrument(c))
        .map((c) => c.poolId));
      copy.poolId = poolIdForName(copy.name, taken);
      copy.pool = true;
    }
    // appended at the end: pattern/default indices never shift.
    app.song.instruments.push(copy);
    app.song.instruments.forEach((c, n) => { c.index = n; });
    app.currentInstrumentIdx = app.song.instruments.length - 1;
    app.renderInstruments();
    app.renderPool();
    dirty();
    renderedKey = '';
    refresh();
    app.showStatusNote(`duplicated as "${copy.name}"`);
  }

  function bakeInstrument(idx) {
    const src = app.song.instruments[idx];
    if (kindOf(src) === 'sample' && !src.bakedFrom) {
      app.showStatusNote(
        `"${src.name}" is already a sample — nothing to bake`);
      return;
    }
    if (isMetaInstrument(src)) {
      // one baked sample per pad already rides the meta for
      // export; a flattened bake is a new sample instrument
      // from the first pad's sound, named as such.
      app.showStatusNote(
        'meta bake: pads already carry baked fallbacks for ' +
        'export; bake a pad sound from its own row');
      return;
    }
    const copy = cloneInstrument(src);
    copy.name = `${src.name} (baked)`;
    copy.kind = 'sample';
    copy.synth = null;
    if (isPoolInstrument(src)) {
      const taken = new Set(app.song.instruments
        .filter((c) => isPoolInstrument(c))
        .map((c) => c.poolId));
      copy.poolId = poolIdForName(copy.name, taken);
      copy.pool = true;
    }
    app.song.instruments.push(copy);
    app.song.instruments.forEach((c, n) => { c.index = n; });
    app.currentInstrumentIdx = app.song.instruments.length - 1;
    app.renderInstruments();
    app.renderPool();
    dirty();
    renderedKey = '';
    refresh();
    app.showStatusNote(`baked "${copy.name}"`);
  }

  function deleteInstrument(idx) {
    const target = app.song.instruments[idx];
    if (isPoolInstrument(target)) {
      const result = deletePoolInstrument(app.song, idx);
      if (!result.ok) {
        app.showStatusNote(result.error.toLowerCase());
        return;
      }
    } else {
      // refuse while patterns/defaults point at it: deleting
      // would shift every later instrument number.
      let refs = 0;
      for (const pat of app.song.patterns) {
        for (const pt of pat.tracks) {
          for (const line of pt.lines) {
            for (const nc of line.noteColumns || []) {
              if (nc && nc.instrument !== '..' &&
                  parseInt(nc.instrument, 16) === idx) refs++;
            }
          }
        }
      }
      const defaults = app.song.tracks
        .filter((t) => t.defaultInstrument === idx).length;
      if (refs || defaults) {
        app.showStatusNote(
          `"${target.name}" is used by ${refs} note(s)` +
          (defaults ? ` and ${defaults} track default(s)` : '') +
          ' — delete refused');
        return;
      }
      app.song.instruments.splice(idx, 1);
      // later indices shift: rewrite pattern/default refs.
      for (const pat of app.song.patterns) {
        for (const pt of pat.tracks) {
          for (const line of pt.lines) {
            for (const nc of line.noteColumns || []) {
              if (nc && nc.instrument !== '..') {
                const n = parseInt(nc.instrument, 16);
                if (n > idx) {
                  nc.instrument = (n - 1).toString(16)
                    .toUpperCase().padStart(2, '0');
                }
              }
            }
          }
        }
      }
      for (const t of app.song.tracks) {
        if (t.defaultInstrument > idx) t.defaultInstrument--;
      }
      app.song.instruments.forEach((c, n) => { c.index = n; });
    }
    app.currentInstrumentIdx = Math.max(0, Math.min(
      app.currentInstrumentIdx,
      app.song.instruments.length - 1));
    app.renderInstruments();
    app.renderPool();
    app.renderPattern();
    dirty();
    renderedKey = '';
    refresh();
    app.showStatusNote(`deleted "${target.name}"`);
  }

  let menuEl = null;
  function closeMenu() {
    if (menuEl) { menuEl.remove(); menuEl = null; }
  }

  function openContextMenu(idx, x, y) {
    closeMenu();
    const target = app.song.instruments[idx];
    if (!target) return;
    menuEl = el('div', 'context-menu');
    menuEl.setAttribute('role', 'menu');
    const item = (label, fn) => {
      const btn = el('button', null, label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        closeMenu();
        fn();
      });
      menuEl.appendChild(btn);
    };
    item(`edit "${target.name}" in inspector`, () => {
      app.currentInstrumentIdx = idx;
      open();
    });
    item('duplicate', () => duplicateInstrument(idx));
    if (kindOf(target) !== 'sample') {
      item('bake to sample', () => bakeInstrument(idx));
    }
    if (isPoolInstrument(target)) {
      item('promote to instrument list', () => {
        const result = promotePoolInstrument(app.song, idx);
        if (!result.ok) {
          app.showStatusNote(result.error.toLowerCase());
          return;
        }
        app.renderInstruments();
        app.renderPool();
        dirty();
        renderedKey = '';
        refresh();
      });
    } else {
      item('demote to pool', () => {
        const result = demoteToPool(app.song, idx);
        if (!result.ok) {
          app.showStatusNote(result.error.toLowerCase());
          return;
        }
        app.renderInstruments();
        app.renderPool();
        dirty();
        renderedKey = '';
        refresh();
      });
    }
    item('delete', () => deleteInstrument(idx));
    document.body.appendChild(menuEl);
    const rect = menuEl.getBoundingClientRect();
    menuEl.style.left =
      `${Math.max(4, Math.min(x, innerWidth - rect.width - 4))}px`;
    menuEl.style.top =
      `${Math.max(4, Math.min(y, innerHeight - rect.height - 4))}px`;
    const dismiss = (e) => {
      if (menuEl && !menuEl.contains(e.target)) {
        closeMenu();
        document.removeEventListener('pointerdown', dismiss);
      }
    };
    document.addEventListener('pointerdown', dismiss);
  }

  // long-press on instrument/pool rows opens the same menu
  document.addEventListener('pointerdown', (e) => {
    const row = e.target.closest
      ? e.target.closest('.inst-item, .pool-item') : null;
    if (!row || e.pointerType === 'mouse') return;
    const timer = setTimeout(() => {
      const idx = Number(row.dataset.index);
      if (Number.isFinite(idx)) {
        app.currentInstrumentIdx = idx;
        openContextMenu(idx, e.clientX, e.clientY);
      }
    }, 550);
    const cancel = () => clearTimeout(timer);
    row.addEventListener('pointerup', cancel, { once: true });
    row.addEventListener('pointercancel', cancel,
      { once: true });
    row.addEventListener('pointermove', cancel, { once: true });
  });

  // ---- surface ----

  function refresh() {
    if (!openState) return;
    const i = inst();
    if (!i) {
      titleEl.textContent = 'inspector';
      bodyEl.innerHTML = '';
      bodyEl.appendChild(el('p', 'insp-hint',
        'no instrument selected'));
      return;
    }
    const tabs = tabsFor(i);
    if (!tabs.includes(activeTab)) activeTab = tabs[0];
    const key = `${app.currentInstrumentIdx}:${kindOf(i)}:` +
      `${activeTab}:${i.name}`;
    titleEl.textContent =
      `${i.name}${isPoolInstrument(i) ? ' (pool)' : ''}`;
    tabsEl.innerHTML = '';
    for (const tab of tabs) {
      const btn = el('button',
        'inspector-tab' + (tab === activeTab ? ' active' : ''),
        tab);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected',
        tab === activeTab ? 'true' : 'false');
      btn.addEventListener('click', () => {
        activeTab = tab;
        renderedKey = '';
        refresh();
      });
      tabsEl.appendChild(btn);
    }
    if (key === renderedKey) return;
    renderedKey = key;
    bodyEl.innerHTML = '';
    bodyEl.appendChild(activeTab === 'params'
      ? renderParams(i)
      : activeTab === 'mapping' ? renderMapping(i)
      : renderSample(i));
  }

  function open() {
    openState = true;
    root.hidden = false;
    renderedKey = '';
    refresh();
  }
  function close() {
    openState = false;
    root.hidden = true;
    closeMenu();
  }
  function toggle() {
    if (openState) close(); else open();
  }

  document.getElementById('inspector-close')
    .addEventListener('click', close);
  document.getElementById('inspector-audition')
    .addEventListener('click', () => {
      const i = inst();
      if (!i) return;
      const midi = isMetaInstrument(i) &&
          i.meta.mapping && i.meta.mapping.type === 'kit' &&
          i.meta.mapping.pads && i.meta.mapping.pads[0]
        ? i.meta.mapping.pads[0].note : 48;
      audition(app.currentInstrumentIdx, midi);
    });
  const editBtn = document.getElementById('btn-inst-inspect');
  if (editBtn) editBtn.addEventListener('click', toggle);

  return { refresh, open, close, toggle, openContextMenu };
}
