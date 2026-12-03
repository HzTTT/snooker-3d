import {
  EV_BALL, EV_BOUNCE, EV_CUSHION, EV_MISCUE, EV_OFF, EV_POCKET, EV_POT, EV_STRIKE,
} from '../../shared/physics.ts';
import type { SimEvent } from '../../shared/physics.ts';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private wetBus: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private rollGain: GainNode | null = null;
  private rollFilter: BiquadFilterNode | null = null;
  private ambienceGain: GainNode | null = null;

  private volume = 0.8;
  private ambienceOn = true;
  private lastClackAt = 0;

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      try {
        const ctx = new AudioCtor();
        this.ctx = ctx;

        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -10;
        comp.knee.value = 14;
        comp.ratio.value = 5;
        comp.attack.value = 0.002;
        comp.release.value = 0.14;

        const master = ctx.createGain();
        master.gain.value = this.volume;
        master.connect(comp);
        comp.connect(ctx.destination);
        this.master = master;

        const dry = ctx.createGain();
        dry.gain.value = 0.9;
        dry.connect(master);
        this.dryBus = dry;

        const conv = ctx.createConvolver();
        conv.buffer = this.buildRoomImpulse(ctx);
        const wet = ctx.createGain();
        wet.gain.value = 0.24;
        wet.connect(conv);
        conv.connect(master);
        this.wetBus = wet;

        this.noiseBuf = this.buildNoiseBuffer(ctx);
        this.initContinuousLoops(ctx);
      } catch {
        this.ctx = null;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
    }
  }

  setAmbience(enabled: boolean): void {
    this.ambienceOn = enabled;
    if (this.ambienceGain && this.ctx) {
      this.ambienceGain.gain.setTargetAtTime(enabled ? 0.014 : 0, this.ctx.currentTime, 0.12);
    }
  }

  updateRoll(aggregateSpeed: number): void {
    if (!this.ctx || !this.rollGain || !this.rollFilter) return;
    const now = this.ctx.currentTime;
    const level = clamp(aggregateSpeed * 0.012, 0, 0.065);
    this.rollGain.gain.setTargetAtTime(level, now, 0.045);
    this.rollFilter.frequency.setTargetAtTime(clamp(160 + aggregateSpeed * 55, 160, 520), now, 0.06);
  }

  playEvent(ev: SimEvent, pan = 0): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const p = clamp(pan, -0.85, 0.85);
    switch (ev.kind) {
      case EV_STRIKE:
        this.playStrike(ev.speed, p);
        break;
      case EV_MISCUE:
        this.playMiscue(ev.speed, p);
        break;
      case EV_BALL:
        this.playBallClack(ev.speed, p);
        break;
      case EV_CUSHION:
        this.playCushion(ev.speed, p);
        break;
      case EV_POCKET:
        this.playPocketHit(ev.speed, p);
        break;
      case EV_POT:
        this.playPotDrop(p);
        break;
      case EV_BOUNCE:
      case EV_OFF:
        this.playBounce(ev.speed, p);
        break;
    }
  }

  playUiTick(): void {
    if (!this.ctx || this.ctx.state !== 'running' || !this.dryBus) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(740, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.025);
    g.gain.setValueAtTime(0.05, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
    osc.connect(g);
    g.connect(this.dryBus);
    osc.start(now);
    osc.stop(now + 0.035);
  }

  playApplause(intensity: 'polite' | 'century'): void {
    if (!this.ctx || this.ctx.state !== 'running' || !this.noiseBuf || !this.wetBus || !this.dryBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const count = intensity === 'century' ? 32 : 16;
    const span = intensity === 'century' ? 2.4 : 1.35;
    for (let i = 0; i < count; i++) {
      const t = now + Math.random() * span;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 900 + Math.random() * 1400;
      bp.Q.value = 1.6;
      const g = ctx.createGain();
      const env = Math.sin(clamp((t - now) / span, 0, 1) * Math.PI);
      const peak = (intensity === 'century' ? 0.065 : 0.038) * (0.4 + 0.6 * env);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);
      const pan = ctx.createStereoPanner();
      pan.pan.value = (Math.random() - 0.5) * 1.4;
      src.connect(bp);
      bp.connect(g);
      g.connect(pan);
      pan.connect(this.dryBus);
      pan.connect(this.wetBus);
      src.start(t, Math.random() * 1.2, 0.09);
    }
  }

  private createPannedBus(pan: number): GainNode {
    const ctx = this.ctx!;
    const input = ctx.createGain();
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    input.connect(panner);
    panner.connect(this.dryBus!);
    panner.connect(this.wetBus!);
    return input;
  }

  private playStrike(speed: number, pan: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const amp = clamp(0.14 + speed * 0.18, 0.14, 0.92);
    const out = this.createPannedBus(pan);

    // Chalked tip leather impact transient.
    if (this.noiseBuf) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1300 + speed * 260;
      bp.Q.value = 1.8;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(amp * 0.65, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);
      n.connect(bp);
      bp.connect(ng);
      ng.connect(out);
      n.start(now, Math.random(), 0.025);
    }

    // Ash shaft woody resonance.
    const body = ctx.createOscillator();
    const bg = ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(360 + speed * 32, now);
    body.frequency.exponentialRampToValueAtTime(165, now + 0.036);
    bg.gain.setValueAtTime(amp * 0.42, now);
    bg.gain.exponentialRampToValueAtTime(0.0001, now + 0.042);
    body.connect(bg);
    bg.connect(out);
    body.start(now);
    body.stop(now + 0.05);
  }

  private playMiscue(speed: number, pan: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const amp = clamp(0.25 + speed * 0.16, 0.25, 0.85);
    const out = this.createPannedBus(pan);
    for (const freq of [1680, 2940]) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.55, now + 0.045);
      g.gain.setValueAtTime(amp * 0.18, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.055);
    }
  }

  private playBallClack(speed: number, pan: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    if (now - this.lastClackAt < 0.008) return;
    this.lastClackAt = now;

    const amp = clamp(Math.pow(speed / 3.8, 0.72) * 0.85, 0.04, 0.95);
    const out = this.createPannedBus(pan);
    const jitter = 0.985 + Math.random() * 0.03;

    // Phenolic Aramith modal ring.
    const modes: readonly (readonly [number, number, number])[] = [
      [2680 * jitter, 0.52, 0.022],
      [5120 * jitter, 0.34, 0.015],
      [8150 * jitter, 0.18, 0.009],
    ];
    for (const [freq, weight, decay] of modes) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(amp * weight, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + decay);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + decay + 0.005);
    }

    if (this.noiseBuf) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 2400;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(amp * 0.35, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.0045);
      n.connect(hp);
      hp.connect(ng);
      ng.connect(out);
      n.start(now, Math.random(), 0.01);
    }
  }

  private playCushion(speed: number, pan: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const amp = clamp(Math.pow(speed / 3.2, 0.75) * 0.62, 0.04, 0.72);
    const out = this.createPannedBus(pan);

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145 + speed * 14, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.065);
    g.gain.setValueAtTime(amp * 0.65, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.085);

    if (this.noiseBuf) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 340 + speed * 90;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(amp * 0.35, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
      n.connect(lp);
      lp.connect(ng);
      ng.connect(out);
      n.start(now, Math.random(), 0.07);
    }
  }

  private playPocketHit(speed: number, pan: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const amp = clamp(speed * 0.2, 0.06, 0.55);
    const out = this.createPannedBus(pan);

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(88, now + 0.055);
    g.gain.setValueAtTime(amp * 0.55, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  private playPotDrop(pan: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const out = this.createPannedBus(pan);

    // Classic leather pocket drop + rail settle double knock.
    const hits: readonly (readonly [number, number, number])[] = [
      [0.01, 185, 0.38],
      [0.11, 250, 0.28],
      [0.21, 145, 0.22],
    ];
    for (const [delay, freq, amp] of hits) {
      const t = now + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.45, t + 0.065);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(amp, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);
      osc.connect(g);
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.085);
    }
  }

  private playBounce(speed: number, pan: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const amp = clamp(speed * 0.16, 0.04, 0.55);
    const out = this.createPannedBus(pan);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.05);
    g.gain.setValueAtTime(amp * 0.5, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  private initContinuousLoops(ctx: AudioContext): void {
    if (!this.noiseBuf || !this.dryBus || !this.master) return;

    const rollSrc = ctx.createBufferSource();
    rollSrc.buffer = this.noiseBuf;
    rollSrc.loop = true;
    const rf = ctx.createBiquadFilter();
    rf.type = 'bandpass';
    rf.frequency.value = 220;
    rf.Q.value = 0.9;
    const rg = ctx.createGain();
    rg.gain.value = 0;
    rollSrc.connect(rf);
    rf.connect(rg);
    rg.connect(this.dryBus);
    rollSrc.start();
    this.rollFilter = rf;
    this.rollGain = rg;

    const ambSrc = ctx.createBufferSource();
    ambSrc.buffer = this.noiseBuf;
    ambSrc.loop = true;
    const af = ctx.createBiquadFilter();
    af.type = 'lowpass';
    af.frequency.value = 180;
    const ag = ctx.createGain();
    ag.gain.value = this.ambienceOn ? 0.014 : 0;
    ambSrc.connect(af);
    af.connect(ag);
    ag.connect(this.master);
    ambSrc.start();
    this.ambienceGain = ag;
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = 0.85 * last + 0.15 * white;
      ch[i] = white * 0.7 + last * 0.6;
    }
    return buf;
  }

  private buildRoomImpulse(ctx: AudioContext): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * 0.42);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const data = buf.getChannelData(c);
      for (let i = 0; i < len; i++) {
        const decay = Math.exp((-6.5 * i) / len);
        data[i] = (Math.random() * 2 - 1) * decay * 0.35;
      }
    }
    return buf;
  }
}
