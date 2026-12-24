import { importModule, exportModule, validateSongForExport, getExportCompatibilityMatrix, formatLoadError } from './interop/index.js';
import { writeXrns } from './writer.js';
import { AudioEngine } from './audio.js?v=lag-1';
import { Song, Track, Instrument, Sample, NoteColumn, EffectColumn, SequenceEntry, Pattern, PatternTrack, stringToMidiNote, midiNoteToString } from './model.js';
import { generateSynthSample, generateSampleFromEngine, SYNTH_PRESETS, SFXR_PRESETS } from './synth-gen.js';
import { pcm16ToWav } from './interop/wav-helper.js';
import { vfs } from './vfs.js';
import { semanticIdFor } from './short-ids.js?v=player-share-variants-1';
import { classifyKey, transposeRoot, clampOctave } from './keyboard.js?v=lag-1';
import { isSpcBytes } from './engines/spc-core.js?v=lag-1';
import { SpcPlayer } from './engines/spc-player.js?v=lag-1';
import { isGbsBytes, parseGbsHeader } from './engines/gbs-core.js?v=lag-1';
import { GbsPlayer } from './engines/gbs-player.js?v=lag-1';
import { isNsfBytes, parseNsfHeader } from './engines/nsf-core.js?v=lag-1';
import { NsfPlayer } from './engines/nsf-player.js?v=lag-1';
import { isVgmBytes, isVgzBytes, parseVgmHeader, maybeDecompressVgm } from './engines/vgm-core.js?v=lag-1';
import { VgmPlayer } from './engines/vgm-player.js?v=lag-1';
import { isSidBytes, parseSidHeader } from './engines/sid-core.js?v=lag-1';
import { SidPlayer } from './engines/sid-player.js?v=lag-1';
import { createSpcStage } from './spc-stage.js?v=lag-1';
import { projectSongToSong, songToProjectSong, isProjectId, PROJECT_API_BASE, loadProjectAssets, loadInstrumentIndex } from './project-song.js?v=lag-1';
import { isGroupTrack, isNoteTrack, noteColumnCount,
  fxColumnCount, childrenOf, parentIndex, visibleTrackIndices,
  addNoteColumn, removeNoteColumn, makeGroup, ungroup,
  moveTrackToGroup, removeTrackFromGroup } from './tracks.js';
import { makeSelection, escalateSelection, selectionLabel,
  selectionCovers, clearSelection, transposeSelection,
  setSelectionInstrument, setSelectionField,
  scaleSelectionField, setSelectionEffect,
  clearSelectionEffects, copySelection, pasteClipboard,
  snapshotEdit, restoreEdit, UndoStack } from './selection.js';
import { initInspector } from './inspector.js';
import { groupLibraryTracks, buildLibrarySearchIndex, searchLibraryIndex, libraryGroupKeyForItem, librarySearchTextForItem, normalizeLibraryText } from './library-groups.js?v=lag-1';
import {
  SUBTRACTIVE_SCHEMA, makeSynthData, isSynthInstrument,
  createSynthVoice, normalizeValue, denormalizeValue, acidDemoLines,
  schemaForEngine, isLiveEngine, synthGenParams,
} from './synth.js';
import { isMetaInstrument, resolveMetaNote, mappingChildren,
  isPoolInstrument, resolveChildRef, poolMembership,
  membershipLabel, owningMetaIndex, promotePoolInstrument,
  demoteToPool, deletePoolInstrument, metaPads,
  nearestKitPad, remapPadNote } from './meta.js';

// IndexedDB persistence for module autosave & session restore
const AUTOSAVE_DB_NAME = 'TrackerAutosaveDB';
const AUTOSAVE_STORE = 'autosave';

// Demo files (oz, Dec 11, 2026): demos are files in the explorer,
// not a button. Library demos resolve by chiptunes.json id — the
// reliable key, titles repeat ('monday' is also an XM). One per
// format plus era/channel spread. The bundled demo.xrns is listed
// alongside them as a synthetic entry.
const DEMO_LIBRARY_IDS = ['xm-138', 'mod-0', 'xm-278', 's3m-573', 'it-578'];
const DEMO_XRNS_ITEM = {
  id: 'demo-xrns', title: 'I Understand Now', artist: 'Sunjammer',
  name: 'DemoSong - Sunjammer - I Understand Now.xrns',
  format: 'xrns', channels: null, patterns: null, instruments: null,
  size: 123494, path: '/demo.xrns', url: './demo.xrns', source: 'demo'
};

function openAutosaveDB() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) return reject(new Error('IndexedDB not supported'));
    const req = window.indexedDB.open(AUTOSAVE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(AUTOSAVE_STORE)) {
        db.createObjectStore(AUTOSAVE_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Share identity persistence (oz, Dec 11 ~18:19): a library/demo
// song restored from autosave lost its permanent id, so share
// claimed "no permanent link for local/user songs" for dead
// feelings. The autosave record now carries the identity
// (id + source + display metadata + modified flag) alongside
// the bytes; restore reattaches it, the url canonicalizes to
// /player/<id> (or /<id> in the editor), and share works after reopen. Editing a library
// song keeps the id (modified=true): share still links the
// ORIGINAL library song, with a notice saying so -- edits are
// local until server project storage exists. Loading a
// local/user/new song clears the identity.
export function libraryIdentity(item, modified = false) {
  if (!item || !item.id ||
      !['library', 'demo', 'project'].includes(item.source)) return null;
  const pick = {};
  for (const k of ['id', 'source', 'title', 'artist', 'name',
      'format', 'channels', 'patterns', 'instruments', 'size',
      'path', 'url', 'subpath', 'demo']) {
    if (item[k] !== undefined) pick[k] = item[k];
  }
  pick.modified = !!modified;
  return pick;
}
export function validLibraryIdentity(identity) {
  return !!(identity && typeof identity.id === 'string' &&
    identity.id && ['library', 'demo', 'project'].includes(identity.source));
}

function saveSongToStorage(songBytes, fileName = 'autosave.xrns',
    identity = null) {
  return new Promise(async (resolve) => {
    try {
      const db = await openAutosaveDB();
      const tx = db.transaction(AUTOSAVE_STORE, 'readwrite');
      tx.objectStore(AUTOSAVE_STORE).put({ data: songBytes, fileName, identity, timestamp: Date.now() }, 'active_module');
      tx.oncomplete = () => {
        try { localStorage.setItem('tracker_has_active_module', 'true'); } catch (e) {}
        resolve();
      };
      tx.onerror = () => {
        console.warn('saveSongToStorage tx error:', tx.error);
        resolve();
      };
      tx.onabort = () => {
        console.warn('saveSongToStorage tx aborted');
        resolve();
      };
    } catch (e) {
      console.warn('Could not autosave module:', e);
      resolve();
    }
  });
}

async function loadSongFromStorage() {
  try {
    const hasSaved = localStorage.getItem('tracker_has_active_module');
    if (!hasSaved) return null;
    const db = await openAutosaveDB();
    return new Promise((resolve) => {
      const tx = db.transaction(AUTOSAVE_STORE, 'readonly');
      const req = tx.objectStore(AUTOSAVE_STORE).get('active_module');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch (e) {
    return null;
  }
}

function clearSongFromStorage() {
  return new Promise(async (resolve) => {
    try {
      localStorage.removeItem('tracker_has_active_module');
      const db = await openAutosaveDB();
      const tx = db.transaction(AUTOSAVE_STORE, 'readwrite');
      tx.objectStore(AUTOSAVE_STORE).delete('active_module');
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch (e) {
      resolve();
    }
  });
}

class WebTrackerApp {
  constructor() {
    this.audio = new AudioEngine();
    this.enginePlayer = null; // player-engine slot: spc/gbs (oz dec 21)
    this.engineKind = null; // 'spc' | 'gbs' | null
    this.song = null;

    // UI state
    this.currentSeqIdx = 0;
    this.currentPatIdx = 0;
    this.cursor = {
      trackIdx: 0,
      lineIdx: 0,
      colType: 'note',
      colIndex: 0,
      subCol: 0
    };
    this.editMode = false;
    this.editStep = 1;
    this.currentOctave = 4;
    this.currentInstrumentIdx = 0;
    this.currentSampleIdx = 0;
    this.followPlayback = true;
    // selection + undo (dec 23): rectangle over tracks × note
    // columns × lines; one undo step per edit batch.
    this.selection = null;
    this.selAnchor = null;
    this.clipboard = null;
    this.undoStack = new UndoStack(100);
    this.selectMode = false;
    this.projectDirty = false;
    this.activeSidebarTab = 'matrix'; // 'matrix' | 'inst' | 'sampler' | 'mixer'
    this.auditionVoices = new Map(); // code -> { src, gain, sample }
    this.auditionTimers = new Map(); // code -> gate timeout id

    // DOM Elements
    this.dom = {
      songTitle: document.getElementById('song-title'),
      btnPlay: document.getElementById('btn-play'),
      btnStop: document.getElementById('btn-stop'),
      btnPanic: document.getElementById('btn-panic'),
      btnEdit: document.getElementById('btn-edit'),
      btnFollow: document.getElementById('btn-follow'),
      btnLoopMode: document.getElementById('btn-loop-mode'),
      btnFxDigits: document.getElementById('btn-fx-digits'),
      inputLoopStart: document.getElementById('input-loop-start'),
      inputLoopEnd: document.getElementById('input-loop-end'),
      btnSetLoopRange: document.getElementById('btn-set-loop-range'),
      inputBpm: document.getElementById('input-bpm'),
      inputLpb: document.getElementById('input-lpb'),
      inputLines: document.getElementById('input-lines'),
      inputOctave: document.getElementById('input-octave'),
      inputStep: document.getElementById('input-step'),
      chkSeqNav: document.getElementById('chk-seq-nav'),
      posIndicator: document.getElementById('pos-indicator'),
      matrixList: document.getElementById('matrix-list'),
      instList: document.getElementById('inst-list'),
      poolList: document.getElementById('pool-list'),
      mixerContainer: document.getElementById('mixer-container'),
      trackHeaders: document.getElementById('track-headers'),
      patternGrid: document.getElementById('pattern-grid'),
      patternScroll: document.getElementById('pattern-scroll'),
      statusPos: document.getElementById('status-pos'),
      editBadge: document.getElementById('edit-badge'),
      fileInput: document.getElementById('file-input'),
      btnOpen: document.getElementById('btn-open'),
      btnNew: document.getElementById('btn-new'),
      btnSave: document.getElementById('btn-save'),
      btnExport: document.getElementById('btn-export'),
      saveModal: document.getElementById('save-modal'),
      btnCloseSave: document.getElementById('btn-close-save'),
      btnSaveCancel: document.getElementById('btn-save-cancel'),
      btnSaveConfirm: document.getElementById('btn-save-confirm'),
      saveFilename: document.getElementById('save-filename'),
      saveFormat: document.getElementById('save-format'),
      saveFormatStatus: document.getElementById('save-format-status'),
      tabMatrix: document.getElementById('tab-matrix'),
      tabInst: document.getElementById('tab-inst'),
      tabSampler: document.getElementById('tab-sampler'),
      tabMixer: document.getElementById('tab-mixer'),
      tabPool: document.getElementById('tab-pool'),
      panelMatrix: document.getElementById('panel-matrix'),
      panelInst: document.getElementById('panel-inst'),
      panelSampler: document.getElementById('panel-sampler'),
      panelMixer: document.getElementById('panel-mixer'),
      panelPool: document.getElementById('panel-pool'),
      // Matrix toolbar
      btnMatrixAdd: document.getElementById('btn-matrix-add'),
      btnMatrixClone: document.getElementById('btn-matrix-clone'),
      btnMatrixDel: document.getElementById('btn-matrix-del'),
      // Instrument toolbar
      btnInstAdd: document.getElementById('btn-inst-add'),
      btnInstRename: document.getElementById('btn-inst-rename'),
      btnInstDel: document.getElementById('btn-inst-del'),
      // Sampler panel elements
      samplerInstTitle: document.getElementById('sampler-inst-title'),
      sampleFileInput: document.getElementById('sample-file-input'),
      btnUploadSample: document.getElementById('btn-upload-sample'),
      selectSynthType: document.getElementById('select-synth-type'),
      btnGenSynth: document.getElementById('btn-gen-synth'),
      samplerCanvas: document.getElementById('sampler-canvas'),
      waveformInfo: document.getElementById('waveform-info'),
      sampleBaseNote: document.getElementById('sample-basenote'),
      sampleBaseNoteName: document.getElementById('sample-basenote-name'),
      sampleTranspose: document.getElementById('sample-transpose'),
      sampleFinetune: document.getElementById('sample-finetune'),
      sampleVolume: document.getElementById('sample-volume'),
      sampleVolVal: document.getElementById('sample-vol-val'),
      samplePanning: document.getElementById('sample-panning'),
      samplePanVal: document.getElementById('sample-pan-val'),
      sampleLoopMode: document.getElementById('sample-loopmode'),
      sampleLoopStart: document.getElementById('sample-loopstart'),
      sampleLoopEnd: document.getElementById('sample-loopend'),
      btnSamplerAudition: document.getElementById('btn-sampler-audition'),
      // Synth Lab DOM
      btnOpenSynthLab: document.getElementById('btn-open-synth-lab'),
      synthLabModal: document.getElementById('synth-lab-modal'),
      btnCloseSynthLab: document.getElementById('btn-close-synth-lab'),
      synthEngineTabs: document.querySelectorAll('.synth-engine-nav .engine-tab'),
      synthLabPresetSelect: document.getElementById('synth-lab-preset-select'),
      synthLabDest: document.getElementById('synth-lab-dest'),
      btnSynthLabTest: document.getElementById('btn-synth-lab-test'),
      btnSynthLabCommit: document.getElementById('btn-synth-lab-commit'),
      btnSynthLabCommitLive: document.getElementById('btn-synth-lab-commit-live'),
      btnAcidDemo: document.getElementById('btn-acid-demo'),
      liveSynthSection: document.getElementById('live-synth-section'),
      liveSynthSliders: document.getElementById('live-synth-sliders'),
      liveSynthTitle: document.getElementById('live-synth-title'),
      // Files & Virtual Filesystem DOM
      tabFiles: document.getElementById('tab-files'),
      panelFiles: document.getElementById('panel-files'),
      vfsSearch: document.getElementById('vfs-search'),
      btnVfsRefresh: document.getElementById('btn-vfs-refresh'),
      btnVfsSaveCurrent: document.getElementById('btn-vfs-save-current'),
      vfsFilterPills: document.querySelectorAll('.vfs-pill'),
      vfsTreeContainer: document.getElementById('vfs-tree-container'),
      vfsDetailsCard: document.getElementById('vfs-details-card'),
      vfsDetailTitle: document.getElementById('vfs-detail-title'),
      vfsDetailFmt: document.getElementById('vfs-detail-fmt'),
      vfsDetailFilename: document.getElementById('vfs-detail-filename'),
      vfsDetailArtist: document.getElementById('vfs-detail-artist'),
      vfsRowGame: document.getElementById('vfs-row-game'),
      vfsDetailGame: document.getElementById('vfs-detail-game'),
      vfsDetailStats: document.getElementById('vfs-detail-stats'),
      vfsDetailStorage: document.getElementById('vfs-detail-storage'),
      vfsDetailMsgBox: document.getElementById('vfs-detail-msg-box'),
      vfsDetailMessage: document.getElementById('vfs-detail-message'),
      btnVfsLoad: document.getElementById('btn-vfs-load'),
      btnVfsCopyUser: document.getElementById('btn-vfs-copy-user'),
      btnVfsExportDisk: document.getElementById('btn-vfs-export-disk'),
      btnVfsRename: document.getElementById('btn-vfs-rename'),
      btnVfsDelete: document.getElementById('btn-vfs-delete')
    };

    this.currentLabEngine = 'drum';
    this.loopMode = 'song';
    this.loopRange = { start: 0, end: 0 };
    this.fxDigitsMode = 4; // Default to 4-digit XXYY (Renoise style), toggleable to 2-digit XY
    let savedSeqNav = true;
    try { savedSeqNav = localStorage.getItem('tracker_auto_seq_nav') !== 'false'; } catch (e) {}
    this.autoSeqNav = savedSeqNav;

    // VFS Tree Browser state
    this.vfsLibrary = null;
    this.vfsUserFiles = [];
    this.vfsFilterFmt = 'ALL';
    this.vfsSearchQuery = '';
    this.selectedVfsItem = null;
    // loaded library/demo item (permanent song id), distinct from
    // the merely-selected explorer row. null for local/user/new
    // songs, which have no permanent URL. Restored from the
    // autosave identity on boot (see libraryIdentity above);
    // currentLibraryModified = edited locally since load, share
    // still links the original.
    this.currentLibraryItem = null;
    this.currentLibraryModified = false;
    this.vfsCollapsedFolders = new Set();
    // library browser grouping (oz dec 21): game/set (.rsn) ->
    // tracks; collapsed by default, nodes cached/reused, search
    // indexed. expanded keys survive re-renders/filter changes.
    this.vfsExpandedGroups = new Set();
    this._vfsNodeCache = new Map();
    this._vfsGroupNodeCache = new Map();
    this._vfsLibraryCache = null;
    this._vfsSearchIndex = null;
    this._vfsSelectedNode = null;
    this._vfsRevealCurrent = false;
    // user .rsn sets decoded in memory (oz dec 21): set ->
    // tracks in the explorer, queue context = the set while
    // one of its tracks is loaded. never uploaded, never
    // persisted; reopening the file re-decodes it.
    this.rsnSets = [];
    this.currentRsnTrackId = null;
    // user .gbs files (oz dec 21): one file -> subsong rows in
    // the explorer, queue context = subsongs while loaded.
    // memory only, same contract as rsn sets.
    this.gbsSets = [];
    this.currentGbsTrackId = null;
    this.nsfSets = [];
    this.currentNsfTrackId = null;
    // user .vgm/.vgz files (oz dec 23): one track per file,
    // register-log playback, memory only like the other sets.
    this.vgmSets = [];
    this.currentVgmTrackId = null;
    // user .sid sets (oz dec 23 naxt): psid/rsid subsongs,
    // memory only like the other engine sets.
    this.sidSets = [];
    this.currentSidTrackId = null;
    this.bindEvents();
    this.inspector = initInspector(this);
    this.initSynthLab();
    this.setupAudioCallbacks();
    this.loadInitialSong();
  }

  // legacy alias: spc-era tests/callers read app.spcPlayer;
  // enginePlayer/engineKind are the real slot.
  get spcPlayer() {
    return this.engineKind === 'spc' ? this.enginePlayer : null;
  }
  set spcPlayer(player) {
    this.enginePlayer = player;
    this.engineKind = player ? 'spc' : null;
  }

  setupAudioCallbacks() {
    this.audio.onPositionChange = ({ sequenceIndex, patternIndex, lineIndex }) => {
      if (this.followPlayback) {
        const patChanged = (sequenceIndex !== this.currentSeqIdx || patternIndex !== this.currentPatIdx);
        this.currentSeqIdx = sequenceIndex;
        this.currentPatIdx = patternIndex;

        if (patChanged) {
          const pat = this.song ? this.song.patterns[this.currentPatIdx] : null;
          if (this.dom.inputLines && pat) {
            this.dom.inputLines.value = pat.numberOfLines;
          }
          if (pat && this.cursor.lineIdx >= pat.numberOfLines) {
            this.cursor.lineIdx = 0;
          }
          this.renderPattern();
          this.updateCursorVisual();
        }

        this.highlightPlayingLine(lineIndex);
        this.scrollToLine(lineIndex);
      } else {
        // Follow is OFF: only highlight playing line if playback is in the currently viewed pattern
        if (sequenceIndex === this.currentSeqIdx && patternIndex === this.currentPatIdx) {
          this.highlightPlayingLine(lineIndex);
        } else {
          this.highlightPlayingLine(-1);
        }
      }

      this.updatePosIndicator(sequenceIndex, patternIndex, lineIndex);
      this.highlightPlayingMatrix(sequenceIndex);
    };

    this.audio.onStateChange = (isPlaying) => {
      if (this.dom.btnPlay) {
        this.dom.btnPlay.classList.toggle('active', isPlaying);
        this.dom.btnPlay.textContent = isPlaying ? '⏸ PAUSE' : '▶ PLAY';
      }
    };

    this.audio.onTempoChange = (bpm, lpb) => {
      if (this.dom.inputBpm) this.dom.inputBpm.value = Math.round(bpm);
      if (this.dom.inputLpb) this.dom.inputLpb.value = lpb;
    };
  }

  bindEvents() {
    // Transport buttons
    this.dom.btnPlay.addEventListener('click', () => {
      if (this.enginePlayer) {
        if (this.enginePlayer.playing) this.enginePlayer.pause();
        else this.enginePlayer.play();
        return;
      }
      if (this.audio.isPlaying) {
        this.audio.pause();
      } else {
        this.audio.play();
      }
    });

    this.dom.btnStop.addEventListener('click', () => {
      if (this.enginePlayer) { this.enginePlayer.stop(); return; }
      this.audio.stop();
      this.highlightPlayingLine(this.cursor.lineIdx);
      this.updatePosIndicator(this.currentSeqIdx, this.currentPatIdx, this.cursor.lineIdx);
    });

    if (this.dom.btnPanic) {
      this.dom.btnPanic.addEventListener('click', () => this.panic());
    }

    this.dom.btnEdit.addEventListener('click', () => {
      this.toggleEditMode();
    });

    this.dom.btnFollow.addEventListener('click', () => {
      this.followPlayback = !this.followPlayback;
      this.dom.btnFollow.classList.toggle('active', this.followPlayback);
      if (this.followPlayback && this.audio.isPlaying) {
        const playingSeq = this.audio.currentSeqIndex;
        const playingPat = this.song ? this.song.getSequencePattern(playingSeq) : 0;
        if (this.currentSeqIdx !== playingSeq || this.currentPatIdx !== playingPat) {
          this.currentSeqIdx = playingSeq;
          this.currentPatIdx = playingPat;
          const pat = this.song ? this.song.patterns[this.currentPatIdx] : null;
          if (this.dom.inputLines && pat) {
            this.dom.inputLines.value = pat.numberOfLines;
          }
          if (pat && this.cursor.lineIdx >= pat.numberOfLines) {
            this.cursor.lineIdx = 0;
          }
          this.renderPattern();
          this.updateCursorVisual();
        }
        this.highlightPlayingMatrix(playingSeq);
        this.highlightPlayingLine(this.audio.currentLineIndex);
        this.scrollToLine(this.audio.currentLineIndex);
      }
    });

    if (this.dom.btnLoopMode) {
      this.dom.btnLoopMode.addEventListener('click', () => {
        this.cycleLoopMode();
      });
    }

    if (this.dom.btnFxDigits) {
      this.dom.btnFxDigits.addEventListener('click', () => {
        this.toggleFxDigitsMode();
      });
    }

    if (this.dom.btnSetLoopRange) {
      this.dom.btnSetLoopRange.addEventListener('click', () => {
        const s = parseInt(this.dom.inputLoopStart.value, 10) || 0;
        const e = parseInt(this.dom.inputLoopEnd.value, 10) || 0;
        this.setLoopRange(s, e);
      });
    }

    window.addEventListener('mouseup', () => {
      if (this.matrixDrag && this.matrixDrag.active) {
        this.matrixDrag.active = false;
      }
    });

    // Inputs: robust sanitization blocking 'e', '+', '-', '.'
    const blockNonInt = (e) => {
      if (['e', 'E', '+', '-', '.'].includes(e.key)) e.preventDefault();
    };

    const sanitizeNum = (inputEl, minVal, maxVal, defaultVal, callback) => {
      inputEl.addEventListener('keydown', blockNonInt);
      const handler = () => {
        const raw = String(inputEl.value).replace(/[^0-9]/g, '');
        let val = parseInt(raw, 10);
        if (isNaN(val)) val = defaultVal;
        val = Math.max(minVal, Math.min(maxVal, val));
        inputEl.value = val;
        callback(val);
      };
      inputEl.addEventListener('input', handler);
      inputEl.addEventListener('change', handler);
    };

    if (this.dom.inputBpm) {
      sanitizeNum(this.dom.inputBpm, 32, 999, 126, (val) => {
        if (this.song) this.song.global.bpm = val;
      });
    }

    if (this.dom.inputLpb) {
      sanitizeNum(this.dom.inputLpb, 1, 64, 4, (val) => {
        if (this.song) {
          this.song.global.lpb = val;
          this.renderPattern();
        }
      });
    }

    if (this.dom.inputLines) {
      sanitizeNum(this.dom.inputLines, 1, 512, 64, (val) => {
        if (this.song) {
          const pat = this.song.patterns[this.currentPatIdx];
          if (pat) {
            pat.numberOfLines = val;
            this.renderPattern();
          }
        }
      });
    }

    if (this.dom.inputOctave) {
      sanitizeNum(this.dom.inputOctave, 0, 8, 4, (val) => {
        this.currentOctave = val;
      });
    }

    if (this.dom.inputStep) {
      this.dom.inputStep.value = this.editStep;
      sanitizeNum(this.dom.inputStep, 0, 64, 1, (val) => {
        this.editStep = val;
        this.updateStatus();
      });
    }

    if (this.dom.chkSeqNav) {
      this.dom.chkSeqNav.checked = this.autoSeqNav;
      this.dom.chkSeqNav.addEventListener('change', () => {
        this.autoSeqNav = this.dom.chkSeqNav.checked;
        try { localStorage.setItem('tracker_auto_seq_nav', String(this.autoSeqNav)); } catch (e) {}
      });
    }

    // File Actions: Open, New, Save
    this.dom.btnOpen.addEventListener('click', () => {
      this.dom.fileInput.click();
    });

    if (this.dom.btnNew) {
      this.dom.btnNew.addEventListener('click', async () => {
        if (confirm('Start a new empty module?')) {
          this.setCurrentLibraryItem(null);
          await this.initDefaultSong();
        }
      });
    }

    if (this.dom.btnSave) {
      this.dom.btnSave.addEventListener('click', () => {
        this.openSaveModal();
      });
    }

    if (this.dom.btnExport) {
      this.dom.btnExport.addEventListener('click', () => {
        this.openSaveModal();
      });
    }

    if (this.dom.btnCloseSave) {
      this.dom.btnCloseSave.addEventListener('click', () => this.closeSaveModal());
    }
    if (this.dom.btnSaveCancel) {
      this.dom.btnSaveCancel.addEventListener('click', () => this.closeSaveModal());
    }
    if (this.dom.btnSaveConfirm) {
      this.dom.btnSaveConfirm.addEventListener('click', () => this.confirmSaveModal());
    }
    if (this.dom.saveFormat) {
      this.dom.saveFormat.addEventListener('change', () => this.updateSaveFormatCompatibility());
    }

    if (this.dom.patternScroll && this.dom.trackHeaders) {
      this.dom.patternScroll.addEventListener('scroll', () => {
        this.dom.trackHeaders.scrollLeft = this.dom.patternScroll.scrollLeft;
      });
    }

    this.dom.fileInput.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (file) {
        const buf = await file.arrayBuffer();
        this.setCurrentLibraryItem(null);
        this.loadXrnsData(new Uint8Array(buf), file.name);
      }
    });

    // Sidebar tabs
    this.dom.tabMatrix.addEventListener('click', () => this.switchSidebarTab('matrix'));
    this.dom.tabInst.addEventListener('click', () => this.switchSidebarTab('inst'));
    this.dom.tabSampler.addEventListener('click', () => this.switchSidebarTab('sampler'));
    this.dom.tabMixer.addEventListener('click', () => this.switchSidebarTab('mixer'));
    if (this.dom.tabPool) {
      this.dom.tabPool.addEventListener('click', () => this.switchSidebarTab('pool'));
    }
    if (this.dom.tabFiles) {
      this.dom.tabFiles.addEventListener('click', () => this.switchSidebarTab('files'));
    }

    // Files tab / VFS actions
    if (this.dom.btnVfsRefresh) {
      this.dom.btnVfsRefresh.addEventListener('click', () => this.loadVfsTree(true));
    }
    if (this.dom.btnVfsSaveCurrent) {
      this.dom.btnVfsSaveCurrent.addEventListener('click', () => this.saveCurrentToVfs());
    }
    if (this.dom.vfsSearch) {
      this.dom.vfsSearch.addEventListener('input', (e) => {
        this.vfsSearchQuery = e.target.value.trim().toLowerCase();
        this.renderVfsTree();
      });
    }
    if (this.dom.vfsTreeContainer && !this._vfsDelegated) {
      this._vfsDelegated = true;
      const container = this.dom.vfsTreeContainer;
      container.addEventListener('click', (e) => {
        const groupHeader = e.target.closest('.vfs-group-header');
        if (groupHeader) {
          const key = groupHeader.dataset.groupKey;
          if (this.vfsExpandedGroups.has(key)) this.vfsExpandedGroups.delete(key);
          else this.vfsExpandedGroups.add(key);
          this.renderVfsTree();
          return;
        }
        const node = e.target.closest('.vfs-file-node');
        if (node && node._vfsItem) {
          this.selectVfsItem(node._vfsItem, node);
          if (node._vfsItem.demo) this.loadSelectedVfsItem();
        }
      });
      container.addEventListener('dblclick', (e) => {
        const node = e.target.closest('.vfs-file-node');
        if (node && node._vfsItem) {
          this.selectVfsItem(node._vfsItem, node);
          this.loadSelectedVfsItem();
        }
      });
      container.addEventListener('keydown', (e) => {
        const groupHeader = e.target.closest('.vfs-group-header');
        if (groupHeader && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault(); groupHeader.click();
        }
      });
    }
    if (this.dom.vfsFilterPills) {
      this.dom.vfsFilterPills.forEach(pill => {
        pill.addEventListener('click', () => {
          this.dom.vfsFilterPills.forEach(p => p.classList.remove('active'));
          pill.classList.add('active');
          this.vfsFilterFmt = pill.dataset.fmt || 'ALL';
          this.renderVfsTree();
        });
      });
    }
    if (this.dom.btnVfsLoad) {
      this.dom.btnVfsLoad.addEventListener('click', () => this.loadSelectedVfsItem());
    }
    if (this.dom.btnVfsCopyUser) {
      this.dom.btnVfsCopyUser.addEventListener('click', () => this.copySelectedVfsToUser());
    }
    if (this.dom.btnVfsExportDisk) {
      this.dom.btnVfsExportDisk.addEventListener('click', () => this.exportSelectedVfsToDisk());
    }
    if (this.dom.btnVfsRename) {
      this.dom.btnVfsRename.addEventListener('click', () => this.renameSelectedVfsItem());
    }
    if (this.dom.btnVfsDelete) {
      this.dom.btnVfsDelete.addEventListener('click', () => this.deleteSelectedVfsItem());
    }

    // Matrix Toolbar
    this.dom.btnMatrixAdd.addEventListener('click', () => this.addSequenceEntry());
    this.dom.btnMatrixClone.addEventListener('click', () => this.cloneSequenceEntry());
    this.dom.btnMatrixDel.addEventListener('click', () => this.deleteSequenceEntry());

    // Instrument Toolbar
    this.dom.btnInstAdd.addEventListener('click', () => this.addNewInstrument());
    this.dom.btnInstRename.addEventListener('click', () => this.renameInstrument());
    this.dom.btnInstDel.addEventListener('click', () => this.deleteInstrument());

    // Sampler Actions
    this.dom.btnUploadSample.addEventListener('click', () => this.dom.sampleFileInput.click());
    this.dom.sampleFileInput.addEventListener('change', (e) => this.handleSampleUpload(e));
    this.dom.btnGenSynth.addEventListener('click', () => this.handleGenerateSynth());
    this.dom.btnSamplerAudition.addEventListener('click', () => this.auditionCurrentSample());

    // Sampler Parameter inputs
    this.dom.sampleBaseNote.addEventListener('change', (e) => {
      const val = parseInt(e.target.value, 10);
      const samp = this.getCurrentSample();
      if (samp) {
        samp.baseNote = val;
        this.dom.sampleBaseNoteName.textContent = midiNoteToString(val);
      }
    });

    this.dom.sampleTranspose.addEventListener('change', (e) => {
      const samp = this.getCurrentSample();
      if (samp) samp.transpose = parseInt(e.target.value, 10) || 0;
    });

    this.dom.sampleFinetune.addEventListener('change', (e) => {
      const samp = this.getCurrentSample();
      if (samp) samp.finetune = parseInt(e.target.value, 10) || 0;
    });

    this.dom.sampleVolume.addEventListener('input', (e) => {
      const samp = this.getCurrentSample();
      if (samp) {
        samp.volume = parseFloat(e.target.value);
        this.dom.sampleVolVal.textContent = Math.round(samp.volume * 100) + '%';
      }
    });

    this.dom.samplePanning.addEventListener('input', (e) => {
      const samp = this.getCurrentSample();
      if (samp) {
        samp.panning = parseFloat(e.target.value);
        const p = Math.round((samp.panning - 0.5) * 100);
        this.dom.samplePanVal.textContent = p === 0 ? 'CTR' : (p < 0 ? `L${Math.abs(p)}` : `R${p}`);
      }
    });

    this.dom.sampleLoopMode.addEventListener('change', (e) => {
      const samp = this.getCurrentSample();
      if (samp) {
        samp.loopMode = e.target.value;
        this.renderWaveform(samp);
      }
    });

    this.dom.sampleLoopStart.addEventListener('change', (e) => {
      const samp = this.getCurrentSample();
      if (samp) {
        samp.loopStart = parseInt(e.target.value, 10) || 0;
        this.renderWaveform(samp);
      }
    });

    this.dom.sampleLoopEnd.addEventListener('change', (e) => {
      const samp = this.getCurrentSample();
      if (samp) {
        samp.loopEnd = parseInt(e.target.value, 10) || 0;
        this.renderWaveform(samp);
      }
    });

    // selection action bar (touch path to the batch ops)
    const selBar = document.getElementById('selection-bar');
    if (selBar) {
      selBar.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-sel-op]');
        if (!btn) return;
        const op = btn.dataset.selOp;
        if (op === 'select-mode') {
          this.selectMode = !this.selectMode;
          btn.classList.toggle('active', this.selectMode);
          btn.setAttribute('aria-pressed',
            this.selectMode ? 'true' : 'false');
          this.showStatusNote(this.selectMode
            ? 'select mode on — drag on the grid to select'
            : 'select mode off');
          return;
        }
        if (op === 'all') {
          if (!this.song || this.isPlayerMode()) return;
          const sel = escalateSelection(this.song,
            this.currentPatIdx, this.cursorCell(), this.selection);
          this.setSelection(sel, this.cursorCell());
          this.showStatusNote(selectionLabel(sel).toLowerCase());
          return;
        }
        this.selectionOp(op);
      });
    }
    const saveProjectBtn =
      document.getElementById('btn-save-project');
    if (saveProjectBtn) {
      saveProjectBtn.addEventListener('click',
        () => this.saveProject());
    }

    // Keyboard navigation and editing
    window.addEventListener('keydown', (e) => this.handleKeyDown(e));
    window.addEventListener('keyup', (e) => this.handleKeyUp(e));
    // a held key/pointer whose release happens off-window must
    // not sustain forever (oz, dec 13: stuck notes)
    window.addEventListener('blur', () => this.stopAllAuditions());
    window.addEventListener('resize', () => {
      this._rowMetrics = null;
    });
    // Audio unlock on user gesture
    const unlockAudio = async () => {
      await this.audio.init();
      window.removeEventListener('click', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
    window.addEventListener('click', unlockAudio, { once: true });
    window.addEventListener('keydown', unlockAudio, { once: true });

    // Drag and drop support
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const file = e.dataTransfer.files[0];
        const buf = await file.arrayBuffer();
        if (file.name.match(/\.(xrns|mod|xm|s3m|it|spc|rsn|rar|gbs|nsf|nsfe|vgm|vgz|sid)$/i)) {
          this.setCurrentLibraryItem(null);
          this.loadXrnsData(new Uint8Array(buf), file.name);
        } else if (file.name.match(/\.(wav|flac|ogg|mp3)$/i)) {
          this.loadSampleBuffer(buf, file.name);
        }
      }
    });

    // Persist session before unload
    window.addEventListener('beforeunload', () => {
      this.saveToStorage();
    });

    this.setupRemoteControl();
  }

  // ---- remote control (phone -> projector -> this demo) --------------
  // A postMessage listener so a presentation page can drive this tracker
  // from a phone remote. Allow-list only: named commands, no eval, no
  // generic code. Origin-checked: the presentation page on
  // casuconsulto.click and its iop subdomain, plus localhost (your own
  // machine, for local testing only). The projector page is the
  // middleman — the phone never talks to this demo directly, and demo
  // commands travel on their own channel, never mixed into the
  // slide-state channel.
  // Commands (message: {type:'demo-command', cmd, arg}):
  //   load <arg> — load a song from the chiptune library. arg is, in
  //     order: a library id (e.g. 'xm-138'), an exact file name
  //     (e.g. 'CORE - Power ISO 3.1kg.xm'), an exact title
  //     (case-insensitive, e.g. 'dead feelings'), or 'demo' for the
  //     bundled demo song. The id is the reliable one.
  //   play — start playback of the loaded song (resumes if paused).
  //   stop — true stop: halts playback and returns to line 0.
  //   pause — halt playback, keeping the current position.
  //   status — no action, just the state reply.
  // Every accepted command gets a best-effort reply to the sender:
  //   {type:'demo-state', demo:'trackist', ok, cmd, state, track,
  //    position} — state is 'playing' | 'paused' | 'stopped' | 'idle'.
  // Note: AudioContext.resume() needs a user gesture somewhere on the
  // projector page first (browser autoplay rules) — a remote play before
  // anyone has interacted with the page may leave the context suspended
  // and the song silent, and the reply will honestly say so (ok:false,
  // state:'stopped' with a suspended context). Once playback has started
  // once, remote play/pause/stop work.
  setupRemoteControl() {
    const REMOTE_ORIGINS = ['https://casuconsulto.click', 'https://iop.casuconsulto.click'];
    const REMOTE_LOCALHOST = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
    const remoteAllowed = (origin) => {
      if (REMOTE_ORIGINS.indexOf(origin) > -1) return true;
      return REMOTE_LOCALHOST.test(origin || '');
    };

    const remoteState = () => {
      const g = this.song && this.song.global;
      const track = this._remoteTrack || (g ? {
        title: g.songName || 'Untitled',
        artist: g.artist || 'Unknown',
        name: null,
        id: null
      } : null);
      let state = 'idle';
      if (this.song) {
        if (this.audio.isPlaying) state = 'playing';
        else if (this.audio.currentLineIndex > 0) state = 'paused';
        else state = 'stopped';
      }
      return {
        type: 'demo-state',
        demo: 'trackist',
        state,
        track,
        position: {
          sequenceIndex: this.audio.currentSeqIndex,
          lineIndex: this.audio.currentLineIndex,
          contextState: this.audio.ctx ? this.audio.ctx.state : 'no-context'
        }
      };
    };

    const resolveLibraryItem = (arg) => {
      const lib = Array.isArray(this.vfsLibrary) ? this.vfsLibrary : [];
      const needle = String(arg).trim();
      // 1. exact library id, e.g. 'xm-138'
      let item = lib.find(f => f.id === needle);
      if (item) return item;
      // 2. exact file name, e.g. 'CORE - Power ISO 3.1kg.xm'
      item = lib.find(f => f.name === needle);
      if (item) return item;
      // 3. exact title, case-insensitive, e.g. 'dead feelings'
      const lower = needle.toLowerCase();
      item = lib.find(f => (f.title || '').toLowerCase() === lower);
      if (item) return item;
      // 4. first title containing the text, case-insensitive
      item = lib.find(f => (f.title || '').toLowerCase().includes(lower));
      if (item) return item;
      return null;
    };

    const remoteLoad = async (arg) => {
      if (!arg) return false;
      if (String(arg).trim().toLowerCase() === 'demo') {
        try {
          const res = await fetch('./demo.xrns');
          if (!res.ok) return false;
          const buf = await res.arrayBuffer();
          this.audio.stop();
          this.setCurrentLibraryItem({ ...DEMO_XRNS_ITEM, demo: true });
          await this.loadXrnsData(new Uint8Array(buf), 'DemoSong - Sunjammer - I Understand Now.xrns');
          this._remoteTrack = { id: 'demo', title: 'I Understand Now', artist: 'Sunjammer', name: 'DemoSong - Sunjammer - I Understand Now.xrns' };
          return true;
        } catch (e) {
          console.warn('Remote load demo song failed:', e);
          return false;
        }
      }
      try {
        if (!this.vfsLibrary) await this.loadVfsTree(false);
        const item = resolveLibraryItem(arg);
        if (!item) return false;
        const fetchUrl = item.url || ('chiptunes/' + (item.subpath || item.name));
        const resp = await fetch(fetchUrl);
        if (!resp.ok) return false;
        const buf = await resp.arrayBuffer();
        // Select it in the UI first, exactly as a user clicking the
        // library entry would, then load it the same way the UI does.
        this.selectVfsItem({ ...item, source: 'library' });
        this.audio.stop();
        this.setCurrentLibraryItem({ ...item, source: 'library' });
        await this.loadXrnsData(new Uint8Array(buf), item.name);
        this._remoteTrack = {
          id: item.id || null,
          title: item.title || item.name,
          artist: item.artist || 'Unknown',
          name: item.name
        };
        return true;
      } catch (e) {
        console.warn('Remote load failed:', e);
        return false;
      }
    };

    const handleRemoteCommand = async (cmd, arg) => {
      switch (cmd) {
        case 'load':
          return await remoteLoad(arg);
        case 'play': {
          if (!this.song) return false;
          if (this.audio.isPlaying) return true;
          // play() awaits ctx.resume(), which never resolves while the
          // context is suspended waiting for a user gesture — so race it
          // against a timeout, or a remote play before anyone has touched
          // the projector page would hang the command (and its reply)
          // forever instead of reporting the block honestly.
          await Promise.race([
            this.audio.play(),
            new Promise(r => setTimeout(r, 3000))
          ]);
          // Honest check: if the context is still suspended (no user
          // gesture yet on the projector page), nothing is actually
          // sounding even though play() ran.
          if (this.audio.ctx && this.audio.ctx.state === 'suspended') return false;
          return this.audio.isPlaying;
        }
        case 'stop':
          this.audio.stop();
          this.highlightPlayingLine(this.cursor.lineIdx);
          this.updatePosIndicator(this.currentSeqIdx, this.currentPatIdx, this.cursor.lineIdx);
          return true;
        case 'pause':
          this.audio.pause();
          return true;
        case 'status':
          return true;
        default:
          return false;
      }
    };

    window.addEventListener('message', async (ev) => {
      if (!remoteAllowed(ev.origin)) return;
      const msg = ev.data || {};
      if (msg.type !== 'demo-command') return;
      const ok = await handleRemoteCommand(msg.cmd, msg.arg);
      // Let play()/stop() settle before reporting state.
      const src = ev.source;
      const origin = ev.origin;
      setTimeout(() => {
        if (!src || !src.postMessage) return;
        const st = remoteState();
        st.ok = ok;
        st.cmd = msg.cmd;
        try { src.postMessage(st, origin); } catch (e) { /* gone */ }
      }, 250);
    });
  }

  toggleEditMode() {
    this.editMode = !this.editMode;
    this.dom.btnEdit.classList.toggle('active', this.editMode);
    this.dom.btnEdit.textContent = this.editMode ? 'REC ON' : 'REC OFF';
    this.dom.editBadge.classList.toggle('edit-on', this.editMode);
    this.dom.editBadge.classList.toggle('edit-off', !this.editMode);
    this.dom.editBadge.textContent = this.editMode ? 'REC ON' : 'REC OFF';
  }

  isPlayerMode() {
    return document.documentElement.dataset.mode === 'player';
  }

  setOctaveValue(octave) {
    const value = clampOctave(octave);
    this.currentOctave = value;
    if (this.dom.inputOctave && String(this.dom.inputOctave.value) !== String(value)) {
      this.dom.inputOctave.value = String(value);
      // piano.js hears this and re-renders board + octave label
      this.dom.inputOctave.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  switchSidebarTab(tab) {
    this.activeSidebarTab = tab;
    this.dom.tabMatrix.classList.toggle('active', tab === 'matrix');
    this.dom.tabInst.classList.toggle('active', tab === 'inst');
    this.dom.tabSampler.classList.toggle('active', tab === 'sampler');
    this.dom.tabMixer.classList.toggle('active', tab === 'mixer');
    if (this.dom.tabPool) {
      this.dom.tabPool.classList.toggle('active', tab === 'pool');
    }
    // files lives in the left drawer now (js/chrome.js), not a sidebar tab

    this.dom.panelMatrix.style.display = tab === 'matrix' ? 'flex' : 'none';
    this.dom.panelInst.style.display = tab === 'inst' ? 'flex' : 'none';
    this.dom.panelSampler.style.display = tab === 'sampler' ? 'flex' : 'none';
    this.dom.panelMixer.style.display = tab === 'mixer' ? 'flex' : 'none';
    if (this.dom.panelPool) {
      this.dom.panelPool.style.display = tab === 'pool' ? 'flex' : 'none';
    }
    if (tab === 'pool') this.renderPool();

    if (tab === 'sampler') {
      this.syncSamplerUI();
    }
  }

  getCurrentInstrument() {
    if (!this.song) return null;
    return this.song.instruments[this.currentInstrumentIdx] || null;
  }

  // pattern entry / bottom sheet / typing audition address
  // the meta when a pool sub is selected for editing; the sub
  // itself is for synth-lab/sampler editing and row audition.
  effectiveInstrumentIdx() {
    if (!this.song) return this.currentInstrumentIdx;
    const inst = this.song.instruments[this.currentInstrumentIdx];
    if (isPoolInstrument(inst)) {
      const owner = owningMetaIndex(this.song.instruments,
        this.currentInstrumentIdx);
      if (owner >= 0) return owner;
    }
    return this.currentInstrumentIdx;
  }

  poolAction(action, idx) {
    if (!this.song) return;
    const inst = this.song.instruments[idx];
    const result = action === 'promote'
      ? promotePoolInstrument(this.song, idx)
      : action === 'demote'
        ? demoteToPool(this.song, idx)
        : deletePoolInstrument(this.song, idx);
    if (!result.ok) {
      alert(result.error);
      return;
    }
    if (action === 'delete' &&
        this.currentInstrumentIdx >= this.song.instruments.length) {
      this.currentInstrumentIdx =
        Math.max(0, this.song.instruments.length - 1);
    }
    this.renderInstruments();
    this.renderPool();
    this.syncSamplerUI();
    if (this.inspector) this.inspector.refresh();
    this.triggerAutosave();
  }

  // pool management view: every pool sub (orphans included)
  // with membership, plus top-level instruments for demote.
  renderPool() {
    const list = this.dom.poolList;
    if (!list) return;
    list.innerHTML = '';
    if (!this.song) return;
    const instruments = this.song.instruments;
    const row = (inst, i, actions) => {
      const item = document.createElement('div');
      item.className = 'inst-item pool-item' +
        (i === this.currentInstrumentIdx ? ' active' : '');
      item.dataset.instIdx = String(i);
      const nameSpan = document.createElement('span');
      nameSpan.className = 'inst-name';
      nameSpan.textContent = (inst.name || `Instrument ${i}`) +
        (isSynthInstrument(inst) ? ` [synth:${inst.synth.engine}]` : '') +
        (isMetaInstrument(inst)
          ? ` [meta:${inst.meta.mapping.type}]` : '');
      item.appendChild(nameSpan);
      const sub = document.createElement('span');
      sub.className = 'pool-sub';
      sub.textContent = isPoolInstrument(inst)
        ? `${inst.poolId} · ${membershipLabel(instruments, inst.poolId)}`
        : `${String(i).padStart(2, '0')} · top-level`;
      item.appendChild(sub);
      for (const [label, action] of actions) {
        const btn = document.createElement('button');
        btn.className = 'btn-mini';
        btn.type = 'button';
        btn.textContent = label;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.poolAction(action, i);
        });
        item.appendChild(btn);
      }
      const playBtn = document.createElement('button');
      playBtn.className = 'btn-mini';
      playBtn.textContent = '🔊';
      playBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.auditionInstrument(i, 48);
      });
      item.appendChild(playBtn);
      item.addEventListener('click', () => {
        this.currentInstrumentIdx = i;
        this.currentSampleIdx = 0;
        this.renderPool();
        this.renderInstruments();
        this.syncSamplerUI();
        if (this.inspector) this.inspector.refresh();
        if (window.TrackistPiano) window.TrackistPiano.refreshModality();
      });
      item.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.currentInstrumentIdx = i;
        this.currentSampleIdx = 0;
        if (this.inspector) {
          this.inspector.openContextMenu(i, e.clientX, e.clientY);
        }
      });
      list.appendChild(item);
    };
    const poolIdx = instruments
      .map((inst, i) => [inst, i]).filter(([inst]) => isPoolInstrument(inst));
    const head = document.createElement('div');
    head.className = 'pool-head';
    head.textContent = poolIdx.length
      ? 'pool sub-instruments' : 'pool is empty';
    list.appendChild(head);
    for (const [inst, i] of poolIdx) {
      row(inst, i, [['promote', 'promote'], ['delete', 'delete']]);
    }
    const head2 = document.createElement('div');
    head2.className = 'pool-head';
    head2.textContent = 'top-level instruments';
    list.appendChild(head2);
    instruments.forEach((inst, i) => {
      if (!isPoolInstrument(inst)) row(inst, i, [['demote', 'demote']]);
    });
  }

  // track switch selects the track's defaultInstrument (oz,
  // dec 23 2026): entering/playing a note in a track plays that
  // track's instrument, and the bottom sheet follows (drums
  // track -> kit -> pads button). no default = selection
  // unchanged. manual selection afterwards sticks until the
  // next track switch — this only runs on switch, never on
  // render. returns whether selection changed.
  selectTrackDefaultInstrument(trackIdx) {
    const di = loadInstrumentIndex(this.song, trackIdx);
    if (di === null || di === this.currentInstrumentIdx) {
      if (di !== null && window.TrackistPiano) {
        window.TrackistPiano.refreshModality();
      }
      return false;
    }
    this.currentInstrumentIdx = di;
    this.currentSampleIdx = 0;
    this.renderInstruments(); // also refreshes sheet modality
    this.syncSamplerUI();
    if (this.inspector) this.inspector.refresh();
    return true;
  }

  getCurrentSample() {
    const inst = this.getCurrentInstrument();
    if (!inst) return null;
    return inst.samples[this.currentSampleIdx] || inst.samples[0] || null;
  }

  addNewInstrument() {
    if (!this.song) return;
    const newIdx = this.song.instruments.length;
    const inst = new Instrument(`Instrument ${String(newIdx).padStart(2, '0')}`, newIdx);
    const samp = new Sample(`Sample 0`, 0);
    samp.baseNote = 48; // C-4
    inst.addSample(samp);
    this.song.instruments.push(inst);

    this.currentInstrumentIdx = newIdx;
    this.currentSampleIdx = 0;
    this.renderInstruments();
    this.switchSidebarTab('sampler');
    this.triggerAutosave();
  }

  renameInstrument() {
    const inst = this.getCurrentInstrument();
    if (!inst) return;
    const newName = prompt('Enter new instrument name:', inst.name);
    if (newName !== null && newName.trim() !== '') {
      inst.name = newName.trim();
      this.renderInstruments();
      this.syncSamplerUI();
      this.triggerAutosave();
    }
  }

  deleteInstrument() {
    if (!this.song || this.song.instruments.length <= 1) {
      alert('Cannot delete the only instrument.');
      return;
    }
    this.song.instruments.splice(this.currentInstrumentIdx, 1);
    this.song.instruments.forEach((inst, i) => inst.index = i);
    this.currentInstrumentIdx = Math.max(0, this.currentInstrumentIdx - 1);
    this.renderInstruments();
    this.syncSamplerUI();
    this.triggerAutosave();
  }

  addSequenceEntry() {
    if (!this.song) return;
    this.song._sequenceDirty = true;
    const newPatIdx = this.song.patterns.length;
    const pat = new Pattern(64, newPatIdx);
    this.song.tracks.forEach((trk, tIdx) => {
      const type = trk.type === 'SequencerMasterTrack' ? 'PatternMasterTrack' : 'PatternTrack';
      pat.tracks.push(new PatternTrack(tIdx, type));
    });
    this.song.patterns.push(pat);
    const newEntry = new SequenceEntry(newPatIdx, false, 'Untitled Section');
    this.song.sequence.push(newEntry);
    this.renderMatrix();
    this.triggerAutosave();
  }

  cloneSequenceEntry() {
    if (!this.song) return;
    this.song._sequenceDirty = true;
    const cur = this.song.sequence[this.currentSeqIdx];
    const patIdx = typeof cur === 'number' ? cur : cur.pattern;
    const newEntry = new SequenceEntry(patIdx, false, 'Copy');
    this.song.sequence.splice(this.currentSeqIdx + 1, 0, newEntry);
    this.renderMatrix();
    this.triggerAutosave();
  }

  deleteSequenceEntry() {
    if (!this.song || this.song.sequence.length <= 1) {
      alert('Cannot delete the only pattern sequence entry.');
      return;
    }
    this.song._sequenceDirty = true;
    this.song.sequence.splice(this.currentSeqIdx, 1);
    this.currentSeqIdx = Math.max(0, this.currentSeqIdx - 1);
    this.currentPatIdx = this.song.getSequencePattern(this.currentSeqIdx);
    this.renderMatrix();
    this.renderPattern();
    this.triggerAutosave();
  }

  async handleSampleUpload(e) {
    const file = e.target.files[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    await this.loadSampleBuffer(buf, file.name);
  }

  async loadSampleBuffer(arrayBuffer, fileName) {
    this.audio.init();
    const inst = this.getCurrentInstrument();
    if (!inst) return;

    let samp = inst.samples[this.currentSampleIdx];
    if (!samp) {
      samp = inst.addSample(new Sample(fileName, 0));
    }

    try {
      const audioBuffer = await this.audio.ctx.decodeAudioData(arrayBuffer.slice(0));
      samp.audioBuffer = audioBuffer;
      samp.name = fileName.replace(/\.[^/.]+$/, '');
      samp.loopStart = 0;
      samp.loopEnd = audioBuffer.length;
      samp.data = new Uint8Array(arrayBuffer);

      this.syncSamplerUI();
      this.triggerAutosave();
    } catch (err) {
      alert(`Could not decode audio file: ${err.message}`);
    }
  }

  async handleGenerateSynth() {
    this.audio.init();
    const inst = this.getCurrentInstrument();
    if (!inst) return;

    const synthType = this.dom.selectSynthType.value;
    const { wavBytes, name } = generateSynthSample(synthType);

    let samp = inst.samples[this.currentSampleIdx];
    if (!samp) {
      samp = inst.addSample(new Sample(name, 0));
    }

    samp.name = name;
    samp.data = wavBytes;
    samp.baseNote = 48; // C-4
    samp.transpose = 0;
    samp.finetune = 0;

    const copyBuf = wavBytes.buffer.slice(wavBytes.byteOffset, wavBytes.byteOffset + wavBytes.byteLength);
    samp.audioBuffer = await this.audio.ctx.decodeAudioData(copyBuf);
    samp.loopStart = 0;
    samp.loopEnd = samp.audioBuffer.length;
    if (synthType === 'saw-lead') {
      samp.loopMode = 'Forward';
      samp.loopStart = Math.floor(samp.audioBuffer.sampleRate * 0.1);
      samp.loopEnd = Math.floor(samp.audioBuffer.sampleRate * 0.9);
    } else {
      samp.loopMode = 'Off';
    }

    this.renderInstruments();
    this.syncSamplerUI();
    this.auditionCurrentSample();
  }

  initSynthLab() {
    if (!this.dom.synthLabModal) return;

    if (this.dom.btnOpenSynthLab) {
      this.dom.btnOpenSynthLab.addEventListener('click', () => this.openSynthLab());
    }
    if (this.dom.btnCloseSynthLab) {
      this.dom.btnCloseSynthLab.addEventListener('click', () => this.closeSynthLab());
    }
    this.dom.synthLabModal.addEventListener('click', (e) => {
      if (e.target === this.dom.synthLabModal) this.closeSynthLab();
    });

    this.dom.synthEngineTabs.forEach(tab => {
      tab.addEventListener('click', () => {
        const engine = tab.getAttribute('data-engine');
        this.switchLabEngine(engine);
      });
    });

    this.setupLabRangeSync();

    const drumModelSelect = document.getElementById('drum-model');
    if (drumModelSelect) {
      drumModelSelect.addEventListener('change', () => {
        const m = drumModelSelect.value;
        const matchingPreset = (SYNTH_PRESETS.drum || []).find(p => p.model === m);
        if (matchingPreset) {
          this.applyLabPreset('drum', matchingPreset);
        }
      });
    }

    if (this.dom.synthLabPresetSelect) {
      this.dom.synthLabPresetSelect.addEventListener('change', (e) => {
        const presetId = e.target.value;
        const presets = SYNTH_PRESETS[this.currentLabEngine] || [];
        const preset = presets.find(p => p.id === presetId);
        if (preset) {
          this.applyLabPreset(this.currentLabEngine, preset);
        }
      });
    }

    if (this.dom.btnSynthLabTest) {
      this.dom.btnSynthLabTest.addEventListener('click', () => this.auditionLabSynth());
    }
    if (this.dom.btnSynthLabCommit) {
      this.dom.btnSynthLabCommit.addEventListener('click', () => this.commitLabSynth(false));
    }
    if (this.dom.btnSynthLabCommitLive) {
      this.dom.btnSynthLabCommitLive.addEventListener('click', () => this.commitLabSynth(true));
    }
    if (this.dom.btnAcidDemo) {
      this.dom.btnAcidDemo.addEventListener('click', () => this.addAcidDemo());
    }
  }

  setupLabRangeSync() {
    const pairs = [
      ['drum-pitch', 'drum-pitch-val', v => `${v}Hz`],
      ['drum-body-decay', 'drum-body-decay-val', v => `${v}`],
      ['drum-start-pitch', 'drum-start-pitch-val', v => `${v}Hz`],
      ['drum-pitch-decay', 'drum-pitch-decay-val', v => `${v}`],
      ['drum-click', 'drum-click-val', v => `${Math.round(v * 100)}%`],
      ['drum-tone', 'drum-tone-val', v => `${v}Hz`],
      ['drum-snap', 'drum-snap-val', v => `${Math.round(v * 100)}%`],
      ['drum-drive', 'drum-drive-val', v => `${parseFloat(v).toFixed(1)}x`],

      ['sub-detune', 'sub-detune-val', v => `${v > 0 ? '+' : ''}${v}c`],
      ['sub-osc2-mix', 'sub-osc2-mix-val', v => `${Math.round(v * 100)}%`],
      ['sub-sublevel', 'sub-sublevel-val', v => `${Math.round(v * 100)}%`],
      ['sub-cutoff', 'sub-cutoff-val', v => `${v}Hz`],
      ['sub-reso', 'sub-reso-val', v => `${parseFloat(v).toFixed(1)}`],
      ['sub-filter-env', 'sub-filter-env-val', v => `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`],
      ['sub-filter-decay', 'sub-filter-decay-val', v => `${parseFloat(v).toFixed(2)}s`],
      ['sub-attack', 'sub-attack-val', v => `${Math.round(v * 1000)}ms`],
      ['sub-decay', 'sub-decay-val', v => `${parseFloat(v).toFixed(2)}s`],
      ['sub-sustain', 'sub-sustain-val', v => `${Math.round(v * 100)}%`],
      ['sub-drive', 'sub-drive-val', v => `${parseFloat(v).toFixed(1)}x`],

      ['add-inharm', 'add-inharm-val', v => `${parseFloat(v).toFixed(2)}`],
      ['add-damping', 'add-damping-val', v => `${Math.round(v * 100)}%`],
      ['add-decay', 'add-decay-val', v => `${parseFloat(v).toFixed(1)}s`],
      ['add-sustain', 'add-sustain-val', v => `${Math.round(v * 100)}%`],

      ['fm-index', 'fm-index-val', v => `${parseFloat(v).toFixed(1)}`],
      ['fm-mod-decay', 'fm-mod-decay-val', v => `${parseFloat(v).toFixed(2)}s`],
      ['fm-feedback', 'fm-feedback-val', v => `${Math.round(v * 100)}%`],
      ['fm-attack', 'fm-attack-val', v => `${Math.round(v * 1000)}ms`],
      ['fm-decay', 'fm-decay-val', v => `${parseFloat(v).toFixed(2)}s`],
      ['fm-sustain', 'fm-sustain-val', v => `${Math.round(v * 100)}%`],

      ['basic-pw', 'basic-pw-val', v => `${Math.round(v * 100)}%`],
      ['basic-pitch-mod', 'basic-pitch-mod-val', v => `${v > 0 ? '+' : ''}${v} st`],
      ['basic-attack', 'basic-attack-val', v => `${Math.round(v * 1000)}ms`],
      ['basic-decay', 'basic-decay-val', v => `${parseFloat(v).toFixed(2)}s`],
      ['basic-sustain', 'basic-sustain-val', v => `${Math.round(v * 100)}%`],

      // Full Featured Modular Drum Badges
      ['drum-full-base-pitch', 'drum-full-base-pitch-val', v => `${v}Hz`],
      ['drum-full-start-pitch', 'drum-full-start-pitch-val', v => `${v}Hz`],
      ['drum-full-pitch-decay', 'drum-full-pitch-decay-val', v => `${v}`],
      ['drum-full-tone-decay', 'drum-full-tone-decay-val', v => `${parseFloat(v).toFixed(1)}`],
      ['drum-full-tone-mix', 'drum-full-tone-mix-val', v => `${Math.round(v * 100)}%`],
      ['drum-full-fm-ratio', 'drum-full-fm-ratio-val', v => `${parseFloat(v).toFixed(1)}x`],
      ['drum-full-fm-index', 'drum-full-fm-index-val', v => `${parseFloat(v).toFixed(1)}`],
      ['drum-full-noise-cutoff', 'drum-full-noise-cutoff-val', v => `${v}Hz`],
      ['drum-full-noise-reso', 'drum-full-noise-reso-val', v => `${parseFloat(v).toFixed(1)}`],
      ['drum-full-noise-attack', 'drum-full-noise-attack-val', v => `${Math.round(v * 1000)}ms`],
      ['drum-full-noise-decay', 'drum-full-noise-decay-val', v => `${v}`],
      ['drum-full-noise-mix', 'drum-full-noise-mix-val', v => `${Math.round(v * 100)}%`],
      ['drum-full-click-level', 'drum-full-click-level-val', v => `${Math.round(v * 100)}%`],
      ['drum-full-click-pitch', 'drum-full-click-pitch-val', v => `${v}Hz`],
      ['drum-full-drive', 'drum-full-drive-val', v => `${parseFloat(v).toFixed(1)}x`],
      ['drum-full-snap', 'drum-full-snap-val', v => `${Math.round(v * 100)}%`],
      ['drum-full-body-decay', 'drum-full-body-decay-val', v => `${parseFloat(v).toFixed(1)}`],
      ['drum-full-master-vol', 'drum-full-master-vol-val', v => `${Math.round(v * 100)}%`],

      // SFXR Badges
      ['sfxr-env-attack', 'sfxr-env-attack-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-env-sustain', 'sfxr-env-sustain-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-env-punch', 'sfxr-env-punch-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-env-decay', 'sfxr-env-decay-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-base-freq', 'sfxr-base-freq-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-freq-limit', 'sfxr-freq-limit-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-freq-ramp', 'sfxr-freq-ramp-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-vib-strength', 'sfxr-vib-strength-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-vib-speed', 'sfxr-vib-speed-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-arp-mod', 'sfxr-arp-mod-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-arp-speed', 'sfxr-arp-speed-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-duty', 'sfxr-duty-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-duty-ramp', 'sfxr-duty-ramp-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-repeat-speed', 'sfxr-repeat-speed-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-lpf-freq', 'sfxr-lpf-freq-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-lpf-resonance', 'sfxr-lpf-resonance-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-hpf-freq', 'sfxr-hpf-freq-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-pha-offset', 'sfxr-pha-offset-val', v => parseFloat(v).toFixed(2)],
      ['sfxr-pha-ramp', 'sfxr-pha-ramp-val', v => parseFloat(v).toFixed(2)]
    ];

    pairs.forEach(([inputId, valId, fmt]) => {
      const input = document.getElementById(inputId);
      const valEl = document.getElementById(valId);
      if (input && valEl) {
        input.addEventListener('input', () => {
          valEl.textContent = fmt(input.value);
        });
      }
    });

    // Drum Mode toggle: Basic vs Full Featured
    this.drumMode = 'basic';
    const btnDrumBasic = document.getElementById('btn-drum-mode-basic');
    const btnDrumFull = document.getElementById('btn-drum-mode-full');
    const drumBasicPanel = document.getElementById('drum-basic-controls');
    const drumFullPanel = document.getElementById('drum-full-controls');

    if (btnDrumBasic && btnDrumFull) {
      btnDrumBasic.addEventListener('click', () => {
        this.drumMode = 'basic';
        btnDrumBasic.classList.add('active');
        btnDrumFull.classList.remove('active');
        if (drumBasicPanel) drumBasicPanel.style.display = 'grid';
        if (drumFullPanel) drumFullPanel.style.display = 'none';
      });
      btnDrumFull.addEventListener('click', () => {
        this.drumMode = 'full';
        btnDrumFull.classList.add('active');
        btnDrumBasic.classList.remove('active');
        if (drumBasicPanel) drumBasicPanel.style.display = 'none';
        if (drumFullPanel) drumFullPanel.style.display = 'grid';
      });
    }

    // SFXR Preset Buttons
    document.querySelectorAll('.btn-sfxr-preset[data-preset]').forEach(btn => {
      btn.addEventListener('click', () => {
        const pKey = btn.getAttribute('data-preset');
        if (SFXR_PRESETS && SFXR_PRESETS[pKey]) {
          const p = SFXR_PRESETS[pKey]();
          this.applySfxrParams(p);
          this.auditionLabSynth();
        }
      });
    });

    const btnMutate = document.getElementById('btn-sfxr-mutate');
    if (btnMutate) {
      btnMutate.addEventListener('click', () => {
        this.mutateSfxrParams();
        this.auditionLabSynth();
      });
    }
  }

  applySfxrParams(p) {
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el && val !== undefined) {
        el.value = val;
        el.dispatchEvent(new Event('input'));
      }
    };
    if (p.waveType !== undefined) setVal('sfxr-wave', p.waveType);
    setVal('sfxr-env-attack', p.p_env_attack);
    setVal('sfxr-env-sustain', p.p_env_sustain);
    setVal('sfxr-env-punch', p.p_env_punch);
    setVal('sfxr-env-decay', p.p_env_decay);
    setVal('sfxr-base-freq', p.p_base_freq);
    setVal('sfxr-freq-limit', p.p_freq_limit);
    setVal('sfxr-freq-ramp', p.p_freq_ramp);
    setVal('sfxr-vib-strength', p.p_vib_strength);
    setVal('sfxr-vib-speed', p.p_vib_speed);
    setVal('sfxr-arp-mod', p.p_arp_mod);
    setVal('sfxr-arp-speed', p.p_arp_speed);
    setVal('sfxr-duty', p.p_duty);
    setVal('sfxr-duty-ramp', p.p_duty_ramp);
    setVal('sfxr-repeat-speed', p.p_repeat_speed);
    setVal('sfxr-lpf-freq', p.p_lpf_freq);
    setVal('sfxr-lpf-resonance', p.p_lpf_resonance);
    setVal('sfxr-hpf-freq', p.p_hpf_freq);
    setVal('sfxr-pha-offset', p.p_pha_offset);
    setVal('sfxr-pha-ramp', p.p_pha_ramp);
  }

  mutateSfxrParams() {
    const mutateInput = (id, amount = 0.08) => {
      const el = document.getElementById(id);
      if (el) {
        let cur = parseFloat(el.value);
        if (isNaN(cur)) cur = 0;
        const delta = (Math.random() * 2 - 1) * amount;
        const min = parseFloat(el.min || 0);
        const max = parseFloat(el.max || 1);
        el.value = Math.max(min, Math.min(max, cur + delta));
        el.dispatchEvent(new Event('input'));
      }
    };
    [
      'sfxr-base-freq', 'sfxr-freq-ramp', 'sfxr-env-attack', 'sfxr-env-sustain',
      'sfxr-env-decay', 'sfxr-vib-strength', 'sfxr-vib-speed', 'sfxr-duty',
      'sfxr-lpf-freq', 'sfxr-lpf-resonance', 'sfxr-arp-mod'
    ].forEach(id => mutateInput(id));
  }

  openSynthLab() {
    this.dom.synthLabModal.style.display = 'flex';
    this.switchLabEngine(this.currentLabEngine || 'drum');
  }

  closeSynthLab() {
    this.stopAudition('synth-lab');
    this.dom.synthLabModal.style.display = 'none';
  }

  switchLabEngine(engine) {
    this.currentLabEngine = engine;
    this.dom.synthEngineTabs.forEach(t => {
      t.classList.toggle('active', t.getAttribute('data-engine') === engine);
    });

    const panels = ['drum', 'subtractive', 'additive', 'fm', 'basic', 'sfxr'];
    panels.forEach(p => {
      const panel = document.getElementById(`engine-panel-${p}`);
      if (panel) {
        panel.style.display = (p === engine) ? 'block' : 'none';
      }
    });

    this.populateLabPresets(engine);
  }

  populateLabPresets(engine) {
    const select = this.dom.synthLabPresetSelect;
    if (!select) return;
    select.innerHTML = '';
    const presets = SYNTH_PRESETS[engine] || [];
    presets.forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      select.appendChild(opt);
    });

    if (presets.length > 0) {
      select.value = presets[0].id;
      this.applyLabPreset(engine, presets[0]);
    }
  }

  applyLabPreset(engine, preset) {
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el && val !== undefined) {
        el.value = val;
        el.dispatchEvent(new Event('input'));
      }
    };

    if (engine === 'drum') {
      setVal('drum-model', preset.model);
      setVal('drum-pitch', preset.basePitch);
      setVal('drum-start-pitch', preset.startPitch || preset.basePitch);
      setVal('drum-pitch-decay', preset.pitchDecay || 25);
      setVal('drum-body-decay', preset.bodyDecay || preset.decay || 4);
      setVal('drum-click', preset.clickLevel !== undefined ? preset.clickLevel : 0.5);
      setVal('drum-tone', preset.tone || 2800);
      setVal('drum-snap', preset.snap !== undefined ? preset.snap : 0.7);
      setVal('drum-drive', preset.drive || 1.2);
      // full panel follows the preset too, so a hat preset
      // auditioned/committed from full mode is the same
      // noise-only voice (toneMix 0) as basic/live/bake.
      if (preset.toneMix !== undefined) {
        setVal('drum-full-tone-mix', preset.toneMix);
      }
      if (preset.noiseMix !== undefined) {
        setVal('drum-full-noise-mix', preset.noiseMix);
      }
      if (preset.tone !== undefined) {
        setVal('drum-full-noise-cutoff', preset.tone);
        setVal('drum-full-noise-filter', 'hp');
        setVal('drum-full-noise-type', 'white');
      }
      if (preset.decay !== undefined) {
        setVal('drum-full-noise-decay', preset.decay);
        setVal('drum-full-body-decay', preset.decay);
        setVal('drum-full-tone-decay', preset.decay);
      }
    } else if (engine === 'subtractive') {
      setVal('sub-osc1', preset.osc1Type);
      setVal('sub-osc2', preset.osc2Type);
      setVal('sub-detune', preset.osc2DetuneCents);
      setVal('sub-osc2-mix', preset.osc2Mix);
      setVal('sub-sublevel', preset.subLevel);
      setVal('sub-filter-type', preset.filterType || 'lp');
      setVal('sub-cutoff', preset.cutoff);
      setVal('sub-reso', preset.resonance);
      setVal('sub-filter-env', preset.filterEnvAmt);
      setVal('sub-filter-decay', preset.filterDecay);
      setVal('sub-attack', preset.ampAttack);
      setVal('sub-decay', preset.ampDecay);
      setVal('sub-sustain', preset.ampSustain);
      setVal('sub-drive', preset.drive);
    } else if (engine === 'additive') {
      if (preset.partials) {
        preset.partials.forEach((p, idx) => {
          setVal(`add-h${idx + 1}`, p);
        });
      }
      setVal('add-inharm', preset.inharmonicity);
      setVal('add-damping', preset.damping);
      setVal('add-decay', preset.decay);
      setVal('add-sustain', preset.sustain);
    } else if (engine === 'fm') {
      setVal('fm-ratio', preset.ratio);
      setVal('fm-index', preset.modIndex);
      setVal('fm-mod-decay', preset.modDecay);
      setVal('fm-feedback', preset.feedback);
      setVal('fm-attack', preset.ampAttack);
      setVal('fm-decay', preset.ampDecay);
      setVal('fm-sustain', preset.ampSustain);
    } else if (engine === 'basic') {
      setVal('basic-wave', preset.wave);
      setVal('basic-pw', preset.pulseWidth !== undefined ? preset.pulseWidth : 0.5);
      setVal('basic-pitch-mod', preset.pitchModSt || 0);
      setVal('basic-attack', preset.ampAttack);
      setVal('basic-decay', preset.ampDecay);
      setVal('basic-sustain', preset.ampSustain);
    }
  }

  collectLabParams(engine) {
    const getVal = (id, fallback) => {
      const el = document.getElementById(id);
      return el ? el.value : fallback;
    };
    const getNum = (id, fallback) => {
      const el = document.getElementById(id);
      return el ? parseFloat(el.value) : fallback;
    };

    if (engine === 'drum') {
      if (this.drumMode === 'full') {
        return {
          mode: 'full',
          toneWave: getVal('drum-full-wave', 'sine'),
          basePitch: getNum('drum-full-base-pitch', 50),
          startPitch: getNum('drum-full-start-pitch', 220),
          pitchDecay: getNum('drum-full-pitch-decay', 30),
          toneDecay: getNum('drum-full-tone-decay', 4.0),
          toneMix: getNum('drum-full-tone-mix', 0.8),
          fmRatio: getNum('drum-full-fm-ratio', 1.5),
          fmIndex: getNum('drum-full-fm-index', 2.0),
          noiseType: getVal('drum-full-noise-type', 'white'),
          noiseFilterType: getVal('drum-full-noise-filter', 'bp'),
          noiseCutoff: getNum('drum-full-noise-cutoff', 3200),
          noiseReso: getNum('drum-full-noise-reso', 1.5),
          noiseAttack: getNum('drum-full-noise-attack', 0.0),
          noiseDecay: getNum('drum-full-noise-decay', 14),
          noiseMix: getNum('drum-full-noise-mix', 0.5),
          clickType: getVal('drum-full-click-type', 'impulse'),
          clickLevel: getNum('drum-full-click-level', 0.4),
          clickPitch: getNum('drum-full-click-pitch', 2500),
          drive: getNum('drum-full-drive', 1.3),
          snap: getNum('drum-full-snap', 0.5),
          bodyDecay: getNum('drum-full-body-decay', 3.5),
          masterVol: getNum('drum-full-master-vol', 0.9),
          name: 'Full Modular Drum'
        };
      }
      const model = getVal('drum-model', 'kick');
      const modelText = document.getElementById('drum-model')?.selectedOptions[0]?.text || 'Drum';
      return {
        model,
        basePitch: getNum('drum-pitch', 48),
        startPitch: getNum('drum-start-pitch', 180),
        pitchDecay: getNum('drum-pitch-decay', 28),
        bodyDecay: getNum('drum-body-decay', 3.5),
        clickLevel: getNum('drum-click', 0.5),
        tone: getNum('drum-tone', 2800),
        snap: getNum('drum-snap', 0.7),
        drive: getNum('drum-drive', 1.3),
        name: modelText
      };
    }

    if (engine === 'subtractive') {
      return {
        osc1Type: getVal('sub-osc1', 'saw'),
        osc2Type: getVal('sub-osc2', 'saw'),
        osc2DetuneCents: getNum('sub-detune', 12),
        osc2Mix: getNum('sub-osc2-mix', 0.5),
        subLevel: getNum('sub-sublevel', 0.25),
        filterType: getVal('sub-filter-type', 'lp'),
        cutoff: getNum('sub-cutoff', 1800),
        resonance: getNum('sub-reso', 2.5),
        filterEnvAmt: getNum('sub-filter-env', 0.5),
        filterDecay: getNum('sub-filter-decay', 0.6),
        ampAttack: getNum('sub-attack', 0.01),
        ampDecay: getNum('sub-decay', 0.5),
        ampSustain: getNum('sub-sustain', 0.7),
        drive: getNum('sub-drive', 1.2),
        name: 'Subtractive Synth'
      };
    }

    if (engine === 'additive') {
      const partials = [];
      for (let h = 1; h <= 8; h++) {
        partials.push(getNum(`add-h${h}`, 0.5));
      }
      return {
        partials,
        inharmonicity: getNum('add-inharm', 0),
        damping: getNum('add-damping', 0.25),
        decay: getNum('add-decay', 1.2),
        sustain: getNum('add-sustain', 0.4),
        name: 'Additive Synth'
      };
    }

    if (engine === 'fm') {
      return {
        ratio: getNum('fm-ratio', 1.0),
        modIndex: getNum('fm-index', 4.0),
        modDecay: getNum('fm-mod-decay', 0.5),
        feedback: getNum('fm-feedback', 0.1),
        ampAttack: getNum('fm-attack', 0.005),
        ampDecay: getNum('fm-decay', 0.8),
        ampSustain: getNum('fm-sustain', 0.25),
        name: 'FM Synth'
      };
    }

    if (engine === 'sfxr') {
      const waveVal = parseInt(getVal('sfxr-wave', '0'), 10);
      const waveNames = ['Square', 'Saw', 'Sine', 'Noise', 'Triangle'];
      return {
        waveType: waveVal,
        p_env_attack: getNum('sfxr-env-attack', 0),
        p_env_sustain: getNum('sfxr-env-sustain', 0.25),
        p_env_punch: getNum('sfxr-env-punch', 0),
        p_env_decay: getNum('sfxr-env-decay', 0.35),
        p_base_freq: getNum('sfxr-base-freq', 0.45),
        p_freq_limit: getNum('sfxr-freq-limit', 0),
        p_freq_ramp: getNum('sfxr-freq-ramp', 0),
        p_vib_strength: getNum('sfxr-vib-strength', 0),
        p_vib_speed: getNum('sfxr-vib-speed', 0),
        p_arp_mod: getNum('sfxr-arp-mod', 0),
        p_arp_speed: getNum('sfxr-arp-speed', 0),
        p_duty: getNum('sfxr-duty', 0),
        p_duty_ramp: getNum('sfxr-duty-ramp', 0),
        p_repeat_speed: getNum('sfxr-repeat-speed', 0),
        p_lpf_freq: getNum('sfxr-lpf-freq', 1),
        p_lpf_resonance: getNum('sfxr-lpf-resonance', 0),
        p_hpf_freq: getNum('sfxr-hpf-freq', 0),
        p_pha_offset: getNum('sfxr-pha-offset', 0),
        p_pha_ramp: getNum('sfxr-pha-ramp', 0),
        name: `SFXR ${waveNames[waveVal] || 'Sound'}`
      };
    }

    return {
      wave: getVal('basic-wave', 'saw'),
      pulseWidth: getNum('basic-pw', 0.5),
      pitchModSt: getNum('basic-pitch-mod', 0),
      ampAttack: getNum('basic-attack', 0.01),
      ampDecay: getNum('basic-decay', 0.6),
      ampSustain: getNum('basic-sustain', 0.6),
      name: `${getVal('basic-wave', 'saw').toUpperCase()} Synth`
    };
  }

  async auditionLabSynth() {
    this.audio.init();
    const params = this.collectLabParams(this.currentLabEngine);
    const { wavBytes } = generateSampleFromEngine(this.currentLabEngine, params);
    const copyBuf = wavBytes.buffer.slice(wavBytes.byteOffset, wavBytes.byteOffset + wavBytes.byteLength);
    const audioBuf = await this.audio.ctx.decodeAudioData(copyBuf);

    // registered like every audition voice so panic and
    // closing the lab can kill it; retrigger replaces, and a
    // gate bounds it even if the bake is long (oz, dec 13:
    // stuck note in the acid lab)
    this.stopAudition('synth-lab');
    const src = this.audio.ctx.createBufferSource();
    src.buffer = audioBuf;
    const gain = this.audio.ctx.createGain();
    gain.gain.value = 1;
    src.connect(gain);
    gain.connect(this.audio.masterGain);
    src.start();
    this.auditionVoices.set('synth-lab', { src, gain, sample: null });
    this.armAuditionGate('synth-lab', Math.min(4000, audioBuf.duration * 1000));
  }

  async commitLabSynth(live = false) {
    this.audio.init();
    if (!this.song) return;

    const dest = this.dom.synthLabDest ? this.dom.synthLabDest.value : 'current';
    if (dest === 'new') {
      this.addNewInstrument();
    }

    const inst = this.getCurrentInstrument();
    if (!inst) return;

    const params = this.collectLabParams(this.currentLabEngine);
    if (live && !isLiveEngine(this.currentLabEngine)) {
      // subtractive + drum are live; other engines still bake.
      // switch tabs rather than silently bake.
      this.switchLabEngine('subtractive');
      return;
    }
    const presetSel = this.dom.synthLabPresetSelect;
    const presetName = presetSel && presetSel.selectedOptions[0]
      ? presetSel.selectedOptions[0].textContent : null;
    if (live && presetName) params.name = presetName;
    // live commit: synth data first, fallback sample baked from
    // the same data the voice will play (drum lab params speak
    // simple/full vocabulary; makeSynthData translates).
    const liveData = live
      ? makeSynthData(this.currentLabEngine, params) : null;
    const result = generateSampleFromEngine(this.currentLabEngine,
      liveData ? { ...synthGenParams(liveData), name: params.name }
        : params);

    let samp = inst.samples[this.currentSampleIdx];
    if (!samp) {
      samp = inst.addSample(new Sample(result.name, 0));
    }

    inst.name = result.name;
    if (live) {
      // live synth: parameters stay alive, baked sample is the
      // fallback other trackers play (re-baked at every save).
      inst.kind = 'synth';
      inst.synth = liveData;
      inst.meta = null;
      samp.name = `${result.name} (fallback)`;
    } else {
      // baking into an instrument replaces any live synth/meta
      inst.kind = 'sample';
      inst.synth = null;
      inst.meta = null;
      samp.name = result.name;
    }
    samp.data = result.wavBytes;
    samp.baseNote = result.baseNote || 48;
    samp.transpose = 0;
    samp.finetune = 0;
    samp.loopMode = result.loopMode || 'Off';
    samp.loopStart = result.loopStart || 0;
    samp.loopEnd = result.loopEnd || 0;

    const copyBuf = result.wavBytes.buffer.slice(result.wavBytes.byteOffset, result.wavBytes.byteOffset + result.wavBytes.byteLength);
    samp.audioBuffer = await this.audio.ctx.decodeAudioData(copyBuf);
    if (!samp.loopEnd) samp.loopEnd = samp.audioBuffer.length;

    this.renderInstruments();
    this.syncSamplerUI();
    this.closeSynthLab();
    this.auditionCurrentSample();
    this.triggerAutosave();
  }

  // live synth parameter sliders (sampler view): generated from
  // the schema, normalized 0..1000 through each param's curve,
  // bound live to instrument params + ringing voices.
  renderLiveSynthSliders(inst) {
    const section = this.dom.liveSynthSection;
    const box = this.dom.liveSynthSliders;
    if (!section || !box) return;
    if (!isSynthInstrument(inst)) {
      section.style.display = 'none';
      box.innerHTML = '';
      return;
    }
    section.style.display = 'block';
    if (this.dom.liveSynthTitle) {
      this.dom.liveSynthTitle.textContent =
        `live synth — ${inst.synth.engine} (P/Q commands)`;
    }
    box.innerHTML = '';
    for (const def of schemaForEngine(inst.synth.engine)) {
      const row = document.createElement('div');
      row.className = 'param-row live-synth-row';
      const label = document.createElement('label');
      label.textContent = def.label.toUpperCase();
      const input = document.createElement('input');
      input.type = 'range';
      input.min = '0'; input.max = '1000'; input.step = '1';
      input.dataset.paramId = def.id;
      input.value = String(Math.round(
        normalizeValue(def, inst.synth.params[def.id]) * 1000));
      const val = document.createElement('span');
      val.className = 'param-badge';
      const fmt = (v) => def.unit === 'hz' ? `${Math.round(v)}hz`
        : def.unit === 's' ? `${v.toFixed(2)}s`
        : def.unit === '/s' ? `${v.toFixed(1)}/s`
        : def.unit === 'cents' ? `${Math.round(v)}c`
        : def.unit === 'q' || def.unit === 'x' ? v.toFixed(1)
        : v.toFixed(2);
      val.textContent = fmt(inst.synth.params[def.id]);
      input.addEventListener('input', () => {
        const n = parseInt(input.value, 10) / 1000;
        const value = denormalizeValue(def, n);
        inst.synth.params[def.id] = value;
        val.textContent = fmt(value);
        // ringing voices follow the slider live
        const t = this.audio.ctx ? this.audio.ctx.currentTime : 0;
        for (const v of this.audio.synthVoices(null, inst.index)) {
          v.applyParam(def.id, n, t, 0, 1);
        }
        this.triggerAutosave();
      });
      row.appendChild(label);
      row.appendChild(input);
      row.appendChild(val);
      box.appendChild(row);
    }
  }

  // one-click acid demo: new live acid-303 instrument + new
  // pattern appended to the sequence. nothing overwritten.
  async addAcidDemo() {
    if (!this.song) return;
    await this.audio.init();
    const preset = (SYNTH_PRESETS.subtractive || [])
      .find((p) => p.id === 'acid-303') || {};
    const inst = new Instrument(preset.name || 'Acid 303 Saw',
      this.song.instruments.length);
    inst.kind = 'synth';
    inst.synth = makeSynthData(preset);
    const result = generateSampleFromEngine('subtractive',
      { ...preset, name: inst.name });
    const samp = inst.addSample(new Sample(`${inst.name} (fallback)`, 0));
    samp.data = result.wavBytes;
    samp.baseNote = result.baseNote || 48;
    samp.loopMode = result.loopMode || 'Off';
    samp.loopStart = result.loopStart || 0;
    samp.loopEnd = result.loopEnd || 0;
    try {
      const copyBuf = result.wavBytes.buffer.slice(
        result.wavBytes.byteOffset,
        result.wavBytes.byteOffset + result.wavBytes.byteLength);
      samp.audioBuffer = await this.audio.ctx.decodeAudioData(copyBuf);
    } catch (e) {}
    this.song.instruments.push(inst);
    this.currentInstrumentIdx = inst.index;

    const pat = new Pattern(16, this.song.patterns.length);
    pat.name = 'acid demo';
    this.song.tracks.forEach((track, tIdx) => {
      const type = track.type === 'SequencerMasterTrack'
        ? 'PatternMasterTrack' : 'PatternTrack';
      pat.tracks.push(new PatternTrack(tIdx, type));
    });
    const pt = pat.tracks[0];
    for (const d of acidDemoLines(inst.index)) {
      const line = pt.getOrCreateLine(d.line);
      line.noteColumns.push(new NoteColumn(d.note, d.instrument, '..', '..', '..'));
      for (const fx of d.effects) {
        line.effectColumns.push(new EffectColumn(fx.number, fx.value));
      }
    }
    // ensure track 1 shows the effect column the commands live in
    if (this.song.tracks[0]) {
      this.song.tracks[0].visibleEffectColumns =
        Math.max(1, this.song.tracks[0].visibleEffectColumns || 1);
    }
    pt._dirty = true;
    this.song.patterns.push(pat);
    this.song.sequence.push(new SequenceEntry(pat.index));
    this.song._sequenceDirty = true;
    this.currentSeqIdx = this.song.sequence.length - 1;
    this.currentPatIdx = pat.index;
    this.cursor.trackIdx = 0;
    this.cursor.lineIdx = 0;
    if (this.audio.song === this.song) {
      this.audio.jumpTo(this.currentSeqIdx, 0);
    }
    this.renderAll();
    this.syncSamplerUI();
    this.triggerAutosave();
    this.auditionInstrument(inst.index, 36);
  }

  syncSamplerUI() {
    const inst = this.getCurrentInstrument();
    const samp = this.getCurrentSample();

    if (!inst) {
      this.dom.samplerInstTitle.textContent = 'No Instrument';
      return;
    }

    this.dom.samplerInstTitle.textContent = `[${String(inst.index).padStart(2, '0')}] ${inst.name}`;
    this.renderLiveSynthSliders(inst);

    if (!samp || !samp.audioBuffer) {
      this.dom.waveformInfo.textContent = 'No audio sample loaded';
      this.clearWaveform();
      return;
    }

    this.dom.sampleBaseNote.value = samp.baseNote;
    this.dom.sampleBaseNoteName.textContent = midiNoteToString(samp.baseNote);
    this.dom.sampleTranspose.value = samp.transpose;
    this.dom.sampleFinetune.value = samp.finetune;
    this.dom.sampleVolume.value = samp.volume;
    this.dom.sampleVolVal.textContent = Math.round(samp.volume * 100) + '%';
    this.dom.samplePanning.value = samp.panning;
    const p = Math.round((samp.panning - 0.5) * 100);
    this.dom.samplePanVal.textContent = p === 0 ? 'CTR' : (p < 0 ? `L${Math.abs(p)}` : `R${p}`);
    this.dom.sampleLoopMode.value = samp.loopMode;
    this.dom.sampleLoopStart.value = samp.loopStart;
    this.dom.sampleLoopEnd.value = samp.loopEnd || samp.audioBuffer.length;

    const dur = samp.audioBuffer.duration.toFixed(2);
    const rate = samp.audioBuffer.sampleRate;
    this.dom.waveformInfo.textContent = `${samp.name} (${dur}s, ${rate}Hz)`;

    this.renderWaveform(samp);
  }

  renderWaveform(sample) {
    const canvas = this.dom.samplerCanvas;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;

    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, w, h);

    if (!sample || !sample.audioBuffer) return;

    const channelData = sample.audioBuffer.getChannelData(0);
    const step = Math.ceil(channelData.length / w);
    const mid = h / 2;

    ctx.strokeStyle = '#33aacc';
    ctx.lineWidth = 1;
    ctx.beginPath();

    for (let x = 0; x < w; x++) {
      let min = 1.0;
      let max = -1.0;
      const start = x * step;
      const end = Math.min(channelData.length, start + step);
      for (let i = start; i < end; i++) {
        const val = channelData[i];
        if (val < min) min = val;
        if (val > max) max = val;
      }
      ctx.moveTo(x, mid + min * (mid - 2));
      ctx.lineTo(x, mid + max * (mid - 2));
    }
    ctx.stroke();

    // Draw loop boundaries
    if (sample.loopMode === 'Forward' && sample.loopEnd > sample.loopStart) {
      const len = sample.audioBuffer.length;
      const startX = (sample.loopStart / len) * w;
      const endX = (sample.loopEnd / len) * w;

      ctx.fillStyle = 'rgba(229, 160, 13, 0.2)';
      ctx.fillRect(startX, 0, endX - startX, h);

      ctx.strokeStyle = '#e5a00d';
      ctx.beginPath();
      ctx.moveTo(startX, 0); ctx.lineTo(startX, h);
      ctx.moveTo(endX, 0); ctx.lineTo(endX, h);
      ctx.stroke();
    }
  }

  clearWaveform() {
    const canvas = this.dom.samplerCanvas;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  auditionCurrentSample() {
    const samp = this.getCurrentSample();
    if (!samp) return;
    this.auditionInstrument(this.currentInstrumentIdx, samp.baseNote);
  }

  async loadInitialSong() {
    const editor = document.getElementById('pattern-editor');
    if (editor) editor.classList.toggle('fx-4digits', this.fxDigitsMode === 4);

    // 1. Check if a module was in use last time (session restore)
    try {
      const saved = await loadSongFromStorage();
      if (saved && saved.data && saved.data.length > 0) {
        // reattach share identity BEFORE loadXrnsData: it
        // autosaves on load, and that write must carry the id
        // forward instead of wiping it.
        if (validLibraryIdentity(saved.identity)) {
          this.setCurrentLibraryItem(saved.identity,
            !!saved.identity.modified);
        }
        const ok = await this.loadXrnsData(saved.data,
          saved.fileName || 'Autosave.xrns');
        if (ok) {
          if (!this.currentLibraryItem) {
            await this.recoverLegacyLibraryIdentity();
          }
          if (this.currentLibraryItem) {
            window.dispatchEvent(new CustomEvent(
              'trackist:song-loaded', { detail: {
                item: this.currentLibraryItem,
                permanentId: this.currentLibraryItem.id,
                restored: true,
                modified: this.currentLibraryModified } }));
          }
        }
        return;
      }
    } catch (e) {
      console.warn('Could not restore saved module session:', e);
    }

    // 2. Default: open to a clean new module
    await this.initDefaultSong();
  }

  async loadDemoSong() {
    try {
      let res = await fetch('./demo.xrns');
      if (!res.ok) {
        res = await fetch('/api/demo-song');
      }
      if (res.ok) {
        const buf = await res.arrayBuffer();
        this.setCurrentLibraryItem({ ...DEMO_XRNS_ITEM, demo: true });
        await this.loadXrnsData(new Uint8Array(buf), 'DemoSong - Sunjammer - I Understand Now.xrns');
        return;
      }
    } catch (e) {
      alert(`Could not load demo song: ${e.message}`);
    }
  }

  setCurrentLibraryItem(item, modified = false) {
    this.currentLibraryItem =
      (item && ['library', 'demo', 'project'].includes(item.source) && item.id)
        ? item : null;
    this.currentLibraryModified =
      !!(this.currentLibraryItem && modified);
    if (this.currentLibraryItem &&
        this.currentLibraryItem.source !== 'project') {
      // current track's group opens + reveals on next render
      this.vfsExpandedGroups.add(libraryGroupKeyForItem(this.currentLibraryItem));
      this._vfsRevealCurrent = true;
    }
  }

  // unified transport: player queue/shuffle/repeat operate on
  // track rows regardless of engine (module vs spc player).
  isCurrentPlaying() {
    return !!(this.enginePlayer ? this.enginePlayer.playing : this.audio.isPlaying);
  }
  async playCurrent() {
    if (this.enginePlayer) return this.enginePlayer.play();
    return this.audio.play();
  }
  pauseCurrent() {
    if (this.enginePlayer) this.enginePlayer.pause();
    else this.audio.pause();
  }
  stopCurrent() {
    if (this.enginePlayer) this.enginePlayer.stop();
    else this.audio.stop();
  }

  // autosaves written before identity persistence have no id.
  // Recover it only on an exact, unique library match: title +
  // artist + channel/pattern/instrument counts all agreeing.
  // Anything ambiguous stays local (no permanent link), never
  // a guessed link to the wrong song.
  async recoverLegacyLibraryIdentity() {
    try {
      if (!this.song) return null;
      if (!this.vfsLibrary) await this.loadVfsTree(false);
      const g = this.song.global || {};
      const title = String(g.songName || '').trim().toLowerCase();
      const artist = String(g.artist || '').trim().toLowerCase();
      if (!title || !artist) return null;
      const channels = (this.song.tracks || []).filter((t) =>
        !t.type || t.type === 'SequencerTrack').length;
      const candidates = [...this.libraryItemsAll(),
        { ...DEMO_XRNS_ITEM, demo: true }].filter((item) =>
        String(item.title || '').trim().toLowerCase() === title &&
        String(item.artist || '').trim().toLowerCase() === artist &&
        (item.channels == null || item.channels === channels) &&
        (item.patterns == null ||
          item.patterns === (this.song.patterns || []).length) &&
        (item.instruments == null ||
          item.instruments === (this.song.instruments || []).length) &&
        // at least the counts must actually be on record for
        // library items; demo.xrns has none, title+artist is
        // its identity
        (item.id === DEMO_XRNS_ITEM.id ||
          (item.channels != null && item.patterns != null &&
           item.instruments != null)));
      if (candidates.length !== 1) return null;
      const item = candidates[0];
      this.setCurrentLibraryItem(item.source === 'demo' ||
        DEMO_LIBRARY_IDS.includes(item.id)
        ? { ...item, source: 'demo', demo: true } : item);
      await this.saveToStorage();
      return this.currentLibraryItem;
    } catch (e) {
      return null;
    }
  }

  triggerAutosave() {
    // every triggerAutosave caller is an edit: a library song
    // edited locally keeps its id, flagged modified, so share
    // can say the link opens the original.
    if (this.currentLibraryItem) this.currentLibraryModified = true;
    if (this.isProjectLoaded()) {
      this.projectDirty = true;
      this.updateSaveProjectButton();
    }
    if (this._autosaveTimer) clearTimeout(this._autosaveTimer);
    this._autosaveTimer = setTimeout(() => {
      this.saveToStorage();
    }, 500);
  }

  async saveToStorage() {
    if (!this.song) return;
    try {
      const bytes = await writeXrns(this.song);
      const name = `${this.song.global.songName || 'Song'}.xrns`;
      await saveSongToStorage(bytes, name,
        libraryIdentity(this.currentLibraryItem,
          this.currentLibraryModified));
    } catch (e) {
      console.warn('Autosave error:', e);
    }
  }

  async initDefaultSong() {
    this.setCurrentLibraryItem(null);
    const song = new Song('Untitled Song', 37);
    song.global.songName = 'Untitled Song';
    song.global.artist = 'Artist';
    song.global.bpm = 126;
    song.global.lpb = 4;
    song.global.octave = 4;

    for (let t = 0; t < 4; t++) {
      const trk = new Track(`Track ${String(t + 1).padStart(2, '0')}`, 'SequencerTrack');
      song.tracks.push(trk);
    }
    const master = new Track('Master', 'SequencerMasterTrack');
    song.tracks.push(master);

    const pat = new Pattern(64, 0);
    song.tracks.forEach((trk, tIdx) => {
      const type = trk.type === 'SequencerMasterTrack' ? 'PatternMasterTrack' : 'PatternTrack';
      pat.tracks.push(new PatternTrack(tIdx, type));
    });
    song.patterns.push(pat);
    song.sequence.push(new SequenceEntry(0, true, 'Intro'));

    const inst = new Instrument('Init Instrument', 0);
    const synth = generateSampleFromEngine('subtractive', { osc1Type: 'saw', cutoff: 2400 });
    const samp = new Sample('Init Saw', 0);
    samp.data = synth.wavBytes;
    samp.baseNote = synth.baseNote;
    samp.loopMode = synth.loopMode;
    samp.loopStart = synth.loopStart;
    samp.loopEnd = synth.loopEnd;
    inst.addSample(samp);
    song.instruments.push(inst);

    this.song = song;
    this.dom.songTitle.textContent = `${song.global.songName} — ${song.global.artist}`;
    this.dom.inputBpm.value = song.global.bpm;
    this.dom.inputLpb.value = song.global.lpb;
    this.currentSeqIdx = 0;
    this.currentPatIdx = 0;
    this.cursor.lineIdx = 0;
    this.cursor.trackIdx = 0;
    await this.audio.loadSong(this.song);
    this.renderAll();
    await this.saveToStorage();
  }

  // spc player-engine proof (oz dec 21): player mode plays the
  // hardware snapshot; editor refuses editing and offers the
  // existing sample/metadata extraction explicitly.
  async loadSpcData(uint8Array, fileName) {
    if (!this.isPlayerMode()) {
      const extract = confirm(
        `"${fileName}" is an spc snapshot: playable in player mode, ` +
        'not editable as a tracker song. extract its samples/' +
        'metadata into a new editable song instead?');
      if (!extract) return false;
      return null; // fall through to extraction import
    }
    this.audio.stop();
    if (this.enginePlayer) this.enginePlayer.dispose();
    this.enginePlayer = new SpcPlayer(this.audio, uint8Array, fileName);
    this.engineKind = 'spc';
    const m = this.enginePlayer.metadata || {};
    const title = (m.title || fileName).toLowerCase();
    const artist = (m.artist || m.game || 'snes').toLowerCase();
    this.dom.songTitle.textContent = `${title} — ${artist} (spc)`;
    document.title = `${title} — ${artist} · trackist player`;
    this.enginePlayer.onEnded = () => {
      window.dispatchEvent(new CustomEvent('trackist:engine-ended',
        { detail: { engine: 'spc' } }));
      window.dispatchEvent(new CustomEvent('trackist:spc-ended'));
    };
    this.enginePlayer.onStateChange = (playing) => {
      // keep shared audio state honest for media-session/visibility
      // recovery + visualizer; module scheduler stays stopped.
      this.audio.isPlaying = playing;
      this.audio._mediaPlayWanted = playing;
      if (this.dom.btnPlay) {
        this.dom.btnPlay.classList.toggle('active', playing);
        this.dom.btnPlay.textContent = playing ? '⏸ PAUSE' : '▶ PLAY';
      }
    };
    this.renderSpcPanel(m, fileName);
    window.dispatchEvent(new CustomEvent('trackist:spc-loaded',
      { detail: { fileName, metadata: m } }));
    return true;
  }

  // full-stage voice view (oz dec 21): spc/rsn replaces the
  // pattern grid + field toggles; data-engine=spc drives css.
  renderSpcPanel(m, fileName) {
    this.renderEnginePanel(m, fileName);
  }

  renderEnginePanel(m, fileName) {
    if (!this.spcStage) {
      const stage = document.querySelector('.player-stage');
      if (!stage) return;
      this.spcStage = createSpcStage(stage);
    }
    document.documentElement.dataset.engine = this.engineKind || 'spc';
    this.spcStage.show(this.enginePlayer, m, fileName,
      this.engineKind || 'spc');
  }

  hideSpcStage() {
    delete document.documentElement.dataset.engine;
    if (this.spcStage) this.spcStage.hide();
  }

  // .gbs game boy set (oz dec 21): one file, subsongs are
  // queue rows. player mode plays via GbsPlayer; editor mode
  // lists subsongs + metadata and refuses editing plainly.
  buildGbsSet(uint8Array, fileName) {
    const h = parseGbsHeader(uint8Array);
    const base = String(fileName || 'set.gbs').replace(/\.gbs$/i, '');
    let hash = 2166136261;
    const seed = `${fileName}|${uint8Array.length}|${h.title}|${h.songCount}`;
    for (let i = 0; i < seed.length; i++) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const setId = `gbs-${(hash >>> 0).toString(36)}`;
    const containerTitle = h.title || base;
    const tracks = Array.from({ length: h.songCount }, (_, i) => ({
      id: `${setId}:${i}`,
      source: 'gbs',
      format: 'gbs',
      name: fileName,
      title: `${containerTitle} #${i + 1}`,
      game: containerTitle,
      artist: h.artist || '',
      size: uint8Array.length,
      path: `gbs://${setId}/${i}`,
      containerId: setId,
      containerTitle,
      subsongIndex: i,
      channels: 4,
      bytes: uint8Array,
    }));
    return { setId, containerTitle, fileName, tracks,
      firstSong: Math.min(Math.max((h.firstSong || 1) - 1, 0),
        h.songCount - 1),
      header: h };
  }

  async loadGbsData(uint8Array, fileName, opts = {}) {
    let set = opts.gbsItem
      ? (this.gbsSets || []).find((gs) =>
          gs.tracks.some((t) => t.id === opts.gbsItem.id))
      : null;
    if (!set) {
      set = this.buildGbsSet(uint8Array, fileName);
      this.gbsSets = [set,
        ...(this.gbsSets || []).filter((gs) => gs.setId !== set.setId)];
    }
    const track = opts.gbsItem || set.tracks[set.firstSong];
    this.vfsExpandedGroups.add(libraryGroupKeyForItem(track));
    if (!opts.gbsItem) {
      this.setCurrentLibraryItem(null);
      this.vfsFilterFmt = 'ALL';
      if (this.dom.vfsFilterPills) {
        this.dom.vfsFilterPills.forEach((pill) =>
          pill.classList.toggle('active',
            (pill.dataset.fmt || 'ALL') === 'ALL'));
      }
      this.renderVfsTree();
      window.dispatchEvent(new CustomEvent('trackist:gbs-loaded',
        { detail: { fileName, setId: set.setId,
          containerTitle: set.containerTitle,
          trackCount: set.tracks.length,
          firstSong: set.firstSong } }));
      this.selectVfsItem(track);
      if (this.isPlayerMode()) return this.loadSelectedVfsItem();
      alert(`"${fileName}" is a gbs game boy set: playable in ` +
        'player mode, not editable as a tracker song. its ' +
        `${set.tracks.length} subsong(s) are listed in the ` +
        'explorer; metadata only in the editor.');
      return true;
    }
    if (!this.isPlayerMode()) {
      alert(`"${fileName}" is a gbs game boy set: playable in ` +
        'player mode, not editable as a tracker song.');
      return false;
    }
    this.audio.stop();
    if (this.enginePlayer) this.enginePlayer.dispose();
    this.enginePlayer = new GbsPlayer(this.audio, uint8Array,
      fileName, track.subsongIndex);
    this.engineKind = 'gbs';
    // no intrinsic duration in gbs: policy cap so queue/repeat
    // advance; repeat-one restarts the subsong at the cap.
    this.enginePlayer.policySeconds = 180;
    const m = this.enginePlayer.metadata || {};
    const title = (track.title || m.title || fileName).toLowerCase();
    const artist = (m.artist || 'game boy').toLowerCase();
    this.dom.songTitle.textContent = `${title} — ${artist} (gbs)`;
    document.title = `${title} — ${artist} · trackist player`;
    this.enginePlayer.onEnded = () => {
      window.dispatchEvent(new CustomEvent('trackist:engine-ended',
        { detail: { engine: 'gbs' } }));
    };
    this.enginePlayer.onStateChange = (playing) => {
      this.audio.isPlaying = playing;
      this.audio._mediaPlayWanted = playing;
      if (this.dom.btnPlay) {
        this.dom.btnPlay.classList.toggle('active', playing);
        this.dom.btnPlay.textContent = playing ? '⏸ PAUSE' : '▶ PLAY';
      }
    };
    this.currentGbsTrackId = track.id;
    this.renderEnginePanel({ ...m, title: track.title,
      game: set.containerTitle }, fileName);
    window.dispatchEvent(new CustomEvent('trackist:gbs-track-loaded',
      { detail: { fileName, trackId: track.id,
        subsongIndex: track.subsongIndex, metadata: m } }));
    return true;
  }

  // .nsf nes set (oz dec 21): one file, subsongs are
  // queue rows. player mode plays via NsfPlayer; editor mode
  // lists subsongs + metadata and refuses editing plainly.
  buildNsfSet(uint8Array, fileName) {
    const h = parseNsfHeader(uint8Array);
    const base = String(fileName || 'set.nsf').replace(/\.nsfe?$/i, '');
    let hash = 2166136261;
    const seed = `${fileName}|${uint8Array.length}|${h.title}|${h.songs}`;
    for (let i = 0; i < seed.length; i++) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const setId = `nsf-${(hash >>> 0).toString(36)}`;
    const containerTitle = h.title || base;
    const tracks = Array.from({ length: h.songs }, (_, i) => ({
      id: `${setId}:${i}`,
      source: 'nsf',
      format: 'nsf',
      name: fileName,
      title: (h.subsongs?.[i]?.title) || `${containerTitle} #${i + 1}`,
      game: containerTitle,
      artist: h.artist || '',
      durationMs: h.subsongs?.[i]?.durationMs || 0,
      size: uint8Array.length,
      path: `nsf://${setId}/${i}`,
      containerId: setId,
      containerTitle,
      subsongIndex: i,
      channels: 5,
      bytes: uint8Array,
    }));
    return { setId, containerTitle, fileName, tracks,
      firstSong: Math.min(Math.max(h.firstSong || 0, 0),
        h.songs - 1),
      header: h };
  }

  async loadNsfData(uint8Array, fileName, opts = {}) {
    let set = opts.nsfItem
      ? (this.nsfSets || []).find((gs) =>
          gs.tracks.some((t) => t.id === opts.nsfItem.id))
      : null;
    if (!set) {
      set = this.buildNsfSet(uint8Array, fileName);
      this.nsfSets = [set,
        ...(this.nsfSets || []).filter((gs) => gs.setId !== set.setId)];
    }
    const track = opts.nsfItem || set.tracks[set.firstSong];
    this.vfsExpandedGroups.add(libraryGroupKeyForItem(track));
    if (!opts.nsfItem) {
      this.setCurrentLibraryItem(null);
      this.vfsFilterFmt = 'ALL';
      if (this.dom.vfsFilterPills) {
        this.dom.vfsFilterPills.forEach((pill) =>
          pill.classList.toggle('active',
            (pill.dataset.fmt || 'ALL') === 'ALL'));
      }
      this.renderVfsTree();
      window.dispatchEvent(new CustomEvent('trackist:nsf-loaded',
        { detail: { fileName, setId: set.setId,
          containerTitle: set.containerTitle,
          trackCount: set.tracks.length,
          firstSong: set.firstSong } }));
      this.selectVfsItem(track);
      if (this.isPlayerMode()) return this.loadSelectedVfsItem();
      alert(`"${fileName}" is a nsf nes set: playable in ` +
        'player mode, not editable as a tracker song. its ' +
        `${set.tracks.length} subsong(s) are listed in the ` +
        'explorer; metadata only in the editor.');
      return true;
    }
    if (!this.isPlayerMode()) {
      alert(`"${fileName}" is a nsf nes set: playable in ` +
        'player mode, not editable as a tracker song.');
      return false;
    }
    this.audio.stop();
    if (this.enginePlayer) this.enginePlayer.dispose();
    this.enginePlayer = new NsfPlayer(this.audio, uint8Array,
      fileName, track.subsongIndex);
    this.engineKind = 'nsf';
    // nsfe duration when present; else policy cap so queue/repeat
    // advance; repeat-one restarts the subsong at the cap.
    this.enginePlayer.policySeconds = 180;
    const m = this.enginePlayer.metadata || {};
    const title = (track.title || m.title || fileName).toLowerCase();
    const artist = (m.artist || 'nes').toLowerCase();
    this.dom.songTitle.textContent = `${title} — ${artist} (nsf)`;
    document.title = `${title} — ${artist} · trackist player`;
    this.enginePlayer.onEnded = () => {
      window.dispatchEvent(new CustomEvent('trackist:engine-ended',
        { detail: { engine: 'nsf' } }));
    };
    this.enginePlayer.onStateChange = (playing) => {
      this.audio.isPlaying = playing;
      this.audio._mediaPlayWanted = playing;
      if (this.dom.btnPlay) {
        this.dom.btnPlay.classList.toggle('active', playing);
        this.dom.btnPlay.textContent = playing ? '⏸ PAUSE' : '▶ PLAY';
      }
    };
    this.currentNsfTrackId = track.id;
    this.renderEnginePanel({ ...m, title: track.title,
      game: set.containerTitle }, fileName);
    window.dispatchEvent(new CustomEvent('trackist:nsf-track-loaded',
      { detail: { fileName, trackId: track.id,
        subsongIndex: track.subsongIndex, metadata: m } }));
    return true;
  }


  // .sid c64 set (oz dec 23 naxt): one file, subsongs are
  // queue rows. player mode plays via SidPlayer; editor mode
  // lists subsongs + metadata and refuses editing plainly.
  buildSidSet(uint8Array, fileName) {
    const h = parseSidHeader(uint8Array);
    const base = String(fileName || 'set.sid').replace(/\.sid$/i, '');
    let hash = 2166136261;
    const seed = `${fileName}|${uint8Array.length}|${h.title}|${h.songs}`;
    for (let i = 0; i < seed.length; i++) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const setId = `sid-${(hash >>> 0).toString(36)}`;
    const containerTitle = h.title || base;
    const tracks = Array.from({ length: h.songs }, (_, i) => ({
      id: `${setId}:${i}`,
      source: 'sid',
      format: 'sid',
      name: fileName,
      title: h.songs > 1 ? `${containerTitle} #${i + 1}` : containerTitle,
      game: containerTitle,
      artist: h.artist || '',
      durationMs: h.subsongs?.[i]?.durationMs || 0,
      size: uint8Array.length,
      path: `sid://${setId}/${i}`,
      containerId: setId,
      containerTitle,
      subsongIndex: i,
      channels: h.chips.length * 3,
      bytes: uint8Array,
    }));
    return { setId, containerTitle, fileName, tracks,
      firstSong: h.startSong || 0,
      header: h };
  }

  async loadSidData(uint8Array, fileName, opts = {}) {
    let set = opts.sidItem
      ? (this.sidSets || []).find((gs) =>
          gs.tracks.some((t) => t.id === opts.sidItem.id))
      : null;
    if (!set) {
      set = this.buildSidSet(uint8Array, fileName);
      this.sidSets = [set,
        ...(this.sidSets || []).filter((gs) => gs.setId !== set.setId)];
    }
    const track = opts.sidItem || set.tracks[set.firstSong];
    this.vfsExpandedGroups.add(libraryGroupKeyForItem(track));
    if (!opts.sidItem) {
      this.setCurrentLibraryItem(null);
      this.vfsFilterFmt = 'ALL';
      if (this.dom.vfsFilterPills) {
        this.dom.vfsFilterPills.forEach((pill) =>
          pill.classList.toggle('active',
            (pill.dataset.fmt || 'ALL') === 'ALL'));
      }
      this.renderVfsTree();
      window.dispatchEvent(new CustomEvent('trackist:sid-loaded',
        { detail: { fileName, setId: set.setId,
          containerTitle: set.containerTitle,
          trackCount: set.tracks.length,
          firstSong: set.firstSong } }));
      this.selectVfsItem(track);
      if (this.isPlayerMode()) return this.loadSelectedVfsItem();
      alert(`"${fileName}" is a sid c64 set: playable in ` +
        'player mode, not editable as a tracker song. its ' +
        `${set.tracks.length} subsong(s) are listed in the ` +
        'explorer; metadata only in the editor.');
      return true;
    }
    if (!this.isPlayerMode()) {
      alert(`"${fileName}" is a sid c64 set: playable in ` +
        'player mode, not editable as a tracker song.');
      return false;
    }
    this.audio.stop();
    if (this.enginePlayer) this.enginePlayer.dispose();
    this.enginePlayer = new SidPlayer(this.audio, uint8Array,
      fileName, track.subsongIndex);
    this.engineKind = 'sid';
    // embedded v5 duration when present; else policy cap so
    // advance; repeat-one restarts the subsong at the cap.
    this.enginePlayer.policySeconds = 180;
    const m = this.enginePlayer.metadata || {};
    const title = (track.title || m.title || fileName).toLowerCase();
    const artist = (m.artist || 'commodore 64').toLowerCase();
    this.dom.songTitle.textContent = `${title} — ${artist} (sid)`;
    document.title = `${title} — ${artist} · trackist player`;
    this.enginePlayer.onEnded = () => {
      window.dispatchEvent(new CustomEvent('trackist:engine-ended',
        { detail: { engine: 'sid' } }));
    };
    this.enginePlayer.onStateChange = (playing) => {
      this.audio.isPlaying = playing;
      this.audio._mediaPlayWanted = playing;
      if (this.dom.btnPlay) {
        this.dom.btnPlay.classList.toggle('active', playing);
        this.dom.btnPlay.textContent = playing ? '⏸ PAUSE' : '▶ PLAY';
      }
    };
    this.currentSidTrackId = track.id;
    this.renderEnginePanel({ ...m, title: track.title,
      game: set.containerTitle }, fileName);
    window.dispatchEvent(new CustomEvent('trackist:sid-track-loaded',
      { detail: { fileName, trackId: track.id,
        subsongIndex: track.subsongIndex, metadata: m } }));
    return true;
  }


  // .vgm/.vgz register log (oz dec 23 "next"): one track per
  // file, sn76489+ym2612 subset engine, gd3 metadata, intrinsic
  // total+loop duration. player mode plays via VgmPlayer;
  // editor mode lists it and refuses editing plainly.
  buildVgmSet(uint8Array, fileName, header) {
    const h = header || parseVgmHeader(uint8Array);
    const base = String(fileName || 'track.vgm')
      .replace(/\.vg[zm]$/i, '');
    let hash = 2166136261;
    const seed = `${fileName}|${uint8Array.length}|${h.gd3.title}`;
    for (let i = 0; i < seed.length; i++) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const setId = `vgm-${(hash >>> 0).toString(36)}`;
    const containerTitle = h.gd3.game || h.gd3.title || base;
    const durationMs = Math.round(
      (h.totalSamples + h.loopSamples) / 44.1);
    const track = {
      id: `${setId}:0`,
      source: 'vgm',
      format: 'vgm',
      name: fileName,
      title: h.gd3.title || base,
      game: h.gd3.game || '',
      artist: h.gd3.author || '',
      durationMs,
      size: uint8Array.length,
      path: `vgm://${setId}/0`,
      containerId: setId,
      containerTitle,
      subsongIndex: 0,
      channels: 10,
      bytes: uint8Array,
    };
    return { setId, containerTitle, fileName, tracks: [track],
      header: h };
  }

  async loadVgmData(uint8Array, fileName, opts = {}) {
    let raw;
    try {
      raw = await maybeDecompressVgm(uint8Array);
    } catch (err) {
      alert(err && err.message
        ? err.message
        : `could not open "${fileName}" as a .vgm file`);
      console.error(err);
      return false;
    }
    let set = opts.vgmItem
      ? (this.vgmSets || []).find((gs) =>
          gs.tracks.some((t) => t.id === opts.vgmItem.id))
      : null;
    if (!set) {
      set = this.buildVgmSet(uint8Array, fileName,
        parseVgmHeader(raw));
      this.vgmSets = [set,
        ...(this.vgmSets || []).filter((gs) => gs.setId !== set.setId)];
    }
    const track = opts.vgmItem || set.tracks[0];
    this.vfsExpandedGroups.add(libraryGroupKeyForItem(track));
    if (!opts.vgmItem) {
      this.setCurrentLibraryItem(null);
      this.vfsFilterFmt = 'ALL';
      if (this.dom.vfsFilterPills) {
        this.dom.vfsFilterPills.forEach((pill) =>
          pill.classList.toggle('active',
            (pill.dataset.fmt || 'ALL') === 'ALL'));
      }
      this.renderVfsTree();
      window.dispatchEvent(new CustomEvent('trackist:vgm-loaded',
        { detail: { fileName, setId: set.setId,
          containerTitle: set.containerTitle,
          trackCount: set.tracks.length } }));
      this.selectVfsItem(track);
      if (this.isPlayerMode()) return this.loadSelectedVfsItem();
      alert(`"${fileName}" is a vgm register log: playable in ` +
        'player mode, not editable as a tracker song. it is ' +
        'listed in the explorer; metadata only in the editor.');
      return true;
    }
    if (!this.isPlayerMode()) {
      alert(`"${fileName}" is a vgm register log: playable in ` +
        'player mode, not editable as a tracker song.');
      return false;
    }
    this.audio.stop();
    if (this.enginePlayer) this.enginePlayer.dispose();
    this.enginePlayer = new VgmPlayer(this.audio, raw, fileName);
    this.engineKind = 'vgm';
    // intrinsic duration from header; policy cap only if absent.
    this.enginePlayer.policySeconds = 180;
    const m = this.enginePlayer.metadata || {};
    const title = (track.title || m.title || fileName).toLowerCase();
    const artist = (m.artist || m.game || 'sega').toLowerCase();
    this.dom.songTitle.textContent = `${title} — ${artist} (vgm)`;
    document.title = `${title} — ${artist} · trackist player`;
    this.enginePlayer.onEnded = () => {
      window.dispatchEvent(new CustomEvent('trackist:engine-ended',
        { detail: { engine: 'vgm' } }));
    };
    this.enginePlayer.onStateChange = (playing) => {
      this.audio.isPlaying = playing;
      this.audio._mediaPlayWanted = playing;
      if (this.dom.btnPlay) {
        this.dom.btnPlay.classList.toggle('active', playing);
        this.dom.btnPlay.textContent = playing ? '⏸ PAUSE' : '▶ PLAY';
      }
    };
    this.currentVgmTrackId = track.id;
    this.renderEnginePanel({ ...m, title: track.title,
      game: set.containerTitle }, fileName);
    window.dispatchEvent(new CustomEvent('trackist:vgm-track-loaded',
      { detail: { fileName, trackId: track.id, metadata: m } }));
    return true;
  }

  // .rsn game set (oz dec 21, reversing nov 28 build-time-only):
  // lazy worker decoder (js/rsn.js, docs/rsn-decoder.md), set ->
  // tracks in the explorer, tracks in memory only. player mode
  // loads the first track; editor mode lists the set and each
  // track keeps the spc extraction offer. named errors only.
  async loadRsnData(uint8Array, fileName) {
    try {
      const { decodeRsnSet } = await import('./rsn.js?v=lag-1');
      const set = await decodeRsnSet(uint8Array, fileName);
      this.rsnSets = [set,
        ...this.rsnSets.filter((s) => s.setId !== set.setId)];
      this.vfsExpandedGroups.add(
        libraryGroupKeyForItem(set.tracks[0]));
      this.setCurrentLibraryItem(null);
      // player boots on the DEMO filter; a dropped set must be
      // visible, so opening one switches the explorer to ALL.
      this.vfsFilterFmt = 'ALL';
      if (this.dom.vfsFilterPills) {
        this.dom.vfsFilterPills.forEach((pill) =>
          pill.classList.toggle('active',
            (pill.dataset.fmt || 'ALL') === 'ALL'));
      }
      this.renderVfsTree();
      window.dispatchEvent(new CustomEvent('trackist:rsn-loaded',
        { detail: { fileName, setId: set.setId,
          containerTitle: set.containerTitle,
          trackCount: set.tracks.length,
          skipped: set.skipped,
          version: set.version, solid: set.solid } }));
      if (this.isPlayerMode()) {
        this.selectVfsItem(set.tracks[0]);
        return this.loadSelectedVfsItem();
      }
      this.selectVfsItem(set.tracks[0]);
      return true;
    } catch (err) {
      alert(err && err.message
        ? err.message
        : `could not open "${fileName}" as an .rsn set`);
      console.error(err);
      return false;
    }
  }

  async loadXrnsData(uint8Array, fileName = 'Song.xrns', opts = {}) {
    try {
      const isRar = uint8Array && uint8Array.length >= 7 &&
        uint8Array[0] === 0x52 && uint8Array[1] === 0x61 &&
        uint8Array[2] === 0x72 && uint8Array[3] === 0x21 &&
        uint8Array[4] === 0x1a && uint8Array[5] === 0x07;
      if (/\.(rsn|rar)$/i.test(fileName || '') || isRar) {
        return this.loadRsnData(uint8Array, fileName);
      }
      if (!opts.rsnItem) this.currentRsnTrackId = null;
      if (!opts.gbsItem) this.currentGbsTrackId = null;
      if (!opts.nsfItem) this.currentNsfTrackId = null;
      if (!opts.vgmItem) this.currentVgmTrackId = null;
      if (!opts.sidItem) this.currentSidTrackId = null;
      if (opts.vgmItem || isVgmBytes(uint8Array) ||
          /\.vg[zm]$/i.test(fileName || '')) {
        return this.loadVgmData(uint8Array, fileName, opts);
      }
      if (opts.sidItem || isSidBytes(uint8Array) || /\.sid$/i.test(fileName || '')) {
        return this.loadSidData(uint8Array, fileName, opts);
      }
      if (isNsfBytes(uint8Array) || /\.nsfe?$/i.test(fileName || '')) {
        return this.loadNsfData(uint8Array, fileName, opts);
      }
      if (isGbsBytes(uint8Array) || /\.gbs$/i.test(fileName || '')) {
        return this.loadGbsData(uint8Array, fileName, opts);
      }
      if (isSpcBytes(uint8Array)) {
        const handled = await this.loadSpcData(uint8Array, fileName);
        if (handled !== null) {
          if (handled && opts.rsnItem) {
            this.currentRsnTrackId = opts.rsnItem.id;
          }
          return handled;
        }
      } else if (this.enginePlayer) {
        this.enginePlayer.dispose();
        this.enginePlayer = null;
        this.engineKind = null;
        this.hideSpcStage();
      }
      this.song = await importModule(uint8Array, fileName);
      if (this.selectedVfsItem && this.selectedVfsItem.artist && (!this.song.global.artist || this.song.global.artist === 'FastTracker II' || this.song.global.artist === 'Unknown' || this.song.global.artist === 'SNES' || this.song.global.artist === 'ProTracker')) {
        this.song.global.artist = this.selectedVfsItem.artist;
      }
      const title = this.song.global.songName || 'Untitled';
      const artist = this.song.global.artist || 'Unknown';
      const cleanFileName = fileName ? ` (${fileName})` : '';
      this.dom.songTitle.textContent = `${title} — ${artist}${cleanFileName}`;
      this.dom.inputBpm.value = this.song.global.bpm;
      this.dom.inputLpb.value = this.song.global.lpb;
      this.currentSeqIdx = 0;
      this.currentPatIdx = this.song.getSequencePattern(0);
      const pat = this.song.patterns[this.currentPatIdx];
      this.dom.inputLines.value = pat ? pat.numberOfLines : 64;
      this.cursor.lineIdx = 0;
      this.cursor.trackIdx = 0;

      try {
        await this.audio.loadSong(this.song);
      } catch (audioErr) {
        // Sample decode problems skip samples (loadWarnings);
        // an audio-engine failure must not fail the whole load.
        console.warn(`audio setup for "${fileName}" failed:`, audioErr);
        this.song.loadWarnings.push(`audio setup failed: ${audioErr.message}`);
      }

      this.renderAll();
      this.saveToStorage();
      const warnings = this.song.loadWarnings || [];
      if (warnings.length) {
        console.warn(`loaded "${fileName}" with warnings:`, warnings);
        window.dispatchEvent(new CustomEvent('trackist:load-warnings',
          { detail: { fileName, warnings } }));
      }
      return true;
    } catch (err) {
      alert(formatLoadError(err, fileName));
      console.error(err);
      return false;
    }
  }

  openSaveModal() {
    if (!this.song) return;
    if (this.dom.saveFilename) {
      this.dom.saveFilename.value = this.song.global?.songName || 'Song';
    }
    this.updateSaveFormatCompatibility();
    if (this.dom.saveModal) {
      this.dom.saveModal.style.display = 'flex';
    }
  }

  updateSaveFormatCompatibility() {
    if (!this.song || !this.dom.saveFormat) return;
    const format = this.dom.saveFormat.value;
    const validation = validateSongForExport(this.song, format);
    const statusEl = this.dom.saveFormatStatus;
    const confirmBtn = this.dom.btnSaveConfirm;

    // Update labels in options
    const matrix = getExportCompatibilityMatrix(this.song);
    Array.from(this.dom.saveFormat.options).forEach(opt => {
      const f = opt.value;
      const res = matrix[f];
      const baseLabel = {
        xrns: 'Renoise Song (.xrns)',
        xm: 'FastTracker II (.xm)',
        s3m: 'Scream Tracker 3 (.s3m)',
        mod: 'ProTracker Module (.mod)'
      }[f] || f.toUpperCase();

      if (res && !res.valid) {
        opt.textContent = `${baseLabel} — ⚠️ Unsupported (${res.reasons.length} issue${res.reasons.length > 1 ? 's' : ''})`;
      } else {
        opt.textContent = `${baseLabel} — ✓ Compatible`;
      }
    });

    if (statusEl) {
      if (!validation.valid) {
        statusEl.style.display = 'block';
        statusEl.style.background = 'rgba(255, 68, 68, 0.15)';
        statusEl.style.border = '1px solid rgba(255, 68, 68, 0.4)';
        statusEl.style.color = '#ff8888';
        statusEl.innerHTML = `<strong>⚠️ Format not supported for this song:</strong><br>• ${validation.reasons.join('<br>• ')}`;
        if (confirmBtn) {
          confirmBtn.disabled = true;
          confirmBtn.style.opacity = '0.5';
          confirmBtn.title = 'Current song contains unsupported effects or channels for this format';
        }
      } else {
        statusEl.style.display = 'block';
        statusEl.style.background = 'rgba(0, 204, 136, 0.12)';
        statusEl.style.border = '1px solid rgba(0, 204, 136, 0.3)';
        statusEl.style.color = '#44eeaa';
        const losses = validation.losses || [];
        statusEl.innerHTML = `✓ <strong>Compatible:</strong> This song can be exported to ${format.toUpperCase()} cleanly.` +
          (losses.length
            ? `<br>export losses:<br>• ${losses.join('<br>• ')}` : '');
        if (confirmBtn) {
          confirmBtn.disabled = false;
          confirmBtn.style.opacity = '1.0';
          confirmBtn.title = '';
        }
      }
    }
  }

  closeSaveModal() {
    if (this.dom.saveModal) {
      this.dom.saveModal.style.display = 'none';
    }
  }

  async confirmSaveModal() {
    if (!this.song) return;
    const format = this.dom.saveFormat ? this.dom.saveFormat.value : 'xrns';
    let filename = (this.dom.saveFilename ? this.dom.saveFilename.value.trim() : '') || this.song.global?.songName || 'Song';
    filename = filename.replace(/\.(xrns|mod|xm|s3m)$/i, '');

    try {
      const bytes = await exportModule(this.song, format);
      const blob = new Blob([bytes], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${filename}.${format}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      this.closeSaveModal();
    } catch (err) {
      alert(`Export error: ${err.message}`);
      console.error(err);
    }
  }

  async exportXrns() {
    return this.confirmSaveModal();
  }


  // ---- undo ------------------------------------------------------------
  pushUndo(label, patIdx = this.currentPatIdx) {
    if (!this.song || this.isPlayerMode()) return;
    this.undoStack.push(label, snapshotEdit(this.song, patIdx));
  }

  // single-cell entry coalesces: note+inst writes and hex
  // digits on one cell inside a second are one undo step.
  pushUndoCell() {
    const key = `${this.currentPatIdx}:${this.cursor.trackIdx}:` +
      `${this.cursor.lineIdx}:${this.cursor.colType}:` +
      `${this.cursor.colIndex}`;
    const now = Date.now();
    if (this._undoCellKey === key &&
        now - (this._undoCellAt || 0) < 1000) {
      this._undoCellAt = now;
      return;
    }
    this._undoCellKey = key;
    this._undoCellAt = now;
    this.pushUndo('edit cell');
  }

  doUndo() {
    if (!this.song || !this.undoStack.canUndo()) {
      this.showStatusNote('nothing to undo');
      return;
    }
    const current = snapshotEdit(this.song, null);
    const entry = this.undoStack.undo(current);
    restoreEdit(this.song, entry.snapshot);
    this.afterStructuralEdit(`undid ${entry.label}`);
  }

  doRedo() {
    if (!this.song || !this.undoStack.canRedo()) {
      this.showStatusNote('nothing to redo');
      return;
    }
    const current = snapshotEdit(this.song, null);
    const entry = this.undoStack.redo(current);
    restoreEdit(this.song, entry.snapshot);
    this.afterStructuralEdit(`redid ${entry.label}`);
  }

  afterStructuralEdit(note) {
    this.selection = null;
    this.selAnchor = null;
    this.clampCursor();
    this.audio.buildMixer();
    this.renderAll();
    this.triggerAutosave();
    if (note) this.showStatusNote(note.toLowerCase());
  }

  clampCursor() {
    if (!this.song || !this.song.tracks.length) return;
    const visible = visibleTrackIndices(this.song);
    if (!visible.includes(this.cursor.trackIdx)) {
      // cursor track hidden by a collapsed group: land on the
      // group header.
      const parent = parentIndex(this.song, this.cursor.trackIdx);
      this.cursor.trackIdx = parent >= 0 ? parent : visible[0];
    }
    const track = this.song.tracks[this.cursor.trackIdx];
    const cols = noteColumnCount(track);
    if (this.cursor.colType === 'fxNum' ||
        this.cursor.colType === 'fxVal') {
      this.cursor.colIndex = Math.min(this.cursor.colIndex,
        Math.max(0, fxColumnCount(track) - 1));
    } else if (cols === 0) {
      this.cursor.colType = 'fxNum';
      this.cursor.colIndex = 0;
    } else {
      this.cursor.colIndex = Math.min(this.cursor.colIndex,
        cols - 1);
    }
    const pat = this.song.patterns[this.currentPatIdx];
    if (pat) {
      this.cursor.lineIdx = Math.max(0,
        Math.min(pat.numberOfLines - 1, this.cursor.lineIdx));
    }
  }

  // ---- note columns + groups ------------------------------------------
  changeNoteColumns(trackIdx, delta) {
    if (!this.song || this.isPlayerMode()) return;
    this.pushUndo(delta > 0 ? 'add note column'
      : 'remove note column', null);
    const result = delta > 0
      ? addNoteColumn(this.song, trackIdx)
      : removeNoteColumn(this.song, trackIdx);
    if (!result.ok) {
      this.undoStack.undoEntries.pop();
      this.showStatusNote(result.error.toLowerCase());
      return;
    }
    const track = this.song.tracks[trackIdx];
    this.afterStructuralEdit(
      `${track.name.toLowerCase()}: ${result.columns} note ` +
      `column${result.columns === 1 ? '' : 's'}`);
  }

  toggleGroupCollapsed(groupIdx) {
    const group = this.song && this.song.tracks[groupIdx];
    if (!isGroupTrack(group)) return;
    group.collapsed = !group.collapsed;
    this.clampCursor();
    this.renderTrackHeaders();
    this.renderPattern();
    this.renderMixer();
    this.updateCursorVisual();
    this.triggerAutosave();
  }

  // group the selection's whole tracks, else cursor track +
  // next plain sequencer track.
  groupTracksAction() {
    if (!this.song || this.isPlayerMode()) return;
    let indices = null;
    if (this.selection &&
        this.selection.level !== 'column') {
      indices = [];
      for (let t = this.selection.t0;
          t <= this.selection.t1; t++) {
        if (isNoteTrack(this.song.tracks[t]) &&
            parentIndex(this.song, t) < 0) indices.push(t);
      }
      if (!indices.length) indices = null;
    }
    if (!indices) {
      const t = this.cursor.trackIdx;
      const next = this.song.tracks.findIndex((track, i) =>
        i > t && isNoteTrack(track) &&
        parentIndex(this.song, i) < 0);
      if (!isNoteTrack(this.song.tracks[t]) ||
          parentIndex(this.song, t) >= 0 || next !== t + 1) {
        this.showStatusNote(
          'group needs the cursor on a plain track with a ' +
          'plain track right after it (or select whole tracks)');
        return;
      }
      indices = [t, next];
    }
    this.pushUndo('group tracks', null);
    const result = makeGroup(this.song, indices, 'group');
    if (!result.ok) {
      this.undoStack.undoEntries.pop();
      this.showStatusNote(result.error.toLowerCase());
      return;
    }
    this.cursor.trackIdx = result.remap(this.cursor.trackIdx);
    this.afterStructuralEdit(
      `grouped ${indices.length} tracks under "group"`);
  }

  ungroupAction(groupIdx) {
    if (!this.song || this.isPlayerMode()) return;
    this.pushUndo('ungroup tracks', null);
    const name = this.song.tracks[groupIdx].name;
    const result = ungroup(this.song, groupIdx);
    if (!result.ok) {
      this.undoStack.undoEntries.pop();
      this.showStatusNote(result.error.toLowerCase());
      return;
    }
    const mapped = result.remap(this.cursor.trackIdx);
    if (mapped >= 0) this.cursor.trackIdx = mapped;
    this.afterStructuralEdit(`ungrouped "${name.toLowerCase()}"`);
  }

  moveTrackGroupAction(trackIdx, groupIdx) {
    if (!this.song || this.isPlayerMode()) return;
    this.pushUndo(groupIdx === null
      ? 'take track out of group' : 'move track into group', null);
    const result = groupIdx === null
      ? removeTrackFromGroup(this.song, trackIdx)
      : moveTrackToGroup(this.song, trackIdx, groupIdx);
    if (!result.ok) {
      this.undoStack.undoEntries.pop();
      this.showStatusNote(result.error.toLowerCase());
      return;
    }
    this.cursor.trackIdx = result.remap(this.cursor.trackIdx);
    this.afterStructuralEdit(groupIdx === null
      ? 'track out of its group' : 'track into group');
  }

  // ---- selection --------------------------------------------------------
  cursorCell() {
    return {
      trackIdx: this.cursor.trackIdx,
      lineIdx: this.cursor.lineIdx,
      colIndex: this.cursor.colIndex,
      colKind: (this.cursor.colType === 'fxNum' ||
        this.cursor.colType === 'fxVal') ? 'fx' : 'note',
    };
  }

  setSelection(sel, anchor) {
    this.selection = sel;
    if (anchor) this.selAnchor = anchor;
    this.renderSelection();
    this.updateSelectionBar();
    this.updateStatus();
  }

  clearSelectionState() {
    if (!this.selection) return false;
    this.selection = null;
    this.selAnchor = null;
    this.renderSelection();
    this.updateSelectionBar();
    this.updateStatus();
    return true;
  }

  renderSelection() {
    const cached = this._patternDom;
    if (!cached || !cached.tokens) return;
    const sel = this.selection &&
        this.selection.patIdx === this.currentPatIdx
      ? this.selection : null;
    // no selection and none painted: renderPattern calls this
    // on every pattern transition, and scanning every token's
    // classList (~14k at 32ch) to change nothing was measured
    // work in the transition frame (dec 24 lag investigation)
    if (!sel && !this._selectionPainted) return;
    this._selectionPainted = !!sel;
    cached.tokens.forEach((token, i) => {
      const coord = cached.coords && cached.coords[i];
      if (!coord) return;
      const inside = !!sel && selectionCovers(sel,
        coord.trackIdx, coord.lineIdx, coord.colKind,
        coord.colIndex);
      if (inside !== token.classList.contains('in-selection')) {
        token.classList.toggle('in-selection', inside);
      }
    });
  }

  updateSelectionBar() {
    const bar = document.getElementById('selection-bar');
    if (!bar) return;
    const label = document.getElementById('selection-label');
    if (label) {
      label.textContent = this.selection
        ? selectionLabel(this.selection) : 'no selection';
    }
    bar.classList.toggle('has-selection', !!this.selection);
    const undoBtn = document.getElementById('sel-undo');
    const redoBtn = document.getElementById('sel-redo');
    if (undoBtn) undoBtn.disabled = !this.undoStack.canUndo();
    if (redoBtn) redoBtn.disabled = !this.undoStack.canRedo();
  }

  selectionOp(op) {
    if (!this.song || this.isPlayerMode()) return;
    const sel = this.selection;
    const needsSel = !['paste', 'undo', 'redo'].includes(op);
    if (needsSel && !sel) {
      this.showStatusNote('select cells first (ctrl+a, shift+arrows, drag)');
      return;
    }
    const done = (note) => {
      this.renderPattern();
      this.renderSelection();
      this.updateCursorVisual();
      this.updateSelectionBar();
      this.triggerAutosave();
      if (note) this.showStatusNote(note.toLowerCase());
    };
    switch (op) {
      case 'copy':
        this.clipboard = copySelection(this.song, sel);
        this.showStatusNote(
          `copied ${selectionLabel(sel).toLowerCase()}`);
        return;
      case 'cut': {
        this.clipboard = copySelection(this.song, sel);
        this.pushUndo('cut selection');
        const r = clearSelection(this.song, sel);
        done(`cut ${r.changed} cell(s)`);
        return;
      }
      case 'paste': {
        if (!this.clipboard) {
          this.showStatusNote('clipboard is empty — copy first');
          return;
        }
        this.pushUndo('paste');
        const r = pasteClipboard(this.song, this.currentPatIdx,
          this.cursorCell(), this.clipboard);
        done(`pasted ${r.changed} cell(s)` +
          (r.clipped ? `, ${r.clipped} clipped at the edge` : ''));
        return;
      }
      case 'clear': {
        this.pushUndo('clear selection');
        const r = clearSelection(this.song, sel);
        done(`cleared ${r.changed} cell(s)`);
        return;
      }
      case 'transpose-down': case 'transpose-up':
      case 'octave-down': case 'octave-up': {
        const semis = op === 'transpose-down' ? -1
          : op === 'transpose-up' ? 1
          : op === 'octave-down' ? -12 : 12;
        this.pushUndo('transpose selection');
        const r = transposeSelection(this.song, sel, semis);
        done(`transposed ${r.changed} note(s) ` +
          `${semis > 0 ? '+' : ''}${semis}` +
          (r.clamped ? `, ${r.clamped} clamped at the range end` : ''));
        return;
      }
      case 'instrument': {
        this.pushUndo('set instrument');
        const r = setSelectionInstrument(this.song, sel,
          this.effectiveInstrumentIdx());
        done(`instrument set on ${r.changed} note(s)`);
        return;
      }
      case 'volume': case 'panning': case 'delay': {
        const field = op;
        const colType = { volume: 'vol', panning: 'pan',
          delay: 'del' }[field];
        let value = this.getCellData(colType);
        if (!value || value === '..') {
          value = prompt(
            `${field} hex value for the selection (00..ff):`,
            field === 'panning' ? '40' : '80');
          if (value === null) return;
          value = value.trim().toUpperCase().padStart(2, '0');
          if (!/^[0-9A-F]{2}$/.test(value)) {
            this.showStatusNote(
              `"${value.toLowerCase()}" is not a hex byte`);
            return;
          }
        }
        this.pushUndo(`set ${field}`);
        const r = setSelectionField(this.song, sel, field, value);
        done(`${field} ${value.toLowerCase()} on ${r.changed} note(s)`);
        return;
      }
      case 'volume-scale': case 'panning-scale':
      case 'delay-scale': {
        const field = op.replace('-scale', '');
        const given = prompt(
          `scale ${field} by (e.g. 0.5, 1.5):`, '0.5');
        if (given === null) return;
        const factor = parseFloat(given);
        if (!Number.isFinite(factor) || factor < 0) {
          this.showStatusNote(
            `"${given}" is not a scale factor`);
          return;
        }
        this.pushUndo(`scale ${field}`);
        const r = scaleSelectionField(
          this.song, sel, field, factor);
        done(`${field} scaled ×${factor} on ${r.changed} note(s)`);
        return;
      }
      case 'effect': {
        const number = this.getCellData('fxNum');
        const value = this.getCellData('fxVal');
        if (!number || number === '00') {
          this.showStatusNote(
            'put the cursor on an effect cell to copy it ' +
            'across the selection');
          return;
        }
        this.pushUndo('set effect');
        const r = setSelectionEffect(this.song, sel,
          { number, value: (value || '00').slice(-2) });
        done(`effect ${number.toLowerCase()} on ${r.changed} cell(s)`);
        return;
      }
      case 'effect-clear': {
        this.pushUndo('clear effects');
        const r = clearSelectionEffects(this.song, sel);
        done(`cleared ${r.changed} effect cell(s)`);
        return;
      }
      case 'undo': this.doUndo(); return;
      case 'redo': this.doRedo(); return;
      default: return;
    }
  }

  // ---- project save-back --------------------------------------------------
  isProjectLoaded() {
    return !!(this.currentLibraryItem &&
      this.currentLibraryItem.source === 'project');
  }

  updateSaveProjectButton() {
    const btn = document.getElementById('btn-save-project');
    if (!btn) return;
    const show = this.isProjectLoaded() && !this.isPlayerMode();
    btn.hidden = !show;
    if (show) {
      btn.textContent = this.projectDirty
        ? '💾 SAVE VERSION •' : '💾 SAVE VERSION';
      btn.title = this.projectDirty
        ? 'unsaved edits — save as a new project version'
        : 'save the current song as a new project version';
    }
  }

  async saveProject() {
    if (!this.isProjectLoaded() || !this.song) return;
    const id = this.currentLibraryItem.id;
    const { ok, song, errors } = songToProjectSong(this.song);
    if (!ok) {
      alert('cannot save back yet:\n• ' + errors.join('\n• '));
      return;
    }
    try {
      const resp = await fetch(
        `${PROJECT_API_BASE}/api/projects/` +
        `${encodeURIComponent(id)}/save`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            song,
            base_version: this.currentLibraryItem.version,
          }),
        });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        const named = data.error === 'stale_base_version'
          ? `the project moved to version ` +
            `${data.current_version} since you opened ` +
            `version ${data.base_version}; reload before saving`
          : (data.error || `http ${resp.status}`);
        alert(`save failed: ${named}`);
        return;
      }
      this.currentLibraryItem.version = data.project.version;
      this.projectDirty = false;
      this.currentLibraryModified = false;
      this.updateSaveProjectButton();
      this.showStatusNote(
        `saved as version ${data.project.version}`);
    } catch (e) {
      alert(`save failed: ${e.message}`);
    }
  }

  renderAll() {
    if (this._stateSong !== this.song) {
      this._stateSong = this.song;
      this.selection = null;
      this.selAnchor = null;
      this.undoStack.clear();
      this.projectDirty = false;
    }
    this.clampCursor();
    this.renderTrackHeaders();
    this.renderMatrix();
    this.renderInstruments();
    this.renderMixer();
    this.renderPattern();
    this.syncSamplerUI();
    this.updateCursorVisual();
    this.renderSelection();
    this.updateSelectionBar();
    this.updateSaveProjectButton();
    if (this.inspector) this.inspector.refresh();
  }

  renderTrackHeaders() {
    this.dom.trackHeaders.innerHTML = '';
    if (!this.song) return;

    for (const i of visibleTrackIndices(this.song)) {
      const track = this.song.tracks[i];
      const header = document.createElement('div');
      header.className = 'track-header' +
        (isGroupTrack(track) ? ' track-group' : '') +
        (parentIndex(this.song, i) >= 0 ? ' track-child' : '');
      header.dataset.trackType = track.type || 'SequencerTrack';
      header.dataset.trackIndex = String(i);
      const widthPx = this.getTrackWidth(track) + 'px';
      header.style.width = widthPx;
      header.style.minWidth = widthPx;
      header.style.flexShrink = '0';

      const topRow = document.createElement('div');
      topRow.className = 'track-top';

      const title = document.createElement('div');
      title.className = 'track-title';
      const kids = isGroupTrack(track)
        ? childrenOf(this.song, i).length : 0;
      title.textContent = (parentIndex(this.song, i) >= 0
          ? '↳ ' : '') + track.name +
        (isGroupTrack(track) ? ` (${kids})` : '');
      title.title = track.name +
        (isGroupTrack(track)
          ? ` — group of ${kids} track(s)` : '');

      const controls = document.createElement('div');
      controls.className = 'track-controls';

      const btnMute = document.createElement('button');
      btnMute.className = 'btn-mini' + (track.state === 'Mute' ? ' active' : '');
      btnMute.textContent = 'M';
      btnMute.title = `mute ${track.name}`;
      btnMute.setAttribute('aria-pressed',
        track.state === 'Mute' ? 'true' : 'false');
      btnMute.addEventListener('click', () => {
        track.state = track.state === 'Mute' ? 'Active' : 'Mute';
        btnMute.classList.toggle('active', track.state === 'Mute');
        btnMute.setAttribute('aria-pressed',
          track.state === 'Mute' ? 'true' : 'false');
        this.audio.applyTrackGains();
        this.triggerAutosave();
      });

      const btnSolo = document.createElement('button');
      btnSolo.className = 'btn-mini' + (track.soloed ? ' active' : '');
      btnSolo.textContent = 'S';
      btnSolo.title = `solo ${track.name}`;
      btnSolo.setAttribute('aria-pressed',
        track.soloed ? 'true' : 'false');
      btnSolo.addEventListener('click', () => {
        track.soloed = !track.soloed;
        btnSolo.classList.toggle('active', track.soloed);
        btnSolo.setAttribute('aria-pressed',
          track.soloed ? 'true' : 'false');
        this.audio.applyTrackGains();
        this.triggerAutosave();
      });

      controls.appendChild(btnMute);
      controls.appendChild(btnSolo);
      topRow.appendChild(title);
      topRow.appendChild(controls);
      header.appendChild(topRow);

      // structure row: note-column steppers + group verbs.
      // words/glyphs, never color alone; sized to stay inside
      // the track width (the header strip scrolls with the grid).
      if (!this.isPlayerMode()) {
        const struct = document.createElement('div');
        struct.className = 'track-structure';
        const mkBtn = (label, titleText, fn) => {
          const btn = document.createElement('button');
          btn.className = 'btn-mini track-struct-btn';
          btn.type = 'button';
          btn.textContent = label;
          btn.title = titleText;
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            fn();
          });
          struct.appendChild(btn);
          return btn;
        };
        if (isNoteTrack(track)) {
          const cols = noteColumnCount(track);
          mkBtn('−', `remove a note column from ${track.name} ` +
            '(refused while it holds notes)',
            () => this.changeNoteColumns(i, -1));
          const colLabel = document.createElement('span');
          colLabel.className = 'track-cols-label';
          colLabel.textContent = `cols ${cols}`;
          struct.appendChild(colLabel);
          mkBtn('+', `add a note column to ${track.name}`,
            () => this.changeNoteColumns(i, 1));
        }
        if (isGroupTrack(track)) {
          mkBtn(track.collapsed ? '▸ show' : '▾ hide',
            track.collapsed
              ? `show the tracks in ${track.name}`
              : `collapse ${track.name} (children keep playing)`,
            () => this.toggleGroupCollapsed(i));
          mkBtn('ungroup', `dissolve group ${track.name}`,
            () => this.ungroupAction(i));
        } else if (parentIndex(this.song, i) >= 0) {
          mkBtn('out', `take ${track.name} out of its group`,
            () => this.moveTrackGroupAction(i, null));
        } else if (isNoteTrack(track)) {
          mkBtn('group', 'group this track with the next ' +
            '(or the selected tracks) under a group track',
            () => {
              this.cursor.trackIdx = i;
              this.groupTracksAction();
            });
          const prevGroup = this.song.tracks
            .map((t, gi) => [t, gi])
            .filter(([t, gi]) => isGroupTrack(t) && gi < i)
            .pop();
          if (prevGroup) {
            mkBtn('in →', `move ${track.name} into ` +
              `${prevGroup[0].name}`,
              () => this.moveTrackGroupAction(i, prevGroup[1]));
          }
        }
        if (struct.children.length) header.appendChild(struct);
      }

      // Sub-column indicators
      const subheaders = document.createElement('div');
      subheaders.className = 'track-subheaders';

      const numNoteCols = noteColumnCount(track);
      for (let nc = 0; nc < numNoteCols; nc++) {
        const noteLabels = document.createElement('div');
        noteLabels.className = 'col-labels note-labels';
        // player per-column empty hiding tags columns by
        // track/kind/index (js/player.js); editor ignores these
        noteLabels.dataset.trackIndex = String(i);
        noteLabels.dataset.colKind = 'note';
        noteLabels.dataset.colIndex = String(nc);
        noteLabels.innerHTML = `
          <span class="col-lbl lbl-note" title="Note (e.g. C-4, OFF)">NOT</span>
          <span class="col-lbl lbl-inst" title="Instrument Index">INS</span>
          <span class="col-lbl lbl-vol" title="Volume (00..80)">VOL</span>
          <span class="col-lbl lbl-pan" title="Panning (00..80)">PAN</span>
          <span class="col-lbl lbl-del" title="Delay (00..FF)">DEL</span>
        `;
        subheaders.appendChild(noteLabels);
      }

      const numFxCols = fxColumnCount(track);
      for (let ec = 0; ec < numFxCols; ec++) {
        const fxLabels = document.createElement('div');
        fxLabels.className = 'col-labels fx-labels';
        fxLabels.dataset.trackIndex = String(i);
        fxLabels.dataset.colKind = 'fx';
        fxLabels.dataset.colIndex = String(ec);
        fxLabels.innerHTML = `
          <span class="col-lbl lbl-fx-num" title="Effect Code">FX</span>
          <span class="col-lbl lbl-fx-val" title="Effect Value">VAL</span>
        `;
        subheaders.appendChild(fxLabels);
      }

      header.appendChild(subheaders);

      this.dom.trackHeaders.appendChild(header);
    }
  }

  getTrackWidth(track) {
    const noteWidth = noteColumnCount(track) * 108;
    const fxWidthPerCol = (this.fxDigitsMode === 4) ? 64 : 48;
    const fxWidth = fxColumnCount(track) * fxWidthPerCol;
    return Math.max(124, noteWidth + fxWidth + 16);
  }

  toggleFxDigitsMode() {
    this.fxDigitsMode = (this.fxDigitsMode === 4 ? 2 : 4);
    if (this.dom.btnFxDigits) {
      this.dom.btnFxDigits.textContent = `FX: ${this.fxDigitsMode}-DIGIT`;
      this.dom.btnFxDigits.classList.toggle('active', this.fxDigitsMode === 4);
    }
    const editor = document.getElementById('pattern-editor');
    if (editor) {
      editor.classList.toggle('fx-4digits', this.fxDigitsMode === 4);
    }
    this.renderTrackHeaders();
    this.renderPattern();
    this.updateCursorVisual();
  }

  setLoopMode(mode, skipMatrixRebuild = false) {
    this.loopMode = mode;
    this.audio.setLoopMode(mode);
    if (this.dom.btnLoopMode) {
      this.dom.btnLoopMode.classList.remove('loop-pat', 'loop-range');
      if (mode === 'song') {
        this.dom.btnLoopMode.textContent = 'LOOP: SONG';
      } else if (mode === 'pattern') {
        this.dom.btnLoopMode.textContent = 'LOOP: PAT';
        this.dom.btnLoopMode.classList.add('loop-pat');
      } else if (mode === 'range') {
        this.dom.btnLoopMode.textContent = 'LOOP: RANGE';
        this.dom.btnLoopMode.classList.add('loop-range');
      }
    }
    if (!skipMatrixRebuild) {
      this.renderMatrix();
    }
  }

  cycleLoopMode() {
    if (this.loopMode === 'song') {
      this.setLoopMode('pattern');
    } else if (this.loopMode === 'pattern') {
      this.setLoopMode('range');
    } else {
      this.setLoopMode('song');
    }
  }

  setLoopRange(start, end, skipMatrixRebuild = false) {
    const s = Math.max(0, start);
    const e = Math.max(s, end);
    this.loopRange = { start: s, end: e };
    this.audio.setLoopRange(s, e);
    if (this.dom.inputLoopStart) this.dom.inputLoopStart.value = s;
    if (this.dom.inputLoopEnd) this.dom.inputLoopEnd.value = e;
    this.setLoopMode('range', skipMatrixRebuild);
    if (skipMatrixRebuild) {
      this.updateMatrixRangeVisual();
    }
  }

  updateMatrixRangeVisual() {
    if (!this.dom.matrixList) return;
    const rows = this.dom.matrixList.querySelectorAll('.matrix-row');
    rows.forEach((row, idx) => {
      const inRange = (this.loopMode === 'range' && idx >= this.loopRange.start && idx <= this.loopRange.end);
      row.classList.toggle('in-loop-range', inRange);
    });
  }

  renderMatrix() {
    this.dom.matrixList.innerHTML = '';
    if (!this.song) return;

    this.song.sequence.forEach((entry, seqIdx) => {
      const patIdx = typeof entry === 'number' ? entry : entry.pattern;
      const isSection = entry && entry.isSectionStart;
      const sectionName = entry && entry.sectionName ? entry.sectionName : '';

      const inRange = (this.loopMode === 'range' && seqIdx >= this.loopRange.start && seqIdx <= this.loopRange.end);
      const row = document.createElement('div');
      row.className = 'matrix-row' + (seqIdx === this.currentSeqIdx ? ' active' : '') + (inRange ? ' in-loop-range' : '');
      row.id = `matrix-row-${seqIdx}`;

      const seqNum = document.createElement('div');
      seqNum.className = 'matrix-seq-num';
      seqNum.textContent = String(seqIdx).padStart(2, '0');

      const patNum = document.createElement('div');
      patNum.className = 'matrix-pat-num';
      patNum.textContent = isSection && sectionName ? `[${sectionName}] Pat ${String(patIdx).padStart(2, '0')}` : `Pattern ${String(patIdx).padStart(2, '0')}`;

      row.appendChild(seqNum);
      row.appendChild(patNum);

      row.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        this.matrixDrag = { active: true, startIdx: seqIdx, hasDragged: false };
      });

      row.addEventListener('mouseenter', () => {
        if (this.matrixDrag && this.matrixDrag.active) {
          this.matrixDrag.hasDragged = true;
          const s = Math.min(this.matrixDrag.startIdx, seqIdx);
          const e = Math.max(this.matrixDrag.startIdx, seqIdx);
          this.setLoopRange(s, e, true);
        }
      });

      row.addEventListener('mouseup', () => {
        if (this.matrixDrag && this.matrixDrag.active) {
          if (!this.matrixDrag.hasDragged) {
            this.setSequenceAndLine(seqIdx, this.cursor.lineIdx);
          }
          this.matrixDrag.active = false;
        }
      });

      this.dom.matrixList.appendChild(row);
    });
  }

  // instrument list: top-level instruments only, numbered.
  // pool sub-instruments have no number and no main row; a
  // meta row expands to its member subs (membership label
  // when shared), selectable for editing/audition.
  renderInstruments() {
    this.dom.instList.innerHTML = '';
    if (!this.song) return;
    if (!this.expandedMeta) this.expandedMeta = new Set();
    const instruments = this.song.instruments;
    const membership = poolMembership(instruments);
    // a selected sub keeps its meta expanded so the active
    // row is never hidden
    const owner = owningMetaIndex(instruments,
      this.currentInstrumentIdx);
    if (owner >= 0) this.expandedMeta.add(owner);
    const renderRow = (inst, i, isSub) => {
      const item = document.createElement('div');
      item.className = 'inst-item' +
        (i === this.currentInstrumentIdx ? ' active' : '') +
        (isSub ? ' inst-child' : '');
      item.dataset.instIdx = String(i);
      if (isSub) item.dataset.poolId = inst.poolId || '';

      const idSpan = document.createElement('span');
      idSpan.className = 'inst-id';
      idSpan.textContent = isSub ? '·' : String(i).padStart(2, '0');

      const nameSpan = document.createElement('span');
      nameSpan.className = 'inst-name';
      nameSpan.textContent = (inst.name || `Instrument ${i}`) +
        (isSynthInstrument(inst) ? ` [synth:${inst.synth.engine}]` : '') +
        (isMetaInstrument(inst)
          ? ` [meta:${inst.meta.mapping.type}]` : '') +
        (isSub && (membership.get(inst.poolId) || []).length > 1
          ? ` — ${membershipLabel(instruments, inst.poolId)}` : '');

      item.appendChild(idSpan);
      item.appendChild(nameSpan);

      if (isMetaInstrument(inst)) {
        const members = [...new Set(mappingChildren(inst.meta.mapping)
          .map((ref) => resolveChildRef(instruments, ref))
          .filter((c) => c >= 0 && instruments[c]))];
        const expanded = this.expandedMeta.has(i);
        const toggle = document.createElement('button');
        toggle.className = 'btn-mini inst-expand';
        toggle.type = 'button';
        toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
        toggle.setAttribute('aria-label',
          `${expanded ? 'collapse' : 'expand'} ${inst.name} sub-instruments`);
        toggle.textContent =
          `${expanded ? '▾' : '▸'} ${members.length}`;
        toggle.addEventListener('click', (e) => {
          e.stopPropagation();
          if (expanded) this.expandedMeta.delete(i);
          else this.expandedMeta.add(i);
          this.renderInstruments();
        });
        item.appendChild(toggle);
        item._members = members;
      }

      const playBtn = document.createElement('button');
      playBtn.className = 'btn-mini';
      playBtn.textContent = '🔊';
      playBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.auditionInstrument(i, 48);
      });
      item.appendChild(playBtn);

      item.addEventListener('click', () => {
        this.currentInstrumentIdx = i;
        this.currentSampleIdx = 0;
        this.dom.instList.querySelectorAll('.inst-item').forEach(el => el.classList.remove('active'));
        item.classList.add('active');
        this.syncSamplerUI();
        if (this.inspector) this.inspector.refresh();
        if (window.TrackistPiano) window.TrackistPiano.refreshModality();
      });
      item.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.currentInstrumentIdx = i;
        this.currentSampleIdx = 0;
        if (this.inspector) {
          this.inspector.openContextMenu(i, e.clientX, e.clientY);
        }
      });

      this.dom.instList.appendChild(item);
      return item;
    };
    // kit pad rows under the members: pad note is
    // user-selectable with -/+ steppers (duplicate notes
    // refused naming the owner, written pattern notes not
    // rewritten — app.remapPad).
    const renderPadRows = (metaIdx) => {
      for (const pad of metaPads(instruments, metaIdx)) {
        const row = document.createElement('div');
        row.className = 'inst-item inst-child inst-pad-row';
        row.dataset.padIndex = String(pad.index);
        const nameSpan = document.createElement('span');
        nameSpan.className = 'inst-name';
        nameSpan.textContent =
          `pad ${pad.index + 1} ${pad.label}` +
          (pad.choke ? ` · choke ${pad.choke}` : '');
        row.appendChild(nameSpan);
        const edit = document.createElement('span');
        edit.className = 'pad-note-edit';
        const step = (delta, glyph) => {
          const btn = document.createElement('button');
          btn.className = 'btn-mini pad-note-step';
          btn.type = 'button';
          btn.textContent = glyph;
          btn.setAttribute('aria-label',
            `${pad.label} pad note ${delta < 0 ? 'down' : 'up'} ` +
            `a semitone from ${pad.note}`);
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.remapPad(metaIdx, pad.index, pad.midi + delta);
          });
          return btn;
        };
        const noteSpan = document.createElement('span');
        noteSpan.className = 'pad-note-label';
        noteSpan.textContent = pad.note;
        edit.append(step(-1, '−'), noteSpan, step(1, '+'));
        row.appendChild(edit);
        this.dom.instList.appendChild(row);
      }
    };
    instruments.forEach((inst, i) => {
      if (isPoolInstrument(inst)) return; // pool: no main row
      const item = renderRow(inst, i, false);
      if (isMetaInstrument(inst) && this.expandedMeta.has(i)) {
        for (const child of item._members || []) {
          renderRow(instruments[child], child, true);
        }
        if (inst.meta.mapping.type === 'kit') renderPadRows(i);
      }
    });
    if (window.TrackistPiano) window.TrackistPiano.refreshModality();
  }

  renderMixer() {
    this.dom.mixerContainer.innerHTML = '';
    if (!this.song) return;

    for (const i of visibleTrackIndices(this.song)) {
      const track = this.song.tracks[i];
      const col = document.createElement('div');
      col.className = 'mixer-strip' +
        (isGroupTrack(track) ? ' mixer-group' : '') +
        (parentIndex(this.song, i) >= 0 ? ' mixer-child' : '');
      col.dataset.trackIndex = String(i);

      const lbl = document.createElement('span');
      lbl.className = 'mixer-label';
      lbl.textContent = (parentIndex(this.song, i) >= 0
          ? '↳ ' : '') + track.name +
        (isGroupTrack(track)
          ? ` (${childrenOf(this.song, i).length})` : '');
      lbl.title = track.name;
      col.appendChild(lbl);

      const slider = document.createElement('input');
      slider.type = 'range';
      slider.min = '0';
      slider.max = '1.5';
      slider.step = '0.01';
      slider.value = String(track.volume ?? 1);
      slider.className = 'mixer-volume';
      slider.setAttribute('aria-label', `${track.name} volume`);
      slider.addEventListener('input', (e) => {
        track.volume = parseFloat(e.target.value);
        this.audio.applyTrackGains();
        this.triggerAutosave();
      });
      col.appendChild(slider);

      const pan = document.createElement('input');
      pan.type = 'range';
      pan.min = '0';
      pan.max = '1';
      pan.step = '0.01';
      pan.value = String(track.panning ?? 0.5);
      pan.className = 'mixer-pan';
      pan.setAttribute('aria-label', `${track.name} panning`);
      pan.addEventListener('input', (e) => {
        track.panning = parseFloat(e.target.value);
        this.audio.applyTrackGains();
        this.triggerAutosave();
      });
      col.appendChild(pan);

      const btnRow = document.createElement('div');
      btnRow.className = 'mixer-btns';
      const mkToggle = (label, active, titleText, fn) => {
        const btn = document.createElement('button');
        btn.className = 'btn-mini' + (active ? ' active' : '');
        btn.type = 'button';
        btn.textContent = label;
        btn.title = titleText;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.addEventListener('click', () => {
          fn();
          this.renderMixer();
          this.renderTrackHeaders();
          this.triggerAutosave();
        });
        btnRow.appendChild(btn);
      };
      mkToggle('M', track.state === 'Mute',
        `mute ${track.name}`, () => {
          track.state = track.state === 'Mute'
            ? 'Active' : 'Mute';
          this.audio.applyTrackGains();
        });
      mkToggle('S', !!track.soloed, `solo ${track.name}`, () => {
        track.soloed = !track.soloed;
        this.audio.applyTrackGains();
      });
      if (isGroupTrack(track)) {
        const btn = document.createElement('button');
        btn.className = 'btn-mini';
        btn.type = 'button';
        btn.textContent = track.collapsed ? '▸' : '▾';
        btn.title = track.collapsed
          ? `show the tracks in ${track.name}`
          : `collapse ${track.name}`;
        btn.setAttribute('aria-expanded',
          track.collapsed ? 'false' : 'true');
        btn.addEventListener('click',
          () => this.toggleGroupCollapsed(i));
        btnRow.appendChild(btn);
      }
      col.appendChild(btnRow);
      this.dom.mixerContainer.appendChild(col);
    }
  }

  // pattern DOM reuse (oz dec 21 2026: solnedgang freezes on
  // pattern changes, dead feelings audio stalls): rebuilding
  // the grid per pattern change created ~21k nodes + a click
  // listener per token at 32ch and blocked the main thread
  // past the audio schedule-ahead. same structure (lines,
  // tracks, columns, lpb, fx digits) now updates token text
  // in place; only a structure change rebuilds, into a
  // fragment, with one delegated click handler on the grid.
  // player AUTO classes/widths on cells survive the update
  // until player.js re-tags them for the new pattern.
  patternDomSignature(pat) {
    const tracks = visibleTrackIndices(this.song).map((i) => {
      const t = this.song.tracks[i];
      return `${i}:${t.type || 'SequencerTrack'}:` +
        `${noteColumnCount(t)}:${fxColumnCount(t)}:` +
        `${this.getTrackWidth(t)}`;
    }).join(',');
    return `${pat.numberOfLines}|${this.song.global.lpb || 4}|` +
      `${this.fxDigitsMode}|${tracks}`;
  }

  cellFromEvent(e) {
    const token = e.target.closest
      ? e.target.closest('.cell-token') : null;
    if (!token) return null;
    const m = /^token-(\d+)-(\d+)-([A-Za-z]+)-(\d+)$/
      .exec(token.id || '');
    if (!m) return null;
    return {
      trackIdx: Number(m[1]), lineIdx: Number(m[2]),
      colType: m[3], colIndex: Number(m[4]),
      colKind: (m[3] === 'fxNum' || m[3] === 'fxVal')
        ? 'fx' : 'note',
    };
  }

  ensurePatternGridDelegation() {
    const grid = this.dom.patternGrid;
    if (!grid || grid.dataset.delegated) return;
    grid.dataset.delegated = '1';
    // selection gestures: mouse drag selects; touch long-press
    // anchors then drag extends; select-mode makes touch drag
    // select immediately. plain tap/click keeps cursor duties
    // in the click handler below.
    grid.addEventListener('pointerdown', (e) => {
      if (this.isPlayerMode() || e.button > 0) return;
      const cell = this.cellFromEvent(e);
      if (!cell) return;
      const touch = e.pointerType === 'touch' ||
        e.pointerType === 'pen';
      this._selPointer = {
        anchor: cell, active: !touch || this.selectMode,
        dragged: false, pointerId: e.pointerId,
      };
      if (touch && !this.selectMode) {
        this._selLongPress = setTimeout(() => {
          if (this._selPointer) {
            this._selPointer.active = true;
            this._selPointer.dragged = true;
            this.setSelection(
              makeSelection(this.currentPatIdx, cell, cell),
              cell);
            this.showStatusNote('selection anchored — drag to extend');
          }
        }, 450);
      }
    });
    grid.addEventListener('pointermove', (e) => {
      const drag = this._selPointer;
      if (!drag || !drag.active ||
          e.pointerId !== drag.pointerId) return;
      const cell = this.cellFromEvent(e);
      if (!cell) return;
      if (cell.trackIdx === drag.anchor.trackIdx &&
          cell.lineIdx === drag.anchor.lineIdx &&
          cell.colIndex === drag.anchor.colIndex &&
          !drag.dragged) return;
      drag.dragged = true;
      this.setSelection(
        makeSelection(this.currentPatIdx, drag.anchor, cell),
        drag.anchor);
    });
    const endPointer = (e) => {
      if (this._selLongPress) {
        clearTimeout(this._selLongPress);
        this._selLongPress = null;
      }
      if (this._selPointer && this._selPointer.dragged) {
        this._suppressGridClick = true;
      }
      this._selPointer = null;
      void e;
    };
    grid.addEventListener('pointerup', endPointer);
    grid.addEventListener('pointercancel', endPointer);
    grid.addEventListener('click', (e) => {
      if (this._suppressGridClick) {
        this._suppressGridClick = false;
        return;
      }
      const token = e.target.closest
        ? e.target.closest('.cell-token') : null;
      if (token) {
        const m = /^token-(\d+)-(\d+)-([A-Za-z]+)-(\d+)$/
          .exec(token.id || '');
        if (!m) return;
        const cell = {
          trackIdx: Number(m[1]), lineIdx: Number(m[2]),
          colType: m[3], colIndex: Number(m[4]),
          colKind: (m[3] === 'fxNum' || m[3] === 'fxVal')
            ? 'fx' : 'note',
        };
        if (e.shiftKey && !this.isPlayerMode()) {
          const anchor = this.selAnchor || this.cursorCell();
          this.setSelection(
            makeSelection(this.currentPatIdx, anchor, cell),
            anchor);
        } else {
          this.clearSelectionState();
          this.selAnchor = cell;
        }
        const prevTrack = this.cursor.trackIdx;
        this.cursor.trackIdx = Number(m[1]);
        if (this.cursor.trackIdx !== prevTrack) {
          this.selectTrackDefaultInstrument(this.cursor.trackIdx);
        }
        this.cursor.lineIdx = Number(m[2]);
        this.cursor.colType = m[3];
        this.cursor.colIndex = Number(m[4]);
        this.cursor.subCol = 0;
        this.updateCursorVisual();
        if (!this.audio.isPlaying) {
          this.audio.currentLineIndex = this.cursor.lineIdx;
          this.audio.currentSeqIndex = this.currentSeqIdx;
          this.highlightPlayingLine(this.cursor.lineIdx);
          this.updatePosIndicator(this.currentSeqIdx,
            this.currentPatIdx, this.cursor.lineIdx);
        }
        return;
      }
      const row = e.target.closest
        ? e.target.closest('.pattern-row') : null;
      if (!row) return;
      const l = Number((row.id || '').replace('pattern-row-', ''));
      if (!Number.isFinite(l)) return;
      this.cursor.lineIdx = l;
      this.cursor.subCol = 0;
      this.updateCursorVisual();
      if (!this.audio.isPlaying) {
        this.audio.currentLineIndex = l;
        this.audio.currentSeqIndex = this.currentSeqIdx;
        this.highlightPlayingLine(l);
        this.updatePosIndicator(this.currentSeqIdx,
          this.currentPatIdx, l);
      }
    });
  }

  renderPattern() {
    if (!this.song) {
      this.dom.patternGrid.innerHTML = '';
      this._patternDom = null;
      return;
    }
    const pat = this.song.patterns[this.currentPatIdx];
    if (!pat) return;
    this.ensurePatternGridDelegation();

    // flat token values in DOM order, either path
    const fxDigits = this.isPlayerMode()
      ? (document.documentElement.dataset.playerFxDigits === '4'
        ? 4 : 2)
      : this.fxDigitsMode;
    const values = [];
    const visible = visibleTrackIndices(this.song);
    for (let l = 0; l < pat.numberOfLines; l++) {
      for (const tIdx of visible) {
        const track = this.song.tracks[tIdx];
        const pTrack = pat.tracks[tIdx];
        const line = pTrack ? pTrack.lines[l] : null;
        const numNoteCols = noteColumnCount(track);
        for (let ncIdx = 0; ncIdx < numNoteCols; ncIdx++) {
          const nc = line && line.noteColumns &&
            line.noteColumns[ncIdx] ? line.noteColumns[ncIdx] : null;
          values.push(nc ? nc.note : '---', nc ? nc.instrument : '..',
            nc ? nc.volume : '..', nc ? nc.panning : '..',
            nc ? nc.delay : '..');
        }
        const numFxCols = fxColumnCount(track);
        for (let ecIdx = 0; ecIdx < numFxCols; ecIdx++) {
          const ec = line && line.effectColumns &&
            line.effectColumns[ecIdx] ? line.effectColumns[ecIdx] : null;
          let valStr = ec ? (ec.value || '00') : '00';
          // player renders its own XY/XXYY pref directly so
          // player.js formatFxTokens need not rewrite ~2k
          // tokens per pattern change (dec 21 freeze)
          valStr = fxDigits === 4
            ? valStr.padStart(4, '0').slice(-4)
            : valStr.slice(-2).padStart(2, '0');
          values.push(ec ? ec.number : '00', valStr);
        }
      }
    }

    const sig = this.patternDomSignature(pat);
    const cached = this._patternDom;
    if (cached && cached.sig === sig &&
        cached.tokens.length === values.length &&
        cached.tokens[0] && cached.tokens[0].isConnected) {
      // compare against cached values, not DOM textContent
      // reads (15k reads/transition at 32ch, dec 21 freeze)
      const prev = cached.values || [];
      for (let i = 0; i < values.length; i++) {
        if (prev[i] !== values[i]) {
          cached.tokens[i].textContent = values[i];
        }
      }
      cached.values = values;
    } else {
      const lpb = this.song.global.lpb || 4;
      const barInterval = lpb * 4;
      const frag = document.createDocumentFragment();
      const tokens = [];
      const coords = [];
      let vi = 0;
      for (let l = 0; l < pat.numberOfLines; l++) {
        const row = document.createElement('div');
        row.className = 'pattern-row' +
          (l % barInterval === 0 ? ' bar-line'
            : (l % lpb === 0 ? ' beat-line' : ''));
        row.id = `pattern-row-${l}`;
        const numCell = document.createElement('div');
        numCell.className = 'line-number-cell';
        numCell.textContent = String(l).padStart(2, '0');
        numCell.style.cursor = 'pointer';
        numCell.title = `Jump to line ${l}`;
        row.appendChild(numCell);
        for (const tIdx of visible) {
          const track = this.song.tracks[tIdx];
          const trackCell = document.createElement('div');
          trackCell.className = 'track-cell' +
            (isGroupTrack(track) ? ' track-group' : '') +
            (parentIndex(this.song, tIdx) >= 0
              ? ' track-child' : '');
          trackCell.dataset.trackType = track.type || 'SequencerTrack';
          trackCell.dataset.trackIndex = String(tIdx);
          const widthPx = this.getTrackWidth(track) + 'px';
          trackCell.style.width = widthPx;
          trackCell.style.minWidth = widthPx;
          trackCell.style.flexShrink = '0';
          const numNoteCols = noteColumnCount(track);
          for (let ncIdx = 0; ncIdx < numNoteCols; ncIdx++) {
            const colEl = document.createElement('div');
            colEl.className = 'note-col';
            colEl.dataset.trackIndex = String(tIdx);
            colEl.dataset.colKind = 'note';
            colEl.dataset.colIndex = String(ncIdx);
            for (const colType of
              ['note', 'inst', 'vol', 'pan', 'del']) {
              const tok = this.createCellToken(
                tIdx, l, colType, ncIdx, values[vi++]);
              tokens.push(tok);
              coords.push({ trackIdx: tIdx, lineIdx: l,
                colKind: 'note', colIndex: ncIdx });
              colEl.appendChild(tok);
            }
            trackCell.appendChild(colEl);
          }
          const numFxCols = fxColumnCount(track);
          for (let ecIdx = 0; ecIdx < numFxCols; ecIdx++) {
            const colEl = document.createElement('div');
            colEl.className = 'effect-col';
            colEl.dataset.trackIndex = String(tIdx);
            colEl.dataset.colKind = 'fx';
            colEl.dataset.colIndex = String(ecIdx);
            for (const colType of ['fxNum', 'fxVal']) {
              const tok = this.createCellToken(
                tIdx, l, colType, ecIdx, values[vi++]);
              tokens.push(tok);
              coords.push({ trackIdx: tIdx, lineIdx: l,
                colKind: 'fx', colIndex: ecIdx });
              colEl.appendChild(tok);
            }
            trackCell.appendChild(colEl);
          }
          row.appendChild(trackCell);
        }
        frag.appendChild(row);
      }
      this.dom.patternGrid.innerHTML = '';
      this.dom.patternGrid.appendChild(frag);
      this._patternDom = { sig, tokens, values, coords };
      this._rowMetrics = null; // structure changed: re-measure
    }
    this.dom.patternGrid.dataset.fxDigitsRendered = String(fxDigits);
    this.dom.patternGrid.dataset.patternIndex =
      String(this.currentPatIdx);
    window.dispatchEvent(new CustomEvent(
      'trackist:pattern-rendered',
      { detail: { patternIndex: this.currentPatIdx } }));

    if (!this.audio.isPlaying) {
      this.highlightPlayingLine(this.cursor.lineIdx);
      this.updatePosIndicator(this.currentSeqIdx,
        this.currentPatIdx, this.cursor.lineIdx);
    }
    this.renderSelection();
  }

  createCellToken(trackIdx, lineIdx, colType, colIndex, text) {
    const span = document.createElement('span');
    span.className = `cell-token ${colType}`;
    span.textContent = text;
    span.id = `token-${trackIdx}-${lineIdx}-${colType}-${colIndex}`;
    return span;
  }

  updateCursorVisual() {
    if (this._cursorToken && this._cursorToken.isConnected) {
      this._cursorToken.classList.remove('cursor-active');
    }
    const id = `token-${this.cursor.trackIdx}-${this.cursor.lineIdx}-${this.cursor.colType}-${this.cursor.colIndex}`;
    const token = document.getElementById(id);
    this._cursorToken = token;
    if (token) {
      token.classList.add('cursor-active');
    }
    this.updateStatus();
  }

  updateStatus() {
    if (!this.song) return;
    const track = this.song.tracks[this.cursor.trackIdx];
    const totalDigits = (this.cursor.colType === 'fxVal' && this.fxDigitsMode === 4) ? 4 : 2;
    const subStr = ['inst', 'vol', 'pan', 'del', 'fxNum', 'fxVal'].includes(this.cursor.colType)
      ? ` [d${(this.cursor.subCol || 0) + 1}/${totalDigits}]`
      : '';
    const selStr = this.selection
      ? ` | ${selectionLabel(this.selection).toUpperCase()}` : '';
    this.dom.statusPos.textContent = `TRACK: ${track ? track.name : '00'} | LINE: ${String(this.cursor.lineIdx).padStart(2, '0')} | COL: ${this.cursor.colIndex + 1} ${this.cursor.colType}${subStr} | STEP: ${this.editStep}${selStr}`;
  }

  // transient status note (pad hits, nearest-pad fallback,
  // pad remaps): replaces the position readout briefly, then
  // the readout comes back. named in words, never color alone.
  showStatusNote(text) {
    if (!this.dom.statusPos) return;
    this.dom.statusPos.textContent = text;
    if (this._statusNoteTimer) clearTimeout(this._statusNoteTimer);
    this._statusNoteTimer = setTimeout(() => {
      this._statusNoteTimer = null;
      this.updateStatus();
    }, 3000);
  }

  // pad midi notes in pad order when the effective instrument
  // is a meta kit (typing rows play pads), else null.
  kitPadsForTyping() {
    if (!this.song) return null;
    const idx = this.effectiveInstrumentIdx();
    const inst = this.song.instruments[idx];
    if (!isMetaInstrument(inst) ||
        inst.meta.mapping.type !== 'kit') return null;
    const pads = metaPads(this.song.instruments, idx);
    return pads.length ? pads.map((p) => p.midi) : null;
  }

  // user-selectable pad notes (oz, dec 23 2026): remap one
  // kit pad, duplicate notes refused naming the owner.
  // mapping + sheet labels + typing layout all read the
  // mapping live, so they follow; written pattern notes are
  // not rewritten. returns the remapPadNote result.
  remapPad(metaIdx, padIndex, newMidi) {
    if (!this.song) return { ok: false, error: 'no song' };
    const result = remapPadNote(
      this.song.instruments, metaIdx, padIndex, newMidi);
    if (!result.ok) {
      this.showStatusNote(result.error.toLowerCase());
      return result;
    }
    if (!result.unchanged) {
      this.showStatusNote(
        `${result.label.toLowerCase()} pad note ` +
        `${result.from.toLowerCase()} -> ${result.note.toLowerCase()}; ` +
        'written pattern notes unchanged');
      this.renderInstruments();
      if (window.TrackistPiano &&
          window.TrackistPiano.refreshPads) {
        window.TrackistPiano.refreshPads();
      }
      this.triggerAutosave();
    }
    return result;
  }

  // cached highlight/scroll refs (oz dec 21 15:42 lenovo
  // freeze, second round): querySelectorAll over ~21k pattern
  // nodes + offsetTop forced layout ran on EVERY line, and
  // the pattern-change callback measured 108-154ms at 4x cpu
  // throttle while renderPattern itself was ~29ms. rows are
  // reused across patterns (renderPattern), so refs stay
  // valid; isConnected guards structure rebuilds.
  highlightPlayingLine(lineIndex) {
    if (this._playingRow && this._playingRow.isConnected) {
      this._playingRow.classList.remove('playing-line');
    }
    this._playingRow = lineIndex >= 0
      ? document.getElementById(`pattern-row-${lineIndex}`) : null;
    if (this._playingRow) {
      this._playingRow.classList.add('playing-line');
    }
  }

  highlightPlayingMatrix(seqIndex) {
    if (this._matrixRow && this._matrixRow.isConnected) {
      this._matrixRow.classList.remove('active');
    }
    this._matrixRow =
      document.getElementById(`matrix-row-${seqIndex}`);
    if (this._matrixRow) this._matrixRow.classList.add('active');
  }

  scrollToLine(lineIndex) {
    // coalesce into one raf: scrollTop writes force layout
    // of the 21k-node grid synchronously (60-170ms at 4x
    // throttle, dec 21 breakdown) and must not sit inside
    // the audio position callback. latest line wins.
    this._scrollLine = lineIndex;
    if (this._scrollRaf) return;
    this._scrollRaf = requestAnimationFrame(() => {
      this._scrollRaf = null;
      this._scrollToLineNow(this._scrollLine);
    });
  }

  _scrollToLineNow(lineIndex) {
    const scroller = this.dom.patternScroll;
    if (!scroller) return;
    // row height + container height cached, re-measured only
    // when the grid structure/mode changed (renderPattern
    // clears _rowMetrics); arithmetic scroll, no layout read
    // per line. rows are fixed-height per theme/mode (css).
    if (!this._rowMetrics) {
      const row = document.getElementById('pattern-row-0');
      if (!row) return;
      this._rowMetrics = {
        rowH: row.offsetHeight || 20,
        containerH: scroller.clientHeight || 0,
        top: row.offsetTop || 0,
      };
    }
    const m = this._rowMetrics;
    const target = m.top + lineIndex * m.rowH -
      (m.containerH / 2) + 10;
    scroller.scrollTop = Math.max(0, target);
  }

  updatePosIndicator(seq, pat, line) {
    this.dom.posIndicator.textContent = `${String(seq).padStart(2, '0')}.${String(line).padStart(2, '0')}`;
  }

  // typing -> audio keyboard (js/keyboard.js has the mapping
  // and classification; this executes the decision). order:
  // esc, text-field bypass, space, navigation, delete, then
  // classifyKey for notes/off/keypad/loop/hex. context does
  // the work (oz, dec 13 ~16:38): no armed state — the note
  // lane always plays (l included, writes only with rec on),
  // everywhere else is typing/hex, backquote cycles loop.
  // player mode never auditions/writes from typing keys (oz,
  // dec 21 2026) and backquote cycles repeat (player.js).
  // ctrl/meta/alt chords are browser/os shortcuts, never note
  // input, in either mode (oz, dec 21: ctrl+f/ctrl+r/alt+key
  // all played notes). shift alone still plays/panics.
  handleKeyDown(e) {
    // panic first, even from a text field: shift+esc silences
    // everything + stops transport (oz, dec 13). plain esc
    // keeps its jobs below (close modal/sheet, toggle REC).
    if (e.code === 'Escape' && e.shiftKey &&
        !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      this.panic();
      return;
    }
    if (e.code === 'Escape') {
      if (this.dom.saveModal && this.dom.saveModal.style.display !== 'none') {
        this.closeSaveModal();
        return;
      }
      if (this.clearSelectionState()) return;
      if (this.dom.synthLabModal && this.dom.synthLabModal.style.display !== 'none') {
        this.closeSynthLab();
        return;
      }
      if (!this.isPlayerMode()) this.toggleEditMode();
      return;
    }

    // ctrl/cmd chords: a small editor set (select/copy/cut/
    // paste/undo/redo/save/transpose) handled only in the
    // editor — not in text fields, not in player mode.
    // everything else (ctrl+f, ctrl+r, alt+key) falls through
    // to the browser/os untouched: no note, no write, no
    // preventDefault (oz, dec 21).
    if ((e.ctrlKey || e.metaKey) && !e.altKey &&
        !this.isPlayerMode() && this.song) {
      const activeEl = document.activeElement;
      const inText = activeEl &&
        (['INPUT', 'SELECT', 'TEXTAREA'].includes(activeEl.tagName) ||
          activeEl.isContentEditable);
      if (!inText) {
        const key = (e.key || '').toLowerCase();
        if (key === 'a') {
          e.preventDefault();
          const sel = escalateSelection(this.song,
            this.currentPatIdx, this.cursorCell(), this.selection);
          this.setSelection(sel, this.cursorCell());
          this.showStatusNote(selectionLabel(sel).toLowerCase());
          return;
        }
        if (key === 'c' && this.selection) {
          e.preventDefault();
          this.selectionOp('copy');
          return;
        }
        if (key === 'x' && this.selection) {
          e.preventDefault();
          this.selectionOp('cut');
          return;
        }
        if (key === 'v' && this.clipboard) {
          e.preventDefault();
          this.selectionOp('paste');
          return;
        }
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          this.doUndo();
          return;
        }
        if ((key === 'z' && e.shiftKey) || key === 'y') {
          e.preventDefault();
          this.doRedo();
          return;
        }
        if (key === 's') {
          e.preventDefault();
          if (this.isProjectLoaded()) this.saveProject();
          else this.openSaveModal();
          return;
        }
        if (e.shiftKey &&
            (e.code === 'ArrowUp' || e.code === 'ArrowDown') &&
            this.selection) {
          e.preventDefault();
          this.selectionOp(e.code === 'ArrowUp'
            ? 'octave-up' : 'octave-down');
          return;
        }
      }
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    // typing in a text field: never hijack keys (backquote
    // must type in search/name fields)
    const active = document.activeElement;
    if (active && (['INPUT', 'SELECT', 'TEXTAREA'].includes(active.tagName) ||
        active.isContentEditable)) {
      return;
    }

    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.code)) {
      e.preventDefault();
    }

    if (e.code === 'Space') {
      if (this.enginePlayer) {
        if (this.enginePlayer.playing) this.enginePlayer.pause();
        else this.enginePlayer.play();
        return;
      }
      if (this.audio.isPlaying) {
        this.audio.pause();
      } else {
        this.audio.play();
      }
      return;
    }

    // shift+arrows extend the selection from its anchor (the
    // cursor cell when starting); the cursor is the moving
    // corner. plain arrows collapse the selection.
    if (e.shiftKey && !this.isPlayerMode() && this.song &&
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
          .includes(e.code)) {
      e.preventDefault();
      const anchor = this.selAnchor || this.cursorCell();
      if (e.code === 'ArrowUp') this.moveCursorLine(-1);
      else if (e.code === 'ArrowDown') this.moveCursorLine(1);
      else if (e.code === 'ArrowLeft') {
        this.moveCursorCol(-1);
        this.cursor.subCol = 0;
      } else {
        this.moveCursorCol(1);
        this.cursor.subCol = 0;
      }
      this.setSelection(
        makeSelection(this.currentPatIdx, anchor,
          this.cursorCell()), anchor);
      this.updateCursorVisual();
      return;
    }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
        'PageUp', 'PageDown', 'Home', 'End'].includes(e.code)) {
      this.clearSelectionState();
      this.selAnchor = null;
    }

    // Navigation
    if (e.code === 'ArrowUp') {
      this.moveCursorLine(-1);
      return;
    }
    if (e.code === 'ArrowDown') {
      this.moveCursorLine(1);
      return;
    }
    if (e.code === 'PageUp') {
      this.moveCursorLine(-16);
      return;
    }
    if (e.code === 'PageDown') {
      this.moveCursorLine(16);
      return;
    }
    if (e.code === 'Home') {
      this.moveCursorLine(-this.cursor.lineIdx);
      return;
    }
    if (e.code === 'End') {
      const pat = this.song ? this.song.patterns[this.currentPatIdx] : null;
      const maxLines = pat ? pat.numberOfLines - 1 : 63;
      this.moveCursorLine(maxLines - this.cursor.lineIdx);
      return;
    }
    if (e.code === 'ArrowLeft') {
      if (this.cursor.subCol > 0) {
        this.cursor.subCol--;
      } else {
        this.moveCursorCol(-1);
        const maxSub = (this.cursor.colType === 'fxVal' && this.fxDigitsMode === 4) ? 3 : 1;
        this.cursor.subCol = ['inst', 'vol', 'pan', 'del', 'fxNum', 'fxVal'].includes(this.cursor.colType) ? maxSub : 0;
      }
      this.updateCursorVisual();
      return;
    }
    if (e.code === 'ArrowRight') {
      const maxSub = (this.cursor.colType === 'fxVal' && this.fxDigitsMode === 4) ? 3 : 1;
      if (['inst', 'vol', 'pan', 'del', 'fxNum', 'fxVal'].includes(this.cursor.colType) && this.cursor.subCol < maxSub) {
        this.cursor.subCol++;
      } else {
        this.moveCursorCol(1);
        this.cursor.subCol = 0;
      }
      this.updateCursorVisual();
      return;
    }

    // Delete / Backspace: with a selection, clear the batch
    // (explicit command, rec not required); single cell stays
    // rec-only. never player.
    if (e.code === 'Delete' || e.code === 'Backspace') {
      if (this.selection && !this.isPlayerMode()) {
        e.preventDefault();
        this.selectionOp('clear');
        return;
      }
      if (this.editMode && !this.isPlayerMode()) {
        if (this.cursor.colType === 'note') {
          this.setCellData('note', '---');
          this.setCellData('inst', '..');
          this.setCellData('vol', '..');
          this.setCellData('pan', '..');
          this.setCellData('del', '..');
        } else {
          const targetLen = (this.cursor.colType === 'fxVal' && this.fxDigitsMode === 4) ? 4 : 2;
          const resetVal = ['fxNum', 'fxVal'].includes(this.cursor.colType) ? '0'.repeat(targetLen) : '..';
          this.setCellData(this.cursor.colType, resetVal);
          this.cursor.subCol = 0;
        }
        this.advanceEditCursor();
      }
      return;
    }

    const scaleState = window.TrackistPiano && window.TrackistPiano.getScaleState
      ? window.TrackistPiano.getScaleState()
      : { scaleId: 'chromatic', scale: null, root: 0 };
    const action = classifyKey({
      code: e.code,
      key: e.key,
      repeat: e.repeat,
      editMode: this.editMode,
      colType: this.cursor.colType,
      scaleId: scaleState.scaleId,
      scale: scaleState.scale,
      root: scaleState.root,
      octave: this.currentOctave,
      kitPads: this.kitPadsForTyping(),
      player: this.isPlayerMode(),
      ctrlKey: e.ctrlKey, metaKey: e.metaKey,
      altKey: e.altKey, shiftKey: e.shiftKey,
    });
    if (!action) return;

    if (action.type === 'ignore') {
      // mapped but out of range / held repeat / player guard:
      // swallow it so e.g. slash never opens quick-find.
      e.preventDefault();
      return;
    }
    if (action.type === 'loop') {
      e.preventDefault();
      if (!e.repeat) this.cycleLoopMode();
      return;
    }
    if (action.type === 'octave') {
      e.preventDefault();
      if (!e.repeat) this.setOctaveValue(this.currentOctave + action.delta);
      return;
    }
    if (action.type === 'transpose') {
      e.preventDefault();
      if (!e.repeat) {
        const next = transposeRoot(scaleState.root, this.currentOctave, action.delta);
        this.setOctaveValue(next.octave);
        if (window.TrackistPiano && window.TrackistPiano.setRoot) {
          // persists root, updates selector + board
          window.TrackistPiano.setRoot(next.root);
        }
      }
      return;
    }
    if (action.type === 'off') {
      e.preventDefault();
      if (action.write) {
        this.setCellData('note', 'OFF');
        this.advanceEditCursor();
      }
      return;
    }
    if (action.type === 'note') {
      e.preventDefault();
      // rec off: audition only, hold sustains. rec on: write
      // + advance, repeats stamp beats (classifyKey decides).
      // kit mode: the action midi is the pad's own note, so
      // drum entry writes actual pad notes.
      this.startAudition(e.code, this.effectiveInstrumentIdx(), action.midi);
      if (action.write) {
        this.setCellData('note', midiNoteToString(action.midi));
        this.setCellData('inst', String(this.effectiveInstrumentIdx()).padStart(2, '0'));
        this.advanceEditCursor();
      }
      if (action.kit) {
        const pads = metaPads(this.song.instruments,
          this.effectiveInstrumentIdx());
        const pad = pads[action.padIndex];
        if (pad) {
          this.showStatusNote(
            `pad ${action.padIndex + 1} ${pad.label.toLowerCase()} ` +
            pad.note.toLowerCase());
        }
      }
      return;
    }
    if (action.type === 'hex' && this.editMode) {
      // typing into inst/vol/pan/del/fx fields, as before
      const col = this.cursor.colType;
      const char = e.key.toUpperCase();
      let cur = this.getCellData(col);
      const targetLen = (col === 'fxVal' && this.fxDigitsMode === 4) ? 4 : 2;
      const defaultPad = col.startsWith('fx') ? '0' : '.';
      if (!cur || cur === '..') cur = defaultPad.repeat(targetLen);
      cur = cur.padStart(targetLen, defaultPad).slice(-targetLen);

      const maxSub = targetLen - 1;
      const arr = cur.split('');
      const sub = Math.min(maxSub, this.cursor.subCol || 0);
      arr[sub] = char;
      const newVal = arr.join('');
      this.setCellData(col, newVal);

      if (sub < maxSub) {
        this.cursor.subCol = sub + 1;
        this.updateCursorVisual();
      } else {
        this.cursor.subCol = 0;
        this.advanceEditCursor();
      }
    }
  }

  // flattened field sequence over visible tracks: note fields
  // per note column, then fx fields, then the next track.
  fieldSequence() {
    const seq = [];
    if (!this.song) return seq;
    for (const tIdx of visibleTrackIndices(this.song)) {
      const track = this.song.tracks[tIdx];
      for (let c = 0; c < noteColumnCount(track); c++) {
        for (const colType of ['note', 'inst', 'vol', 'pan', 'del']) {
          seq.push({ trackIdx: tIdx, colType, colIndex: c });
        }
      }
      for (let c = 0; c < fxColumnCount(track); c++) {
        seq.push({ trackIdx: tIdx, colType: 'fxNum', colIndex: c });
        seq.push({ trackIdx: tIdx, colType: 'fxVal', colIndex: c });
      }
    }
    return seq;
  }

  moveCursorCol(dir) {
    const seq = this.fieldSequence();
    if (!seq.length) return;
    let idx = seq.findIndex((f) =>
      f.trackIdx === this.cursor.trackIdx &&
      f.colType === this.cursor.colType &&
      f.colIndex === this.cursor.colIndex);
    if (idx < 0) idx = 0;
    idx = Math.max(0, Math.min(seq.length - 1, idx + dir));
    const prevTrack = this.cursor.trackIdx;
    Object.assign(this.cursor, seq[idx]);
    if (this.cursor.trackIdx !== prevTrack) {
      this.selectTrackDefaultInstrument(this.cursor.trackIdx);
    }
  }

  setSequenceAndLine(seqIdx, lineIdx) {
    if (!this.song || !this.song.sequence || this.song.sequence.length === 0) return;
    const numSeq = this.song.sequence.length;
    const newSeqIdx = ((seqIdx % numSeq) + numSeq) % numSeq;
    const patChanged = (newSeqIdx !== this.currentSeqIdx);

    this.currentSeqIdx = newSeqIdx;
    this.currentPatIdx = this.song.getSequencePattern(this.currentSeqIdx);
    const pat = this.song.patterns[this.currentPatIdx];
    const numLines = pat ? pat.numberOfLines : 64;

    this.cursor.lineIdx = Math.max(0, Math.min(numLines - 1, lineIdx));
    this.cursor.subCol = 0;
    if (this.dom.inputLines && pat) this.dom.inputLines.value = pat.numberOfLines;

    this.audio.jumpTo(this.currentSeqIdx, this.cursor.lineIdx);
    if (patChanged) {
      this.renderPattern();
      this.renderMatrix();
    }
    this.updateCursorVisual();
    this.scrollToLine(this.cursor.lineIdx);
    this.updatePosIndicator(this.currentSeqIdx, this.currentPatIdx, this.cursor.lineIdx);

    if (!this.audio.isPlaying) {
      this.audio.currentLineIndex = this.cursor.lineIdx;
      this.audio.currentSeqIndex = this.currentSeqIdx;
      this.highlightPlayingLine(this.cursor.lineIdx);
    }
  }

  moveCursorLine(delta) {
    if (!this.song) return;
    const pat = this.song.patterns[this.currentPatIdx];
    const numLines = pat ? pat.numberOfLines : 64;
    const newLine = this.cursor.lineIdx + delta;

    if (this.autoSeqNav && this.song.sequence && this.song.sequence.length > 1) {
      if (newLine >= numLines) {
        const linesOver = newLine - numLines;
        this.setSequenceAndLine(this.currentSeqIdx + 1, linesOver);
        return;
      } else if (newLine < 0) {
        const numSeq = this.song.sequence.length;
        const prevSeqIdx = ((this.currentSeqIdx - 1) % numSeq + numSeq) % numSeq;
        const prevPatIdx = this.song.getSequencePattern(prevSeqIdx);
        const prevPat = this.song.patterns[prevPatIdx];
        const prevNumLines = prevPat ? prevPat.numberOfLines : 64;
        const targetLine = prevNumLines + newLine;
        this.setSequenceAndLine(prevSeqIdx, targetLine);
        return;
      }
    }

    // Wrap within current pattern
    const wrappedLine = ((newLine % numLines) + numLines) % numLines;
    this.cursor.lineIdx = wrappedLine;
    this.cursor.subCol = 0;
    this.updateCursorVisual();
    this.scrollToLine(this.cursor.lineIdx);
    this.updatePosIndicator(this.currentSeqIdx, this.currentPatIdx, this.cursor.lineIdx);

    if (!this.audio.isPlaying) {
      this.audio.currentLineIndex = this.cursor.lineIdx;
      this.audio.currentSeqIndex = this.currentSeqIdx;
      this.highlightPlayingLine(this.cursor.lineIdx);
    }
  }

  advanceEditCursor() {
    if (this.editStep <= 0) return;
    this.moveCursorLine(this.editStep);
  }

  setCellData(colType, val) {
    if (!this.song) return;
    const pat = this.song.patterns[this.currentPatIdx];
    if (!pat) return;
    // group/master/send lanes hold effects, not notes.
    if (['note', 'inst', 'vol', 'pan', 'del'].includes(colType) &&
        !isNoteTrack(this.song.tracks[this.cursor.trackIdx])) {
      return;
    }
    this.pushUndoCell();

    const pTrack = pat.tracks[this.cursor.trackIdx];
    if (!pTrack) return;

    pTrack._dirty = true;
    const line = pTrack.getOrCreateLine(this.cursor.lineIdx);

    if (['note', 'inst', 'vol', 'pan', 'del'].includes(colType)) {
      if (!line.noteColumns[this.cursor.colIndex]) {
        line.noteColumns[this.cursor.colIndex] = new NoteColumn();
      }
      const nc = line.noteColumns[this.cursor.colIndex];
      if (colType === 'note') nc.note = val;
      if (colType === 'inst') {
        // pool subs have no number and cannot be written into
        // pattern columns; the owning kit takes the write.
        const v = parseInt(val, 16);
        const target = this.song.instruments[v];
        if (isPoolInstrument(target)) {
          const owner = owningMetaIndex(this.song.instruments, v);
          val = owner >= 0
            ? String(owner).padStart(2, '0') : '..';
        }
        nc.instrument = val;
      }
      if (colType === 'vol') nc.volume = val;
      if (colType === 'pan') nc.panning = val;
      if (colType === 'del') nc.delay = val;
    } else if (['fxNum', 'fxVal'].includes(colType)) {
      if (!line.effectColumns[this.cursor.colIndex]) {
        line.effectColumns[this.cursor.colIndex] = new EffectColumn();
      }
      const ec = line.effectColumns[this.cursor.colIndex];
      if (colType === 'fxNum') ec.number = val;
      if (colType === 'fxVal') ec.value = val;
    }

    const id = `token-${this.cursor.trackIdx}-${this.cursor.lineIdx}-${colType}-${this.cursor.colIndex}`;
    const token = document.getElementById(id);
    if (token) token.textContent = val;
    this.triggerAutosave();
  }

  getCellData(colType) {
    if (!this.song) return '';
    const pat = this.song.patterns[this.currentPatIdx];
    if (!pat) return '';
    const pTrack = pat.tracks[this.cursor.trackIdx];
    if (!pTrack) return '';
    const line = pTrack.lines[this.cursor.lineIdx];
    if (!line) return '';

    if (['note', 'inst', 'vol', 'pan', 'del'].includes(colType)) {
      const nc = line.noteColumns ? line.noteColumns[this.cursor.colIndex] : null;
      if (!nc) return '';
      if (colType === 'note') return nc.note || '---';
      if (colType === 'inst') return nc.instrument || '..';
      if (colType === 'vol') return nc.volume || '..';
      if (colType === 'pan') return nc.panning || '..';
      if (colType === 'del') return nc.delay || '..';
    } else if (['fxNum', 'fxVal'].includes(colType)) {
      const ec = line.effectColumns ? line.effectColumns[this.cursor.colIndex] : null;
      if (!ec) return '';
      if (colType === 'fxNum') return ec.number || '00';
      if (colType === 'fxVal') return ec.value || '00';
    }
    return '';
  }

  // audition lifecycle (oz, dec 13 ~18:15: a clicked looping
  // sample auditioned forever, synth note stuck in the lab).
  // every audition voice lives in auditionVoices under a code,
  // and every click/tap surface passes gateMs so the voice is
  // released after a bounded time — looping samples and
  // sustained synths included. held gestures (typing key,
  // piano pointer) pass no gate: keyup/pointerup/blur release.
  armAuditionGate(code, gateMs) {
    this.clearAuditionGate(code);
    if (!gateMs || gateMs <= 0) return;
    this.auditionTimers.set(code, setTimeout(() => {
      this.auditionTimers.delete(code);
      this.stopAudition(code);
    }, gateMs));
  }

  clearAuditionGate(code) {
    if (this.auditionTimers && this.auditionTimers.has(code)) {
      clearTimeout(this.auditionTimers.get(code));
      this.auditionTimers.delete(code);
    }
  }

  async startAudition(code, instIdx, midiNote, opts = {}) {
    await this.audio.init();
    if (!this.song || !this.song.instruments[instIdx]) return;
    const inst = this.song.instruments[instIdx];
    if (isMetaInstrument(inst)) {
      // meta audition resolves to child auditions; choke
      // groups stop ringing pad voices in the group first.
      this.stopAudition(code);
      let hits = resolveMetaNote(this.song.instruments, instIdx,
        midiNote, 1, this.audio.synthRuntime.get(instIdx) || {});
      if (!hits.length) {
        // unmapped literal note on a kit: audition the
        // nearest pad at its own note, named in the status
        // line — never silent-dead (oz, dec 23 2026).
        // playback/export stay exact; this is audition only.
        const near = nearestKitPad(
          this.song.instruments, instIdx, midiNote);
        if (near) {
          this.showStatusNote(
            `${midiNoteToString(midiNote).toLowerCase()} unmapped — ` +
            `nearest pad ${near.note.toLowerCase()} ` +
            near.label.toLowerCase());
          hits = resolveMetaNote(this.song.instruments, instIdx,
            near.midi, 1, this.audio.synthRuntime.get(instIdx) || {});
        }
      }
      const subCodes = [];
      for (const [n, hit] of hits.entries()) {
        if (hit.chokeKey) {
          for (const [otherCode, v] of this.auditionVoices.entries()) {
            if (v && v.chokeKey === hit.chokeKey) {
              this.stopAudition(otherCode, true);
            }
          }
        }
        const subCode = `${code}:${n}`;
        subCodes.push(subCode);
        await this.startAudition(subCode, hit.child, hit.midi, {
          gateMs: opts.gateMs,
          velocityScale: hit.velocity,
          detuneCents: hit.detuneCents,
          chokeKey: hit.chokeKey,
        });
      }
      this.auditionVoices.set(code, { group: subCodes });
      return;
    }
    if (isSynthInstrument(inst)) {
      this.stopAudition(code);
      const voice = createSynthVoice(this.audio.ctx, inst.synth, {
        midiNote,
        velocity: 0.9 * (opts.velocityScale !== undefined
          ? opts.velocityScale : 1) *
          (inst.volume !== undefined ? inst.volume : 1),
        pan: ((inst.panning !== undefined ? inst.panning : 0.5) - 0.5) * 2,
        time: this.audio.ctx.currentTime,
        destination: this.audio.masterGain,
        paramOverrides: this.audio.synthRuntime.get(instIdx) || {},
        detuneCents: opts.detuneCents || 0,
      });
      voice.instIdx = instIdx;
      voice.midiNote = midiNote;
      voice.chokeKey = opts.chokeKey || null;
      this.auditionVoices.set(code, voice);
      this.armAuditionGate(code, opts.gateMs);
      return;
    }
    let sample = null;
    if (inst.splitMap && inst.splitMap.length > 0) {
      const mapping = inst.splitMap.find(m => midiNote >= m.noteStart && midiNote <= m.noteEnd);
      if (mapping && inst.samples[mapping.sampleIndex]) {
        sample = inst.samples[mapping.sampleIndex];
      }
    }
    if (!sample) {
      sample = inst.samples.find(s => s.audioBuffer || (s.data && s.data.length > 0)) || inst.samples[0];
    }
    if (!sample) return;

    if (!sample.audioBuffer && sample.data && this.audio.ctx) {
      try {
        const copyBuf = sample.data.buffer.slice(sample.data.byteOffset, sample.data.byteOffset + sample.data.byteLength);
        sample.audioBuffer = await this.audio.ctx.decodeAudioData(copyBuf);
      } catch (e) {
        console.warn('Could not decode sample for audition:', e);
        return;
      }
    }
    if (!sample.audioBuffer) return;

    // Stop any existing audition voice for this key
    this.stopAudition(code);

    const semitones = (midiNote - sample.baseNote) + sample.transpose + (sample.finetune / 128.0) + (opts.detuneCents || 0) / 100;
    const rate = Math.pow(2, semitones / 12.0);

    const src = this.audio.ctx.createBufferSource();
    src.buffer = sample.audioBuffer;
    src.playbackRate.value = rate;

    if (['Forward', 'PingPong'].includes(sample.loopMode) && sample.loopEnd > sample.loopStart) {
      src.loop = true;
      const origRate = sample.sampleRate || (sample.audioBuffer ? sample.audioBuffer.sampleRate : 44100);
      const dur = sample.audioBuffer.duration;
      src.loopStart = Math.max(0, Math.min(dur - 0.0001, sample.loopStart / origRate));
      src.loopEnd = Math.max(src.loopStart + 0.0001, Math.min(dur, sample.loopEnd / origRate));
    }

    const gain = this.audio.ctx.createGain();
    gain.gain.value = sample.volume *
      (opts.velocityScale !== undefined ? opts.velocityScale : 1);

    src.connect(gain);
    gain.connect(this.audio.masterGain);

    src.start();
    this.auditionVoices.set(code, { src, gain, sample, instIdx,
      midiNote, chokeKey: opts.chokeKey || null });
    this.armAuditionGate(code, opts.gateMs);
  }

  // hard=true is panic: synth voices cut instead of releasing
  // through ampRelease (up to 4s of tail is not silence).
  stopAudition(code, hard = false) {
    this.clearAuditionGate(code);
    if (this.auditionVoices && this.auditionVoices.has(code)) {
      const v = this.auditionVoices.get(code);
      if (v && Array.isArray(v.group)) {
        this.auditionVoices.delete(code);
        for (const subCode of v.group) this.stopAudition(subCode, hard);
        return;
      }
      const t = this.audio.ctx ? this.audio.ctx.currentTime : 0;
      if (v.isSynth) {
        if (hard && v.cut) v.cut(t);
        else v.release(t);
        this.auditionVoices.delete(code);
        return;
      }
      try {
        v.gain.gain.cancelScheduledValues(t);
        v.gain.gain.setValueAtTime(v.gain.gain.value, t);
        v.gain.gain.linearRampToValueAtTime(0.0001, t + 0.04);
        v.src.stop(t + 0.045);
      } catch (e) {}
      this.auditionVoices.delete(code);
    }
  }

  stopAllAuditions(hard = false) {
    if (!this.auditionVoices) return;
    for (const code of [...this.auditionVoices.keys()]) {
      this.stopAudition(code, hard);
    }
  }

  // panic (oz, dec 13 ~18:15): kill ALL running sound —
  // audition voices here, playback/scheduled/synth voices in
  // the engine — and stop transport. button + shift+esc.
  panic() {
    this.stopAllAuditions(true);
    this.audio.panic();
    this.highlightPlayingLine(this.cursor.lineIdx);
    this.updatePosIndicator(this.currentSeqIdx, this.currentPatIdx, this.cursor.lineIdx);
  }

  handleKeyUp(e) {
    // unconditional by code, any mode/modifier state: a voice
    // started plain must release even if ctrl/alt joined or
    // left mid-hold, or the mode switched under the held key.
    if (this.auditionVoices && this.auditionVoices.has(e.code)) {
      this.stopAudition(e.code);
    }
  }

  auditionInstrument(instIdx, midiNote) {
    // click surface (instrument list, sampler): gated, and the
    // gate is re-armed per retrigger so an old timer can never
    // kill the new voice.
    this.startAudition(`audition-${instIdx}-${midiNote}`, instIdx, midiNote,
      { gateMs: 1200 });
  }

  // --- Virtual Filesystem & Library Tree Browser ---

  // --- permanent song ids + playback context (oz, Dec 11 2026) ---
  // id space: chiptunes.json ids (xm-138, mod-0, ...) plus the
  // synthetic demo-xrns; canonical urls use the la.playa-pattern
  // 8-char short id, semantic + artist-title slug are aliases
  // (js/short-ids.js). RESERVED for future server-side project
  // storage: p-<id> / proj-<id> — when projects people made live
  // on a server (EC2 etc.) instead of only IndexedDB/local, they
  // slot into the same /player/<id> and /<id> URLs under that
  // namespace, so today's links never break. no backend yet.
  libraryItemsAll() {
    if (this._vfsLibraryCache && this._vfsLibraryCache.raw === this.vfsLibrary) {
      return this._vfsLibraryCache.items;
    }
    const raw = Array.isArray(this.vfsLibrary) ? this.vfsLibrary
      : (this.vfsLibrary ? this.vfsLibrary.items || [] : []);
    const items = raw.map((f) => {
      const sub = f.subpath || f.name;
      return { ...f, path: f.path || ('/chiptunes/' + sub),
        url: f.url || ('chiptunes/' + sub), source: 'library' };
    });
    this._vfsLibraryCache = { raw: this.vfsLibrary, items };
    this._vfsSearchIndex = buildLibrarySearchIndex(items);
    return items;
  }

  librarySearchMatches(query) {
    const items = this.libraryItemsAll();
    if (!query) return items;
    if (!this._vfsSearchIndex) this._vfsSearchIndex = buildLibrarySearchIndex(items);
    return searchLibraryIndex(this._vfsSearchIndex, query);
  }

  demoItemsAll() {
    const all = this.libraryItemsAll();
    const order = [];
    const dead = all.find((i) => i.id === 'xm-138');
    if (dead) order.push(dead);
    order.push({ ...DEMO_XRNS_ITEM });
    DEMO_LIBRARY_IDS.slice(1).forEach((id) => {
      const hit = all.find((i) => i.id === id);
      if (hit) order.push(hit);
    });
    return order.map((item) => ({ ...item, source: 'demo', demo: true }));
  }

  findItemById(id) {
    id = semanticIdFor(id); // short/slug inbound resolves
    if (!id) return null;
    if (id === DEMO_XRNS_ITEM.id) return { ...DEMO_XRNS_ITEM, demo: true };
    return this.libraryItemsAll().find((i) => i.id === id) || null;
  }

  // shuffle/repeat context: the explorer's current filter pill,
  // narrowed by search text when present. DEMO shuffles the six
  // demos, ALL the whole library (+ demo.xrns), a format pill
  // that format, USER the device-local user files.
  playbackContextItems() {
    const filterFmt = this.vfsFilterFmt || 'ALL';
    const query = normalizeLibraryText(this.vfsSearchQuery || '');
    const matchesQuery = (item) => !query ||
      librarySearchTextForItem(item).includes(query);
    // a loaded .rsn track queues within its set (oz dec 21):
    // next/prev/shuffle/repeat walk the set's tracks, search
    // narrows them like any other context.
    if (this.currentRsnTrackId) {
      const set = (this.rsnSets || []).find((rs) =>
        rs.tracks.some((t) => t.id === this.currentRsnTrackId));
      if (set) return set.tracks.filter(matchesQuery);
    }
    if (this.currentGbsTrackId) {
      const set = (this.gbsSets || []).find((gs) =>
        gs.tracks.some((t) => t.id === this.currentGbsTrackId));
      if (set) return set.tracks.filter(matchesQuery);
    }
    if (this.currentNsfTrackId) {
      const set = (this.nsfSets || []).find((gs) =>
        gs.tracks.some((t) => t.id === this.currentNsfTrackId));
      if (set) return set.tracks.filter(matchesQuery);
    }
    if (this.currentVgmTrackId) {
      const set = (this.vgmSets || []).find((gs) =>
        gs.tracks.some((t) => t.id === this.currentVgmTrackId));
      if (set) return set.tracks.filter(matchesQuery);
    }
    if (this.currentSidTrackId) {
      const set = (this.sidSets || []).find((gs) =>
        gs.tracks.some((t) => t.id === this.currentSidTrackId));
      if (set) return set.tracks.filter(matchesQuery);
    }
    let items;
    if (filterFmt === 'DEMO') items = this.demoItemsAll().filter(matchesQuery);
    else if (filterFmt === 'USER') {
      items = [...(this.vfsUserFiles || [])
        .map((f) => ({ ...f, source: 'user' })),
        ...(this.rsnSets || []).flatMap((rs) => rs.tracks),
        ...(this.gbsSets || []).flatMap((gs) => gs.tracks),
        ...(this.nsfSets || []).flatMap((gs) => gs.tracks),
        ...(this.vgmSets || []).flatMap((gs) => gs.tracks),
        ...(this.sidSets || []).flatMap((gs) => gs.tracks)]
        .filter(matchesQuery);
    } else if (filterFmt === 'ALL') {
      items = [...this.librarySearchMatches(query)];
      if (matchesQuery(DEMO_XRNS_ITEM)) items.push({ ...DEMO_XRNS_ITEM, demo: true });
    } else {
      items = this.librarySearchMatches(query)
        .filter((i) => (i.format || '').toUpperCase() === filterFmt);
    }
    return items; // track rows only; group headers never queue
  }

  // a local song worth not silently replacing: edited since
  // load, or real content/title beyond the clean default.
  hasLocalWork() {
    if (this.currentLibraryModified) return true;
    const song = this.song;
    if (!song) return false;
    const g = song.global || {};
    const title = String(g.songName || '').trim().toLowerCase();
    if (title && !['untitled', 'untitled song'].includes(title) &&
        !(this.currentLibraryItem &&
          this.currentLibraryItem.source === 'project')) return true;
    for (const pat of song.patterns || []) {
      for (const trk of pat.tracks || []) {
        for (const line of Object.values(trk.lines || {})) {
          if ((line.noteColumns || []).some((nc) =>
              nc.note && nc.note !== '---')) return true;
        }
      }
    }
    return false;
  }

  // server project (p-<id>, oz dec 23): fetch the accepted grid
  // from trackist-projects, convert json -> Song, load it as
  // the current item (source 'project', permanent id = p-id).
  // 404/network -> null, caller's not-found notice handles it.
  // never silently replaces local work, and loading does not
  // autosave over the previous song — edits autosave as usual
  // via triggerAutosave, identity keeps the p-id.
  async loadProjectById(id, opts = {}) {
    let project;
    try {
      const resp = await fetch(
        `${PROJECT_API_BASE}/api/projects/${encodeURIComponent(id)}`,
        { credentials: 'include' });
      if (!resp.ok) return null;
      project = (await resp.json()).project;
    } catch (e) {
      console.warn('project load failed:', e);
      return null;
    }
    if (!project) return null;
    const sameProject = this.currentLibraryItem &&
      this.currentLibraryItem.id === id &&
      this.currentLibraryItem.source === 'project';
    if (!opts.force && this.hasLocalWork() &&
        !(sameProject && !this.currentLibraryModified)) {
      const ok = confirm(
        `load project "${project.title || id}"? ` +
        'the current song has local changes that will be replaced.');
      if (!ok) return null;
    }
    this.audio.stop();
    if (this.enginePlayer) {
      this.enginePlayer.dispose();
      this.enginePlayer = null;
      this.engineKind = null;
      this.hideSpcStage();
    }
    this.currentRsnTrackId = null;
    this.currentGbsTrackId = null;
    this.currentNsfTrackId = null;
    this.currentVgmTrackId = null;
    this.currentSidTrackId = null;
    this.song = projectSongToSong(project);
    const item = { id, source: 'project',
      title: project.title || this.song.global.songName,
      artist: this.song.global.artist,
      name: `${project.title || id}.xrns`, format: 'project',
      version: project.version };
    this.setCurrentLibraryItem(item);
    this.dom.songTitle.textContent =
      `${this.song.global.songName} — ${this.song.global.artist}`;
    this.dom.inputBpm.value = this.song.global.bpm;
    this.dom.inputLpb.value = this.song.global.lpb;
    this.currentSeqIdx = 0;
    this.currentPatIdx = this.song.getSequencePattern(0);
    const pat = this.song.patterns[this.currentPatIdx];
    if (this.dom.inputLines && pat) {
      this.dom.inputLines.value = pat.numberOfLines;
    }
    this.cursor.lineIdx = 0;
    this.cursor.trackIdx = 0;
    // selection follows the cursor track's defaultInstrument:
    // a kit template opens with the kit selected (bottom sheet
    // shows pads), not index 0 / a previous song's selection.
    this.currentInstrumentIdx =
      loadInstrumentIndex(this.song, 0) ?? 0;
    this.currentSampleIdx = 0;
    try {
      // sample instruments fetch their asset same-origin
      // before decode; a missing asset degrades that one
      // instrument to the fallback saw with a named warning.
      await loadProjectAssets(this.song);
      await this.audio.loadSong(this.song);
    } catch (audioErr) {
      console.warn('project audio setup failed:', audioErr);
      this.song.loadWarnings.push(
        `audio setup failed: ${audioErr.message}`);
    }
    this.renderAll();
    window.dispatchEvent(new CustomEvent('trackist:song-loaded',
      { detail: { item, permanentId: id, project: true,
        modified: false } }));
    this.renderProjectProposals(id);
    return item;
  }

  // pending proposals for the loaded project: read-only list
  // for everyone, accept/reject only on an oz session (the
  // backend enforces it too — session check here only gates
  // which controls render). accept reloads the accepted grid.
  async renderProjectProposals(id) {
    let panel = document.getElementById('project-proposals');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'project-proposals';
      panel.className = 'project-proposals';
      panel.setAttribute('role', 'status');
      const notice = document.getElementById('song-link-notice');
      if (notice && notice.parentNode) {
        notice.parentNode.insertBefore(panel, notice.nextSibling);
      } else {
        document.body.appendChild(panel);
      }
    }
    panel.textContent = '';
    panel.hidden = true;
    let proposals = [], who = null;
    try {
      const [pr, sr] = await Promise.all([
        fetch(`${PROJECT_API_BASE}/api/projects/` +
          `${encodeURIComponent(id)}/proposals`,
          { credentials: 'include' }),
        fetch(`${PROJECT_API_BASE}/api/session`,
          { credentials: 'include' })]);
      if (pr.ok) proposals = (await pr.json()).proposals || [];
      if (sr.ok) who = (await sr.json()).who;
    } catch (e) { return; }
    const pending = proposals.filter((x) => x.status === 'pending');
    if (!pending.length) return;
    panel.hidden = false;
    const head = document.createElement('div');
    head.className = 'project-proposals-head';
    head.textContent =
      `${pending.length} pending proposal${pending.length > 1 ? 's' : ''}`;
    panel.appendChild(head);
    for (const prop of pending) {
      const row = document.createElement('div');
      row.className = 'project-proposal';
      const text = document.createElement('span');
      text.textContent = `#${prop.id} ${prop.title}` +
        (prop.author ? ` — ${prop.author}` : '') +
        (prop.rationale ? `: ${prop.rationale}` : '');
      row.appendChild(text);
      if (who === 'oz') {
        for (const action of ['accept', 'reject']) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn-mini project-proposal-btn';
          btn.textContent = action;
          btn.addEventListener('click', async () => {
            btn.disabled = true;
            try {
              const post = (body) => fetch(
                `${PROJECT_API_BASE}/api/projects/` +
                `${encodeURIComponent(id)}/proposals/` +
                `${prop.id}/${action}`,
                { method: 'POST', credentials: 'include',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify(body) });
              let resp = await post({});
              if (resp.status === 409 && action === 'accept') {
                // stale base: proposal was written against an
                // older version; accepting overwrites newer
                // work, so name both versions and ask.
                const info = await resp.json().catch(() => ({}));
                const ok = confirm(
                  `proposal #${prop.id} was written against ` +
                  `version ${info.base_version}, but the project ` +
                  `is now at version ${info.current_version}. ` +
                  'accept anyway?');
                if (!ok) { btn.disabled = false; return; }
                resp = await post({ confirm_stale: true });
              }
              if (!resp.ok) throw new Error(`http ${resp.status}`);
              if (action === 'accept') {
                await this.loadProjectById(id);
              } else {
                this.renderProjectProposals(id);
              }
            } catch (e) {
              btn.disabled = false;
              text.textContent += ` (${action} failed: ${e.message})`;
            }
          });
          row.appendChild(btn);
        }
      }
      panel.appendChild(row);
    }
    if (who !== 'oz') {
      const login = document.createElement('a');
      login.href = `${PROJECT_API_BASE}/login`;
      login.target = '_blank';
      login.rel = 'noopener';
      login.textContent = 'log in to accept or reject';
      panel.appendChild(login);
    }
  }

  async loadItemById(id) {
    if (isProjectId(id)) return this.loadProjectById(id);
    if (!this.vfsLibrary) await this.loadVfsTree(false);
    const item = this.findItemById(id);
    if (!item) return null;
    this.selectVfsItem(item);
    const ok = await this.loadSelectedVfsItem();
    return ok ? item : null;
  }

  async loadVfsItem(item) {
    if (!item) return false;
    this.selectVfsItem(item);
    return this.loadSelectedVfsItem();
  }

  async loadVfsTree(forceReload = false) {
    if (!this.dom.vfsTreeContainer) return;
    try {
      if (!this.vfsLibrary || forceReload) {
        this.dom.vfsTreeContainer.innerHTML = '<div class="vfs-loading">Loading library & virtual disk...</div>';
        try {
          // Attempt loading chiptunes.json from root or relative path
          const resp = await fetch('chiptunes.json');
          if (resp.ok) {
            const data = await resp.json();
            this.vfsLibrary = Array.isArray(data) ? data : (data.items || []);
          } else {
            const fallbackResp = await fetch('chiptunes/manifest.json');
            if (fallbackResp.ok) {
              const data = await fallbackResp.json();
              this.vfsLibrary = Array.isArray(data) ? data : (data.items || []);
            }
          }
        } catch (e) {
          console.warn('Could not load chiptune library manifest:', e);
        }
      }

      // User files failing (IndexedDB hiccup) must not wipe the
      // library/demo list — render what we have.
      try {
        this.vfsUserFiles = await vfs.listFiles();
      } catch (e) {
        console.warn('Could not list user files:', e);
        this.vfsUserFiles = this.vfsUserFiles || [];
      }
      this.renderVfsTree();
    } catch (err) {
      console.error('loadVfsTree error:', err);
      if (this.dom.vfsTreeContainer) {
        this.dom.vfsTreeContainer.innerHTML = `<div class="vfs-empty">Error loading files: ${err.message}</div>`;
      }
    }
  }

  renderVfsTree() {
    if (!this.dom.vfsTreeContainer) return;
    const container = this.dom.vfsTreeContainer;
    container.innerHTML = '';

    const filterFmt = this.vfsFilterFmt || 'ALL';
    const query = normalizeLibraryText(this.vfsSearchQuery || '');
    const matchesQuery = (item) => !query ||
      librarySearchTextForItem(item).includes(query);

    const matchesFmt = (item) => {
      if (filterFmt === 'ALL') return true;
      if (filterFmt === 'USER') return item.source === 'user';
      if (filterFmt === 'DEMO') return !!item.demo;
      return (item.format || '').toUpperCase() === filterFmt;
    };

    // User Files section
    const userItems = (this.vfsUserFiles || [])
      .map(f => ({ ...f, source: 'user' }))
      .filter(item => matchesFmt(item) && matchesQuery(item));

    // Library items section: cached items + trigram search index,
    // no per-keystroke full scan / dom rebuild of matched rows.
    const allLib = this.libraryItemsAll();
    const libItems = (filterFmt === 'USER' || filterFmt === 'DEMO')
      ? [] : this.librarySearchMatches(query)
        .filter(item => matchesFmt(item));

    // Demo files: a DEMO collection filter pill alongside
    // ALL/USER/formats (oz, Dec 11), not a tree section — the
    // section duplicated entries that also live in the library.
    // Search still matches by title/artist within DEMO.
    const demoItems = [];
    const deadFeelings = allLib.find(i => i.id === 'xm-138');
    const demoOrder = [];
    if (deadFeelings) demoOrder.push(deadFeelings);
    demoOrder.push({ ...DEMO_XRNS_ITEM });
    DEMO_LIBRARY_IDS.slice(1).forEach(id => {
      const hit = allLib.find(i => i.id === id);
      if (hit) demoOrder.push(hit);
    });
    demoOrder.forEach(item => {
      const demoItem = { ...item, source: 'demo', demo: true };
      if (filterFmt === 'DEMO' && matchesQuery(demoItem)) {
        demoItems.push(demoItem);
      }
    });

    const formatBytes = (bytes) => {
      if (!bytes || bytes <= 0) return '0 B';
      if (bytes < 1024) return bytes + ' B';
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
      return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    };

    // cached/reused row nodes + delegated events (bindEvents):
    // extraordinarily large lists must not rebuild dom per render
    // or per keystroke. collapsed groups keep track nodes out of
    // the document entirely until expanded.
    const createFileNode = (item) => {
      const cacheKey = `${item.source || 'library'}:${item.id || item.path || item.name}:${item.demo ? 'demo' : ''}`;
      let node = this._vfsNodeCache.get(cacheKey);
      if (!node) {
        node = document.createElement('div');
        node.className = 'vfs-tree-item vfs-file-node' + (item.demo ? ' vfs-demo-node' : '');
        if (item.id) node.dataset.vfsId = item.id;
        if (item.demo) node.dataset.demo = '1';
        const icon = document.createElement('span');
        icon.className = 'vfs-icon'; icon.textContent = '🎵';
        const textContainer = document.createElement('div');
        textContainer.className = 'vfs-item-text';
        const label = document.createElement('span');
        label.className = 'vfs-name';
        label.textContent = item.source === 'user' ? item.name : (item.title || item.name);
        textContainer.appendChild(label);
        const subParts = [];
        if (item.game) subParts.push(item.game);
        if (item.artist && !['Unknown', 'User', 'SNES', 'FastTracker II'].includes(item.artist)) subParts.push(item.artist);
        if (item.name && item.name !== item.title) subParts.push(item.name);
        if (subParts.length) {
          const subLabel = document.createElement('span');
          subLabel.className = 'vfs-subname';
          subLabel.textContent = subParts.join(' • ');
          textContainer.appendChild(subLabel);
        }
        node.title = `${item.title || item.name}\nFile: ${item.name}\nArtist: ${item.artist || 'Unknown'}` +
          (item.game ? `\nGame/set: ${item.game}` : '');
        const badge = document.createElement('span');
        const fmt = (item.format || 'bin').toLowerCase();
        badge.className = `vfs-badge vfs-badge-${fmt}`;
        badge.textContent = fmt.toUpperCase();
        const size = document.createElement('span');
        size.className = 'vfs-meta'; size.textContent = formatBytes(item.size);
        node.append(icon, textContainer);
        if (item.demo) {
          const demoBadge = document.createElement('span');
          demoBadge.className = 'vfs-badge vfs-badge-demo';
          demoBadge.textContent = 'DEMO'; node.appendChild(demoBadge);
        }
        node.append(badge, size);
        this._vfsNodeCache.set(cacheKey, node);
      }
      node._vfsItem = item;
      node.classList.toggle('selected', !!(this.selectedVfsItem &&
        this.selectedVfsItem.path === item.path &&
        this.selectedVfsItem.source === item.source));
      node.classList.toggle('current', !!(
        (this.currentLibraryItem && item.id &&
          this.currentLibraryItem.id === item.id) ||
        (item.source === 'rsn' && item.id &&
          this.currentRsnTrackId === item.id) ||
        (item.source === 'gbs' && item.id &&
          this.currentGbsTrackId === item.id)));
      return node;
    };

    // game/set (.rsn) -> tracks; future container file -> subsongs.
    // search auto-expands matched groups; current group was added
    // to expanded set on load. headers never enter queue/urls.
    const createGroupNode = (group) => {
      let entry = this._vfsGroupNodeCache.get(group.key);
      if (!entry) {
        const root = document.createElement('div');
        root.className = 'vfs-library-group';
        const header = document.createElement('div');
        header.className = 'vfs-tree-item vfs-group-header';
        header.dataset.groupKey = group.key;
        header.tabIndex = 0;
        header.setAttribute('role', 'button');
        const toggle = document.createElement('span');
        toggle.className = 'vfs-folder-toggle';
        const icon = document.createElement('span');
        icon.className = 'vfs-icon'; icon.textContent = '🕹️';
        const text = document.createElement('div');
        text.className = 'vfs-item-text';
        const label = document.createElement('span');
        label.className = 'vfs-name vfs-group-label';
        const sub = document.createElement('span');
        sub.className = 'vfs-subname vfs-group-sublabel';
        text.append(label, sub);
        const badge = document.createElement('span');
        badge.className = `vfs-badge vfs-badge-${(group.format || 'bin').toLowerCase()}`;
        badge.textContent = group.format || '';
        const count = document.createElement('span');
        count.className = 'vfs-meta vfs-group-count';
        header.append(toggle, icon, text, badge, count);
        const body = document.createElement('div');
        body.className = 'vfs-group-contents';
        root.append(header, body);
        entry = { root, header, toggle, label, sub, count, body };
        this._vfsGroupNodeCache.set(group.key, entry);
      }
      const expanded = !!query || this.vfsExpandedGroups.has(group.key);
      const hasCurrent = !!(
        (this.currentLibraryItem && group.tracks.some(
          (t) => t.id === this.currentLibraryItem.id)) ||
        (this.currentRsnTrackId && group.tracks.some(
          (t) => t.id === this.currentRsnTrackId)) ||
        (this.currentGbsTrackId && group.tracks.some(
          (t) => t.id === this.currentGbsTrackId)) ||
        (this.currentNsfTrackId && group.tracks.some(
          (t) => t.id === this.currentNsfTrackId)) ||
        (this.currentVgmTrackId && group.tracks.some(
          (t) => t.id === this.currentVgmTrackId)) ||
        (this.currentSidTrackId && group.tracks.some(
          (t) => t.id === this.currentSidTrackId)));
      entry.label.textContent = group.label;
      entry.sub.textContent = group.sublabel || '';
      entry.sub.hidden = !group.sublabel;
      entry.count.textContent = `${group.tracks.length} track${group.tracks.length === 1 ? '' : 's'}`;
      entry.toggle.textContent = expanded ? '▼' : '▶';
      entry.header.setAttribute('aria-expanded', String(expanded));
      entry.header.classList.toggle('current', hasCurrent);
      entry.header.title = `${group.label} — ${group.tracks.length} track(s)`;
      entry.body.replaceChildren(...(expanded
        ? group.tracks.map((item) => createFileNode(item)) : []));
      entry.body.hidden = !expanded;
      return entry.root;
    };
    const appendGrouped = (parent, items) => {
      const frag = document.createDocumentFragment();
      for (const group of groupLibraryTracks(items)) frag.appendChild(createGroupNode(group));
      parent.appendChild(frag);
    };
    const isGroupedFormat = (item) =>
      ['SPC', 'NSF', 'GBS', 'VGM', 'SID', 'AY', 'SAP', 'KSS', 'HES'].includes((item.format || '').toUpperCase()) ||
      !!(item.containerId || item.setId);

    // 0. DEMO filter: exactly the approved demos, flat list,
    // badge retained, one tap loads. no tree section, so no
    // duplication with the library entries underneath ALL.
    if (filterFmt === 'DEMO') {
      if (demoItems.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'vfs-empty';
        empty.textContent = query ? 'No matching demo files' : 'No demo files';
        container.appendChild(empty);
      } else {
        demoItems.forEach(item => container.appendChild(createFileNode(item)));
      }
    }

    // 1. User Files Folder (unless format filter hides it)
    if (filterFmt === 'ALL' || filterFmt === 'USER') {
      const userFolder = document.createElement('div');
      userFolder.className = 'vfs-tree-group';

      const header = document.createElement('div');
      header.className = 'vfs-tree-item vfs-folder-header';
      const isCollapsed = this.vfsCollapsedFolders.has('user_root');
      if (isCollapsed) header.classList.add('collapsed');

      header.innerHTML = `
        <span class="vfs-folder-toggle">${isCollapsed ? '▶' : '▼'}</span>
        <span class="vfs-icon">📁</span>
        <span class="vfs-name">User Files (IndexedDB)</span>
        <span class="vfs-meta">${userItems.length}</span>
      `;

      header.addEventListener('click', () => {
        if (this.vfsCollapsedFolders.has('user_root')) {
          this.vfsCollapsedFolders.delete('user_root');
        } else {
          this.vfsCollapsedFolders.add('user_root');
        }
        this.renderVfsTree();
      });

      userFolder.appendChild(header);

      if (!isCollapsed) {
        const body = document.createElement('div');
        body.className = 'vfs-folder-contents';
        if (userItems.length === 0) {
          const empty = document.createElement('div');
          empty.className = 'vfs-empty';
          empty.textContent = query ? 'No matching user files' : 'No saved files yet. Click SAVE TO USER FILES to store songs here.';
          body.appendChild(empty);
        } else {
          userItems.forEach(item => body.appendChild(createFileNode(item)));
        }
        userFolder.appendChild(body);
      }

      container.appendChild(userFolder);
    }

    // 1b. user .rsn sets (memory only, oz dec 21): set ->
    // tracks through the same grouped hierarchy; search
    // narrows tracks and auto-expands matched sets.
    if ((this.rsnSets || []).length &&
        ['ALL', 'USER', 'SPC'].includes(filterFmt)) {
      const rsnFolder = document.createElement('div');
      rsnFolder.className = 'vfs-tree-group vfs-rsn-group';
      const rsnHeader = document.createElement('div');
      rsnHeader.className = 'vfs-tree-item vfs-folder-header';
      const rsnCount = this.rsnSets.reduce(
        (a, rs) => a + rs.tracks.length, 0);
      rsnHeader.innerHTML =
        '<span class="vfs-folder-toggle">▼</span>' +
        '<span class="vfs-icon">🕹️</span>' +
        '<span class="vfs-name">your .rsn sets (memory only)</span>' +
        `<span class="vfs-meta">${rsnCount}</span>`;
      rsnFolder.appendChild(rsnHeader);
      const rsnBody = document.createElement('div');
      rsnBody.className = 'vfs-folder-contents';
      const rsnTracks = this.rsnSets.flatMap((rs) => rs.tracks)
        .filter(matchesQuery);
      if (rsnTracks.length) appendGrouped(rsnBody, rsnTracks);
      else {
        const empty = document.createElement('div');
        empty.className = 'vfs-empty';
        empty.textContent = 'no matching .rsn tracks';
        rsnBody.appendChild(empty);
      }
      for (const rs of this.rsnSets) {
        if (rs.skipped && rs.skipped.length) {
          const note = document.createElement('div');
          note.className = 'vfs-empty vfs-rsn-note';
          note.textContent =
            `skipped in ${rs.fileName}: ${rs.skipped.join(', ')}`;
          rsnBody.appendChild(note);
        }
      }
      rsnFolder.appendChild(rsnBody);
      container.appendChild(rsnFolder);
    }

    // 1c. user .gbs sets (memory only, oz dec 21): file ->
    // subsongs through the same grouped hierarchy.
    if ((this.gbsSets || []).length &&
        ['ALL', 'USER', 'GBS'].includes(filterFmt)) {
      const gbsFolder = document.createElement('div');
      gbsFolder.className = 'vfs-tree-group vfs-gbs-group';
      const gbsHeader = document.createElement('div');
      gbsHeader.className = 'vfs-tree-item vfs-folder-header';
      const gbsCount = this.gbsSets.reduce(
        (a, gs) => a + gs.tracks.length, 0);
      gbsHeader.innerHTML =
        '<span class="vfs-folder-toggle">▼</span>' +
        '<span class="vfs-icon">🕹️</span>' +
        '<span class="vfs-name">your .gbs sets (memory only)</span>' +
        `<span class="vfs-meta">${gbsCount}</span>`;
      gbsFolder.appendChild(gbsHeader);
      const gbsBody = document.createElement('div');
      gbsBody.className = 'vfs-folder-contents';
      const gbsTracks = this.gbsSets.flatMap((gs) => gs.tracks)
        .filter(matchesQuery);
      if (gbsTracks.length) appendGrouped(gbsBody, gbsTracks);
      else {
        const empty = document.createElement('div');
        empty.className = 'vfs-empty';
        empty.textContent = 'no matching .gbs subsongs';
        gbsBody.appendChild(empty);
      }
      gbsFolder.appendChild(gbsBody);
      container.appendChild(gbsFolder);
    }

    // 1d. user .nsf sets (memory only, oz dec 21): file ->
    // subsongs through the same grouped hierarchy.
    if ((this.nsfSets || []).length &&
        ['ALL', 'USER', 'NSF'].includes(filterFmt)) {
      const nsfFolder = document.createElement('div');
      nsfFolder.className = 'vfs-tree-group vfs-nsf-group';
      const nsfHeader = document.createElement('div');
      nsfHeader.className = 'vfs-tree-item vfs-folder-header';
      const nsfCount = this.nsfSets.reduce(
        (a, gs) => a + gs.tracks.length, 0);
      nsfHeader.innerHTML =
        '<span class="vfs-folder-toggle">▼</span>' +
        '<span class="vfs-icon">🕹️</span>' +
        '<span class="vfs-name">your .nsf sets (memory only)</span>' +
        `<span class="vfs-meta">${nsfCount}</span>`;
      nsfFolder.appendChild(nsfHeader);
      const nsfBody = document.createElement('div');
      nsfBody.className = 'vfs-folder-contents';
      const nsfTracks = this.nsfSets.flatMap((gs) => gs.tracks)
        .filter(matchesQuery);
      if (nsfTracks.length) appendGrouped(nsfBody, nsfTracks);
      else {
        const empty = document.createElement('div');
        empty.className = 'vfs-empty';
        empty.textContent = 'no matching .nsf subsongs';
        nsfBody.appendChild(empty);
      }
      nsfFolder.appendChild(nsfBody);
      container.appendChild(nsfFolder);
    }


    // 1e. user .vgm/.vgz files (memory only, oz dec 23): one
    // track per file through the same grouped hierarchy.
    if ((this.vgmSets || []).length &&
        ['ALL', 'USER', 'VGM'].includes(filterFmt)) {
      const vgmFolder = document.createElement('div');
      vgmFolder.className = 'vfs-tree-group vfs-vgm-group';
      const vgmHeader = document.createElement('div');
      vgmHeader.className = 'vfs-tree-item vfs-folder-header';
      const vgmCount = this.vgmSets.reduce(
        (a, gs) => a + gs.tracks.length, 0);
      vgmHeader.innerHTML =
        '<span class="vfs-folder-toggle">▼</span>' +
        '<span class="vfs-icon">🕹️</span>' +
        '<span class="vfs-name">your .vgm files (memory only)</span>' +
        `<span class="vfs-meta">${vgmCount}</span>`;
      vgmFolder.appendChild(vgmHeader);
      const vgmBody = document.createElement('div');
      vgmBody.className = 'vfs-folder-contents';
      const vgmTracks = this.vgmSets.flatMap((gs) => gs.tracks)
        .filter(matchesQuery);
      if (vgmTracks.length) appendGrouped(vgmBody, vgmTracks);
      else {
        const empty = document.createElement('div');
        empty.className = 'vfs-empty';
        empty.textContent = 'no matching .vgm tracks';
        vgmBody.appendChild(empty);
      }
      vgmFolder.appendChild(vgmBody);
      container.appendChild(vgmFolder);
    }

    // 1f. user .sid/.vgz files (memory only, oz dec 23): one
    // track per file through the same grouped hierarchy.
    if ((this.sidSets || []).length &&
        ['ALL', 'USER', 'SID'].includes(filterFmt)) {
      const sidFolder = document.createElement('div');
      sidFolder.className = 'vfs-tree-group vfs-sid-group';
      const sidHeader = document.createElement('div');
      sidHeader.className = 'vfs-tree-item vfs-folder-header';
      const sidCount = this.sidSets.reduce(
        (a, gs) => a + gs.tracks.length, 0);
      sidHeader.innerHTML =
        '<span class="vfs-folder-toggle">▼</span>' +
        '<span class="vfs-icon">🕹️</span>' +
        '<span class="vfs-name">your .sid sets (memory only)</span>' +
        `<span class="vfs-meta">${sidCount}</span>`;
      sidFolder.appendChild(sidHeader);
      const sidBody = document.createElement('div');
      sidBody.className = 'vfs-folder-contents';
      const sidTracks = this.sidSets.flatMap((gs) => gs.tracks)
        .filter(matchesQuery);
      if (sidTracks.length) appendGrouped(sidBody, sidTracks);
      else {
        const empty = document.createElement('div');
        empty.className = 'vfs-empty';
        empty.textContent = 'no matching .sid subsongs';
        sidBody.appendChild(empty);
      }
      sidFolder.appendChild(sidBody);
      container.appendChild(sidFolder);
    }

    // 2. Library Folder (not under USER/DEMO collection filters)
    if (filterFmt !== 'USER' && filterFmt !== 'DEMO') {
      const libFolder = document.createElement('div');
      libFolder.className = 'vfs-tree-group';

      const header = document.createElement('div');
      header.className = 'vfs-tree-item vfs-folder-header';
      const isLibCollapsed = this.vfsCollapsedFolders.has('lib_root');
      if (isLibCollapsed) header.classList.add('collapsed');

      header.innerHTML = `
        <span class="vfs-folder-toggle">${isLibCollapsed ? '▶' : '▼'}</span>
        <span class="vfs-icon">📚</span>
        <span class="vfs-name">Chiptune Library</span>
        <span class="vfs-badge vfs-badge-ro">READ-ONLY</span>
        <span class="vfs-meta">${libItems.length}</span>
      `;

      header.addEventListener('click', () => {
        if (this.vfsCollapsedFolders.has('lib_root')) {
          this.vfsCollapsedFolders.delete('lib_root');
        } else {
          this.vfsCollapsedFolders.add('lib_root');
        }
        this.renderVfsTree();
      });

      libFolder.appendChild(header);

      if (!isLibCollapsed) {
        const body = document.createElement('div');
        body.className = 'vfs-folder-contents';

        if (libItems.length === 0) {
          const empty = document.createElement('div');
          empty.className = 'vfs-empty';
          empty.textContent = query ? 'No matching chiptunes in library' : 'No library files available';
          body.appendChild(empty);
        } else if (query || filterFmt !== 'ALL') {
          // grouped formats stay set->tracks (search auto-expands);
          // module formats keep flat track rows.
          const grouped = libItems.filter(isGroupedFormat);
          const flat = libItems.filter((item) => !isGroupedFormat(item));
          const frag = document.createDocumentFragment();
          flat.forEach(item => frag.appendChild(createFileNode(item)));
          body.appendChild(frag);
          if (grouped.length) appendGrouped(body, grouped);
        } else {
          // Group by format subfolders
          const formats = ['MOD', 'XM', 'S3M', 'IT', 'SPC', 'GBS', 'NSF', 'VGM', 'SID'];
          formats.forEach(f => {
            const fItems = libItems.filter(item => (item.format || '').toUpperCase() === f);
            if (fItems.length === 0) return;

            const subGroup = document.createElement('div');
            subGroup.className = 'vfs-tree-subgroup';

            const subKey = `lib_${f}`;
            const isSubCollapsed = this.vfsCollapsedFolders.has(subKey);

            const subHeader = document.createElement('div');
            subHeader.className = 'vfs-tree-item vfs-subfolder-header';
            if (isSubCollapsed) subHeader.classList.add('collapsed');

            subHeader.innerHTML = `
              <span class="vfs-folder-toggle">${isSubCollapsed ? '▶' : '▼'}</span>
              <span class="vfs-icon">📂</span>
              <span class="vfs-name">${f} Collection</span>
              <span class="vfs-badge vfs-badge-${f.toLowerCase()}">${f}</span>
              <span class="vfs-meta">${fItems.length}</span>
            `;

            subHeader.addEventListener('click', (e) => {
              e.stopPropagation();
              if (this.vfsCollapsedFolders.has(subKey)) {
                this.vfsCollapsedFolders.delete(subKey);
              } else {
                this.vfsCollapsedFolders.add(subKey);
              }
              this.renderVfsTree();
            });

            subGroup.appendChild(subHeader);

            if (!isSubCollapsed) {
              const subBody = document.createElement('div');
              subBody.className = 'vfs-subfolder-contents';
              if (fItems.some(isGroupedFormat)) appendGrouped(subBody, fItems);
              else {
                const frag = document.createDocumentFragment();
                fItems.forEach(item => frag.appendChild(createFileNode(item)));
                subBody.appendChild(frag);
              }
              subGroup.appendChild(subBody);
            }

            body.appendChild(subGroup);
          });
        }

        libFolder.appendChild(body);
      }

      container.appendChild(libFolder);
    }
    if (this._vfsRevealCurrent && this.currentLibraryItem) {
      const node = container.querySelector(
        `.vfs-file-node[data-vfs-id="${this.currentLibraryItem.id}"]`);
      if (node) {
        node.scrollIntoView({ block: 'nearest' });
        this._vfsRevealCurrent = false;
      }
    }
  }

  selectVfsItem(item, element) {
    this.selectedVfsItem = item;

    if (this._vfsSelectedNode) this._vfsSelectedNode.classList.remove('selected');
    this._vfsSelectedNode = element || null;
    if (element) element.classList.add('selected');

    // Populate Details Card
    if (this.dom.vfsDetailsCard) {
      this.dom.vfsDetailsCard.style.display = 'flex';
      if (this.dom.vfsDetailTitle) {
        this.dom.vfsDetailTitle.textContent = item.source === 'user' ? item.name : (item.title || item.name);
      }
      if (this.dom.vfsDetailFmt) {
        const fmt = (item.format || '').toUpperCase();
        this.dom.vfsDetailFmt.textContent = `[${fmt}]`;
      }
      if (this.dom.vfsDetailFilename) {
        this.dom.vfsDetailFilename.textContent = item.name || '';
      }
      if (this.dom.vfsDetailArtist) {
        this.dom.vfsDetailArtist.textContent = item.artist || (item.source === 'user' ? 'User' : 'Unknown');
      }
      if (this.dom.vfsRowGame && this.dom.vfsDetailGame) {
        if (item.game) {
          this.dom.vfsRowGame.style.display = 'flex';
          this.dom.vfsDetailGame.textContent = item.game;
        } else {
          this.dom.vfsRowGame.style.display = 'none';
        }
      }
      if (this.dom.vfsDetailStats) {
        const specs = [];
        if (item.channels) specs.push(`${item.channels} Channels`);
        if (item.patterns) specs.push(`${item.patterns} Patterns`);
        if (item.instruments) specs.push(`${item.instruments} Instruments`);
        this.dom.vfsDetailStats.textContent = specs.length > 0 ? specs.join(' • ') : 'Standard Tracker';
      }
      if (this.dom.vfsDetailStorage) {
        const formatBytes = (bytes) => {
          if (!bytes || bytes <= 0) return '0 B';
          if (bytes < 1024) return bytes + ' B';
          if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
          return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
        };
        const srcTag = item.source === 'rsn'
          ? '.rsn set (memory only)'
          : item.source === 'gbs'
          ? '.gbs set (memory only)'
          : item.source === 'nsf'
          ? '.nsf set (memory only)'
          : item.source === 'vgm'
          ? '.vgm file (memory only)'
          : item.source === 'sid'
          ? '.sid set (memory only)'
          : item.source === 'user' ? 'User Files (IndexedDB)'
          : (item.demo ? 'Demo' : 'Chiptune Library');
        this.dom.vfsDetailStorage.textContent = `${formatBytes(item.size)} • ${srcTag}`;
      }
      if (this.dom.vfsDetailMsgBox && this.dom.vfsDetailMessage) {
        if (item.message && item.message.trim()) {
          this.dom.vfsDetailMsgBox.style.display = 'block';
          this.dom.vfsDetailMessage.textContent = item.message.trim();
        } else {
          this.dom.vfsDetailMsgBox.style.display = 'none';
        }
      }

      // Rename & Delete only available for User files
      if (this.dom.btnVfsRename) {
        this.dom.btnVfsRename.style.display = item.source === 'user' ? 'inline-block' : 'none';
      }
      if (this.dom.btnVfsDelete) {
        this.dom.btnVfsDelete.style.display = item.source === 'user' ? 'inline-block' : 'none';
      }
    }
  }

  async loadSelectedVfsItem() {
    const item = this.selectedVfsItem;
    if (!item) return false;

    if (this.dom.btnVfsLoad) {
      this.dom.btnVfsLoad.textContent = '⏳ LOADING...';
      this.dom.btnVfsLoad.disabled = true;
    }

    try {
      let uint8Data = null;
      if (item.source === 'rsn' || item.source === 'gbs' || item.source === 'nsf' || item.source === 'vgm' || item.source === 'sid') {
        uint8Data = item.bytes;
      } else if (item.source === 'user') {
        const record = await vfs.readFile(item.path);
        if (!record || !record.bytes) {
          throw new Error('Could not read user file from IndexedDB');
        }
        uint8Data = record.bytes;
      } else {
        // Library file
        const itemSub = item.subpath || item.name;
        const fetchUrl = item.url || (item.path ? (item.path.startsWith('/') ? item.path.slice(1) : item.path) : ('chiptunes/' + itemSub));
        const resp = await fetch(fetchUrl);
        if (!resp.ok) {
          throw new Error(`Failed to fetch ${fetchUrl}: ${resp.statusText}`);
        }
        const buf = await resp.arrayBuffer();
        uint8Data = new Uint8Array(buf);
      }

      // permanent identity only for library/demo items; user
      // files are device-local and get no shareable URL. Set it
      // BEFORE loadXrnsData: loading autosaves, and that write
      // must carry the id (it previously saved identity-less,
      // then the id was set in memory only and lost on reopen).
      const prevItem = this.currentLibraryItem;
      const prevModified = this.currentLibraryModified;
      this.setCurrentLibraryItem(item);
      const ok = await this.loadXrnsData(uint8Data, item.name,
        item.source === 'rsn' ? { rsnItem: item }
          : item.source === 'gbs' ? { gbsItem: item }
          : item.source === 'nsf' ? { nsfItem: item }
          : item.source === 'vgm' ? { vgmItem: item }
          : item.source === 'sid' ? { sidItem: item } : {});
      if (ok) {
        window.dispatchEvent(new CustomEvent('trackist:song-loaded',
          { detail: { item,
            permanentId: this.currentLibraryItem?.id || null,
            modified: this.currentLibraryModified } }));
      } else {
        this.setCurrentLibraryItem(prevItem, prevModified);
      }
      return !!ok;
    } catch (err) {
      alert(formatLoadError(err, this.selectedVfsItem?.name || 'module'));
      console.error('loadSelectedVfsItem error:', err);
      return false;
    } finally {
      if (this.dom.btnVfsLoad) {
        this.dom.btnVfsLoad.textContent = '▶ OPEN MODULE';
        this.dom.btnVfsLoad.disabled = false;
      }
    }
  }

  async copySelectedVfsToUser() {
    const item = this.selectedVfsItem;
    if (!item) return;

    try {
      let uint8Data = null;
      if (item.source === 'rsn' || item.source === 'gbs' || item.source === 'nsf' || item.source === 'vgm' || item.source === 'sid') {
        uint8Data = item.bytes;
      } else if (item.source === 'user') {
        const record = await vfs.readFile(item.path);
        if (record && record.bytes) uint8Data = record.bytes;
      } else {
        const itemSub = item.subpath || item.name;
        const fetchUrl = item.url || (item.path ? (item.path.startsWith('/') ? item.path.slice(1) : item.path) : ('chiptunes/' + itemSub));
        const resp = await fetch(fetchUrl);
        if (resp.ok) {
          const buf = await resp.arrayBuffer();
          uint8Data = new Uint8Array(buf);
        }
      }

      if (!uint8Data) {
        alert('Could not retrieve file data to copy.');
        return;
      }

      let targetName = item.name;
      let targetPath = `/User Files/${targetName}`;
      if (await vfs.fileExists(targetPath)) {
        const parts = targetName.split('.');
        const ext = parts.pop();
        const base = parts.join('.');
        targetName = `${base} (Copy).${ext}`;
        targetPath = `/User Files/${targetName}`;
      }

      await vfs.saveFile(targetPath, uint8Data, {
        title: item.title || item.name,
        artist: item.artist || 'User'
      });

      await this.loadVfsTree(false);
      const userItem = this.vfsUserFiles.find(f => f.path === targetPath);
      if (userItem) {
        this.selectVfsItem({ ...userItem, source: 'user' });
      }
    } catch (err) {
      alert(`Error copying file to User Files: ${err.message}`);
    }
  }

  async exportSelectedVfsToDisk() {
    const item = this.selectedVfsItem;
    if (!item) return;

    try {
      let uint8Data = null;
      if (item.source === 'rsn' || item.source === 'gbs' || item.source === 'nsf' || item.source === 'vgm' || item.source === 'sid') {
        uint8Data = item.bytes;
      } else if (item.source === 'user') {
        const record = await vfs.readFile(item.path);
        if (record && record.bytes) uint8Data = record.bytes;
      } else {
        const itemSub = item.subpath || item.name;
        const fetchUrl = item.url || (item.path ? (item.path.startsWith('/') ? item.path.slice(1) : item.path) : ('chiptunes/' + itemSub));
        const resp = await fetch(fetchUrl);
        if (resp.ok) {
          const buf = await resp.arrayBuffer();
          uint8Data = new Uint8Array(buf);
        }
      }

      if (!uint8Data) {
        alert('Could not retrieve file data for export.');
        return;
      }

      const blob = new Blob([uint8Data], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      alert(`Export error: ${err.message}`);
    }
  }

  async saveCurrentToVfs() {
    if (!this.song) {
      alert('No song loaded to save.');
      return;
    }

    const defaultName = (this.song.global && this.song.global.songName) ? this.song.global.songName.trim() : 'MySong';
    const songName = prompt('Enter filename to save into User Files (IndexedDB):', defaultName);
    if (!songName || !songName.trim()) return;

    const cleanName = songName.trim().replace(/[\\/:*?"<>|]/g, '_');
    const fileName = cleanName.endsWith('.xrns') ? cleanName : `${cleanName}.xrns`;
    const targetPath = `/User Files/${fileName}`;

    try {
      if (await vfs.fileExists(targetPath)) {
        if (!confirm(`File "${fileName}" already exists in User Files. Overwrite?`)) {
          return;
        }
      }

      const xrnsBytes = await writeXrns(this.song);
      await vfs.saveFile(targetPath, xrnsBytes, {
        title: this.song.global ? this.song.global.songName : cleanName,
        artist: this.song.global ? this.song.global.artist : 'User'
      });

      await this.loadVfsTree(false);
      const userItem = this.vfsUserFiles.find(f => f.path === targetPath);
      if (userItem) {
        this.selectVfsItem({ ...userItem, source: 'user' });
      }
    } catch (err) {
      alert(`Error saving to User Files: ${err.message}`);
    }
  }

  async renameSelectedVfsItem() {
    const item = this.selectedVfsItem;
    if (!item || item.source !== 'user') return;

    const newName = prompt('Enter new filename:', item.name);
    if (!newName || !newName.trim() || newName.trim() === item.name) return;

    const cleanNewName = newName.trim().replace(/[\\/:*?"<>|]/g, '_');
    const newPath = `/User Files/${cleanNewName}`;

    try {
      if (await vfs.fileExists(newPath)) {
        alert(`A file named "${cleanNewName}" already exists.`);
        return;
      }

      await vfs.renameFile(item.path, newPath);
      await this.loadVfsTree(false);
      const updated = this.vfsUserFiles.find(f => f.path === newPath);
      if (updated) {
        this.selectVfsItem({ ...updated, source: 'user' });
      }
    } catch (err) {
      alert(`Rename error: ${err.message}`);
    }
  }

  async deleteSelectedVfsItem() {
    const item = this.selectedVfsItem;
    if (!item || item.source !== 'user') return;

    if (!confirm(`Are you sure you want to delete "${item.name}" from User Files?`)) {
      return;
    }

    try {
      await vfs.deleteFile(item.path);
      this.selectedVfsItem = null;
      if (this.dom.vfsDetailsCard) {
        this.dom.vfsDetailsCard.style.display = 'none';
      }
      await this.loadVfsTree(false);
    } catch (err) {
      alert(`Delete error: ${err.message}`);
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.trackerApp = new WebTrackerApp();
});
