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
  private lastDryWarnAt = 0;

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
    if (this.ctx && (this.ctx.state === 'suspended' || (this.ctx.state as string) === 'interrupted')) {
      this.ctx.resume().catch(() => {});
    }
  }

  setSuspended(hidden: boolean): void {
    if (!this.ctx) return;
    if (hidden) {
      if (this.ctx.state === 'running') {
        this.ctx.suspend().catch(() => {});
      }
    } else if (this.ctx.state === 'suspended' || (this.ctx.state as string) === 'interrupted') {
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
    const level = clamp(aggregateSpeed * 0.0115, 0, 0.06);
    this.rollGain.gain.setTargetAtTime(level, now, 0.04);
    this.rollFilter.frequency.setTargetAtTime(clamp(190 + aggregateSpeed * 62, 190, 580), now, 0.055);
  }

  playEvent(ev: SimEvent, pan = 0, chalkLevel = 1): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const p = clamp(pan, -0.85, 0.85);
    switch (ev.kind) {
      case EV_STRIKE:
        this.playStrike(ev.speed, p, chalkLevel);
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
        this.playPotDrop(ev.speed, p);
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

  playChalkSwipe(intensity: number, swipeIndex: number, pan = 0): void {
    if (!this.ctx || this.ctx.state !== 'running' || !this.noiseBuf) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const level = clamp(Number.isFinite(intensity) ? intensity : 0.7, 0, 1);
    const idx = clamp(Number.isFinite(swipeIndex) ? Math.floor(swipeIndex) : 0, 0, 2);
    const out = this.createPannedBus(clamp(pan, -0.85, 0.85));

    const peak = 0.09 + level * 0.11;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.6;
    bp.frequency.setValueAtTime(1850 + level * 950 + idx * 140, now);
    bp.frequency.exponentialRampToValueAtTime(2750 + level * 1050 + idx * 160, now + 0.135);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.014);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.014 + 0.145);
    src.connect(bp);
    bp.connect(g);
    g.connect(out);
    src.start(now, Math.random() * 1.4, 0.175);

    const grit = ctx.createBufferSource();
    grit.buffer = this.noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3800;
    const hg = ctx.createGain();
    hg.gain.setValueAtTime(0.0001, now);
    hg.gain.linearRampToValueAtTime(peak * 0.3, now + 0.014);
    hg.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    grit.connect(hp);
    hp.connect(hg);
    hg.connect(out);
    grit.start(now, Math.random() * 1.4, 0.16);
  }

  playChalkTap(rhythmBoost: boolean, pan = 0): void {
    if (!this.ctx || this.ctx.state !== 'running' || !this.dryBus || !this.wetBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const out = this.createPannedBus(clamp(pan, -0.85, 0.85));

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(rhythmBoost ? 580 : 520, now);
    osc.frequency.exponentialRampToValueAtTime(rhythmBoost ? 290 : 260, now + 0.028);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(rhythmBoost ? 0.19 : 0.13, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.036);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.042);

    if (this.noiseBuf) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = rhythmBoost ? 2750 : 2400;
      bp.Q.value = 2.2;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(rhythmBoost ? 0.1 : 0.065, now + 0.004);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
      n.connect(bp);
      bp.connect(ng);
      ng.connect(out);
      n.start(now, Math.random() * 1.6, 0.04);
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

  /** Subtle dry-leather creak when drawing back with spin near or past the chalk limit. */
  playDryTipWarn(risk01: number, pan = 0): void {
    if (!this.ctx || this.ctx.state !== 'running' || !this.dryBus) return;
    const now = this.ctx.currentTime;
    if (now - this.lastDryWarnAt < 0.45) return;
    this.lastDryWarnAt = now;

    const r = clamp(risk01, 0, 1);
    const out = this.createPannedBus(clamp(pan, -0.85, 0.85));
    const amp = 0.025 + r * 0.04;

    if (this.noiseBuf) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1950 + r * 700, now);
      bp.frequency.exponentialRampToValueAtTime(1250, now + 0.048);
      bp.Q.value = 4.2;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(amp, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.052);
      n.connect(bp);
      bp.connect(ng);
      ng.connect(out);
      n.start(now, Math.random(), 0.06);
    }

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(860 + r * 240, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.036);
    g.gain.setValueAtTime(amp * 0.55, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  private playStrike(speed: number, pan: number, chalkLevel = 1): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const amp = clamp(0.15 + speed * 0.17, 0.15, 0.94);
    const dryness = 1 - clamp(chalkLevel, 0, 1);
    const out = this.createPannedBus(pan);

    if (this.noiseBuf) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1480 + speed * 280 + dryness * 520;
      bp.Q.value = 2.0 + dryness * 1.1;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(amp * 0.68, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.016 - dryness * 0.004);
      n.connect(bp);
      bp.connect(ng);
      ng.connect(out);
      n.start(now, Math.random(), 0.024);
    }

    // Crisp laminated leather tip + solid shaft delivery punch; drier tips sound harder and thinner
    const body = ctx.createOscillator();
    const bg = ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(410 + speed * 36 + dryness * 150, now);
    body.frequency.exponentialRampToValueAtTime(178 + dryness * 55, now + 0.032 - dryness * 0.008);
    bg.gain.setValueAtTime(amp * (0.44 - dryness * 0.09), now);
    bg.gain.exponentialRampToValueAtTime(0.0001, now + 0.038 - dryness * 0.009);
    body.connect(bg);
    bg.connect(out);
    body.start(now);
    body.stop(now + 0.044);

    // Subtle phenolic cue-ball excitation click; amplified when chalk is thin
    const click = ctx.createOscillator();
    const cg = ctx.createGain();
    click.type = 'sine';
    click.frequency.setValueAtTime(2560 + speed * 55 + dryness * 420, now);
    cg.gain.setValueAtTime(amp * (0.14 + dryness * 0.11), now);
    cg.gain.exponentialRampToValueAtTime(0.0001, now + 0.009);
    click.connect(cg);
    cg.connect(out);
    click.start(now);
    click.stop(now + 0.012);
  }

  private playMiscue(speed: number, pan: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const amp = clamp(0.25 + speed * 0.16, 0.25, 0.85);
    const out = this.createPannedBus(pan);
    if (this.noiseBuf) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 2200;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(amp * 0.42, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
      n.connect(hp);
      hp.connect(ng);
      ng.connect(out);
      n.start(now, Math.random(), 0.04);
    }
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

    const amp = clamp(Math.pow(speed / 3.8, 0.72) * 0.86, 0.04, 0.96);
    const out = this.createPannedBus(pan);
    const jitter = 0.985 + Math.random() * 0.03;

    const modes: readonly (readonly [number, number, number])[] = [
      [2740 * jitter, 0.50, 0.021],
      [5240 * jitter, 0.34, 0.014],
      [8180 * jitter, 0.19, 0.009],
      [11200 * jitter, 0.09, 0.005],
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
      hp.frequency.value = 2600;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(amp * 0.36, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.004);
      n.connect(hp);
      hp.connect(ng);
      ng.connect(out);
      n.start(now, Math.random(), 0.01);
    }
  }

  /** JOY L-shaped steel-block rail + Northern rubber: dense, tight, zero hollow wood boom. */
  private playCushion(speed: number, pan: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const amp = clamp(Math.pow(speed / 3.1, 0.74) * 0.66, 0.04, 0.78);
    const out = this.createPannedBus(pan);

    const low = ctx.createOscillator();
    const lg = ctx.createGain();
    low.type = 'sine';
    low.frequency.setValueAtTime(168 + speed * 16, now);
    low.frequency.exponentialRampToValueAtTime(68, now + 0.052);
    lg.gain.setValueAtTime(amp * 0.68, now);
    lg.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    low.connect(lg);
    lg.connect(out);
    low.start(now);
    low.stop(now + 0.068);

    // Dense steel-rail structural knock harmonic
    const rail = ctx.createOscillator();
    const rg = ctx.createGain();
    rail.type = 'triangle';
    rail.frequency.setValueAtTime(445 + speed * 24, now);
    rail.frequency.exponentialRampToValueAtTime(240, now + 0.022);
    rg.gain.setValueAtTime(amp * 0.22, now);
    rg.gain.exponentialRampToValueAtTime(0.0001, now + 0.026);
    rail.connect(rg);
    rg.connect(out);
    rail.start(now);
    rail.stop(now + 0.032);

    if (this.noiseBuf) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 460 + speed * 110;
      bp.Q.value = 1.1;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(amp * 0.36, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
      n.connect(bp);
      bp.connect(ng);
      ng.connect(out);
      n.start(now, Math.random(), 0.05);
    }
  }

  /** JOY copper-brass pocket mouth + cowhide rim impact ("响铜口"). */
  private playPocketHit(speed: number, pan: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const amp = clamp(Math.pow(speed / 3.4, 0.72) * 0.56, 0.05, 0.64);
    const out = this.createPannedBus(pan);
    const jitter = 0.97 + Math.random() * 0.06;

    const thud = ctx.createOscillator();
    const tg = ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(235 * jitter, now);
    thud.frequency.exponentialRampToValueAtTime(92, now + 0.048);
    tg.gain.setValueAtTime(amp * 0.52, now);
    tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.054);
    thud.connect(tg);
    tg.connect(out);
    thud.start(now);
    thud.stop(now + 0.062);

    // Subtle damped brass-copper casting knock
    for (const [freq, weight, decay] of [[640 * jitter, 0.16, 0.032], [1310 * jitter, 0.09, 0.022]] as const) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(amp * weight, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + decay);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + decay + 0.006);
    }

    if (this.noiseBuf) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 920 + speed * 140;
      bp.Q.value = 1.4;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(amp * 0.34, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
      n.connect(bp);
      bp.connect(ng);
      ng.connect(out);
      n.start(now, Math.random(), 0.036);
    }
  }

  /** Signature JOY Gold Leg "响袋" drop: crisp copper-leather entry snap + solid chute tumble. */
  private playPotDrop(speed: number, pan: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const out = this.createPannedBus(pan);
    const velGain = clamp(0.68 + speed * 0.14, 0.68, 1.32);
    const jitter = 0.975 + Math.random() * 0.05;

    // Signature crisp 响袋 copper-leather rim entry snap
    for (const [freq, weight, decay] of [[585 * jitter, 0.17, 0.038], [1165 * jitter, 0.10, 0.024]] as const) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + 0.006);
      g.gain.setValueAtTime(0.0001, now + 0.006);
      g.gain.linearRampToValueAtTime(weight * velGain, now + 0.009);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.009 + decay);
      osc.connect(g);
      g.connect(out);
      osc.start(now + 0.006);
      osc.stop(now + 0.016 + decay);
    }

    if (this.noiseBuf) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1120;
      bp.Q.value = 1.6;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now + 0.006);
      ng.gain.linearRampToValueAtTime(0.24 * velGain, now + 0.01);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.042);
      n.connect(bp);
      bp.connect(ng);
      ng.connect(out);
      n.start(now + 0.006, Math.random(), 0.05);
    }

    // Heavy ball tumbling cleanly into the padded leather chute
    const hits: readonly (readonly [number, number, number])[] = [
      [0.008, 210 * jitter, 0.36 * velGain],
      [0.105, 268 * jitter, 0.27 * Math.min(velGain, 1.15)],
      [0.205, 152 * jitter, 0.22],
    ];
    for (const [delay, freq, amp] of hits) {
      const t = now + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.44, t + 0.06);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(amp, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
      osc.connect(g);
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.08);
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
