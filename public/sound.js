// Synthesised plastic sounds (no audio files). Browsers only allow audio after a user gesture, so the first
// click or key press unlocks it; OBS browser sources may autoplay.
export class Sound {
  constructor() {
    this.ctx = null; this.muted = /[?&]mute\b/.test(location.search); this.lastClick = 0;
    const unlock = () => this.unlock();
    addEventListener('pointerdown', unlock); addEventListener('keydown', unlock);
    this.unlock();
  }
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      this.ctx = new AC();
      const lim = this.ctx.createDynamicsCompressor(); lim.threshold.value = -12; lim.ratio.value = 12; lim.attack.value = 0.002; lim.release.value = 0.12;
      this.master = this.ctx.createGain(); this.master.gain.value = this.muted ? 0 : 0.6;
      this.master.connect(lim); lim.connect(this.ctx.destination);
      const n = this.ctx.sampleRate; this.noise = this.ctx.createBuffer(1, n, n);
      const d = this.noise.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }
  get ok() { return this.ctx && this.ctx.state === 'running' && !this.muted; }
  setMuted(m) { this.muted = m; if (this.master) this.master.gain.value = m ? 0 : 0.6; }

  burst(freq, q, dur, gain, delay = 0) {
    const t = this.ctx.currentTime + delay, src = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    src.buffer = this.noise; src.playbackRate.value = 0.8 + Math.random() * 0.4;
    f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    src.connect(f).connect(g).connect(this.master); src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.02);
  }
  ping(f0, dur, gain, delay = 0, type = 'triangle') {
    const t = this.ctx.currentTime + delay, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f0 * 0.7, t + dur);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }
  /** a brick pressed onto studs: a sharp plastic snap */
  click(strength = 1) {
    if (!this.ok) return; const now = this.ctx.currentTime; if (now - this.lastClick < 0.025) return; this.lastClick = now;
    const p = 0.85 + Math.random() * 0.3;
    this.burst(3800 * p, 4, 0.035, 0.5 * strength);
    this.burst(1500 * p, 6, 0.05, 0.22 * strength);
    this.ping(2300 * p, 0.03, 0.05 * strength);
  }
  /** a loose brick hitting the wooden desk */
  clack(strength = 1) {
    if (!this.ok) return; const now = this.ctx.currentTime; if (now - (this.lastClack || 0) < 0.02) return; this.lastClack = now; const p = 0.75 + Math.random() * 0.5;
    this.burst(2200 * p, 3, 0.05, 0.3 * strength);
    this.burst(700 * p, 5, 0.07, 0.2 * strength);
  }
  /** the whole model shaking just before it falls apart */
  rumble(dur = 0.8) {
    if (!this.ok) return;
    for (let i = 0; i < dur / 0.03; i++) this.burst(1800 + Math.random() * 2500, 5, 0.03, 0.05 + 0.1 * i * 0.03 / dur, i * 0.03 + Math.random() * 0.01);
  }
  /** finished: a little rising arpeggio */
  tada() {
    if (!this.ok) return;
    [523, 659, 784, 1047].forEach((f, i) => { this.ping(f, 0.5, 0.07, i * 0.09, 'sine'); this.ping(f * 2, 0.25, 0.02, i * 0.09, 'triangle'); });
  }
}
