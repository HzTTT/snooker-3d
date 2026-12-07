import * as THREE from 'three';

import {
  MAX_SMOKE_OPTICAL_DEPTH,
  getCigaretteBrand,
  resolveEffectiveCigaretteSpec,
} from '../../shared/cigarettes.ts';
import type { CigaretteBrandId } from '../../shared/cigarettes.ts';
import { FLOOR_Y } from '../../shared/constants.ts';
import type { DisruptionEvent, SmokeAimTarget } from '../../shared/disruption.ts';
import type { SetupMode } from '../../shared/equipment.ts';
import { ARMCHAIR_Z, SIDE_TABLE_XS } from '../game/smartZones.ts';
import type { MaterialTier } from './engine.ts';

const MAX_SMOKE_PARTICLES = 320;
export const MAX_STUBBED_BUTTS = 16;
const SIDE_TABLE_TOP_Y = FLOOR_Y + 0.5775;
const SIDE_TABLE_Z = ARMCHAIR_Z + 0.05;
const BASE_PAPER_LEN = 0.044;
const BASE_CIG_R = 0.00385;

export interface CigarettePropHandles {
  readonly root: THREE.Group;
  readonly filterMesh: THREE.Mesh;
  readonly bandMesh: THREE.Mesh;
  readonly paperMesh: THREE.Mesh;
  readonly charMesh: THREE.Mesh;
  readonly ashMesh: THREE.Mesh;
  readonly emberOuter: THREE.Mesh;
  readonly emberCore: THREE.Mesh;
  readonly emberTip: THREE.Object3D;
  filterMat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;
  bandMat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;
  paperMat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;
  charMat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;
  ashMat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;
  readonly emberOuterMat: THREE.MeshBasicMaterial;
  readonly emberCoreMat: THREE.MeshBasicMaterial;
  readonly geometries: THREE.BufferGeometry[];
  brandId: CigaretteBrandId;
}

function makeCigMat(
  tier: MaterialTier,
  color: number,
  roughness: number,
  metalness: number,
): THREE.MeshStandardMaterial | THREE.MeshLambertMaterial {
  if (tier === 'fast') {
    return new THREE.MeshLambertMaterial({ color });
  }
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

export function buildBrandCigaretteGroup(
  brandId: CigaretteBrandId = 'hongtashan',
  tier: MaterialTier = 'physical',
): CigarettePropHandles {
  const brand = getCigaretteBrand(brandId);
  const root = new THREE.Group();
  root.name = `brand-cigarette-${brand.id}`;

  const geometries: THREE.BufferGeometry[] = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  const filterMat = makeCigMat(tier, brand.filterColor, 0.86, 0.0);
  const bandMat = makeCigMat(tier, brand.bandColor, 0.32, 0.76);
  const paperMat = makeCigMat(tier, brand.paperColor, 0.94, 0.0);
  const charMat = makeCigMat(tier, 0x26201c, 0.96, 0.0);
  const ashMat = makeCigMat(tier, 0x9c9891, 0.98, 0.0);
  const emberOuterMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.4, 0.32, 0.06),
  });
  const emberCoreMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.85, 0.56, 0.12),
  });

  const filterGeo = track(new THREE.CylinderGeometry(BASE_CIG_R, BASE_CIG_R * 0.98, 0.024, 14));
  const filterMesh = new THREE.Mesh(filterGeo, filterMat);
  filterMesh.position.y = -0.008;

  const bandGeo = track(new THREE.CylinderGeometry(BASE_CIG_R * 1.02, BASE_CIG_R * 1.02, 0.002, 14));
  const bandMesh = new THREE.Mesh(bandGeo, bandMat);
  bandMesh.position.y = 0.0048;

  const paperGeo = track(new THREE.CylinderGeometry(BASE_CIG_R * 0.99, BASE_CIG_R, BASE_PAPER_LEN, 14));
  const paperMesh = new THREE.Mesh(paperGeo, paperMat);
  paperMesh.position.y = 0.0058 + BASE_PAPER_LEN * 0.5;

  const charGeo = track(new THREE.CylinderGeometry(BASE_CIG_R * 0.96, BASE_CIG_R * 0.985, 0.0022, 14));
  const charMesh = new THREE.Mesh(charGeo, charMat);

  const ashGeo = track(new THREE.CylinderGeometry(BASE_CIG_R * 0.88, BASE_CIG_R * 0.96, 0.0075, 14));
  const ashMesh = new THREE.Mesh(ashGeo, ashMat);

  const emberOuterGeo = track(new THREE.CylinderGeometry(BASE_CIG_R * 0.42, BASE_CIG_R * 0.86, 0.0042, 14));
  const emberOuter = new THREE.Mesh(emberOuterGeo, emberOuterMat);

  const emberCoreGeo = track(new THREE.SphereGeometry(BASE_CIG_R * 0.54, 10, 8));
  const emberCore = new THREE.Mesh(emberCoreGeo, emberCoreMat);
  emberCore.scale.set(1, 0.72, 1);

  const emberTip = new THREE.Object3D();

  root.add(filterMesh, bandMesh, paperMesh, charMesh, ashMesh, emberOuter, emberCore, emberTip);

  const handles: CigarettePropHandles = {
    root,
    filterMesh,
    bandMesh,
    paperMesh,
    charMesh,
    ashMesh,
    emberOuter,
    emberCore,
    emberTip,
    filterMat,
    bandMat,
    paperMat,
    charMat,
    ashMat,
    emberOuterMat,
    emberCoreMat,
    geometries,
    brandId: brand.id,
  };

  applyCigaretteBrand(handles, brand.id);
  applyCigaretteLength(handles, 1, true, 1);
  return handles;
}

export function applyCigaretteBrand(
  handles: CigarettePropHandles,
  brandId: CigaretteBrandId,
): void {
  const brand = getCigaretteBrand(brandId);
  handles.brandId = brand.id;
  handles.filterMat.color.setHex(brand.filterColor);
  handles.bandMat.color.setHex(brand.bandColor);
  handles.paperMat.color.setHex(brand.paperColor);
  handles.root.scale.set(brand.radiusScale, 1, brand.radiusScale);
}

export function applyCigaretteLength(
  handles: CigarettePropHandles,
  remainingRatio: number,
  lit: boolean,
  emberPulse = 1,
): void {
  const frac = Math.max(0.08, Math.min(1, Number.isFinite(remainingRatio) ? remainingRatio : 1));
  const paperLen = BASE_PAPER_LEN * frac;
  handles.paperMesh.scale.y = frac;
  handles.paperMesh.position.y = 0.0058 + paperLen * 0.5;

  const tipBase = 0.0058 + paperLen;
  handles.charMesh.position.y = tipBase + 0.0011;
  handles.ashMesh.position.y = tipBase + 0.0056;
  handles.emberOuter.position.y = tipBase + 0.0108;
  handles.emberCore.position.y = tipBase + 0.0122;
  handles.emberTip.position.set(0, tipBase + 0.0132, 0);

  handles.emberOuter.visible = lit;
  handles.emberCore.visible = lit;
  handles.ashMesh.visible = lit || frac <= 0.12;
  if (lit) {
    handles.emberOuterMat.color.setRGB(1.45 * emberPulse, 0.34 * emberPulse, 0.06 * emberPulse);
    handles.emberCoreMat.color.setRGB(1.95 * emberPulse, 0.62 * emberPulse, 0.14 * emberPulse);
  }
}

export function disposeCigaretteProp(handles: CigarettePropHandles): void {
  for (const geo of handles.geometries) geo.dispose();
  handles.filterMat.dispose();
  handles.bandMat.dispose();
  handles.paperMat.dispose();
  handles.charMat.dispose();
  handles.ashMat.dispose();
  handles.emberOuterMat.dispose();
  handles.emberCoreMat.dispose();
}

interface SmokeParticle {
  active: boolean;
  age: number;
  maxLife: number;
  delay: number;
  startX: number;
  startY: number;
  startZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  flightDur: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  swirlPhase: number;
  swirlAmp: number;
  baseSize: number;
  peakAlpha: number;
  color: THREE.Color;
}

const SMOKE_VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
varying float vAlpha;
varying vec3 vColor;
uniform float uPixelRatio;
uniform float uDensityScale;
uniform vec3 uCameraPos;

void main() {
  vColor = min(vec3(0.88), color);
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  float dist = max(0.05, -mvPos.z);
  float camDist = length(position - uCameraPos);
  float nearFade = smoothstep(0.18, 0.52, camDist);
  float tableFade = smoothstep(-0.025, 0.012, position.y);
  vAlpha = min(0.33, aAlpha * uDensityScale * nearFade * tableFade);
  gl_PointSize = clamp((aSize * uPixelRatio * 660.0) / dist, 6.0, 320.0);
  gl_Position = projectionMatrix * mvPos;
}
`;

const SMOKE_FRAG = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 >= 1.0) discard;
  float radial = exp(-r2 * 1.1) * pow(1.0 - r2, 0.85);
  float wisp = 0.82 + 0.12 * sin(p.x * 4.2 + p.y * 3.1) + 0.06 * cos(p.x * 6.5 - p.y * 5.2);
  float alpha = vAlpha * radial * wisp;
  if (alpha < 0.002) discard;
  gl_FragColor = vec4(vColor, alpha);
}
`;

function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class DisruptionEffects {
  readonly group = new THREE.Group();

  private readonly smokePos = new Float32Array(MAX_SMOKE_PARTICLES * 3);
  private readonly smokeColors = new Float32Array(MAX_SMOKE_PARTICLES * 3);
  private readonly smokeSizes = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly smokeAlphas = new Float32Array(MAX_SMOKE_PARTICLES);
  private readonly posAttr: THREE.BufferAttribute;
  private readonly colorAttr: THREE.BufferAttribute;
  private readonly sizeAttr: THREE.BufferAttribute;
  private readonly alphaAttr: THREE.BufferAttribute;
  private readonly smokeMat: THREE.ShaderMaterial;
  private readonly smokeGeo: THREE.BufferGeometry;
  private readonly points: THREE.Points;
  private readonly pool: SmokeParticle[] = [];
  private cursor = 0;

  private readonly ashtrayGroup = new THREE.Group();
  private ashtrayMat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;
  private ashtrayRimMat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;
  private readonly ashtrayGeos: THREE.BufferGeometry[] = [];
  private readonly stubbedButts: CigarettePropHandles[] = [];
  private stubbedButtSeq = 0;
  private readonly smokeReticleGroup = new THREE.Group();
  private readonly reticleOuterRing: THREE.Mesh;
  private readonly reticleInnerRing: THREE.Mesh;
  private readonly reticleArrow: THREE.Mesh;
  private readonly reticleArcPos = new Float32Array(18 * 3);
  private readonly reticleArcAttr: THREE.BufferAttribute;
  private readonly reticleArcGeo: THREE.BufferGeometry;
  private readonly reticleRingMat: THREE.MeshBasicMaterial;
  private readonly reticleCoreMat: THREE.MeshBasicMaterial;
  private readonly reticleArcMat: THREE.LineBasicMaterial;
  private readonly reticleGeos: THREE.BufferGeometry[] = [];
  private materialTier: MaterialTier = 'physical';
  private clock = 0;

  constructor() {
    this.group.name = 'disruption-effects';

    for (let i = 0; i < MAX_SMOKE_PARTICLES; i++) {
      this.pool.push({
        active: false,
        age: 0,
        maxLife: 1,
        delay: 0,
        startX: 0,
        startY: 0,
        startZ: 0,
        targetX: 0,
        targetY: 0,
        targetZ: 0,
        flightDur: 0,
        x: 0,
        y: -20,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        swirlPhase: 0,
        swirlAmp: 0,
        baseSize: 0.16,
        peakAlpha: 0,
        color: new THREE.Color(0xd8dde4),
      });
      this.smokePos[i * 3 + 1] = -20;
    }

    this.smokeGeo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.smokePos, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colorAttr = new THREE.BufferAttribute(this.smokeColors, 3);
    this.colorAttr.setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.smokeSizes, 1);
    this.sizeAttr.setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(this.smokeAlphas, 1);
    this.alphaAttr.setUsage(THREE.DynamicDrawUsage);

    this.smokeGeo.setAttribute('position', this.posAttr);
    this.smokeGeo.setAttribute('color', this.colorAttr);
    this.smokeGeo.setAttribute('aSize', this.sizeAttr);
    this.smokeGeo.setAttribute('aAlpha', this.alphaAttr);

    this.smokeMat = new THREE.ShaderMaterial({
      vertexShader: SMOKE_VERT,
      fragmentShader: SMOKE_FRAG,
      transparent: true,
      depthWrite: false,
      vertexColors: true,
      blending: THREE.NormalBlending,
      uniforms: {
        uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1 },
        uDensityScale: { value: 1.0 },
        uCameraPos: { value: new THREE.Vector3() },
      },
    });

    this.points = new THREE.Points(this.smokeGeo, this.smokeMat);
    this.points.name = 'smoke-plume-points';
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.points.renderOrder = 6;
    this.group.add(this.points);

    this.ashtrayMat = new THREE.MeshStandardMaterial({
      color: 0x24282b,
      roughness: 0.28,
      metalness: 0.45,
    });
    this.ashtrayRimMat = new THREE.MeshStandardMaterial({
      color: 0xc8a24f,
      roughness: 0.34,
      metalness: 0.85,
    });
    this.buildAshtrays();
    this.group.add(this.ashtrayGroup);

    this.smokeReticleGroup.name = 'smoke-aim-reticle';
    this.smokeReticleGroup.visible = false;

    const outerRingGeo = new THREE.RingGeometry(0.22, 0.255, 44);
    outerRingGeo.rotateX(-Math.PI / 2);
    const innerRingGeo = new THREE.RingGeometry(0.032, 0.048, 24);
    innerRingGeo.rotateX(-Math.PI / 2);
    const arrowGeo = new THREE.ConeGeometry(0.024, 0.068, 12);
    arrowGeo.rotateX(Math.PI / 2);
    this.reticleGeos.push(outerRingGeo, innerRingGeo, arrowGeo);

    this.reticleRingMat = new THREE.MeshBasicMaterial({
      color: 0xbfe7dc,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.reticleCoreMat = new THREE.MeshBasicMaterial({
      color: 0xe6fff7,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.reticleArcMat = new THREE.LineBasicMaterial({
      color: 0xd0f3e8,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });

    this.reticleOuterRing = new THREE.Mesh(outerRingGeo, this.reticleRingMat);
    this.reticleOuterRing.position.y = 0.008;
    this.reticleInnerRing = new THREE.Mesh(innerRingGeo, this.reticleCoreMat);
    this.reticleInnerRing.position.y = 0.009;
    this.reticleArrow = new THREE.Mesh(arrowGeo, this.reticleCoreMat);
    this.reticleArrow.position.y = 0.026;

    this.reticleArcGeo = new THREE.BufferGeometry();
    this.reticleArcAttr = new THREE.BufferAttribute(this.reticleArcPos, 3);
    this.reticleArcAttr.setUsage(THREE.DynamicDrawUsage);
    this.reticleArcGeo.setAttribute('position', this.reticleArcAttr);
    const reticleArcLine = new THREE.Line(this.reticleArcGeo, this.reticleArcMat);
    reticleArcLine.frustumCulled = false;

    this.smokeReticleGroup.add(this.reticleOuterRing, this.reticleInnerRing, this.reticleArrow, reticleArcLine);
    this.group.add(this.smokeReticleGroup);
  }

  setPixelRatio(pixelRatio: number): void {
    const pr = Number.isFinite(pixelRatio) && pixelRatio > 0 ? Math.min(2.5, pixelRatio) : 1;
    this.smokeMat.uniforms.uPixelRatio.value = pr;
  }

  applyQuality(tier: MaterialTier): void {
    if (this.materialTier === tier) return;
    this.materialTier = tier;
    const prevBase = this.ashtrayMat;
    const prevRim = this.ashtrayRimMat;
    this.ashtrayMat = makeCigMat(tier, 0x24282b, 0.28, 0.45);
    this.ashtrayRimMat = makeCigMat(tier, 0xc8a24f, 0.34, 0.85);
    for (const tray of this.ashtrayGroup.children) {
      if (tray.children[0] instanceof THREE.Mesh) tray.children[0].material = this.ashtrayMat;
      if (tray.children[1] instanceof THREE.Mesh) tray.children[1].material = this.ashtrayRimMat;
    }
    prevBase.dispose();
    prevRim.dispose();
  }

  getEnvMaterials(): THREE.MeshStandardMaterial[] {
    const out: THREE.MeshStandardMaterial[] = [];
    if (this.ashtrayMat instanceof THREE.MeshStandardMaterial) out.push(this.ashtrayMat);
    if (this.ashtrayRimMat instanceof THREE.MeshStandardMaterial) out.push(this.ashtrayRimMat);
    for (const butt of this.stubbedButts) {
      if (butt.bandMat instanceof THREE.MeshStandardMaterial) out.push(butt.bandMat);
    }
    return out;
  }

  private buildAshtrays(): void {
    this.ashtrayGroup.name = 'side-table-ashtrays';
    const baseGeo = new THREE.CylinderGeometry(0.052, 0.058, 0.018, 24);
    const bowlGeo = new THREE.TorusGeometry(0.044, 0.007, 10, 24).rotateX(Math.PI / 2);
    this.ashtrayGeos.push(baseGeo, bowlGeo);

    for (let i = 0; i < SIDE_TABLE_XS.length; i++) {
      const x = SIDE_TABLE_XS[i];
      const tray = new THREE.Group();
      tray.name = `ashtray-${i}`;
      tray.position.set(x + (i === 0 ? 0.05 : -0.05), SIDE_TABLE_TOP_Y + 0.009, SIDE_TABLE_Z - 0.03);

      const base = new THREE.Mesh(baseGeo, this.ashtrayMat);
      const rim = new THREE.Mesh(bowlGeo, this.ashtrayRimMat);
      rim.position.y = 0.009;
      tray.add(base, rim);
      this.ashtrayGroup.add(tray);
    }
  }

  setSmokeReticle(aim: SmokeAimTarget | null): void {
    if (!aim) {
      this.smokeReticleGroup.visible = false;
      return;
    }
    this.smokeReticleGroup.visible = true;
    this.reticleOuterRing.position.set(aim.targetX, 0.008, aim.targetZ);
    this.reticleInnerRing.position.set(aim.targetX, 0.009, aim.targetZ);

    const hLen = Math.hypot(aim.dirX, aim.dirZ);
    const yaw = hLen > 1e-4 ? Math.atan2(aim.dirX, aim.dirZ) : 0;
    this.reticleArrow.position.set(aim.targetX, 0.024, aim.targetZ);
    this.reticleArrow.rotation.set(0, yaw, 0);

    const startX = aim.originX + aim.dirX * 0.22;
    const startY = Math.max(0.08, aim.originY + aim.dirY * 0.22);
    const startZ = aim.originZ + aim.dirZ * 0.22;
    const endX = aim.targetX;
    const endY = 0.015;
    const endZ = aim.targetZ;
    const midX = (startX + endX) * 0.5;
    const midY = Math.max(startY, endY) * 0.62 + 0.09;
    const midZ = (startZ + endZ) * 0.5;

    const segs = 17;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const omt = 1 - t;
      this.reticleArcPos[i * 3] = omt * omt * startX + 2 * omt * t * midX + t * t * endX;
      this.reticleArcPos[i * 3 + 1] = omt * omt * startY + 2 * omt * t * midY + t * t * endY;
      this.reticleArcPos[i * 3 + 2] = omt * omt * startZ + 2 * omt * t * midZ + t * t * endZ;
    }
    this.reticleArcAttr.needsUpdate = true;
  }

  spawnSmokePlume(
    event: DisruptionEvent,
    setupMode: SetupMode = 'open',
    mouthOriginOverride?: { x: number; y: number; z: number },
  ): void {
    if (event.kind !== 'smoke') return;
    const brand = getCigaretteBrand(event.cigaretteId);
    const effSpec = resolveEffectiveCigaretteSpec(brand.id, setupMode);
    const rand = seededRandom(event.seed);

    const opticalCap = Math.min(MAX_SMOKE_OPTICAL_DEPTH, Math.max(0.12, event.opticalDepthCap));
    const transmittanceFloor = Math.exp(-opticalCap);
    const maxTotalOpacity = Math.min(0.84, 1 - transmittanceFloor);

    const coreCount = 36;
    const outerCount = 20;
    const count = coreCount + outerCount;
    const perParticlePeak = Math.min(0.3, maxTotalOpacity * 0.4);
    const c1 = new THREE.Color(brand.smoke.primaryColor);
    const c2 = new THREE.Color(brand.smoke.secondaryColor);

    const ox = mouthOriginOverride?.x ?? event.originX;
    const oy = mouthOriginOverride?.y ?? event.originY;
    const oz = mouthOriginOverride?.z ?? event.originZ;
    const rawDx = event.targetX - ox;
    const rawDy = 0.06 - oy;
    const rawDz = event.targetZ - oz;
    const totalDist3 = Math.max(0.42, Math.hypot(rawDx, rawDy, rawDz));
    const dirX = rawDx / totalDist3;
    const dirY = rawDy / totalDist3;
    const dirZ = rawDz / totalDist3;
    const flatLen = Math.hypot(dirX, dirZ);
    const perpX = flatLen > 1e-4 ? -dirZ / flatLen : 0;
    const perpZ = flatLen > 1e-4 ? dirX / flatLen : 1;

    if (event.playerDirected || mouthOriginOverride) {
      const baseFlightDur = Math.min(0.65, Math.max(0.28, 0.26 + totalDist3 * 0.11));
      const fDx = flatLen > 1e-4 ? dirX / flatLen : 1;
      const fDz = flatLen > 1e-4 ? dirZ / flatLen : 0;

      for (let i = 0; i < count; i++) {
        const idx = this.cursor;
        this.cursor = (this.cursor + 1) % MAX_SMOKE_PARTICLES;
        const p = this.pool[idx];

        const isCore = i < coreCount;
        const frac = i / Math.max(1, count - 1);
        const startX = ox + dirX * 0.04 + perpX * (rand() - 0.5) * 0.032;
        const startY = Math.max(0.08, oy + dirY * 0.04 + (rand() - 0.5) * 0.025);
        const startZ = oz + dirZ * 0.04 + perpZ * (rand() - 0.5) * 0.032;

        const angle = rand() * Math.PI * 2;
        const rad = isCore ? 0.02 + rand() * 0.22 : 0.10 + rand() * 0.30;
        const forwardSkew = isCore ? (rand() - 0.35) * 0.16 : (rand() - 0.15) * 0.28;
        const landX = event.targetX + Math.cos(angle) * rad * 0.85 + fDx * forwardSkew;
        const landZ = event.targetZ + Math.sin(angle) * rad * 0.85 + fDz * forwardSkew;
        const landY = isCore ? 0.028 + rand() * 0.056 : 0.042 + rand() * 0.082;
        const flightDur = Math.max(0.24, baseFlightDur + (rand() - 0.5) * 0.08);

        p.active = true;
        p.delay = frac * 0.34;
        p.age = 0;
        p.flightDur = flightDur;
        p.maxLife = Math.max(2.6, event.durationSec * (0.88 + rand() * 0.26) + flightDur);
        p.startX = startX;
        p.startY = startY;
        p.startZ = startZ;
        p.targetX = landX;
        p.targetY = landY;
        p.targetZ = landZ;
        p.x = startX;
        p.y = startY;
        p.z = startZ;

        const driftScale = isCore ? 0.55 + rand() * 0.35 : 0.75 + rand() * 0.45;
        p.vx = fDx * effSpec.drift * driftScale + perpX * (rand() - 0.5) * 0.04;
        p.vy = effSpec.rise * (0.15 + rand() * 0.2);
        p.vz = fDz * effSpec.drift * driftScale + perpZ * (rand() - 0.5) * 0.04;
        p.swirlPhase = rand() * Math.PI * 2;
        p.swirlAmp = effSpec.swirl * (isCore ? 0.042 : 0.068);
        p.baseSize = ((isCore ? 0.31 : 0.36) + rand() * 0.15) * effSpec.particleScale;
        p.peakAlpha = perParticlePeak * (isCore ? 0.96 + rand() * 0.2 : 0.68 + rand() * 0.22);
        p.color.copy(c1).lerp(c2, rand());
      }
      this.points.visible = true;
      return;
    }

    const dx = event.targetX - event.standX;
    const dz = event.targetZ - event.standZ;
    const dist = Math.max(0.45, Math.hypot(dx, dz));
    const flatDx = dx / dist;
    const flatDz = dz / dist;
    const flatPerpX = -flatDz;
    const flatPerpZ = flatDx;

    for (let i = 0; i < count; i++) {
      const idx = this.cursor;
      this.cursor = (this.cursor + 1) % MAX_SMOKE_PARTICLES;
      const p = this.pool[idx];

      const isCore = i < coreCount;
      const frac = i / Math.max(1, count - 1);
      const alongSpan = isCore ? 0.24 : 0.42;
      const perpSpan = isCore ? 0.18 : 0.34;
      const backAlong = (rand() - 0.45) * alongSpan;
      const jitterPerp = (rand() - 0.5) * perpSpan;
      const startX = event.targetX - flatDx * backAlong + flatPerpX * jitterPerp;
      const startZ = event.targetZ - flatDz * backAlong + flatPerpZ * jitterPerp;
      const startY = isCore ? 0.024 + rand() * 0.088 : 0.065 + rand() * 0.135;

      p.active = true;
      p.delay = frac * 0.16;
      p.age = 0;
      p.flightDur = 0;
      p.maxLife = Math.max(2.5, event.durationSec * (0.86 + rand() * 0.28));
      p.startX = startX;
      p.startY = startY;
      p.startZ = startZ;
      p.targetX = startX;
      p.targetY = startY;
      p.targetZ = startZ;
      p.x = startX;
      p.y = startY;
      p.z = startZ;
      const driftScale = isCore ? 0.55 : 0.95;
      p.vx = flatDx * (effSpec.drift * driftScale * (0.35 + rand() * 0.65)) + flatPerpX * (rand() - 0.5) * 0.032;
      p.vy = effSpec.rise * (isCore ? 0.45 + rand() * 0.55 : 0.75 + rand() * 0.7);
      p.vz = flatDz * (effSpec.drift * driftScale * (0.35 + rand() * 0.65)) + flatPerpZ * (rand() - 0.5) * 0.032;
      p.swirlPhase = rand() * Math.PI * 2;
      p.swirlAmp = effSpec.swirl * (isCore ? 0.036 : 0.058);
      p.baseSize = ((isCore ? 0.32 : 0.36) + rand() * 0.16) * effSpec.particleScale;
      p.peakAlpha = perParticlePeak * (isCore ? 0.94 + rand() * 0.2 : 0.68 + rand() * 0.22);
      p.color.copy(c1).lerp(c2, rand());
    }
    this.points.visible = true;
  }

  addStubbedButt(seat: number, brandId: CigaretteBrandId): void {
    const trayIdx = Math.abs(Math.trunc(seat)) % SIDE_TABLE_XS.length;
    const tray = this.ashtrayGroup.children[trayIdx];
    if (!tray) return;

    while (this.stubbedButts.length >= MAX_STUBBED_BUTTS) {
      const oldest = this.stubbedButts.shift();
      if (oldest) {
        oldest.root.parent?.remove(oldest.root);
        disposeCigaretteProp(oldest);
      }
    }

    const seq = this.stubbedButtSeq++;
    const butt = buildBrandCigaretteGroup(brandId, this.materialTier);
    applyCigaretteLength(butt, 0.08, false, 0);
    const offset = ((seq % 4) - 1.5) * 0.011;
    butt.root.position.set(offset, 0.013, (seat % 2 === 0 ? -0.008 : 0.008));
    butt.root.rotation.set(Math.PI * 0.48, 0.4 + seq * 0.85, 0.2);
    tray.add(butt.root);
    this.stubbedButts.push(butt);
  }

  getStubbedButtCount(): number {
    return this.stubbedButts.length;
  }

  clearAshtrayButts(): void {
    for (const butt of this.stubbedButts) {
      butt.root.parent?.remove(butt.root);
      disposeCigaretteProp(butt);
    }
    this.stubbedButts.length = 0;
    this.stubbedButtSeq = 0;
  }

  getActiveParticleCount(): number {
    let count = 0;
    for (let i = 0; i < MAX_SMOKE_PARTICLES; i++) {
      if (this.pool[i].active) count++;
    }
    return count;
  }

  getActiveParticleSnapshot(): Array<{ x: number; y: number; z: number; size: number; alpha: number }> {
    const out: Array<{ x: number; y: number; z: number; size: number; alpha: number }> = [];
    for (let i = 0; i < MAX_SMOKE_PARTICLES; i++) {
      const p = this.pool[i];
      if (!p.active || p.delay > 0) continue;
      out.push({
        x: this.smokePos[i * 3],
        y: this.smokePos[i * 3 + 1],
        z: this.smokePos[i * 3 + 2],
        size: this.smokeSizes[i],
        alpha: this.smokeAlphas[i],
      });
    }
    return out;
  }

  clearPlumes(): void {
    for (let i = 0; i < MAX_SMOKE_PARTICLES; i++) {
      this.pool[i].active = false;
      this.smokePos[i * 3 + 1] = -20;
      this.smokeAlphas[i] = 0;
      this.smokeSizes[i] = 0;
    }
    this.points.visible = false;
    this.smokeMat.uniforms.uDensityScale.value = 1.0;
    this.posAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
  }

  update(dt: number, cameraPos?: THREE.Vector3): void {
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(0.1, dt) : 0;
    this.clock += step;
    if (cameraPos) {
      (this.smokeMat.uniforms.uCameraPos.value as THREE.Vector3).copy(cameraPos);
    }

    if (this.smokeReticleGroup.visible) {
      const pulse = 1 + 0.075 * Math.sin(this.clock * 5.2);
      this.reticleOuterRing.scale.setScalar(pulse);
      this.reticleRingMat.opacity = 0.58 + 0.16 * Math.sin(this.clock * 5.2);
    }

    let dirty = false;
    let activeVisible = 0;
    const drag = Math.exp(-1.2 * step);

    for (let i = 0; i < MAX_SMOKE_PARTICLES; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      dirty = true;

      if (p.delay > 0) {
        p.delay -= step;
        this.smokeAlphas[i] = 0;
        this.smokePos[i * 3 + 1] = -20;
        activeVisible++;
        continue;
      }

      p.age += step;
      if (p.age >= p.maxLife) {
        p.active = false;
        this.smokePos[i * 3 + 1] = -20;
        this.smokeAlphas[i] = 0;
        this.smokeSizes[i] = 0;
        continue;
      }

      const swirlX = Math.cos(this.clock * 1.45 + p.swirlPhase + (p.age / p.maxLife) * 3.0) * p.swirlAmp;
      const swirlZ = Math.sin(this.clock * 1.3 + p.swirlPhase + (p.age / p.maxLife) * 2.7) * p.swirlAmp;

      let alpha: number;
      let size: number;

      if (p.flightDur > 0 && p.age < p.flightDur) {
        const s = p.age / p.flightDur;
        const u = 1 - Math.pow(1 - s, 2.2);
        p.x = p.startX + (p.targetX - p.startX) * u + swirlX * 0.35 * s;
        p.y = p.startY + (p.targetY - p.startY) * u + Math.sin(s * Math.PI) * 0.035;
        p.z = p.startZ + (p.targetZ - p.startZ) * u + swirlZ * 0.35 * s;
        size = p.baseSize * (0.20 + 0.72 * Math.pow(s, 1.35));
        alpha = p.peakAlpha * (0.35 + 0.65 * Math.min(1, s / 0.45));
      } else {
        const postAge = p.age - p.flightDur;
        const postLife = Math.max(0.5, p.maxLife - p.flightDur);
        const postT = Math.min(1, postAge / postLife);
        const lateLift = postT > 0.55 ? (postT - 0.55) * 0.09 : 0;
        p.x += (p.vx + swirlX) * step;
        const minFloorY = 0.022;
        const nextY = p.y + (p.vy * 0.35 + lateLift) * step;
        p.y = Math.min(0.45, Math.max(minFloorY, nextY));
        p.z += (p.vz + swirlZ) * step;
        p.vx *= drag;
        p.vz *= drag;
        p.vy *= Math.exp(-1.35 * step);

        let envelope: number;
        if (p.flightDur > 0) {
          if (postT <= 0.72) {
            envelope = 1.0 - (postT / 0.72) * 0.12;
          } else {
            const tail = Math.max(0, 1 - (postT - 0.72) / 0.28);
            envelope = 0.88 * Math.pow(tail, 1.35);
          }
          size = p.baseSize * (0.92 + Math.min(1, postT * 2.2) * 0.65 + postT * 0.35);
        } else {
          if (postT < 0.08) {
            envelope = postT / 0.08;
          } else if (postT <= 0.68) {
            envelope = 1.0 - ((postT - 0.08) / 0.6) * 0.1;
          } else {
            const tail = Math.max(0, 1 - (postT - 0.68) / 0.32);
            envelope = 0.9 * Math.pow(tail, 1.35);
          }
          size = p.baseSize * (0.85 + Math.min(1, postT * 1.4) * 0.72 + postT * 0.35);
        }
        alpha = p.peakAlpha * envelope;
      }

      this.smokePos[i * 3] = p.x;
      this.smokePos[i * 3 + 1] = p.y;
      this.smokePos[i * 3 + 2] = p.z;
      this.smokeColors[i * 3] = p.color.r;
      this.smokeColors[i * 3 + 1] = p.color.g;
      this.smokeColors[i * 3 + 2] = p.color.b;
      this.smokeSizes[i] = size;
      this.smokeAlphas[i] = alpha;
      activeVisible++;
    }

    this.points.visible = activeVisible > 0;
    this.smokeMat.uniforms.uDensityScale.value =
      activeVisible > 60 ? Math.max(0.48, Math.sqrt(60 / activeVisible)) : 1.0;

    if (dirty) {
      this.posAttr.needsUpdate = true;
      this.colorAttr.needsUpdate = true;
      this.sizeAttr.needsUpdate = true;
      this.alphaAttr.needsUpdate = true;
    }
  }

  dispose(): void {
    this.clearAshtrayButts();
    this.smokeGeo.dispose();
    this.smokeMat.dispose();
    this.reticleArcGeo.dispose();
    for (const g of this.reticleGeos) g.dispose();
    this.reticleRingMat.dispose();
    this.reticleCoreMat.dispose();
    this.reticleArcMat.dispose();
    for (const g of this.ashtrayGeos) g.dispose();
    this.ashtrayMat.dispose();
    this.ashtrayRimMat.dispose();
  }
}
