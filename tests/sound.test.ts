import assert from 'node:assert/strict';
import { test } from 'node:test';

import { EV_BALL, EV_POCKET, EV_POT, EV_STRIKE, World } from '../shared/physics.ts';
import type { SimEvent } from '../shared/physics.ts';
import { newFrame } from '../shared/rules.ts';
import { TABLE_SPECS } from '../shared/variants.ts';
import {
  planBallClack,
  planCushion,
  planMiscue,
  planPocketHit,
  planPotDrop,
  planSimEvent,
  planStrike,
  tableStyleForVariant,
} from '../src/audio/acoustics.ts';
import type { AcousticPlan, NoiseFilterType } from '../src/audio/acoustics.ts';
import { SoundEngine } from '../src/audio/sound.ts';

const SR = 48000;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function biquadCoeffs(type: NoiseFilterType, freq: number, Q: number): [number, number, number, number, number] {
  const f = Math.min(Math.max(freq, 20), SR * 0.45);
  const w0 = (2 * Math.PI * f) / SR;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * Math.max(Q, 0.3));
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  const a0 = 1 + alpha;
  const a1 = -2 * cos;
  const a2 = 1 - alpha;
  if (type === 'bandpass') {
    b0 = alpha;
    b1 = 0;
    b2 = -alpha;
  } else if (type === 'highpass') {
    b0 = (1 + cos) * 0.5;
    b1 = -(1 + cos);
    b2 = (1 + cos) * 0.5;
  } else {
    b0 = (1 - cos) * 0.5;
    b1 = 1 - cos;
    b2 = (1 - cos) * 0.5;
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

function synthesizePlan(
  plan: AcousticPlan,
  durationSec = Math.max(0.16, plan.duration + 0.02),
  seed = 1337,
): Float32Array {
  const len = Math.ceil(durationSec * SR);
  const buf = new Float32Array(len);
  const rng = mulberry32(seed);

  for (const grain of plan.tones) {
    if (grain.gain < 0.0005) continue;
    const start = Math.floor(grain.delay * SR);
    const atkN = Math.max(1, Math.floor(grain.attack * SR));
    const decN = Math.max(1, Math.floor(grain.decay * SR));
    const rampN = Math.max(1, Math.floor(grain.freqRampDur * SR));
    const end = Math.min(len, start + atkN + decN);
    const f0 = Math.max(20, Math.min(grain.freqStart, SR * 0.45));
    const f1 = Math.max(20, Math.min(grain.freqEnd, SR * 0.45));
    const logRatio = Math.log(f1 / f0);
    const decRate = Math.log(0.0001 / grain.gain) / decN;
    let phase = 0;

    for (let i = start; i < end; i++) {
      const k = i - start;
      const frac = k < rampN ? k / rampN : 1;
      const freq = f0 * Math.exp(logRatio * frac);
      phase += freq / SR;
      const p = phase - Math.floor(phase);
      let s = 0;
      if (grain.wave === 'sine') {
        s = Math.sin(2 * Math.PI * p);
      } else if (grain.wave === 'triangle') {
        s = 1 - 4 * Math.abs(p - 0.5);
      } else {
        s = 2 * p - 1;
      }
      const env = k < atkN ? 0.0001 + (grain.gain - 0.0001) * (k / atkN) : grain.gain * Math.exp(decRate * (k - atkN));
      buf[i] += s * env;
    }
  }

  for (const grain of plan.noises) {
    if (grain.gain < 0.0005) continue;
    const start = Math.floor(grain.delay * SR);
    const atkN = Math.max(1, Math.floor(grain.attack * SR));
    const decN = Math.max(1, Math.floor(grain.decay * SR));
    const rampN = Math.max(1, Math.floor(grain.freqRampDur * SR));
    const end = Math.min(len, start + atkN + decN);
    const f0 = Math.max(30, Math.min(grain.freqStart, SR * 0.45));
    const f1 = Math.max(30, Math.min(grain.freqEnd, SR * 0.45));
    const logRatio = Math.log(f1 / f0);
    const decRate = Math.log(0.0001 / grain.gain) / decN;

    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    let lp = 0;
    let coeffs = biquadCoeffs(grain.filterType, f0, grain.Q);

    for (let i = start; i < end; i++) {
      const k = i - start;
      if (k > 0 && k <= rampN && (k & 15) === 0) {
        const freq = f0 * Math.exp(logRatio * (k / rampN));
        coeffs = biquadCoeffs(grain.filterType, freq, grain.Q);
      }
      const white = rng() * 2 - 1;
      lp = 0.82 * lp + 0.18 * white;
      const x0 = Math.max(-1, Math.min(1, white * 0.72 + lp * 0.52));
      const y0 = coeffs[0] * x0 + coeffs[1] * x1 + coeffs[2] * x2 - coeffs[3] * y1 - coeffs[4] * y2;
      x2 = x1;
      x1 = x0;
      y2 = y1;
      y1 = y0;
      const env = k < atkN ? 0.0001 + (grain.gain - 0.0001) * (k / atkN) : grain.gain * Math.exp(decRate * (k - atkN));
      buf[i] += y0 * env;
    }
  }

  if (plan.drive > 0.05) {
    const k = 1 + plan.drive * 3.2;
    const norm = Math.tanh(k);
    for (let i = 0; i < len; i++) {
      buf[i] = Math.tanh(buf[i] * k) / norm;
    }
  }

  for (let i = 0; i < len; i++) {
    const x = buf[i];
    const ax = Math.abs(x);
    if (ax > 0.88) {
      const shaped = 0.88 + 0.12 * Math.tanh((ax - 0.88) / 0.12);
      buf[i] = x < 0 ? -shaped : shaped;
    }
  }
  return buf;
}

function fftRadix2(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * curRe - im[i + j + half] * curIm;
        const vIm = re[i + j + half] * curIm + im[i + j + half] * curRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

interface SignalMetrics {
  readonly peak: number;
  readonly rms: number;
  readonly crestDb: number;
  readonly centroidHz: number;
  readonly lowPct: number;
  readonly midPct: number;
  readonly highPct: number;
  readonly tail3kEnergy: number;
}

function analyze(buf: Float32Array, fftSize = 4096): SignalMetrics {
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i];
    assert.ok(Number.isFinite(v), `non-finite sample at ${i}`);
    assert.ok(Math.abs(v) <= 1.0001, `clipped sample ${v} at ${i}`);
    const av = Math.abs(v);
    if (av > peak) peak = av;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / buf.length);
  const crestDb = 20 * Math.log10(Math.max(peak, 1e-9) / Math.max(rms, 1e-9));

  const n = Math.min(fftSize, 1 << Math.floor(Math.log2(buf.length)));
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const fadeLen = Math.floor(n * 0.12);
  const fadeStart = n - fadeLen;
  for (let i = 0; i < n; i++) {
    let win = 1;
    if (i >= fadeStart) {
      win = 0.5 * (1 + Math.cos((Math.PI * (i - fadeStart)) / fadeLen));
    }
    re[i] = buf[i] * win;
  }
  fftRadix2(re, im);

  let weightedFreq = 0;
  let magSum = 0;
  let lowE = 0;
  let midE = 0;
  let highE = 0;
  let totalE = 0;
  for (let k = 1; k < n >> 1; k++) {
    const freq = (k * SR) / n;
    const p = re[k] * re[k] + im[k] * im[k];
    const m = Math.sqrt(p);
    weightedFreq += freq * m;
    magSum += m;
    totalE += p;
    if (freq < 350) lowE += p;
    else if (freq < 2000) midE += p;
    else highE += p;
  }

  const tailN = 1024;
  const tailStart = Math.floor(0.005 * SR);
  const tRe = new Float64Array(tailN);
  const tIm = new Float64Array(tailN);
  for (let i = 0; i < tailN; i++) {
    const idx = tailStart + i;
    const win = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (tailN - 1)));
    tRe[i] = (idx < buf.length ? buf[idx] : 0) * win;
  }
  fftRadix2(tRe, tIm);
  let tail3kEnergy = 0;
  for (let k = 1; k < tailN >> 1; k++) {
    const freq = (k * SR) / tailN;
    if (freq >= 3000) {
      tail3kEnergy += tRe[k] * tRe[k] + tIm[k] * tIm[k];
    }
  }

  return {
    peak,
    rms,
    crestDb,
    centroidHz: magSum > 1e-12 ? weightedFreq / magSum : 0,
    lowPct: totalE > 1e-18 ? (lowE / totalE) * 100 : 0,
    midPct: totalE > 1e-18 ? (midE / totalE) * 100 : 0,
    highPct: totalE > 1e-18 ? (highE / totalE) * 100 : 0,
    tail3kEnergy,
  };
}

function makeEvent(kind: number, speed: number, extra: Partial<SimEvent> = {}): SimEvent {
  return { t: 0, kind, a: 0, b: -1, speed, x: 0, y: 0.026, z: 0, ...extra };
}

test('ball-ball collision scales RMS, spectral centroid, and phenolic brightness from soft kiss to hard break', () => {
  const soft = analyze(synthesizePlan(planBallClack(0.25, { tableStyle: 'snooker' }, 0.5), 0.14));
  const med = analyze(synthesizePlan(planBallClack(1.7, { tableStyle: 'snooker' }, 0.5), 0.14));
  const hard = analyze(synthesizePlan(planBallClack(5.2, { tableStyle: 'snooker' }, 0.5), 0.14));

  assert.ok(soft.rms < med.rms && med.rms < hard.rms, 'ball RMS increases monotonically with speed');
  assert.ok(soft.peak < med.peak && med.peak < hard.peak, 'ball peak increases monotonically with speed');
  assert.ok(
    soft.centroidHz + 500 < med.centroidHz && med.centroidHz + 900 < hard.centroidHz,
    `ball centroid rises strongly: soft=${soft.centroidHz.toFixed(0)} med=${med.centroidHz.toFixed(0)} hard=${hard.centroidHz.toFixed(0)}`,
  );
  assert.ok(
    soft.highPct < med.highPct && med.highPct < hard.highPct,
    `high-band phenolic share rises: soft=${soft.highPct.toFixed(1)}% med=${med.highPct.toFixed(1)}% hard=${hard.highPct.toFixed(1)}%`,
  );

  const snookerHard = analyze(synthesizePlan(planBallClack(4.5, { tableStyle: 'snooker' }, 0.5), 0.14));
  const poolHard = analyze(synthesizePlan(planBallClack(4.5, { tableStyle: 'chinese8' }, 0.5), 0.14));
  assert.ok(
    snookerHard.centroidHz > poolHard.centroidHz + 150,
    '52.5mm snooker ball rings brighter than 57.15mm pool ball',
  );

  const square = analyze(synthesizePlan(planBallClack(1.8, { tableStyle: 'snooker' }, 0.5, 0), 0.14));
  const thinCut = analyze(synthesizePlan(planBallClack(1.8, { tableStyle: 'snooker' }, 0.5, 3.2), 0.14));
  assert.ok(thinCut.centroidHz > square.centroidHz, 'glancing cut shifts contact click brighter than square hit');
});

test('cushion bounce scales rubber punch, woody rail body resonance, and spectral brightness with speed', () => {
  const soft = analyze(synthesizePlan(planCushion(0.25, { tableStyle: 'snooker' }, 0.5), 0.18));
  const med = analyze(synthesizePlan(planCushion(1.6, { tableStyle: 'snooker' }, 0.5), 0.18));
  const hard = analyze(synthesizePlan(planCushion(4.4, { tableStyle: 'snooker' }, 0.5), 0.18));

  assert.ok(soft.rms < med.rms && med.rms < hard.rms, 'cushion RMS scales soft < med < hard');
  assert.ok(
    soft.centroidHz + 150 < med.centroidHz && med.centroidHz + 250 < hard.centroidHz,
    `cushion centroid rises: soft=${soft.centroidHz.toFixed(0)} med=${med.centroidHz.toFixed(0)} hard=${hard.centroidHz.toFixed(0)}`,
  );
  assert.ok(
    soft.midPct < med.midPct && med.midPct < hard.midPct,
    `rail mid-band presence grows with drive speed: soft=${soft.midPct.toFixed(1)}% med=${med.midPct.toFixed(1)}% hard=${hard.midPct.toFixed(1)}%`,
  );

  const straight = analyze(synthesizePlan(planCushion(1.8, { tableStyle: 'chinese8' }, 0.5, 0), 0.18));
  const angled = analyze(synthesizePlan(planCushion(1.8, { tableStyle: 'chinese8' }, 0.5, 3.0), 0.18));
  assert.ok(angled.centroidHz > straight.centroidHz, 'tangential cushion rub adds upper-mid friction energy');
});

test('ball pocketing varies sharply from gentle soft drop to fast rattle-and-tray pot and differs by table variant', () => {
  const soft = analyze(synthesizePlan(planPotDrop(0.45, { tableStyle: 'snooker' }, 0.5), 0.42), 8192);
  const med = analyze(synthesizePlan(planPotDrop(1.8, { tableStyle: 'snooker' }, 0.5), 0.42), 8192);
  const hard = analyze(synthesizePlan(planPotDrop(4.3, { tableStyle: 'snooker' }, 0.5), 0.42), 8192);

  assert.ok(soft.rms < med.rms && med.rms < hard.rms, 'pot RMS scales soft < med < hard');
  assert.ok(
    soft.centroidHz + 120 < med.centroidHz && med.centroidHz + 600 < hard.centroidHz,
    `pot centroid scales: soft=${soft.centroidHz.toFixed(0)} med=${med.centroidHz.toFixed(0)} hard=${hard.centroidHz.toFixed(0)}`,
  );
  assert.ok(
    hard.highPct > soft.highPct + 2,
    'hard pot excites sharp high-frequency lip rattle/slap absent on soft drop',
  );

  const snookerHard = analyze(synthesizePlan(planPotDrop(4.2, { tableStyle: 'snooker' }, 0.5), 0.42), 8192);
  const c8Hard = analyze(synthesizePlan(planPotDrop(4.2, { tableStyle: 'chinese8' }, 0.5), 0.42), 8192);
  const poolHard = analyze(synthesizePlan(planPotDrop(4.2, { tableStyle: 'pool' }, 0.5), 0.42), 8192);

  assert.ok(
    c8Hard.midPct > snookerHard.midPct + 4,
    'chinese8 响袋 brass/chute has richer midrange than muffled snooker net',
  );
  assert.ok(
    poolHard.midPct > snookerHard.midPct + 5,
    'pool ball-return tray has fuller midrange resonance than snooker net',
  );

  const jaw = analyze(synthesizePlan(planPocketHit(3.0, 'jaw', { tableStyle: 'chinese8' }, 0.5), 0.16));
  const leather = analyze(synthesizePlan(planPocketHit(3.0, 'leather', { tableStyle: 'chinese8' }, 0.5), 0.16));
  const rim = analyze(synthesizePlan(planPocketHit(3.0, 'rim', { tableStyle: 'chinese8' }, 0.5), 0.16));
  assert.ok(rim.centroidHz > leather.centroidHz + 400, 'slate rim rattle rings brighter than padded leather back-wall');
  assert.ok(rim.centroidHz > jaw.centroidHz + 400, 'slate rim rattle rings brighter than rubber jaw knuckle');
});

test('cue strike scales with speed and distinguishes top-spin, center, draw-spin, side-spin, elevation, and chalk', () => {
  const soft = analyze(synthesizePlan(planStrike(0.45, { oa: 0, ob: 0, el: 0, chalkLevel: 1 }, 0.5), 0.16));
  const med = analyze(synthesizePlan(planStrike(2.5, { oa: 0, ob: 0, el: 0, chalkLevel: 1 }, 0.5), 0.16));
  const hard = analyze(synthesizePlan(planStrike(5.8, { oa: 0, ob: 0, el: 0, chalkLevel: 1 }, 0.5), 0.16));

  assert.ok(soft.rms < med.rms && med.rms < hard.rms, 'strike RMS scales soft < med < hard');
  assert.ok(
    soft.centroidHz + 200 < med.centroidHz && med.centroidHz + 200 < hard.centroidHz,
    `strike centroid scales: soft=${soft.centroidHz.toFixed(0)} med=${med.centroidHz.toFixed(0)} hard=${hard.centroidHz.toFixed(0)}`,
  );

  const center = analyze(synthesizePlan(planStrike(3.4, { oa: 0, ob: 0, el: 0, chalkLevel: 1 }, 0.5), 0.16));
  const top = analyze(synthesizePlan(planStrike(3.4, { oa: 0, ob: 0.5, el: 0, chalkLevel: 1 }, 0.5), 0.16));
  const draw = analyze(synthesizePlan(planStrike(3.4, { oa: 0, ob: -0.5, el: 0, chalkLevel: 1 }, 0.5), 0.16));
  const side = analyze(synthesizePlan(planStrike(3.4, { oa: 0.5, ob: 0, el: 0, chalkLevel: 1 }, 0.5), 0.16));
  const elevated = analyze(synthesizePlan(planStrike(3.4, { oa: 0, ob: 0, el: 0.6, chalkLevel: 1 }, 0.5), 0.16));
  const dry = analyze(synthesizePlan(planStrike(3.4, { oa: 0, ob: 0, el: 0, chalkLevel: 0.1 }, 0.5), 0.16));
  const miscue = analyze(synthesizePlan(planMiscue(2.8, 0.5), 0.16));

  assert.ok(top.centroidHz > center.centroidHz + 300, 'top-spin 高杆 produces crisper, brighter transient than center');
  assert.ok(top.lowPct < center.lowPct - 15, 'top-spin 高杆 has noticeably lighter low-end weight than center');
  assert.ok(top.crestDb > center.crestDb, 'top-spin 高杆 releases faster with sharper crest than center');

  assert.ok(draw.lowPct > center.lowPct + 25, 'draw 低杆 produces deeper chesty lower-mid thump than center');
  assert.ok(draw.lowPct > top.lowPct + 50, 'draw 低杆 has far heavier low-end body than top-spin 高杆');
  assert.ok(
    draw.tail3kEnergy > center.tail3kEnergy * 5,
    `draw 低杆 produces distinct post-attack >3kHz leather-bite zip (${draw.tail3kEnergy.toFixed(2)} vs center ${center.tail3kEnergy.toFixed(2)})`,
  );
  assert.ok(
    draw.tail3kEnergy > top.tail3kEnergy * 2.5,
    `draw 低杆 post-attack bite zip exceeds top-spin (${draw.tail3kEnergy.toFixed(2)} vs top ${top.tail3kEnergy.toFixed(2)})`,
  );

  const softDraw = analyze(synthesizePlan(planStrike(0.6, { oa: 0, ob: -0.5, el: 0, chalkLevel: 1 }, 0.5), 0.16));
  assert.ok(
    draw.tail3kEnergy > softDraw.tail3kEnergy * 20,
    'draw bite scrape engages strongly on firm strikes, muted on gentle touch',
  );

  assert.ok(
    side.centroidHz > center.centroidHz + 40 && side.highPct > center.highPct,
    'side-spin adds lateral bite distinct from center',
  );
  assert.ok(elevated.lowPct > center.lowPct + 10, 'elevated strike adds downward slate-bed compression thump');
  assert.ok(
    dry.centroidHz > center.centroidHz + 150 && dry.lowPct < center.lowPct - 10,
    'low chalk makes strike thinner and glassier',
  );
  assert.ok(
    miscue.highPct > center.highPct + 50,
    'miscue produces starkly harsher high-frequency slip than clean strike',
  );
});

test('tableStyleForVariant maps all game variants to expected acoustic table styles', () => {
  assert.equal(tableStyleForVariant('snooker'), 'snooker');
  assert.equal(tableStyleForVariant('chinese8'), 'chinese8');
  assert.equal(tableStyleForVariant('cards'), 'chinese8');
  assert.equal(tableStyleForVariant('chase9'), 'pool');
  assert.equal(tableStyleForVariant('chase6'), 'pool');
  assert.equal(tableStyleForVariant('chase4'), 'pool');
});

test('SoundEngine handles break-cluster staggering, pocket energy memory, dry-tip throttle, and bad inputs cleanly', () => {
  const oscStarts: number[] = [];
  const gainPeaks: number[] = [];
  let now = 1.0;

  const makeParam = (onLinear?: (v: number) => void) => ({
    value: 0,
    setValueAtTime: () => {},
    linearRampToValueAtTime: (v: number) => {
      onLinear?.(v);
    },
    exponentialRampToValueAtTime: (v: number) => {
      assert.ok(v > 0 && Number.isFinite(v), `exponentialRamp target must be positive finite, got ${v}`);
    },
    setTargetAtTime: () => {},
  });
  const makeNode = () => ({ connect: () => {} });

  const mockCtx = {
    sampleRate: 48000,
    state: 'running',
    get currentTime() {
      return now;
    },
    destination: makeNode(),
    createGain: () => ({ ...makeNode(), gain: makeParam((v) => gainPeaks.push(v)) }),
    createStereoPanner: () => ({ ...makeNode(), pan: makeParam() }),
    createDynamicsCompressor: () => ({
      ...makeNode(),
      threshold: makeParam(),
      knee: makeParam(),
      ratio: makeParam(),
      attack: makeParam(),
      release: makeParam(),
    }),
    createConvolver: () => ({ ...makeNode(), buffer: null }),
    createWaveShaper: () => ({ ...makeNode(), curve: null, oversample: 'none' }),
    createBiquadFilter: () => ({ ...makeNode(), type: 'bandpass', frequency: makeParam(), Q: makeParam() }),
    createOscillator: () => ({
      ...makeNode(),
      type: 'sine',
      frequency: makeParam(),
      start: (t = 0) => oscStarts.push(t),
      stop: () => {},
    }),
    createBufferSource: () => ({
      ...makeNode(),
      buffer: null,
      loop: false,
      start: () => {},
    }),
    createBuffer: (channels: number, length: number, sampleRate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        duration: length / sampleRate,
        sampleRate,
        length,
        getChannelData: (c: number) => data[c],
      };
    },
  };

  const eng = new SoundEngine();
  eng.attachContext(mockCtx as unknown as BaseAudioContext, { rng: mulberry32(42), offline: true });
  eng.setTableStyle('chinese8');

  for (let i = 0; i < 5; i++) {
    eng.playEvent(makeEvent(EV_BALL, 4.8 - i * 0.2, { a: i, b: i + 1 }), 0);
  }
  const uniqueStarts = [...new Set(oscStarts.map((t) => Math.round(t * 10000)))].sort((a, b) => a - b);
  assert.equal(uniqueStarts.length, 5, 'break cluster schedules all 5 distinct staggered impact times');
  assert.ok(
    uniqueStarts[4] - uniqueStarts[0] >= 120,
    'simultaneous break hits spread across >=12ms to avoid phase cancellation',
  );

  const beforePotOscs = oscStarts.length;
  eng.playEvent(makeEvent(EV_POCKET, 4.8, { a: 7, b: 0, surface: 'leather' }), 0);
  now += 0.04;
  eng.playEvent(makeEvent(EV_POT, 1.4, { a: 7, b: 0 }), 0);
  assert.ok(oscStarts.length > beforePotOscs + 4, 'prior hard pocket hit elevates pot drop layers');

  const beforeWarn = oscStarts.length;
  eng.playDryTipWarn(0.9, 0);
  const afterFirstWarn = oscStarts.length;
  eng.playDryTipWarn(0.9, 0);
  assert.equal(oscStarts.length, afterFirstWarn, 'second dry-tip warning inside 450ms is throttled');
  assert.ok(afterFirstWarn > beforeWarn, 'first dry-tip warning plays');

  eng.playEvent(makeEvent(EV_BALL, Number.NaN), Number.NaN, { chalkLevel: Number.NaN });
  eng.playStrike(Number.POSITIVE_INFINITY, -10, { oa: 99, ob: -99, el: 99, chalkLevel: -5 });
  assert.ok(gainPeaks.every((g) => Number.isFinite(g) && g >= 0));
  const beforeSighSources = gainPeaks.length;
  eng.playCrowdSigh(1);
  const afterSigh1 = gainPeaks.length;
  assert.ok(afterSigh1 > beforeSighSources, 'playCrowdSigh(1) schedules gain envelope');
  eng.playCrowdSigh(3);
  assert.ok(
    gainPeaks.length - afterSigh1 > afterSigh1 - beforeSighSources,
    'playCrowdSigh(3) schedules denser voices than level 1',
  );
});

test('physics event metadata preserves bit-identical worldHash across snooker, chinese8, draw, and pocket shots', () => {
  const actual: [string, number, number][] = [];

  {
    const s = newFrame(7, 0, [0, 0], 1);
    s.xz[0] = -1.15;
    s.xz[1] = 0.2;
    s.on[0] = true;
    const w = new World();
    w.setLayout(s.xz, s.on);
    w.strike({ dx: s.xz[2] - s.xz[0], dz: s.xz[3] - s.xz[1], ec: 1, es: 0, oa: 0.1, ob: -0.2, speed: 4.5 });
    w.simulate(60);
    actual.push(['snooker_break', w.hash(), w.steps]);
    const strike = w.events.find((e) => e.kind === EV_STRIKE);
    assert.ok(strike && strike.oa === 0.1 && strike.ob === -0.2 && strike.es === 0);
    assert.ok(planSimEvent(strike) !== null);
  }

  {
    const s = newFrame(3, 0, [0, 0], 1, { variant: 'chinese8' });
    s.xz[0] = -0.85;
    s.xz[1] = 0;
    s.on[0] = true;
    const w = World.forVariant('chinese8');
    w.setLayout(s.xz, s.on);
    w.strike({ dx: 1, dz: 0, ec: 1, es: 0, oa: 0, ob: 0.15, speed: 5.5 });
    w.simulate(60);
    actual.push(['chinese8_break', w.hash(), w.steps]);
  }

  {
    const w = new World(TABLE_SPECS.snooker12, 2);
    w.setLayout([-0.8, 0, 0.2, 0.01], [true, true]);
    w.strike({ dx: 1, dz: 0.01, ec: 0.99, es: 0.14106735979665885, oa: -0.25, ob: -0.45, speed: 3.8 });
    w.simulate(30);
    actual.push(['snooker_draw_cut', w.hash(), w.steps]);
    const strike = w.events.find((e) => e.kind === EV_STRIKE);
    assert.ok(strike && strike.ob === -0.45 && strike.oa === -0.25 && (strike.es ?? 0) > 0.14);
  }

  {
    const w = new World(TABLE_SPECS.snooker12, 2);
    const p = w.geo.pockets[0];
    const a = (25 * Math.PI) / 180;
    const dx = p.ux * Math.cos(a) - p.uz * Math.sin(a);
    const dz = p.ux * Math.sin(a) + p.uz * Math.cos(a);
    w.setLayout([p.px - dx * 0.35 - dz * 0.015, p.pz - dz * 0.35 + dx * 0.015, -1, 0], [true, false]);
    w.strike({ dx, dz, ec: 1, es: 0, oa: 0, ob: 0, speed: 3.5 });
    w.simulate(10);
    actual.push(['angled_pot', w.hash(), w.steps]);
    const surfaces = new Set(w.events.filter((e) => e.kind === EV_POCKET).map((e) => e.surface));
    assert.ok(surfaces.has('jaw') && surfaces.has('leather'));
  }

  assert.deepEqual(actual, [
    ['snooker_break', 1521344900, 10203],
    ['chinese8_break', 796759850, 8099],
    ['snooker_draw_cut', 3746634575, 9104],
    ['angled_pot', 1806147998, 159],
  ]);
});
