// vgm player host: chunked main-thread rendering into shared
// master chain, same proof-stage shape as spc/gbs/nsf players.
// core is deterministic and worklet-ready (no dom/audio deps).
// one track per file; duration is intrinsic (total + one loop
// replay, see vgm-core), seek = restart + fast-forward.
import { VgmEngine, VGM_SAMPLE_RATE } from './vgm-core.js?v=inst-1';

export class VgmPlayer {
  constructor(audioEngine, bytes, fileName = '') {
    this.audio = audioEngine;
    this.bytes = bytes;
    this.fileName = fileName;
    this.engine = new VgmEngine();
    this.metadata = this.engine.load(bytes);
    this.playing = false;
    this.position = 0;
    this.sources = [];
    this.timer = null;
    this.nextTime = 0;
    this.gain = null;
    this.onEnded = null;
    this._endedFired = false;
    this.onStateChange = null;
    this.mutedVoices = new Set();
    this.soloVoices = new Set();
    // only used if the header carries no total-samples length.
    this.policySeconds = 0;
  }

  get duration() {
    return this.metadata.durationSeconds || this.policySeconds || 0;
  }

  async play() {
    await this.audio.init();
    if (this.playing) return;
    if (this.engine.ended) this.seek(0);
    const ctx = this.audio.ctx;
    if (!this.gain) {
      this.gain = ctx.createGain();
      this.gain.connect(this.audio.masterGain);
    }
    this.gain.gain.setValueAtTime(1, ctx.currentTime);
    this.playing = true;
    this._endedFired = false;
    this.nextTime = ctx.currentTime + 0.06;
    this.schedule();
    this.timer = setInterval(() => this.schedule(), 50);
    if (this.onStateChange) this.onStateChange(true);
  }

  schedule() {
    if (!this.playing) return;
    const ctx = this.audio.ctx;
    const ahead = document.hidden ? 2.5 : 0.6;
    // visible chunks small: stage history/meters advance in
    // 50ms steps instead of 250ms jumps (oz chunky viz);
    // hidden keeps 250ms chunks under throttled timers.
    const seconds = document.hidden ? 0.25 : 0.05;
    while (this.nextTime < ctx.currentTime + ahead) {
      const frames = Math.round(seconds * VGM_SAMPLE_RATE);
      const pcm = this.engine.render(frames);
      const buffer = ctx.createBuffer(2, frames, VGM_SAMPLE_RATE);
      const left = buffer.getChannelData(0);
      const right = buffer.getChannelData(1);
      for (let i = 0; i < frames; i++) {
        left[i] = pcm[i * 2]; right[i] = pcm[i * 2 + 1];
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(this.gain);
      src.start(this.nextTime);
      this.sources.push(src);
      src.onended = () => {
        this.sources = this.sources.filter((s) => s !== src);
      };
      this.nextTime += seconds;
      this.position += seconds;
      if (!this._endedFired &&
          ((this.duration && this.position >= this.duration + 0.25) ||
           (this.engine.ended && this.duration &&
            this.position >= this.duration))) {
        this.stop();
        this._endedFired = true;
        if (this.onEnded) this.onEnded();
        return;
      }
    }
  }

  pause() {
    this.playing = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const src of this.sources) {
      try { src.stop(); } catch (e) {}
    }
    this.sources = [];
    if (this.audio.ctx) {
      const tail = Math.max(0, this.nextTime - this.audio.ctx.currentTime);
      this.position = Math.max(0, this.position - tail);
      this.seek(this.position);
    }
    if (this.onStateChange) this.onStateChange(false);
  }

  stop() {
    this.pause();
    this.seek(0);
  }

  seek(seconds) {
    this._endedFired = false;
    const wasPlaying = this.playing;
    if (wasPlaying) {
      this.playing = false;
      if (this.timer) clearInterval(this.timer);
      for (const src of this.sources) {
        try { src.stop(); } catch (e) {}
      }
      this.sources = [];
    }
    const target = Math.max(0,
      this.duration ? Math.min(seconds, this.duration) : seconds);
    this.engine = new VgmEngine();
    this.metadata = this.engine.load(this.bytes);
    this.applyVoiceGates();
    let remaining = target;
    while (remaining > 0) {
      const step = Math.min(1, remaining);
      this.engine.render(Math.round(step * VGM_SAMPLE_RATE));
      remaining -= step;
    }
    this.position = target;
    if (wasPlaying) {
      this.playing = true;
      this.nextTime = this.audio.ctx.currentTime + 0.06;
      this.schedule();
      this.timer = setInterval(() => this.schedule(), 50);
    }
  }

  applyVoiceGates() {
    for (let v = 0; v < this.engine.voiceCount(); v++) {
      const gated = this.mutedVoices.has(v) ||
        (this.soloVoices.size > 0 && !this.soloVoices.has(v));
      this.engine.setVoiceMuted(v, gated);
    }
    // solo lives in the host set; mirror into engine.
    this.engine.solo = new Set(this.soloVoices);
  }
  setVoiceMuted(v, muted) {
    if (muted) this.mutedVoices.add(v);
    else this.mutedVoices.delete(v);
    this.applyVoiceGates();
  }
  setVoiceSolo(v, solo) {
    if (solo) this.soloVoices.add(v);
    else this.soloVoices.delete(v);
    this.applyVoiceGates();
  }
  voiceMuted(v) { return this.mutedVoices.has(v); }
  voiceSoloed(v) { return this.soloVoices.has(v); }
  voiceSnapshot() { return this.engine.voiceSnapshot(); }
  voiceMeters() { return this.engine.voices.map((v) => v.meter); }

  dispose() {
    this.pause();
    if (this.gain) { try { this.gain.disconnect(); } catch (e) {} }
    this.gain = null;
  }
}
