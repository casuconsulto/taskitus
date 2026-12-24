// meta.js — meta instruments (phase 1c) + sub-instrument pool
// (oz, dec 23 2026): a meta instrument triggers sub-instruments
// from a shared pool — membership, not ownership. pool subs
// have stable string ids, no instrument number, and no row in
// the main instrument list; two metas can reference the same
// sub and editing it affects both. mapping shapes: kit (note
// -> pad, choke groups), layer (note -> several subs,
// detune/velocity offsets), split (note range -> sub).
// generator shapes (chord/strum/arp) are designed in
// docs/instrument-system-SPEC.md but not built — they rewrite
// note timing.
//
// song json canonical form: instruments[] (top-level only) +
// instrumentPool[] (full definitions with id); mapping rows
// reference pool ids. legacy children/index references are
// accepted and normalized into the pool by the converter.
// internally pool subs live in song.instruments flagged
// pool:true with poolId, so audio/export index machinery is
// shared; the flag is what keeps them out of the main list,
// pattern columns, and numbering. that internal placement is
// representation, not identity — json/ui/export all speak pool.
//
// meta data as stored on instrument.meta (and in the xrns
// TrackistInstrument extension):
//   {kind:'meta', children:[poolIds],
//    mapping:{type:'kit', pads:[{note:'C-4', child:'<pool-id>',
//                                transpose?, velocity?, choke?}]}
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

// a mapping child reference: pool id string (canonical) or
// legacy top-level index (normalized into the pool on load).
export function childRef(v) {
  if (typeof v === 'string' && v.trim()) return v.trim();
  return intOr(v, -1);
}

export function isPoolInstrument(inst) {
  return !!(inst && inst.pool && inst.poolId);
}

export function poolIndexById(instruments, poolId) {
  // id is identity: a promoted sub keeps its id so metas
  // referencing it keep resolving after promotion.
  return instruments.findIndex(
    (inst) => inst && inst.poolId === poolId);
}

// resolve a mapping child reference to an internal index, or
// -1 when dangling. pool ids win; numeric refs are legacy.
export function resolveChildRef(instruments, ref) {
  if (typeof ref === 'string') return poolIndexById(instruments, ref);
  return Number.isInteger(ref) && instruments[ref] ? ref : -1;
}

export function poolIdForName(name, taken) {
  const base = String(name || 'sub').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'sub';
  let id = base;
  let n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
}

// membership: poolId -> [{metaIdx, metaName}] for every meta
// referencing it (top-level or nested pool meta). orphans are
// pool instruments with no entry here.
export function poolMembership(instruments) {
  const members = new Map();
  instruments.forEach((inst, i) => {
    if (!isMetaInstrument(inst)) return;
    for (const ref of mappingChildren(inst.meta.mapping)) {
      const childIdx = resolveChildRef(instruments, ref);
      const child = instruments[childIdx];
      if (!child || !child.poolId) continue;
      if (!members.has(child.poolId)) members.set(child.poolId, []);
      members.get(child.poolId).push(
        { metaIdx: i, metaName: inst.name });
    }
  });
  return members;
}

export function membershipLabel(instruments, poolId) {
  const owners = poolMembership(instruments).get(poolId) || [];
  return owners.length
    ? `in ${owners.map((o) => o.metaName).join(', ')}`
    : 'orphan — no kit uses it';
}

// first meta (internal index) referencing a pool instrument,
// or -1. pattern entry / sheet / typing address this meta
// when a pool sub is selected for editing.
export function owningMetaIndex(instruments, poolIdx) {
  const inst = instruments[poolIdx];
  if (!isPoolInstrument(inst)) return -1;
  const owners = poolMembership(instruments).get(inst.poolId) || [];
  return owners.length ? owners[0].metaIdx : -1;
}

// promote pool -> top-level: it gains a number and a main-list
// row; metas referencing it keep resolving (pool id lookup
// falls back to the promoted instrument carrying the id).
export function promotePoolInstrument(song, idx) {
  const inst = song.instruments[idx];
  if (!isPoolInstrument(inst)) {
    return { ok: false, error: 'not a pool instrument' };
  }
  inst.pool = false;
  return { ok: true, poolId: inst.poolId };
}

// demote top-level -> pool: refused while pattern columns or
// track defaults reference it by number, naming the count —
// demoting must never silently orphan written notes.
export function demoteToPool(song, idx) {
  const inst = song.instruments[idx];
  if (!inst || isPoolInstrument(inst)) {
    return { ok: false, error: 'not a top-level instrument' };
  }
  let refs = 0;
  for (const pat of song.patterns || []) {
    for (const pTrack of pat.tracks || []) {
      for (const line of Object.values(pTrack.lines || {})) {
        for (const nc of line.noteColumns || []) {
          if (nc.note && nc.note !== '---' &&
              parseInt(nc.instrument, 16) === idx) refs++;
        }
      }
    }
  }
  const defaultTracks = (song.tracks || [])
    .filter((t) => t.defaultInstrument === idx)
    .map((t) => t.name);
  if (refs || defaultTracks.length) {
    return { ok: false, error:
      `"${inst.name}" is referenced by ${refs} pattern note(s)` +
      (defaultTracks.length
        ? ` and track default(s): ${defaultTracks.join(', ')}` : '') +
      ' — clear those first' };
  }
  const taken = new Set(song.instruments
    .filter((i) => i.poolId).map((i) => i.poolId));
  inst.poolId = inst.poolId || poolIdForName(inst.name, taken);
  inst.pool = true;
  return { ok: true, poolId: inst.poolId };
}

// delete a pool instrument: refused while any meta references
// it, naming the kits. orphan deletion splices and remaps
// pattern/default indices above it.
export function deletePoolInstrument(song, idx) {
  const inst = song.instruments[idx];
  if (!isPoolInstrument(inst)) {
    return { ok: false, error: 'not a pool instrument' };
  }
  const owners = poolMembership(song.instruments).get(inst.poolId) || [];
  if (owners.length) {
    return { ok: false, error:
      `"${inst.name}" is in ${owners.map((o) => o.metaName).join(', ')}` +
      ' — remove it from those kits first' };
  }
  song.instruments.splice(idx, 1);
  song.instruments.forEach((inst2, i) => { inst2.index = i; });
  for (const pat of song.patterns || []) {
    for (const pTrack of pat.tracks || []) {
      for (const line of Object.values(pTrack.lines || {})) {
        for (const nc of line.noteColumns || []) {
          const v = parseInt(nc.instrument, 16);
          if (!Number.isNaN(v) && v > idx) {
            nc.instrument = (v - 1).toString(16)
              .toUpperCase().padStart(2, '0');
          }
        }
      }
    }
  }
  for (const track of song.tracks || []) {
    if (track.defaultInstrument > idx) track.defaultInstrument--;
    else if (track.defaultInstrument === idx) {
      delete track.defaultInstrument;
    }
  }
  return { ok: true };
}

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
    ? def.children.map((c) => childRef(c)) : [];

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
        child: childRef(pad.child),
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
        child: childRef(layer.child),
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
        child: childRef(zone.child),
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
// references resolve (pool ids or legacy indices), no
// self-mapping, no cycles, depth cap. returns Map instIdx ->
// [error strings] for invalid metas.
export function validateMetaGraph(instruments) {
  const problems = new Map();
  const add = (i, msg) => {
    if (!problems.has(i)) problems.set(i, []);
    problems.get(i).push(msg);
  };
  instruments.forEach((inst, i) => {
    if (!isMetaInstrument(inst)) return;
    for (const ref of mappingChildren(inst.meta.mapping)) {
      const child = resolveChildRef(instruments, ref);
      if (child === i) add(i, 'maps to itself');
      else if (child < 0) {
        add(i, typeof ref === 'string'
          ? `pool instrument "${ref}" does not exist`
          : `child instrument ${ref} does not exist`);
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
    for (const ref of mappingChildren(inst.meta.mapping)) {
      const child = resolveChildRef(instruments, ref);
      if (child >= 0 && instruments[child]) {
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
  const push = (ref, childMidi, childVel, detuneCents, choke) => {
    const child = resolveChildRef(instruments, ref);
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
        poolId: childInst.poolId || null,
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
  const childName = (ref) => {
    const child = instruments[resolveChildRef(instruments, ref)];
    return child ? (child.name || `instrument ${ref}`)
      : `instrument ${ref}`;
  };
  if (mapping.type === 'kit') {
    return (mapping.pads || []).map((pad, index) => ({
      index, midi: pad.midi, note: pad.note, child: pad.child,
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

// nearest kit pad to a literal note, for audition fallback:
// entering an unmapped note on a kit must not be silent-dead
// (oz, dec 23 2026 — E on the drum channel auditioned
// nothing). audition resolves to the nearest pad at its own
// note, untransposed; ties go to the higher pad (E-4 between
// snare D-4 and closed hat F#4 auditions the hat). playback
// and export stay exact — resolveMetaNote is unchanged, a
// written unmapped note still plays nothing.
export function nearestKitPad(instruments, metaIdx, midi) {
  const pads = metaPads(instruments, metaIdx);
  const inst = instruments[metaIdx];
  if (!isMetaInstrument(inst) ||
      inst.meta.mapping.type !== 'kit' || !pads.length) return null;
  let best = null;
  for (const pad of pads) {
    const distance = Math.abs(pad.midi - midi);
    if (!best || distance < best.distance ||
        (distance === best.distance && pad.midi > best.midi)) {
      best = { ...pad, distance };
    }
  }
  return best;
}

// pad notes are user-selectable (oz, dec 23 2026: "people
// can select their own notes"). remap one kit pad to a new
// note. a note another pad already owns is refused naming
// that pad — never a silent overwrite or swap. pattern
// notes already written are not rewritten; they keep
// addressing whatever pad now owns their note.
export function remapPadNote(instruments, metaIdx, padIndex, newMidi) {
  const inst = instruments[metaIdx];
  if (!isMetaInstrument(inst) ||
      inst.meta.mapping.type !== 'kit') {
    return { ok: false, error: 'not a kit' };
  }
  const pads = inst.meta.mapping.pads || [];
  const pad = pads[padIndex];
  if (!pad) return { ok: false, error: `no pad ${padIndex}` };
  const midi = Math.round(Number(newMidi));
  if (!Number.isFinite(midi) || midi < 0 || midi > 119) {
    return { ok: false, error: `${newMidi} is not a note` };
  }
  const label = metaPads(instruments, metaIdx)[padIndex].label;
  if (midi === pad.midi) {
    return { ok: true, unchanged: true, label,
      note: pad.note, midi };
  }
  const conflictIndex = pads.findIndex(
    (p, i) => i !== padIndex && p.midi === midi);
  if (conflictIndex >= 0) {
    const conflict = metaPads(instruments, metaIdx)[conflictIndex];
    return { ok: false, conflictIndex,
      error: `${midiNoteToString(midi)} is already the ` +
        `${conflict.label} pad — remap refused` };
  }
  const from = pad.note;
  pad.midi = midi;
  pad.note = midiNoteToString(midi);
  return { ok: true, label, from, note: pad.note, midi };
}

// ---- xrns extension ----

export function serializeMetaExtension(inst, instruments) {
  if (!isMetaInstrument(inst)) return null;
  const data = { ...inst.meta };
  if (instruments) {
    // pool id -> exported instrument index, so re-import can
    // re-flag the subs (export writes them as real instruments,
    // deduplicated: a shared sub is one entry).
    data.pool = mappingChildren(inst.meta.mapping)
      .filter((ref) => typeof ref === 'string')
      .map((id) => ({ id, index: poolIndexById(instruments, id) }))
      .filter((e) => e.index >= 0);
  }
  return JSON.stringify(data);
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
    if (Array.isArray(data.pool)) filled.pool = data.pool;
    return filled;
  } catch (e) {
    return null;
  }
}
