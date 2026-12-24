// Web Audio Engine & Scheduler for Renoise Web Tracker
//
// background playback (oz, Dec 11 2026): a bare AudioContext is
// suspended by iOS Safari (and starved on Android) when the tab
// backgrounds or the screen locks, so on those platforms the
// master chain routes through ctx.createMediaStreamDestination()
// into a hidden <audio playsinline> element — the OS treats that
// as media playback, keeps the audio session alive, and shows
// lock-screen controls via navigator.mediaSession. desktop keeps
// the direct destination route: background tabs there already
// keep WebAudio running, and the stream hop would only add
// latency to audition/editing. override either way with
// localStorage trackistBgRoute = 'stream' | 'direct' (read at
// init; also how the headless tests force the stream route).
// routing is single-path always: analyser -> mediaDest XOR
// analyser -> ctx.destination, never both (no double audio).
// the scheduler is the other half: background timers throttle
// to ~1s (or worse), so when the document hides, schedule-ahead
// grows from 0.2s to 2.5s and a scheduling pass runs at once.

import { stringToMidiNote } from './model.js';
import { decodeSampleToBuffer } from './interop/wav-helper.js';
import {
  isSynthInstrument, createSynthVoice, decodeParamCommand,
  isParamCommand, paramById, denormalizeValue,
} from './synth.js';
import { isMetaInstrument, resolveMetaNote } from './meta.js';
import { parentIndex, trackAudible } from './tracks.js';

// Arpeggio semitone for tick t of a row. FT2 (XM) reads its arp
// LUT back-to-front (countdown), so the second parameter sounds
// first: at speed 3 the order is 0, +y, +x — composers wrote
// against that. libxmp ft2_arpeggio: i = speed - (frame % speed),
// val[i % 3], i==16 -> base, i>16 -> +y. other formats: 0,+x,+y.
export function arpSemitone(arpFx, t, ticksPerLine, sourceFormat) {
  if (sourceFormat === 'xm') {
    const i = ticksPerLine - (t % ticksPerLine);
    if (i === 16) return 0;
    if (i > 16) return arpFx.y;
    const idx = i % 3;
    return idx === 0 ? 0 : (idx === 1 ? arpFx.x : arpFx.y);
  }
  const mod = t % 3;
  return mod === 0 ? 0 : (mod === 1 ? arpFx.x : arpFx.y);
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.masterAnalyser = null; // player-mode visualizer tap
    // background-playback output routing (see header comment)
    this.mediaDest = null;
    this.mediaElement = null;
    this.outputRoute = null; // 'stream' | 'direct'
    this._mediaPlayWanted = false; // element should be sounding
    this._mediaSelfPause = false; // our pause() event is queued
    this._mediaSessionReady = false;
    this._lastPositionStateAt = 0;
    this.trackNodes = [];
    // player-mode channel mute/solo: session-only listening state,
    // never written into the song/autosave. reset on song load,
    // persists across mode toggle within the session.
    this.mutedTracks = new Set();
    this.soloTracks = new Set();
    this.sendNodes = [];
    this.isPlaying = false;
    this.song = null;

    // Transport state
    this.currentSeqIndex = 0;
    this.currentLineIndex = 0;
    this.nextNoteTime = 0;
    this.timerId = null;
    this.lookahead = 25.0; // ms
    this.scheduleAheadTime = 0.2; // seconds (dec 21: 0.1 starved on pattern-change render)
    // adaptive headroom (oz dec 24: sound mostly smooth,
    // sometimes lags while ffmpeg renders on the same
    // machine): a main-thread stall longer than the 0.2s
    // ahead starves the scheduler and the grid resyncs with
    // an audible gap. after an observed stall/near-starve
    // the ahead grows (cap +0.4s) and decays back over ~5s,
    // so a busy machine rides out the next stall; a quiet
    // machine never pays the edit-latency cost of a longer
    // permanent ahead.
    this._aheadBoost = 0;

    // Callbacks
    this.onPositionChange = null;
    this.onStateChange = null;

    // Active voices for note off / cut
    this.activeVoices = new Map(); // trackIndex -> array of active source nodes
    this.lastTrackInstrument = new Map(); // trackIndex -> last played instrument index

    // Loop modes: 'song' | 'pattern' | 'range'
    this.loopMode = 'song';
    // song-end behaviour (player shuffle/repeat, oz Dec 11):
    // 'loop' wraps the sequence (tracker LOOP: SONG, repeat-one);
    // 'stop' ends at the sequence end and fires onSongEnd once,
    // timed to when the last scheduled line finishes sounding.
    this.songEndMode = 'loop';
    this.onSongEnd = null;
    this._songEnded = false;
    this._songEndTimer = null;
    // player queue hooks for lock-screen next/previous; when set
    // (player mode) they win over sequence jumps.
    this.onNextTrack = null;
    this.onPreviousTrack = null;
    this.loopRange = { start: 0, end: 0 };

    // Pattern loop (0E6x / ZL) & Pattern delay (0EEx / ZE) states
    this.trackLoopStart = new Map();
    this.trackLoopCount = new Map();
    this.patternDelayRemaining = 0;
    this.lastTonePortaSpeed = new Map();
    this.lastVolSlide = new Map();
    this.lastVibrato = new Map(); // track -> {x speed, y depth}
    // live synth per-instrument parameter runtime state:
    // instIdx -> {paramId: value}. performance state only —
    // playback never mutates song data; reset on stop/load.
    this.synthRuntime = new Map();
    this.maxSynthVoices = 32; // oldest-first stealing past cap
  }

  // ringing synth voices, optionally filtered by track/instrument
  synthVoices(trackIndex = null, instIdx = null) {
    const out = [];
    for (const [tIdx, voices] of this.activeVoices.entries()) {
      if (trackIndex !== null && tIdx !== trackIndex) continue;
      for (const v of voices) {
        if (!v.isSynth || v.isStopped) continue;
        if (instIdx !== null && v.instIdx !== instIdx) continue;
        out.push(v);
      }
    }
    return out;
  }

  // P/Q parameter commands on one line. scope voice: the voice
  // started on this line, else ringing voices of the instrument
  // on this track. scope instrument: every ringing voice of the
  // instrument + runtime state for next notes.
  applyParamCommands(tIdx, effects, time, secondsPerLine, ticksPerLine, newVoices, lineInstIdx) {
    const paramFx = effects.filter((f) => isParamCommand(f.num));
    if (!paramFx.length || !this.song) return;
    let instIdx = (lineInstIdx !== undefined && lineInstIdx !== null)
      ? lineInstIdx
      : (newVoices.length ? newVoices[0].instIdx
        : this.lastTrackInstrument.get(tIdx));
    if (instIdx === undefined || instIdx === null) return;
    const inst = this.song.instruments[instIdx];
    const isMeta = isMetaInstrument(inst);
    if (!isMeta && !isSynthInstrument(inst)) return;
    const engine = isMeta ? 'meta' : inst.synth.engine;
    const paramOrder = isMeta ? inst.meta.paramOrder
      : inst.synth.paramOrder;
    for (const fx of paramFx) {
      const cmd = decodeParamCommand(fx.num, fx.valStr, paramOrder, engine);
      if (!cmd) continue;
      const def = paramById(cmd.paramId, engine);
      const slideSeconds = cmd.slide ? secondsPerLine : 0;
      let targets;
      if (def.scope === 'instrument' || isMeta) {
        // meta params and per-instrument params live in runtime
        // state for the next notes; ringing synth voices of the
        // instrument follow too (meta children are other
        // instruments — their voices are not retargeted).
        targets = isMeta ? [] : this.synthVoices(null, instIdx);
        const rt = this.synthRuntime.get(instIdx) || {};
        rt[cmd.paramId] = denormalizeValue(def, cmd.normalized);
        this.synthRuntime.set(instIdx, rt);
      } else {
        targets = newVoices.length
          ? newVoices.filter((v) => v.instIdx === instIdx)
          : this.synthVoices(tIdx, instIdx).filter((v) => !v.released);
      }
      for (const v of targets) {
        v.applyParam(cmd.paramId, cmd.normalized, time, slideSeconds, ticksPerLine);
      }
    }
  }

  // choke groups (meta kit): a pad hit stops ringing voices in
  // its group — closed hat chokes open hat — across tracks,
  // since the kit lane is one instrument wherever it plays.
  chokeVoices(chokeKey, time) {
    if (!chokeKey) return;
    for (const voices of this.activeVoices.values()) {
      for (const v of voices) {
        if (v.chokeKey !== chokeKey || v.isStopped) continue;
        v.isStopped = true;
        try {
          if (v.cut) v.cut(time);
          else {
            v.gain.gain.cancelScheduledValues(time);
            v.gain.gain.setTargetAtTime(0.0001, time, 0.003);
            v.src.stop(time + 0.02);
          }
        } catch (e) {}
      }
    }
  }

  stealSynthVoicesIfNeeded(time) {
    const voices = this.synthVoices()
      .sort((a, b) => a.startedAt - b.startedAt);
    while (voices.length >= this.maxSynthVoices) {
      voices.shift().cut(time);
    }
  }

  // stream route on platforms that suspend bare WebAudio in the
  // background (iOS incl. iPadOS-as-Mac, Android); direct on
  // desktop. localStorage override wins either way.
  wantsStreamRoute() {
    try {
      const forced = window.localStorage &&
        window.localStorage.getItem('trackistBgRoute');
      if (forced === 'stream') return true;
      if (forced === 'direct') return false;
    } catch (e) {}
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
    if (/iPhone|iPad|iPod|Android/i.test(ua)) return true;
    // iPadOS 13+ reports as Macintosh but has touch points
    if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return true;
    return false;
  }

  // single audible path: tail of master chain -> mediaDest (stream
  // route) XOR -> ctx.destination (direct). called once at init,
  // and again only if the stream route fails hard (fallback).
  connectOutput(route) {
    const tail = this.masterAnalyser || this.masterGain;
    if (!tail || !this.ctx) return;
    try { tail.disconnect(); } catch (e) {}
    if (route === 'stream' && this.mediaDest) {
      tail.connect(this.mediaDest);
      this.outputRoute = 'stream';
    } else {
      tail.connect(this.ctx.destination);
      this.outputRoute = 'direct';
    }
  }

  setupMediaElement() {
    if (this.mediaElement || !this.ctx.createMediaStreamDestination) return false;
    try {
      this.mediaDest = this.ctx.createMediaStreamDestination();
      const el = document.createElement('audio');
      el.id = 'bg-audio-output';
      el.setAttribute('playsinline', '');
      el.setAttribute('aria-hidden', 'true');
      el.preload = 'auto';
      el.style.display = 'none';
      el.srcObject = this.mediaDest.stream;
      // interruption / lock-screen pause: the element pausing
      // while transport thinks it is playing means the OS took
      // audio away — sync transport to paused. our own pause()
      // clears _mediaPlayWanted first, so it does not re-enter.
      // el.paused check: a pause event queued by a track switch
      // (stop() pausing the element, next track restarting it
      // before the event fires) is stale — element is playing
      // again, and honouring it silenced the new track while
      // transport claimed playing (oz dec 21 gbs next).
      el.addEventListener('pause', () => {
        if (this._mediaSelfPause) {
          this._mediaSelfPause = false;
        } else if (el.paused && this._mediaPlayWanted &&
            this.isPlaying) {
          this.pause();
        }
        this.syncMediaSessionState();
      });
      el.addEventListener('play', () => this.syncMediaSessionState());
      document.body.appendChild(el);
      this.mediaElement = el;
      return true;
    } catch (e) {
      this.mediaDest = null;
      this.mediaElement = null;
      return false;
    }
  }

  // start the media element. must be attempted inside the user
  // gesture that pressed play/audition, so init() calls this
  // synchronously before its first await. a rejection here is
  // usually just "no gesture yet" (remote play, autoplay) — do
  // NOT fall back to direct for that, the next pointerdown
  // retries (see constructor listener in init). only a hard
  // failure (unsupported stream) falls back, permanently.
  startMediaElement() {
    if (this.outputRoute !== 'stream' || !this.mediaElement) return;
    this._mediaPlayWanted = true;
    const p = this.mediaElement.play();
    if (p && p.catch) {
      p.catch((err) => {
        if (err && err.name === 'NotSupportedError') {
          this.connectOutput('direct');
        }
        // NotAllowedError: stays stream route, retried on gesture
      });
    }
  }

  // pause the element ourselves, marking the queued pause
  // event as ours so the interruption handler ignores it even
  // if a track switch restarts playback before it fires.
  pauseMediaElement() {
    this._mediaPlayWanted = false;
    if (this.mediaElement && !this.mediaElement.paused) {
      this._mediaSelfPause = true;
      this.mediaElement.pause();
    }
  }

  setupMediaSession() {
    if (this._mediaSessionReady) return;
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    this._mediaSessionReady = true;
    const ms = navigator.mediaSession;
    const set = (action, fn) => {
      try { ms.setActionHandler(action, fn); } catch (e) {}
    };
    set('play', () => { this.play(); });
    set('pause', () => { this.pause(); });
    set('stop', () => { this.stop(); });
    // next/previous: player queue (shuffle-aware) when player
    // mode installed hooks, else sequence position jumps.
    set('nexttrack', () => {
      if (this.onNextTrack) this.onNextTrack(); else this.jumpSequence(1);
    });
    set('previoustrack', () => {
      if (this.onPreviousTrack) this.onPreviousTrack();
      else this.jumpSequence(-1);
    });
    set('seekforward', () => this.jumpSequence(1));
    set('seekbackward', () => this.jumpSequence(-1));
    set('seekto', (details) => {
      if (!this.song || typeof details.seekTime !== 'number') return;
      const dur = this.songDurationSeconds();
      if (!dur) return;
      const frac = Math.max(0, Math.min(1, details.seekTime / dur));
      const seq = Math.min(this.song.sequence.length - 1,
        Math.floor(frac * this.song.sequence.length));
      this.jumpTo(seq, 0);
      this.syncMediaSessionState(true);
    });
  }

  jumpSequence(delta) {
    if (!this.song || !this.song.sequence.length) return;
    const next = Math.max(0, Math.min(this.song.sequence.length - 1,
      this.currentSeqIndex + delta));
    this.jumpTo(next, 0);
    // jumpTo cuts voices; if playing, scheduler picks up from the
    // new position on its next pass — force one now so the jump
    // is audible immediately even with background throttling.
    if (this.isPlaying) {
      this.nextNoteTime = Math.max(this.nextNoteTime,
        this.ctx ? this.ctx.currentTime + 0.05 : 0);
      this.scheduleLoop();
    }
    this.syncMediaSessionState(true);
  }

  secondsPerLine() {
    if (!this.song) return 0.125;
    const speed = this.song.global.speed || this.song.global.tpl;
    return (this.song.global.isTrackerTiming && speed)
      ? ((2.5 / this.song.global.bpm) * speed)
      : (60.0 / (this.song.global.bpm * this.song.global.lpb));
  }

  // duration/position are estimates at current tempo (tempo
  // effects mid-song are not simulated) — good enough for the
  // lock-screen scrubber, documented as such.
  songDurationSeconds() {
    if (!this.song || !this.song.sequence.length) return 0;
    let lines = 0;
    for (const entry of this.song.sequence) {
      const patIdx = typeof entry === 'number' ? entry : (entry ? entry.pattern : 0);
      const pat = this.song.patterns[patIdx];
      lines += pat ? pat.numberOfLines : 64;
    }
    return lines * this.secondsPerLine();
  }

  songPositionSeconds() {
    if (!this.song) return 0;
    let lines = this.currentLineIndex;
    for (let i = 0; i < this.currentSeqIndex && i < this.song.sequence.length; i++) {
      const entry = this.song.sequence[i];
      const patIdx = typeof entry === 'number' ? entry : (entry ? entry.pattern : 0);
      const pat = this.song.patterns[patIdx];
      lines += pat ? pat.numberOfLines : 64;
    }
    return lines * this.secondsPerLine();
  }

  syncMediaSessionState(forcePosition) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      ms.playbackState = this.isPlaying ? 'playing' : 'paused';
    } catch (e) {}
    const now = Date.now();
    if (!forcePosition && now - this._lastPositionStateAt < 4000) return;
    this._lastPositionStateAt = now;
    if (ms.setPositionState && this.song) {
      const dur = this.songDurationSeconds();
      if (dur > 0) {
        try {
          ms.setPositionState({
            duration: dur,
            playbackRate: 1,
            position: Math.min(dur, this.songPositionSeconds())
          });
        } catch (e) {}
      }
    }
  }

  updateMediaMetadata() {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (typeof MediaMetadata === 'undefined') return;
    const g = (this.song && this.song.global) || {};
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: g.songName || 'Untitled',
        artist: g.artist || 'Unknown',
        album: 'trackist',
        artwork: [
          { src: '/assets/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
          { src: '/assets/og-image.png', sizes: '1200x630', type: 'image/png' }
        ]
      });
    } catch (e) {}
    this.syncMediaSessionState(true);
  }

  async init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(0.8, this.ctx.currentTime);
      // visualizer tap: master -> analyser -> output. an analyser
      // passes audio through unchanged, so the sound is identical;
      // it only lets player mode draw the real waveform. output is
      // the media-element stream on bg-suspending platforms, else
      // ctx.destination — exactly one of them (connectOutput).
      if (this.ctx.createAnalyser) {
        this.masterAnalyser = this.ctx.createAnalyser();
        this.masterAnalyser.fftSize = 2048;
        this.masterAnalyser.minDecibels = -90;
        this.masterAnalyser.maxDecibels = -20;
        this.masterGain.connect(this.masterAnalyser);
      }
      const stream = this.wantsStreamRoute() && this.setupMediaElement();
      this.connectOutput(stream ? 'stream' : 'direct');
      this.setupMediaSession();
      // gesture retry: if element.play() was blocked for lack of
      // a gesture, the next tap/keypress anywhere unlocks it.
      if (typeof document !== 'undefined' && document.addEventListener) {
        const retry = () => {
          if (this.outputRoute === 'stream' && this.mediaElement &&
              this.mediaElement.paused && this._mediaPlayWanted) {
            this.startMediaElement();
          }
          if (this.ctx && this.ctx.state === 'suspended' && this.isPlaying) {
            this.ctx.resume().catch(() => {});
          }
        };
        document.addEventListener('pointerdown', retry, true);
        document.addEventListener('keydown', retry, true);
        // backgrounding: fill the schedule-ahead buffer NOW, while
        // timers still run at full rate; returning: resume ctx if
        // the OS suspended it and resync lock-screen state.
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) {
            if (this.isPlaying) this.scheduleLoop();
          } else {
            if (this.ctx && this.ctx.state !== 'running' && this.isPlaying) {
              this.ctx.resume().catch(() => {});
            }
            if (this.outputRoute === 'stream' && this.mediaElement &&
                this.mediaElement.paused && this._mediaPlayWanted) {
              this.startMediaElement();
            }
            this.syncMediaSessionState(true);
          }
        });
      }
    }
    // inside the caller's gesture (init body runs synchronously
    // until the first await below): start element + ctx resume.
    this.startMediaElement();
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch (e) {}
    }
    if (this.song) {
      if (!this.trackNodes || this.trackNodes.length === 0) {
        this.buildMixer();
      }
      await this.decodeAllSamples();
    }
    return this.ctx;
  }

  async loadSong(song) {
    this.stop();
    this._songEnded = false;
    if (this._songEndTimer) { clearTimeout(this._songEndTimer); this._songEndTimer = null; }
    this.song = song;
    this.mutedTracks.clear();
    this.soloTracks.clear();
    this.currentSeqIndex = 0;
    this.currentLineIndex = 0;
    this.lastTrackInstrument.clear();
    this.synthRuntime.clear();
    if (this.ctx) {
      this.buildMixer();
      await this.decodeAllSamples();
    }
    this.updateMediaMetadata();
  }

  buildMixer() {
    if (!this.ctx || !this.song) return;

    // Disconnect old nodes
    for (const tn of this.trackNodes) {
      if (tn.gain) tn.gain.disconnect();
      if (tn.fxChain) tn.fxChain.disconnect();
      if (tn.panner) tn.panner.disconnect();
      if (tn.analyser) tn.analyser.disconnect();
      if (tn.splitter) tn.splitter.disconnect();
      if (tn.analyserL) tn.analyserL.disconnect();
      if (tn.analyserR) tn.analyserR.disconnect();
    }
    this.trackNodes = [];
    this.sendNodes = [];

    // Create sends first
    const sendTracks = this.song.sendTracks || [];
    for (const sendTrk of sendTracks) {
      const gain = this.ctx.createGain();
      gain.gain.value = sendTrk.volume;
      gain.connect(this.masterGain);
      this.sendNodes.push(gain);
    }

    // Create track channels. graph per track: voices -> input
    // (panner) -> gain -> fxChain -> destination. fxChain is the
    // named post-effect insertion point (eq/compression later;
    // an empty chain node today). a group child's destination
    // is its group channel input, so children sum through the
    // group volume/panning/mute/solo; everything else lands on
    // master. channels are created first, routed second, so a
    // child can connect into its group regardless of order.
    this.song.tracks.forEach((track, i) => {
      const gain = this.ctx.createGain();
      gain.gain.value = track.state === 'Mute' ? 0.0 : track.volume;
      const fxChain = this.ctx.createGain();
      fxChain.gain.value = 1.0;
      gain.connect(fxChain);

      let panner = null;
      if (this.ctx.createStereoPanner) {
        panner = this.ctx.createStereoPanner();
        panner.pan.value = ((track.panning ?? 0.5) - 0.5) * 2;
        panner.connect(gain);
      }

      const inputNode = panner || gain;

      // per-channel meter tap: post-gain, so mute/solo/volume are
      // reflected in the meter. analyser is a dead-end tap (not
      // connected onward), sound unchanged.
      let analyser = null;
      if (this.ctx.createAnalyser) {
        analyser = this.ctx.createAnalyser();
        analyser.fftSize = 256;
        gain.connect(analyser);
      }

      this.trackNodes.push(
        { input: inputNode, gain, panner, analyser, fxChain });
    });
    this.song.tracks.forEach((track, i) => {
      const parent = parentIndex(this.song, i);
      const dest = parent >= 0 && this.trackNodes[parent]
        ? this.trackNodes[parent].input : this.masterGain;
      this.trackNodes[i].fxChain.connect(dest);
    });
    this.applyTrackGains();
  }

  // effective audibility: song track state (tracker header mute),
  // song solo flags, and player-mode session mute/solo all count.
  isTrackAudible(i) {
    return trackAudible(this.song, i,
      this.mutedTracks, this.soloTracks);
  }

  applyTrackGains() {
    if (!this.song) return;
    this.trackNodes.forEach((tn, i) => {
      const track = this.song.tracks[i];
      if (!tn.gain || !track) return;
      tn.gain.gain.value = this.isTrackAudible(i)
        ? (track.volume ?? 1) : 0.0;
      if (tn.panner) {
        tn.panner.pan.value = ((track.panning ?? 0.5) - 0.5) * 2;
      }
    });
  }

  setTrackMuted(i, on) {
    if (on) this.mutedTracks.add(i); else this.mutedTracks.delete(i);
    this.applyTrackGains();
  }

  setTrackSolo(i, on) {
    if (on) this.soloTracks.add(i); else this.soloTracks.delete(i);
    this.applyTrackGains();
  }

  // real per-channel levels from the analyser taps: RMS + peak of
  // the current time-domain window. zeros before audio init.
  // buffers are reused per node (64ch at 60fps must not allocate
  // a fresh Float32Array per channel per frame).
  _levelFromAnalyser(analyser, tn, key) {
    if (!analyser || !analyser.getFloatTimeDomainData) {
      return { rms: 0, peak: 0 };
    }
    if (!tn[key] || tn[key].length !== analyser.fftSize) {
      tn[key] = new Float32Array(analyser.fftSize);
    }
    const buf = tn[key];
    analyser.getFloatTimeDomainData(buf);
    let sum = 0, peak = 0;
    for (let k = 0; k < buf.length; k++) {
      sum += buf[k] * buf[k];
      const a = Math.abs(buf[k]);
      if (a > peak) peak = a;
    }
    return { rms: Math.sqrt(sum / buf.length), peak };
  }

  getChannelLevels(indices = null) {
    const wanted = indices ? new Set(indices) : null;
    return this.trackNodes.map((tn, i) =>
      wanted && !wanted.has(i)
        ? { rms: 0, peak: 0 }
        : this._levelFromAnalyser(tn.analyser, tn, '_buf'));
  }

  // stereo taps for the mixer rolling-amplitude display (oz,
  // Dec 11): gain -> channel splitter -> L/R analysers, dead-end
  // like the mono tap, sound unchanged. Created lazily per
  // track and only read for strips actually on screen, so a
  // 64ch song pays for the visible handful, not 128 analysers
  // of FFT per frame. Mono sources read identical L/R (the
  // splitter up-mixes), which renders as a symmetric mirror --
  // honest for a mono channel, documented in player.js.
  ensureStereoTap(i) {
    const tn = this.trackNodes[i];
    if (!tn || !this.ctx || tn.splitter) return tn || null;
    if (!this.ctx.createChannelSplitter || !this.ctx.createAnalyser) {
      return tn;
    }
    try {
      tn.splitter = this.ctx.createChannelSplitter(2);
      tn.analyserL = this.ctx.createAnalyser();
      tn.analyserL.fftSize = 256;
      tn.analyserR = this.ctx.createAnalyser();
      tn.analyserR.fftSize = 256;
      tn.gain.connect(tn.splitter);
      tn.splitter.connect(tn.analyserL, 0);
      tn.splitter.connect(tn.analyserR, 1);
    } catch (e) { /* mono fallback below */ }
    return tn;
  }

  // indices: only these tracks are computed (visible strips);
  // others return null. no arg = all tracks.
  getChannelStereoLevels(indices = null) {
    const wanted = indices ? new Set(indices) : null;
    return this.trackNodes.map((tn, i) => {
      if (wanted && !wanted.has(i)) return null;
      this.ensureStereoTap(i);
      if (!tn.analyserL || !tn.analyserR) {
        const mono = this._levelFromAnalyser(tn.analyser, tn, '_buf');
        return { left: mono, right: mono, stereo: false };
      }
      return {
        left: this._levelFromAnalyser(tn.analyserL, tn, '_bufL'),
        right: this._levelFromAnalyser(tn.analyserR, tn, '_bufR'),
        stereo: true,
      };
    });
  }

  // live oscilloscope window for one track (mixer waveform mode)
  getChannelWaveform(i, out) {
    const buf = out || new Float32Array(256);
    const tn = this.trackNodes[i];
    if (tn && tn.analyser && tn.analyser.getFloatTimeDomainData) {
      if (!tn._buf || tn._buf.length !== tn.analyser.fftSize) {
        tn._buf = new Float32Array(tn.analyser.fftSize);
      }
      tn.analyser.getFloatTimeDomainData(tn._buf);
      for (let k = 0; k < buf.length; k++) {
        buf[k] = tn._buf[Math.floor(k * tn._buf.length / buf.length)] || 0;
      }
    } else {
      buf.fill(0);
    }
    return buf;
  }

  getMasterWaveform(out) {
    const buf = out || new Float32Array(1024);
    if (this.masterAnalyser && this.masterAnalyser.getFloatTimeDomainData) {
      // reused scratch: the viz calls this at ~30fps, a fresh
      // fftSize array per call was pure GC churn (dec 24 lag)
      if (!this._masterWaveFull ||
          this._masterWaveFull.length !== this.masterAnalyser.fftSize) {
        this._masterWaveFull =
          new Float32Array(this.masterAnalyser.fftSize);
      }
      const full = this._masterWaveFull;
      this.masterAnalyser.getFloatTimeDomainData(full);
      for (let k = 0; k < buf.length; k++) {
        buf[k] = full[Math.floor(k * full.length / buf.length)] || 0;
      }
    } else {
      buf.fill(0);
    }
    return buf;
  }

  // master frequency data for spectrogram / band EQ viz modes
  getMasterFrequencyData(out) {
    const size = this.masterAnalyser
      ? this.masterAnalyser.frequencyBinCount : 1024;
    const buf = out && out.length === size ? out : new Uint8Array(size);
    if (this.masterAnalyser && this.masterAnalyser.getByteFrequencyData) {
      this.masterAnalyser.getByteFrequencyData(buf);
    } else {
      buf.fill(0);
    }
    return buf;
  }

  get sampleRate() {
    return this.ctx ? this.ctx.sampleRate : 48000;
  }

  setMasterSmoothing(value) {
    if (this.masterAnalyser) {
      this.masterAnalyser.smoothingTimeConstant =
        Math.min(0.95, Math.max(0, value));
    }
  }

  async decodeAllSamples() {
    if (!this.ctx || !this.song) return;
    for (const inst of this.song.instruments) {
      for (const sample of inst.samples) {
        if (sample.data && !sample.audioBuffer) {
          try {
            // WAV: direct PCM (bit-exact loop lengths/rates).
            // FLAC/OGG/MP3 (.xrns samples, e.g. demo pad):
            // decodeAudioData. A bad sample is skipped with a
            // named warning; the song stays loaded.
            const { buffer, sampleRate } = await decodeSampleToBuffer(sample, this.ctx);
            sample.audioBuffer = buffer;
            sample.sampleRate = sampleRate;
            if (sample.loadError) delete sample.loadError;
          } catch (e) {
            if (!sample.loadError) {
              sample.loadError = e.message;
              if (Array.isArray(this.song.loadWarnings)) {
                this.song.loadWarnings.push(`skipped ${e.message}`);
              }
            }
            console.warn(e.message);
          }
        }
      }
    }
  }

  async play() {
    await this.init();
    if (!this.song) return;
    if (this.isPlaying) return;

    if (!this.trackNodes || this.trackNodes.length === 0) {
      this.buildMixer();
    }
    await this.decodeAllSamples();

    this._songEnded = false;
    this._aheadBoost = 0;
    this._lastScheduleWake = 0;
    this.isPlaying = true;
    this.nextNoteTime = this.ctx.currentTime + 0.05;
    this.scheduleLoop();
    this.updateMediaMetadata();
    this.syncMediaSessionState(true);

    if (this.onStateChange) this.onStateChange(true);
  }

  stop() {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    if (this.timerId) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.cutAllVoices();
    this.synthRuntime.clear();
    this.trackLoopStart.clear();
    this.trackLoopCount.clear();
    this.patternDelayRemaining = 0;
    this.lastTonePortaSpeed.clear();
    this.lastVolSlide.clear();
    this.lastVibrato.clear();
    this.currentLineIndex = 0;
    if (this.onPositionChange) {
      this.onPositionChange({
        sequenceIndex: this.currentSeqIndex,
        patternIndex: this.song ? this.song.getSequencePattern(this.currentSeqIndex) : 0,
        lineIndex: 0
      });
    }
    this.pauseMediaElement();
    this.syncMediaSessionState(true);
    if (this.onStateChange) this.onStateChange(false);
  }

  pause() {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    if (this.timerId) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.cutAllVoices();
    this.pauseMediaElement();
    this.syncMediaSessionState(true);
    if (this.onStateChange) this.onStateChange(false);
  }

  // panic (oz, dec 13 ~18:15): silence everything NOW and stop
  // transport — midi panic convention. unlike stop()/pause()
  // this runs even when transport is already stopped, because
  // a stuck audition voice is exactly that case. app-level
  // audition voices live outside the engine; app.panic() kills
  // those and calls this. scheduled-ahead lines are already in
  // activeVoices, so cutting every voice + clearing the
  // scheduler timer/jump/song-end timer leaves nothing that
  // can resurrect.
  panic() {
    this.isPlaying = false;
    if (this.timerId) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (this._songEndTimer) {
      clearTimeout(this._songEndTimer);
      this._songEndTimer = null;
    }
    this._songEnded = false;
    this.scheduledJump = null;
    this.cutAllVoices();
    this.synthRuntime.clear();
    this.trackLoopStart.clear();
    this.trackLoopCount.clear();
    this.patternDelayRemaining = 0;
    this.lastTonePortaSpeed.clear();
    this.lastVolSlide.clear();
    this.lastVibrato.clear();
    this.currentLineIndex = 0;
    if (this.onPositionChange) {
      this.onPositionChange({
        sequenceIndex: this.currentSeqIndex,
        patternIndex: this.song ? this.song.getSequencePattern(this.currentSeqIndex) : 0,
        lineIndex: 0
      });
    }
    this.pauseMediaElement();
    this.syncMediaSessionState(true);
    if (this.onStateChange) this.onStateChange(false);
  }

  scheduleLoop() {
    if (!this.isPlaying) return;
    // single timer chain even when visibilitychange/jumpSequence
    // force an extra pass
    if (this.timerId) { clearTimeout(this.timerId); this.timerId = null; }

    // background timers throttle to ~1s (intensive throttling can
    // be far worse on silent pages; an audible media element is
    // exempt in Chrome and keeps iOS audio session alive). when
    // hidden, schedule 2.5s ahead so a throttled wake-up still
    // lands before the buffer runs dry. visible stays 0.2s so
    // live edits/audition feel immediate; lines already scheduled
    // when returning to foreground play out (<=2.5s of lag once).
    const hidden = typeof document !== 'undefined' && document.hidden;
    // adaptive headroom (see constructor): waking to find the
    // grid already in the past (stall) or nearly dry means
    // this machine is contended right now — grow the ahead
    // for the next seconds, then decay back to 0.2s.
    const slack = this.nextNoteTime - this.ctx.currentTime;
    // wake-gap guard: play() starts the grid 0.05s out, which
    // is also slack < 0.06 — only a late wake (timer is 25ms;
    // >75ms since the last pass) counts as contention
    const wakeGap = this._lastScheduleWake
      ? this.ctx.currentTime - this._lastScheduleWake : 0;
    this._lastScheduleWake = this.ctx.currentTime;
    if (!hidden && slack < 0.06 && wakeGap > 0.075) {
      this._aheadBoost = Math.min(0.4, this._aheadBoost + 0.2);
    } else if (this._aheadBoost > 0) {
      this._aheadBoost = Math.max(0, this._aheadBoost - 0.002);
    }
    const ahead = hidden
      ? 2.5 : this.scheduleAheadTime + this._aheadBoost;
    // main-thread stall longer than the lookahead: lines would
    // schedule in the past and bunch into a flam. resync the
    // grid to now instead — a brief gap beats offbeat bunching.
    if (this.nextNoteTime < this.ctx.currentTime - 0.02) {
      this.nextNoteTime = this.ctx.currentTime + 0.05;
    }
    try {
      while (!this._songEnded && this.nextNoteTime < this.ctx.currentTime + ahead) {
        this.scheduleCurrentLine(this.nextNoteTime);
        this.advanceLine();
      }
    } catch (err) {
      console.error('Audio scheduler error:', err);
    }
    this.syncMediaSessionState();

    this.timerId = setTimeout(() => this.scheduleLoop(), this.lookahead);
  }

  // trigger one note on one (non-meta) instrument: live synth
  // voice or sample voice, with the line's effects. extra
  // carries meta resolution: {velocityScale, detuneCents,
  // chokeKey, cutTrack}. returns {triggered, synthVoices}.
  triggerInstrumentNote(tIdx, instIdx, midiNote, nc, effects,
      time, secondsPerLine, extra = {}) {
    const inst = this.song.instruments[instIdx];
    const trackNode = this.trackNodes[tIdx];
    let triggered = false;
    const synthVoices = [];
    if (!inst || !trackNode) return { triggered, synthVoices };
    // Live synth instrument: WebAudio voice, parameters
    // stay alive (fallback sample is for other trackers).
    if (isSynthInstrument(inst)) {
      const ticksPerLine = this.song.global.speed || this.song.global.tpl || 6;
      let lineDelay = 0;
      if (nc.delay && nc.delay !== '..') {
        lineDelay = (parseInt(nc.delay, 16) / 256.0) * secondsPerLine;
      }
      const delayFx = effects.find(f => f.num === 'ED' || (f.num === '0E' && f.x === 0xD));
      if (delayFx) {
        lineDelay = Math.max(lineDelay, (delayFx.y / ticksPerLine) * secondsPerLine);
      }
      const startTime = time + lineDelay;

      let velocity = 1;
      if (nc.volume && nc.volume !== '..') {
        velocity = Math.min(128, parseInt(nc.volume, 16)) / 128.0;
      }
      const setVolFx = effects.find(f => f.num === '0C' || f.num === 'C');
      if (setVolFx) velocity = Math.min(64, setVolFx.val) / 64.0;

      let panVal = 0;
      if (nc.panning && nc.panning !== '..') {
        const hexPan = parseInt(nc.panning, 16);
        if (!isNaN(hexPan)) panVal = Math.max(-1, Math.min(1, (hexPan - 64) / 64.0));
      }
      const setPanFx = effects.find(f => f.num === '08' || f.num === '8');
      if (setPanFx) panVal = Math.max(-1, Math.min(1, (setPanFx.val - 128) / 128.0));

      // tone portamento: glide ringing synth voice, no retrigger
      const tonePortaFx = effects.find(f => f.num === '03' || f.num === '3' || f.num === '05' || f.num === '5');
      const prevSynth = tonePortaFx
        ? this.synthVoices(tIdx, instIdx)
            .filter((v) => !v.released &&
              (v.colIndex || 0) === (extra.colIndex || 0)).pop()
        : null;
      if (prevSynth) {
        const targetFreq = 440 * Math.pow(2, (midiNote - 69) / 12);
        let portaSpeed = tonePortaFx.val;
        if (portaSpeed === 0) portaSpeed = this.lastTonePortaSpeed.get(tIdx) || 16;
        else this.lastTonePortaSpeed.set(tIdx, portaSpeed);
        const glideTime = (portaSpeed >= 0xE0) ? 0.005
          : Math.max(0.01, Math.min(secondsPerLine, (secondsPerLine * 32.0) / Math.max(1, portaSpeed)));
        const ratio = targetFreq / (440 * Math.pow(2, (prevSynth.midiNote - 69) / 12));
        prevSynth.oscs.forEach((osc) => {
          try {
            osc.frequency.cancelScheduledValues(startTime);
            osc.frequency.setValueAtTime(osc.frequency.value, startTime);
            osc.frequency.exponentialRampToValueAtTime(
              Math.max(1, osc.frequency.value * ratio), startTime + glideTime);
          } catch (e) {}
        });
        prevSynth.midiNote = midiNote;
        triggered = true;
        synthVoices.push(prevSynth);
        return { triggered, synthVoices };
      }

      // mono column: a new note cuts previous voices in its
      // own note column only — sibling columns keep ringing
      // (kick+hat+cowbell on one line). meta children pass
      // cutTrack:false; the meta note cuts its column once.
      if (extra.cutTrack !== false) {
        this.cutColumnVoices(tIdx, extra.colIndex || 0, time);
      }
      this.stealSynthVoicesIfNeeded(startTime);
      velocity *= (extra.velocityScale !== undefined
        ? extra.velocityScale : 1) * (inst.volume !== undefined
        ? inst.volume : 1);
      panVal = Math.max(-1, Math.min(1,
        panVal + ((inst.panning !== undefined ? inst.panning : 0.5) - 0.5) * 2));
      const voice = createSynthVoice(this.ctx, inst.synth, {
        midiNote, velocity, pan: panVal, time: startTime,
        destination: trackNode.input,
        paramOverrides: this.synthRuntime.get(instIdx) || {},
        detuneCents: extra.detuneCents || 0,
      });
      voice.instIdx = instIdx;
      voice.trackIdx = tIdx;
      voice.colIndex = extra.colIndex || 0;
      voice.chokeKey = extra.chokeKey || null;
      if (!this.activeVoices.has(tIdx)) this.activeVoices.set(tIdx, []);
      this.activeVoices.get(tIdx).push(voice);
      triggered = true;
      synthVoices.push(voice);
      return { triggered, synthVoices };
    }

    // Resolve sample: check splitMap or default to first active sample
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

    if (sample && sample.audioBuffer) {
      // Compute delay if any
      let lineDelay = 0;
      if (nc.delay && nc.delay !== '..') {
        lineDelay = (parseInt(nc.delay, 16) / 256.0) * secondsPerLine;
      }
      const ticksPerLine = this.song.global.speed || this.song.global.tpl || 6;
      const delayFx = effects.find(f => f.num === 'ED' || (f.num === '0E' && f.x === 0xD));
      if (delayFx) {
        lineDelay = Math.max(lineDelay, (delayFx.y / ticksPerLine) * secondsPerLine);
      }
      const startTime = time + lineDelay;

      // Tone portamento check: if 03xx, slide from previous note pitch rather than cutting
      const tonePortaFx = effects.find(f => f.num === '03' || f.num === '3' || f.num === '05' || f.num === '5');
      const arpFx = effects.find(f => (f.num === '00' || f.num === '0' || f.num === '0J' || f.num === 'J') && (f.x > 0 || f.y > 0));
      const candidateVoice = tonePortaFx
        ? [...(this.activeVoices.get(tIdx) || [])].reverse()
            .find((v) => (v.colIndex || 0) ===
              (extra.colIndex || 0)) || null
        : null;
      const isAlive = candidateVoice && !candidateVoice.isStopped && (candidateVoice.vol === undefined || candidateVoice.vol > 0.001) && (!candidateVoice.stopTime || candidateVoice.stopTime > startTime + 0.005);
      const prevVoice = isAlive ? candidateVoice : null;

      if (tonePortaFx && prevVoice) {
        // 03xx Tone Portamento on ongoing voice:
        // Seamlessly glide running voice to targetRate, DO NOT spawn duplicate voice!
        const targetSample = prevVoice.sample || sample;
        const semitones = (midiNote - targetSample.baseNote) + targetSample.transpose + (targetSample.finetune / 128.0);
        const targetRate = Math.pow(2, semitones / 12.0);

        let portaSpeed = tonePortaFx.val;
        if (portaSpeed === 0) {
          portaSpeed = this.lastTonePortaSpeed.get(tIdx) || 16;
        } else {
          this.lastTonePortaSpeed.set(tIdx, portaSpeed);
        }

        const glideTime = (portaSpeed >= 0xE0) ? 0.005 : Math.max(0.01, Math.min(secondsPerLine, (secondsPerLine * 32.0) / Math.max(1, portaSpeed)));

        try {
          prevVoice.src.playbackRate.cancelScheduledValues(startTime);
          prevVoice.src.playbackRate.setValueAtTime(prevVoice.rate, startTime);
          prevVoice.src.playbackRate.linearRampToValueAtTime(targetRate, startTime + glideTime);
        } catch (e) {}

        prevVoice.rate = targetRate;
        prevVoice.baseRate = targetRate;
        prevVoice.targetRate = targetRate;

        if (nc.volume && nc.volume !== '..') {
          const hexVal = parseInt(nc.volume, 16);
          const newVol = (Math.min(128, hexVal) / 128.0) * targetSample.volume;
          try {
            prevVoice.gain.gain.cancelScheduledValues(startTime);
            prevVoice.gain.gain.setValueAtTime(newVol, startTime);
          } catch (e) {}
          prevVoice.vol = newVol;
        }
        const setVolFx = effects.find(f => f.num === '0C' || f.num === 'C');
        if (setVolFx) {
          const newVol = (Math.min(64, setVolFx.val) / 64.0) * targetSample.volume;
          try {
            prevVoice.gain.gain.cancelScheduledValues(startTime);
            prevVoice.gain.gain.setValueAtTime(newVol, startTime);
          } catch (e) {}
          prevVoice.vol = newVol;
        }

        triggered = true;
        return { triggered, synthVoices };
      }

      // Normal note triggering: cut previous voices in this
      // note column only (sibling columns are polyphonic).
      if (extra.cutTrack !== false) {
        this.cutColumnVoices(tIdx, extra.colIndex || 0, time);
      }
      triggered = true;

      if (tonePortaFx && tonePortaFx.val > 0) {
        this.lastTonePortaSpeed.set(tIdx, tonePortaFx.val);
      }

      // Compute pitch / playback rate
      const semitones = (midiNote - sample.baseNote) + sample.transpose + (sample.finetune / 128.0) + (extra.detuneCents || 0) / 100;
      const targetRate = Math.pow(2, semitones / 12.0);
      const startRate = targetRate;

      // Compute volume
      let vol = sample.volume;
      if (nc.volume && nc.volume !== '..') {
        const hexVal = parseInt(nc.volume, 16);
        vol = (Math.min(128, hexVal) / 128.0) * sample.volume;
      }
      const setVolFx = effects.find(f => f.num === '0C' || f.num === 'C');
      if (setVolFx) {
        vol = (Math.min(64, setVolFx.val) / 64.0) * sample.volume;
      }

      vol *= (extra.velocityScale !== undefined
        ? extra.velocityScale : 1);

      // Check 09xx / 0Sxx Sample Offset
      let offsetSeconds = 0;
      const offsetFx = effects.find(f => f.num === '09' || f.num === '9' || f.num === '0S' || f.num === 'S');
      if (offsetFx) {
        offsetSeconds = (offsetFx.val / 256.0) * sample.audioBuffer.duration;
      }

      // Check Retrigger: 0Rxy (Renoise) or 0E9y (Classic Tracker)
      const retriggerFx = effects.find(f =>
        f.num === '0R' || f.num === 'R' ||
        f.num === 'E9' || f.num === '0E9' ||
        (f.num === '0E' && f.x === 0x9)
      );

      let retriggerInterval = 0;
      let retriggerVolMod = 0;
      if (retriggerFx) {
        if (retriggerFx.num === '0R' || retriggerFx.num === 'R') {
          retriggerVolMod = retriggerFx.x; // 0..F volume change per retrigger
          retriggerInterval = Math.max(1, retriggerFx.y); // 1..F tick interval
        } else {
          retriggerInterval = Math.max(1, retriggerFx.y || (retriggerFx.val & 0x0F));
        }
      }

      // Create voice node
      const src = this.ctx.createBufferSource();
      src.buffer = sample.audioBuffer;
      src.playbackRate.setValueAtTime(startRate, startTime);

      const lfoNodes = [];

      // Apply pitch effects to this voice
      if (arpFx) {
        const tickLen = secondsPerLine / ticksPerLine;
        for (let t = 0; t < ticksPerLine; t++) {
          const semi = arpSemitone(arpFx, t, ticksPerLine, this.song.global.sourceFormat);
          const tickTime = startTime + t * tickLen;
          src.playbackRate.setValueAtTime(targetRate * Math.pow(2, semi / 12.0), tickTime);
        }
      }

        // 01xx Portamento Up
        const portaUp = effects.find(f => f.num === '01' || f.num === '1');
        if (portaUp && portaUp.val > 0) {
          src.playbackRate.linearRampToValueAtTime(targetRate * (1 + portaUp.val * 0.005), startTime + secondsPerLine);
        }

        // 02xx Portamento Down
        const portaDown = effects.find(f => f.num === '02' || f.num === '2');
        if (portaDown && portaDown.val > 0) {
          src.playbackRate.linearRampToValueAtTime(targetRate * Math.max(0.05, 1 - portaDown.val * 0.005), startTime + secondsPerLine);
        }

        // 04xy Vibrato; 06xy (IT K) is vibrato + volume
        // slide, vibrato parameters from memory. a zero
        // nibble in 04 recalls that nibble (IT Hxy memory).
        const vibFx = effects.find(f => f.num === '04' || f.num === '4'
          || f.num === '06' || f.num === '6');
        let vibX = 0, vibY = 0;
        if (vibFx) {
          const last = this.lastVibrato.get(tIdx) || { x: 0, y: 0 };
          if (vibFx.num === '04' || vibFx.num === '4') {
            vibX = vibFx.x || last.x;
            vibY = vibFx.y || last.y;
            if (vibX > 0 || vibY > 0) {
              this.lastVibrato.set(tIdx, { x: vibX, y: vibY });
            }
          } else {
            vibX = last.x;
            vibY = last.y;
          }
        }
        if (vibFx && vibY > 0) {
          const vibSpeed = Math.max(0.1, (ticksPerLine / secondsPerLine) * vibX / 64.0);
          const vibDepth = (vibY / 15.0) * 0.04 * targetRate;
          const lfo = this.ctx.createOscillator();
          lfo.frequency.setValueAtTime(vibSpeed, startTime);
          const lfoGain = this.ctx.createGain();
          lfoGain.gain.setValueAtTime(vibDepth, startTime);
          lfo.connect(lfoGain);
          lfoGain.connect(src.playbackRate);
          lfo.start(startTime);
          lfoNodes.push(lfo);
        }

      // Loop settings
      if (['Forward', 'PingPong'].includes(sample.loopMode) && sample.loopEnd > sample.loopStart) {
        src.loop = true;
        const origRate = sample.sampleRate || (sample.audioBuffer ? sample.audioBuffer.sampleRate : 44100);
        const dur = sample.audioBuffer.duration;
        src.loopStart = Math.max(0, Math.min(dur - 0.0001, sample.loopStart / origRate));
        src.loopEnd = Math.max(src.loopStart + 0.0001, Math.min(dur, sample.loopEnd / origRate));
      }

      // EA/EB fine volume slide on the note row (IT
      // volume-column a/b): one step, like ongoing rows.
      const fineVol = effects.find(f => f.num === 'EA' || f.num === 'EB'
        || f.num === '0EA' || f.num === '0EB'
        || (f.num === '0E' && (f.x === 0xA || f.x === 0xB)));
      if (fineVol) {
        const up = fineVol.num === 'EA' || fineVol.num === '0EA'
          || (fineVol.num === '0E' && fineVol.x === 0xA);
        vol = Math.max(0.0, Math.min(1.0,
          vol + ((up ? fineVol.y : -fineVol.y) / 64.0)));
      }

      const voiceGain = this.ctx.createGain();
      voiceGain.gain.setValueAtTime(vol, startTime);

      // 0Axy / 05xy / 06xy Volume Slide
      let stopScheduledTime = null;
      const volSlide = effects.find(f => f.num === '0A' || f.num === 'A' || f.num === '05' || f.num === '5' || f.num === '06' || f.num === '6');
      if (volSlide) {
        let slideX = volSlide.x;
        let slideY = volSlide.y;
        if (slideX === 0 && slideY === 0) {
          const last = this.lastVolSlide.get(tIdx);
          if (last) { slideX = last.x; slideY = last.y; }
        } else {
          this.lastVolSlide.set(tIdx, { x: slideX, y: slideY });
        }

        if (slideX > 0 || slideY > 0) {
          const divisor = (volSlide.valStr && volSlide.valStr.length > 2) ? 255.0 : 64.0;
          const delta = ((slideX > 0 ? slideX : -slideY) * Math.max(1, ticksPerLine - 1)) / divisor;
          const targetVol = Math.max(0.0, Math.min(1.0, vol + delta));
          if (targetVol <= 0.001) {
            const fadeDuration = Math.max(0.005, (vol / Math.max(0.001, Math.abs(delta))) * secondsPerLine);
            const rampTime = startTime + Math.min(secondsPerLine, fadeDuration);
            try {
              voiceGain.gain.setValueAtTime(Math.max(0.0001, vol), startTime);
              voiceGain.gain.linearRampToValueAtTime(0.0001, Math.max(startTime + 0.005, rampTime));
            } catch (e) {}
            stopScheduledTime = Math.max(startTime + 0.008, rampTime + 0.003);
          } else {
            try {
              voiceGain.gain.setValueAtTime(Math.max(0.0001, vol), startTime);
              voiceGain.gain.linearRampToValueAtTime(targetVol, startTime + secondsPerLine);
            } catch (e) {}
          }
          vol = targetVol;
        }
      }

      // 07xy Tremolo
      const tremFx = effects.find(f => f.num === '07' || f.num === '7');
      if (tremFx && (tremFx.x > 0 || tremFx.y > 0)) {
        const tremSpeed = Math.max(0.1, (ticksPerLine / secondsPerLine) * tremFx.x / 64.0);
        const tremDepth = (tremFx.y / 15.0) * 0.3 * vol;
        const lfo = this.ctx.createOscillator();
        lfo.frequency.setValueAtTime(tremSpeed, startTime);
        const lfoGain = this.ctx.createGain();
        lfoGain.gain.setValueAtTime(tremDepth, startTime);
        lfo.connect(lfoGain);
        lfoGain.connect(voiceGain.gain);
        lfo.start(startTime);
        lfoNodes.push(lfo);
      }

      // 0ECx Note Cut
      const cutFx = effects.find(f => f.num === 'EC' || f.num === '0EC' || (f.num === '0E' && f.x === 0xC));
      if (cutFx) {
        const cutTicks = cutFx.y || 1;
        const cutTime = startTime + (cutTicks / ticksPerLine) * secondsPerLine;
        voiceGain.gain.setValueAtTime(vol, cutTime);
        voiceGain.gain.linearRampToValueAtTime(0.0001, cutTime + 0.005);
        src.stop(cutTime + 0.005);
      }

      // Panning: check note column panning + 08xx effect
      let panVal = null;
      if (nc.panning && nc.panning !== '..') {
        const hexPan = parseInt(nc.panning, 16);
        if (!isNaN(hexPan)) panVal = Math.max(-1, Math.min(1, (hexPan - 64) / 64.0));
      }
      const setPanFx = effects.find(f => f.num === '08' || f.num === '8');
      if (setPanFx) {
        panVal = Math.max(-1, Math.min(1, (setPanFx.val - 128) / 128.0));
      }
      if (panVal === null && sample.panning !== undefined && sample.panning !== null && sample.panning !== 0.5) {
        panVal = (sample.panning - 0.5) * 2.0;
      }

      let panNode = null;
      if (panVal !== null && this.ctx.createStereoPanner) {
        panNode = this.ctx.createStereoPanner();
        panNode.pan.setValueAtTime(panVal, startTime);
      }

      src.connect(voiceGain);
      if (panNode) {
        voiceGain.connect(panNode);
        panNode.connect(trackNode.input);
      } else {
        voiceGain.connect(trackNode.input);
      }

      if (!this.activeVoices.has(tIdx)) {
        this.activeVoices.set(tIdx, []);
      }

      if (retriggerInterval > 0) {
        const ticksPerLine = 12;
        const tickTime = secondsPerLine / ticksPerLine;
        let currentVoiceVol = vol;

        for (let tick = 0; tick < ticksPerLine; tick += retriggerInterval) {
          const triggerTime = startTime + tick * tickTime;
          const nextTriggerTime = Math.min(startTime + secondsPerLine, triggerTime + retriggerInterval * tickTime);

          // Compute volume modifier if x != 0
          if (tick > 0 && retriggerVolMod > 0) {
            if (retriggerVolMod >= 1 && retriggerVolMod <= 5) {
              currentVoiceVol = Math.max(0.01, currentVoiceVol * (1.0 - retriggerVolMod * 0.1));
            } else if (retriggerVolMod === 6) {
              currentVoiceVol = currentVoiceVol * (2.0 / 3.0);
            } else if (retriggerVolMod === 7) {
              currentVoiceVol = currentVoiceVol * 0.5;
            } else if (retriggerVolMod >= 9 && retriggerVolMod <= 13) {
              currentVoiceVol = Math.min(1.0, currentVoiceVol * (1.0 + (retriggerVolMod - 8) * 0.15));
            } else if (retriggerVolMod === 14) {
              currentVoiceVol = Math.min(1.0, currentVoiceVol * 1.5);
            } else if (retriggerVolMod === 15) {
              currentVoiceVol = Math.min(1.0, currentVoiceVol * 2.0);
            }
          }

          const rSrc = this.ctx.createBufferSource();
          rSrc.buffer = sample.audioBuffer;
          rSrc.playbackRate.setValueAtTime(targetRate, triggerTime);

          const rGain = this.ctx.createGain();
          rGain.gain.setValueAtTime(currentVoiceVol, triggerTime);
          rGain.gain.setValueAtTime(currentVoiceVol, Math.max(triggerTime, nextTriggerTime - 0.003));
          rGain.gain.linearRampToValueAtTime(0.0001, nextTriggerTime);

          rSrc.connect(rGain);
          if (panNode) {
            rGain.connect(panNode);
          } else {
            rGain.connect(trackNode.input);
          }

          rSrc.start(triggerTime, offsetSeconds);
          rSrc.stop(nextTriggerTime);

          this.activeVoices.get(tIdx).push({
            src: rSrc, gain: rGain, panner: panNode, stopTime: nextTriggerTime,
            rate: targetRate, baseRate: targetRate, vol: currentVoiceVol, sample, lfoNodes,
            isArp: !!arpFx, instIdx, trackIdx: tIdx,
            colIndex: extra.colIndex || 0,
            chokeKey: extra.chokeKey || null
          });
        }
      } else {
        src.start(startTime, offsetSeconds);
        if (stopScheduledTime) {
          try { src.stop(stopScheduledTime); } catch (e) {}
        }
        this.activeVoices.get(tIdx).push({
          src, gain: voiceGain, panner: panNode, stopTime: stopScheduledTime || null,
          rate: targetRate, baseRate: targetRate, vol, sample, lfoNodes,
          isArp: !!arpFx, instIdx, trackIdx: tIdx,
          colIndex: extra.colIndex || 0,
          chokeKey: extra.chokeKey || null
        });
      }
    }
    return { triggered, synthVoices };
  }

  scheduleCurrentLine(time) {
    if (!this.song || this.currentSeqIndex >= this.song.sequence.length) return;

    const entry = this.song.sequence[this.currentSeqIndex];
    const patIdx = typeof entry === 'number' ? entry : (entry ? entry.pattern : 0);
    const pat = this.song.patterns[patIdx];
    if (!pat) return;

    const lineIdx = this.currentLineIndex;
    const currentSeq = this.currentSeqIndex;
    const speed = this.song.global.speed || this.song.global.tpl;
    const secondsPerLine = (this.song.global.isTrackerTiming && speed)
      ? ((2.5 / this.song.global.bpm) * speed)
      : (60.0 / (this.song.global.bpm * this.song.global.lpb));

    // Notify UI (scheduled slightly in advance for accurate visual sync)
    const delayMs = Math.max(0, (time - this.ctx.currentTime) * 1000);
    setTimeout(() => {
      if (this.isPlaying && this.onPositionChange) {
        this.onPositionChange({
          sequenceIndex: currentSeq,
          patternIndex: patIdx,
          lineIndex: lineIdx
        });
      }
    }, delayMs);

    // Schedule audio events for each track
    pat.tracks.forEach((pTrack, tIdx) => {
      try {
        const line = pTrack.lines[lineIdx];
        if (!line) return;

        const trackNode = this.trackNodes[tIdx];
        if (!trackNode) return;

        // Collect effect columns for this track
        const effects = [];
        if (line.effectColumns) {
          for (const ec of line.effectColumns) {
            if (!ec.number || ec.number === '..' || (ec.number === '00' && (!ec.value || ec.value === '00' || ec.value === '..'))) continue;
            const num = ec.number.toUpperCase();
            const valStr = (ec.value || '00').trim();
            let val = 0;
            let x = 0;
            let y = 0;
            if (valStr.length > 2) {
              val = parseInt(valStr, 16) || 0;
              const mid = Math.floor(valStr.length / 2);
              x = parseInt(valStr.slice(0, mid), 16) || 0;
              y = parseInt(valStr.slice(mid), 16) || 0;
            } else {
              val = parseInt(valStr, 16) || 0;
              x = (val >> 4) & 0x0F;
              y = val & 0x0F;
            }
            effects.push({ num, val, x, y, valStr });
          }
        }

      // 1. Process global song & structural effects
      for (const fx of effects) {
        if (fx.num === '0B' || fx.num === 'B' || fx.num === 'ZB') {
          // Pattern / Position Jump
          this.scheduledJump = { seq: fx.val, line: 0, kind: 'position' };
        } else if (fx.num === '0D' || fx.num === 'D' || fx.num === 'ZD') {
          // Pattern Break (BCD line)
          const targetLine = (fx.x * 10) + fx.y;
          const targetSeq = this.scheduledJump ? this.scheduledJump.seq : (this.currentSeqIndex + 1);
          this.scheduledJump = { seq: targetSeq, line: targetLine,
            kind: this.scheduledJump ? this.scheduledJump.kind : 'break' };
        } else if (fx.num === 'ZL' || fx.num === 'E6' || fx.num === '0E6' || (fx.num === '0E' && fx.x === 0x6)) {
          // Pattern Loop: E60 = set loop point; E6x (x > 0) = loop x times
          const loopCount = (fx.num === 'ZL') ? fx.val : fx.y;
          if (loopCount === 0) {
            this.trackLoopStart.set(tIdx, lineIdx);
          } else {
            if (!this.trackLoopCount.has(tIdx)) {
              this.trackLoopCount.set(tIdx, loopCount);
              const targetLine = this.trackLoopStart.get(tIdx) ?? 0;
              this.scheduledJump = { seq: this.currentSeqIndex, line: targetLine, kind: 'pattern-loop' };
            } else {
              const remaining = this.trackLoopCount.get(tIdx) - 1;
              if (remaining > 0) {
                this.trackLoopCount.set(tIdx, remaining);
                const targetLine = this.trackLoopStart.get(tIdx) ?? 0;
                this.scheduledJump = { seq: this.currentSeqIndex, line: targetLine, kind: 'pattern-loop' };
              } else {
                this.trackLoopCount.delete(tIdx);
              }
            }
          }
        } else if (fx.num === 'ZE' || fx.num === 'EE' || fx.num === '0EE' || (fx.num === '0E' && fx.x === 0xE)) {
          // Pattern Delay: hold pattern progression by x lines
          const delayRows = (fx.num === 'ZE') ? fx.val : fx.y;
          if (delayRows > 0 && !this.patternDelayRemaining) {
            this.patternDelayRemaining = delayRows;
          }
        } else if (fx.num === '0F' || fx.num === 'F') {
          // Set Speed / Tempo
          if (fx.val < 32 && fx.val > 0) {
            this.song.global.speed = fx.val;
            this.song.global.tpl = fx.val;
            this.song.global.isTrackerTiming = true;
            this.song.global.lpb = Math.max(1, Math.round(24 / fx.val));
            if (this.onTempoChange) this.onTempoChange(this.song.global.bpm, this.song.global.lpb);
          } else if (fx.val >= 32) {
            this.song.global.bpm = fx.val;
            if (this.onTempoChange) this.onTempoChange(fx.val, this.song.global.lpb);
          }
        }
      }

      let newVoiceTriggered = false;
      const newSynthVoices = [];
      let lineInstIdx = null;

      // 2. Process Note Columns: each column is its own
      // monophonic lane; columns on the same line sound
      // together and never cut each other.
      if (line.noteColumns) {
        for (let colIdx = 0; colIdx < line.noteColumns.length; colIdx++) {
          const nc = line.noteColumns[colIdx];
          if (!nc) continue;
          if (nc.note === 'OFF') {
            // OFF releases/cuts its own column only: synth
            // voices release (amp ADSR), samples cut.
            const inColumn = (v) => (v.colIndex || 0) === colIdx;
            const synthInColumn = this.synthVoices(tIdx)
              .filter(inColumn);
            if (synthInColumn.length) {
              for (const v of synthInColumn) v.release(time);
              const rest = (this.activeVoices.get(tIdx) || [])
                .filter((v) => !v.isSynth && inColumn(v));
              if (rest.length) {
                const keep = this.activeVoices.get(tIdx);
                this.activeVoices.set(tIdx, rest);
                this.cutTrackVoices(tIdx, time);
                this.activeVoices.set(tIdx, keep);
              }
            } else {
              this.cutColumnVoices(tIdx, colIdx, time);
            }
            continue;
          }

          const midiNote = stringToMidiNote(nc.note);
          if (midiNote === -1) continue;

          // Resolve instrument
          let instIdx = -1;
          if (nc.instrument && nc.instrument !== '..') {
            if (/[a-fA-F]/.test(nc.instrument)) {
              instIdx = parseInt(nc.instrument, 16);
            } else {
              const dec = parseInt(nc.instrument, 10);
              if (this.song.instruments[dec]) {
                instIdx = dec;
              } else {
                const hex = parseInt(nc.instrument, 16);
                instIdx = this.song.instruments[hex] ? hex : dec;
              }
            }
            if (!isNaN(instIdx)) {
              // instrument inheritance is per column, like
              // voice ownership; the bare track key remains
              // for effect-command scoping.
              this.lastTrackInstrument.set(tIdx, instIdx);
              this.lastTrackInstrument.set(
                `${tIdx}:${colIdx}`, instIdx);
            }
          } else {
            instIdx = this.lastTrackInstrument.get(
              `${tIdx}:${colIdx}`) ??
              this.lastTrackInstrument.get(tIdx) ?? 0;
          }
          if (isNaN(instIdx) || instIdx < 0) instIdx = 0;
          const inst = this.song.instruments[instIdx];
          if (!inst) continue;

          if (lineInstIdx === null) lineInstIdx = instIdx;
          if (isMetaInstrument(inst)) {
            // meta note -> child note-ons (kit/layer/split).
            // unmapped pad / out-of-zone note is silent.
            let velocity = 1;
            if (nc.volume && nc.volume !== '..') {
              velocity = Math.min(128, parseInt(nc.volume, 16)) / 128.0;
            }
            const setVolFx = effects.find(f => f.num === '0C' || f.num === 'C');
            if (setVolFx) velocity = Math.min(64, setVolFx.val) / 64.0;
            const hits = resolveMetaNote(this.song.instruments,
              instIdx, midiNote, velocity,
              this.synthRuntime.get(instIdx) || {});
            if (hits.length) {
              for (const hit of hits) {
                if (hit.chokeKey) this.chokeVoices(hit.chokeKey, time);
              }
              // mono column: one cut for the whole meta hit,
              // children layer without cutting each other,
              // sibling columns keep ringing.
              this.cutColumnVoices(tIdx, colIdx, time);
              for (const hit of hits) {
                const r = this.triggerInstrumentNote(tIdx,
                  hit.child, hit.midi, nc, effects, time,
                  secondsPerLine, {
                    velocityScale: hit.velocity,
                    detuneCents: hit.detuneCents,
                    chokeKey: hit.chokeKey,
                    cutTrack: false,
                    colIndex: colIdx,
                  });
                if (r.triggered) newVoiceTriggered = true;
                newSynthVoices.push(...r.synthVoices);
              }
            }
            continue;
          }
          const r = this.triggerInstrumentNote(tIdx, instIdx,
            midiNote, nc, effects, time, secondsPerLine,
            { colIndex: colIdx });
          if (r.triggered) newVoiceTriggered = true;
          newSynthVoices.push(...r.synthVoices);
        }
      }

      // 2b. Parameter commands (P/Q): after notes, so a command
      // on a note line hits the voice that line started.
      this.applyParamCommands(tIdx, effects, time, secondsPerLine,
        this.song.global.speed || this.song.global.tpl || 6,
        newSynthVoices, lineInstIdx);

      // 3. What if NO new note, but effects were present on this track?
      if (!newVoiceTriggered) {
        const activeVoice = this.getLastActiveVoice(tIdx);
        if (activeVoice && activeVoice.isSynth) {
          // ongoing synth voice: volume/pan/cut only (pitch fx
          // are sample-playbackRate shaped; spec open question)
          for (const fx of effects) {
            if (fx.num === '0C' || fx.num === 'C') {
              const v = Math.min(64, fx.val) / 64.0;
              activeVoice.gain.gain.setValueAtTime(Math.max(0.0001, v), time);
              activeVoice.vol = v; activeVoice.velocity = v;
            } else if (fx.num === '08' || fx.num === '8') {
              if (activeVoice.panner) {
                activeVoice.panner.pan.setValueAtTime(
                  Math.max(-1, Math.min(1, (fx.val - 128) / 128.0)), time);
              }
            } else if (fx.num === '0A' || fx.num === 'A' || fx.num === '05' || fx.num === '5' || fx.num === '06' || fx.num === '6') {
              const delta = ((fx.x > 0 ? fx.x : -fx.y) * 11) / 64.0;
              const target = Math.max(0.0001, Math.min(1, (activeVoice.vol ?? 1) + delta));
              activeVoice.gain.gain.setValueAtTime(Math.max(0.0001, activeVoice.vol ?? 1), time);
              activeVoice.gain.gain.linearRampToValueAtTime(target, time + secondsPerLine);
              activeVoice.vol = target;
            } else if (fx.num === 'EC' || fx.num === '0EC' || (fx.num === '0E' && fx.x === 0xC)) {
              const ticks = this.song.global.speed || this.song.global.tpl || 6;
              activeVoice.cut(time + ((fx.y || 1) / ticks) * secondsPerLine);
            }
          }
        } else if (activeVoice) {
          const ticksPerLine = this.song.global.speed || this.song.global.tpl || 6;
          // Arpeggio on ongoing note
          const arpFx = effects.find(f => (f.num === '00' || f.num === '0' || f.num === '0J' || f.num === 'J') && (f.x > 0 || f.y > 0));
          if (arpFx) {
            const tickLen = secondsPerLine / ticksPerLine;
            const baseRate = activeVoice.baseRate || activeVoice.rate;
            for (let t = 0; t < ticksPerLine; t++) {
              const semi = arpSemitone(arpFx, t, ticksPerLine, this.song.global.sourceFormat);
              const tickTime = time + t * tickLen;
              activeVoice.src.playbackRate.setValueAtTime(baseRate * Math.pow(2, semi / 12.0), tickTime);
            }
            activeVoice.isArp = true;
          } else if (activeVoice.isArp) {
            const baseRate = activeVoice.baseRate || activeVoice.rate;
            activeVoice.src.playbackRate.setValueAtTime(baseRate, time);
            activeVoice.isArp = false;
          }

          for (const fx of effects) {
            if (fx.num === '04' || fx.num === '4') {
              // vibrato on an ongoing voice keeps its note-row
              // lfo; just remember parameters for later 06 rows
              const last = this.lastVibrato.get(tIdx) || { x: 0, y: 0 };
              const vibX = fx.x || last.x, vibY = fx.y || last.y;
              if (vibX > 0 || vibY > 0) {
                this.lastVibrato.set(tIdx, { x: vibX, y: vibY });
              }
            } else if (fx.num === '01' || fx.num === '1') {
              // Portamento up continuous
              const currentRate = activeVoice.baseRate || activeVoice.rate;
              const newRate = currentRate * (1 + fx.val * 0.005);
              activeVoice.src.playbackRate.linearRampToValueAtTime(newRate, time + secondsPerLine);
              activeVoice.rate = newRate;
              activeVoice.baseRate = newRate;
            } else if (fx.num === '02' || fx.num === '2') {
              // Portamento down continuous
              const currentRate = activeVoice.baseRate || activeVoice.rate;
              const newRate = currentRate * Math.max(0.05, 1 - fx.val * 0.005);
              activeVoice.src.playbackRate.linearRampToValueAtTime(newRate, time + secondsPerLine);
              activeVoice.rate = newRate;
              activeVoice.baseRate = newRate;
            } else if (fx.num === '03' || fx.num === '3') {
              if (activeVoice.targetRate) {
                let portaSpeed = fx.val;
                if (portaSpeed === 0) portaSpeed = this.lastTonePortaSpeed.get(tIdx) || 16;
                else this.lastTonePortaSpeed.set(tIdx, portaSpeed);
                const glideTime = (portaSpeed >= 0xE0) ? 0.005 : Math.max(0.01, Math.min(secondsPerLine, (secondsPerLine * 32.0) / Math.max(1, portaSpeed)));
                try {
                  activeVoice.src.playbackRate.cancelScheduledValues(time);
                  activeVoice.src.playbackRate.setValueAtTime(activeVoice.rate, time);
                  activeVoice.src.playbackRate.linearRampToValueAtTime(activeVoice.targetRate, time + glideTime);
                } catch (e) {}
                activeVoice.rate = activeVoice.targetRate;
                activeVoice.baseRate = activeVoice.targetRate;
              }
            } else if (fx.num === '0A' || fx.num === 'A' || fx.num === '05' || fx.num === '5' || fx.num === '06' || fx.num === '6') {
              // Volume slide continuous on running voice
              let slideX = fx.x;
              let slideY = fx.y;
              if (slideX === 0 && slideY === 0) {
                const last = this.lastVolSlide.get(tIdx);
                if (last) { slideX = last.x; slideY = last.y; }
              } else {
                this.lastVolSlide.set(tIdx, { x: slideX, y: slideY });
              }

              if (slideX > 0 || slideY > 0) {
                const divisor = (fx.valStr && fx.valStr.length > 2) ? 255.0 : 64.0;
                const delta = ((slideX > 0 ? slideX : -slideY) * Math.max(1, ticksPerLine - 1)) / divisor;
                const startVol = activeVoice.vol ?? 1.0;
                const targetVol = Math.max(0.0, Math.min(1.0, startVol + delta));
                if (targetVol <= 0.001) {
                  const fadeDuration = Math.max(0.005, (startVol / Math.max(0.001, Math.abs(delta))) * secondsPerLine);
                  const stopAt = time + Math.min(secondsPerLine, fadeDuration);
                  try {
                    activeVoice.gain.gain.cancelScheduledValues(time);
                    activeVoice.gain.gain.setValueAtTime(Math.max(0.0001, startVol), time);
                    activeVoice.gain.gain.linearRampToValueAtTime(0.0001, Math.max(time + 0.005, stopAt));
                    activeVoice.src.stop(Math.max(time + 0.008, stopAt + 0.003));
                  } catch (e) {}
                  activeVoice.vol = 0;
                } else {
                  try {
                    activeVoice.gain.gain.cancelScheduledValues(time);
                    activeVoice.gain.gain.setValueAtTime(Math.max(0.0001, startVol), time);
                    activeVoice.gain.gain.linearRampToValueAtTime(targetVol, time + secondsPerLine);
                  } catch (e) {}
                  activeVoice.vol = targetVol;
                }
              }
            } else if (fx.num === '0C' || fx.num === 'C') {
              // Set volume
              const targetVol = (Math.min(64, fx.val) / 64.0) * (activeVoice.sample ? activeVoice.sample.volume : 1.0);
              activeVoice.gain.gain.setValueAtTime(targetVol, time);
              activeVoice.vol = targetVol;
            } else if (fx.num === '08' || fx.num === '8') {
              // Set panning
              if (activeVoice.panner) {
                const panVal = Math.max(-1, Math.min(1, (fx.val - 128) / 128.0));
                activeVoice.panner.pan.setValueAtTime(panVal, time);
              }
            } else if (fx.num === 'EC' || fx.num === '0EC' || fx.num === '14' || (fx.num === '0E' && fx.x === 0xC)) {
              // Note cut
              const cutTicks = (fx.num === '14') ? (fx.val || 1) : (fx.y || 1);
              const cutTime = time + (cutTicks / ticksPerLine) * secondsPerLine;
              try {
                activeVoice.gain.gain.cancelScheduledValues(cutTime);
                activeVoice.gain.gain.setValueAtTime(activeVoice.vol ?? 1.0, cutTime);
                activeVoice.gain.gain.linearRampToValueAtTime(0.0001, cutTime + 0.003);
                activeVoice.src.stop(cutTime + 0.003);
              } catch (e) {}
            } else if (fx.num === 'E1' || fx.num === '0E1' || (fx.num === '0E' && fx.x === 1) || fx.num === '11') {
              const amt = fx.num === '11' ? (fx.val * 0.0005) : (fx.y * 0.002);
              const newRate = (activeVoice.baseRate || activeVoice.rate) * (1 + amt);
              activeVoice.src.playbackRate.setValueAtTime(newRate, time);
              activeVoice.rate = newRate;
              activeVoice.baseRate = newRate;
            } else if (fx.num === 'E2' || fx.num === '0E2' || (fx.num === '0E' && fx.x === 2) || fx.num === '12') {
              const amt = fx.num === '12' ? (fx.val * 0.0005) : (fx.y * 0.002);
              const newRate = (activeVoice.baseRate || activeVoice.rate) * Math.max(0.05, 1 - amt);
              activeVoice.src.playbackRate.setValueAtTime(newRate, time);
              activeVoice.rate = newRate;
              activeVoice.baseRate = newRate;
            } else if (fx.num === 'EA' || fx.num === '0EA' || (fx.num === '0E' && fx.x === 0xA)) {
              const newVol = Math.min(1.0, activeVoice.vol + (fx.y / 64.0));
              activeVoice.gain.gain.setValueAtTime(newVol, time);
              activeVoice.vol = newVol;
            } else if (fx.num === 'EB' || fx.num === '0EB' || (fx.num === '0E' && fx.x === 0xB)) {
              const newVol = Math.max(0.0, activeVoice.vol - (fx.y / 64.0));
              activeVoice.gain.gain.setValueAtTime(newVol, time);
              activeVoice.vol = newVol;
            } else if (fx.num === '14') {
              const cutTicks = fx.val || 1;
              const cutTime = time + (cutTicks / ticksPerLine) * secondsPerLine;
              activeVoice.gain.gain.setValueAtTime(activeVoice.vol, cutTime);
              activeVoice.gain.gain.linearRampToValueAtTime(0.0001, cutTime + 0.005);
              activeVoice.src.stop(cutTime + 0.005);
            } else if (fx.num === '0R' || fx.num === 'R' || fx.num === 'E9' || fx.num === '0E9' || (fx.num === '0E' && fx.x === 0x9)) {
              // Retrigger on ongoing active voice
              const interval = Math.max(1, (fx.num === '0R' || fx.num === 'R') ? fx.y : (fx.y || (fx.val & 0x0F)));
              const volMod = (fx.num === '0R' || fx.num === 'R') ? fx.x : 0;
              const ticksPerLine = 12;
              const tickTime = secondsPerLine / ticksPerLine;
              let currentVoiceVol = activeVoice.vol;
              const sample = activeVoice.sample;
              if (sample && sample.audioBuffer) {
                this.cutColumnVoices(tIdx,
                  activeVoice.colIndex || 0, time);
                for (let tick = 0; tick < ticksPerLine; tick += interval) {
                  const triggerTime = time + tick * tickTime;
                  const nextTriggerTime = Math.min(time + secondsPerLine, triggerTime + interval * tickTime);

                  if (tick > 0 && volMod > 0) {
                    if (volMod >= 1 && volMod <= 5) currentVoiceVol = Math.max(0.01, currentVoiceVol * (1.0 - volMod * 0.1));
                    else if (volMod === 6) currentVoiceVol = currentVoiceVol * (2.0 / 3.0);
                    else if (volMod === 7) currentVoiceVol = currentVoiceVol * 0.5;
                    else if (volMod >= 9 && volMod <= 13) currentVoiceVol = Math.min(1.0, currentVoiceVol * (1.0 + (volMod - 8) * 0.15));
                    else if (volMod === 14) currentVoiceVol = Math.min(1.0, currentVoiceVol * 1.5);
                    else if (volMod === 15) currentVoiceVol = Math.min(1.0, currentVoiceVol * 2.0);
                  }

                  const rSrc = this.ctx.createBufferSource();
                  rSrc.buffer = sample.audioBuffer;
                  rSrc.playbackRate.setValueAtTime(activeVoice.rate, triggerTime);

                  const rGain = this.ctx.createGain();
                  rGain.gain.setValueAtTime(currentVoiceVol, triggerTime);
                  rGain.gain.setValueAtTime(currentVoiceVol, Math.max(triggerTime, nextTriggerTime - 0.003));
                  rGain.gain.linearRampToValueAtTime(0.0001, nextTriggerTime);

                  rSrc.connect(rGain);
                  if (activeVoice.panner) rGain.connect(activeVoice.panner);
                  else rGain.connect(trackNode.input);

                  rSrc.start(triggerTime, 0);
                  rSrc.stop(nextTriggerTime);

                  this.activeVoices.get(tIdx).push({
                    src: rSrc, gain: rGain, panner: activeVoice.panner, stopTime: nextTriggerTime,
                    rate: activeVoice.rate, vol: currentVoiceVol, sample,
                    colIndex: activeVoice.colIndex || 0,
                    instIdx: activeVoice.instIdx, trackIdx: tIdx
                  });
                }
              }
            }
          }
        }
      }
    } catch (trackErr) {
        console.error(`Error scheduling track ${tIdx} at line ${lineIdx}:`, trackErr);
      }
    });
  }

  // sequence end (natural, or a jump that ends the song):
  // stop scheduling past the end and fire onSongEnd once when
  // the last scheduled line finishes sounding (nextNoteTime
  // is that moment; we schedule ahead).
  _fireSongEnd() {
    if (this._songEnded) return;
    this._songEnded = true;
    const delayMs = Math.max(0,
      (this.nextNoteTime - (this.ctx ? this.ctx.currentTime : 0)) * 1000);
    if (this._songEndTimer) clearTimeout(this._songEndTimer);
    this._songEndTimer = setTimeout(() => {
      this._songEndTimer = null;
      if (this.isPlaying && this.onSongEnd) this.onSongEnd();
    }, delayMs);
  }

  advanceLine() {
    const speed = this.song.global.speed || this.song.global.tpl;
    const secondsPerLine = (this.song.global.isTrackerTiming && speed)
      ? ((2.5 / this.song.global.bpm) * speed)
      : (60.0 / (this.song.global.bpm * this.song.global.lpb));
    this.nextNoteTime += secondsPerLine;

    // 1. Process Pattern Delay (0EEx / ZE)
    if (this.patternDelayRemaining > 0) {
      this.patternDelayRemaining--;
      return;
    }

    // 2. Process Scheduled Jumps (0Bxx, 0Dxx, or Pattern Loop jump)
    if (this.scheduledJump) {
      const jump = this.scheduledJump;
      this.scheduledJump = null;
      const prevSeq = this.currentSeqIndex;
      // song-end via jump (oz, Dec 12 2026): modules commonly
      // end with a backward 0Bxx to their loop point, and a 0Dxx
      // break in the final pattern targets past the sequence
      // end. wrapping those with % length restarted the song
      // even with player repeat off/all. in 'stop' mode a
      // position jump to the current-or-earlier sequence, or
      // any jump/break past the end, IS the song ending: fire
      // onSongEnd so the queue advances/stops. in 'loop' mode
      // (tracker LOOP: SONG, repeat one) the module's loop
      // point is honoured exactly as before. forward position
      // jumps and pattern loops are ordinary structure, never
      // an ending.
      const seqLen = this.song.sequence.length;
      const jumpEndsSong = this.songEndMode === 'stop' && seqLen > 0 &&
        jump.kind !== 'pattern-loop' &&
        (jump.seq >= seqLen ||
          (jump.kind === 'position' && jump.seq <= prevSeq));
      if (jumpEndsSong) {
        this.currentSeqIndex = 0;
        this.currentLineIndex = 0;
        this.trackLoopStart.clear();
        this.trackLoopCount.clear();
        this._fireSongEnd();
        return;
      }
      this.currentSeqIndex = jump.seq % seqLen;
      this.currentLineIndex = jump.line;
      if (this.currentSeqIndex !== prevSeq) {
        this.trackLoopStart.clear();
        this.trackLoopCount.clear();
      }
      return;
    }

    const entry = this.song.sequence[this.currentSeqIndex];
    const patIdx = typeof entry === 'number' ? entry : (entry ? entry.pattern : 0);
    const pat = this.song.patterns[patIdx];
    const numLines = pat ? pat.numberOfLines : 64;

    this.currentLineIndex++;
    if (this.currentLineIndex >= numLines) {
      this.currentLineIndex = 0;
      this.trackLoopStart.clear();
      this.trackLoopCount.clear();

      if (this.loopMode === 'pattern') {
        // Continuous pattern loop: stay on currentSeqIndex
        return;
      }

      if (this.loopMode === 'range' && this.loopRange && this.song.sequence.length > 0) {
        const start = Math.max(0, Math.min(this.song.sequence.length - 1, Math.min(this.loopRange.start, this.loopRange.end)));
        const end = Math.max(0, Math.min(this.song.sequence.length - 1, Math.max(this.loopRange.start, this.loopRange.end)));
        this.currentSeqIndex++;
        if (this.currentSeqIndex > end || this.currentSeqIndex < start) {
          this.currentSeqIndex = start;
        }
        return;
      }

      this.currentSeqIndex++;
      if (this.currentSeqIndex >= this.song.sequence.length) {
        this.currentSeqIndex = 0;
        if (this.songEndMode === 'stop') this._fireSongEnd();
      }
    }
  }

  setLoopMode(mode) {
    if (['song', 'pattern', 'range'].includes(mode)) {
      this.loopMode = mode;
    }
  }

  setLoopRange(start, end) {
    this.loopRange = {
      start: Math.max(0, parseInt(start, 10) || 0),
      end: Math.max(0, parseInt(end, 10) || 0)
    };
  }

  getLastActiveVoice(trackIndex) {
    const list = this.activeVoices.get(trackIndex);
    if (!list || list.length === 0) return null;
    return list[list.length - 1];
  }

  // cut only one note column's voices on a track; sibling
  // columns (and their scheduled-ahead voices) keep ringing.
  cutColumnVoices(trackIndex, colIndex, time) {
    const voices = this.activeVoices.get(trackIndex);
    if (!voices || !voices.length) return;
    const mine = voices.filter(
      (v) => (v.colIndex || 0) === (colIndex || 0));
    if (!mine.length) return;
    const rest = voices.filter(
      (v) => (v.colIndex || 0) !== (colIndex || 0));
    this.activeVoices.set(trackIndex, mine);
    this.cutTrackVoices(trackIndex, time);
    this.activeVoices.set(trackIndex, rest);
  }

  cutTrackVoices(trackIndex, time) {
    const voices = this.activeVoices.get(trackIndex);
    if (voices && voices.length > 0) {
      const cutTime = Math.max(time, this.ctx ? this.ctx.currentTime : 0);
      for (const v of voices) {
        v.isStopped = true;
        try {
          if (v.isSynth && v.cut) {
            // hard cut: all oscillators, not just src (osc1)
            v.cut(cutTime);
            continue;
          }
          // 3ms quick fade to prevent click/pop while guaranteeing voice termination
          v.gain.gain.cancelScheduledValues(cutTime);
          v.gain.gain.setValueAtTime(v.vol ?? 1.0, cutTime);
          v.gain.gain.linearRampToValueAtTime(0.0001, cutTime + 0.003);
          // stop at cut time, never at a later scheduled
          // stopTime: a voice scheduled ahead (hidden-tab
          // lookahead) must not resurrect after stop/panic.
          v.src.stop(cutTime + 0.003);
          if (v.lfoNodes) {
            for (const lfo of v.lfoNodes) {
              try { lfo.stop(cutTime + 0.003); } catch (e) {}
            }
          }
        } catch (e) {
          // Already stopped
        }
      }
      this.activeVoices.set(trackIndex, []);
    }
  }

  cutAllVoices() {
    const t = this.ctx ? this.ctx.currentTime : 0;
    for (const [tIdx] of this.activeVoices.entries()) {
      this.cutTrackVoices(tIdx, t);
    }
    this.activeVoices.clear();
  }

  jumpTo(seqIndex, lineIndex = 0) {
    this.currentSeqIndex = Math.max(0, Math.min(this.song.sequence.length - 1, seqIndex));
    this.currentLineIndex = Math.max(0, lineIndex);
    this.cutAllVoices();
    if (this.onPositionChange) {
      this.onPositionChange({
        sequenceIndex: this.currentSeqIndex,
        patternIndex: this.song ? this.song.getSequencePattern(this.currentSeqIndex) : 0,
        lineIndex: this.currentLineIndex
      });
    }
  }
}
