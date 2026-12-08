// The JOY Gold Leg (乔氏金腿 Q8) billiard table, built from the same geometry the physics uses
// (shared/table.ts): slate bed with pocket falls cut out, cloth-covered cushions swept along their
// nose lines, piano-black clearcoated rails, sculpted copper-gold pocket castings, black pebbled
// leather rims, obsidian apron with double gold trim moldings, JOY 乔氏 plaques, heavy steel
// underframe, and faceted champagne-gold alloy legs with precision leveling feet.
// Units are metres; the bed is the plane y = 0.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { CHALK_CUBE_SIZE } from '../../shared/constants.ts';
import { getTableGeometry } from '../../shared/table.ts';
import type { Cushion, JawEnd, Pocket, TableGeo } from '../../shared/table.ts';
import { TABLE_SPECS } from '../../shared/variants.ts';
import type { TableSpec } from '../../shared/variants.ts';
import { box, sweepSector, worldUV } from './geo.ts';
import type { Materials } from './materials.ts';
import { contactShadowTexture, tableShadowTexture } from './textures.ts';

/** Width of the leather pad round a pocket, beyond the wall underneath it. */
const PLATE_MARGIN = 0.016;
const CASTING_W = 0.032;
const RAIL_DEPTH = 0.085;
const BEVEL = 0.005;
const FRIEZE_H = 0.19;
const POCKET_DEPTH = 0.15;

type Profile = readonly (readonly [number, number])[];

interface PathPoint {
  x: number;
  z: number;
  /** Unit normal towards the balls. */
  nx: number;
  nz: number;
}

function normalizeForMerge(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  if (out !== g) g.dispose();
  if (!out.getAttribute('normal')) out.computeVertexNormals();
  if (!out.getAttribute('uv')) worldUV(out);
  return out;
}

function mergeAndDispose(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepared = geos.map(normalizeForMerge);
  const merged = mergeGeometries(prepared);
  for (const g of prepared) g.dispose();
  return merged;
}

function cushionProfile(spec: TableSpec): Profile {
  const h = spec.noseH;
  return [
    [0.02, 0.0],
    [0.012, h * 0.354],
    [0.0045, h * 0.707],
    [0.0008, h * 0.912],
    [0.0, h],
    [0.0012, h + 0.0022],
    [0.006, h + 0.0034],
    [spec.cushionW + 0.004, spec.railTopH - 0.0006],
  ];
}

function bedGeometry(spec: TableSpec, geo: TableGeo): THREE.BufferGeometry {
  const bedOut = Math.max(spec.tableOut - 0.018, spec.middle.holeR + geo.middleK + 0.005);
  const shape = roundedRectShape(spec.hl + bedOut, spec.hw + bedOut, 0.065);
  for (const p of geo.pockets) {
    const hole = new THREE.Path();
    hole.absarc(p.cx, -p.cz, p.rHole, 0, 2 * Math.PI, false);
    shape.holes.push(hole);
  }
  const g = new THREE.ShapeGeometry(shape, 48);
  g.rotateX(-Math.PI / 2);
  worldUV(g);
  return g;
}

/** One strip of cushion along a path, plus an end cap where the cushion stops at the pocket leather. */
function cushionStrip(
  path: PathPoint[],
  profile: Profile,
  maxU: number,
  capStart: boolean,
  capEnd: boolean,
): THREE.BufferGeometry {
  const m = profile.length;
  const pos: number[] = [];
  const idx: number[] = [];
  for (const p of path) {
    for (const [u, y] of profile) {
      const back = Math.min(u, maxU);
      pos.push(p.x - p.nx * back, y, p.z - p.nz * back);
    }
  }
  const tx = path[1].x - path[0].x,
    tz = path[1].z - path[0].z;
  const forward = -tz * path[0].nx + tx * path[0].nz > 0;
  for (let i = 0; i < path.length - 1; i++) {
    for (let j = 0; j < m - 1; j++) {
      const a = i * m + j,
        b = (i + 1) * m + j,
        c = (i + 1) * m + j + 1,
        d = i * m + j + 1;
      if (forward) idx.push(a, b, d, b, c, d);
      else idx.push(a, d, b, b, d, c);
    }
  }
  const outline = [...profile.map(([u, y]) => new THREE.Vector2(u, y)), new THREE.Vector2(profile[m - 1][0], 0)];
  const tris = THREE.ShapeUtils.triangulateShape(outline, []);
  for (const [cap, at] of [
    [capStart, 0],
    [capEnd, path.length - 1],
  ] as const) {
    if (!cap) continue;
    const p = path[at];
    const base = pos.length / 3;
    for (const v of outline) pos.push(p.x - p.nx * v.x, v.y, p.z - p.nz * v.x);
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
    const nx = Math.cos(a),
      nz = Math.sin(a);
    out.push({ x: e.cx + e.r * nx, z: e.cz + e.r * nz, nx, nz });
  }
  return out;
}

function cushionGeometry(c: Cushion, profile: Profile): THREE.BufferGeometry {
  const wallOut = (e: JawEnd): PathPoint[] => [
    { x: e.wsx, z: e.wsz, nx: e.dwx, nz: e.dwz },
    { x: e.wex, z: e.wez, nx: e.dwx, nz: e.dwz },
  ];
  const { a, b } = c;
  return mergeAndDispose([
    cushionStrip(wallOut(a).reverse(), profile, Infinity, true, false),
    cushionStrip(jawArc(a, false, 14), profile, a.r - 0.0008, false, false),
    cushionStrip(
      [
        { x: a.lx, z: a.lz, nx: c.nx, nz: c.nz },
        { x: b.lx, z: b.lz, nx: c.nx, nz: c.nz },
      ],
      profile,
      Infinity,
      false,
      false,
    ),
    cushionStrip(jawArc(b, true, 14), profile, b.r - 0.0008, false, false),
    cushionStrip(wallOut(b), profile, Infinity, false, true),
  ]);
}

/** Radius at which the rail is cut away round a pocket: the leather pad fills it. */
const cutRadius = (spec: TableSpec, rWall: number): number => rWall + spec.leatherLip + PLATE_MARGIN;

function roundedRectShape(hx: number, hz: number, cr: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(-hx + cr, -hz);
  shape.lineTo(hx - cr, -hz);
  shape.absarc(hx - cr, -hz + cr, cr, -Math.PI / 2, 0, false);
  shape.lineTo(hx, hz - cr);
  shape.absarc(hx - cr, hz - cr, cr, 0, Math.PI / 2, false);
  shape.lineTo(-hx + cr, hz);
  shape.absarc(-hx + cr, hz - cr, cr, Math.PI / 2, Math.PI, false);
  shape.lineTo(-hx, -hz + cr);
  shape.absarc(-hx + cr, -hz + cr, cr, Math.PI, 1.5 * Math.PI, false);
  return shape;
}

function roundedRectPathCCW(hx: number, hz: number, cr: number): THREE.Path {
  const p = new THREE.Path();
  p.moveTo(-hx + cr, -hz);
  p.lineTo(hx - cr, -hz);
  p.absarc(hx - cr, -hz + cr, cr, -Math.PI / 2, 0, false);
  p.lineTo(hx, hz - cr);
  p.absarc(hx - cr, hz - cr, cr, 0, Math.PI / 2, false);
  p.lineTo(-hx + cr, hz);
  p.absarc(-hx + cr, hz - cr, cr, Math.PI / 2, Math.PI, false);
  p.lineTo(-hx, -hz + cr);
  p.absarc(-hx + cr, -hz + cr, cr, Math.PI, 1.5 * Math.PI, false);
  return p;
}

/** Continuous beveled metallic perimeter trim band wrapping a rounded-rectangle apron or rail. */
function perimeterBandGeometry(
  hx: number,
  hz: number,
  cornerR: number,
  yBottom: number,
  yTop: number,
  protrusion: number,
): THREE.BufferGeometry {
  const inset = 0.003;
  const outer = roundedRectShape(hx + protrusion, hz + protrusion, cornerR + protrusion);
  outer.holes.push(roundedRectPathCCW(hx - inset, hz - inset, Math.max(0.01, cornerR - inset)));
  const h = yTop - yBottom;
  const bevel = Math.min(0.0018, h * 0.22);
  const g = new THREE.ExtrudeGeometry(outer, {
    depth: Math.max(0.002, h - 2 * bevel),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel * 0.85,
    bevelOffset: -bevel * 0.85,
    bevelSegments: 2,
    curveSegments: 10,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(0, yBottom + bevel, 0);
  worldUV(g);
  return g;
}

function railInnerOutline(spec: TableSpec, geo: TableGeo): THREE.Vector2[] {
  const ix = spec.hl + spec.cushionW;
  const iz = spec.hw + spec.cushionW;
  const arcSegs = 16;
  const out: THREE.Vector2[] = [];
  const pushArc = (p: Pocket, x0: number, z0: number, x1: number, z1: number): void => {
    const r = cutRadius(spec, p.rWall);
    const a0 = Math.atan2(z0 - p.cz, x0 - p.cx);
    let a1 = Math.atan2(z1 - p.cz, x1 - p.cx);
    while (a1 <= a0) a1 += 2 * Math.PI;
    for (let k = 0; k <= arcSegs; k++) {
      const a = a0 + ((a1 - a0) * k) / arcSegs;
      out.push(new THREE.Vector2(p.cx + r * Math.cos(a), p.cz + r * Math.sin(a)));
    }
  };
  const corner = (sx: number, sz: number): Pocket =>
    geo.pockets.find((p) => p.corner && Math.sign(p.cx) === sx && Math.sign(p.cz) === sz)!;
  const mid = (sz: number): Pocket => geo.pockets.find((p) => !p.corner && Math.sign(p.cz) === sz)!;

  const cPP = corner(1, 1);
  {
    const r = cutRadius(spec, cPP.rWall);
    const dz = Math.sqrt(r * r - (ix - cPP.cx) ** 2);
    const dx = Math.sqrt(r * r - (iz - cPP.cz) ** 2);
    pushArc(cPP, ix, cPP.cz - dz, cPP.cx - dx, iz);
  }
  const mP = mid(1);
  {
    const r = cutRadius(spec, mP.rWall);
    const dx = Math.sqrt(r * r - (iz - mP.cz) ** 2);
    pushArc(mP, dx, iz, -dx, iz);
  }
  const cNP = corner(-1, 1);
  {
    const r = cutRadius(spec, cNP.rWall);
    const dx = Math.sqrt(r * r - (iz - cNP.cz) ** 2);
    const dz = Math.sqrt(r * r - (-ix - cNP.cx) ** 2);
    pushArc(cNP, cNP.cx + dx, iz, -ix, cNP.cz - dz);
  }
  const cNN = corner(-1, -1);
  {
    const r = cutRadius(spec, cNN.rWall);
    const dz = Math.sqrt(r * r - (-ix - cNN.cx) ** 2);
    const dx = Math.sqrt(r * r - (-iz - cNN.cz) ** 2);
    pushArc(cNN, -ix, cNN.cz + dz, cNN.cx + dx, -iz);
  }
  const mN = mid(-1);
  {
    const r = cutRadius(spec, mN.rWall);
    const dx = Math.sqrt(r * r - (-iz - mN.cz) ** 2);
    pushArc(mN, -dx, -iz, dx, -iz);
  }
  const cPN = corner(1, -1);
  {
    const r = cutRadius(spec, cPN.rWall);
    const dx = Math.sqrt(r * r - (-iz - cPN.cz) ** 2);
    const dz = Math.sqrt(r * r - (ix - cPN.cx) ** 2);
    pushArc(cPN, cPN.cx - dx, -iz, ix, cPN.cz + dz);
  }
  return out;
}

function railGeometry(spec: TableSpec, geo: TableGeo): THREE.BufferGeometry {
  const ox = spec.hl + spec.tableOut;
  const oz = spec.hw + spec.tableOut;
  const shape = roundedRectShape(ox, oz, 0.075);
  shape.holes.push(new THREE.Path(railInnerOutline(spec, geo).map((p) => new THREE.Vector2(p.x, -p.y))));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: RAIL_DEPTH - 2 * BEVEL,
    bevelEnabled: true,
    bevelThickness: BEVEL,
    bevelSize: BEVEL,
    bevelOffset: -BEVEL,
    bevelSegments: 2,
    curveSegments: 10,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(0, spec.railTopH - (RAIL_DEPTH - BEVEL), 0);
  worldUV(g, (x, z) => Math.abs(x) - spec.hl > Math.abs(z) - spec.hw);
  return g;
}

function friezeGeometry(
  spec: TableSpec,
  geo: TableGeo,
  friezeTop: number,
  fx: number,
  fz: number,
): THREE.BufferGeometry {
  const shape = roundedRectShape(fx, fz, 0.05);
  for (const p of geo.pockets) {
    const hole = new THREE.Path();
    hole.absarc(p.cx, -p.cz, p.rHole + 0.002, 0, 2 * Math.PI, true);
    shape.holes.push(hole);
  }
  const bevelT = 0.005;
  const bevelS = 0.004;
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: FRIEZE_H - 2 * bevelT,
    bevelEnabled: true,
    bevelThickness: bevelT,
    bevelSize: bevelS,
    bevelOffset: -bevelS,
    bevelSegments: 2,
    curveSegments: 10,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(0, friezeTop - (FRIEZE_H - bevelT), 0);
  worldUV(g, (x, z) => Math.abs(x) - spec.hl > Math.abs(z) - spec.hw);
  return g;
}

/**
 * Sculpted JOY Gold Leg (乔氏金腿 Q8) faceted diamond-octagonal metallic column.
 * Flat cardinal faces align with table axes; 45° chamfer bevels catch sharp champagne-gold highlights.
 */
function joyGoldLegGeometry(height: number): THREE.BufferGeometry {
  const footH = 0.048;
  const span = height - footH;
  const profile: readonly (readonly [number, number])[] = [
    [0.0, -height + footH],
    [0.07, -height + footH],
    [0.08, -height + footH + 0.012],
    [0.082, -height + footH + 0.026],
    [0.074, -height + footH + 0.042],
    [0.08, -height + footH + span * 0.22],
    [0.094, -height + footH + span * 0.44],
    [0.109, -height + footH + span * 0.65],
    [0.116, -height + footH + span * 0.74],
    [0.104, -height + footH + span * 0.79],
    [0.104, -height + footH + span * 0.835],
    [0.115, -height + footH + span * 0.87],
    [0.126, -height + footH + span * 0.945],
    [0.128, 0.008],
    [0.0, 0.008],
  ];
  const indexed = new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    8,
  );
  indexed.rotateY(Math.PI / 8);
  const g = indexed.toNonIndexed();
  indexed.dispose();
  g.computeVertexNormals();
  worldUV(g);
  return g;
}

/** Recessed black racing accent blades & upper waist band contrasting against each gold leg. */
function joyLegAccentGeometry(height: number): THREE.BufferGeometry {
  const footH = 0.048;
  const span = height - footH;
  const parts: THREE.BufferGeometry[] = [];

  // Horizontal matte-black recessed waist collar tucked in the upper groove of the gold leg
  const collarY0 = -height + footH + span * 0.793;
  const collarY1 = -height + footH + span * 0.832;
  const collar = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.106, collarY0),
      new THREE.Vector2(0.109, collarY0 + 0.004),
      new THREE.Vector2(0.109, collarY1 - 0.004),
      new THREE.Vector2(0.106, collarY1),
    ],
    8,
  );
  collar.rotateY(Math.PI / 8);
  const collarFlat = collar.toNonIndexed();
  collar.dispose();
  collarFlat.computeVertexNormals();
  worldUV(collarFlat);
  parts.push(collarFlat);

  // 4 sleek flush vertical black racing accent inlays hugging the cardinal flat faces of the faceted leg
  const yBot = -height + footH + span * 0.2;
  const yTop = -height + footH + span * 0.66;
  const rBot = 0.081 * Math.cos(Math.PI / 8) + 0.0012;
  const rTop = 0.109 * Math.cos(Math.PI / 8) + 0.0012;
  const midY = (yBot + yTop) * 0.5;
  const bladeH = Math.hypot(yTop - yBot, rTop - rBot);
  const tilt = Math.atan2(rTop - rBot, yTop - yBot);
  const midR = (rBot + rTop) * 0.5;

  for (let side = 0; side < 4; side++) {
    const angle = (side * Math.PI) / 2;
    const blade = new THREE.BoxGeometry(0.015, bladeH, 0.004);
    blade.rotateX(-tilt);
    blade.translate(0, midY, midR);
    blade.rotateY(angle);
    worldUV(blade);
    parts.push(blade);
  }
  return mergeAndDispose(parts);
}

/** Heavy black anodized leveling base plinth + rubber pad beneath each gold leg. */
function joyLegFootDarkGeometry(height: number): THREE.BufferGeometry {
  const profile: readonly (readonly [number, number])[] = [
    [0.0, -height],
    [0.084, -height],
    [0.086, -height + 0.012],
    [0.082, -height + 0.022],
    [0.068, -height + 0.024],
    [0.068, -height + 0.05],
    [0.0, -height + 0.05],
  ];
  const g = new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    24,
  );
  worldUV(g);
  return g;
}

/** Machined champagne-gold precision leveling collar ring above the black foot plinth. */
function joyLegLevelRingGeometry(height: number): THREE.BufferGeometry {
  const profile: readonly (readonly [number, number])[] = [
    [0.07, -height + 0.023],
    [0.081, -height + 0.024],
    [0.082, -height + 0.032],
    [0.08, -height + 0.038],
    [0.07, -height + 0.039],
  ];
  const g = new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    24,
  );
  worldUV(g);
  return g;
}

function legPositionsX(spec: TableSpec): readonly number[] {
  if (spec.legCount === 8) return [-(spec.hl + 0.01), -0.62, 0.62, spec.hl + 0.01];
  if (spec.legCount === 6) return [-(spec.hl - 0.03), 0, spec.hl - 0.03];
  return [-(spec.hl - 0.16), spec.hl - 0.16];
}

function railSightsGeometry(spec: TableSpec): THREE.BufferGeometry {
  const y = spec.railTopH + 0.0006;
  const longZ = spec.hw + spec.cushionW + spec.railW * 0.5;
  const endX = spec.hl + spec.cushionW + spec.railW * 0.5;
  const longBase = new THREE.CylinderGeometry(1, 1, 0.0012, 4).scale(0.0095, 1, 0.0052);
  const endBase = new THREE.CylinderGeometry(1, 1, 0.0012, 4).scale(0.0052, 1, 0.0095);
  const sights: THREE.BufferGeometry[] = [];

  for (const sz of [-1, 1]) {
    for (const f of [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75]) {
      sights.push(longBase.clone().translate(f * spec.hl, y, sz * longZ));
    }
  }
  for (const sx of [-1, 1]) {
    for (const f of [-0.5, 0, 0.5]) {
      sights.push(endBase.clone().translate(sx * endX, y, f * spec.hw));
    }
  }

  longBase.dispose();
  endBase.dispose();
  return mergeAndDispose(sights);
}

/** Builds a flush beveled gold-framed JOY 乔氏 nameplate on a vertical apron face or top rail. */
function addBadgePlaque(
  frames: THREE.BufferGeometry[],
  badges: THREE.BufferGeometry[],
  w: number,
  h: number,
  pos: readonly [number, number, number],
  rotX: number,
  rotY: number,
  rotZ: number,
  rim = 0.014,
): void {
  const frameDepth = 0.005;
  const frame = new THREE.BoxGeometry(w + rim, h + rim * 0.9, frameDepth);
  worldUV(frame);
  const face = new THREE.PlaneGeometry(w, h);
  face.translate(0, 0, frameDepth * 0.5 + 0.0006);

  const m = new THREE.Matrix4()
    .makeTranslation(pos[0], pos[1], pos[2])
    .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rotX, rotY, rotZ, 'YXZ')));
  frame.applyMatrix4(m);
  face.applyMatrix4(m);
  frames.push(frame);
  badges.push(face);
}

const CHALK_CUBE_HALF = CHALK_CUBE_SIZE * 0.5;
const CHALK_CUP_RADIUS = 0.0086;
const CHALK_CUP_DEPTH = 0.0044;

function computeChalkWrapperColor(hexColor: number): THREE.Color {
  return new THREE.Color(hexColor).multiplyScalar(0.55).lerp(new THREE.Color(0x181c24), 0.25);
}

function chalkWrapperTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const n = 128;
  const c = document.createElement('canvas');
  c.width = n;
  c.height = n;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#d6dae0';
  ctx.fillRect(0, 0, n, n);

  ctx.fillStyle = '#f4f0e4';
  ctx.fillRect(0, 0, n, 14);
  ctx.fillRect(0, n - 12, n, 12);

  ctx.strokeStyle = 'rgba(255, 252, 240, 0.85)';
  ctx.lineWidth = 3;
  ctx.strokeRect(10, 22, n - 20, n - 42);

  ctx.fillStyle = 'rgba(255, 250, 236, 0.85)';
  ctx.beginPath();
  ctx.moveTo(n * 0.5, 42);
  ctx.lineTo(n * 0.5 + 18, n * 0.5);
  ctx.lineTo(n * 0.5, n - 42);
  ctx.lineTo(n * 0.5 - 18, n * 0.5);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#8b929e';
  ctx.beginPath();
  ctx.arc(n * 0.5, n * 0.5, 6.5, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** 0.023m chalk cube with wrapped paper sides (group 0) and concave hollowed chalk top (group 1). */
function railChalkCubeGeometry(): THREE.BufferGeometry {
  const h = CHALK_CUBE_HALF;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];

  const pushTri = (
    p0: readonly [number, number, number],
    p1: readonly [number, number, number],
    p2: readonly [number, number, number],
    n0: readonly [number, number, number],
    n1: readonly [number, number, number],
    n2: readonly [number, number, number],
    uv0: readonly [number, number],
    uv1: readonly [number, number],
    uv2: readonly [number, number],
  ): void => {
    pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
    nor.push(n0[0], n0[1], n0[2], n1[0], n1[1], n1[2], n2[0], n2[1], n2[2]);
    uv.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1]);
  };

  const pushQuad = (
    bl: readonly [number, number, number],
    br: readonly [number, number, number],
    tr: readonly [number, number, number],
    tl: readonly [number, number, number],
    n: readonly [number, number, number],
  ): void => {
    pushTri(bl, br, tr, n, n, n, [0, 0], [1, 0], [1, 1]);
    pushTri(bl, tr, tl, n, n, n, [0, 0], [1, 1], [0, 1]);
  };

  pushQuad([-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h], [0, 0, 1]);
  pushQuad([h, -h, -h], [-h, -h, -h], [-h, h, -h], [h, h, -h], [0, 0, -1]);
  pushQuad([h, -h, h], [h, -h, -h], [h, h, -h], [h, h, h], [1, 0, 0]);
  pushQuad([-h, -h, -h], [-h, -h, h], [-h, h, h], [-h, h, -h], [-1, 0, 0]);
  pushQuad([-h, -h, -h], [h, -h, -h], [h, -h, h], [-h, -h, h], [0, -1, 0]);
  const wrapperVerts = pos.length / 3;

  const segs = 14;
  const cupR2 = CHALK_CUP_RADIUS * CHALK_CUP_RADIUS;
  const sampleTop = (
    x: number,
    z: number,
  ): {
    p: readonly [number, number, number];
    n: readonly [number, number, number];
    t: readonly [number, number];
  } => {
    const r2 = x * x + z * z;
    let y = h;
    let nx = 0;
    let ny = 1;
    let nz = 0;
    if (r2 < cupR2) {
      const s = 1 - r2 / cupR2;
      y = h - CHALK_CUP_DEPTH * s * s;
      const k = (4 * CHALK_CUP_DEPTH * s) / cupR2;
      const dydx = k * x;
      const dydz = k * z;
      const inv = 1 / Math.hypot(dydx, 1, dydz);
      nx = -dydx * inv;
      ny = inv;
      nz = -dydz * inv;
    }
    return {
      p: [x, y, z],
      n: [nx, ny, nz],
      t: [(x + h) / CHALK_CUBE_SIZE, (z + h) / CHALK_CUBE_SIZE],
    };
  };

  for (let iz = 0; iz < segs; iz++) {
    const z0 = -h + (CHALK_CUBE_SIZE * iz) / segs;
    const z1 = -h + (CHALK_CUBE_SIZE * (iz + 1)) / segs;
    for (let ix = 0; ix < segs; ix++) {
      const x0 = -h + (CHALK_CUBE_SIZE * ix) / segs;
      const x1 = -h + (CHALK_CUBE_SIZE * (ix + 1)) / segs;
      const v00 = sampleTop(x0, z0);
      const v10 = sampleTop(x1, z0);
      const v01 = sampleTop(x0, z1);
      const v11 = sampleTop(x1, z1);
      pushTri(v00.p, v01.p, v10.p, v00.n, v01.n, v10.n, v00.t, v01.t, v10.t);
      pushTri(v10.p, v01.p, v11.p, v10.n, v01.n, v11.n, v10.t, v01.t, v11.t);
    }
  }
  const topVerts = pos.length / 3 - wrapperVerts;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.addGroup(0, wrapperVerts, 0);
  geo.addGroup(wrapperVerts, topVerts, 1);
  return geo;
}

function buildRailChalkCube(spec: TableSpec, chalkColor: number): THREE.Mesh {
  const wrapperMat = new THREE.MeshStandardMaterial({
    color: computeChalkWrapperColor(chalkColor),
    map: chalkWrapperTexture(),
    roughness: 0.78,
    metalness: 0.02,
  });
  const chalkMat = new THREE.MeshStandardMaterial({
    color: chalkColor,
    roughness: 0.96,
    metalness: 0,
  });

  const cube = new THREE.Mesh(railChalkCubeGeometry(), [wrapperMat, chalkMat]);
  cube.name = 'railChalkCube';
  cube.userData.role = 'railChalk';
  cube.userData.ownedMaterial = true;
  cube.userData.wrapperMaterial = wrapperMat;
  cube.userData.chalkMaterial = chalkMat;
  cube.position.set(-spec.hl - spec.cushionW - spec.railW * 0.48, spec.railTopH + CHALK_CUBE_HALF, spec.hw * 0.62);
  cube.rotation.y = 0.28;
  cube.castShadow = false;
  cube.receiveShadow = true;
  return cube;
}

export function setTableChalkColor(table: THREE.Group, hexColor: number): void {
  const cube = table.getObjectByName('railChalkCube');
  if (!(cube instanceof THREE.Mesh)) return;
  const chalkMat = cube.userData.chalkMaterial as THREE.MeshStandardMaterial | undefined;
  const wrapperMat = cube.userData.wrapperMaterial as THREE.MeshStandardMaterial | undefined;
  if (chalkMat) {
    chalkMat.color.setHex(hexColor);
  }
  if (wrapperMat) {
    wrapperMat.color.copy(computeChalkWrapperColor(hexColor));
  }
}

export function buildTable(
  mat: Materials,
  spec: TableSpec = TABLE_SPECS.snooker12,
  chalkColor = 0x2f6fb8,
): THREE.Group {
  const geo = getTableGeometry(spec);
  const profile = cushionProfile(spec);
  const table = new THREE.Group();
  table.name = 'table';
  const add = (g: THREE.BufferGeometry, key: keyof Materials, cast: boolean, receive: boolean): THREE.Mesh => {
    const mesh = new THREE.Mesh(g, mat[key]);
    mesh.userData.matKey = key;
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    table.add(mesh);
    return mesh;
  };
  const addCustom = (g: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh => {
    const mesh = new THREE.Mesh(g, material);
    mesh.userData.ownedMaterial = true;
    table.add(mesh);
    return mesh;
  };

  add(bedGeometry(spec, geo), 'bed', false, true);
  add(mergeAndDispose(geo.cushions.map((c) => cushionGeometry(c, profile))), 'cushion', true, true);
  add(railGeometry(spec, geo), 'rail', true, true);

  const pads: THREE.BufferGeometry[] = [];
  const walls: THREE.BufferGeometry[] = [];
  const plates: THREE.BufferGeometry[] = [];
  for (const p of geo.pockets) {
    const axis = Math.atan2(p.ux, p.uz);
    const rBack = p.rWall + spec.leatherLip;
    const rCut = cutRadius(spec, p.rWall);
    const span = (103 * Math.PI) / 180;
    pads.push(
      sweepSector(
        [
          [rCut, 0.034],
          [p.rWall + 0.004, spec.leatherH],
          [p.rWall, spec.leatherH + 0.0035],
          [p.rWall, spec.leatherH + 0.009],
          [p.rWall + 0.004, spec.leatherH + 0.013],
          [rCut - 0.004, spec.leatherH + 0.013],
          [rCut, spec.leatherH + 0.009],
        ],
        axis - span,
        axis + span,
        24,
        true,
      ).translate(p.cx, 0, p.cz),
    );
    const back = new THREE.CylinderGeometry(rBack, rBack, spec.leatherH + 0.004, 32, 1, true, axis - 1.66, 3.32);
    walls.push(back.translate(p.cx, (spec.leatherH + 0.004) / 2 - 0.002, p.cz));
    const cup = new THREE.CylinderGeometry(p.rHole, p.rHole, POCKET_DEPTH, 40, 1, true);
    walls.push(cup.translate(p.cx, -POCKET_DEPTH / 2, p.cz));
    walls.push(new THREE.CircleGeometry(p.rHole, 40).rotateX(-Math.PI / 2).translate(p.cx, -POCKET_DEPTH, p.cz));
    // Sculpted flush JOY copper-gold pocket castings (响铜压模金口包角)
    plates.push(
      sweepSector(
        [
          [rCut - 0.002, spec.railTopH - 0.004],
          [rCut + CASTING_W, spec.railTopH - 0.004],
          [rCut + CASTING_W + 0.002, spec.railTopH + 0.0014],
          [rCut + CASTING_W - 0.003, spec.railTopH + 0.0038],
          [rCut + CASTING_W * 0.35, spec.railTopH + 0.0042],
          [rCut + 0.001, spec.railTopH + 0.0032],
          [rCut - 0.002, spec.railTopH + 0.0018],
        ],
        axis - span,
        axis + span,
        24,
        false,
      ).translate(p.cx, 0, p.cz),
    );
  }

  const ox = spec.hl + spec.tableOut;
  const oz = spec.hw + spec.tableOut;
  const friezeTop = spec.railTopH - RAIL_DEPTH;
  const fx = ox - 0.016;
  const fz = oz - 0.016;
  const legTop = friezeTop - FRIEZE_H;

  const bodyParts: THREE.BufferGeometry[] = [friezeGeometry(spec, geo, friezeTop, fx, fz)];
  const goldParts: THREE.BufferGeometry[] = [];
  const darkMetalParts: THREE.BufferGeometry[] = [];
  const badgeFaces: THREE.BufferGeometry[] = [];

  // Continuous metallic gold trim bands: rail skirt pinstripe + double apron waist moldings
  goldParts.push(
    perimeterBandGeometry(ox, oz, 0.075, friezeTop + 0.01, friezeTop + 0.021, 0.0026),
    perimeterBandGeometry(fx, fz, 0.05, friezeTop - 0.025, friezeTop - 0.012, 0.0042),
    perimeterBandGeometry(fx, fz, 0.05, legTop + 0.008, legTop + 0.032, 0.0052),
  );

  // Sculpted gold corner armor shrouds linking the black apron seamlessly to the corner gold legs
  const cornerArcSpan = (48 * Math.PI) / 180;
  const cornerProfile: readonly (readonly [number, number])[] = [
    [0.048, legTop + 0.006],
    [0.056, legTop + 0.006],
    [0.058, legTop + 0.02],
    [0.057, friezeTop - 0.016],
    [0.054, friezeTop - 0.008],
    [0.048, friezeTop - 0.008],
  ];
  for (const [sx, sz] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ] as const) {
    const cx = sx * (fx - 0.05);
    const cz = sz * (fz - 0.05);
    const phiMid = Math.atan2(sx, sz);
    goldParts.push(
      sweepSector(cornerProfile, phiMid - cornerArcSpan, phiMid + cornerArcSpan, 10, false).translate(cx, 0, cz),
    );
  }

  // JOY 乔氏 metallic gold brand plaques on both long aprons, both end aprons, and the head rail
  const badgeMidY = friezeTop - FRIEZE_H * 0.48;
  addBadgePlaque(goldParts, badgeFaces, 0.36, 0.086, [0, badgeMidY, fz + 0.003], 0, 0, 0);
  addBadgePlaque(goldParts, badgeFaces, 0.36, 0.086, [0, badgeMidY, -(fz + 0.003)], 0, Math.PI, 0);
  addBadgePlaque(goldParts, badgeFaces, 0.3, 0.074, [fx + 0.003, badgeMidY, 0], 0, Math.PI / 2, 0);
  addBadgePlaque(goldParts, badgeFaces, 0.3, 0.074, [-(fx + 0.003), badgeMidY, 0], 0, -Math.PI / 2, 0);
  addBadgePlaque(
    goldParts,
    badgeFaces,
    0.114,
    0.028,
    [-(spec.hl + spec.cushionW + spec.railW * 0.5), spec.railTopH - 0.0012, 0],
    -Math.PI / 2,
    -Math.PI / 2,
    0,
    0.007,
  );

  walls.push(
    new THREE.PlaneGeometry(2 * (fx - 0.026), 2 * (fz - 0.008)).rotateX(Math.PI / 2).translate(0, legTop + 0.006, 0),
  );

  // Heavy-duty steel underframe cross-beams & longitudinal girders beneath the 45mm slate bed
  const legXs = legPositionsX(spec);
  const legZ = spec.hw + 0.03;
  const beamY = legTop - 0.028;
  for (const x of legXs) {
    darkMetalParts.push(box(0.065, 0.058, 2 * legZ, x, beamY, 0));
  }
  const girderSpan = legXs[legXs.length - 1] - legXs[0];
  for (const sz of [-1, 1]) {
    darkMetalParts.push(box(girderSpan, 0.052, 0.055, 0, beamY, sz * (legZ * 0.58)));
  }

  // Iconic sculpted JOY Gold Legs + black racing inlays + heavy black-and-gold precision leveling feet
  const legHeight = legTop + spec.bedHeight;
  const goldLeg = joyGoldLegGeometry(legHeight);
  const legAccent = joyLegAccentGeometry(legHeight);
  const footDark = joyLegFootDarkGeometry(legHeight);
  const footGold = joyLegLevelRingGeometry(legHeight);
  const legShadows: THREE.BufferGeometry[] = [];
  for (const x of legXs) {
    for (const z of [-legZ, legZ]) {
      goldParts.push(goldLeg.clone().translate(x, legTop, z));
      goldParts.push(footGold.clone().translate(x, legTop, z));
      bodyParts.push(legAccent.clone().translate(x, legTop, z));
      darkMetalParts.push(footDark.clone().translate(x, legTop, z));
      legShadows.push(
        new THREE.PlaneGeometry(0.42, 0.42).rotateX(-Math.PI / 2).translate(x, -spec.bedHeight + 0.003, z),
      );
    }
  }
  goldLeg.dispose();
  legAccent.dispose();
  footDark.dispose();
  footGold.dispose();

  if (spec.sights) {
    goldParts.push(railSightsGeometry(spec));
  }

  const bodyMesh = add(mergeAndDispose(bodyParts), 'body', true, true);
  bodyMesh.userData.underTableShadow = true;
  const goldMesh = add(mergeAndDispose(goldParts), 'joyGold', true, true);
  goldMesh.userData.underTableShadow = true;
  add(mergeAndDispose(badgeFaces), 'joyBadge', false, true);
  const darkMetalMesh = add(mergeAndDispose(darkMetalParts), 'darkMetal', true, true);
  darkMetalMesh.userData.underTableShadow = true;
  add(mergeAndDispose(pads), 'leather', true, true);
  add(mergeAndDispose(walls), 'pocket', false, true);
  add(mergeAndDispose(plates), 'brass', true, true);

  const floorAO = new THREE.PlaneGeometry(2 * (spec.hl + spec.tableOut + 0.48), 2 * (spec.hw + spec.tableOut + 0.48))
    .rotateX(-Math.PI / 2)
    .translate(0, -spec.bedHeight + 0.002, 0);
  addCustom(
    floorAO,
    new THREE.MeshBasicMaterial({
      map: tableShadowTexture(spec),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  addCustom(
    mergeAndDispose(legShadows),
    new THREE.MeshBasicMaterial({
      map: contactShadowTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );

  table.add(buildRailChalkCube(spec, chalkColor));

  return table;
}

export function disposeTable(group: THREE.Group): void {
  const textures = new Set<THREE.Texture>();
  const ownedMaterials = new Set<THREE.Material>();
  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.geometry.dispose();
    if (obj.userData.ownedMaterial && !obj.userData.matKey) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof THREE.Material) {
          ownedMaterials.add(m);
          const rec = m as unknown as Record<string, unknown>;
          for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
            const tex = rec[key];
            if (tex instanceof THREE.Texture) textures.add(tex);
          }
        }
      }
    }
  });
  for (const m of ownedMaterials) m.dispose();
  for (const tex of textures) tex.dispose();
}
