// meta.js — meta instruments (phase 1c): an instrument that
// triggers other instruments. children are ordinary entries in
// the song's instrument list (live drum, live subtractive,
// baked synth, sample); the meta instrument owns no audio of
// its own. mapping shapes: kit (note -> child pad, choke
// groups), layer (note -> several children, detune/velocity
// offsets), split (note range -> child). generator shapes
// (chord/strum/arp) are designed in docs/instrument-system-
// SPEC.md but not built — they rewrite note timing.
//
// meta data as stored on instrument.meta (and in the xrns
// TrackistInstrument extension):
//   {kind:'meta', children:[indices],
//    mapping:{type:'kit', pads:[{note:'C-4', child, transpose?,
//                                velocity?, choke?}]}
//          | {type:'layer', layers:[{child, transpose?,
//                                detuneCents?, velocity?}]}
//          | {type:'split', zones:[{from:'C-0', to:'B-2', child,
//                                transpose?, velocity?}]},
//    params:{velocityCurve, layerMix}, paramOrder:[...]}
// params are schema parameters (js/instrument-schema.js
// META_PARAMS): typed, stable ids, P/Q-addressable.
import { META_PARAMS, META_MAPPING_TYPES } from './instrument-schema.js';
import { stringToMidiNote, midiNoteToString } from './model.js';

export const META_DEPTH_CAP = 4;

export function isMetaInstrument(inst) {
  return !!(inst && inst.kind === 'meta' && inst.meta &&
    inst.meta.mapping);
}

const clamp01 = (v, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : dflt;
};
const intOr = (v, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? n : dflt;
};

// normalize an authored meta definition (song json / xrns
// extension) into stored meta data. structural problems are
// collected as named errors, not thrown: the converter
// degrades an invalid meta to the fallback saw with a warning,
// mcp validation rejects before it ever gets here.
export function makeMetaData(def = {}) {
  const errors = [];
  const mappingIn = (def.mapping && typeof def.mapping === 'object')
    ? def.mapping : {};
  const type = mappingIn.type;
  if (!META_MAPPING_TYPES.includes(type)) {
    errors.push(`unknown mapping type ${JSON.stringify(type)}`);
  }
  const children = Array.isArray(def.children)
    ? def.children.map((c) => intOr(c, -1)) : [];

  let mapping = { type: type || 'kit' };
  if (type === 'kit') {
    const pads = [];
    for (const pad of (Array.isArray(mappingIn.pads)
        ? mappingIn.pads : [])) {
      if (!pad || typeof pad !== 'object') continue;
      const midi = typeof pad.note === 'number'
        ? pad.note : stringToMidiNote(String(pad.note || ''));
      if (midi < 0 || midi > 119) {
        errors.push(`pad note ${JSON.stringify(pad.note)} is not a note`);
        continue;
      }
      pads.push({
        note: midiNoteToString(midi),
        midi,
        child: intOr(pad.child, -1),
        transpose: intOr(pad.transpose, 0),
        velocity: clamp01(pad.velocity, 1),
        ...(pad.choke ? { choke: String(pad.choke) } : {}),
      });
    }
    mapping = { type, pads };
  } else if (type === 'layer') {
    const layers = [];
    for (const layer of (Array.isArray(mappingIn.layers)
        ? mappingIn.layers : [])) {
      if (!layer || typeof layer !== 'object') continue;
      layers.push({
        child: intOr(layer.child, -1),
        transpose: intOr(layer.transpose, 0),
        detuneCents: intOr(layer.detuneCents, 0),
        velocity: clamp01(layer.velocity, 1),
      });
    }
    mapping = { type, layers };
  } else if (type === 'split') {
    const zones = [];
    for (const zone of (Array.isArray(mappingIn.zones)
        ? mappingIn.zones : [])) {
      if (!zone || typeof zone !== 'object') continue;
      const from = typeof zone.from === 'number'
        ? zone.from : stringToMidiNote(String(zone.from || ''));
      const to = typeof zone.to === 'number'
        ? zone.to : stringToMidiNote(String(zone.to || ''));
      if (from < 0 || to < 0 || from > to) {
        errors.push(
          `split zone ${JSON.stringify(zone.from)}..` +
          `${JSON.stringify(zone.to)} is not a note range`);
        continue;
      }
      zones.push({
        from: midiNoteToString(from), to: midiNoteToString(to),
        fromMidi: from, toMidi: to,
        child: intOr(zone.child, -1),
        transpose: intOr(zone.transpose, 0),
        velocity: clamp01(zone.velocity, 1),
      });
    }
    mapping = { type, zones };
  }

  const params = {};
  for (const def2 of META_PARAMS) {
    const v = def.params ? Number(def.params[def2.id]) : NaN;
    params[def2.id] = Number.isFinite(v)
      ? Math.max(def2.min, Math.min(def2.max, v)) : def2.default;
  }
  // children list is derived from the mapping when not authored
  // explicitly; authored children stay as declared.
  const mappedChildren = mappingChildren(mapping);
  return {
    data: {
      kind: 'meta',
      children: children.length ? children : mappedChildren,
      mapping,
      params,
      paramOrder: META_PARAMS.map((p) => p.id),
    },
    errors,
  };
}

export function mappingChildren(mapping) {
  if (!mapping) return [];
  const rows = mapping.pads || mapping.layers || mapping.zones || [];
  return [...new Set(rows.map((r) => r.child))];
}

// validate the meta graph over a song's instruments: child
// indices resolve, no self-mapping, no cycles, depth cap.
// returns Map instIdx -> [error strings] for invalid metas.
export function validateMetaGraph(instruments) {
  const problems = new Map();
  const add = (i, msg) => {
    if (!problems.has(i)) problems.set(i, []);
    problems.get(i).push(msg);
  };
  instruments.forEach((inst, i) => {
    if (!isMetaInstrument(inst)) return;
    for (const child of mappingChildren(inst.meta.mapping)) {
      if (child === i) add(i, 'maps to itself');
      else if (!instruments[child]) {
        add(i, `child instrument ${child} does not exist`);
      }
    }
    if (!mappingChildren(inst.meta.mapping).length) {
      add(i, 'mapping has no children');
    }
  });
  // cycle + depth: walk each meta's child graph
  const depthOf = (i, seen) => {
    const inst = instruments[i];
    if (!isMetaInstrument(inst)) return 0;
    if (seen.has(i)) return Infinity;
    seen.add(i);
    let max = 0;
    for (const child of mappingChildren(inst.meta.mapping)) {
      if (instruments[child]) {
        max = Math.max(max, depthOf(child, new Set(seen)));
      }
    }
    return max + 1;
  };
  instruments.forEach((inst, i) => {
    if (!isMetaInstrument(inst)) return;
    const depth = depthOf(i, new Set());
    if (!Number.isFinite(depth)) add(i, 'meta cycle');
    else if (depth > META_DEPTH_CAP) {
      add(i, `meta nesting depth ${depth} exceeds cap ${META_DEPTH_CAP}`);
    }
  });
  return problems;
}

// velocity curve: 0.5 linear, below softer, above harder.
export function applyVelocityCurve(velocity, curve) {
  const v = clamp01(velocity, 1);
  const exponent = Math.pow(2, 1 - 2 * clamp01(curve, 0.5));
  return Math.pow(v, exponent);
}

// resolve one note on a meta instrument to child note-ons:
// [{child, midi, velocity, detuneCents, chokeKey}]. nested
// metas resolve recursively (depth-capped; validation should
// have caught cycles, the cap here is belt and braces).
// unmapped kit pad / out-of-zone split note -> [] (silent).
// runtimeParams: P/Q runtime overrides for this meta.
export function resolveMetaNote(instruments, metaIdx, midi,
    velocity = 1, runtimeParams = {}, depth = 0) {
  const inst = instruments[metaIdx];
  if (!isMetaInstrument(inst) || depth > META_DEPTH_CAP) return [];
  const params = { ...inst.meta.params, ...runtimeParams };
  const vel = applyVelocityCurve(velocity, params.velocityCurve);
  const mapping = inst.meta.mapping;
  const hits = [];
  const push = (child, childMidi, childVel, detuneCents, choke) => {
    const childInst = instruments[child];
    if (!childInst) return;
    if (isMetaInstrument(childInst)) {
      for (const sub of resolveMetaNote(instruments, child,
          childMidi, childVel, {}, depth + 1)) {
        hits.push({ ...sub,
          detuneCents: (sub.detuneCents || 0) + (detuneCents || 0),
          chokeKey: sub.chokeKey ||
            (choke ? `${metaIdx}:${choke}` : null) });
      }
    } else {
      hits.push({
        child,
        midi: Math.max(0, Math.min(119, childMidi)),
        velocity: clamp01(childVel, 1),
        detuneCents: detuneCents || 0,
        chokeKey: choke ? `${metaIdx}:${choke}` : null,
      });
    }
  };
  if (mapping.type === 'kit') {
    const pad = (mapping.pads || []).find((p) => p.midi === midi);
    if (pad) {
      push(pad.child, midi + pad.transpose,
        vel * pad.velocity, 0, pad.choke);
    }
  } else if (mapping.type === 'layer') {
    for (const layer of (mapping.layers || [])) {
      push(layer.child, midi + layer.transpose,
        vel * layer.velocity * params.layerMix,
        layer.detuneCents, null);
    }
  } else if (mapping.type === 'split') {
    const zone = (mapping.zones || [])
      .find((z) => midi >= z.fromMidi && midi <= z.toMidi);
    if (zone) {
      push(zone.child, midi + zone.transpose,
        vel * zone.velocity, 0, null);
    }
  }
  return hits;
}

// pad list for the touch pads view: one entry per playable
// pad/zone/layer, labelled with note + child name + choke
// group (never color alone).
export function metaPads(instruments, metaIdx) {
  const inst = instruments[metaIdx];
  if (!isMetaInstrument(inst)) return [];
  const mapping = inst.meta.mapping;
  const childName = (child) => instruments[child]
    ? (instruments[child].name || `instrument ${child}`)
    : `instrument ${child}`;
  if (mapping.type === 'kit') {
    return (mapping.pads || []).map((pad) => ({
      midi: pad.midi, note: pad.note, child: pad.child,
      label: childName(pad.child),
      choke: pad.choke || null,
    }));
  }
  if (mapping.type === 'split') {
    return (mapping.zones || []).map((zone) => ({
      midi: Math.max(0, Math.min(119,
        Math.round((zone.fromMidi + zone.toMidi) / 2))),
      note: `${zone.from}..${zone.to}`, child: zone.child,
      label: childName(zone.child), choke: null,
    }));
  }
  // layer: the whole stack is one pad at C-4
  return [{
    midi: 48, note: 'C-4', child: metaIdx,
    label: (mapping.layers || [])
      .map((l) => childName(l.child)).join(' + '),
    choke: null,
  }];
}

// ---- xrns extension ----

export function serializeMetaExtension(inst) {
  if (!isMetaInstrument(inst)) return null;
  return JSON.stringify(inst.meta);
}

export function parseMetaExtension(text) {
  if (!text) return null;
  try {
    const data = JSON.parse(text);
    if (!data || data.kind !== 'meta' || !data.mapping) return null;
    const { data: filled, errors } = makeMetaData(data);
    if (errors.length) return null;
    if (Array.isArray(data.paramOrder)) {
      filled.paramOrder = data.paramOrder
        .filter((id) => META_PARAMS.some((p) => p.id === id));
    }
    return filled;
  } catch (e) {
    return null;
  }
}
