export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private skateGain: GainNode | null = null;
  private skateFilter: BiquadFilterNode | null = null;
  private clothGain: GainNode | null = null;
  private clothFilter: BiquadFilterNode | null = null;
  private padGain: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private initialized = false;
  public muted = false;

  public init(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = 0.72;
    master.connect(ctx.destination);
    this.masterGain = master;

    // 3-second seamless noise buffer for wind, skate glide, footsteps, cloth flutter
    const len = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      // Gently pink-weighted noise
      lastOut = (lastOut + 0.08 * white) / 1.08;
      data[i] = white * 0.5 + lastOut * 2.2;
    }
    this.noiseBuffer = buf;

    // 1. Continuous Layered Night Wind
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = buf;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 260;
    windFilter.Q.value = 0.85;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.015;
    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(master);
    windSrc.start();
    this.windFilter = windFilter;
    this.windGain = windGain;

    // 2. Silky Dream-Skating Low-Friction Asphalt Glide
    const skateSrc = ctx.createBufferSource();
    skateSrc.buffer = buf;
    skateSrc.loop = true;
    const skateFilter = ctx.createBiquadFilter();
    skateFilter.type = 'bandpass';
    skateFilter.frequency.value = 1150;
    skateFilter.Q.value = 3.2;
    const skateGain = ctx.createGain();
    skateGain.gain.value = 0.0;
    skateSrc.connect(skateFilter);
    skateFilter.connect(skateGain);
    skateGain.connect(master);
    skateSrc.start();
    this.skateFilter = skateFilter;
    this.skateGain = skateGain;

    // 3. Jacket Cloth Billow & Flutter
    const clothSrc = ctx.createBufferSource();
    clothSrc.buffer = buf;
    clothSrc.loop = true;
    const clothFilter = ctx.createBiquadFilter();
    clothFilter.type = 'lowpass';
    clothFilter.frequency.value = 420;
    clothFilter.Q.value = 2.0;
    const clothGain = ctx.createGain();
    clothGain.gain.value = 0.0;
    clothSrc.connect(clothFilter);
    clothFilter.connect(clothGain);
    clothGain.connect(master);
    clothSrc.start();
    this.clothFilter = clothFilter;
    this.clothGain = clothGain;

    // 4. Warm Poetic Dream Pad (blooms subtly when soaring above streetlights & rooftops!)
    const padGain = ctx.createGain();
    padGain.gain.value = 0.008;
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 680;
    padFilter.connect(padGain);
    padGain.connect(master);
    // Warm D-minor9 dreamy chord (D3, A3, E4, F4)
    const freqs = [146.83, 220.0, 329.63, 349.23];
    for (const f of freqs) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = 0.14;
      osc.connect(g);
      g.connect(padFilter);
      osc.start();
    }
    this.padGain = padGain;

    this.initialized = true;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, this.ctx.currentTime, 0.08);
    }
  }

  public playFootstep(intensity = 0.5): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 420 + Math.random() * 240;
    filter.Q.value = 1.4;

    const gain = this.ctx.createGain();
    const peak = Math.min(0.24, 0.08 + intensity * 0.14);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random() * 1.5, 0.12);
  }

  public playZipper(opening: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const duration = 0.34;

    // Rapid metallic zipper tooth clicks + resonant sweep
    const ticks = 18;
    for (let i = 0; i < ticks; i++) {
      const t = now + (i / ticks) * duration;
      const frac = i / ticks;
      const freq = opening ? 2400 - frac * 850 : 1550 + frac * 900;

      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.exponentialRampToValueAtTime(0.055, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.018);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.022);
    }

    // Metallic slider friction sweep
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 5.0;
    bp.frequency.setValueAtTime(opening ? 3200 : 1800, now);
    bp.frequency.linearRampToValueAtTime(opening ? 1700 : 3300, now + duration);

    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.001, now);
    ng.gain.linearRampToValueAtTime(0.11, now + 0.05);
    ng.gain.linearRampToValueAtTime(0.001, now + duration);

    src.connect(bp);
    bp.connect(ng);
    ng.connect(this.masterGain);
    src.start(now, 0.2, duration + 0.05);
  }

  public playWingCatch(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    // Soft deep fabric *whoomp!* as jacket catches the air
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(160, now);
    lp.frequency.exponentialRampToValueAtTime(580, now + 0.14);
    lp.frequency.exponentialRampToValueAtTime(220, now + 0.45);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.exponentialRampToValueAtTime(0.28, now + 0.09);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.5);

    src.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    src.start(now, 0.4, 0.55);
  }

  public updateContinuous(
    speed: number,
    altitude: number,
    skateBlend: number,
    flightBlend: number,
    zipOpen: number,
    carveAmount: number
  ): void {
    if (!this.ctx || !this.initialized) return;
    const now = this.ctx.currentTime;

    // Wind rush rises with airspeed and altitude
    const speedNorm = Math.min(1, speed / 26);
    const altNorm = Math.min(1, altitude / 24);
    if (this.windGain && this.windFilter) {
      const targetWind = 0.015 + speedNorm * 0.22 + flightBlend * 0.11 + altNorm * 0.08;
      this.windGain.gain.setTargetAtTime(targetWind, now, 0.12);
      this.windFilter.frequency.setTargetAtTime(220 + speedNorm * 740 + altNorm * 280, now, 0.12);
    }

    // Hypnotic smooth skating glide on asphalt
    if (this.skateGain && this.skateFilter) {
      const sVol = skateBlend * Math.min(1, speed / 18) * (0.14 + Math.abs(carveAmount) * 0.08);
      this.skateGain.gain.setTargetAtTime(sVol, now, 0.08);
      this.skateFilter.frequency.setTargetAtTime(920 + speed * 42 + Math.abs(carveAmount) * 380, now, 0.08);
    }

    // Jacket fabric billow & trailing edge ripple
    if (this.clothGain && this.clothFilter) {
      const openAir = Math.max(zipOpen * 0.5, flightBlend);
      const cVol = openAir * speedNorm * 0.16;
      this.clothGain.gain.setTargetAtTime(cVol, now, 0.1);
      this.clothFilter.frequency.setTargetAtTime(260 + speed * 26 + flightBlend * 220, now, 0.1);
    }

    // Dreamy pad swells gently as you soar past streetlights and above houses
    if (this.padGain) {
      const padVol = 0.008 + altNorm * 0.068 + flightBlend * 0.028;
      this.padGain.gain.setTargetAtTime(padVol, now, 0.4);
    }
  }
}
