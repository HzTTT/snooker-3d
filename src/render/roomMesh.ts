// The club room: carpet, panelled walls, the light canopy over the table with its six lamps, wall lights,
// a scoreboard that shows the live score, and a few furnishings. The bed of the table is y = 0.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { BED_HEIGHT, ROOM_H, ROOM_HX, ROOM_HZ } from '../../shared/constants.ts';
import { box, worldUV } from './geo.ts';
import type { Materials } from './materials.ts';
import { paintingTexture } from './textures.ts';

export const FLOOR_Y = -BED_HEIGHT;
export const CEILING_Y = ROOM_H - BED_HEIGHT;
/** Height of the table lamps above the bed. */
export const LAMP_H = 1.15;
/** Luminous intensity of a table lamp in candela; the outer pairs are a little stronger. */
const LAMP_CD = 3.65;
const LAMP_SPOTS: readonly (readonly [number, number, number])[] = [
  [-1.45, -0.55, 1.25], [-1.45, 0.55, 1.25], [0, -0.55, 1], [0, 0.55, 1], [1.45, -0.55, 1.25], [1.45, 0.55, 1.25],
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
export class Scoreboard {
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
        map: this.texture, emissiveMap: this.texture, emissive: 0xffffff, emissiveIntensity: 0.88,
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
    const w = 1024, h = 640;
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
      ? (info.subtitle ? `${info.title}  ·  ${info.subtitle}` : info.title)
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
      ctx.fillText(
        info.footerText ?? `BREAK  ${info.breakPts}      REMAINING  ${info.remaining}`,
        w / 2,
        556,
        w - 120,
      );
    } else {
      const rows = Math.min(count, 3);
      for (let seat = 0; seat < rows; seat++) {
        const y = 180 + seat * 128;
        const active = info.turn === seat;
        ctx.fillStyle = active ? 'rgba(176, 141, 76, 0.18)' : 'rgba(255, 255, 255, 0.03)';
        ctx.fillRect(58, y - 56, w - 116, 112);
        if (active) {
          ctx.fillStyle = '#e8c97a';
          ctx.beginPath();
          ctx.arc(88, y, 12, 0, 2 * Math.PI);
          ctx.fill();
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = active ? '#f4ead0' : '#a89f8b';
        ctx.font = '600 48px Georgia, "Songti SC", "SimSun", serif';
        ctx.fillText(info.names[seat] ?? '', 122, y, 420);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#b08d4c';
        ctx.font = '600 42px Georgia, serif';
        ctx.fillText(`(${info.frames[seat] ?? 0})`, 624, y);
        const pts = info.points[seat] ?? 0;
        ctx.textAlign = 'right';
        ctx.fillStyle = scoreColor(pts);
        ctx.font = '700 82px Georgia, serif';
        ctx.fillText(fmtScore(pts), w - 86, y + 3);
      }
      ctx.textAlign = 'center';
      ctx.fillStyle = '#b08d4c';
      ctx.font = '500 34px Georgia, serif';
      ctx.fillText(
        info.footerText ?? `FRAME ${info.frameNo}   ·   BREAK  ${info.breakPts}`,
        w / 2,
        558,
        w - 120,
      );
    }
    this.texture.needsUpdate = true;
  }
}

export interface Room {
  group: THREE.Group;
  canopy: THREE.Group;
  lamps: THREE.SpotLight[];
  lampBasePos: readonly (readonly [number, number])[];
  lampBaseIntensity: number[];
  wallLights: THREE.PointLight[];
  hemi: THREE.HemisphereLight;
  scoreboard: Scoreboard;
  staticShadowReceivers: THREE.Mesh[];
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

export function buildRoom(mat: Materials): Room {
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
  mesh(new THREE.PlaneGeometry(2 * ROOM_HX, 2 * ROOM_HZ).rotateX(Math.PI / 2).translate(0, CEILING_Y, 0), 'plaster', false);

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
  const hx = 1.98, hz = 0.84, rim = 1.07, top = 1.38;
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
    box(2 * hx + 0.04, 0.014, 0.036, 0, rim, -hz), box(2 * hx + 0.04, 0.014, 0.036, 0, rim, hz),
    box(0.036, 0.014, 2 * hz + 0.04, -hx, rim, 0), box(0.036, 0.014, 2 * hz + 0.04, hx, rim, 0),
  ];
  const trimMesh = new THREE.Mesh(mergeGeometries(trim), mat.brass);
  trimMesh.userData.matKey = 'brass' satisfies keyof Materials;
  canopy.add(trimMesh);
  const glow = [-1.31, 0, 1.31].map((x) => new THREE.PlaneGeometry(1.24, 2 * hz - 0.1).rotateX(Math.PI / 2).translate(x, 1.21, 0));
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

  const hemi = new THREE.HemisphereLight(0x888076, 0x3c2c20, 1.15);
  group.add(hemi);
  const wallLights: THREE.PointLight[] = [];
  const shades: THREE.BufferGeometry[] = [];
  const arms: THREE.BufferGeometry[] = [];
  const sconceSpots: readonly (readonly [number, number])[] = [
    [-1.35, -1], [1.35, -1], [-2.7, 1], [2.7, 1],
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

  // Cue rack on the baulk-end wall.
  const rack = [box(0.04, 1.75, 0.86, -ROOM_HX + 0.045, FLOOR_Y + 1.02, 0), box(0.09, 0.05, 0.8, -ROOM_HX + 0.1, FLOOR_Y + 1.5, 0),
    box(0.11, 0.05, 0.8, -ROOM_HX + 0.11, FLOOR_Y + 0.22, 0)];
  mesh(mergeGeometries(rack), 'panel');
  const cues = [-0.27, -0.09, 0.09, 0.27].map((z) =>
    new THREE.CylinderGeometry(0.0055, 0.0145, 1.46, 16).rotateZ(-0.035).translate(-ROOM_HX + 0.125, FLOOR_Y + 0.975, z));
  mesh(mergeGeometries(cues), 'cueWood');

  // Two armchairs and a small table against the long wall, pictures on the other.
  const seats = [-1.15, 1.15].map((x) => armchair().translate(x, FLOOR_Y, ROOM_HZ - 0.5));
  mesh(mergeGeometries(seats), 'upholstery');
  const side = [
    new THREE.CylinderGeometry(0.27, 0.27, 0.035, 32).translate(0, FLOOR_Y + 0.56, ROOM_HZ - 0.45),
    new THREE.CylinderGeometry(0.035, 0.05, 0.54, 16).translate(0, FLOOR_Y + 0.28, ROOM_HZ - 0.45),
    new THREE.CylinderGeometry(0.17, 0.2, 0.03, 24).translate(0, FLOOR_Y + 0.015, ROOM_HZ - 0.45),
  ];
  for (const g of side) worldUV(g);
  mesh(mergeGeometries(side), 'panel');
  const frames: THREE.BufferGeometry[] = [];
  [-2.7, 0, 2.7].forEach((x, i) => {
    frames.push(box(1.04, 0.74, 0.04, x, 1.0, -ROOM_HZ + 0.045));
    const art = new THREE.Mesh(
      new THREE.PlaneGeometry(0.92, 0.62),
      new THREE.MeshLambertMaterial({ map: paintingTexture(71 + i * 13) }),
    );
    art.position.set(x, 1.0, -ROOM_HZ + 0.067);
    group.add(art);
  });
  mesh(mergeGeometries(frames), 'brass', false);
  return {
    group, canopy, lamps, lampBasePos, lampBaseIntensity, wallLights, hemi, scoreboard,
    staticShadowReceivers,
  };
}
