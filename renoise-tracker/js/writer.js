import { writeZip } from './zip.js';
import { serializeXml, parseXml } from './xml.js';
import { isSynthInstrument, serializeSynthExtension,
  synthGenParams } from './synth.js';
import { generateSampleFromEngine } from './synth-gen.js';
import { isMetaInstrument, serializeMetaExtension,
  resolveMetaNote, resolveChildRef } from './meta.js';
import { flattenChannels, isGroupTrack, noteColumnCount,
  parentIndex, patternTrackType } from './tracks.js';

// live synth instruments carry a baked fallback sample so
// renoise/other trackers (which ignore the TrackistInstrument
// extension and P/Q parameter commands) still hear the notes.
// re-baked from current parameters at every save, so slider
// edits never leave a stale fallback behind. real-renoise
// tolerance of the extension element is unverified; the
// fallback sample is the part other trackers are known to
// play.
function rebakeSynthFallbacks(song) {
  for (const inst of song.instruments) {
    if (!isSynthInstrument(inst)) continue;
    const result = generateSampleFromEngine(inst.synth.engine, {
      ...synthGenParams(inst.synth),
      name: `${inst.name} (fallback)`,
    });
    let samp = inst.samples[0];
    if (!samp) {
      samp = { index: 0, name: result.name, volume: 1, panning: 0.5,
        baseNote: 48, transpose: 0, finetune: 0, loopMode: 'Off',
        loopStart: 0, loopEnd: 0, data: null, audioBuffer: null,
        filePathInZip: '' };
      inst.samples.push(samp);
    }
    samp.name = result.name;
    samp.data = result.wavBytes;
    samp.baseNote = result.baseNote || 48;
    samp.loopMode = result.loopMode || 'Off';
    samp.loopStart = result.loopStart || 0;
    samp.loopEnd = result.loopEnd || 0;
    samp.filePathInZip = '';
  }
}


// meta instruments export with a per-pad baked fallback: one
// sample per mapped pad (kit) or zone (split) in a
// split-mapped instrument — the classic tracker drumkit
// shape — so renoise/other trackers play the kit instead of
// silence. layer bakes its first child full-range. the meta
// extension json rides alongside for trackist re-import.
// real-renoise tolerance of the extension is unverified; the
// split-mapped fallback is the part other trackers play.
function bakeChildSample(song, childRef, transpose, velocity, midi, depth = 0) {
  const childIdx = resolveChildRef(song.instruments, childRef);
  const child = song.instruments[childIdx];
  if (!child || depth > 4) return null;
  if (isMetaInstrument(child)) {
    const hits = resolveMetaNote(song.instruments, childIdx, midi, 1);
    if (!hits.length) return null;
    const hit = hits[0];
    return bakeChildSample(song, hit.child,
      transpose + (hit.midi - midi), velocity * hit.velocity,
      hit.midi, depth + 1);
  }
  if (isSynthInstrument(child)) {
    const result = generateSampleFromEngine(child.synth.engine, {
      ...synthGenParams(child.synth),
      name: `${child.name} (pad)`,
    });
    return {
      name: result.name, data: result.wavBytes,
      baseNote: result.baseNote || 48, transpose, finetune: 0,
      loopMode: result.loopMode || 'Off',
      loopStart: result.loopStart || 0,
      loopEnd: result.loopEnd || 0,
      volume: velocity * (child.volume !== undefined ? child.volume : 1),
      panning: child.panning !== undefined ? child.panning : 0.5,
    };
  }
  const src = (child.samples || []).find((x) => x.data) ||
    (child.samples || [])[0];
  if (!src || !src.data) return null;
  return {
    name: src.name, data: src.data,
    baseNote: src.baseNote, transpose: (src.transpose || 0) + transpose,
    finetune: src.finetune || 0, loopMode: src.loopMode || 'Off',
    loopStart: src.loopStart || 0, loopEnd: src.loopEnd || 0,
    volume: velocity * (src.volume !== undefined ? src.volume : 1),
    panning: src.panning !== undefined ? src.panning : 0.5,
  };
}

function bakeMetaFallbacks(song) {
  for (const inst of song.instruments) {
    if (!isMetaInstrument(inst)) continue;
    const mapping = inst.meta.mapping;
    const samples = [];
    const splitMap = [];
    const addPad = (child, transpose, velocity, midi, from, to) => {
      const samp = bakeChildSample(song, child, transpose, velocity, midi);
      if (!samp) return;
      samp.index = samples.length;
      samp.audioBuffer = null;
      samp.filePathInZip = '';
      samples.push(samp);
      splitMap.push({
        sampleIndex: samp.index, baseNote: samp.baseNote,
        noteStart: from, noteEnd: to,
      });
    };
    if (mapping.type === 'kit') {
      for (const pad of mapping.pads || []) {
        addPad(pad.child, pad.transpose, pad.velocity,
          pad.midi, pad.midi, pad.midi);
      }
    } else if (mapping.type === 'split') {
      for (const zone of mapping.zones || []) {
        addPad(zone.child, zone.transpose, zone.velocity,
          zone.fromMidi, zone.fromMidi, zone.toMidi);
      }
    } else if (mapping.type === 'layer' &&
        (mapping.layers || []).length) {
      const layer = mapping.layers[0];
      addPad(layer.child, layer.transpose, layer.velocity, 48, 0, 119);
    }
    if (samples.length) {
      inst.samples = samples;
      inst.splitMap = splitMap;
    }
  }
}

function syncSynthExtension(inst, instEl, doc, song) {
  const existing = instEl.querySelector('TrackistInstrument');
  let text = serializeSynthExtension(inst) ||
    serializeMetaExtension(inst, song && song.instruments);
  if (inst.pool && inst.poolId) {
    // pool subs export as real instruments; the marker lets
    // re-import restore pool membership (orphans included).
    const data = text ? JSON.parse(text) : { kind: 'pool' };
    data.poolId = inst.poolId;
    text = JSON.stringify(data);
  }
  if (!text) {
    if (existing) instEl.removeChild(existing);
    return;
  }
  if (existing) {
    existing.textContent = text;
  } else {
    const el = doc.createElement('TrackistInstrument');
    el.textContent = text;
    instEl.appendChild(el);
  }
}

export async function writeXrns(song) {
  rebakeSynthFallbacks(song);
  bakeMetaFallbacks(song);
  let doc = song.rawXmlDoc;

  if (!doc) {
    // Generate a fresh XML DOM document for Renoise 2.8 (doc_version 37)
    doc = createDefaultSongXmlDoc(song);
    song.rawXmlDoc = doc;
  } else {
    // Synchronize modifications back into the existing DOM document
    syncModelToXml(song, doc);
  }

  const xmlString = serializeXml(doc);
  const encoder = new TextEncoder();
  const files = {};

  // Add Song.xml
  files['Song.xml'] = encoder.encode(xmlString);

  // Add samples
  song.instruments.forEach((inst, instIdx) => {
    inst.samples.forEach((sample, sampIdx) => {
      if (sample.data && sample.data.byteLength > 0) {
        let zipPath = sample.filePathInZip;
        if (!zipPath) {
          // Construct standard Renoise sample path
          const instFolder = `Instrument${String(instIdx).padStart(2, '0')}${inst.name ? ` (${cleanFileName(inst.name)})` : ''}`;
          const sampName = `Sample${String(sampIdx).padStart(2, '0')}${sample.name ? ` (${cleanFileName(sample.name)})` : ''}`;
          const ext = detectAudioExtension(sample.data) || 'wav';
          zipPath = `SampleData/${instFolder}/${sampName}.${ext}`;
        }
        files[zipPath] = sample.data;
      }
    });
  });

  // Add extra files (if any)
  if (song.extraZipFiles) {
    for (const [path, data] of Object.entries(song.extraZipFiles)) {
      files[path] = data;
    }
  }

  return await writeZip(files);
}

function cleanFileName(str) {
  return str.replace(/[\\/:*?"<>|]/g, '_').trim();
}

function detectAudioExtension(buf) {
  if (buf.length >= 4) {
    if (buf[0] === 0x66 && buf[1] === 0x4C && buf[2] === 0x61 && buf[3] === 0x43) return 'flac';
    if (buf[0] === 0x4F && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) return 'ogg';
    if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return 'wav';
  }
  return 'wav';
}

function syncModelToXml(song, doc) {
  const root = doc.documentElement || doc.querySelector('RenoiseSong') || doc.childNodes.find(c => c.tagName === 'RenoiseSong');
  if (!root) return;

  // Sync GlobalSongData
  const globalNode = root.querySelector('GlobalSongData');
  if (globalNode) {
    const updateText = (tag, val) => {
      let el = globalNode.querySelector(tag);
      if (!el) {
        el = doc.createElement(tag);
        globalNode.appendChild(el);
      }
      el.textContent = String(val);
    };

    updateText('SongName', song.global.songName);
    updateText('Artist', song.global.artist);
    updateText('BeatsPerMin', song.global.bpm);
    updateText('LinesPerBeat', song.global.lpb);
    updateText('TicksPerLine', song.global.tpl);
    updateText('Octave', song.global.octave);
    updateText('SignatureNumerator', song.global.signatureNumerator);
    updateText('SignatureDenominator', song.global.signatureDenominator);
  }

  // Sync Tracks: structure (count/types/order, e.g. after a
  // group edit) rebuilds the node; otherwise fields update in
  // place so device chains and other renoise data survive.
  const tracksNode = root.querySelector('Tracks');
  if (tracksNode) {
    const structureMatches =
      tracksNode.children.length === song.tracks.length &&
      song.tracks.every((track, i) =>
        tracksNode.children[i].tagName === track.type);
    if (!structureMatches) {
      for (const el of [...tracksNode.children]) {
        tracksNode.removeChild(el);
      }
      song.tracks.forEach((track, i) => {
        tracksNode.appendChild(buildTrackElement(song, track, i, doc));
      });
    } else {
      song.tracks.forEach((track, i) => {
        syncTrackElement(song, track, i, tracksNode.children[i], doc);
      });
    }
  }

  // Sync Instruments
  const instsNode = root.querySelector('Instruments');
  if (instsNode) {
    syncInstruments(song, instsNode, doc);
  }

  // Sync PatternSequence (only rebuild if sequence was modified, preserving sections)
  if (song._sequenceDirty) {
    const seqNode = root.querySelector('PatternSequence');
    if (seqNode) {
      const seqEntriesNode = seqNode.querySelector('SequenceEntries');
      if (seqEntriesNode) {
        const existingEntries = seqEntriesNode.querySelectorAll('SequenceEntry');
        for (const e of existingEntries) {
          seqEntriesNode.removeChild(e);
        }
        for (const item of song.sequence) {
          const entryEl = doc.createElement('SequenceEntry');
          const isSectionEl = doc.createElement('IsSectionStart');
          isSectionEl.textContent = item.isSectionStart ? 'true' : 'false';
          entryEl.appendChild(isSectionEl);

          const nameEl = doc.createElement('SectionName');
          nameEl.textContent = item.sectionName || 'Untitled Section';
          entryEl.appendChild(nameEl);

          const patEl = doc.createElement('Pattern');
          const patVal = typeof item === 'number' ? item : (item.pattern !== undefined ? item.pattern : 0);
          patEl.textContent = String(patVal);
          entryEl.appendChild(patEl);

          seqEntriesNode.appendChild(entryEl);
        }
      }
    }
  }

  // Sync Patterns
  const poolNode = root.querySelector('PatternPool');
  if (poolNode) {
    const patternsNode = poolNode.querySelector('Patterns');
    if (patternsNode) {
      song.patterns.forEach((pat, patIdx) => {
        const patEl = patternsNode.children[patIdx];
        if (patEl) {
          const numLinesEl = patEl.querySelector('NumberOfLines');
          if (numLinesEl) numLinesEl.textContent = String(pat.numberOfLines);

          const pTracksNode = patEl.querySelector('Tracks');
          if (pTracksNode) {
            const structureMatches =
              pTracksNode.children.length === pat.tracks.length &&
              pat.tracks.every((pTrack, tIdx) =>
                pTracksNode.children[tIdx].tagName ===
                  patternTrackType(song.tracks[tIdx]));
            if (!structureMatches) {
              for (const el of [...pTracksNode.children]) {
                pTracksNode.removeChild(el);
              }
              pat.tracks.forEach((pTrack, tIdx) => {
                pTracksNode.appendChild(
                  buildPatternTrackElement(pTrack, doc));
              });
            } else {
              pat.tracks.forEach((pTrack, tIdx) => {
                const pTrackEl = pTracksNode.children[tIdx];
                if (pTrackEl) {
                  syncPatternTrackLines(pTrack, pTrackEl, doc);
                }
              });
            }
          }
        }
      });
    }
  }
}

function syncPatternTrackLines(pTrack, pTrackEl, doc) {
  if (!pTrack._dirty) return;

  let linesNode = pTrackEl.querySelector('Lines');
  if (!linesNode) {
    linesNode = doc.createElement('Lines');
    pTrackEl.appendChild(linesNode);
  }

  const existingLineEls = linesNode.querySelectorAll('Line');
  for (const el of existingLineEls) {
    linesNode.removeChild(el);
  }

  const lineIndices = Object.keys(pTrack.lines).map(Number).sort((a, b) => a - b);

  for (const lineIdx of lineIndices) {
    const line = pTrack.lines[lineIdx];
    const hasNotes = line.noteColumns && line.noteColumns.length > 0;
    const hasEffects = line.effectColumns && line.effectColumns.length > 0;

    if (!hasNotes && !hasEffects) continue;

    const lineEl = doc.createElement('Line');
    lineEl.setAttribute('index', String(lineIdx));

    if (hasNotes) {
      const noteColsEl = doc.createElement('NoteColumns');
      for (const nc of line.noteColumns) {
        const ncEl = doc.createElement('NoteColumn');
        if (nc.note && nc.note !== '---') {
          const noteEl = doc.createElement('Note');
          noteEl.textContent = nc.note;
          ncEl.appendChild(noteEl);
        }
        if (nc.instrument && nc.instrument !== '..') {
          const instEl = doc.createElement('Instrument');
          instEl.textContent = nc.instrument;
          ncEl.appendChild(instEl);
        }
        if (nc.volume && nc.volume !== '..') {
          const volEl = doc.createElement('Volume');
          volEl.textContent = nc.volume;
          ncEl.appendChild(volEl);
        }
        if (nc.panning && nc.panning !== '..') {
          const panEl = doc.createElement('Panning');
          panEl.textContent = nc.panning;
          ncEl.appendChild(panEl);
        }
        if (nc.delay && nc.delay !== '..') {
          const delEl = doc.createElement('Delay');
          delEl.textContent = nc.delay;
          ncEl.appendChild(delEl);
        }
        noteColsEl.appendChild(ncEl);
      }
      lineEl.appendChild(noteColsEl);
    }

    if (hasEffects) {
      const effColsEl = doc.createElement('EffectColumns');
      for (const ec of line.effectColumns) {
        const ecEl = doc.createElement('EffectColumn');
        if (ec.number && ec.number !== '00') {
          const numEl = doc.createElement('Number');
          numEl.textContent = ec.number;
          ecEl.appendChild(numEl);
        }
        if (ec.value && ec.value !== '00') {
          const valEl = doc.createElement('Value');
          valEl.textContent = ec.value;
          ecEl.appendChild(valEl);
        }
        effColsEl.appendChild(ecEl);
      }
      lineEl.appendChild(effColsEl);
    }

    linesNode.appendChild(lineEl);
  }
}


// one track element, renoise shape: flat list, group children
// carry GroupNestingLevel 1, visible column counts explicit.
// TrackistTrack extension carries defaultInstrument (unknown
// element to renoise, same contract as TrackistInstrument).
function buildTrackElement(song, track, trackIdx, doc) {
  const isMaster = track.type === 'SequencerMasterTrack';
  const tEl = doc.createElement(track.type);
  tEl.setAttribute('type', track.type);
  const add = (tag, val) => {
    const el = doc.createElement(tag);
    el.textContent = String(val);
    tEl.appendChild(el);
    return el;
  };
  add('Name', track.name);
  add('Color', track.color ||
    (isMaster ? '194,194,168' : '152,229,137'));
  add('State', track.state || 'Active');
  add('Soloed', track.soloed ? 'true' : 'false');
  const noteCols = noteColumnCount(track);
  const noteStates = doc.createElement('NoteColumnStates');
  for (let i = 0; i < Math.max(noteCols, 1); i++) {
    const st = doc.createElement('NoteColumnState');
    st.textContent = 'Active';
    noteStates.appendChild(st);
  }
  tEl.appendChild(noteStates);
  const fxCols = Math.max(0,
    Math.min(8, track.visibleEffectColumns || 1));
  const fxStates = doc.createElement('EffectColumnStates');
  for (let i = 0; i < Math.max(fxCols, 1); i++) {
    const st = doc.createElement('EffectColumnState');
    st.textContent = 'Active';
    fxStates.appendChild(st);
  }
  tEl.appendChild(fxStates);
  add('NumberOfVisibleNoteColumns', noteCols);
  add('NumberOfVisibleEffectColumns', fxCols);
  add('GroupNestingLevel',
    parentIndex(song, trackIdx) >= 0 ? 1 : 0);
  add('Collapsed', track.collapsed ? 'true' : 'false');
  if (Number.isInteger(track.defaultInstrument)) {
    add('TrackistTrack', JSON.stringify(
      { defaultInstrument: track.defaultInstrument }));
  }
  const filterDevsEl = doc.createElement('FilterDevices');
  const devicesEl = doc.createElement('Devices');
  const devType = isMaster ? 'SequencerMasterTrackDevice'
    : isGroupTrack(track) ? 'SequencerGroupTrackDevice'
    : track.type === 'SequencerSendTrack'
      ? 'SequencerSendTrackDevice' : 'SequencerTrackDevice';
  const devEl = doc.createElement(devType);
  devEl.setAttribute('type', devType);
  const devAdd = (tag, val) => {
    const el = doc.createElement(tag);
    el.textContent = String(val);
    devEl.appendChild(el);
  };
  devAdd('IsActive', 'true');
  const panEl = doc.createElement('Panning');
  const panValEl = doc.createElement('Value');
  panValEl.textContent = String(track.panning ?? 0.5);
  panEl.appendChild(panValEl);
  devEl.appendChild(panEl);
  const volEl = doc.createElement('Volume');
  const volValEl = doc.createElement('Value');
  volValEl.textContent = String(track.volume ?? 1.0);
  volEl.appendChild(volValEl);
  devEl.appendChild(volEl);
  devicesEl.appendChild(devEl);
  filterDevsEl.appendChild(devicesEl);
  tEl.appendChild(filterDevsEl);
  return tEl;
}

// in-place field sync for an existing track element: name,
// state, solo, visible columns, nesting, collapsed, device
// volume/panning, extension. direct children only — a bare
// querySelector('Volume') would hit the device element.
function syncTrackElement(song, track, trackIdx, trackEl, doc) {
  const child = (tag) =>
    trackEl.children.find((el) => el.tagName === tag) || null;
  const set = (tag, val) => {
    let el = child(tag);
    if (!el) {
      el = doc.createElement(tag);
      trackEl.appendChild(el);
    }
    el.textContent = String(val);
  };
  set('Name', track.name);
  set('State', track.state || 'Active');
  set('Soloed', track.soloed ? 'true' : 'false');
  set('NumberOfVisibleNoteColumns', noteColumnCount(track));
  set('NumberOfVisibleEffectColumns',
    Math.max(0, Math.min(8, track.visibleEffectColumns || 1)));
  set('GroupNestingLevel',
    parentIndex(song, trackIdx) >= 0 ? 1 : 0);
  set('Collapsed', track.collapsed ? 'true' : 'false');
  const ext = child('TrackistTrack');
  if (Number.isInteger(track.defaultInstrument)) {
    set('TrackistTrack', JSON.stringify(
      { defaultInstrument: track.defaultInstrument }));
  } else if (ext) {
    trackEl.removeChild(ext);
  }
  const devices = trackEl.querySelector('FilterDevices > Devices');
  const device = devices && devices.children[0];
  if (device) {
    const setDev = (tag, val) => {
      const holder = device.children.find(
        (el) => el.tagName === tag);
      const valueEl = holder && holder.children.find(
        (el) => el.tagName === 'Value');
      if (valueEl) valueEl.textContent = String(val);
    };
    setDev('Volume', track.volume ?? 1.0);
    setDev('Panning', track.panning ?? 0.5);
  }
}

function buildPatternTrackElement(pTrack, doc) {
  const pTrackEl = doc.createElement(pTrack.type);
  pTrackEl.setAttribute('type', pTrack.type);
  const aliasEl = doc.createElement('AliasPatternIndex');
  aliasEl.textContent = String(
    pTrack.aliasPatternIndex !== undefined
      ? pTrack.aliasPatternIndex : -1);
  pTrackEl.appendChild(aliasEl);
  const colEnEl = doc.createElement('ColorEnabled');
  colEnEl.textContent = 'false';
  pTrackEl.appendChild(colEnEl);
  const colEl = doc.createElement('Color');
  colEl.textContent = '0,0,0';
  pTrackEl.appendChild(colEl);
  const wasDirty = pTrack._dirty;
  pTrack._dirty = true;
  syncPatternTrackLines(pTrack, pTrackEl, doc);
  pTrack._dirty = wasDirty;
  return pTrackEl;
}

function createDefaultSongXmlDoc(song) {
  const doc = parseXml(`<?xml version="1.0" encoding="UTF-8"?>
<RenoiseSong doc_version="37">
  <GlobalSongData>
    <Octave>${song.global.octave}</Octave>
    <LoopCoeff>4</LoopCoeff>
    <BeatsPerMin>${song.global.bpm}</BeatsPerMin>
    <LinesPerBeat>${song.global.lpb}</LinesPerBeat>
    <TicksPerLine>${song.global.tpl}</TicksPerLine>
    <SignatureNumerator>${song.global.signatureNumerator}</SignatureNumerator>
    <SignatureDenominator>${song.global.signatureDenominator}</SignatureDenominator>
    <SongName>${song.global.songName}</SongName>
    <Artist>${song.global.artist}</Artist>
    <PlaybackEngineVersion>${song.global.playbackEngineVersion}</PlaybackEngineVersion>
  </GlobalSongData>
  <Tracks>
  </Tracks>
  <Instruments>
  </Instruments>
  <PatternPool>
    <Patterns>
    </Patterns>
  </PatternPool>
  <PatternSequence>
    <SequenceEntries>
    </SequenceEntries>
  </PatternSequence>
</RenoiseSong>`);

  const root = doc.documentElement;
  const tracksNode = root.querySelector('Tracks');
  const instsNode = root.querySelector('Instruments');
  const poolNode = root.querySelector('PatternPool > Patterns');
  const seqNode = root.querySelector('PatternSequence > SequenceEntries');

  // Build Tracks
  song.tracks.forEach((t, i) => {
    tracksNode.appendChild(buildTrackElement(song, t, i, doc));
  });

  // Build Instruments
  song.instruments.forEach(inst => {
    instsNode.appendChild(buildInstrumentElement(inst, doc, song));
  });

  // Build Sequence
  song.sequence.forEach(item => {
    const entryEl = doc.createElement('SequenceEntry');
    const isSectionEl = doc.createElement('IsSectionStart');
    isSectionEl.textContent = item.isSectionStart ? 'true' : 'false';
    entryEl.appendChild(isSectionEl);

    const nameEl = doc.createElement('SectionName');
    nameEl.textContent = item.sectionName || 'Untitled Section';
    entryEl.appendChild(nameEl);

    const patEl = doc.createElement('Pattern');
    const patVal = typeof item === 'number' ? item : (item.pattern !== undefined ? item.pattern : 0);
    patEl.textContent = String(patVal);
    entryEl.appendChild(patEl);

    seqNode.appendChild(entryEl);
  });

  // Build Patterns
  song.patterns.forEach(pat => {
    const patEl = doc.createElement('Pattern');
    const numLinesEl = doc.createElement('NumberOfLines');
    numLinesEl.textContent = String(pat.numberOfLines);
    patEl.appendChild(numLinesEl);

    const pTracksNode = doc.createElement('Tracks');
    pat.tracks.forEach((pTrack, tIdx) => {
      pTrack.type = patternTrackType(song.tracks[tIdx]);
      pTracksNode.appendChild(
        buildPatternTrackElement(pTrack, doc));
    });
    patEl.appendChild(pTracksNode);
    poolNode.appendChild(patEl);
  });

  return doc;
}

function syncInstruments(song, instsNode, doc) {
  const currentDomCount = instsNode.children.length;

  song.instruments.forEach((inst, i) => {
    if (i < currentDomCount) {
      const instEl = instsNode.children[i];
      if (instEl) {
        let nameEl = instEl.querySelector('Name');
        if (nameEl && inst.name && nameEl.textContent !== inst.name) {
          nameEl.textContent = inst.name;
        }

        let samplesNode = instEl.querySelector('Samples');
        if (!samplesNode) {
          samplesNode = doc.createElement('Samples');
          instEl.appendChild(samplesNode);
        }
        inst.samples.forEach((samp, sIdx) => {
          if (sIdx >= samplesNode.children.length) {
            samplesNode.appendChild(buildSampleElement(samp, doc));
          } else {
            const sEl = samplesNode.children[sIdx];
            if (sEl) {
              const updateSampProp = (tag, val) => {
                let el = sEl.querySelector(tag);
                if (el && val !== undefined) el.textContent = String(val);
              };
              updateSampProp('Name', samp.name);
              updateSampProp('Volume', samp.volume);
              updateSampProp('Panning', samp.panning);
              updateSampProp('BaseNote', samp.baseNote);
              updateSampProp('Transpose', samp.transpose);
              updateSampProp('Finetune', samp.finetune);
              updateSampProp('LoopMode', samp.loopMode);
              updateSampProp('LoopStart', samp.loopStart);
              updateSampProp('LoopEnd', samp.loopEnd);
            }
          }
        });
        while (samplesNode.children.length > inst.samples.length) {
          samplesNode.removeChild(samplesNode.children[samplesNode.children.length - 1]);
        }
        const oldSplit = instEl.querySelector('SampleSplitMap');
        if (oldSplit) instEl.removeChild(oldSplit);
        instEl.appendChild(buildSplitMapElement(inst, doc));
        syncSynthExtension(inst, instEl, doc, song);
      }
    } else {
      instsNode.appendChild(buildInstrumentElement(inst, doc, song));
    }
  });

  while (instsNode.children.length > song.instruments.length) {
    instsNode.removeChild(instsNode.children[instsNode.children.length - 1]);
  }
}

function buildInstrumentElement(inst, doc, song) {
  const instEl = doc.createElement('Instrument');
  const genTabEl = doc.createElement('ActiveGeneratorTab');
  genTabEl.textContent = 'Samples';
  instEl.appendChild(genTabEl);

  const nameEl = doc.createElement('Name');
  nameEl.textContent = inst.name || '';
  instEl.appendChild(nameEl);

  const samplesNode = doc.createElement('Samples');
  inst.samples.forEach(samp => {
    samplesNode.appendChild(buildSampleElement(samp, doc));
  });
  instEl.appendChild(samplesNode);

  // SampleSplitMap: authored split map (meta per-pad fallback,
  // split instruments) or the classic full-range single sample.
  instEl.appendChild(buildSplitMapElement(inst, doc));

  syncSynthExtension(inst, instEl, doc, song);

  return instEl;
}


function buildSplitMapElement(inst, doc) {
  const splitMapEl = doc.createElement('SampleSplitMap');
  const noteOnMappingsEl = doc.createElement('NoteOnMappings');
  const mappings = (inst.splitMap && inst.splitMap.length)
    ? inst.splitMap
    : [{ sampleIndex: 0,
         baseNote: inst.samples[0] ? inst.samples[0].baseNote : 48,
         noteStart: 0, noteEnd: 119 }];
  for (const m of mappings) {
    const mappingEl = doc.createElement('NoteOnMapping');
    const add = (tag, val) => {
      const el = doc.createElement(tag);
      el.textContent = String(val);
      mappingEl.appendChild(el);
    };
    add('SampleIndex', m.sampleIndex || 0);
    add('BaseNote', m.baseNote !== undefined ? m.baseNote : 48);
    add('NoteStart', m.noteStart !== undefined ? m.noteStart : 0);
    add('NoteEnd', m.noteEnd !== undefined ? m.noteEnd : 119);
    noteOnMappingsEl.appendChild(mappingEl);
  }
  splitMapEl.appendChild(noteOnMappingsEl);
  return splitMapEl;
}

function buildSampleElement(samp, doc) {
  const sEl = doc.createElement('Sample');
  const sNameEl = doc.createElement('Name');
  sNameEl.textContent = samp.name || '';
  const volEl = doc.createElement('Volume');
  volEl.textContent = String(samp.volume !== undefined ? samp.volume : 1.0);
  const panEl = doc.createElement('Panning');
  panEl.textContent = String(samp.panning !== undefined ? samp.panning : 0.5);
  const baseEl = doc.createElement('BaseNote');
  baseEl.textContent = String(samp.baseNote !== undefined ? samp.baseNote : 48);
  const transEl = doc.createElement('Transpose');
  transEl.textContent = String(samp.transpose || 0);
  const fineEl = doc.createElement('Finetune');
  fineEl.textContent = String(samp.finetune || 0);
  const loopModeEl = doc.createElement('LoopMode');
  loopModeEl.textContent = samp.loopMode || 'Off';
  const loopStartEl = doc.createElement('LoopStart');
  loopStartEl.textContent = String(samp.loopStart || 0);
  const loopEndEl = doc.createElement('LoopEnd');
  loopEndEl.textContent = String(samp.loopEnd || 0);

  sEl.appendChild(sNameEl);
  sEl.appendChild(volEl);
  sEl.appendChild(panEl);
  sEl.appendChild(baseEl);
  sEl.appendChild(transEl);
  sEl.appendChild(fineEl);
  sEl.appendChild(loopModeEl);
  sEl.appendChild(loopStartEl);
  sEl.appendChild(loopEndEl);
  return sEl;
}

// formats without split maps (mod/xm/s3m writers take
// samples[0]): flatten meta notes in a cloned song — pattern
// notes on a meta rewrite to the resolved sub instrument
// (kit pad / split zone / first layer), pool subs export as
// real instruments deduplicated by construction. note columns
// and track groups flatten to channels: one channel per note
// column, group volume/panning/mute folded into children,
// effect columns ride the first channel of their track. choke,
// layer stacking, grouping, and column structure do not
// survive; validateSongForExport names those losses. the live
// song is never mutated.
export function flattenForExport(song) {
  const clone = { ...song,
    instruments: song.instruments.map((inst) => ({ ...inst })),
    patterns: song.patterns.map((pat) => ({ ...pat,
      tracks: pat.tracks.map((pTrack) => ({ ...pTrack,
        lines: Object.fromEntries(Object.entries(pTrack.lines || {})
          .map(([k, line]) => [k, { ...line,
            noteColumns: (line.noteColumns || [])
              .map((nc) => ({ ...nc })),
            effectColumns: line.effectColumns || [] }])) })) })) };
  rebakeSynthFallbacks(clone);
  bakeMetaFallbacks(clone);
  for (const pat of clone.patterns) {
    for (const pTrack of pat.tracks) {
      for (const line of Object.values(pTrack.lines)) {
        for (const nc of line.noteColumns) {
          if (!nc.note || nc.note === '---' || nc.note === 'OFF') continue;
          const instIdx = parseInt(nc.instrument, 16);
          const inst = clone.instruments[instIdx];
          if (!isMetaInstrument(inst)) continue;
          const midi = noteNameToMidi(nc.note);
          const hits = resolveMetaNote(clone.instruments, instIdx,
            midi, 1);
          if (hits.length) {
            nc.instrument = hits[0].child.toString(16)
              .toUpperCase().padStart(2, '0');
            nc.note = midiToNoteName(hits[0].midi);
          } else {
            nc.note = '---';
            nc.instrument = '..';
          }
        }
      }
    }
  }
  // expand columns/groups to plain channels + master, pattern
  // tracks aligned 1:1 (the interop writers index pat.tracks
  // by channel).
  const channels = flattenChannels(clone);
  const master = clone.tracks.find(
    (t) => t.type === 'SequencerMasterTrack');
  const flatTracks = channels.map((ch) => {
    const src = clone.tracks[ch.trackIdx];
    return { ...src, name: ch.name, type: 'SequencerTrack',
      parentGroup: null, collapsed: false,
      visibleNoteColumns: 1, volume: ch.volume,
      panning: ch.panning,
      state: ch.muted ? 'Mute' : src.state, soloed: false };
  });
  if (master) flatTracks.push({ ...master });
  clone.patterns = clone.patterns.map((pat) => {
    const flatPatTracks = channels.map((ch, ci) => {
      const src = pat.tracks[ch.trackIdx];
      const lines = {};
      if (src) {
        for (const [lineKey, line] of
            Object.entries(src.lines || {})) {
          const nc = (line.noteColumns || [])[ch.colIdx];
          const effectColumns = ch.colIdx === 0
            ? (line.effectColumns || []) : [];
          const ncEmpty = !nc || !nc.note || nc.note === '---';
          if (!ncEmpty || effectColumns.length) {
            lines[lineKey] = {
              noteColumns: nc ? [nc] : [],
              effectColumns,
            };
          }
        }
      }
      return { trackIndex: ci, type: 'PatternTrack',
        aliasPatternIndex: -1, lines, automations: [] };
    });
    if (master) {
      flatPatTracks.push({ trackIndex: flatPatTracks.length,
        type: 'PatternMasterTrack', aliasPatternIndex: -1,
        lines: {}, automations: [] });
    }
    return { ...pat, tracks: flatPatTracks };
  });
  clone.tracks = flatTracks;
  // sequencerTracks is a getter on Song; the clone is a plain
  // object spread, so define the flattened view explicitly.
  Object.defineProperty(clone, 'sequencerTracks', {
    value: flatTracks.filter(
      (t) => t.type === 'SequencerTrack'),
    configurable: true,
  });
  return clone;
}

const NOTE_NAMES = ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#',
  'G-', 'G#', 'A-', 'A#', 'B-'];
function noteNameToMidi(note) {
  const m = /^([A-G]#?)-?(\d)$/.exec(String(note || ''));
  if (!m) return 48;
  const semi = NOTE_NAMES.indexOf(m[1].length === 1 ? m[1] + '-' : m[1]);
  return semi + parseInt(m[2], 10) * 12;
}
function midiToNoteName(midi) {
  const m = Math.max(0, Math.min(119, midi));
  return NOTE_NAMES[m % 12] + Math.floor(m / 12);
}
