import {
  EV_BALL, EV_BOUNCE, EV_CUSHION, EV_MISCUE, EV_OFF, EV_POCKET, EV_POT, EV_STRIKE,
} from '../../shared/physics.ts';
import type { SimEvent } from '../../shared/physics.ts';
import {
  planBallClack,
  planBounce,
  planCushion,
  planMiscue,
  planPocketHit,
  planPotDrop,
  planStrike,
} from './acoustics.ts';
import type { AcousticPlan, AudioEventContext, TableAudioStyle } from './acoustics.ts';

export type { AcousticPlan, AudioEventContext, TableAudioStyle } from './acoustics.ts';
export { TABLE_AUDIO_PROFILES, tableStyleForVariant } from './acoustics.ts';

export interface AttachContextOptions {
  readonly rng?: () => number;
  readonly continuousLoops?: boolean;
  readonly volume?: number;
  readonly offline?: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function makeDriveCurve(drive: number, samples = 512): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const k = 1 + drive * 3.2;
  const norm = Math.tanh(k);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * k) / norm;
  }
  return curve;
}

function makeLimiterCurve(samples = 1024): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const knee = 0.88;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    const ax = Math.abs(x);
    if (ax <= knee) {
      curve[i] = x;
    } else {
      const excess = (ax - knee) / (1 - knee);
      const shaped = knee + (1 - knee) * Math.tanh(excess);
      curve[i] = x < 0 ? -shaped : shaped;
    }
  }
  return curve;
}

function normalizeContext(
  ctxOrChalk: number | AudioEventContext | undefined,
  defaultTableStyle: TableAudioStyle,
): AudioEventContext {
  if (typeof ctxOrChalk === 'number') {
    return { chalkLevel: ctxOrChalk, tableStyle: defaultTableStyle };
  }
  return {
    tableStyle: defaultTableStyle,
    ...ctxOrChalk,
  };
}

export class SoundEngine {
  private ctx: BaseAudioContext | null = null;
  private liveCtx: AudioContext | null = null;
  private offlineMode = false;
  private rng: () => number = Math.random;
  private master: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private wetBus: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private rollSrc: AudioBufferSourceNode | null = null;
  private ambSrc: AudioBufferSourceNode | null = null;
  private rollGain: GainNode | null = null;
  private rollFilter: BiquadFilterNode | null = null;
  private ambienceGain: GainNode | null = null;
  private driveCurves: readonly Float32Array<ArrayBuffer>[] = [];

  private volume = 0.8;
  private ambienceOn = true;
  private tableStyle: TableAudioStyle = 'snooker';
  private lastDryWarnAt = -1;
  private recentClacks: { at: number; speed: number }[] = [];
  private recentPocketImpact = new Map<number, { at: number; speed: number }>();

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      try {
        const ctx = new AudioCtor();
        this.liveCtx = ctx;
        this.attachContext(ctx, { continuousLoops: true, volume: this.volume, offline: false });
      } catch {
        this.ctx = null;
        this.liveCtx = null;
      }
    }
    if (
      this.liveCtx &&
      (this.liveCtx.state === 'suspended' || (this.liveCtx.state as string) === 'interrupted')
    ) {
      this.liveCtx.resume().catch(() => {});
    }
  }

  /** Clears transient per-frame/per-match impact and throttle caches without tearing down audio nodes. */
  reset(): void {
    this.recentClacks = [];
    this.recentPocketImpact.clear();
    this.lastDryWarnAt = -1;
    if (this.rollGain && this.ctx) {
      this.rollGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
    }
  }

  private stopContinuousLoops(): void {
    for (const src of [this.rollSrc, this.ambSrc]) {
      if (!src) continue;
      try {
        src.stop();
      } catch {
        // Ignore already-stopped or closed-context nodes.
      }
      try {
        src.disconnect();
      } catch {
        // Ignore already-disconnected nodes.
      }
    }
    for (const node of [this.rollFilter, this.rollGain, this.ambienceGain]) {
      if (!node) continue;
      try {
        node.disconnect();
      } catch {
        // Ignore already-disconnected nodes.
      }
    }
    this.rollSrc = null;
    this.ambSrc = null;
    this.rollFilter = null;
    this.rollGain = null;
    this.ambienceGain = null;
  }

  attachContext(ctx: BaseAudioContext, options: AttachContextOptions = {}): void {
    this.stopContinuousLoops();
    this.ctx = ctx;
    this.offlineMode =
      options.offline ??
      (typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext);
    this.rng = options.rng ?? Math.random;
    if (options.volume !== undefined) {
      this.volume = clamp(options.volume, 0, 1);
    }
    this.reset();

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -8;
    comp.knee.value = 12;
    comp.ratio.value = 4.5;
    comp.attack.value = 0.0015;
    comp.release.value = 0.12;

    const limiter = ctx.createWaveShaper();
    limiter.curve = makeLimiterCurve();
    limiter.oversample = '2x';

    const master = ctx.createGain();
    master.gain.value = this.volume;
    master.connect(comp);
    comp.connect(limiter);
    limiter.connect(ctx.destination);
    this.master = master;

    const dry = ctx.createGain();
    dry.gain.value = 0.92;
    dry.connect(master);
    this.dryBus = dry;

    const conv = ctx.createConvolver();
    conv.buffer = this.buildRoomImpulse(ctx);
    const wet = ctx.createGain();
    wet.gain.value = 0.25;
    wet.connect(conv);
    conv.connect(master);
    this.wetBus = wet;

    this.driveCurves = [makeDriveCurve(0.22), makeDriveCurve(0.42), makeDriveCurve(0.62)];
    this.noiseBuf = this.buildNoiseBuffer(ctx);
    this.rollGain = null;
    this.rollFilter = null;
    this.ambienceGain = null;
    if (options.continuousLoops) {
      this.initContinuousLoops(ctx);
    }
  }

  setTableStyle(style: TableAudioStyle): void {
    this.tableStyle = style;
  }

  setSuspended(hidden: boolean): void {
    if (!this.liveCtx) return;
    if (hidden) {
      if (this.liveCtx.state === 'running') {
        this.liveCtx.suspend().catch(() => {});
      }
    } else if (
      this.liveCtx.state === 'suspended' ||
      (this.liveCtx.state as string) === 'interrupted'
    ) {
      this.liveCtx.resume().catch(() => {});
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
    const speed = clamp(aggregateSpeed, 0, 20);
    const level = clamp(speed * 0.0115, 0, 0.06);
    this.rollGain.gain.setTargetAtTime(level, now, 0.04);
    this.rollFilter.frequency.setTargetAtTime(clamp(190 + speed * 62, 190, 580), now, 0.055);
  }

  playEvent(
    ev: SimEvent,
    pan = 0,
    ctxOrChalk: number | AudioEventContext = 1,
    startTimeOffset = 0,
  ): void {
    if (!this.isReady() || !Number.isFinite(ev.speed)) return;
    const p = clamp(pan, -0.85, 0.85);
    const baseCtx = normalizeContext(ctxOrChalk, this.tableStyle);
    const mergedCtx: AudioEventContext = {
      ...baseCtx,
      oa: baseCtx.oa ?? ev.oa,
      ob: baseCtx.ob ?? ev.ob,
      el: baseCtx.el ?? (ev.es !== undefined ? Math.asin(clamp(ev.es, 0, 1)) : undefined),
    };
    const baseTime = this.ctx!.currentTime + Math.max(0, startTimeOffset);

    switch (ev.kind) {
      case EV_STRIKE:
        this.playStrike(ev.speed, p, mergedCtx, startTimeOffset);
        break;
      case EV_MISCUE:
        this.schedulePlan(planMiscue(ev.speed, this.rng()), p, baseTime);
        break;
      case EV_BALL:
        this.playBallClack(ev.speed, p, mergedCtx, ev.tanSpeed ?? 0, baseTime);
        break;
      case EV_CUSHION:
        this.schedulePlan(planCushion(ev.speed, mergedCtx, this.rng(), ev.tanSpeed ?? 0), p, baseTime);
        break;
      case EV_POCKET: {
        this.pruneRecentPocketImpact(baseTime);
        const prev = this.recentPocketImpact.get(ev.a);
        const maxSpeed = prev && baseTime - prev.at <= 0.35 ? Math.max(prev.speed, ev.speed) : ev.speed;
        this.recentPocketImpact.set(ev.a, { at: baseTime, speed: maxSpeed });
        const surface = ev.surface ?? (ev.b < 0 ? 'jaw' : 'leather');
        this.schedulePlan(planPocketHit(ev.speed, surface, mergedCtx, this.rng()), p, baseTime);
        break;
      }
      case EV_POT: {
        this.pruneRecentPocketImpact(baseTime);
        let pocketImpactSpeed = mergedCtx.pocketImpactSpeed;
        if (pocketImpactSpeed === undefined) {
          const prev = this.recentPocketImpact.get(ev.a);
          if (prev && baseTime - prev.at <= 0.35 && baseTime >= prev.at) {
            pocketImpactSpeed = prev.speed;
          }
        }
        this.recentPocketImpact.delete(ev.a);
        this.schedulePlan(
          planPotDrop(ev.speed, { ...mergedCtx, pocketImpactSpeed }, this.rng()),
          p,
          baseTime,
        );
        break;
      }
      case EV_BOUNCE:
      case EV_OFF:
        this.schedulePlan(planBounce(ev.speed, this.rng()), p, baseTime);
        break;
    }
  }

  playStrike(
    speed: number,
    pan = 0,
    ctxOrChalk: number | AudioEventContext = 1,
    startTimeOffset = 0,
  ): void {
    if (!this.isReady() || !Number.isFinite(speed)) return;
    const p = clamp(pan, -0.85, 0.85);
    const ctx = normalizeContext(ctxOrChalk, this.tableStyle);
    const baseTime = this.ctx!.currentTime + Math.max(0, startTimeOffset);
    this.schedulePlan(planStrike(speed, ctx, this.rng()), p, baseTime);
  }

  playUiTick(): void {
    if (!this.isReady() || !this.dryBus) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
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

  /** Plays a soft tactile tension tick as backward draw crosses power thresholds. */
  playDrawTensionTick(tension01: number): void {
    if (!this.isReady() || !this.dryBus) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const t = Math.min(1, Math.max(0, Number.isFinite(tension01) ? tension01 : 0));
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const startHz = 340 + t * 200;
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(startHz, now);
    osc.frequency.exponentialRampToValueAtTime(startHz * 0.72, now + 0.024);
    g.gain.setValueAtTime(0.022 + t * 0.016, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
    osc.connect(g);
    g.connect(this.dryBus);
    osc.start(now);
    osc.stop(now + 0.03);
  }

  playShotClockTick(urgent: boolean): void {
    if (!this.isReady() || !this.dryBus) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = urgent ? 'sine' : 'triangle';
    const baseHz = urgent ? 1180 : 880;
    osc.frequency.setValueAtTime(baseHz, now);
    osc.frequency.exponentialRampToValueAtTime(urgent ? 920 : 660, now + 0.07);
    g.gain.setValueAtTime(urgent ? 0.14 : 0.08, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    osc.connect(g);
    g.connect(this.dryBus);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  playApplause(intensity: 'polite' | 'century'): void {
    if (!this.isReady() || !this.noiseBuf || !this.wetBus || !this.dryBus) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const count = intensity === 'century' ? 32 : 16;
    const span = intensity === 'century' ? 2.4 : 1.35;
    for (let i = 0; i < count; i++) {
      const t = now + this.rng() * span;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 900 + this.rng() * 1400;
      bp.Q.value = 1.6;
      const g = ctx.createGain();
      const env = Math.sin(clamp((t - now) / span, 0, 1) * Math.PI);
      const peak = (intensity === 'century' ? 0.065 : 0.038) * (0.4 + 0.6 * env);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);
      const pan = ctx.createStereoPanner();
      pan.pan.value = (this.rng() - 0.5) * 1.4;
      src.connect(bp);
      bp.connect(g);
      g.connect(pan);
      pan.connect(this.dryBus);
      pan.connect(this.wetBus);
      src.start(t, this.rng() * 1.2, 0.09);
    }
  }

  playCrowdSigh(level: 1 | 2 | 3): void {
    if (!this.isReady() || !this.noiseBuf || !this.wetBus || !this.dryBus) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const voices = level === 1 ? 6 : level === 2 ? 10 : 14;
    const span = level === 1 ? 0.55 : level === 2 ? 0.78 : 0.95;
    const peakGain = level === 1 ? 0.022 : level === 2 ? 0.036 : 0.05;
    for (let i = 0; i < voices; i++) {
      const t = now + this.rng() * 0.12;
      const dur = span * (0.75 + this.rng() * 0.35);
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      const fStart = 480 + this.rng() * 90;
      const fEnd = 270 + this.rng() * 50;
      bp.frequency.setValueAtTime(fStart, t);
      bp.frequency.exponentialRampToValueAtTime(fEnd, t + dur);
      bp.Q.value = 2.4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peakGain * (0.7 + 0.5 * this.rng()), t + dur * 0.22);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      const pan = ctx.createStereoPanner();
      pan.pan.value = (this.rng() - 0.5) * 1.2;
      src.connect(bp);
      bp.connect(g);
      g.connect(pan);
      pan.connect(this.dryBus);
      pan.connect(this.wetBus);
      src.start(t, this.rng() * 0.8, dur + 0.04);
    }
  }

  playChalkSwipe(intensity: number, swipeIndex: number, pan = 0): void {
    if (!this.isReady() || !this.noiseBuf) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const level = clamp(intensity, 0, 1);
    const idx = clamp(Math.floor(Number.isFinite(swipeIndex) ? swipeIndex : 0), 0, 2);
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
    src.start(now, this.rng() * 1.4, 0.175);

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
    grit.start(now, this.rng() * 1.4, 0.16);
  }

  playChalkTap(rhythmBoost: boolean, pan = 0): void {
    if (!this.isReady() || !this.dryBus || !this.wetBus) return;
    const ctx = this.ctx!;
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
      n.start(now, this.rng() * 1.6, 0.04);
    }
  }

  /** Subtle dry-leather creak when drawing back with spin near or past the chalk limit. */
  playDryTipWarn(risk01: number, pan = 0, startTimeOffset = 0): void {
    if (!this.isReady() || !this.dryBus) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime + Math.max(0, startTimeOffset);
    if (this.lastDryWarnAt >= 0 && now - this.lastDryWarnAt < 0.45) return;
    this.lastDryWarnAt = now;

    const r = clamp(risk01, 0, 1);
    const out = this.createPannedBus(clamp(pan, -0.85, 0.85));
    const amp = 0.025 + r * 0.04;

    if (this.noiseBuf) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1950 + r * 700, now);
      bp.frequency.exponentialRampToValueAtTime(1250, now + 0.048);
      bp.Q.value = 4.2;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(amp, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.052);
      n.connect(bp);
      bp.connect(ng);
      ng.connect(out);
      n.start(now, this.rng(), 0.06);
    }

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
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

  private pruneRecentPocketImpact(now: number): void {
    for (const [ballId, entry] of this.recentPocketImpact) {
      if (now - entry.at > 0.35 || entry.at > now + 0.05) {
        this.recentPocketImpact.delete(ballId);
      }
    }
  }

  private isReady(): boolean {
    return this.ctx !== null && (this.offlineMode || this.ctx.state === 'running');
  }

  private playBallClack(
    speed: number,
    pan: number,
    ctx: AudioEventContext,
    tanSpeed: number,
    baseTime: number,
  ): void {
    const windowSec = 0.036;
    this.recentClacks = this.recentClacks.filter(
      (entry) => baseTime - entry.at <= windowSec && entry.at <= baseTime + 0.05,
    );

    if (this.recentClacks.length >= 6) {
      let weakest = Infinity;
      for (const entry of this.recentClacks) {
        if (entry.speed < weakest) weakest = entry.speed;
      }
      if (speed <= weakest) return;
    }

    const clusterIndex = this.recentClacks.length;
    let scheduleAt = baseTime;
    if (clusterIndex > 0) {
      const lastAt = this.recentClacks[clusterIndex - 1].at;
      if (scheduleAt - lastAt < 0.0035) {
        scheduleAt = lastAt + 0.0035 + this.rng() * 0.0025;
      }
    }
    this.recentClacks.push({ at: scheduleAt, speed });

    const spread = clusterIndex === 0 ? 0 : (clusterIndex % 2 === 0 ? 1 : -1) * Math.min(clusterIndex, 4) * 0.035;
    const voicePan = clamp(pan + spread, -0.85, 0.85);
    const plan = planBallClack(speed, { ...ctx, clusterIndex }, this.rng(), tanSpeed);
    this.schedulePlan(plan, voicePan, scheduleAt);
  }

  private schedulePlan(plan: AcousticPlan, pan: number, baseTime: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.dryBus || !this.wetBus) return;
    const maxHz = ctx.sampleRate * 0.45;
    const panner = ctx.createStereoPanner();
    panner.pan.value = clamp(pan, -0.85, 0.85);

    const dryVoice = ctx.createGain();
    dryVoice.gain.value = 1;
    const wetVoice = ctx.createGain();
    wetVoice.gain.value = 1;

    if (plan.drive > 0.05 && this.driveCurves.length === 3) {
      const shaper = ctx.createWaveShaper();
      const idx = plan.drive < 0.28 ? 0 : plan.drive < 0.46 ? 1 : 2;
      shaper.curve = this.driveCurves[idx];
      shaper.oversample = '2x';
      dryVoice.connect(shaper);
      shaper.connect(panner);
    } else {
      dryVoice.connect(panner);
    }
    panner.connect(this.dryBus);

    const wetPanner = ctx.createStereoPanner();
    wetPanner.pan.value = clamp(pan * 0.75, -0.7, 0.7);
    wetVoice.connect(wetPanner);
    wetPanner.connect(this.wetBus);

    for (const grain of plan.tones) {
      const peak = clamp(grain.gain, 0, 1.4);
      if (peak < 0.0005) continue;
      const t0 = baseTime + Math.max(0, grain.delay);
      const atk = Math.max(0.00015, grain.attack);
      const dec = Math.max(0.002, grain.decay);
      const f0 = clamp(grain.freqStart, 20, maxHz);
      const f1 = clamp(grain.freqEnd, 20, maxHz);

      const osc = ctx.createOscillator();
      osc.type = grain.wave;
      osc.frequency.setValueAtTime(f0, t0);
      if (Math.abs(f1 - f0) > 0.5 && grain.freqRampDur > 0.0004) {
        osc.frequency.exponentialRampToValueAtTime(f1, t0 + grain.freqRampDur);
      }

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(peak, t0 + atk);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + atk + dec);

      osc.connect(g);
      g.connect(dryVoice);

      if (grain.wetSend > 0.02) {
        const ws = ctx.createGain();
        ws.gain.value = clamp(grain.wetSend, 0, 1);
        g.connect(ws);
        ws.connect(wetVoice);
      }

      osc.start(t0);
      osc.stop(t0 + atk + dec + 0.006);
    }

    if (this.noiseBuf) {
      const maxOffset = Math.max(0.05, this.noiseBuf.duration - 0.25);
      for (const grain of plan.noises) {
        const peak = clamp(grain.gain, 0, 1.4);
        if (peak < 0.0005) continue;
        const t0 = baseTime + Math.max(0, grain.delay);
        const atk = Math.max(0.00015, grain.attack);
        const dec = Math.max(0.002, grain.decay);
        const f0 = clamp(grain.freqStart, 30, maxHz);
        const f1 = clamp(grain.freqEnd, 30, maxHz);

        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;

        const filt = ctx.createBiquadFilter();
        filt.type = grain.filterType;
        filt.Q.value = clamp(grain.Q, 0.3, 12);
        filt.frequency.setValueAtTime(f0, t0);
        if (Math.abs(f1 - f0) > 1 && grain.freqRampDur > 0.0004) {
          filt.frequency.exponentialRampToValueAtTime(f1, t0 + grain.freqRampDur);
        }

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(peak, t0 + atk);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + atk + dec);

        src.connect(filt);
        filt.connect(g);
        g.connect(dryVoice);

        if (grain.wetSend > 0.02) {
          const ws = ctx.createGain();
          ws.gain.value = clamp(grain.wetSend, 0, 1);
          g.connect(ws);
          ws.connect(wetVoice);
        }

        const playDur = atk + dec + 0.012;
        src.start(t0, this.rng() * maxOffset, playDur);
      }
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

  private initContinuousLoops(ctx: BaseAudioContext): void {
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
    this.rollSrc = rollSrc;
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
    this.ambSrc = ambSrc;
    this.ambienceGain = ag;
  }

  private buildNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * 2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = this.rng() * 2 - 1;
      last = 0.82 * last + 0.18 * white;
      ch[i] = clamp(white * 0.72 + last * 0.52, -1, 1);
    }
    return buf;
  }

  private buildRoomImpulse(ctx: BaseAudioContext): AudioBuffer {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 0.44);
    const buf = ctx.createBuffer(2, len, sr);
    const earlyTaps: readonly (readonly [number, number, number])[] = [
      [0.011, 0.24, 0.16],
      [0.018, 0.15, 0.22],
      [0.027, 0.14, 0.11],
      [0.041, 0.09, 0.12],
    ];
    for (let c = 0; c < 2; c++) {
      const data = buf.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const decay = Math.exp((-6.8 * i) / len);
        const raw = (this.rng() * 2 - 1) * decay * 0.26;
        lp = lp * 0.62 + raw * 0.38;
        data[i] = lp;
      }
      for (const [sec, lGain, rGain] of earlyTaps) {
        const idx = Math.floor(sec * sr);
        if (idx < len) {
          data[idx] += c === 0 ? lGain : rGain;
        }
      }
    }
    return buf;
  }

  playSmokeInhale(pan = 0): void {
    if (!this.isReady() || !this.noiseBuf) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const out = this.createPannedBus(clamp(pan, -0.85, 0.85));

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.65;
    bp.frequency.setValueAtTime(1450, now);
    bp.frequency.exponentialRampToValueAtTime(2400, now + 0.34);
    bp.frequency.exponentialRampToValueAtTime(980, now + 0.66);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.058, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.68);

    src.connect(bp);
    bp.connect(g);
    g.connect(out);
    src.start(now, this.rng() * 1.1, 0.72);
  }

  playSmokePuff(pan = 0): void {
    if (!this.isReady() || !this.noiseBuf) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const out = this.createPannedBus(clamp(pan, -0.85, 0.85));

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.05;
    bp.frequency.setValueAtTime(520, now);
    bp.frequency.exponentialRampToValueAtTime(1320, now + 0.20);
    bp.frequency.exponentialRampToValueAtTime(320, now + 0.74);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.115, now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.76);

    src.connect(bp);
    bp.connect(g);
    g.connect(out);
    src.start(now, this.rng() * 1.1, 0.80);
  }

  playChalkDustKnock(pan = 0): void {
    if (!this.isReady()) return;
    const ctx = this.ctx!;
    const baseNow = ctx.currentTime;
    const out = this.createPannedBus(clamp(pan, -0.85, 0.85));
    const offsets = [0, 0.095, 0.19, 0.28];

    for (let i = 0; i < offsets.length; i++) {
      const t = baseNow + offsets[i];
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(640 + i * 55, t);
      osc.frequency.exponentialRampToValueAtTime(240, t + 0.032);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.11, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.038);
      osc.connect(g);
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.045);

      if (this.noiseBuf) {
        const n = ctx.createBufferSource();
        n.buffer = this.noiseBuf;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 2600;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.0001, t);
        ng.gain.linearRampToValueAtTime(0.065, t + 0.004);
        ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
        n.connect(hp);
        hp.connect(ng);
        ng.connect(out);
        n.start(t, this.rng() * 1.3, 0.07);
      }
    }
  }
}
