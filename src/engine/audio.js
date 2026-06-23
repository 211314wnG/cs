// audio.js
// All sound effects are SYNTHESISED at runtime with the Web Audio API, so the
// game ships with zero audio asset files. A shared reverb (convolver) gives
// gunshots a subtle indoor/outdoor tail, and a distance model attenuates
// enemy fire heard from far away.

export class AudioManager {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.reverb = null;
    this.enabled = true;
    this._noiseBuffer = null;
    this._samples = {};   // name -> decoded AudioBuffer (real recorded SFX)
  }

  /**
   * Create the AudioContext. May be called during the loading screen (before a
   * user gesture) — the context starts suspended and is resumed on `resume()`.
   */
  _ensureContext() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(this.ctx.destination);

    // Reverb send for spatial "room" tail.
    this.reverb = this.ctx.createConvolver();
    this.reverb.buffer = this._makeImpulse(1.6, 2.4);
    const reverbGain = this.ctx.createGain();
    reverbGain.gain.value = 0.18;
    this.reverb.connect(reverbGain).connect(this.master);
    this._reverbSend = this.reverb;

    this._noiseBuffer = this._makeNoise(1.0);
  }

  /** Must be called from a user gesture to actually start audio output. */
  init() { this._ensureContext(); }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  /** Fetch + decode a real recorded sound file (e.g. ak47_shot.wav). */
  async preloadSample(url, name) {
    this._ensureContext();
    try {
      const res = await fetch(url);
      const arr = await res.arrayBuffer();
      this._samples[name] = await this.ctx.decodeAudioData(arr);
    } catch (e) {
      console.warn('audio sample failed:', name, e);
    }
  }

  /** Play a decoded sample through master (+optional reverb), with gain/pitch. */
  _playSample(name, { gain = 1, rate = 1, reverb = true } = {}) {
    const buf = this._samples[name];
    if (!buf) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(g);
    g.connect(this.master);
    if (reverb) g.connect(this._reverbSend);
    src.start();
    return true;
  }

  setVolume(v) {
    if (this.master) this.master.gain.value = v;
  }

  // --- buffer helpers -----------------------------------------------------

  _makeNoise(seconds) {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  _makeImpulse(seconds, decay) {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  _noiseSource() {
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    return src;
  }

  /** Distance-based gain (used for enemy fire). 0..1 */
  _distanceGain(distance) {
    return 1 / (1 + (distance / 8) * (distance / 8));
  }

  // --- effects ------------------------------------------------------------

  /** Player rifle shot: punchy low body + bright crack + reverb tail. */
  gunshot() {
    if (!this.ctx || !this.enabled) return;
    // Prefer the real recorded AK47 sample when available.
    if (this._playSample('gun', { gain: 0.9, rate: 0.97 + Math.random() * 0.06 })) return;
    const now = this.ctx.currentTime;

    // Low-end "thump"
    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.12);
    oGain.gain.setValueAtTime(0.9, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(oGain).connect(this.master);
    osc.start(now); osc.stop(now + 0.2);

    // Bright noise crack
    const src = this._noiseSource();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'highpass';
    bp.frequency.value = 1200;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.8, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    src.connect(bp).connect(nGain);
    nGain.connect(this.master);
    nGain.connect(this._reverbSend);
    src.start(now); src.stop(now + 0.16);
  }

  /** Enemy rifle shot, attenuated and slightly detuned by distance. */
  enemyShot(distance = 10) {
    if (!this.ctx || !this.enabled) return;
    const g0 = this._distanceGain(distance);
    // Real sample, attenuated by distance and pitched down a touch.
    if (this._playSample('gun', { gain: 0.55 * g0, rate: 0.82 })) return;
    const now = this.ctx.currentTime;
    const g = g0;
    const src = this._noiseSource();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 900 + Math.max(0, 600 - distance * 20);
    bp.Q.value = 0.7;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.6 * g, now);
    nGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.12);
    src.connect(bp).connect(nGain);
    nGain.connect(this.master);
    nGain.connect(this._reverbSend);
    src.start(now); src.stop(now + 0.14);
  }

  /** Metallic shell casing bouncing on concrete. */
  shellDrop() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime + Math.random() * 0.05;
    for (let i = 0; i < 2; i++) {
      const o = this.ctx.createOscillator();
      const gg = this.ctx.createGain();
      o.type = 'triangle';
      o.frequency.value = 2200 + Math.random() * 1800;
      const tt = now + i * 0.07;
      gg.gain.setValueAtTime(0.0001, tt);
      gg.gain.linearRampToValueAtTime(0.08, tt + 0.004);
      gg.gain.exponentialRampToValueAtTime(0.0001, tt + 0.09);
      o.connect(gg).connect(this.master);
      o.start(tt); o.stop(tt + 0.1);
    }
  }

  /** Reload click-clack (mag out / mag in / charging handle). */
  reload() {
    if (!this.ctx || !this.enabled) return;
    const clicks = [0.0, 0.25, 0.7, 1.0];
    clicks.forEach((delay, idx) => {
      const now = this.ctx.currentTime + delay;
      const src = this._noiseSource();
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = idx % 2 ? 1800 : 700;
      bp.Q.value = 3;
      const gg = this.ctx.createGain();
      gg.gain.setValueAtTime(0.0001, now);
      gg.gain.linearRampToValueAtTime(0.25, now + 0.005);
      gg.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
      src.connect(bp).connect(gg).connect(this.master);
      src.start(now); src.stop(now + 0.08);
    });
  }

  /** Explosion when a robot is destroyed. */
  explosion(distance = 6) {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const g = this._distanceGain(distance);
    const src = this._noiseSource();
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, now);
    lp.frequency.exponentialRampToValueAtTime(120, now + 0.5);
    const gg = this.ctx.createGain();
    gg.gain.setValueAtTime(0.9 * g, now);
    gg.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    src.connect(lp).connect(gg);
    gg.connect(this.master);
    gg.connect(this._reverbSend);
    src.start(now); src.stop(now + 0.65);

    // sub boom
    const o = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(90, now);
    o.frequency.exponentialRampToValueAtTime(30, now + 0.4);
    og.gain.setValueAtTime(0.8 * g, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    o.connect(og).connect(this.master);
    o.start(now); o.stop(now + 0.5);
  }

  /** Bullet impact spark on metal. */
  hit() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const src = this._noiseSource();
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3000;
    const gg = this.ctx.createGain();
    gg.gain.setValueAtTime(0.25, now);
    gg.gain.exponentialRampToValueAtTime(0.0005, now + 0.05);
    src.connect(hp).connect(gg).connect(this.master);
    src.start(now); src.stop(now + 0.06);
  }

  /** Player takes damage — short low whump + filtered noise. */
  playerHurt() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const gg = this.ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(220, now);
    o.frequency.exponentialRampToValueAtTime(70, now + 0.18);
    gg.gain.setValueAtTime(0.3, now);
    gg.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    o.connect(gg).connect(this.master);
    o.start(now); o.stop(now + 0.22);
  }

  /** Robot footstep (soft thud), attenuated by distance. */
  footstep(distance = 5) {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const g = this._distanceGain(distance) * 0.5;
    const o = this.ctx.createOscillator();
    const gg = this.ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(120, now);
    o.frequency.exponentialRampToValueAtTime(55, now + 0.1);
    gg.gain.setValueAtTime(0.25 * g, now);
    gg.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    o.connect(gg).connect(this.master);
    o.start(now); o.stop(now + 0.13);
  }

  /** UI confirm beep. */
  ui() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const gg = this.ctx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(660, now);
    o.frequency.linearRampToValueAtTime(880, now + 0.08);
    gg.gain.setValueAtTime(0.0001, now);
    gg.gain.linearRampToValueAtTime(0.15, now + 0.01);
    gg.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    o.connect(gg).connect(this.master);
    o.start(now); o.stop(now + 0.13);
  }
}
