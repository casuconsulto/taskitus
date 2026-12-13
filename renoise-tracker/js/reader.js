import { readZip } from './zip.js';
import { parseXml } from './xml.js';
import { Song, Track, Instrument, Sample, Pattern, PatternTrack, PatternLine, NoteColumn, EffectColumn, SequenceEntry } from './model.js';
import { parseSynthExtension } from './synth.js';

export async function readXrns(zipBuffer) {
  const files = await readZip(zipBuffer);
  if (!files['Song.xml']) {
    throw new Error('Invalid .xrns file: Song.xml not found in archive');
  }

  const decoder = new TextDecoder('utf-8');
  const xmlStr = decoder.decode(files['Song.xml']);
  const doc = parseXml(xmlStr);
  const root = doc.documentElement || doc.querySelector('RenoiseSong') || doc.childNodes.find(c => c.tagName === 'RenoiseSong');

  if (!root || root.tagName !== 'RenoiseSong') {
    throw new Error('Invalid .xrns file: missing RenoiseSong root element in Song.xml');
  }

  const song = new Song();
  song.rawXmlDoc = doc;
  song.docVersion = parseInt(root.getAttribute('doc_version') || '37', 10);

  // Parse GlobalSongData
  const globalNode = root.querySelector('GlobalSongData');
  if (globalNode) {
    const getText = (tag, def) => {
      const el = globalNode.querySelector(tag);
      return el && el.textContent.trim() ? el.textContent.trim() : def;
    };
    song.global.songName = getText('SongName', 'Untitled');
    song.global.artist = getText('Artist', 'Unknown');
    song.global.bpm = parseFloat(getText('BeatsPerMin', '120'));
    song.global.lpb = parseInt(getText('LinesPerBeat', '4'), 10);
    song.global.tpl = parseInt(getText('TicksPerLine', '12'), 10);
    song.global.octave = parseInt(getText('Octave', '4'), 10);
    song.global.signatureNumerator = parseInt(getText('SignatureNumerator', '4'), 10);
    song.global.signatureDenominator = parseInt(getText('SignatureDenominator', '4'), 10);
    song.global.playbackEngineVersion = parseInt(getText('PlaybackEngineVersion', '5'), 10);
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

      const noteStates = trackEl.querySelector('NoteColumnStates');
      if (noteStates) {
        track.visibleNoteColumns = noteStates.querySelectorAll('NoteColumnState').length;
      }
      const effectStates = trackEl.querySelector('EffectColumnStates');
      if (effectStates) {
        track.visibleEffectColumns = effectStates.querySelectorAll('EffectColumnState').length;
      }

      song.tracks.push(track);
    }
  }

  // Helper to find sample file in ZIP files
  const findSampleData = (instIdx, sampIdx) => {
    const instPrefix = `Instrument${String(instIdx).padStart(2, '0')}`;
    const sampPrefix = `Sample${String(sampIdx).padStart(2, '0')}`;
    for (const [path, data] of Object.entries(files)) {
      if (path.startsWith('SampleData/')) {
        const parts = path.split('/');
        if (parts.length >= 3) {
          const instFolder = parts[1];
          const sampFile = parts[2];
          if (instFolder.startsWith(instPrefix) && sampFile.startsWith(sampPrefix)) {
            return { path, data };
          }
        }
      }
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

      // live synth extension (unknown element to renoise; the
      // baked fallback sample below is what other trackers play)
      const extEl = instEl.querySelector('TrackistInstrument');
      const synth = extEl ? parseSynthExtension(extEl.textContent) : null;
      if (synth) {
        instrument.kind = 'synth';
        instrument.synth = synth;
      }

      const samplesNode = instEl.querySelector('Samples');
      if (samplesNode) {
        const sampleEls = samplesNode.querySelectorAll('Sample');
        sampleEls.forEach((sampleEl, sampIdx) => {
          const sName = getText(sampleEl, 'Name', `Sample ${sampIdx}`);
          const sample = new Sample(sName, sampIdx);
          sample.rawNode = sampleEl;
          sample.fileName = getText(sampleEl, 'FileName', '');
          sample.volume = parseFloat(getText(sampleEl, 'Volume', '1.0'));
          sample.panning = parseFloat(getText(sampleEl, 'Panning', '0.5'));
          sample.baseNote = parseInt(getText(sampleEl, 'BaseNote', '48'), 10);
          sample.transpose = parseInt(getText(sampleEl, 'Transpose', '0'), 10);
          sample.finetune = parseInt(getText(sampleEl, 'Finetune', '0'), 10);
          sample.loopMode = getText(sampleEl, 'LoopMode', 'Off');
          sample.loopStart = parseInt(getText(sampleEl, 'LoopStart', '0'), 10);
          sample.loopEnd = parseInt(getText(sampleEl, 'LoopEnd', '0'), 10);
          sample.beatSyncIsActive = getText(sampleEl, 'BeatSyncIsActive', 'false') === 'true';
          sample.beatSyncLines = parseInt(getText(sampleEl, 'BeatSyncLines', '16'), 10);

          const found = findSampleData(instIdx, sampIdx);
          if (found) {
            sample.filePathInZip = found.path;
            sample.data = found.data;
          }

          instrument.addSample(sample);
        });
      }

      // Parse SampleSplitMap
      const splitMapNode = instEl.querySelector('SampleSplitMap');
      if (splitMapNode) {
        const noteOnMappings = splitMapNode.querySelectorAll('NoteOnMapping');
        for (const mappingEl of noteOnMappings) {
          instrument.splitMap.push({
            sampleIndex: parseInt(getText(mappingEl, 'SampleIndex', '0'), 10),
            baseNote: parseInt(getText(mappingEl, 'BaseNote', '48'), 10),
            noteStart: parseInt(getText(mappingEl, 'NoteStart', '0'), 10),
            noteEnd: parseInt(getText(mappingEl, 'NoteEnd', '119'), 10),
            velocityStart: parseInt(getText(mappingEl, 'VelocityStart', '0'), 10),
            velocityEnd: parseInt(getText(mappingEl, 'VelocityEnd', '127'), 10),
            useEnvelopes: getText(mappingEl, 'UseEnvelopes', 'true') === 'true'
          });
        }
      }

      song.instruments.push(instrument);
    });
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
        const patIdx = patternEl ? parseInt(patternEl.textContent.trim(), 10) : 0;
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
        const numLines = numLinesEl ? parseInt(numLinesEl.textContent.trim(), 10) : 64;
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
              pTrack.aliasPatternIndex = parseInt(aliasEl.textContent.trim(), 10);
            }

            const linesNode = pTrackEl.querySelector('Lines');
            if (linesNode) {
              const lineEls = linesNode.querySelectorAll('Line');
              for (const lineEl of lineEls) {
                const lineIndex = parseInt(lineEl.getAttribute('index') || '0', 10);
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

  // Preserve any other non-sample, non-Song.xml files
  for (const [path, data] of Object.entries(files)) {
    if (path !== 'Song.xml' && !path.startsWith('SampleData/')) {
      song.extraZipFiles[path] = data;
    }
  }

  return song;
}
