// The table, built from the same geometry the physics uses (shared/table.ts): slate bed with the pocket
// falls cut out, cloth-covered cushions swept along their nose lines, rails, pocket leathers and plates,
// frieze and legs. Units are metres; the bed is the plane y = 0.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import {
  BED_HEIGHT, CUSHION_W, HL, HW, LEATHER_H, LEATHER_LIP, NOSE_H, RAIL_TOP_H, TABLE_OUT,
} from '../../shared/constants.ts';
import { CUSHIONS, POCKETS } from '../../shared/table.ts';
import type { Cushion, JawEnd } from '../../shared/table.ts';
import { sweepSector, worldUV } from './geo.ts';
import type { Materials } from './materials.ts';

/** Width of the leather pad round a pocket, beyond the wall underneath it. */
const PLATE_MARGIN = 0.016;
const BRASS_W = 0.022;
const RAIL_DEPTH = 0.085;
const BEVEL = 0.005;
const FRIEZE_H = 0.19;
const POCKET_DEPTH = 0.15;

/** Cushion cross-section: [distance behind the nose, height above the bed], foot to rail. */
const PROFILE: readonly (readonly [number, number])[] = [
  [0.0200, 0.0000],
  [0.0120, 0.0130],
  [0.0045, 0.0260],
  [0.0008, 0.0335],
  [0.0000, NOSE_H],
  [0.0012, NOSE_H + 0.0022],
  [0.0060, NOSE_H + 0.0034],
  [CUSHION_W + 0.004, RAIL_TOP_H - 0.0006],
];

interface PathPoint {
  x: number; z: number;
  /** Unit normal towards the balls. */
  nx: number; nz: number;
}

function bedGeometry(): THREE.BufferGeometry {
  const ox = HL + 0.15, oz = HW + 0.15;
  const shape = new THREE.Shape();
  shape.moveTo(-ox, -oz);
  shape.lineTo(ox, -oz);
  shape.lineTo(ox, oz);
  shape.lineTo(-ox, oz);
  shape.closePath();
  for (const p of POCKETS) {
    const hole = new THREE.Path();
    hole.absarc(p.cx, -p.cz, p.rHole, 0, 2 * Math.PI, false);
    shape.holes.push(hole);
  }
  // Shapes live in the plane (x, -z); turning them about x lays them flat, facing up.
  const g = new THREE.ShapeGeometry(shape, 48);
  g.rotateX(-Math.PI / 2);
  worldUV(g);
  return g;
}

/** One strip of cushion along a path, plus an end cap where the cushion stops at the pocket leather. */
function cushionStrip(path: PathPoint[], maxU: number, capStart: boolean, capEnd: boolean): THREE.BufferGeometry {
  const m = PROFILE.length;
  const pos: number[] = [];
  const idx: number[] = [];
  for (const p of path) {
    for (const [u, y] of PROFILE) {
      const back = Math.min(u, maxU);
      pos.push(p.x - p.nx * back, y, p.z - p.nz * back);
    }
  }
  const tx = path[1].x - path[0].x, tz = path[1].z - path[0].z;
  // Triangles must face the balls on the nose: (T x up) . n > 0 for the first vertex order.
  const forward = -tz * path[0].nx + tx * path[0].nz > 0;
  for (let i = 0; i < path.length - 1; i++) {
    for (let j = 0; j < m - 1; j++) {
      const a = i * m + j, b = (i + 1) * m + j, c = (i + 1) * m + j + 1, d = i * m + j + 1;
      if (forward) idx.push(a, b, d, b, c, d);
      else idx.push(a, d, b, b, d, c);
    }
  }
  const outline = [...PROFILE.map(([u, y]) => new THREE.Vector2(u, y)), new THREE.Vector2(PROFILE[m - 1][0], 0)];
  const tris = THREE.ShapeUtils.triangulateShape(outline, []);
  for (const [cap, at] of [[capStart, 0], [capEnd, path.length - 1]] as const) {
    if (!cap) continue;
    const p = path[at];
    const base = pos.length / 3;
    for (const v of outline) pos.push(p.x - p.nx * v.x, v.y, p.z - p.nz * v.x);
    // The outward side of a cap is not known here: the cloth is rendered double-sided.
    for (const t of tris) idx.push(base + t[0], base + t[1], base + t[2]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  worldUV(g);
  return g;
}

function jawArc(e: JawEnd, fromLine: boolean, steps: number): PathPoint[] {
  const a0 = Math.atan2(e.dlz, e.dlx);
  let a1 = Math.atan2(e.dwz, e.dwx);
  while (a1 - a0 > Math.PI) a1 -= 2 * Math.PI;
  while (a1 - a0 < -Math.PI) a1 += 2 * Math.PI;
  const out: PathPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const f = fromLine ? i / steps : 1 - i / steps;
    const a = a0 + (a1 - a0) * f;
    const nx = Math.cos(a), nz = Math.sin(a);
    out.push({ x: e.cx + e.r * nx, z: e.cz + e.r * nz, nx, nz });
  }
  return out;
}

function cushionGeometry(c: Cushion): THREE.BufferGeometry {
  const wallOut = (e: JawEnd): PathPoint[] => [
    { x: e.wsx, z: e.wsz, nx: e.dwx, nz: e.dwz },
    { x: e.wex, z: e.wez, nx: e.dwx, nz: e.dwz },
  ];
  const { a, b } = c;
  return mergeGeometries([
    cushionStrip(wallOut(a).reverse(), Infinity, true, false),
    cushionStrip(jawArc(a, false, 14), a.r - 0.0008, false, false),
    cushionStrip(
      [{ x: a.lx, z: a.lz, nx: c.nx, nz: c.nz }, { x: b.lx, z: b.lz, nx: c.nx, nz: c.nz }], Infinity, false, false,
    ),
    cushionStrip(jawArc(b, true, 14), b.r - 0.0008, false, false),
    cushionStrip(wallOut(b), Infinity, false, true),
  ]);
}

/** Radius at which the rail is cut away round a pocket: the leather pad fills it. */
const cutRadius = (rWall: number): number => rWall + LEATHER_LIP + PLATE_MARGIN;

/** Inner outline of the wooden rails in (x, z): the back of the cushions, opened out round every pocket. */
function railInnerOutline(): THREE.Vector2[] {
  const ix = HL + CUSHION_W, iz = HW + CUSHION_W;
  const n = 2880;
  const out: THREE.Vector2[] = [];
  for (let k = 0; k < n; k++) {
    const th = (k / n) * 2 * Math.PI;
    const c = Math.cos(th), s = Math.sin(th);
    let r = Math.min(ix / Math.abs(c), iz / Math.abs(s));
    for (const p of POCKETS) {
      const along = c * p.cx + s * p.cz;
      const rc = cutRadius(p.rWall);
      const disc = along * along - (p.cx * p.cx + p.cz * p.cz - rc * rc);
      if (disc > 0) r = Math.max(r, along + Math.sqrt(disc));
    }
    out.push(new THREE.Vector2(r * c, r * s));
  }
  return out;
}

function railGeometry(): THREE.BufferGeometry {
  const ox = HL + TABLE_OUT, oz = HW + TABLE_OUT, cr = 0.075;
  const shape = new THREE.Shape();
  shape.moveTo(-ox + cr, -oz);
  shape.lineTo(ox - cr, -oz);
  shape.absarc(ox - cr, -oz + cr, cr, -Math.PI / 2, 0, false);
  shape.lineTo(ox, oz - cr);
  shape.absarc(ox - cr, oz - cr, cr, 0, Math.PI / 2, false);
  shape.lineTo(-ox + cr, oz);
  shape.absarc(-ox + cr, oz - cr, cr, Math.PI / 2, Math.PI, false);
  shape.lineTo(-ox, -oz + cr);
  shape.absarc(-ox + cr, -oz + cr, cr, Math.PI, 1.5 * Math.PI, false);
  shape.holes.push(new THREE.Path(railInnerOutline().map((p) => new THREE.Vector2(p.x, -p.y))));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: RAIL_DEPTH - 2 * BEVEL, bevelEnabled: true, bevelThickness: BEVEL, bevelSize: BEVEL, bevelOffset: -BEVEL,
    bevelSegments: 3, curveSegments: 10,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(0, RAIL_TOP_H - (RAIL_DEPTH - BEVEL), 0);
  // The end rails run across the table: turn their grain, mitred at 45 degrees from the corners.
  worldUV(g, (x, z) => Math.abs(x) - HL > Math.abs(z) - HW);
  return g;
}

function legGeometry(height: number): THREE.BufferGeometry {
  // Turned leg, [radius, fraction of the height from the top].
  const turned: [number, number][] = [
    [0.0, 0], [0.088, 0], [0.088, 0.13], [0.07, 0.16], [0.062, 0.19], [0.085, 0.27], [0.098, 0.36], [0.088, 0.47],
    [0.066, 0.62], [0.052, 0.78], [0.05, 0.86], [0.062, 0.89], [0.066, 0.93], [0.056, 0.96], [0.06, 1], [0.0, 1],
  ];
  const g = new THREE.LatheGeometry(turned.map(([r, f]) => new THREE.Vector2(r, -f * height)), 28);
  // Grain runs down the leg.
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) * height, uv.getX(i) * 0.44);
  return g;
}

export function buildTable(mat: Materials): THREE.Group {
  const table = new THREE.Group();
  table.name = 'table';
  const add = (g: THREE.BufferGeometry, material: THREE.Material, cast: boolean, receive: boolean): THREE.Mesh => {
    const mesh = new THREE.Mesh(g, material);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    table.add(mesh);
    return mesh;
  };

  add(bedGeometry(), mat.bed, false, true);
  const cushions = add(mergeGeometries(CUSHIONS.map(cushionGeometry)), mat.cushion, true, true);
  // The end caps of the cushions face either way.
  (cushions.material as THREE.Material).side = THREE.DoubleSide;
  add(railGeometry(), mat.rail, true, true);

  const pads: THREE.BufferGeometry[] = [];
  const walls: THREE.BufferGeometry[] = [];
  const plates: THREE.BufferGeometry[] = [];
  for (const p of POCKETS) {
    const axis = Math.atan2(p.ux, p.uz);
    const rBack = p.rWall + LEATHER_LIP;
    const rCut = cutRadius(p.rWall);
    const span = (100 * Math.PI) / 180;
    // Padded leather overhanging the opening; its lower inner edge is the one the physics uses.
    pads.push(sweepSector([
      [rCut, 0.034], [p.rWall + 0.004, LEATHER_H], [p.rWall, LEATHER_H + 0.0035], [p.rWall, LEATHER_H + 0.009],
      [p.rWall + 0.004, LEATHER_H + 0.013], [rCut - 0.004, LEATHER_H + 0.013], [rCut, LEATHER_H + 0.009],
    ], axis - span, axis + span, 40, true).translate(p.cx, 0, p.cz));
    // Leather wall underneath it and the cup below the slate.
    const back = new THREE.CylinderGeometry(rBack, rBack, LEATHER_H + 0.004, 32, 1, true, axis - 1.66, 3.32);
    walls.push(back.translate(p.cx, (LEATHER_H + 0.004) / 2 - 0.002, p.cz));
    const cup = new THREE.CylinderGeometry(p.rHole, p.rHole, POCKET_DEPTH, 40, 1, true);
    walls.push(cup.translate(p.cx, -POCKET_DEPTH / 2, p.cz));
    walls.push(new THREE.CircleGeometry(p.rHole, 40).rotateX(-Math.PI / 2).translate(p.cx, -POCKET_DEPTH, p.cz));
    // Brass plate let into the rail round the leather.
    plates.push(sweepSector([
      [rCut - 0.001, RAIL_TOP_H - 0.003], [rCut + BRASS_W, RAIL_TOP_H - 0.003], [rCut + BRASS_W, RAIL_TOP_H + 0.0022],
      [rCut + BRASS_W - 0.002, RAIL_TOP_H + 0.003], [rCut + 0.001, RAIL_TOP_H + 0.003], [rCut - 0.001, RAIL_TOP_H + 0.0022],
    ], axis - span, axis + span, 48, false).translate(p.cx, 0, p.cz));
  }
  add(mergeGeometries(pads), mat.leather, true, true);
  add(mergeGeometries(walls), mat.pocket, false, true);
  // Maker's plate on the baulk rail.
  plates.push(
    new THREE.BoxGeometry(0.026, 0.002, 0.095).translate(-(HL + CUSHION_W + 0.062), RAIL_TOP_H + 0.001, 0).toNonIndexed(),
  );
  add(mergeGeometries(plates), mat.brass, true, true);

  // Frieze under the rails and eight turned legs.
  const friezeTop = RAIL_TOP_H - RAIL_DEPTH;
  const frieze = new RoundedBoxGeometry(2 * (HL + TABLE_OUT - 0.022), FRIEZE_H, 2 * (HW + TABLE_OUT - 0.022), 3, 0.01);
  frieze.translate(0, friezeTop - FRIEZE_H / 2, 0);
  worldUV(frieze, (x, z) => Math.abs(x) - HL > Math.abs(z) - HW);
  add(frieze, mat.body, true, true);
  const legTop = friezeTop - FRIEZE_H;
  const leg = legGeometry(legTop + BED_HEIGHT);
  const legs: THREE.BufferGeometry[] = [];
  for (const x of [-(HL + 0.02), -0.62, 0.62, HL + 0.02]) {
    for (const z of [-(HW + 0.02), HW + 0.02]) legs.push(leg.clone().translate(x, legTop, z));
  }
  add(mergeGeometries(legs), mat.body, true, true);
  return table;
}
