// The club room: carpet, panelled walls, the light canopy over the table with its six lamps, wall lights,
// a scoreboard that shows the live score, and a few furnishings. The bed of the table is y = 0.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { BED_HEIGHT, FLOOR_Y, ROOM_H, ROOM_HX, ROOM_HZ } from '../../shared/constants.ts';
import type { ExamGrade, TrophyId } from '../../shared/modes.ts';
import { getCueStyle } from '../../shared/progression.ts';
import type { CueStyleId } from '../../shared/progression.ts';
import { MAX_PLAYERS } from '../../shared/variants.ts';
import {
  ARMCHAIR_XS,
  ARMCHAIR_Z,
  SIDE_TABLE_XS,
  TROPHY_TABLE_R,
  TROPHY_TABLE_X,
  TROPHY_TABLE_Z,
} from '../../shared/smartZones.ts';
import { acquireCueSurfaceMaps } from './cueMaps.ts';
import { box, worldUV } from './geo.ts';
import type { Materials } from './materials.ts';
import { paintingTexture, plaqueTexture } from './textures.ts';

const CEILING_Y = ROOM_H - BED_HEIGHT;
/** Height of the table lamps above the bed. */
export const LAMP_H = 1.15;
/** Luminous intensity of a table lamp in candela; the outer pairs are a little stronger. */
const LAMP_CD = 3.65;
const LAMP_SPOTS: readonly (readonly [number, number, number])[] = [
  [-1.45, -0.55, 1.25],
  [-1.45, 0.55, 1.25],
  [0, -0.55, 1],
  [0, 0.55, 1],
  [1.45, -0.55, 1.25],
  [1.45, 0.55, 1.25],
];
export const BED_RADIANCE = (LAMP_CD * 1.95) / (LAMP_H * LAMP_H) / Math.PI;

export interface ScoreInfo {
  names: readonly string[];
  frames: readonly number[];
  points: readonly number[];
  /** Seat at the table, -1 when nobody is. */
  turn: number;
  breakPts: number;
  frameNo: number;
  bestOf: number;
  remaining: number;
  title?: string;
  subtitle?: string;
  footerText?: string;
  signedScores?: boolean;
}

/** The wall scoreboard, redrawn whenever the score changes. */
class Scoreboard {
  readonly group = new THREE.Group();
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;

  constructor(mat: Materials) {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 640;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas is not available');
    this.ctx = ctx;
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(1.36, 0.85),
      new THREE.MeshLambertMaterial({
        map: this.texture,
        emissiveMap: this.texture,
        emissive: 0xffffff,
        emissiveIntensity: 0.88,
      }),
    );
    face.position.z = 0.026;
    const frame = new THREE.Mesh(box(1.5, 0.99, 0.05, 0, 0, 0), mat.panel);
    frame.userData.matKey = 'panel' satisfies keyof Materials;
    this.group.add(face, frame);
    this.draw(null);
  }

  draw(info: ScoreInfo | null, idleTitle = 'S N O O K E R'): void {
    const { ctx } = this;
    const w = 1024,
      h = 640;
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#0e1512');
    bg.addColorStop(1, '#070a09');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#b08d4c';
    ctx.lineWidth = 5;
    ctx.strokeRect(18, 18, w - 36, h - 36);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(30, 30, w - 60, h - 60);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#b08d4c';
    ctx.font = '600 34px Georgia, "Times New Roman", serif';

    if (!info) {
      const title = idleTitle === 'SNOOKER' ? 'S N O O K E R' : idleTitle;
      ctx.fillText(title, w / 2, 82, w - 120);
      ctx.fillStyle = '#6f6857';
      ctx.font = 'italic 40px Georgia, serif';
      ctx.fillText('first-person · true physics', w / 2, 330);
      this.texture.needsUpdate = true;
      return;
    }

    const header = info.title
      ? info.subtitle
        ? `${info.title}  ·  ${info.subtitle}`
        : info.title
      : `FRAME ${info.frameNo}  ·  BEST OF ${info.bestOf}`;
    ctx.fillText(header, w / 2, 78, w - 120);

    const fmtScore = (v: number): string => (info.signedScores && v > 0 ? `+${v}` : String(v));
    const scoreColor = (v: number): string => {
      if (!info.signedScores) return '#f4ead0';
      if (v > 0) return '#f4ead0';
      if (v < 0) return '#e08a7a';
      return '#cfc5b0';
    };

    const count = info.names.length;
    if (count <= 2) {
      for (let seat = 0; seat < count; seat++) {
        const y = 215 + seat * 170;
        const active = info.turn === seat;
        ctx.fillStyle = active ? 'rgba(176, 141, 76, 0.16)' : 'rgba(255, 255, 255, 0.03)';
        ctx.fillRect(58, y - 68, w - 116, 136);
        if (active) {
          ctx.fillStyle = '#e8c97a';
          ctx.beginPath();
          ctx.moveTo(74, y - 20);
          ctx.lineTo(104, y);
          ctx.lineTo(74, y + 20);
          ctx.fill();
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = active ? '#f4ead0' : '#a89f8b';
        ctx.font = '600 58px Georgia, "Songti SC", "SimSun", serif';
        ctx.fillText(info.names[seat] ?? '', 126, y, 420);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#b08d4c';
        ctx.font = '600 50px Georgia, serif';
        ctx.fillText(`(${info.frames[seat] ?? 0})`, 640, y);
        const pts = info.points[seat] ?? 0;
        ctx.textAlign = 'right';
        ctx.fillStyle = scoreColor(pts);
        ctx.font = '700 104px Georgia, serif';
        ctx.fillText(fmtScore(pts), w - 86, y + 4);
      }
      ctx.textAlign = 'center';
      ctx.fillStyle = '#b08d4c';
      ctx.font = '500 36px Georgia, serif';
      ctx.fillText(info.footerText ?? `BREAK  ${info.breakPts}      REMAINING  ${info.remaining}`, w / 2, 556, w - 120);
    } else {
      const rows = Math.min(count, MAX_PLAYERS);
      const compact = rows >= 4;
      const y0 = compact ? 166 : 180;
      const yStep = compact ? 100 : 128;
      const rowH = compact ? 86 : 112;
      const dotR = compact ? 10 : 12;
      const nameFont = compact
        ? '600 40px Georgia, "Songti SC", "SimSun", serif'
        : '600 48px Georgia, "Songti SC", "SimSun", serif';
      const framesFont = compact ? '600 36px Georgia, serif' : '600 42px Georgia, serif';
      const scoreFont = compact ? '700 66px Georgia, serif' : '700 82px Georgia, serif';
      for (let seat = 0; seat < rows; seat++) {
        const y = y0 + seat * yStep;
        const active = info.turn === seat;
        ctx.fillStyle = active ? 'rgba(176, 141, 76, 0.18)' : 'rgba(255, 255, 255, 0.03)';
        ctx.fillRect(58, y - rowH / 2, w - 116, rowH);
        if (active) {
          ctx.fillStyle = '#e8c97a';
          ctx.beginPath();
          ctx.arc(88, y, dotR, 0, 2 * Math.PI);
          ctx.fill();
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = active ? '#f4ead0' : '#a89f8b';
        ctx.font = nameFont;
        ctx.fillText(info.names[seat] ?? '', 122, y, 420);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#b08d4c';
        ctx.font = framesFont;
        ctx.fillText(`(${info.frames[seat] ?? 0})`, 624, y);
        const pts = info.points[seat] ?? 0;
        ctx.textAlign = 'right';
        ctx.fillStyle = scoreColor(pts);
        ctx.font = scoreFont;
        ctx.fillText(fmtScore(pts), w - 86, y + 3);
      }
      ctx.textAlign = 'center';
      ctx.fillStyle = '#b08d4c';
      ctx.font = '500 34px Georgia, serif';
      ctx.fillText(
        info.footerText ?? `FRAME ${info.frameNo}   ·   BREAK  ${info.breakPts}`,
        w / 2,
        compact ? 562 : 558,
        w - 120,
      );
    }
    this.texture.needsUpdate = true;
  }
}

export interface TrophyRoomState {
  readonly unlockedCues: readonly CueStyleId[];
  readonly trophies: readonly TrophyId[];
  readonly bestSnookerBreak: number;
  readonly centuries: number;
  readonly maximum147s: number;
  readonly bigGolds: number;
  readonly passedExams: number;
  readonly bestExamGrade: ExamGrade;
  readonly orderOfMerit: number;
  readonly username: string;
}

export interface Room {
  group: THREE.Group;
  canopy: THREE.Group;
  lamps: THREE.SpotLight[];
  lampBasePos: readonly (readonly [number, number])[];
  lampBaseIntensity: number[];
  wallLights: THREE.PointLight[];
  facialFill: THREE.PointLight;
  hemi: THREE.HemisphereLight;
  scoreboard: Scoreboard;
  staticShadowReceivers: THREE.Mesh[];
  updateTrophyRoom(state: TrophyRoomState | null, textureScale: 0.5 | 1): void;
  refreshRackCues(textureScale: 0.5 | 1): void;
  getTrophyVersion(): number;
  getEnvMaterials(): THREE.MeshStandardMaterial[];
}

const RACK_SLOT_ZS: readonly number[] = [-0.325, -0.195, -0.065, 0.065, 0.195, 0.325];
const RACK_CUE_ORDER: readonly CueStyleId[] = ['classic', 'maple', 'rosewood', 'carbon', 'ivory', 'imperial'];
const FRAME_XS: readonly number[] = [-2.7, 0, 2.7];
const FRAME_SEEDS: readonly number[] = [71, 84, 97];

const EXAM_GRADE_LABEL: Readonly<Record<ExamGrade, string>> = {
  none: 'PASSED',
  bronze: 'BRONZE',
  silver: 'SILVER',
  gold: 'GOLD',
  master: 'MASTER',
};

const EXAM_GRADE_ACCENT: Readonly<Record<ExamGrade, string>> = {
  none: '#4ea874',
  bronze: '#c87d4b',
  silver: '#c8d4e0',
  gold: '#e5bc52',
  master: '#f5cc54',
};

function mergeParts(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepared = geos.map((g) => {
    const out = g.index ? g.toNonIndexed() : g;
    if (out !== g) g.dispose();
    if (!out.getAttribute('normal')) out.computeVertexNormals();
    if (!out.getAttribute('uv')) worldUV(out);
    return out;
  });
  const merged = mergeGeometries(prepared);
  for (const g of prepared) g.dispose();
  return merged;
}

interface TrophySilverwareRig {
  readonly group: THREE.Group;
  readonly byId: Readonly<Record<TrophyId, THREE.Group>>;
  readonly envMaterials: THREE.MeshStandardMaterial[];
}

function buildTrophySilverware(): TrophySilverwareRig {
  const group = new THREE.Group();
  group.name = 'trophyGroup';
  group.position.set(TROPHY_TABLE_X, FLOOR_Y + 0.578, TROPHY_TABLE_Z);
  group.rotation.y = Math.PI;

  const ebonyMat = new THREE.MeshStandardMaterial({
    color: 0x161210,
    roughness: 0.38,
    metalness: 0.06,
    envMapIntensity: 0.45,
  });
  const walnutMat = new THREE.MeshStandardMaterial({
    color: 0x3b1e11,
    roughness: 0.42,
    metalness: 0.04,
    envMapIntensity: 0.4,
  });
  const bronzeMat = new THREE.MeshStandardMaterial({
    color: 0xc87d4b,
    metalness: 0.8,
    roughness: 0.28,
    envMapIntensity: 0.85,
  });
  const silverMat = new THREE.MeshStandardMaterial({
    color: 0xd6dee6,
    metalness: 0.84,
    roughness: 0.22,
    envMapIntensity: 0.92,
  });
  const brushedSilverMat = new THREE.MeshStandardMaterial({
    color: 0xc4ced8,
    metalness: 0.8,
    roughness: 0.3,
    envMapIntensity: 0.82,
  });
  const crystalMat = new THREE.MeshPhysicalMaterial({
    color: 0xdaf2ff,
    metalness: 0.14,
    roughness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    transparent: true,
    opacity: 0.78,
    envMapIntensity: 1.0,
    side: THREE.DoubleSide,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xf2c549,
    metalness: 0.86,
    roughness: 0.2,
    envMapIntensity: 0.96,
  });
  const plaqueBrassMat = new THREE.MeshStandardMaterial({
    color: 0xdcb454,
    metalness: 0.82,
    roughness: 0.28,
    envMapIntensity: 0.75,
  });

  const makeMesh = (geo: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh => {
    const m = new THREE.Mesh(geo, material);
    m.castShadow = false;
    m.receiveShadow = true;
    return m;
  };

  const clubCup = new THREE.Group();
  clubCup.name = 'trophy_club_cup';
  clubCup.position.set(0.13, 0, 0.02);
  {
    const plinthGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.041, 0.0),
        new THREE.Vector2(0.041, 0.012),
        new THREE.Vector2(0.036, 0.016),
        new THREE.Vector2(0.034, 0.032),
        new THREE.Vector2(0.03, 0.035),
        new THREE.Vector2(0.0, 0.035),
      ],
      24,
    );
    const chaliceGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.0, 0.035),
        new THREE.Vector2(0.027, 0.035),
        new THREE.Vector2(0.025, 0.042),
        new THREE.Vector2(0.01, 0.052),
        new THREE.Vector2(0.008, 0.074),
        new THREE.Vector2(0.014, 0.084),
        new THREE.Vector2(0.009, 0.095),
        new THREE.Vector2(0.016, 0.106),
        new THREE.Vector2(0.035, 0.128),
        new THREE.Vector2(0.04, 0.16),
        new THREE.Vector2(0.044, 0.184),
        new THREE.Vector2(0.046, 0.189),
        new THREE.Vector2(0.041, 0.19),
        new THREE.Vector2(0.037, 0.164),
        new THREE.Vector2(0.028, 0.128),
        new THREE.Vector2(0.0, 0.114),
      ],
      28,
    );
    const plateGeo = new THREE.BoxGeometry(0.028, 0.012, 0.003).translate(0, 0.022, -0.035);
    clubCup.add(makeMesh(plinthGeo, walnutMat), makeMesh(chaliceGeo, bronzeMat), makeMesh(plateGeo, plaqueBrassMat));
  }

  const rankingShield = new THREE.Group();
  rankingShield.name = 'trophy_ranking_shield';
  rankingShield.position.set(-0.125, 0, 0.04);
  rankingShield.rotation.y = 0.28;
  {
    const easelParts: THREE.BufferGeometry[] = [
      new THREE.BoxGeometry(0.011, 0.185, 0.011).rotateZ(0.14).rotateX(0.22).translate(-0.034, 0.088, 0.006),
      new THREE.BoxGeometry(0.011, 0.185, 0.011).rotateZ(-0.14).rotateX(0.22).translate(0.034, 0.088, 0.006),
      new THREE.BoxGeometry(0.011, 0.165, 0.011).rotateX(-0.34).translate(0, 0.078, 0.048),
      new THREE.BoxGeometry(0.105, 0.012, 0.022).translate(0, 0.028, -0.01),
    ];
    rankingShield.add(makeMesh(mergeParts(easelParts), walnutMat));

    const shieldTilt = new THREE.Group();
    shieldTilt.position.set(0, 0.105, -0.004);
    shieldTilt.rotation.x = 0.22;

    const backingGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.009, 8).rotateY(Math.PI / 8).rotateX(Math.PI / 2);
    const faceGeo = new THREE.CylinderGeometry(0.06, 0.063, 0.007, 8)
      .rotateY(Math.PI / 8)
      .rotateX(Math.PI / 2)
      .translate(0, 0, -0.006);
    const bossGeo = new THREE.CylinderGeometry(0.02, 0.026, 0.008, 8)
      .rotateY(Math.PI / 8)
      .rotateX(Math.PI / 2)
      .translate(0, 0.004, -0.01);
    const crestGeo = new THREE.BoxGeometry(0.042, 0.011, 0.004).translate(0, -0.03, -0.01);

    shieldTilt.add(
      makeMesh(backingGeo, walnutMat),
      makeMesh(faceGeo, silverMat),
      makeMesh(bossGeo, brushedSilverMat),
      makeMesh(crestGeo, plaqueBrassMat),
    );
    rankingShield.add(shieldTilt);
  }

  const mastersBowl = new THREE.Group();
  mastersBowl.name = 'trophy_masters_bowl';
  mastersBowl.position.set(0, 0, -0.11);
  {
    const footGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.042, 0.0),
        new THREE.Vector2(0.04, 0.008),
        new THREE.Vector2(0.032, 0.014),
        new THREE.Vector2(0.018, 0.026),
        new THREE.Vector2(0.022, 0.036),
        new THREE.Vector2(0.03, 0.046),
        new THREE.Vector2(0.0, 0.046),
      ],
      28,
    );
    const bowlGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.0, 0.045),
        new THREE.Vector2(0.03, 0.046),
        new THREE.Vector2(0.052, 0.062),
        new THREE.Vector2(0.066, 0.088),
        new THREE.Vector2(0.07, 0.11),
        new THREE.Vector2(0.064, 0.11),
        new THREE.Vector2(0.058, 0.086),
        new THREE.Vector2(0.044, 0.064),
        new THREE.Vector2(0.022, 0.052),
        new THREE.Vector2(0.0, 0.05),
      ],
      16,
    );
    const rimGeo = new THREE.TorusGeometry(0.067, 0.0032, 10, 32).rotateX(Math.PI / 2).translate(0, 0.11, 0);

    mastersBowl.add(makeMesh(footGeo, brushedSilverMat), makeMesh(bowlGeo, crystalMat), makeMesh(rimGeo, silverMat));
  }

  const crucibleTrophy = new THREE.Group();
  crucibleTrophy.name = 'trophy_crucible_trophy';
  crucibleTrophy.position.set(0, 0, 0.055);
  {
    const baseGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.052, 0.0),
        new THREE.Vector2(0.052, 0.014),
        new THREE.Vector2(0.046, 0.018),
        new THREE.Vector2(0.044, 0.056),
        new THREE.Vector2(0.048, 0.062),
        new THREE.Vector2(0.042, 0.068),
        new THREE.Vector2(0.0, 0.068),
      ],
      28,
    );
    const winnerBandGeo = new THREE.CylinderGeometry(0.0455, 0.0455, 0.016, 28).translate(0, 0.037, 0);

    const cupGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.0, 0.068),
        new THREE.Vector2(0.036, 0.068),
        new THREE.Vector2(0.033, 0.078),
        new THREE.Vector2(0.014, 0.092),
        new THREE.Vector2(0.011, 0.118),
        new THREE.Vector2(0.019, 0.13),
        new THREE.Vector2(0.012, 0.144),
        new THREE.Vector2(0.024, 0.158),
        new THREE.Vector2(0.044, 0.184),
        new THREE.Vector2(0.048, 0.222),
        new THREE.Vector2(0.045, 0.246),
        new THREE.Vector2(0.052, 0.26),
        new THREE.Vector2(0.046, 0.266),
        new THREE.Vector2(0.036, 0.278),
        new THREE.Vector2(0.016, 0.292),
        new THREE.Vector2(0.005, 0.298),
        new THREE.Vector2(0.011, 0.308),
        new THREE.Vector2(0.008, 0.316),
        new THREE.Vector2(0.0, 0.318),
      ],
      32,
    );

    const handleParts: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1] as const) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.046, 0.252, 0),
        new THREE.Vector3(side * 0.072, 0.254, 0),
        new THREE.Vector3(side * 0.076, 0.214, 0),
        new THREE.Vector3(side * 0.06, 0.176, 0),
        new THREE.Vector3(side * 0.035, 0.166, 0),
      ]);
      handleParts.push(new THREE.TubeGeometry(curve, 20, 0.0042, 8, false));
    }

    crucibleTrophy.add(
      makeMesh(baseGeo, ebonyMat),
      makeMesh(winnerBandGeo, plaqueBrassMat),
      makeMesh(cupGeo, goldMat),
      makeMesh(mergeParts(handleParts), goldMat),
    );
  }

  const byId: Readonly<Record<TrophyId, THREE.Group>> = {
    club_cup: clubCup,
    ranking_shield: rankingShield,
    masters_bowl: mastersBowl,
    crucible_trophy: crucibleTrophy,
  };

  for (const trophy of Object.values(byId)) {
    trophy.visible = false;
    group.add(trophy);
  }

  return {
    group,
    byId,
    envMaterials: [ebonyMat, walnutMat, bronzeMat, silverMat, brushedSilverMat, crystalMat, goldMat, plaqueBrassMat],
  };
}

interface FramePlaqueSpec {
  readonly key: string;
  readonly plaque: {
    readonly kind: 'break' | 'honor' | 'cert';
    readonly headline: string;
    readonly valueText: string;
    readonly subline: string;
    readonly accentHex: string;
  } | null;
}

function resolveFrameSpecs(
  state: TrophyRoomState | null,
): readonly [FramePlaqueSpec, FramePlaqueSpec, FramePlaqueSpec] {
  if (!state) {
    return [
      { key: 'painting:0', plaque: null },
      { key: 'painting:1', plaque: null },
      { key: 'painting:2', plaque: null },
    ];
  }

  const playerTag = state.username.trim() || 'CLUB MEMBER';

  let frame0: FramePlaqueSpec = { key: 'painting:0', plaque: null };
  if (state.maximum147s > 0) {
    const val = state.maximum147s > 1 ? `147 ×${state.maximum147s}` : '147';
    const sub = `${playerTag} · MAXIMUM CLEARANCE`;
    frame0 = {
      key: `break:147:${val}:${sub}`,
      plaque: { kind: 'break', headline: 'MAXIMUM 147', valueText: val, subline: sub, accentHex: '#f2c549' },
    };
  } else if (state.centuries > 0) {
    const best = Math.max(100, Math.round(state.bestSnookerBreak));
    const val = String(best);
    const sub = `${state.centuries} CENTUR${state.centuries === 1 ? 'Y' : 'IES'} · ${playerTag}`;
    frame0 = {
      key: `break:100:${val}:${sub}`,
      plaque: { kind: 'break', headline: 'CENTURY CLUB', valueText: val, subline: sub, accentHex: '#d8b25a' },
    };
  } else if (state.bestSnookerBreak >= 25) {
    const val = String(Math.round(state.bestSnookerBreak));
    const sub = `${playerTag} · SNOOKER HIGH BREAK`;
    frame0 = {
      key: `break:25:${val}:${sub}`,
      plaque: { kind: 'break', headline: 'HIGHEST BREAK', valueText: val, subline: sub, accentHex: '#4ea874' },
    };
  }

  let frame1: FramePlaqueSpec = { key: 'painting:1', plaque: null };
  if (state.trophies.length > 0 || state.orderOfMerit > 0) {
    const hasTrophy = state.trophies.length > 0;
    const hasCrucible = state.trophies.includes('crucible_trophy');
    const headline = hasCrucible ? 'WORLD CHAMPION' : hasTrophy ? 'CHAMPION' : 'ORDER OF MERIT';
    const meritText = `${Math.round(state.orderOfMerit).toLocaleString('en-US')} PT`;
    const val =
      state.orderOfMerit > 0 ? meritText : `${state.trophies.length} TITLE${state.trophies.length === 1 ? '' : 'S'}`;
    const sub = hasTrophy
      ? `${playerTag} · ${state.trophies.length} TROPH${state.trophies.length === 1 ? 'Y' : 'IES'}`
      : `${playerTag} · ORDER OF MERIT`;
    const accentHex = hasCrucible ? '#f2c549' : hasTrophy ? '#e2b856' : '#d4a948';
    frame1 = {
      key: `honor:${headline}:${val}:${sub}:${accentHex}`,
      plaque: { kind: 'honor', headline, valueText: val, subline: sub, accentHex },
    };
  }

  let frame2: FramePlaqueSpec = { key: 'painting:2', plaque: null };
  if (state.passedExams > 0) {
    const val = EXAM_GRADE_LABEL[state.bestExamGrade] ?? 'PASSED';
    const accentHex = EXAM_GRADE_ACCENT[state.bestExamGrade] ?? '#4ea874';
    const sub = `${playerTag} · ${state.passedExams} EXAM${state.passedExams === 1 ? '' : 'S'} PASSED`;
    frame2 = {
      key: `cert:exam:${val}:${sub}:${accentHex}`,
      plaque: { kind: 'cert', headline: 'PAT / BU CERTIFIED', valueText: val, subline: sub, accentHex },
    };
  } else if (state.bigGolds > 0) {
    const val = state.bigGolds > 1 ? `×${state.bigGolds}` : 'BIG GOLD';
    const sub = `${playerTag} · BREAK & RUN CLEARANCE`;
    frame2 = {
      key: `cert:biggold:${val}:${sub}`,
      plaque: { kind: 'cert', headline: 'BIG GOLD MASTER', valueText: val, subline: sub, accentHex: '#eab949' },
    };
  }

  return [frame0, frame1, frame2];
}

function buildTrophyStateSignature(state: TrophyRoomState | null, textureScale: 0.5 | 1): string {
  if (!state) return `null|${textureScale}`;
  const cues = RACK_CUE_ORDER.filter((id) => state.unlockedCues.includes(id)).join(',');
  const trophies = [...new Set(state.trophies)].sort().join(',');
  return [
    textureScale,
    cues,
    trophies,
    Math.round(state.bestSnookerBreak),
    Math.round(state.centuries),
    Math.round(state.maximum147s),
    Math.round(state.bigGolds),
    Math.round(state.passedExams),
    state.bestExamGrade,
    Math.round(state.orderOfMerit),
    state.username.trim(),
  ].join('|');
}

/** Everything fixed to one wall, in a frame where the wall runs along x and the room lies towards +z. */
function wallParts(length: number): { paper: THREE.BufferGeometry; wood: THREE.BufferGeometry[] } {
  const wood = [
    box(length, 0.95, 0.025, 0, FLOOR_Y + 0.475, 0.0125),
    box(length, 0.05, 0.055, 0, FLOOR_Y + 0.975, 0.0275),
    box(length, 0.14, 0.045, 0, FLOOR_Y + 0.07, 0.0225),
    box(length, 0.045, 0.03, 0, CEILING_Y - 0.5, 0.015),
    box(length, 0.15, 0.15, 0, CEILING_Y - 0.075, 0.075),
  ];
  const bays = Math.round(length / 0.85);
  for (let i = 0; i <= bays; i++) {
    wood.push(box(0.1, 0.8, 0.014, -length / 2 + (i * length) / bays, FLOOR_Y + 0.55, 0.032));
  }
  const paper = new THREE.PlaneGeometry(length, ROOM_H).translate(0, FLOOR_Y + ROOM_H / 2, 0);
  return { paper, wood };
}

function armchair(): THREE.BufferGeometry {
  const parts = [
    new RoundedBoxGeometry(0.66, 0.2, 0.62, 3, 0.05).translate(0, 0.36, 0),
    new RoundedBoxGeometry(0.66, 0.62, 0.16, 3, 0.06).translate(0, 0.68, 0.27),
    new RoundedBoxGeometry(0.14, 0.34, 0.62, 3, 0.05).translate(-0.4, 0.5, 0),
    new RoundedBoxGeometry(0.14, 0.34, 0.62, 3, 0.05).translate(0.4, 0.5, 0),
    new RoundedBoxGeometry(0.9, 0.22, 0.66, 3, 0.04).translate(0, 0.16, 0.01),
  ];
  return mergeGeometries(parts);
}

export function buildRoom(mat: Materials, initialTextureScale: 0.5 | 1 = 1): Room {
  const group = new THREE.Group();
  group.name = 'room';
  const staticShadowReceivers: THREE.Mesh[] = [];
  const mesh = (g: THREE.BufferGeometry, key: keyof Materials, receive = true): THREE.Mesh => {
    const m = new THREE.Mesh(g, mat[key]);
    m.userData.matKey = key;
    m.receiveShadow = receive;
    if (receive) staticShadowReceivers.push(m);
    group.add(m);
    return m;
  };

  const floor = new THREE.PlaneGeometry(2 * ROOM_HX, 2 * ROOM_HZ).rotateX(-Math.PI / 2).translate(0, FLOOR_Y, 0);
  worldUV(floor);
  mesh(floor, 'carpet');
  mesh(
    new THREE.PlaneGeometry(2 * ROOM_HX, 2 * ROOM_HZ).rotateX(Math.PI / 2).translate(0, CEILING_Y, 0),
    'plaster',
    false,
  );

  // Walls: [length, turn about y, x, z]; local +z points into the room.
  const walls: [number, number, number, number][] = [
    [2 * ROOM_HX, 0, 0, -ROOM_HZ],
    [2 * ROOM_HX, Math.PI, 0, ROOM_HZ],
    [2 * ROOM_HZ, Math.PI / 2, -ROOM_HX, 0],
    [2 * ROOM_HZ, -Math.PI / 2, ROOM_HX, 0],
  ];
  const papers: THREE.BufferGeometry[] = [];
  const woods: THREE.BufferGeometry[] = [];
  for (const [length, turn, x, z] of walls) {
    const place = new THREE.Matrix4().makeRotationY(turn).setPosition(x, 0, z);
    const { paper, wood } = wallParts(length);
    papers.push(paper.applyMatrix4(place));
    for (const g of wood) woods.push(g.applyMatrix4(place));
  }
  const paper = mergeGeometries(papers);
  worldUV(paper);
  mesh(paper, 'wallpaper');
  const wood = mergeGeometries(woods);
  worldUV(wood);
  mesh(wood, 'panel');

  const canopy = new THREE.Group();
  canopy.name = 'canopy';
  group.add(canopy);
  const hx = 1.98,
    hz = 0.84,
    rim = 1.07,
    top = 1.38;
  const shell = [
    box(2 * hx, 0.03, 2 * hz, 0, top, 0),
    box(2 * hx, top - rim, 0.028, 0, (top + rim) / 2, -hz),
    box(2 * hx, top - rim, 0.028, 0, (top + rim) / 2, hz),
    box(0.028, top - rim, 2 * hz, -hx, (top + rim) / 2, 0),
    box(0.028, top - rim, 2 * hz, hx, (top + rim) / 2, 0),
    box(0.07, 0.06, 2 * hz, -0.655, 1.2, 0),
    box(0.07, 0.06, 2 * hz, 0.655, 1.2, 0),
  ];
  for (const x of [-1.5, 1.5]) {
    for (const z of [-0.6, 0.6]) {
      shell.push(new THREE.CylinderGeometry(0.008, 0.008, CEILING_Y - top, 8).translate(x, (CEILING_Y + top) / 2, z));
      worldUV(shell[shell.length - 1]);
    }
  }
  const shellMesh = new THREE.Mesh(mergeGeometries(shell), mat.darkMetal);
  shellMesh.userData.matKey = 'darkMetal' satisfies keyof Materials;
  canopy.add(shellMesh);
  const trim = [
    box(2 * hx + 0.04, 0.014, 0.036, 0, rim, -hz),
    box(2 * hx + 0.04, 0.014, 0.036, 0, rim, hz),
    box(0.036, 0.014, 2 * hz + 0.04, -hx, rim, 0),
    box(0.036, 0.014, 2 * hz + 0.04, hx, rim, 0),
  ];
  const trimMesh = new THREE.Mesh(mergeGeometries(trim), mat.brass);
  trimMesh.userData.matKey = 'brass' satisfies keyof Materials;
  canopy.add(trimMesh);
  const glow = [-1.31, 0, 1.31].map((x) =>
    new THREE.PlaneGeometry(1.24, 2 * hz - 0.1).rotateX(Math.PI / 2).translate(x, 1.21, 0),
  );
  const glowMesh = new THREE.Mesh(mergeGeometries(glow), mat.glow);
  glowMesh.userData.matKey = 'glow' satisfies keyof Materials;
  canopy.add(glowMesh);

  const lamps: THREE.SpotLight[] = [];
  const lampBasePos: [number, number][] = [];
  const lampBaseIntensity: number[] = [];
  for (const [x, z, gain] of LAMP_SPOTS) {
    const baseCd = LAMP_CD * gain;
    const lamp = new THREE.SpotLight(0xfff0dc, baseCd, 0, 1.2, 0.55, 2);
    lamp.position.set(x, LAMP_H, z);
    lamp.target.position.set(x, 0, z);
    lamp.castShadow = true;
    lamp.shadow.camera.near = 0.25;
    lamp.shadow.camera.far = 3.4;
    lamp.shadow.bias = -0.00025;
    lamp.shadow.normalBias = 0.0035;
    lamp.shadow.radius = 2.4;
    group.add(lamp, lamp.target);
    lamps.push(lamp);
    lampBasePos.push([x, z]);
    lampBaseIntensity.push(baseCd);
  }

  const hemi = new THREE.HemisphereLight(0x8c847a, 0x4e4234, 1.18);
  group.add(hemi);
  const facialFill = new THREE.PointLight(0xffe8cc, 0.52, 4.8, 1.6);
  facialFill.position.set(0, 0.24, 0);
  facialFill.castShadow = false;
  group.add(facialFill);
  const wallLights: THREE.PointLight[] = [];
  const shades: THREE.BufferGeometry[] = [];
  const arms: THREE.BufferGeometry[] = [];
  const sconceSpots: readonly (readonly [number, number])[] = [
    [-1.35, -1],
    [1.35, -1],
    [-2.7, 1],
    [2.7, 1],
  ];
  for (const [x, s] of sconceSpots) {
    const z = s * (ROOM_HZ - 0.16);
    const light = new THREE.PointLight(0xffbd82, 3.1, 9.5, 2);
    light.position.set(x, 1.02, z - s * 0.06);
    group.add(light);
    wallLights.push(light);
    shades.push(new THREE.CylinderGeometry(0.045, 0.085, 0.15, 20, 1, true).translate(x, 1.0, z));
    arms.push(new THREE.CylinderGeometry(0.008, 0.008, 0.16, 8).rotateX(Math.PI / 2).translate(x, 0.9, z + s * 0.08));
    arms.push(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 16).translate(x, 0.915, z));
  }
  mesh(mergeGeometries(shades), 'shade', false);
  mesh(mergeGeometries(arms), 'brass', false);

  const scoreboard = new Scoreboard(mat);
  scoreboard.group.position.set(ROOM_HX - 0.06, 1.02, 0);
  scoreboard.group.rotation.y = -Math.PI / 2;
  group.add(scoreboard.group);

  const rack = [
    box(0.04, 1.75, 0.86, -ROOM_HX + 0.045, FLOOR_Y + 1.02, 0),
    box(0.09, 0.05, 0.8, -ROOM_HX + 0.1, FLOOR_Y + 1.5, 0),
    box(0.11, 0.05, 0.8, -ROOM_HX + 0.11, FLOOR_Y + 0.22, 0),
  ];
  mesh(mergeGeometries(rack), 'panel');

  const rackClips: THREE.BufferGeometry[] = [];
  const rackCups: THREE.BufferGeometry[] = [];
  for (const slotZ of RACK_SLOT_ZS) {
    rackClips.push(
      box(0.022, 0.018, 0.005, -ROOM_HX + 0.149, FLOOR_Y + 1.5, slotZ - 0.011),
      box(0.022, 0.018, 0.005, -ROOM_HX + 0.149, FLOOR_Y + 1.5, slotZ + 0.011),
      box(0.006, 0.02, 0.026, -ROOM_HX + 0.138, FLOOR_Y + 1.5, slotZ),
    );
    rackCups.push(
      new THREE.CylinderGeometry(0.021, 0.022, 0.006, 16).translate(-ROOM_HX + 0.099, FLOOR_Y + 0.248, slotZ),
    );
  }
  mesh(mergeParts(rackClips), 'brass', false);
  mesh(mergeParts(rackCups), 'darkMetal', true);

  const rackCueGroup = new THREE.Group();
  rackCueGroup.name = 'cueRackCues';
  group.add(rackCueGroup);

  const rackShaftGeo = new THREE.CylinderGeometry(0.0056, 0.0145, 1.44, 18).translate(0, -0.01, 0);
  const rackFerruleGeo = new THREE.CylinderGeometry(0.0053, 0.0056, 0.014, 14).translate(0, 0.717, 0);
  const rackTipGeo = new THREE.CylinderGeometry(0.0046, 0.0053, 0.007, 12).translate(0, 0.7275, 0);

  let dynamicRackMaterials: THREE.MeshStandardMaterial[] = [];

  const clearRackCues = (): void => {
    rackCueGroup.clear();
    for (const m of dynamicRackMaterials) m.dispose();
    dynamicRackMaterials = [];
  };

  const rebuildRackCues = (state: TrophyRoomState | null, textureScale: 0.5 | 1): void => {
    clearRackCues();
    const slotStyles: (CueStyleId | null)[] = RACK_SLOT_ZS.map(() => null);

    if (!state) {
      slotStyles[0] = 'classic';
      slotStyles[1] = 'classic';
    } else {
      const unlocked = new Set(state.unlockedCues);
      for (let i = 0; i < RACK_CUE_ORDER.length && i < slotStyles.length; i++) {
        const styleId = RACK_CUE_ORDER[i];
        if (unlocked.has(styleId)) {
          slotStyles[i] = styleId;
        }
      }
    }

    for (let i = 0; i < slotStyles.length; i++) {
      const styleId = slotStyles[i];
      if (!styleId) continue;

      const maps = acquireCueSurfaceMaps(styleId, textureScale, false);
      const visual = getCueStyle(styleId).visual;
      const isCarbon = visual.pattern === 'carbon';
      const isHouseGuestCue = !state && i === 1;

      const shaftMat = new THREE.MeshStandardMaterial({
        map: maps.shaftAlbedo,
        color: isHouseGuestCue ? 0xdfd4c0 : 0xffffff,
        roughness: isCarbon ? 0.52 : 0.34,
        metalness: isCarbon ? 0.14 : 0,
        envMapIntensity: isCarbon ? 0.38 : 0.58,
      });
      const ferruleMat = new THREE.MeshStandardMaterial({
        color: isHouseGuestCue ? 0xb5914a : visual.ferruleColor,
        metalness: isHouseGuestCue ? 0.72 : visual.ferruleMetalness,
        roughness: isHouseGuestCue ? 0.38 : visual.ferruleRoughness,
        envMapIntensity: 0.52,
      });
      const tipMat = new THREE.MeshStandardMaterial({
        color: visual.chalkColor,
        roughness: 0.96,
      });
      dynamicRackMaterials.push(shaftMat, ferruleMat, tipMat);

      const cueHolder = new THREE.Group();
      cueHolder.name = isHouseGuestCue ? 'rackCue_house' : `rackCue_${styleId}`;
      cueHolder.position.set(-ROOM_HX + 0.125, FLOOR_Y + 0.975, RACK_SLOT_ZS[i]);
      cueHolder.rotation.z = -0.035;

      const shaftMesh = new THREE.Mesh(rackShaftGeo, shaftMat);
      shaftMesh.castShadow = false;
      shaftMesh.receiveShadow = true;
      const ferruleMesh = new THREE.Mesh(rackFerruleGeo, ferruleMat);
      ferruleMesh.castShadow = false;
      const tipMesh = new THREE.Mesh(rackTipGeo, tipMat);

      cueHolder.add(shaftMesh, ferruleMesh, tipMesh);
      rackCueGroup.add(cueHolder);
    }
  };

  const seats = ARMCHAIR_XS.map((x) => armchair().translate(x, FLOOR_Y, ARMCHAIR_Z));
  const seatsMesh = mesh(mergeGeometries(seats), 'upholstery');
  seatsMesh.name = 'armchairs';
  const side: THREE.BufferGeometry[] = [];
  for (const x of SIDE_TABLE_XS) {
    const z = ARMCHAIR_Z + 0.05;
    side.push(
      new THREE.CylinderGeometry(0.21, 0.21, 0.035, 32).translate(x, FLOOR_Y + 0.56, z),
      new THREE.CylinderGeometry(0.032, 0.046, 0.54, 16).translate(x, FLOOR_Y + 0.28, z),
      new THREE.CylinderGeometry(0.15, 0.175, 0.03, 24).translate(x, FLOOR_Y + 0.015, z),
    );
  }
  for (const g of side) worldUV(g);
  const sideMesh = mesh(mergeGeometries(side), 'panel');
  sideMesh.name = 'sideTables';

  const trophyPedestalParts = [
    new THREE.CylinderGeometry(TROPHY_TABLE_R, TROPHY_TABLE_R, 0.035, 32).translate(
      TROPHY_TABLE_X,
      FLOOR_Y + 0.56,
      TROPHY_TABLE_Z,
    ),
    new THREE.CylinderGeometry(0.035, 0.05, 0.54, 16).translate(TROPHY_TABLE_X, FLOOR_Y + 0.28, TROPHY_TABLE_Z),
    new THREE.CylinderGeometry(0.17, 0.2, 0.03, 24).translate(TROPHY_TABLE_X, FLOOR_Y + 0.015, TROPHY_TABLE_Z),
  ];
  for (const g of trophyPedestalParts) worldUV(g);
  const trophyTableMesh = mesh(mergeGeometries(trophyPedestalParts), 'panel');
  trophyTableMesh.name = 'trophyTable';

  const trophyRig = buildTrophySilverware();
  group.add(trophyRig.group);

  const frames: THREE.BufferGeometry[] = [];
  const frameArts: {
    readonly material: THREE.MeshLambertMaterial;
    texture: THREE.Texture;
    key: string;
  }[] = [];

  FRAME_XS.forEach((x, i) => {
    frames.push(box(1.04, 0.74, 0.04, x, 1.0, -ROOM_HZ + 0.045));
    const initialTex = paintingTexture(FRAME_SEEDS[i]);
    const artMat = new THREE.MeshLambertMaterial({ map: initialTex });
    const art = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.62), artMat);
    art.name = `wallFrameArt_${i}`;
    art.position.set(x, 1.0, -ROOM_HZ + 0.067);
    group.add(art);
    frameArts.push({ material: artMat, texture: initialTex, key: `painting:${i}` });
  });
  mesh(mergeGeometries(frames), 'brass', false);
  let lastState: TrophyRoomState | null = null;
  let lastStateSig = '';
  let lastRackSig = '';
  let trophyVersion = 0;

  const updateTrophyRoom = (state: TrophyRoomState | null, textureScale: 0.5 | 1): void => {
    const sig = buildTrophyStateSignature(state, textureScale);
    if (sig === lastStateSig) return;
    lastState = state;
    lastStateSig = sig;
    trophyVersion += 1;

    const rackSig = state
      ? `user|${textureScale}|${RACK_CUE_ORDER.filter((id) => state.unlockedCues.includes(id)).join(',')}`
      : `guest|${textureScale}`;
    if (rackSig !== lastRackSig) {
      lastRackSig = rackSig;
      rebuildRackCues(state, textureScale);
    }

    const nextSpecs = resolveFrameSpecs(state);
    for (let i = 0; i < frameArts.length; i++) {
      const slot = frameArts[i];
      const spec = nextSpecs[i];
      if (slot.key === spec.key) continue;

      const prevTex = slot.texture;
      const nextTex = spec.plaque
        ? plaqueTexture(
            spec.plaque.kind,
            spec.plaque.headline,
            spec.plaque.valueText,
            spec.plaque.subline,
            spec.plaque.accentHex,
          )
        : paintingTexture(FRAME_SEEDS[i]);

      slot.material.map = nextTex;
      slot.material.emissiveMap = spec.plaque ? nextTex : null;
      slot.material.emissive.setHex(spec.plaque ? 0xffffff : 0x000000);
      slot.material.emissiveIntensity = spec.plaque ? 0.12 : 0;
      slot.material.needsUpdate = true;
      slot.texture = nextTex;
      slot.key = spec.key;
      prevTex.dispose();
    }

    const ownedTrophies = new Set<TrophyId>(state?.trophies ?? []);
    for (const [id, trophyMeshGroup] of Object.entries(trophyRig.byId) as [TrophyId, THREE.Group][]) {
      trophyMeshGroup.visible = ownedTrophies.has(id);
    }
  };

  const refreshRackCues = (textureScale: 0.5 | 1): void => {
    rebuildRackCues(lastState, textureScale);
  };

  updateTrophyRoom(null, initialTextureScale);

  return {
    group,
    canopy,
    lamps,
    lampBasePos,
    lampBaseIntensity,
    wallLights,
    facialFill,
    hemi,
    scoreboard,
    staticShadowReceivers,
    updateTrophyRoom,
    refreshRackCues,
    getTrophyVersion: () => trophyVersion,
    getEnvMaterials: () => [...trophyRig.envMaterials, ...dynamicRackMaterials],
  };
}
