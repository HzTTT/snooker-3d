import assert from 'node:assert/strict';
import { createServer } from 'vite';
import puppeteer from 'puppeteer-core';
import type * as PhysicsMod from '../shared/physics.ts';
import type * as RulesMod from '../shared/rules.ts';
import type * as VariantsMod from '../shared/variants.ts';
import type * as SoundMod from '../src/audio/sound.ts';

const CHROME = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';

interface AudioMetrics {
  readonly label: string;
  readonly peak: number;
  readonly rms: number;
  readonly rmsDb: number;
  readonly crestDb: number;
  readonly centroidHz: number;
  readonly lowPct: number;
  readonly midPct: number;
  readonly highPct: number;
  readonly tailHighEnergy: number;
  readonly tailHighPct: number;
  readonly nanCount: number;
  readonly infCount: number;
  readonly clipCount: number;
  readonly stereoDiff: number;
}

async function run(): Promise<void> {
  const vite = await createServer({
    root: process.cwd(),
    server: { port: 0, host: '127.0.0.1', strictPort: false },
    logLevel: 'silent',
  });
  await vite.listen();
  const address = vite.httpServer?.address();
  if (!address || typeof address === 'string') {
    await vite.close();
    throw new Error('Failed to resolve Vite dev server address');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });

  const errors: string[] = [];
  try {
    const page = await browser.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
    });
    page.on('pageerror', (e) => {
      errors.push(`pageerror: ${e instanceof Error ? e.message : String(e)}`);
    });

    await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });

    const results = await page.evaluate(async () => {
      const load = (specifier: string): Promise<unknown> => import(specifier);
      const soundMod = (await load('/src/audio/sound.ts')) as typeof SoundMod;
      const physMod = (await load('/shared/physics.ts')) as typeof PhysicsMod;
      const rulesMod = (await load('/shared/rules.ts')) as typeof RulesMod;
      const varMod = (await load('/shared/variants.ts')) as typeof VariantsMod;

      const { SoundEngine } = soundMod;
      const { EV_BALL, EV_CUSHION, EV_MISCUE, EV_POCKET, EV_POT, EV_STRIKE, World } = physMod;
      const { newFrame } = rulesMod;
      const { TABLE_SPECS } = varMod;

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

      function spectrumMetrics(
        mono: Float32Array,
        startSample: number,
        fftSize: number,
      ): { centroidHz: number; lowPct: number; midPct: number; highPct: number } {
        const re = new Float64Array(fftSize);
        const im = new Float64Array(fftSize);
        const pre = Math.max(0, startSample - 64);
        const fadeLen = Math.floor(fftSize * 0.12);
        const fadeStart = fftSize - fadeLen;
        for (let i = 0; i < fftSize; i++) {
          const idx = pre + i;
          const s = idx < mono.length ? mono[idx] : 0;
          let win = 1;
          if (i >= fadeStart) {
            win = 0.5 * (1 + Math.cos((Math.PI * (i - fadeStart)) / fadeLen));
          }
          re[i] = s * win;
        }
        fftRadix2(re, im);
        const half = fftSize >> 1;
        let weightedFreq = 0;
        let magSum = 0;
        let lowE = 0;
        let midE = 0;
        let highE = 0;
        let totalE = 0;
        for (let k = 1; k < half; k++) {
          const freq = (k * SR) / fftSize;
          const p = re[k] * re[k] + im[k] * im[k];
          const m = Math.sqrt(p);
          weightedFreq += freq * m;
          magSum += m;
          totalE += p;
          if (freq < 350) lowE += p;
          else if (freq < 2000) midE += p;
          else highE += p;
        }
        return {
          centroidHz: magSum > 1e-12 ? weightedFreq / magSum : 0,
          lowPct: totalE > 1e-18 ? (lowE / totalE) * 100 : 0,
          midPct: totalE > 1e-18 ? (midE / totalE) * 100 : 0,
          highPct: totalE > 1e-18 ? (highE / totalE) * 100 : 0,
        };
      }

      function highTailEnergy(mono: Float32Array, startSec: number, fftSize = 1024): { energy: number; pct: number } {
        const startSample = Math.floor(startSec * SR);
        const re = new Float64Array(fftSize);
        const im = new Float64Array(fftSize);
        for (let i = 0; i < fftSize; i++) {
          const idx = startSample + i;
          const s = idx < mono.length ? mono[idx] : 0;
          const win = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
          re[i] = s * win;
        }
        fftRadix2(re, im);
        const half = fftSize >> 1;
        let hi = 0;
        let tot = 0;
        for (let k = 1; k < half; k++) {
          const freq = (k * SR) / fftSize;
          const p = re[k] * re[k] + im[k] * im[k];
          tot += p;
          if (freq >= 3000) hi += p;
        }
        return { energy: hi, pct: tot > 1e-18 ? (hi / tot) * 100 : 0 };
      }

      async function renderCase(
        label: string,
        durationSec: number,
        schedule: (eng: InstanceType<typeof SoundEngine>, t0: number) => void,
        fftSize = 4096,
      ) {
        const warmupSec = 0.05;
        const totalSec = warmupSec + durationSec;
        const frames = Math.ceil(totalSec * SR);
        const ctx = new OfflineAudioContext(2, frames, SR);
        const eng = new SoundEngine();
        eng.attachContext(ctx, { rng: mulberry32(1337), continuousLoops: false, volume: 0.9, offline: true });
        schedule(eng, warmupSec);
        const rendered = await ctx.startRendering();
        const L = rendered.getChannelData(0);
        const R = rendered.getChannelData(1);
        const mono = new Float32Array(frames);

        let peak = 0;
        let nanCount = 0;
        let infCount = 0;
        let clipCount = 0;
        for (let i = 0; i < frames; i++) {
          const l = L[i];
          const r = R[i];
          if (Number.isNaN(l) || Number.isNaN(r)) nanCount++;
          if (!Number.isFinite(l) || !Number.isFinite(r)) infCount++;
          if (Math.abs(l) > 1.0001 || Math.abs(r) > 1.0001) clipCount++;
          const m = 0.5 * (l + r);
          mono[i] = m;
          const am = Math.max(Math.abs(l), Math.abs(r));
          if (am > peak) peak = am;
        }

        const threshold = peak * 0.025;
        let onset = Math.floor(warmupSec * SR);
        for (let i = 0; i < frames; i++) {
          if (Math.abs(mono[i]) >= threshold) {
            onset = i;
            break;
          }
        }

        const activeFrames = Math.max(1, frames - onset);
        let sumSq = 0;
        let stereoDiffSq = 0;
        for (let i = onset; i < frames; i++) {
          sumSq += mono[i] * mono[i];
          const d = L[i] - R[i];
          stereoDiffSq += d * d;
        }

        const rms = Math.sqrt(sumSq / activeFrames);
        const rmsDb = 20 * Math.log10(Math.max(rms, 1e-9));
        const crestDb = 20 * Math.log10(Math.max(peak, 1e-9) / Math.max(rms, 1e-9));
        const spec = spectrumMetrics(mono, onset, Math.min(fftSize, activeFrames));
        const tailStartSec = onset / SR + 0.005;
        const tail = highTailEnergy(mono, tailStartSec, 1024);

        return {
          label,
          peak,
          rms,
          rmsDb,
          crestDb,
          centroidHz: spec.centroidHz,
          lowPct: spec.lowPct,
          midPct: spec.midPct,
          highPct: spec.highPct,
          tailHighEnergy: tail.energy,
          tailHighPct: tail.pct,
          nanCount,
          infCount,
          clipCount,
          stereoDiff: Math.sqrt(stereoDiffSq / activeFrames),
        };
      }

      const ev = (kind: number, speed: number, extra: Record<string, unknown> = {}) => ({
        t: 0,
        kind,
        a: 0,
        b: -1,
        speed,
        x: 0,
        y: 0.026,
        z: 0,
        ...extra,
      });

      const out = [];

      out.push(
        await renderCase('ball_soft', 0.14, (e, t0) =>
          e.playEvent(ev(EV_BALL, 0.25), 0, { tableStyle: 'snooker' }, t0),
        ),
      );
      out.push(
        await renderCase('ball_med', 0.14, (e, t0) => e.playEvent(ev(EV_BALL, 1.7), 0, { tableStyle: 'snooker' }, t0)),
      );
      out.push(
        await renderCase('ball_hard', 0.14, (e, t0) => e.playEvent(ev(EV_BALL, 5.2), 0, { tableStyle: 'snooker' }, t0)),
      );
      out.push(
        await renderCase('ball_hard_c8', 0.14, (e, t0) =>
          e.playEvent(ev(EV_BALL, 5.2), 0, { tableStyle: 'chinese8' }, t0),
        ),
      );

      const sBreak = newFrame(7, 0, [0, 0], 1);
      sBreak.xz[0] = -1.15;
      sBreak.xz[1] = 0.2;
      sBreak.on[0] = true;
      const wBreak = new World();
      wBreak.setLayout(sBreak.xz, sBreak.on);
      wBreak.strike({
        dx: sBreak.xz[2] - sBreak.xz[0],
        dz: sBreak.xz[3] - sBreak.xz[1],
        ec: 1,
        es: 0,
        oa: 0,
        ob: 0,
        speed: 5.5,
      });
      wBreak.simulate(1.2);
      const breakBalls = wBreak.events.filter((x) => x.kind === EV_BALL).slice(0, 12);
      const t0Break = breakBalls[0]?.t ?? 0;
      out.push(
        await renderCase(
          'ball_break_cluster',
          0.35,
          (e, t0) => {
            for (const be of breakBalls) {
              e.playEvent(be, 0.1, { tableStyle: 'snooker' }, t0 + Math.max(0, be.t - t0Break));
            }
          },
          8192,
        ),
      );

      out.push(
        await renderCase('cushion_soft', 0.18, (e, t0) =>
          e.playEvent(ev(EV_CUSHION, 0.25), 0, { tableStyle: 'snooker' }, t0),
        ),
      );
      out.push(
        await renderCase('cushion_med', 0.18, (e, t0) =>
          e.playEvent(ev(EV_CUSHION, 1.6), 0, { tableStyle: 'snooker' }, t0),
        ),
      );
      out.push(
        await renderCase('cushion_hard', 0.18, (e, t0) =>
          e.playEvent(ev(EV_CUSHION, 4.4), 0, { tableStyle: 'snooker' }, t0),
        ),
      );

      out.push(
        await renderCase(
          'pot_soft_snk',
          0.42,
          (e, t0) => e.playEvent(ev(EV_POT, 0.45, { b: 0 }), 0, { tableStyle: 'snooker' }, t0),
          8192,
        ),
      );
      out.push(
        await renderCase(
          'pot_med_snk',
          0.42,
          (e, t0) => e.playEvent(ev(EV_POT, 1.8, { b: 0 }), 0, { tableStyle: 'snooker' }, t0),
          8192,
        ),
      );
      out.push(
        await renderCase(
          'pot_hard_snk',
          0.42,
          (e, t0) => e.playEvent(ev(EV_POT, 4.3, { b: 0 }), 0, { tableStyle: 'snooker' }, t0),
          8192,
        ),
      );
      out.push(
        await renderCase(
          'pot_hard_c8',
          0.42,
          (e, t0) => e.playEvent(ev(EV_POT, 4.3, { b: 0 }), 0, { tableStyle: 'chinese8' }, t0),
          8192,
        ),
      );
      out.push(
        await renderCase(
          'pot_hard_pool',
          0.42,
          (e, t0) => e.playEvent(ev(EV_POT, 4.3, { b: 0 }), 0, { tableStyle: 'pool' }, t0),
          8192,
        ),
      );

      const wPot = new World(TABLE_SPECS.chinese8_9, 2);
      const p0 = wPot.geo.pockets[0];
      const ang = (22 * Math.PI) / 180;
      const pdx = p0.ux * Math.cos(ang) - p0.uz * Math.sin(ang);
      const pdz = p0.ux * Math.sin(ang) + p0.uz * Math.cos(ang);
      wPot.setLayout([p0.px - pdx * 0.35 - pdz * 0.014, p0.pz - pdz * 0.35 + pdx * 0.014, -1, 0], [true, false]);
      wPot.strike({ dx: pdx, dz: pdz, ec: 1, es: 0, oa: 0, ob: 0, speed: 4.5 });
      wPot.simulate(4);
      const potEvs = wPot.events.filter((x) => x.kind === EV_POCKET || x.kind === EV_POT);
      const t0Pot = potEvs[0]?.t ?? 0;
      out.push(
        await renderCase(
          'pot_world_seq',
          0.55,
          (e, t0) => {
            for (const pe of potEvs) {
              e.playEvent(pe, -0.35, { tableStyle: 'chinese8' }, t0 + Math.max(0, pe.t - t0Pot));
            }
          },
          8192,
        ),
      );

      out.push(
        await renderCase('strike_soft', 0.16, (e, t0) =>
          e.playStrike(0.45, 0, { oa: 0, ob: 0, el: 0, chalkLevel: 1 }, t0),
        ),
      );
      out.push(
        await renderCase('strike_med', 0.16, (e, t0) =>
          e.playStrike(2.5, 0, { oa: 0, ob: 0, el: 0, chalkLevel: 1 }, t0),
        ),
      );
      out.push(
        await renderCase('strike_hard', 0.16, (e, t0) =>
          e.playStrike(5.8, 0, { oa: 0, ob: 0, el: 0, chalkLevel: 1 }, t0),
        ),
      );

      out.push(
        await renderCase('strike_center', 0.16, (e, t0) =>
          e.playStrike(3.4, 0, { oa: 0, ob: 0, el: 0, chalkLevel: 1 }, t0),
        ),
      );
      out.push(
        await renderCase('strike_top', 0.16, (e, t0) =>
          e.playStrike(3.4, 0, { oa: 0, ob: 0.5, el: 0, chalkLevel: 1 }, t0),
        ),
      );
      out.push(
        await renderCase('strike_draw', 0.16, (e, t0) =>
          e.playStrike(3.4, 0, { oa: 0, ob: -0.5, el: 0, chalkLevel: 1 }, t0),
        ),
      );
      out.push(
        await renderCase('strike_side', 0.16, (e, t0) =>
          e.playStrike(3.4, 0, { oa: 0.5, ob: 0, el: 0, chalkLevel: 1 }, t0),
        ),
      );
      out.push(
        await renderCase('strike_dry', 0.16, (e, t0) =>
          e.playStrike(3.4, 0, { oa: 0, ob: 0, el: 0, chalkLevel: 0.1 }, t0),
        ),
      );
      out.push(
        await renderCase('strike_miscue', 0.16, (e, t0) =>
          e.playEvent(ev(EV_MISCUE, 2.8, { oa: 0.55, ob: -0.3 }), 0, { chalkLevel: 0.1 }, t0),
        ),
      );
      out.push(await renderCase('dry_tip_warn', 0.14, (e, t0) => e.playDryTipWarn(0.85, 0.25, t0)));

      out.push(
        await renderCase(
          'stress_extremes',
          0.25,
          (e, t0) => {
            e.playEvent(ev(EV_BALL, Number.NaN), 0, 1, t0);
            e.playEvent(ev(EV_BALL, 25), -5, 1, t0);
            e.playEvent(ev(EV_STRIKE, 0.001, { oa: 5, ob: -5, es: 2 }), 5, { chalkLevel: -2 }, t0);
            for (let i = 0; i < 20; i++) {
              e.playEvent(ev(EV_BALL, 6.2 - i * 0.1), (i % 5) * 0.2 - 0.4, { tableStyle: 'chinese8' }, t0);
            }
          },
          8192,
        ),
      );

      return out;
    });

    const byName = new Map<string, AudioMetrics>(results.map((r) => [r.label, r]));

    console.log('\n=== Chromium OfflineAudioContext Real WebAudio Measurements (48 kHz) ===');
    console.log(
      'Case                 | RMS dB | Peak  | Crest | Centroid | Low%  | Mid%  | High% | Tail3k% | Clip/NaN',
    );
    console.log(
      '---------------------+--------+-------+-------+----------+-------+-------+-------+---------+---------',
    );
    for (const r of results) {
      console.log(
        `${r.label.padEnd(20)} | ${r.rmsDb.toFixed(1).padStart(6)} | ${r.peak.toFixed(3)} | ${r.crestDb.toFixed(1).padStart(5)} | ${Math.round(r.centroidHz).toString().padStart(6)}Hz | ${r.lowPct.toFixed(1).padStart(5)} | ${r.midPct.toFixed(1).padStart(5)} | ${r.highPct.toFixed(1).padStart(5)} | ${r.tailHighPct.toFixed(1).padStart(7)} | ${r.clipCount}/${r.nanCount}`,
      );
    }

    assert.deepEqual(errors, [], `Chromium runtime/AudioNode errors: ${errors.join('; ')}`);

    for (const r of results) {
      assert.equal(r.nanCount, 0, `${r.label}: zero NaN samples`);
      assert.equal(r.infCount, 0, `${r.label}: zero Infinity samples`);
      assert.equal(r.clipCount, 0, `${r.label}: zero clipping samples (|x| <= 1.0)`);
      assert.ok(r.peak > 0.005, `${r.label}: produced audible output (peak=${r.peak})`);
    }

    const g = (name: string): AudioMetrics => {
      const m = byName.get(name);
      assert.ok(m, `missing case ${name}`);
      return m;
    };

    assert.ok(
      g('ball_soft').rms < g('ball_med').rms && g('ball_med').rms < g('ball_hard').rms,
      'ball RMS scales soft < med < hard',
    );
    assert.ok(
      g('ball_soft').centroidHz < g('ball_med').centroidHz && g('ball_med').centroidHz < g('ball_hard').centroidHz,
      `ball centroid scales soft(${g('ball_soft').centroidHz.toFixed(0)}) < med(${g('ball_med').centroidHz.toFixed(0)}) < hard(${g('ball_hard').centroidHz.toFixed(0)})`,
    );
    assert.ok(
      g('ball_hard').centroidHz > g('ball_hard_c8').centroidHz,
      'snooker 52.5mm ball clacks higher than chinese8 57.15mm',
    );

    assert.ok(
      g('cushion_soft').rms < g('cushion_med').rms && g('cushion_med').rms < g('cushion_hard').rms,
      'cushion RMS scales soft < med < hard',
    );
    assert.ok(
      g('cushion_soft').centroidHz < g('cushion_med').centroidHz &&
        g('cushion_med').centroidHz < g('cushion_hard').centroidHz,
      `cushion centroid scales soft(${g('cushion_soft').centroidHz.toFixed(0)}) < med(${g('cushion_med').centroidHz.toFixed(0)}) < hard(${g('cushion_hard').centroidHz.toFixed(0)})`,
    );

    assert.ok(
      g('pot_soft_snk').rms < g('pot_med_snk').rms && g('pot_med_snk').rms < g('pot_hard_snk').rms,
      'pot RMS scales soft < med < hard',
    );
    assert.ok(
      g('pot_soft_snk').centroidHz < g('pot_med_snk').centroidHz &&
        g('pot_med_snk').centroidHz < g('pot_hard_snk').centroidHz,
      `pot centroid scales soft(${g('pot_soft_snk').centroidHz.toFixed(0)}) < med(${g('pot_med_snk').centroidHz.toFixed(0)}) < hard(${g('pot_hard_snk').centroidHz.toFixed(0)})`,
    );
    assert.ok(g('pot_world_seq').stereoDiff > 0.005, 'panned pocket sequence preserves stereo separation');

    assert.ok(
      g('strike_soft').rms < g('strike_med').rms && g('strike_med').rms < g('strike_hard').rms,
      'strike RMS scales soft < med < hard',
    );
    assert.ok(
      g('strike_soft').centroidHz < g('strike_med').centroidHz &&
        g('strike_med').centroidHz < g('strike_hard').centroidHz,
      `strike centroid scales soft(${g('strike_soft').centroidHz.toFixed(0)}) < med(${g('strike_med').centroidHz.toFixed(0)}) < hard(${g('strike_hard').centroidHz.toFixed(0)})`,
    );

    assert.ok(
      g('strike_top').centroidHz > g('strike_center').centroidHz + 150,
      `top-spin (${g('strike_top').centroidHz.toFixed(0)}Hz) brighter than center (${g('strike_center').centroidHz.toFixed(0)}Hz)`,
    );
    assert.ok(
      g('strike_top').lowPct < g('strike_center').lowPct,
      `top-spin has lighter low-end (${g('strike_top').lowPct.toFixed(1)}%) than center (${g('strike_center').lowPct.toFixed(1)}%)`,
    );
    assert.ok(
      g('strike_draw').lowPct > g('strike_center').lowPct + 4,
      `draw-spin has heavier chesty low-end (${g('strike_draw').lowPct.toFixed(1)}%) than center (${g('strike_center').lowPct.toFixed(1)}%)`,
    );
    assert.ok(
      g('strike_draw').tailHighEnergy > g('strike_center').tailHighEnergy * 1.8,
      `draw-spin has pronounced >3kHz bite/zip tail energy (${g('strike_draw').tailHighEnergy.toFixed(4)} vs center ${g('strike_center').tailHighEnergy.toFixed(4)})`,
    );
    assert.ok(
      g('strike_dry').centroidHz > g('strike_center').centroidHz + 150,
      `dry chalk (${g('strike_dry').centroidHz.toFixed(0)}Hz) sounds thinner/brighter than fresh chalk (${g('strike_center').centroidHz.toFixed(0)}Hz)`,
    );

    console.log(
      `\nPASS: ${results.length} real Chromium WebAudio OfflineAudioContext renders verified with 0 errors, 0 NaN, 0 clipping.`,
    );
  } finally {
    await browser.close();
    await vite.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
