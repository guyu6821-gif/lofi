/* ==========================================================================
   audio.js — everything you hear is synthesised in the browser.
   A slow lofi loop (tape-warm e-piano, soft drums, vinyl crackle) plus a
   gentle engine / wind bed.  No audio files, no network calls.
   ========================================================================== */

const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);   // midi → Hz

export class Soundscape {
  constructor() {
    this.ctx = null;
    this.started = false;
    this.musicGain = null;
    this.engineGain = null;
    this.musicVol = 0.7;
    this.engineVol = 0.35;
    this.muted = false;
    this.timer = null;
    this.step = 0;
    this.nextTime = 0;
    this.bpm = 72;
    this.speedNorm = 0;
  }

  async start() {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') await this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC({ latencyHint: 'playback' });
    this.ctx = ctx;

    // master chain: tape warmth → limiter → out
    const master = ctx.createGain();
    master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.knee.value = 12;
    comp.ratio.value = 3;
    comp.attack.value = 0.02;
    comp.release.value = 0.35;
    const shaper = ctx.createWaveShaper();
    shaper.curve = softClip(1.6);
    shaper.oversample = '2x';
    master.connect(shaper);
    shaper.connect(comp);
    comp.connect(ctx.destination);
    this.master = master;

    // music bus with a lazy low-pass for that tape feel
    const mGain = ctx.createGain();
    mGain.gain.value = 0;
    const mLP = ctx.createBiquadFilter();
    mLP.type = 'lowpass';
    mLP.frequency.value = 4600;
    mLP.Q.value = 0.4;
    mGain.connect(mLP);
    mLP.connect(master);
    this.musicGain = mGain;
    this.musicLP = mLP;

    // engine bus
    const eGain = ctx.createGain();
    eGain.gain.value = 0;
    const eLP = ctx.createBiquadFilter();
    eLP.type = 'lowpass';
    eLP.frequency.value = 620;
    eGain.connect(eLP);
    eLP.connect(master);
    this.engineGain = eGain;
    this.engineLP = eLP;

    this.buildNoise();
    this.buildVinyl();
    this.buildEngine();

    this.musicGain.gain.setTargetAtTime(this.muted ? 0 : this.musicVol * 0.30, ctx.currentTime, 1.4);
    this.engineGain.gain.setTargetAtTime(this.muted ? 0 : this.engineVol * 0.16, ctx.currentTime, 1.2);

    this.started = true;
    this.nextTime = ctx.currentTime + 0.15;
    this.step = 0;
    this.timer = setInterval(() => this.schedule(), 40);
    if (ctx.state === 'suspended') await ctx.resume();
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend();
  }

  setMuted(muted) {
    this.muted = muted;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.musicGain.gain.setTargetAtTime(muted ? 0 : this.musicVol * 0.30, t, 0.35);
    this.engineGain.gain.setTargetAtTime(muted ? 0 : this.engineVol * 0.16, t, 0.35);
  }

  setMusicVol(v) {
    this.musicVol = v;
    if (!this.ctx) return;
    this.musicGain.gain.setTargetAtTime(this.muted ? 0 : v * 0.30, this.ctx.currentTime, 0.2);
  }

  setEngineVol(v) {
    this.engineVol = v;
    if (!this.ctx) return;
    this.engineGain.gain.setTargetAtTime(this.muted ? 0 : v * 0.16, this.ctx.currentTime, 0.2);
  }

  /* driving the engine bed */
  drive(speed01, throttle) {
    this.speedNorm = speed01;
    if (!this.ctx || !this.engineOsc) return;
    const t = this.ctx.currentTime;
    const f = 46 + speed01 * 74 + throttle * 12;
    this.engineOsc.frequency.setTargetAtTime(f, t, 0.12);
    this.engineSub.frequency.setTargetAtTime(f * 0.5, t, 0.12);
    this.engineLP.frequency.setTargetAtTime(360 + speed01 * 900 + throttle * 260, t, 0.2);
    this.windGain.gain.setTargetAtTime(0.02 + speed01 * 0.10, t, 0.3);
  }

  /* ── graph pieces ─────────────────────────────────────────────────────── */

  buildNoise() {
    const ctx = this.ctx;
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;

    // wind
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 900;
    bp.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.value = 0.02;
    src.connect(bp); bp.connect(g); g.connect(this.master);
    src.start();
    this.windGain = g;
  }

  buildVinyl() {
    const ctx = this.ctx;
    // crackle bed: sparse impulses
    const len = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        d[i] = (Math.random() * 2 - 1) * 0.012;
        if (Math.random() < 0.00055) {
          const amp = 0.16 + Math.random() * 0.3;
          const decay = 20 + Math.random() * 60;
          for (let k = 0; k < decay && i + k < len; k++) {
            d[i + k] += amp * Math.exp(-k / 6) * (Math.random() * 2 - 1);
          }
        }
      }
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1400;
    const g = ctx.createGain();
    g.gain.value = 0.5;
    src.connect(hp); hp.connect(g); g.connect(this.musicGain);
    src.start();
    this.vinylGain = g;
  }

  buildEngine() {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = 52;
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = 26;
    const g = ctx.createGain();
    g.gain.value = 0.5;
    o.connect(g); sub.connect(g);
    g.connect(this.engineGain);
    o.start(); sub.start();
    this.engineOsc = o;
    this.engineSub = sub;
  }

  /* ── sequencer ────────────────────────────────────────────────────────── */

  schedule() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const spb = 60 / this.bpm;
    const sixteenth = spb / 4;
    const horizon = ctx.currentTime + 0.35;

    while (this.nextTime < horizon) {
      this.playStep(this.step, this.nextTime);
      const swing = this.step % 2 === 1 ? sixteenth * 0.16 : 0;
      this.nextTime += sixteenth + swing;
      this.step++;
    }
  }

  playStep(step, t) {
    const s = step % 64;          // 4 bars of 16ths
    const bar = Math.floor(s / 16);
    const beat = s % 16;

    // ── chords: Fmaj9 · Em7 · Dm9 · Cmaj7  (two beats per chord-ish) ──
    const CHORDS = [
      [53, 57, 60, 64],   // Fmaj7
      [52, 55, 59, 62],   // Em7
      [50, 53, 57, 60],   // Dm7
      [48, 52, 55, 59],   // Cmaj7
    ];
    const chord = CHORDS[Math.floor(s / 16) % 4];

    if (beat === 0) {
      this.pad(chord, t, (60 / this.bpm) * 4 * 1.02);
    }

    // ── drums ──
    if (beat === 0 || beat === 10) this.kick(t, 0.85);
    if (beat === 8) this.kick(t, 0.55);
    if (beat === 4 || beat === 12) this.snare(t, 0.34);
    if (beat === 15 && Math.random() < 0.4) this.snare(t, 0.18);
    if (beat % 2 === 0) this.hat(t, beat % 4 === 2 ? 0.055 : 0.032);

    // ── e-piano comping ──
    if (beat === 2 || beat === 6 || beat === 11) {
      const pick = chord[(Math.random() * chord.length) | 0] + 12;
      this.keys(pick, t, 0.16);
      if (Math.random() < 0.5) this.keys(chord[0] + 12, t + 0.02, 0.1);
    }

    // ── sparse melody, pentatonic, sits on top ──
    if (beat === 0 || beat === 7 || beat === 9 || beat === 13) {
      if (Math.random() < 0.55) {
        const PENTA = [60, 62, 64, 67, 69, 72, 74, 76];
        const n = PENTA[(Math.random() * PENTA.length) | 0];
        this.bell(n + 12, t + 0.01, 0.10 + Math.random() * 0.06);
      }
    }

    // ── bass ──
    if (beat === 0 || beat === 6 || beat === 10 || beat === 14) {
      this.bass(chord[0] - 12, t, beat === 10 ? 0.16 : 0.22);
    }
  }

  /* ── voices ───────────────────────────────────────────────────────────── */

  pad(notes, t, dur) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.055, t + 0.9);
    g.gain.linearRampToValueAtTime(0.045, t + dur * 0.7);
    g.gain.linearRampToValueAtTime(0, t + dur);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, t);
    lp.frequency.linearRampToValueAtTime(1500, t + 1.2);
    lp.Q.value = 0.6;
    g.connect(lp); lp.connect(this.musicGain);

    notes.forEach((n, i) => {
      [-6, 6].forEach((cents, k) => {
        const o = ctx.createOscillator();
        o.type = k ? 'triangle' : 'sine';
        o.frequency.value = NOTE(n);
        o.detune.value = cents + (Math.random() - 0.5) * 4;
        const og = ctx.createGain();
        og.gain.value = 0.5 / notes.length;
        o.connect(og); og.connect(g);
        o.start(t);
        o.stop(t + dur + 0.05);
      });
    });
  }

  keys(note, t, vel) {
    const ctx = this.ctx;
    const f = NOTE(note);
    const car = ctx.createOscillator();
    car.type = 'sine';
    car.frequency.value = f;
    const mod = ctx.createOscillator();
    mod.type = 'sine';
    mod.frequency.value = f * 2.01;
    const modG = ctx.createGain();
    modG.gain.setValueAtTime(f * 1.6, t);
    modG.gain.exponentialRampToValueAtTime(f * 0.12, t + 0.4);
    mod.connect(modG); modG.connect(car.frequency);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 1.9);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2600;
    car.connect(g); g.connect(lp); lp.connect(this.musicGain);
    car.start(t); mod.start(t);
    car.stop(t + 2); mod.stop(t + 2);
  }

  bell(note, t, vel) {
    const ctx = this.ctx;
    const f = NOTE(note);
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = f;
    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = f * 2.004;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0006, t + 2.6);
    const g2 = ctx.createGain();
    g2.gain.value = 0.35;
    const dly = ctx.createDelay(0.6);
    dly.delayTime.value = (60 / this.bpm) * 0.75;
    const fb = ctx.createGain();
    fb.gain.value = 0.28;
    const wet = ctx.createGain();
    wet.gain.value = 0.22;
    o.connect(g); o2.connect(g2); g2.connect(g);
    g.connect(this.musicGain);
    g.connect(dly); dly.connect(fb); fb.connect(dly); dly.connect(wet); wet.connect(this.musicGain);
    o.start(t); o2.start(t);
    o.stop(t + 2.7); o2.stop(t + 2.7);
  }

  bass(note, t, vel) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = NOTE(note);
    const o2 = ctx.createOscillator();
    o2.type = 'triangle';
    o2.frequency.value = NOTE(note) * 1.002;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 1.1);
    const g2 = ctx.createGain();
    g2.gain.value = 0.2;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    o.connect(g); o2.connect(g2); g2.connect(g);
    g.connect(lp); lp.connect(this.musicGain);
    o.start(t); o2.start(t);
    o.stop(t + 1.2); o2.stop(t + 1.2);
  }

  kick(t, vel) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(112, t);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel * 0.5, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
    o.connect(g); g.connect(this.musicGain);
    o.start(t); o.stop(t + 0.36);
  }

  snare(t, vel) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1750;
    bp.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel * 0.5, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.19);
    src.connect(bp); bp.connect(g); g.connect(this.musicGain);
    src.start(t, Math.random() * 1.5, 0.22);

    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = 186;
    const og = ctx.createGain();
    og.gain.setValueAtTime(vel * 0.22, t);
    og.gain.exponentialRampToValueAtTime(0.0008, t + 0.11);
    o.connect(og); og.connect(this.musicGain);
    o.start(t); o.stop(t + 0.13);
  }

  hat(t, vel) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7400;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0006, t + 0.075);
    src.connect(hp); hp.connect(g); g.connect(this.musicGain);
    src.start(t, Math.random() * 1.6, 0.1);
  }
}

function softClip(k) {
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * k) / Math.tanh(k);
  }
  return curve;
}
