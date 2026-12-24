import { writeZip } from './zip.js';
import { serializeXml, parseXml } from './xml.js';
import { isSynthInstrument, serializeSynthExtension,
  synthGenParams } from './synth.js';
import { generateSampleFromEngine } from './synth-gen.js';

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

function syncSynthExtension(inst, instEl, doc) {
  const existing = instEl.querySelector('TrackistInstrument');
  const text = serializeSynthExtension(inst);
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

  // Sync Tracks basic properties
  const tracksNode = root.querySelector('Tracks');
  if (tracksNode) {
    song.tracks.forEach((track, i) => {
      const trackEl = tracksNode.children[i];
      if (trackEl) {
        const updateText = (tag, val) => {
          let el = trackEl.querySelector(tag);
          if (el) el.textContent = String(val);
        };
        updateText('Name', track.name);
        updateText('State', track.state);
        updateText('Soloed', track.soloed ? 'true' : 'false');
      }
    });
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
            pat.tracks.forEach((pTrack, tIdx) => {
              const pTrackEl = pTracksNode.children[tIdx];
              if (pTrackEl) {
                syncPatternTrackLines(pTrack, pTrackEl, doc);
              }
            });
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
  song.tracks.forEach(t => {
    const isMaster = t.type === 'SequencerMasterTrack';
    const tEl = doc.createElement(t.type);
    tEl.setAttribute('type', t.type);

    const nameEl = doc.createElement('Name');
    nameEl.textContent = t.name;
    const colorEl = doc.createElement('Color');
    colorEl.textContent = t.color || (isMaster ? '194,194,168' : '152,229,137');
    const stateEl = doc.createElement('State');
    stateEl.textContent = t.state;
    tEl.appendChild(nameEl);
    tEl.appendChild(colorEl);
    tEl.appendChild(stateEl);

    // Track FilterDevices (required by Renoise DSP engine)
    const filterDevsEl = doc.createElement('FilterDevices');
    const devicesEl = doc.createElement('Devices');
    const devType = isMaster ? 'SequencerMasterTrackDevice' : 'SequencerTrackDevice';
    const devEl = doc.createElement(devType);
    devEl.setAttribute('type', devType);

    const isActEl = doc.createElement('IsActive');
    isActEl.textContent = 'true';
    const panEl = doc.createElement('Panning');
    const panValEl = doc.createElement('Value');
    panValEl.textContent = String(t.panning || 0.5);
    panEl.appendChild(panValEl);

    const volEl = doc.createElement('Volume');
    const volValEl = doc.createElement('Value');
    volValEl.textContent = String(t.volume || 1.0);
    volEl.appendChild(volValEl);

    devEl.appendChild(isActEl);
    devEl.appendChild(panEl);
    devEl.appendChild(volEl);
    devicesEl.appendChild(devEl);
    filterDevsEl.appendChild(devicesEl);
    tEl.appendChild(filterDevsEl);

    tracksNode.appendChild(tEl);
  });

  // Build Instruments
  song.instruments.forEach(inst => {
    instsNode.appendChild(buildInstrumentElement(inst, doc));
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
    pat.tracks.forEach(pTrack => {
      const pTrackEl = doc.createElement(pTrack.type);
      pTrackEl.setAttribute('type', pTrack.type);

      const aliasEl = doc.createElement('AliasPatternIndex');
      aliasEl.textContent = String(pTrack.aliasPatternIndex !== undefined ? pTrack.aliasPatternIndex : -1);
      pTrackEl.appendChild(aliasEl);

      const colEnEl = doc.createElement('ColorEnabled');
      colEnEl.textContent = 'false';
      pTrackEl.appendChild(colEnEl);

      const colEl = doc.createElement('Color');
      colEl.textContent = '0,0,0';
      pTrackEl.appendChild(colEl);

      pTrack._dirty = true;
      syncPatternTrackLines(pTrack, pTrackEl, doc);
      pTracksNode.appendChild(pTrackEl);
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
        syncSynthExtension(inst, instEl, doc);
      }
    } else {
      instsNode.appendChild(buildInstrumentElement(inst, doc));
    }
  });

  while (instsNode.children.length > song.instruments.length) {
    instsNode.removeChild(instsNode.children[instsNode.children.length - 1]);
  }
}

function buildInstrumentElement(inst, doc) {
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

  // SampleSplitMap
  const splitMapEl = doc.createElement('SampleSplitMap');
  const noteOnMappingsEl = doc.createElement('NoteOnMappings');
  const mappingEl = doc.createElement('NoteOnMapping');
  const sIdxEl = doc.createElement('SampleIndex');
  sIdxEl.textContent = '0';
  const bNoteEl = doc.createElement('BaseNote');
  bNoteEl.textContent = inst.samples[0] ? String(inst.samples[0].baseNote) : '48';
  const nStartEl = doc.createElement('NoteStart');
  nStartEl.textContent = '0';
  const nEndEl = doc.createElement('NoteEnd');
  nEndEl.textContent = '119';
  mappingEl.appendChild(sIdxEl);
  mappingEl.appendChild(bNoteEl);
  mappingEl.appendChild(nStartEl);
  mappingEl.appendChild(nEndEl);
  noteOnMappingsEl.appendChild(mappingEl);
  splitMapEl.appendChild(noteOnMappingsEl);
  instEl.appendChild(splitMapEl);

  syncSynthExtension(inst, instEl, doc);

  return instEl;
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
