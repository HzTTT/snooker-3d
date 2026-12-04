import {
  EV_BALL, EV_BOUNCE, EV_CUSHION, EV_MISCUE, EV_OFF, EV_POCKET, EV_POT, EV_STRIKE,
} from '../../shared/physics.ts';
import type { PocketSurface, SimEvent } from '../../shared/physics.ts';
import type { GameVariant } from '../../shared/variants.ts';

export type TableAudioStyle = 'snooker' | 'chinese8' | 'pool';

export interface TableAudioProfile {
  readonly ballPitchScale: number;
  readonly railBodyHz: number;
  readonly railDamping: number;
  readonly brassRingGain: number;
  readonly brassRingHz: readonly [number, number];
  readonly pocketDropPitch: number;
  readonly trayResonanceGain: number;
  readonly trayResonanceHz: number;
  readonly netMuffle: number;
}

export interface AudioEventContext {
  readonly chalkLevel?: number;
  readonly oa?: number;
  readonly ob?: number;
  readonly el?: number;
  readonly tableStyle?: TableAudioStyle;
  readonly pocketImpactSpeed?: number;
  readonly clusterIndex?: number;
}

export type ToneWave = 'sine' | 'triangle' | 'sawtooth';
export type NoiseFilterType = 'bandpass' | 'highpass' | 'lowpass';

export interface ToneGrain {
  readonly delay: number;
  readonly wave: ToneWave;
  readonly freqStart: number;
  readonly freqEnd: number;
  readonly freqRampDur: number;
  readonly attack: number;
  readonly decay: number;
  readonly gain: number;
  readonly wetSend: number;
}

export interface NoiseGrain {
  readonly delay: number;
  readonly filterType: NoiseFilterType;
  readonly freqStart: number;
  readonly freqEnd: number;
  readonly freqRampDur: number;
  readonly Q: number;
  readonly attack: number;
  readonly decay: number;
  readonly gain: number;
  readonly wetSend: number;
}

export interface AcousticPlan {
  readonly tones: readonly ToneGrain[];
  readonly noises: readonly NoiseGrain[];
  readonly drive: number;
  readonly duration: number;
}

export const TABLE_AUDIO_PROFILES: Readonly<Record<TableAudioStyle, TableAudioProfile>> = {
  snooker: {
    ballPitchScale: 1.075,
    railBodyHz: 390,
    railDamping: 0.92,
    brassRingGain: 0.55,
    brassRingHz: [635, 1320],
    pocketDropPitch: 0.96,
    trayResonanceGain: 0.18,
    trayResonanceHz: 295,
    netMuffle: 0.78,
  },
  chinese8: {
    ballPitchScale: 1.0,
    railBodyHz: 465,
    railDamping: 1.06,
    brassRingGain: 1.0,
    brassRingHz: [585, 1185],
    pocketDropPitch: 1.0,
    trayResonanceGain: 0.65,
    trayResonanceHz: 380,
    netMuffle: 0.42,
  },
  pool: {
    ballPitchScale: 0.99,
    railBodyHz: 345,
    railDamping: 0.88,
    brassRingGain: 0.16,
    brassRingHz: [540, 1080],
    pocketDropPitch: 0.92,
    trayResonanceGain: 1.0,
    trayResonanceHz: 430,
    netMuffle: 0.25,
  },
};

export function tableStyleForVariant(variant?: GameVariant): TableAudioStyle {
  if (!variant || variant === 'snooker') return 'snooker';
  if (variant === 'chinese8' || variant === 'cards') return 'chinese8';
  return 'pool';
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function computeDuration(tones: readonly ToneGrain[], noises: readonly NoiseGrain[]): number {
  let maxEnd = 0.02;
  for (const t of tones) {
    const end = t.delay + t.attack + t.decay + 0.008;
    if (end > maxEnd) maxEnd = end;
  }
  for (const n of noises) {
    const end = n.delay + n.attack + n.decay + 0.01;
    if (end > maxEnd) maxEnd = end;
  }
  return maxEnd;
}

export function planBallClack(
  speed: number,
  ctx: AudioEventContext = {},
  jitter01 = 0.5,
  tanSpeed = 0,
): AcousticPlan {
  const profile = TABLE_AUDIO_PROFILES[ctx.tableStyle ?? 'snooker'];
  const v = clamp(speed, 0.03, 8.5);
  const u01 = clamp(v / 5.2, 0, 1);
  const bright = Math.pow(u01, 1.38);
  const amp = clamp(0.035 + Math.pow(u01, 0.88) * 0.88, 0.035, 0.95);
  const clusterAtten = ctx.clusterIndex ? Math.pow(0.84, Math.min(ctx.clusterIndex, 5)) : 1;
  const g = amp * clusterAtten;
  const stiffLift = 1 + 0.075 * Math.pow(u01, 1.2);
  const pitch = profile.ballPitchScale * (0.968 + clamp(jitter01, 0, 1) * 0.064);
  const glance = clamp(Math.abs(tanSpeed) / Math.max(v, 0.25), 0, 2.5) / 2.5;

  const tones: ToneGrain[] = [
    {
      delay: 0,
      wave: 'triangle',
      freqStart: (560 + 520 * u01) * pitch,
      freqEnd: (340 + 230 * u01) * pitch,
      freqRampDur: 0.009,
      attack: 0.0014 - 0.0010 * u01,
      decay: 0.014 - 0.004 * u01,
      gain: g * (0.58 - 0.44 * Math.pow(u01, 0.85)) * (1 - 0.22 * glance),
      wetSend: 0.12 + 0.16 * u01,
    },
    {
      delay: 0,
      wave: 'sine',
      freqStart: 2860 * pitch * (1 + 0.055 * u01),
      freqEnd: 2860 * pitch,
      freqRampDur: 0.0045,
      attack: 0.0009 - 0.00065 * u01,
      decay: 0.015 + 0.010 * u01,
      gain: g * (0.14 + 0.44 * Math.pow(u01, 0.82)),
      wetSend: 0.24 + 0.30 * bright,
    },
    {
      delay: 0,
      wave: 'sine',
      freqStart: 4820 * pitch * stiffLift * (1 + 0.04 * u01),
      freqEnd: 4820 * pitch * stiffLift,
      freqRampDur: 0.0035,
      attack: 0.00055 - 0.00038 * u01,
      decay: 0.010 + 0.006 * u01,
      gain: g * (0.015 + 0.38 * Math.pow(u01, 1.12)),
      wetSend: 0.28 + 0.34 * bright,
    },
    {
      delay: 0,
      wave: 'sine',
      freqStart: 6680 * pitch * stiffLift * (1 + 0.035 * u01),
      freqEnd: 6680 * pitch * stiffLift,
      freqRampDur: 0.0028,
      attack: 0.00035 - 0.0002 * u01,
      decay: 0.0065 + 0.004 * bright,
      gain: g * (0.004 + 0.29 * Math.pow(u01, 1.55)),
      wetSend: 0.30 + 0.36 * bright,
    },
  ];

  if (u01 > 0.22) {
    const hiNorm = clamp((u01 - 0.22) / 0.78, 0, 1);
    const f4 = 9550 * pitch * stiffLift;
    tones.push({
      delay: 0,
      wave: 'sine',
      freqStart: f4 * 1.03,
      freqEnd: f4,
      freqRampDur: 0.002,
      attack: 0.00018,
      decay: 0.004 + 0.0026 * bright,
      gain: g * 0.15 * Math.pow(hiNorm, 1.45),
      wetSend: 0.34 + 0.32 * bright,
    });
  }

  const clickHz = (1150 + 5450 * Math.pow(u01, 1.05) + 600 * glance) * profile.ballPitchScale;
  const noises: NoiseGrain[] = [
    {
      delay: 0,
      filterType: 'bandpass',
      freqStart: clickHz,
      freqEnd: clickHz * 0.72,
      freqRampDur: 0.0032,
      Q: 1.45 + 0.75 * bright,
      attack: 0.0006 - 0.00046 * u01,
      decay: 0.0052 - 0.0026 * u01,
      gain: g * (0.18 + 0.50 * Math.pow(u01, 0.92)),
      wetSend: 0.22 + 0.36 * bright,
    },
  ];

  if (u01 > 0.35) {
    const crackNorm = clamp((u01 - 0.35) / 0.65, 0, 1);
    noises.push({
      delay: 0,
      filterType: 'bandpass',
      freqStart: 6400 + 2200 * bright,
      freqEnd: 5200 + 1800 * bright,
      freqRampDur: 0.0022,
      Q: 1.2,
      attack: 0.00015,
      decay: 0.0024,
      gain: g * 0.32 * Math.pow(crackNorm, 1.25),
      wetSend: 0.32 + 0.3 * bright,
    });
  }

  return {
    tones,
    noises,
    drive: clamp((u01 - 0.3) * 0.75, 0, 0.55),
    duration: computeDuration(tones, noises),
  };
}

export function planCushion(
  speed: number,
  ctx: AudioEventContext = {},
  jitter01 = 0.5,
  tanSpeed = 0,
): AcousticPlan {
  const profile = TABLE_AUDIO_PROFILES[ctx.tableStyle ?? 'snooker'];
  const v = clamp(speed, 0.03, 7.5);
  const u01 = clamp(v / 4.4, 0, 1);
  const bright = Math.pow(u01, 1.35);
  const amp = clamp(0.04 + Math.pow(u01, 0.84) * 0.82, 0.04, 0.88);
  const pitch = 0.97 + clamp(jitter01, 0, 1) * 0.06;
  const tan = clamp(Math.abs(tanSpeed) / 3.5, 0, 1);
  const railHz = profile.railBodyHz;
  const damp = profile.railDamping;

  const tones: ToneGrain[] = [
    {
      delay: 0,
      wave: 'sine',
      freqStart: (96 + 116 * Math.pow(u01, 1.05)) * pitch,
      freqEnd: (52 + 24 * u01) * pitch,
      freqRampDur: (0.062 - 0.022 * u01) / damp,
      attack: 0.0075 - 0.006 * u01,
      decay: (0.072 - 0.020 * u01) / damp,
      gain: amp * (0.64 + 0.14 * u01),
      wetSend: 0.08 + 0.14 * u01,
    },
    {
      delay: 0,
      wave: 'sine',
      freqStart: (72 + 26 * u01) * pitch,
      freqEnd: 46 * pitch,
      freqRampDur: 0.065,
      attack: 0.004,
      decay: 0.082,
      gain: amp * (0.12 + 0.24 * Math.pow(u01, 1.15)),
      wetSend: 0.06,
    },
    {
      delay: 0,
      wave: 'triangle',
      freqStart: railHz * (0.82 + 0.56 * u01) * pitch,
      freqEnd: railHz * (0.58 + 0.18 * u01) * pitch,
      freqRampDur: 0.028,
      attack: 0.0032 - 0.0024 * u01,
      decay: (0.036 - 0.008 * u01) / damp,
      gain: amp * (0.04 + 0.44 * Math.pow(u01, 1.18)),
      wetSend: 0.18 + 0.28 * bright,
    },
  ];

  if (u01 > 0.20) {
    const snapNorm = clamp((u01 - 0.20) / 0.80, 0, 1);
    tones.push({
      delay: 0,
      wave: 'sine',
      freqStart: (railHz * 2.1 + 320 * u01) * pitch,
      freqEnd: railHz * 1.3 * pitch,
      freqRampDur: 0.018,
      attack: 0.001,
      decay: 0.022,
      gain: amp * 0.26 * Math.pow(snapNorm, 1.2),
      wetSend: 0.24 + 0.26 * bright,
    });
  }

  const noseHz = 270 + 1520 * Math.pow(u01, 1.18);
  const noises: NoiseGrain[] = [
    {
      delay: 0,
      filterType: 'bandpass',
      freqStart: noseHz,
      freqEnd: noseHz * 0.62,
      freqRampDur: 0.024,
      Q: 1.0 + 0.65 * u01,
      attack: 0.0048 - 0.0036 * u01,
      decay: 0.038 - 0.012 * u01,
      gain: amp * (0.14 + 0.54 * Math.pow(u01, 1.05)),
      wetSend: 0.18 + 0.28 * bright,
    },
  ];

  if (tan > 0.12) {
    noises.push({
      delay: 0.001,
      filterType: 'bandpass',
      freqStart: 980 + 820 * tan,
      freqEnd: 620 + 400 * tan,
      freqRampDur: 0.025,
      Q: 1.8,
      attack: 0.003,
      decay: 0.026,
      gain: amp * 0.15 * tan,
      wetSend: 0.18,
    });
  }

  return {
    tones,
    noises,
    drive: clamp((u01 - 0.32) * 0.65, 0, 0.45),
    duration: computeDuration(tones, noises),
  };
}

export function planPocketHit(
  speed: number,
  surface: PocketSurface = 'leather',
  ctx: AudioEventContext = {},
  jitter01 = 0.5,
): AcousticPlan {
  const profile = TABLE_AUDIO_PROFILES[ctx.tableStyle ?? 'snooker'];
  const v = clamp(speed, 0.05, 7.5);
  const u01 = clamp(v / 4.8, 0, 1);
  const bright = Math.pow(u01, 1.3);
  const amp = clamp(0.05 + Math.pow(u01, 0.82) * 0.74, 0.05, 0.82);
  const pitch = 0.965 + clamp(jitter01, 0, 1) * 0.07;

  const tones: ToneGrain[] = [];
  const noises: NoiseGrain[] = [];

  if (surface === 'jaw') {
    tones.push(
      {
        delay: 0,
        wave: 'triangle',
        freqStart: (165 + 115 * u01) * pitch,
        freqEnd: 82 * pitch,
        freqRampDur: 0.034,
        attack: 0.003 - 0.002 * u01,
        decay: 0.042 - 0.010 * u01,
        gain: amp * 0.54,
        wetSend: 0.15 + 0.18 * u01,
      },
      {
        delay: 0,
        wave: 'sine',
        freqStart: (1460 + 620 * u01) * pitch,
        freqEnd: (1180 + 380 * u01) * pitch,
        freqRampDur: 0.012,
        attack: 0.0008,
        decay: 0.014,
        gain: amp * (0.04 + 0.18 * bright),
        wetSend: 0.25 + 0.25 * bright,
      },
    );
    noises.push({
      delay: 0,
      filterType: 'bandpass',
      freqStart: 640 + 1250 * u01,
      freqEnd: 460 + 640 * u01,
      freqRampDur: 0.02,
      Q: 1.35,
      attack: 0.0018 - 0.001 * u01,
      decay: 0.026 - 0.008 * u01,
      gain: amp * (0.18 + 0.32 * u01),
      wetSend: 0.2 + 0.25 * bright,
    });
  } else if (surface === 'rim') {
    tones.push(
      {
        delay: 0,
        wave: 'triangle',
        freqStart: (240 + 95 * u01) * pitch,
        freqEnd: 105 * pitch,
        freqRampDur: 0.026,
        attack: 0.0012,
        decay: 0.032,
        gain: amp * 0.34,
        wetSend: 0.18,
      },
      {
        delay: 0,
        wave: 'sine',
        freqStart: (1380 + 820 * u01) * pitch,
        freqEnd: (1260 + 680 * u01) * pitch,
        freqRampDur: 0.01,
        attack: 0.0005,
        decay: 0.015,
        gain: amp * (0.12 + 0.26 * bright),
        wetSend: 0.28 + 0.25 * bright,
      },
      {
        delay: 0,
        wave: 'sine',
        freqStart: (2780 + 960 * u01) * pitch,
        freqEnd: (2620 + 860 * u01) * pitch,
        freqRampDur: 0.008,
        attack: 0.0003,
        decay: 0.010,
        gain: amp * (0.06 + 0.22 * bright),
        wetSend: 0.3 + 0.28 * bright,
      },
    );
    noises.push({
      delay: 0,
      filterType: 'bandpass',
      freqStart: 1750 + 2350 * bright,
      freqEnd: 1200 + 1400 * bright,
      freqRampDur: 0.012,
      Q: 1.6,
      attack: 0.0005,
      decay: 0.014,
      gain: amp * (0.18 + 0.36 * bright),
      wetSend: 0.26 + 0.3 * bright,
    });
  } else {
    tones.push({
      delay: 0,
      wave: 'triangle',
      freqStart: (185 + 115 * u01) * pitch,
      freqEnd: 74 * pitch,
      freqRampDur: 0.044,
      attack: 0.0035 - 0.0024 * u01,
      decay: 0.050 - 0.012 * u01,
      gain: amp * 0.54,
      wetSend: 0.14 + 0.18 * u01,
    });
    const brassGain = profile.brassRingGain * (0.12 + 0.88 * Math.pow(u01, 1.15));
    if (brassGain > 0.02) {
      tones.push(
        {
          delay: 0.001,
          wave: 'sine',
          freqStart: profile.brassRingHz[0] * pitch,
          freqEnd: profile.brassRingHz[0] * pitch * 0.985,
          freqRampDur: 0.032,
          attack: 0.0012,
          decay: 0.034,
          gain: amp * 0.18 * brassGain,
          wetSend: 0.3 + 0.2 * bright,
        },
        {
          delay: 0.001,
          wave: 'sine',
          freqStart: profile.brassRingHz[1] * pitch,
          freqEnd: profile.brassRingHz[1] * pitch * 0.985,
          freqRampDur: 0.024,
          attack: 0.0009,
          decay: 0.024,
          gain: amp * 0.11 * brassGain,
          wetSend: 0.32 + 0.24 * bright,
        },
      );
    }
    noises.push({
      delay: 0,
      filterType: 'bandpass',
      freqStart: 620 + 1620 * bright,
      freqEnd: 460 + 680 * bright,
      freqRampDur: 0.022,
      Q: 1.3,
      attack: 0.0022 - 0.0014 * u01,
      decay: 0.028 - 0.008 * u01,
      gain: amp * (0.18 + 0.38 * Math.pow(u01, 1.05)),
      wetSend: 0.2 + 0.26 * bright,
    });
  }

  return {
    tones,
    noises,
    drive: clamp((u01 - 0.35) * 0.55, 0, 0.4),
    duration: computeDuration(tones, noises),
  };
}

export function planPotDrop(
  speed: number,
  ctx: AudioEventContext = {},
  jitter01 = 0.5,
): AcousticPlan {
  const profile = TABLE_AUDIO_PROFILES[ctx.tableStyle ?? 'snooker'];
  const priorImpact = Math.max(0, ctx.pocketImpactSpeed ?? 0);
  const rawSpeed = clamp(speed, 0.15, 7.5);
  const effSpeed = priorImpact > 0
    ? Math.max(rawSpeed, rawSpeed * 0.55 + priorImpact * 0.65)
    : rawSpeed;
  const u01 = clamp((effSpeed - 0.25) / 4.0, 0, 1);
  const bright = Math.pow(u01, 1.35);
  const amp = clamp(0.16 + Math.pow(u01, 0.85) * 0.74, 0.16, 0.92);
  const pitch = 0.97 + clamp(jitter01, 0, 1) * 0.06;

  const tones: ToneGrain[] = [];
  const noises: NoiseGrain[] = [];

  if (u01 < 0.65) {
    const rollWeight = 1 - clamp(u01 / 0.65, 0, 1);
    noises.push({
      delay: 0,
      filterType: 'bandpass',
      freqStart: 320 + 180 * u01,
      freqEnd: 210 + 110 * u01,
      freqRampDur: 0.052,
      Q: 1.4,
      attack: 0.014,
      decay: 0.058,
      gain: amp * 0.24 * rollWeight,
      wetSend: 0.12,
    });
  }

  if (u01 > 0.14) {
    const slapNorm = clamp((u01 - 0.14) / 0.86, 0, 1);
    const slapGain = amp * 0.46 * Math.pow(slapNorm, 1.2);
    noises.push({
      delay: 0.004,
      filterType: 'bandpass',
      freqStart: 920 + 2150 * Math.pow(slapNorm, 1.15),
      freqEnd: 580 + 920 * slapNorm,
      freqRampDur: 0.024,
      Q: 1.45,
      attack: 0.0028 - 0.0021 * slapNorm,
      decay: 0.032 - 0.009 * slapNorm,
      gain: slapGain,
      wetSend: 0.22 + 0.30 * bright,
    });
  }

  const brassGain = profile.brassRingGain * (0.08 + 0.92 * bright);
  if (brassGain > 0.03 && u01 > 0.18) {
    tones.push(
      {
        delay: 0.005,
        wave: 'sine',
        freqStart: profile.brassRingHz[0] * pitch,
        freqEnd: profile.brassRingHz[0] * pitch * 0.985,
        freqRampDur: 0.036,
        attack: 0.0014,
        decay: 0.038,
        gain: amp * 0.17 * brassGain,
        wetSend: 0.28 + 0.24 * bright,
      },
      {
        delay: 0.005,
        wave: 'sine',
        freqStart: profile.brassRingHz[1] * pitch,
        freqEnd: profile.brassRingHz[1] * pitch * 0.985,
        freqRampDur: 0.024,
        attack: 0.001,
        decay: 0.024,
        gain: amp * 0.10 * brassGain,
        wetSend: 0.32 + 0.24 * bright,
      },
    );
  }

  if (u01 > 0.32) {
    const rattle = Math.pow(clamp((u01 - 0.32) / 0.68, 0, 1), 1.2);
    tones.push(
      {
        delay: 0.004,
        wave: 'sine',
        freqStart: (1680 + 1150 * bright) * pitch,
        freqEnd: (1460 + 950 * bright) * pitch,
        freqRampDur: 0.012,
        attack: 0.0005,
        decay: 0.014,
        gain: amp * 0.22 * rattle,
        wetSend: 0.3 + 0.25 * bright,
      },
      {
        delay: 0.020,
        wave: 'sine',
        freqStart: (2850 + 1100 * bright) * pitch,
        freqEnd: (2620 + 920 * bright) * pitch,
        freqRampDur: 0.010,
        attack: 0.0004,
        decay: 0.012,
        gain: amp * 0.18 * rattle,
        wetSend: 0.32 + 0.25 * bright,
      },
    );
    noises.push({
      delay: 0.019,
      filterType: 'bandpass',
      freqStart: 2200 + 1800 * bright,
      freqEnd: 1500 + 1000 * bright,
      freqRampDur: 0.014,
      Q: 1.7,
      attack: 0.0006,
      decay: 0.016,
      gain: amp * 0.26 * rattle,
      wetSend: 0.28 + 0.28 * bright,
    });
  }

  const dropDelay = 0.070 - 0.034 * u01;
  tones.push({
    delay: dropDelay,
    wave: 'triangle',
    freqStart: (136 + 118 * u01) * profile.pocketDropPitch * pitch,
    freqEnd: (62 + 22 * u01) * profile.pocketDropPitch * pitch,
    freqRampDur: 0.056,
    attack: 0.010 - 0.0075 * u01,
    decay: 0.068 + 0.018 * (1 - profile.netMuffle),
    gain: amp * (0.34 + 0.24 * u01) * (1 - 0.16 * profile.netMuffle * (1 - u01)),
    wetSend: 0.16 + 0.20 * u01,
  });
  noises.push({
    delay: dropDelay,
    filterType: 'bandpass',
    freqStart: 300 + 740 * bright,
    freqEnd: 200 + 380 * bright,
    freqRampDur: 0.042,
    Q: 1.25,
    attack: 0.006 - 0.004 * u01,
    decay: 0.046,
    gain: amp * (0.14 + 0.24 * u01) * (1 - 0.22 * profile.netMuffle * (1 - u01)),
    wetSend: 0.18 + 0.22 * bright,
  });

  const settle1Delay = 0.145 - 0.045 * u01;
  tones.push({
    delay: settle1Delay,
    wave: 'triangle',
    freqStart: (126 + 120 * u01) * profile.pocketDropPitch * pitch,
    freqEnd: (60 + 30 * u01) * profile.pocketDropPitch * pitch,
    freqRampDur: 0.05,
    attack: 0.008 - 0.0055 * u01,
    decay: 0.062,
    gain: amp * (0.16 + 0.18 * u01),
    wetSend: 0.16 + 0.22 * u01,
  });

  const trayGain = profile.trayResonanceGain * (0.18 + 0.82 * bright);
  if (trayGain > 0.08 && u01 > 0.22) {
    tones.push({
      delay: settle1Delay + 0.004,
      wave: 'triangle',
      freqStart: profile.trayResonanceHz * (0.9 + 0.28 * u01) * pitch,
      freqEnd: profile.trayResonanceHz * 0.62 * pitch,
      freqRampDur: 0.044,
      attack: 0.0025,
      decay: 0.054,
      gain: amp * 0.24 * trayGain,
      wetSend: 0.24 + 0.22 * bright,
    });
    noises.push({
      delay: settle1Delay + 0.003,
      filterType: 'bandpass',
      freqStart: 540 + 880 * bright,
      freqEnd: 360 + 480 * bright,
      freqRampDur: 0.04,
      Q: 1.5,
      attack: 0.003,
      decay: 0.042,
      gain: amp * 0.20 * trayGain,
      wetSend: 0.22 + 0.2 * bright,
    });
  }

  const settle2Delay = 0.225 - 0.055 * u01;
  tones.push({
    delay: settle2Delay,
    wave: 'triangle',
    freqStart: (118 + 68 * u01) * profile.pocketDropPitch * pitch,
    freqEnd: 58 * profile.pocketDropPitch * pitch,
    freqRampDur: 0.052,
    attack: 0.006 - 0.003 * u01,
    decay: 0.058,
    gain: amp * (0.09 + 0.14 * u01),
    wetSend: 0.15 + 0.18 * u01,
  });

  if (u01 > 0.55 && profile.trayResonanceGain > 0.4) {
    tones.push({
      delay: settle2Delay + 0.006,
      wave: 'sine',
      freqStart: (1180 + 520 * u01) * pitch,
      freqEnd: (1020 + 420 * u01) * pitch,
      freqRampDur: 0.015,
      attack: 0.001,
      decay: 0.018,
      gain: amp * 0.09 * profile.trayResonanceGain * bright,
      wetSend: 0.26,
    });
  }

  return {
    tones,
    noises,
    drive: clamp((u01 - 0.4) * 0.55, 0, 0.38),
    duration: computeDuration(tones, noises),
  };
}

export function planStrike(
  speed: number,
  ctx: AudioEventContext = {},
  jitter01 = 0.5,
): AcousticPlan {
  const v = clamp(speed, 0.1, 9.0);
  const u01 = clamp(v / 6.2, 0, 1);
  const bright = Math.pow(u01, 1.32);
  const amp = clamp(0.08 + Math.pow(u01, 0.82) * 0.86, 0.08, 0.94);

  const oa = clamp(ctx.oa ?? 0, -0.65, 0.65);
  const ob = clamp(ctx.ob ?? 0, -0.65, 0.65);
  const el = clamp(ctx.el ?? 0, 0, 1.4);
  const dryness = 1 - clamp(ctx.chalkLevel ?? 1, 0, 1);

  const topAmt = clamp(ob / 0.55, 0, 1);
  const drawAmt = clamp(-ob / 0.55, 0, 1);
  const sideAmt = clamp(Math.abs(oa) / 0.55, 0, 1);
  const elevAmt = clamp(el / 0.65, 0, 1);
  const pitch = 0.98 + clamp(jitter01, 0, 1) * 0.04;

  const bodyPitchMul = 1 + 0.24 * topAmt - 0.22 * drawAmt;
  const bodyStartHz = (345 + 115 * u01 + 135 * dryness) * bodyPitchMul * pitch;
  const bodyEndHz = (158 + 52 * dryness) * (1 + 0.36 * topAmt - 0.28 * drawAmt) * pitch;
  const bodyDecay = (0.036 - 0.008 * dryness) * (1 - 0.24 * topAmt + 0.22 * drawAmt);
  const bodyGain = amp * (0.44 - 0.14 * dryness) * (1 - 0.28 * topAmt + 0.08 * drawAmt - 0.08 * sideAmt);

  const tones: ToneGrain[] = [
    {
      delay: 0,
      wave: 'triangle',
      freqStart: bodyStartHz,
      freqEnd: bodyEndHz,
      freqRampDur: bodyDecay * 0.84,
      attack: 0.0024 - 0.0018 * u01,
      decay: bodyDecay,
      gain: Math.max(0.01, bodyGain),
      wetSend: 0.14 + 0.18 * u01,
    },
  ];

  const chestGain =
    amp *
    (0.16 * (1 - 0.78 * topAmt) + 0.44 * drawAmt + 0.24 * elevAmt) *
    (0.32 + 0.68 * u01) *
    (1 - 0.35 * dryness);
  if (chestGain > 0.015) {
    tones.push({
      delay: 0,
      wave: 'sine',
      freqStart: (155 + 58 * u01 + 45 * elevAmt) * pitch,
      freqEnd: (76 + 16 * elevAmt) * pitch,
      freqRampDur: 0.034 + 0.008 * drawAmt,
      attack: 0.0026 - 0.0017 * u01,
      decay: 0.036 + 0.009 * drawAmt,
      gain: chestGain,
      wetSend: 0.10 + 0.12 * u01,
    });
  }

  const shaftStartHz = (1020 + 260 * u01 + 420 * topAmt - 180 * drawAmt + 220 * dryness) * pitch;
  const shaftEndHz = shaftStartHz * (0.66 + 0.08 * topAmt);
  tones.push({
    delay: 0,
    wave: 'triangle',
    freqStart: shaftStartHz,
    freqEnd: shaftEndHz,
    freqRampDur: 0.016 - 0.004 * topAmt,
    attack: 0.0012 - 0.0008 * u01,
    decay: 0.018 - 0.005 * topAmt,
    gain: amp * (0.11 + 0.20 * u01) * (1 + 0.42 * topAmt - 0.12 * drawAmt),
    wetSend: 0.20 + 0.24 * bright,
  });

  if (sideAmt > 0.15) {
    tones.push({
      delay: 0.001,
      wave: 'sine',
      freqStart: (1560 + 380 * u01) * pitch,
      freqEnd: (1180 + 260 * u01) * pitch,
      freqRampDur: 0.014,
      attack: 0.001,
      decay: 0.016,
      gain: amp * 0.14 * sideAmt * (0.35 + 0.65 * u01),
      wetSend: 0.22 + 0.2 * bright,
    });
  }

  const phenoHz = (2320 + 620 * u01 + 820 * topAmt - 240 * drawAmt + 520 * dryness) * pitch;
  tones.push({
    delay: 0,
    wave: 'sine',
    freqStart: phenoHz,
    freqEnd: phenoHz * 0.96,
    freqRampDur: 0.008,
    attack: 0.00045 - 0.0003 * u01,
    decay: 0.007 + 0.0045 * u01,
    gain: amp * (0.025 + 0.18 * bright + 0.14 * topAmt * (0.32 + 0.68 * u01) + 0.14 * dryness),
    wetSend: 0.26 + 0.30 * bright,
  });

  const popHz = clamp(
    860 + 1480 * Math.pow(u01, 1.12) + 980 * topAmt - 220 * drawAmt + 580 * dryness,
    450,
    5400,
  );
  const noises: NoiseGrain[] = [
    {
      delay: 0,
      filterType: 'bandpass',
      freqStart: popHz,
      freqEnd: popHz * (0.76 + 0.16 * topAmt),
      freqRampDur: 0.014,
      Q: 1.65 + 0.55 * topAmt + 1.0 * dryness,
      attack: 0.0022 - 0.0017 * u01,
      decay: (0.017 - 0.005 * u01) * (1 - 0.28 * topAmt) * (1 - 0.25 * dryness),
      gain: amp * (0.30 + 0.38 * Math.pow(u01, 0.95)) * (1 + 0.20 * topAmt),
      wetSend: 0.20 + 0.28 * bright,
    },
  ];

  if (drawAmt > 0.08) {
    const zipScale = Math.pow(u01, 1.12);
    noises.push(
      {
        delay: 0.0025,
        filterType: 'bandpass',
        freqStart: 2950 + 1250 * u01 + 520 * drawAmt,
        freqEnd: 4700 + 1400 * u01 + 600 * drawAmt,
        freqRampDur: 0.022,
        Q: 2.5 + 1.0 * drawAmt,
        attack: 0.0032,
        decay: 0.018 + 0.015 * u01 * drawAmt,
        gain: amp * drawAmt * (0.10 + 0.68 * zipScale) * (1 - 0.28 * dryness),
        wetSend: 0.24 + 0.28 * bright,
      },
      {
        delay: 0.004,
        filterType: 'bandpass',
        freqStart: 4750 + 950 * u01,
        freqEnd: 6150 + 1100 * u01,
        freqRampDur: 0.016,
        Q: 2.6,
        attack: 0.0025,
        decay: 0.016 + 0.010 * u01,
        gain: amp * drawAmt * 0.44 * Math.pow(u01, 1.18) * (1 - 0.25 * dryness),
        wetSend: 0.26 + 0.24 * bright,
      },
    );
  }

  if (sideAmt > 0.15) {
    noises.push({
      delay: 0.002,
      filterType: 'bandpass',
      freqStart: 2350 + 950 * u01,
      freqEnd: 3300 + 950 * u01,
      freqRampDur: 0.016,
      Q: 3.2,
      attack: 0.0022,
      decay: 0.012 + 0.006 * u01,
      gain: amp * sideAmt * (0.04 + 0.18 * Math.pow(u01, 1.15)),
      wetSend: 0.22 + 0.22 * bright,
    });
  }

  return {
    tones,
    noises,
    drive: clamp((u01 - 0.28) * 0.72 + drawAmt * u01 * 0.22, 0, 0.58),
    duration: computeDuration(tones, noises),
  };
}

export function planMiscue(speed: number, jitter01 = 0.5): AcousticPlan {
  const v = clamp(speed, 0.15, 7.5);
  const u01 = clamp(v / 5.0, 0, 1);
  const amp = clamp(0.22 + Math.pow(u01, 0.8) * 0.62, 0.22, 0.86);
  const pitch = 0.96 + clamp(jitter01, 0, 1) * 0.08;

  const tones: ToneGrain[] = [
    {
      delay: 0,
      wave: 'sawtooth',
      freqStart: 1720 * pitch,
      freqEnd: 880 * pitch,
      freqRampDur: 0.046,
      attack: 0.001,
      decay: 0.052,
      gain: amp * 0.19,
      wetSend: 0.28,
    },
    {
      delay: 0,
      wave: 'sawtooth',
      freqStart: 3060 * pitch,
      freqEnd: 1620 * pitch,
      freqRampDur: 0.044,
      attack: 0.001,
      decay: 0.048,
      gain: amp * 0.16,
      wetSend: 0.32,
    },
    {
      delay: 0,
      wave: 'sine',
      freqStart: 4250 * pitch,
      freqEnd: 3850 * pitch,
      freqRampDur: 0.014,
      attack: 0.0005,
      decay: 0.016,
      gain: amp * 0.16,
      wetSend: 0.34,
    },
  ];

  const noises: NoiseGrain[] = [
    {
      delay: 0,
      filterType: 'highpass',
      freqStart: 2300 + 800 * u01,
      freqEnd: 1900 + 500 * u01,
      freqRampDur: 0.032,
      Q: 0.9,
      attack: 0.001,
      decay: 0.036,
      gain: amp * 0.44,
      wetSend: 0.3,
    },
  ];

  return {
    tones,
    noises,
    drive: 0.28,
    duration: computeDuration(tones, noises),
  };
}

export function planBounce(speed: number, jitter01 = 0.5): AcousticPlan {
  const v = clamp(speed, 0.05, 6.0);
  const u01 = clamp(v / 3.5, 0, 1);
  const amp = clamp(0.05 + Math.pow(u01, 0.85) * 0.54, 0.05, 0.60);
  const pitch = 0.96 + clamp(jitter01, 0, 1) * 0.08;

  const tones: ToneGrain[] = [
    {
      delay: 0,
      wave: 'sine',
      freqStart: (175 + 95 * u01) * pitch,
      freqEnd: 70 * pitch,
      freqRampDur: 0.048,
      attack: 0.0025 - 0.0015 * u01,
      decay: 0.055,
      gain: amp * 0.52,
      wetSend: 0.18,
    },
  ];
  const noises: NoiseGrain[] = [
    {
      delay: 0,
      filterType: 'bandpass',
      freqStart: 440 + 760 * u01,
      freqEnd: 280 + 420 * u01,
      freqRampDur: 0.025,
      Q: 1.2,
      attack: 0.002,
      decay: 0.028,
      gain: amp * 0.24,
      wetSend: 0.22,
    },
  ];
  return {
    tones,
    noises,
    drive: 0,
    duration: computeDuration(tones, noises),
  };
}

export function planSimEvent(
  ev: SimEvent,
  ctx: AudioEventContext = {},
  jitter01 = 0.5,
): AcousticPlan | null {
  const mergedCtx: AudioEventContext = {
    ...ctx,
    oa: ctx.oa ?? ev.oa,
    ob: ctx.ob ?? ev.ob,
    el: ctx.el ?? (ev.es !== undefined ? Math.asin(clamp(ev.es, 0, 1)) : undefined),
  };
  switch (ev.kind) {
    case EV_STRIKE:
      return planStrike(ev.speed, mergedCtx, jitter01);
    case EV_MISCUE:
      return planMiscue(ev.speed, jitter01);
    case EV_BALL:
      return planBallClack(ev.speed, mergedCtx, jitter01, ev.tanSpeed ?? 0);
    case EV_CUSHION:
      return planCushion(ev.speed, mergedCtx, jitter01, ev.tanSpeed ?? 0);
    case EV_POCKET:
      return planPocketHit(ev.speed, ev.surface ?? (ev.b < 0 ? 'jaw' : 'leather'), mergedCtx, jitter01);
    case EV_POT:
      return planPotDrop(ev.speed, mergedCtx, jitter01);
    case EV_BOUNCE:
    case EV_OFF:
      return planBounce(ev.speed, jitter01);
    default:
      return null;
  }
}
