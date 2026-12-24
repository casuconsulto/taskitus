import { readZip } from './zip.js';
import { parseXml } from './xml.js';
import { Song, Track, Instrument, Sample, Pattern, PatternTrack, PatternLine, NoteColumn, EffectColumn, SequenceEntry } from './model.js';
import { parseSynthExtension } from './synth.js';
import { parseMetaExtension, validateMetaGraph, makeMetaData,
  poolIdForName, mappingChildren } from './meta.js';
import { detectAudioFormat, wavToPcm } from './interop/wav-helper.js';
import { normalizeGroups } from './tracks.js';

// Finite-number helpers: corrupt Song.xml values must fall back
// or clamp, never propagate NaN/huge counts into render/audio.
const num = (v, def) => { const n = parseFloat(v); return Number.isFinite(n) ? n : def; };
const int = (v, def) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : def; };
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export async function readXrns(zipBuffer) {
  // Sample entries are recoverable: a corrupt/missing sample
  // skips that sample with a warning, the song still loads.
  // Song.xml/container corruption is fatal (named error).
  const { files, errors: zipErrors } = await readZip(zipBuffer, {
    collectErrors: true,
    recoverable: (name) => name.startsWith('SampleData/'),
  });
  if (!files['Song.xml']) {
    throw new Error('invalid .xrns file: Song.xml not found in archive');
  }

  const decoder = new TextDecoder('utf-8');
  const xmlStr = decoder.decode(files['Song.xml']);
  if (!xmlStr.trim()) {
    throw new Error('invalid .xrns file: Song.xml is empty');
  }
  const doc = parseXml(xmlStr);
  const root = doc.documentElement || doc.querySelector('RenoiseSong') ||
    Array.from(doc.childNodes || []).find(c => c.tagName === 'RenoiseSong');

  if (!root || root.tagName !== 'RenoiseSong') {
    const seen = root ? `<${root.tagName}>` : 'no root element';
    throw new Error(`invalid .xrns file: Song.xml is corrupt (expected <RenoiseSong>, found ${seen})`);
  }

  const song = new Song();
  song.rawXmlDoc = doc;
  song.docVersion = int(root.getAttribute('doc_version') || '37', 37);
  for (const e of zipErrors) {
    song.loadWarnings.push(`skipped corrupt sample entry ${e.message}`);
  }

  // Parse GlobalSongData
  const globalNode = root.querySelector('GlobalSongData');
  if (globalNode) {
    const getText = (tag, def) => {
      const el = globalNode.querySelector(tag);
      return el && el.textContent.trim() ? el.textContent.trim() : def;
    };
    song.global.songName = getText('SongName', 'Untitled');
    song.global.artist = getText('Artist', 'Unknown');
    song.global.bpm = clamp(num(getText('BeatsPerMin', '120'), 120), 20, 999);
    song.global.lpb = clamp(int(getText('LinesPerBeat', '4'), 4), 1, 32);
    song.global.tpl = clamp(int(getText('TicksPerLine', '12'), 12), 1, 16);
    song.global.octave = clamp(int(getText('Octave', '4'), 4), 0, 9);
    song.global.signatureNumerator = clamp(int(getText('SignatureNumerator', '4'), 4), 1, 32);
    song.global.signatureDenominator = clamp(int(getText('SignatureDenominator', '4'), 4), 1, 32);
    song.global.playbackEngineVersion = int(getText('PlaybackEngineVersion', '5'), 5);
  }

  // Parse Tracks
  const tracksNode = root.querySelector('Tracks');
  if (tracksNode) {
    for (const trackEl of tracksNode.children) {
      const type = trackEl.tagName; // SequencerTrack, SequencerGroupTrack, SequencerMasterTrack, SequencerSendTrack
      const getText = (tag, def) => {
        const el = trackEl.querySelector(tag);
        return el && el.textContent.trim() ? el.textContent.trim() : def;
      };

      const track = new Track(getText('Name', type), type);
      track.color = getText('Color', '152,229,137');
      track.state = getText('State', 'Active');
      track.soloed = getText('Soloed', 'false') === 'true';
      track.rawNode = trackEl;

      // visible columns: NumberOfVisible* is authoritative;
      // the state lists carry every column renoise knows
      // (demo.xrns: 7 visible of 12 states). fall back to the
      // state count only when the number is absent.
      const visNote = trackEl.querySelector(
        'NumberOfVisibleNoteColumns');
      const noteStates = trackEl.querySelector('NoteColumnStates');
      if (visNote) {
        track.visibleNoteColumns = clamp(
          int(visNote.textContent.trim(), 1), 0, 12);
      } else if (noteStates) {
        track.visibleNoteColumns = clamp(
          noteStates.querySelectorAll('NoteColumnState').length,
          1, 12);
      }
      if (type === 'SequencerTrack') {
        track.visibleNoteColumns =
          Math.max(1, track.visibleNoteColumns || 1);
      }
      const visFx = trackEl.querySelector(
        'NumberOfVisibleEffectColumns');
      const effectStates = trackEl.querySelector('EffectColumnStates');
      if (visFx) {
        track.visibleEffectColumns = clamp(
          int(visFx.textContent.trim(), 1), 0, 8);
      } else if (effectStates) {
        track.visibleEffectColumns = clamp(
          effectStates.querySelectorAll('EffectColumnState').length,
          1, 8);
      }
      track.collapsed =
        getText('Collapsed', 'false') === 'true';
      // group nesting: flat list, children carry level 1 and
      // belong to the most recent group track.
      track._nestingLevel = int(
        getText('GroupNestingLevel', '0'), 0);
      // mixer volume/panning live on the track device.
      const device = trackEl.querySelector(
        'FilterDevices > Devices > *');
      if (device) {
        const devText = (tag, def) => {
          const el = device.querySelector(`${tag} > Value`);
          return el && el.textContent.trim()
            ? el.textContent.trim() : def;
        };
        track.volume = clamp(num(devText('Volume', '1'), 1), 0, 4);
        track.panning = clamp(num(devText('Panning', '0.5'), 0.5),
          0, 1);
      }
      // trackist extension: defaultInstrument (unknown element
      // to renoise, same contract as TrackistInstrument).
      const extEl = trackEl.querySelector('TrackistTrack');
      if (extEl) {
        try {
          const ext = JSON.parse(extEl.textContent);
          if (Number.isInteger(ext.defaultInstrument)) {
            track.defaultInstrument = ext.defaultInstrument;
          }
        } catch (e) { /* not json: ignore */ }
      }

      song.tracks.push(track);
    }
  }

  // resolve group parents from nesting levels, then normalize
  // (contiguity, one level) with named warnings.
  {
    let currentGroup = -1;
    song.tracks.forEach((track, i) => {
      if (track.type === 'SequencerGroupTrack') {
        currentGroup = i;
        track.parentGroup = null;
      } else if (track._nestingLevel > 0 && currentGroup >= 0 &&
          track.type === 'SequencerTrack') {
        track.parentGroup = currentGroup;
      } else {
        track.parentGroup = null;
        if (track.type !== 'SequencerTrack') currentGroup = -1;
      }
      delete track._nestingLevel;
    });
    for (const message of normalizeGroups(song)) {
      song.loadWarnings.push(message);
    }
  }

  // Helper to find sample file in ZIP files. Indices are
  // parsed exactly (Instrument01 must not match Instrument010).
  const findSampleData = (instIdx, sampIdx) => {
    for (const [path, data] of Object.entries(files)) {
      const m = path.match(/^SampleData\/Instrument(\d+)(?:\s|\(|\/)/);
      if (!m || parseInt(m[1], 10) !== instIdx) continue;
      const parts = path.split('/');
      const sm = parts[2] && parts[2].match(/^Sample(\d+)(?:\s|\(|\.)/);
      if (sm && parseInt(sm[1], 10) === sampIdx) return { path, data };
    }
    return null;
  };

  // Parse Instruments
  const instsNode = root.querySelector('Instruments');
  if (instsNode) {
    const instEls = instsNode.querySelectorAll('Instrument');
    instEls.forEach((instEl, instIdx) => {
      const getText = (parent, tag, def) => {
        const el = parent.querySelector(tag);
        return el && el.textContent.trim() ? el.textContent.trim() : def;
      };

      const name = getText(instEl, 'Name', `Instrument ${instIdx}`);
      const instrument = new Instrument(name, instIdx);
      instrument.rawNode = instEl;

      // live synth / meta extension (unknown element to
      // renoise; the baked fallback samples below are what
      // other trackers play — real-renoise tolerance of the
      // extension is unverified)
      const extEl = instEl.querySelector('TrackistInstrument');
      const synth = extEl ? parseSynthExtension(extEl.textContent) : null;
      const meta = !synth && extEl
        ? parseMetaExtension(extEl.textContent) : null;
      // pool marker: exported pool subs are real instruments
      // carrying their pool id in the extension.
      if (extEl) {
        try {
          const ext = JSON.parse(extEl.textContent);
          if (ext && typeof ext.poolId === 'string') {
            instrument.pool = true;
            instrument.poolId = ext.poolId;
          }
        } catch (e) { /* not json: plain extension, ignore */ }
      }
      if (synth) {
        instrument.kind = 'synth';
        instrument.synth = synth;
      } else if (meta) {
        instrument.kind = 'meta';
        instrument.meta = meta;
      }

      const samplesNode = instEl.querySelector('Samples');
      if (samplesNode) {
        const sampleEls = samplesNode.querySelectorAll('Sample');
        sampleEls.forEach((sampleEl, sampIdx) => {
          const sName = getText(sampleEl, 'Name', `Sample ${sampIdx}`);
          const sample = new Sample(sName, sampIdx);
          sample.rawNode = sampleEl;
          sample.fileName = getText(sampleEl, 'FileName', '');
          sample.volume = clamp(num(getText(sampleEl, 'Volume', '1.0'), 1.0), 0, 4);
          sample.panning = clamp(num(getText(sampleEl, 'Panning', '0.5'), 0.5), 0, 1);
          sample.baseNote = clamp(int(getText(sampleEl, 'BaseNote', '48'), 48), 0, 119);
          sample.transpose = clamp(int(getText(sampleEl, 'Transpose', '0'), 0), -120, 120);
          sample.finetune = clamp(int(getText(sampleEl, 'Finetune', '0'), 0), -128, 128);
          sample.loopMode = getText(sampleEl, 'LoopMode', 'Off');
          sample.loopStart = Math.max(0, int(getText(sampleEl, 'LoopStart', '0'), 0));
          sample.loopEnd = Math.max(0, int(getText(sampleEl, 'LoopEnd', '0'), 0));
          sample.beatSyncIsActive = getText(sampleEl, 'BeatSyncIsActive', 'false') === 'true';
          sample.beatSyncLines = clamp(int(getText(sampleEl, 'BeatSyncLines', '16'), 16), 1, 512);

          const found = findSampleData(instIdx, sampIdx);
          if (found) {
            sample.filePathInZip = found.path;
            sample.data = found.data;
            // Validate WAV headers now (FLAC/OGG/MP3 decode at
            // audio time); a corrupt sample is skipped with a
            // warning, the song still loads.
            const fmt = detectAudioFormat(found.data);
            if (fmt === 'wav') {
              const probe = wavToPcm(found.data);
              if (probe.error || probe.pcm16.length === 0) {
                sample.loadError = probe.error || 'WAV sample has no audio frames';
                song.loadWarnings.push(
                  `skipped sample "${sName}" (instrument ${instIdx}): ${sample.loadError}`);
              } else if (probe.warning) {
                song.loadWarnings.push(`sample "${sName}" (instrument ${instIdx}): ${probe.warning}`);
              }
            } else if (fmt === 'unknown' && found.data.length > 0) {
              sample.loadError = 'unrecognized sample format';
              song.loadWarnings.push(
                `skipped sample "${sName}" (instrument ${instIdx}): unrecognized sample format in ${found.path}`);
            }
          } else if (sample.fileName || (sName && !/^Sample \d+$/.test(sName))) {
            // A named sample with no entry in the archive is a
            // real loss; empty placeholder samples (demo.xrns
            // instruments 1-7) stay quiet.
            sample.loadError = 'sample data missing from archive';
            song.loadWarnings.push(
              `skipped sample "${sName}" (instrument ${instIdx}): sample data missing from archive`);
          }

          instrument.addSample(sample);
        });
      }

      // Parse SampleSplitMap
      const splitMapNode = instEl.querySelector('SampleSplitMap');
      if (splitMapNode) {
        // NoteOnMapping sits under NoteOnMappings; xml.js
        // querySelectorAll matches direct children only.
        const mappingsNode =
          splitMapNode.querySelector('NoteOnMappings') || splitMapNode;
        const noteOnMappings =
          mappingsNode.querySelectorAll('NoteOnMapping');
        for (const mappingEl of noteOnMappings) {
          instrument.splitMap.push({
            sampleIndex: clamp(int(getText(mappingEl, 'SampleIndex', '0'), 0), 0, 255),
            baseNote: clamp(int(getText(mappingEl, 'BaseNote', '48'), 48), 0, 119),
            noteStart: clamp(int(getText(mappingEl, 'NoteStart', '0'), 0), 0, 119),
            noteEnd: clamp(int(getText(mappingEl, 'NoteEnd', '119'), 119), 0, 119),
            velocityStart: clamp(int(getText(mappingEl, 'VelocityStart', '0'), 0), 0, 127),
            velocityEnd: clamp(int(getText(mappingEl, 'VelocityEnd', '127'), 127), 0, 127),
            useEnvelopes: getText(mappingEl, 'UseEnvelopes', 'true') === 'true'
          });
        }
      }

      song.instruments.push(instrument);
    });
  }

  // pool restore: meta extensions carry pool id -> exported
  // index; legacy extensions reference child indices, which
  // normalize into the pool like project json does.
  {
    const taken = new Set(song.instruments
      .filter((i) => i.poolId).map((i) => i.poolId));
    song.instruments.forEach((inst, i) => {
      if (inst.kind !== 'meta' || !inst.meta) return;
      for (const entry of inst.meta.pool || []) {
        const child = song.instruments[entry.index];
        if (child && entry.id) {
          child.pool = true;
          child.poolId = entry.id;
          taken.add(entry.id);
        }
      }
      delete inst.meta.pool;
      const rows = inst.meta.mapping.pads ||
        inst.meta.mapping.layers || inst.meta.mapping.zones || [];
      for (const row of rows) {
        if (!Number.isInteger(row.child)) continue;
        const child = song.instruments[row.child];
        if (!child || row.child === i) continue;
        if (!child.poolId) {
          child.poolId = poolIdForName(child.name, taken);
          taken.add(child.poolId);
        }
        child.pool = true;
        row.child = child.poolId;
      }
      if (Array.isArray(inst.meta.children)) {
        inst.meta.children = mappingChildren(inst.meta.mapping);
      }
    });
  }

  // split-map fold: a plain instrument whose samples are
  // split-mapped across notes (classic drumkit shape) folds
  // into a meta kit + pool subs, one sub per sample. single-
  // note mappings become kit pads, wider ranges split zones.
  {
    const taken = new Set(song.instruments
      .filter((i) => i.poolId).map((i) => i.poolId));
    const folds = [];
    song.instruments.forEach((inst) => {
      if (inst.kind === 'meta' || inst.pool) return;
      const mappings = (inst.splitMap || [])
        .filter((m) => inst.samples[m.sampleIndex]);
      const distinct = new Set(mappings.map((m) => m.sampleIndex));
      if (mappings.length < 2 || distinct.size < 2) return;
      folds.push([inst, mappings]);
    });
    for (const [inst, mappings] of folds) {
      const subBySample = new Map();
      for (const m of mappings) {
        if (subBySample.has(m.sampleIndex)) continue;
        const samp = inst.samples[m.sampleIndex];
        const sub = new Instrument(samp.name || inst.name,
          song.instruments.length);
        sub.pool = true;
        sub.poolId = poolIdForName(samp.name || inst.name, taken);
        taken.add(sub.poolId);
        sub.addSample(samp);
        song.instruments.push(sub);
        subBySample.set(m.sampleIndex, sub.poolId);
      }
      const wide = mappings.some((m) => m.noteEnd > m.noteStart);
      const mapping = wide
        ? { type: 'split', zones: mappings.map((m) => ({
            from: m.noteStart, to: m.noteEnd,
            child: subBySample.get(m.sampleIndex) })) }
        : { type: 'kit', pads: mappings.map((m) => ({
            note: m.noteStart,
            child: subBySample.get(m.sampleIndex) })) };
      const { data, errors } = makeMetaData({ mapping });
      if (!errors.length) {
        inst.kind = 'meta';
        inst.meta = data;
        song.loadWarnings.push(
          `instrument "${inst.name}": split-mapped samples ` +
          'folded into a meta kit + pool sub-instruments');
      }
    }
  }

  // meta graph validation: an invalid meta (cycle, missing
  // child, depth) degrades to its baked fallback samples.
  for (const [i, msgs] of validateMetaGraph(song.instruments)) {
    const inst = song.instruments[i];
    for (const msg of msgs) {
      song.loadWarnings.push(
        `instrument "${inst.name}" (${i}): meta ${msg} — ` +
        'playing baked fallback');
    }
    inst.kind = 'sample';
    inst.meta = null;
  }

  // Parse PatternSequence
  const seqNode = root.querySelector('PatternSequence');
  if (seqNode) {
    const seqEntriesNode = seqNode.querySelector('SequenceEntries');
    if (seqEntriesNode) {
      const entryEls = seqEntriesNode.querySelectorAll('SequenceEntry');
      for (const entryEl of entryEls) {
        const patternEl = entryEl.querySelector('Pattern');
        const isSectionStartEl = entryEl.querySelector('IsSectionStart');
        const sectionNameEl = entryEl.querySelector('SectionName');
        const patIdx = patternEl ? Math.max(0, int(patternEl.textContent.trim(), 0)) : 0;
        const isSectionStart = isSectionStartEl ? isSectionStartEl.textContent.trim() === 'true' : false;
        const sectionName = sectionNameEl ? sectionNameEl.textContent.trim() : 'Untitled Section';

        const entry = new SequenceEntry(patIdx, isSectionStart, sectionName);
        entry.rawNode = entryEl;
        song.sequence.push(entry);
      }
    }
  }

  // Parse PatternPool
  const poolNode = root.querySelector('PatternPool');
  if (poolNode) {
    const patternsNode = poolNode.querySelector('Patterns');
    if (patternsNode) {
      const patEls = patternsNode.querySelectorAll('Pattern');
      patEls.forEach((patEl, patIdx) => {
        const numLinesEl = patEl.querySelector('NumberOfLines');
        const numLines = clamp(numLinesEl ? int(numLinesEl.textContent.trim(), 64) : 64, 1, 1024);
        const nameEl = patEl.querySelector('Name');
        const pat = new Pattern(numLines, patIdx);
        pat.name = nameEl ? nameEl.textContent.trim() : '';
        pat.rawNode = patEl;

        const pTracksNode = patEl.querySelector('Tracks');
        if (pTracksNode) {
          Array.from(pTracksNode.children).forEach((pTrackEl, tIdx) => {
            const pTrack = new PatternTrack(tIdx, pTrackEl.tagName);
            pTrack.rawNode = pTrackEl;

            const aliasEl = pTrackEl.querySelector('AliasPatternIndex');
            if (aliasEl) {
              pTrack.aliasPatternIndex = int(aliasEl.textContent.trim(), -1);
            }

            const linesNode = pTrackEl.querySelector('Lines');
            if (linesNode) {
              const lineEls = linesNode.querySelectorAll('Line');
              for (const lineEl of lineEls) {
                const lineIndex = int(lineEl.getAttribute('index') || '0', -1);
                if (lineIndex < 0 || lineIndex >= numLines) continue;
                const line = pTrack.getOrCreateLine(lineIndex);

                const noteColsNode = lineEl.querySelector('NoteColumns');
                if (noteColsNode) {
                  for (const ncEl of noteColsNode.querySelectorAll('NoteColumn')) {
                    const getText = (tag, def) => {
                      const el = ncEl.querySelector(tag);
                      return el && el.textContent.trim() ? el.textContent.trim() : def;
                    };
                    line.noteColumns.push(new NoteColumn(
                      getText('Note', '---'),
                      getText('Instrument', '..'),
                      getText('Volume', '..'),
                      getText('Panning', '..'),
                      getText('Delay', '..')
                    ));
                  }
                }

                const effColsNode = lineEl.querySelector('EffectColumns');
                if (effColsNode) {
                  for (const ecEl of effColsNode.querySelectorAll('EffectColumn')) {
                    const getText = (tag, def) => {
                      const el = ecEl.querySelector(tag);
                      return el && el.textContent.trim() ? el.textContent.trim() : def;
                    };
                    line.effectColumns.push(new EffectColumn(
                      getText('Number', '00'),
                      getText('Value', '00')
                    ));
                  }
                }
              }
            }

            // Automations
            const automationsNode = pTrackEl.querySelector('Automations');
            if (automationsNode) {
              const envelopesNode = automationsNode.querySelector('Envelopes');
              if (envelopesNode) {
                for (const envEl of envelopesNode.querySelectorAll('Envelope')) {
                  const paramEl = envEl.querySelector('ParameterPath');
                  const pointsEl = envEl.querySelector('Points');
                  if (paramEl) {
                    pTrack.automations.push({
                      parameterPath: paramEl.textContent.trim(),
                      rawPoints: pointsEl ? pointsEl.textContent.trim() : ''
                    });
                  }
                }
              }
            }

            pat.tracks.push(pTrack);
          });
        }

        song.patterns.push(pat);
      });
    }
  }

  // Sequence entries pointing past the pattern pool would
  // crash playback/render; clamp them to pattern 0 + warn.
  if (song.patterns.length > 0) {
    for (const entry of song.sequence) {
      if (entry.pattern >= song.patterns.length) {
        song.loadWarnings.push(
          `sequence entry points at missing pattern ${entry.pattern}; using pattern 0`);
        entry.pattern = 0;
      }
    }
  }

  // Preserve any other non-sample, non-Song.xml files
  for (const [path, data] of Object.entries(files)) {
    if (path !== 'Song.xml' && !path.startsWith('SampleData/')) {
      song.extraZipFiles[path] = data;
    }
  }

  return song;
}
