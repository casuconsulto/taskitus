// spc player host: chunked main-thread rendering into the shared
// master chain (analyser/visualizer + background media route).
// proof-stage scheduling: 0.25s chunks rendered ahead; the engine
// core is deterministic and worklet-ready (no dom/audio deps).
// documented path: move render loop to audioworklet (spec §6).
import { SpcEngine, SPC_SAMPLE_RATE } from './spc-core.js?v=wave-center-1';

export class SpcPlayer {
  constructor(audioEngine, bytes, fileName = '') {
    this.audio = audioEngine;
    this.bytes = bytes;
    this.fileName = fileName;
    this.engine = new SpcEngine();
    this.metadata = this.engine.load(bytes);
    this.playing = false;
    this.position = 0; // seconds rendered
    this.sources = [];
    this.timer = null;
    this.nextTime = 0;
    this.gain = null;
    this.onEnded = null;
    this._endedFired = false;
    this.onStateChange = null;
    // stage mute/solo (oz dec 21): host-owned so seek (which
    // recreates the engine) reapplies instead of forgetting.
    this.mutedVoices = new Set();
    this.soloVoices = new Set();
  }

  get duration() {
    const m = this.metadata || {};
    return (m.durationSeconds || 0) + (m.fadeSeconds || 0);
  }

  async play() {
    await this.audio.init();
    if (this.playing) return;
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
      const frames = Math.round(seconds * SPC_SAMPLE_RATE);
      const pcm = this.engine.render(frames);
      // duration/fade policy from id666/xid6 metadata
      const m = this.metadata || {};
      if (m.durationSeconds) {
        for (let i = 0; i < frames; i++) {
          const t = this.position + i / SPC_SAMPLE_RATE;
          let g = 1;
          if (t > m.durationSeconds) {
            g = m.fadeSeconds
              ? Math.max(0, 1 - (t - m.durationSeconds) / m.fadeSeconds)
              : 0;
          }
          pcm[i * 2] *= g; pcm[i * 2 + 1] *= g;
        }
      }
      const buffer = ctx.createBuffer(2, frames, SPC_SAMPLE_RATE);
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
      if (this.duration && !this._endedFired &&
          this.position >= this.duration + 0.25) {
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
    // rendered-ahead audio is discarded; rewind position by the
    // scheduled-but-unplayed tail approximately via nextTime.
    if (this.audio.ctx) {
      const tail = Math.max(0, this.nextTime - this.audio.ctx.currentTime);
      this.position = Math.max(0, this.position - tail);
      // engine state already advanced past pause point by tail;
      // exact pause needs snapshot/restore (spec §5) — restart
      // + fast-forward keeps position honest.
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
    this.engine = new SpcEngine();
    this.metadata = this.engine.load(this.bytes);
    this.applyVoiceGates();
    // fast-forward in 1s slices (deterministic, no audio)
    let remaining = Math.max(0, seconds);
    while (remaining > 0) {
      const step = Math.min(1, remaining);
      this.engine.render(Math.round(step * SPC_SAMPLE_RATE));
      remaining -= step;
    }
    this.position = Math.max(0, seconds);
    if (wasPlaying) {
      this.playing = true;
      this.nextTime = this.audio.ctx.currentTime + 0.06;
      this.schedule();
      this.timer = setInterval(() => this.schedule(), 50);
    }
  }

  applyVoiceGates() {
    for (let v = 0; v < 8; v++) {
      const gated = this.mutedVoices.has(v) ||
        (this.soloVoices.size > 0 && !this.soloVoices.has(v));
      this.engine.setVoiceMuted(v, gated);
    }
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
