// Geometry helpers shared by the table and the room.

import * as THREE from 'three';

/** UVs in metres taken from the dominant axis of each vertex normal; `swap` turns the grain by 90 degrees. */
export function worldUV(g: THREE.BufferGeometry, swap: (x: number, z: number) => boolean = () => false): void {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i);
    const ax = Math.abs(nor.getX(i)),
      ay = Math.abs(nor.getY(i)),
      az = Math.abs(nor.getZ(i));
    const turned = swap(x, z);
    if (ay >= ax && ay >= az) {
      uv[i * 2] = turned ? z : x;
      uv[i * 2 + 1] = turned ? x : z;
    } else {
      uv[i * 2] = ax > az ? z : x;
      uv[i * 2 + 1] = y;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/**
 * Sweeps a closed profile of [radius, height] points round the vertical axis from phi0 to phi1 (measured
 * from +z towards +x) and caps both ends.
 */
export function sweepSector(
  profile: readonly (readonly [number, number])[],
  phi0: number,
  phi1: number,
  segments: number,
  smooth: boolean,
): THREE.BufferGeometry {
  const m = profile.length;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let area2 = 0;
  for (let j = 0; j < m; j++) {
    const [r0, y0] = profile[j];
    const [r1, y1] = profile[(j + 1) % m];
    area2 += r0 * y1 - r1 * y0;
  }
  const girth: number[] = [0];
  for (let j = 1; j <= m; j++) {
    const [r0, y0] = profile[j - 1];
    const [r1, y1] = profile[j % m];
    girth.push(girth[j - 1] + Math.hypot(r1 - r0, y1 - y0));
  }
  const rMean = profile.reduce((s, p) => s + p[0], 0) / m;
  for (let i = 0; i <= segments; i++) {
    const phi = phi0 + ((phi1 - phi0) * i) / segments;
    const s = Math.sin(phi),
      c = Math.cos(phi);
    // The seam of the profile is duplicated so that the texture does not wrap backwards across it.
    for (let j = 0; j <= m; j++) {
      const [rho, y] = profile[j % m];
      pos.push(rho * s, y, rho * c);
      uv.push((phi * rMean) / 0.25, girth[j] / 0.25);
    }
  }
  // In (rho*sin(phi), y, rho*cos(phi)), (e_rho x e_y) = -e_phi, so a CCW profile swept in +phi winds
  // inward under (a, b, d). Flip whenever signed 2D area and sweep direction share a sign.
  const flipSide = area2 * (phi1 - phi0) > 0;
  const ring = m + 1;
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < m; j++) {
      const a = i * ring + j,
        b = a + 1,
        d = a + ring,
        c = d + 1;
      if (flipSide) idx.push(a, d, b, b, d, c);
      else idx.push(a, b, d, b, c, d);
    }
  }
  if (Math.abs(phi1 - phi0) < 2 * Math.PI - 1e-6) {
    // ShapeUtils.triangulateShape always returns CCW triangles in (rho, y), which map to normal -e_phi.
    const tris = THREE.ShapeUtils.triangulateShape(
      profile.map(([r, y]) => new THREE.Vector2(r, y)),
      [],
    );
    const caps: readonly (readonly [number, boolean])[] = [
      [phi0, phi1 < phi0],
      [phi1, phi1 > phi0],
    ];
    for (const [phi, flipCap] of caps) {
      const base = pos.length / 3;
      const s = Math.sin(phi),
        c = Math.cos(phi);
      for (const [rho, y] of profile) {
        pos.push(rho * s, y, rho * c);
        uv.push(rho / 0.25, y / 0.25);
      }
      for (const t of tris) {
        if (flipCap) idx.push(base + t[0], base + t[2], base + t[1]);
        else idx.push(base + t[0], base + t[1], base + t[2]);
      }
    }
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  if (!smooth) g = g.toNonIndexed();
  g.computeVertexNormals();
  return g;
}

/** An axis-aligned box with its texture laid out in metres. */
export function box(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  worldUV(g);
  return g;
}
