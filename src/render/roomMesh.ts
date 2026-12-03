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
const LAMP_H = 1.15;
/** Luminous intensity of a table lamp in candela; the outer pairs are a little stronger. */
const LAMP_CD = 3.3;
const LAMP_SPOTS: readonly (readonly [number, number, number])[] = [
  [-1.45, -0.55, 1.25], [-1.45, 0.55, 1.25], [0, -0.55, 1], [0, 0.55, 1], [1.45, -0.55, 1.25], [1.45, 0.55, 1.25],
];
/** Radiance of a white diffuse surface lying on the middle of the bed, per candela of lamp. */
export const BED_RADIANCE = (LAMP_CD * 1.95) / (LAMP_H * LAMP_H) / Math.PI;

export interface ScoreInfo {
  names: [string, string];
  frames: [number, number];
  points: [number, number];
  /** Seat at the table, -1 when nobody is. */
  turn: number;
  breakPts: number;
  frameNo: number;
  bestOf: number;
  remaining: number;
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
      new THREE.MeshStandardMaterial({
        map: this.texture, emissiveMap: this.texture, emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.7,
        envMapIntensity: 0.2,
      }),
    );
    face.position.z = 0.026;
    this.group.add(face, new THREE.Mesh(box(1.5, 0.99, 0.05, 0, 0, 0), mat.panel));
    this.draw(null);
  }

  draw(info: ScoreInfo | null): void {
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
    ctx.fillText(info ? `FRAME ${info.frameNo}  ·  BEST OF ${info.bestOf}` : 'S N O O K E R', w / 2, 82);
    if (info) {
      for (const seat of [0, 1]) {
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
        ctx.fillText(info.names[seat], 126, y, 420);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#b08d4c';
        ctx.font = '600 50px Georgia, serif';
        ctx.fillText(`(${info.frames[seat]})`, 640, y);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#f4ead0';
        ctx.font = '700 104px Georgia, serif';
        ctx.fillText(String(info.points[seat]), w - 86, y + 4);
      }
      ctx.textAlign = 'center';
      ctx.fillStyle = '#b08d4c';
      ctx.font = '500 36px Georgia, serif';
      ctx.fillText(`BREAK  ${info.breakPts}      REMAINING  ${info.remaining}`, w / 2, 556);
    } else {
      ctx.fillStyle = '#6f6857';
      ctx.font = 'italic 40px Georgia, serif';
      ctx.fillText('first-person · true physics', w / 2, 330);
    }
    this.texture.needsUpdate = true;
  }
}

export interface Room {
  group: THREE.Group;
  lamps: THREE.SpotLight[];
  scoreboard: Scoreboard;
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
  const mesh = (g: THREE.BufferGeometry, material: THREE.Material, receive = true): THREE.Mesh => {
    const m = new THREE.Mesh(g, material);
    m.receiveShadow = receive;
    group.add(m);
    return m;
  };

  const floor = new THREE.PlaneGeometry(2 * ROOM_HX, 2 * ROOM_HZ).rotateX(-Math.PI / 2).translate(0, FLOOR_Y, 0);
  worldUV(floor);
  mesh(floor, mat.carpet);
  mesh(new THREE.PlaneGeometry(2 * ROOM_HX, 2 * ROOM_HZ).rotateX(Math.PI / 2).translate(0, CEILING_Y, 0), mat.plaster, false);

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
  mesh(paper, mat.wallpaper);
  const wood = mergeGeometries(woods);
  worldUV(wood);
  mesh(wood, mat.panel);

  // Canopy: a shallow box open underneath, three diffusers inside, hung from the ceiling.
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
  mesh(mergeGeometries(shell), mat.darkMetal, false);
  const trim = [
    box(2 * hx + 0.04, 0.014, 0.036, 0, rim, -hz), box(2 * hx + 0.04, 0.014, 0.036, 0, rim, hz),
    box(0.036, 0.014, 2 * hz + 0.04, -hx, rim, 0), box(0.036, 0.014, 2 * hz + 0.04, hx, rim, 0),
  ];
  mesh(mergeGeometries(trim), mat.brass, false);
  const glow = [-1.31, 0, 1.31].map((x) => new THREE.PlaneGeometry(1.24, 2 * hz - 0.1).rotateX(Math.PI / 2).translate(x, 1.21, 0));
  mesh(mergeGeometries(glow), mat.glow, false);

  const lamps: THREE.SpotLight[] = [];
  for (const [x, z, gain] of LAMP_SPOTS) {
    const lamp = new THREE.SpotLight(0xfff0dc, LAMP_CD * gain, 0, 1.2, 0.55, 2);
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
  }

  // Wall lights and a little fill, so that the room does not fall away into black.
  group.add(new THREE.HemisphereLight(0x4a3c33, 0x120c0a, 4));
  const shades: THREE.BufferGeometry[] = [];
  const arms: THREE.BufferGeometry[] = [];
  for (const x of [-2.7, 2.7]) {
    for (const s of [-1, 1]) {
      const z = s * (ROOM_HZ - 0.16);
      const light = new THREE.PointLight(0xffb478, 2.2, 7, 2);
      light.position.set(x, 1.02, z - s * 0.06);
      group.add(light);
      shades.push(new THREE.CylinderGeometry(0.045, 0.085, 0.15, 20, 1, true).translate(x, 1.0, z));
      arms.push(new THREE.CylinderGeometry(0.008, 0.008, 0.16, 8).rotateX(Math.PI / 2).translate(x, 0.9, z + s * 0.08));
      arms.push(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 16).translate(x, 0.915, z));
    }
  }
  const shadeMesh = mesh(mergeGeometries(shades), mat.shade, false);
  (shadeMesh.material as THREE.Material).side = THREE.DoubleSide;
  mesh(mergeGeometries(arms), mat.brass, false);

  const scoreboard = new Scoreboard(mat);
  scoreboard.group.position.set(ROOM_HX - 0.06, 1.02, 0);
  scoreboard.group.rotation.y = -Math.PI / 2;
  group.add(scoreboard.group);

  // Cue rack on the baulk-end wall.
  const rack = [box(0.04, 1.75, 0.86, -ROOM_HX + 0.045, FLOOR_Y + 1.02, 0), box(0.09, 0.05, 0.8, -ROOM_HX + 0.1, FLOOR_Y + 1.5, 0),
    box(0.11, 0.05, 0.8, -ROOM_HX + 0.11, FLOOR_Y + 0.22, 0)];
  mesh(mergeGeometries(rack), mat.panel);
  const cues = [-0.27, -0.09, 0.09, 0.27].map((z) =>
    new THREE.CylinderGeometry(0.0055, 0.0145, 1.46, 16).rotateZ(-0.035).translate(-ROOM_HX + 0.125, FLOOR_Y + 0.975, z));
  mesh(mergeGeometries(cues), mat.cueWood);

  // Two armchairs and a small table against the long wall, pictures on the other.
  const seats = [-1.15, 1.15].map((x) => armchair().translate(x, FLOOR_Y, ROOM_HZ - 0.5));
  mesh(mergeGeometries(seats), mat.upholstery);
  const side = [
    new THREE.CylinderGeometry(0.27, 0.27, 0.035, 32).translate(0, FLOOR_Y + 0.56, ROOM_HZ - 0.45),
    new THREE.CylinderGeometry(0.035, 0.05, 0.54, 16).translate(0, FLOOR_Y + 0.28, ROOM_HZ - 0.45),
    new THREE.CylinderGeometry(0.17, 0.2, 0.03, 24).translate(0, FLOOR_Y + 0.015, ROOM_HZ - 0.45),
  ];
  for (const g of side) worldUV(g);
  mesh(mergeGeometries(side), mat.panel);
  const frames: THREE.BufferGeometry[] = [];
  [-2.7, 0, 2.7].forEach((x, i) => {
    frames.push(box(1.04, 0.74, 0.04, x, 1.0, -ROOM_HZ + 0.045));
    const art = new THREE.Mesh(
      new THREE.PlaneGeometry(0.92, 0.62),
      new THREE.MeshStandardMaterial({ map: paintingTexture(71 + i * 13), roughness: 0.55, envMapIntensity: 0.3 }),
    );
    art.position.set(x, 1.0, -ROOM_HZ + 0.067);
    group.add(art);
  });
  mesh(mergeGeometries(frames), mat.brass, false);
  return { group, lamps, scoreboard };
}
