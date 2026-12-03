// Materials. The cloth and the balls use three's physical material with a few lines patched in:
//  * every ball darkens the cloth (and the other balls) around it analytically, which grounds the balls
//    far better than shadow maps alone;
//  * the baulk line, the D and the spots are drawn in the cloth shader from the table's dimensions;
//  * balls reflect one another: the mirror ray of each fragment is intersected with the other spheres.

import * as THREE from 'three';

import { BALL_COLOR, BAULK_X, D_RADIUS, HL, HW, NUM_BALLS, SPOTS } from '../../shared/constants.ts';
import { ballTexture, carpetTextures, clothTextures, cueTexture, leatherNormal, wallpaperTexture, woodTextures } from './textures.ts';

/** Position and radius of every ball; radius 0 hides a ball from the shaders. */
export const ballData = new Float32Array(NUM_BALLS * 4);
const ballColours = new Float32Array(NUM_BALLS * 3);
for (let i = 0; i < NUM_BALLS; i++) new THREE.Color(BALL_COLOR[i]).toArray(ballColours, i * 3);

const shared = {
  uBalls: { value: ballData },
  uBallColours: { value: ballColours },
  /** Radiance leaving a white diffuse surface that faces the table lights. */
  uLightLevel: { value: 1 },
  /**
   * Share of the environment's diffuse light that reaches cloth and balls. The lamps over the table are
   * drawn far brighter than a diffuse source of their size would be, so that they read as lamps in the
   * balls; the light they would then shed is cut back to what the six spot lights leave to the ambient.
   */
  uAmbient: { value: 0.16 },
};

/** Tells the ball shader how bright a lit ball is, for the balls seen in reflections. */
export function setLightLevel(level: number): void {
  shared.uLightLevel.value = level;
}

const COMMON_PARS = /* glsl */ `
#define NB ${NUM_BALLS}
uniform vec4 uBalls[NB];
uniform float uAmbient;
varying vec3 vWp;
// Fraction of the hemisphere round n at p left open by the balls (I. Quilez, sphere occlusion).
float ballOcclusion(vec3 p, vec3 n) {
  float open = 1.0;
  for (int i = 0; i < NB; i++) {
    vec4 b = uBalls[i];
    if (b.w <= 0.0) continue;
    vec3 r = b.xyz - p;
    float l2 = dot(r, r);
    float o = max(dot(n, r), 0.0) * b.w * b.w / (l2 * sqrt(l2));
    open *= 1.0 - clamp(o, 0.0, 1.0);
  }
  return open;
}
`;

function patchVertex(shader: { vertexShader: string }): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
    .replace('#include <project_vertex>', '#include <project_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
}

/**
 * Limits the radiance a fragment may send out. A point light glancing off a polished surface gives values
 * beyond what the half-float frame buffer holds; one such pixel turns into infinity and then, through
 * bloom or the environment filter, into a black frame.
 */
const limitRadiance = (max: number): string => /* glsl */ `
  outgoingLight = min(outgoingLight, vec3(${max.toFixed(1)}));
  if (any(isnan(outgoingLight))) outgoingLight = vec3(0.0);
  #include <opaque_fragment>`;

const spots = SPOTS.map(([x, z]) => `vec2(${x.toFixed(5)}, ${z.toFixed(5)})`).join(', ');

const CLOTH_MARKINGS = /* glsl */ `
{
  // Baulk line, the D and the six spots, with edges one pixel soft.
  vec2 q = vWp.xz;
  float halfWidth = 0.0011;
  float dLine = abs(q.x - (${BAULK_X.toFixed(5)}));
  float dArc = q.x < ${BAULK_X.toFixed(5)} ? abs(length(q - vec2(${BAULK_X.toFixed(5)}, 0.0)) - ${D_RADIUS.toFixed(5)}) : 1.0;
  float d = min(dLine, dArc);
  float inside = step(abs(q.x), ${HL.toFixed(5)}) * step(abs(q.y), ${HW.toFixed(5)});
  float aa = fwidth(d) + 1e-5;
  float ink = (1.0 - smoothstep(halfWidth - aa, halfWidth + aa, d)) * inside;
  vec2 spot[6] = vec2[6](${spots});
  float ds = 1.0;
  for (int i = 0; i < 6; i++) ds = min(ds, length(q - spot[i]));
  float aas = fwidth(ds) + 1e-5;
  ink = max(ink, 1.0 - smoothstep(0.0028 - aas, 0.0028 + aas, ds));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.8, 0.74), 0.62 * ink);
}
`;

/** Baize. `markings` adds the baulk line, D and spots (bed only). */
export function clothMaterial(markings: boolean): THREE.MeshPhysicalMaterial {
  const tex = clothTextures();
  tex.map.repeat.set(1 / 0.11, 1 / 0.11);
  tex.normalMap.repeat.copy(tex.map.repeat);
  const m = new THREE.MeshPhysicalMaterial({
    color: 0x157a3c,
    map: tex.map,
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.94,
    metalness: 0,
    sheen: 0.7,
    sheenColor: new THREE.Color(0x7fd79a),
    sheenRoughness: 0.55,
    envMapIntensity: 1,
  });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    patchVertex(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON_PARS}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        // Slow variation across the bed: brushing, wear, chalk.
        float lf = texture2D(map, vWp.xz * 0.61 + 0.13).g;
        float lf2 = texture2D(map, vWp.zx * 0.173 + 0.41).g;
        diffuseColor.rgb *= 0.86 + 0.17 * lf + 0.1 * lf2;
        ${markings ? CLOTH_MARKINGS : ''}`,
      )
      .replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
        float ballOpen = ballOcclusion(vWp, inverseTransformDirection(geometryNormal, viewMatrix));
        reflectedLight.indirectDiffuse *= ballOpen * uAmbient;
        reflectedLight.indirectSpecular *= ballOpen * uAmbient;
        sheenSpecularIndirect *= ballOpen * uAmbient;
        reflectedLight.directDiffuse *= mix(1.0, ballOpen, 0.5);`,
      )
      .replace('#include <opaque_fragment>', limitRadiance(12));
  };
  m.customProgramCacheKey = () => `cloth${markings ? 1 : 0}`;
  return m;
}

const BALL_PARS = /* glsl */ `
uniform vec3 uBallColours[NB];
uniform float uLightLevel;
// Nearest other ball along the ray: rgb = its shaded colour, a = 1 on a hit.
vec4 traceBalls(vec3 ro, vec3 rd) {
  float best = 1e9;
  int hit = -1;
  for (int i = 0; i < NB; i++) {
    vec4 b = uBalls[i];
    if (b.w <= 0.0) continue;
    vec3 oc = ro - b.xyz;
    float half_b = dot(oc, rd);
    float disc = half_b * half_b - dot(oc, oc) + b.w * b.w;
    if (disc <= 0.0) continue;
    float t = -half_b - sqrt(disc);
    if (t > 1e-4 && t < best) {
      best = t;
      hit = i;
    }
  }
  if (hit < 0) return vec4(0.0);
  vec3 n = normalize(ro + rd * best - uBalls[hit].xyz);
  float lit = max(n.y, 0.0) * 0.9 + 0.1 * smoothstep(-1.0, 0.2, n.y);
  vec3 col = uBallColours[hit] * lit * uLightLevel;
  // The sheen of the ball seen in the reflection.
  col += vec3(0.6 * uLightLevel) * pow(max(n.y, 0.0), 60.0);
  return vec4(col, 1.0);
}
`;

const ballMap = { plain: null as THREE.Texture | null, marked: null as THREE.Texture | null };

export function ballMaterial(index: number): THREE.MeshPhysicalMaterial {
  ballMap.plain ??= ballTexture(false);
  ballMap.marked ??= ballTexture(true);
  const m = new THREE.MeshPhysicalMaterial({
    color: BALL_COLOR[index],
    map: index === 0 ? ballMap.marked : ballMap.plain,
    roughness: 0.055,
    metalness: 0,
    ior: 1.58,
    envMapIntensity: 1,
  });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    patchVertex(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON_PARS}\n${BALL_PARS}`)
      .replace(
        '#include <lights_fragment_begin>',
        /* glsl */ `// The lamps are tubes, not points: their highlights are spread as wide as a tube would be.
        float polish = material.roughness;
        material.roughness = max(polish, 0.2);
        #include <lights_fragment_begin>
        material.roughness = polish;`,
      )
      .replace(
        '#include <lights_fragment_maps>',
        /* glsl */ `#include <lights_fragment_maps>
        vec3 nW = inverseTransformDirection(geometryNormal, viewMatrix);
        vec3 vW = inverseTransformDirection(geometryViewDir, viewMatrix);
        // Near its foot the ball sees its own shadow on the cloth instead of the lit bed.
        float foot = smoothstep(-1.0, -0.25, nW.y);
        vec3 rW = reflect(-vW, nW);
        radiance *= mix(0.25, 1.0, smoothstep(-0.95, -0.3, rW.y));
        vec4 mirrored = traceBalls(vWp, rW);
        radiance = mix(radiance, mirrored.rgb, mirrored.a);`,
      )
      .replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
        float ballOpen = ballOcclusion(vWp, nW);
        reflectedLight.indirectDiffuse *= ballOpen * mix(0.2, 1.0, foot) * uAmbient;
        reflectedLight.directDiffuse *= mix(1.0, ballOpen, 0.45);`,
      )
      .replace('#include <opaque_fragment>', limitRadiance(10));
  };
  m.customProgramCacheKey = () => 'ball';
  return m;
}

export interface Materials {
  bed: THREE.Material;
  cushion: THREE.Material;
  rail: THREE.MeshPhysicalMaterial;
  body: THREE.MeshPhysicalMaterial;
  brass: THREE.MeshStandardMaterial;
  leather: THREE.MeshStandardMaterial;
  pocket: THREE.MeshStandardMaterial;
  carpet: THREE.MeshStandardMaterial;
  wallpaper: THREE.MeshStandardMaterial;
  panel: THREE.MeshPhysicalMaterial;
  plaster: THREE.MeshStandardMaterial;
  darkMetal: THREE.MeshStandardMaterial;
  glow: THREE.MeshBasicMaterial;
  shade: THREE.MeshBasicMaterial;
  upholstery: THREE.MeshStandardMaterial;
  cueWood: THREE.MeshPhysicalMaterial;
  cueTip: THREE.MeshStandardMaterial;
  chalk: THREE.MeshStandardMaterial;
}

/**
 * Every other lit material: cuts the diffuse light taken from the environment down to the shared ambient
 * level and limits the radiance sent out.
 */
function lit<T extends THREE.MeshStandardMaterial>(m: T): T {
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uAmbient = shared.uAmbient;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uAmbient;')
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse *= uAmbient;')
      .replace('#include <opaque_fragment>', limitRadiance(12));
  };
  m.customProgramCacheKey = () => 'lit';
  return m;
}

export function createMaterials(): Materials {
  const mahogany = woodTextures(21, 0x2a0d05, 0x8a3a1a);
  mahogany.map.repeat.set(1 / 0.9, 1 / 0.28);
  mahogany.normalMap.repeat.copy(mahogany.map.repeat);
  const walnut = woodTextures(27, 0x170a05, 0x5a2e16, 6);
  walnut.map.repeat.set(1 / 1.3, 1 / 0.5);
  walnut.normalMap.repeat.copy(walnut.map.repeat);
  const grainN = leatherNormal();
  grainN.repeat.set(14, 14);
  const carpet = carpetTextures();
  carpet.map.repeat.set(1 / 0.9, 1 / 0.9);
  carpet.normalMap.repeat.set(1 / 0.3, 1 / 0.3);
  const paper = wallpaperTexture();
  paper.repeat.set(1 / 0.7, 1 / 0.7);
  const seatN = leatherNormal();
  seatN.repeat.set(5, 5);

  return {
    bed: clothMaterial(true),
    cushion: clothMaterial(false),
    rail: lit(new THREE.MeshPhysicalMaterial({
      map: mahogany.map, normalMap: mahogany.normalMap, normalScale: new THREE.Vector2(0.25, 0.25),
      roughness: 0.42, clearcoat: 0.9, clearcoatRoughness: 0.2,
    })),
    body: lit(new THREE.MeshPhysicalMaterial({
      map: walnut.map, normalMap: walnut.normalMap, normalScale: new THREE.Vector2(0.3, 0.3),
      roughness: 0.5, clearcoat: 0.6, clearcoatRoughness: 0.25, envMapIntensity: 0.7,
    })),
    brass: lit(new THREE.MeshStandardMaterial({ color: 0xc19a4e, metalness: 1, roughness: 0.3 })),
    leather: lit(new THREE.MeshStandardMaterial({
      color: 0x241208, roughness: 0.58, normalMap: grainN, normalScale: new THREE.Vector2(0.6, 0.6),
      side: THREE.DoubleSide, envMapIntensity: 0.8,
    })),
    pocket: lit(new THREE.MeshStandardMaterial({ color: 0x0d0806, roughness: 0.85, side: THREE.DoubleSide, envMapIntensity: 0.2 })),
    carpet: lit(new THREE.MeshStandardMaterial({
      map: carpet.map, normalMap: carpet.normalMap, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 1,
      envMapIntensity: 0.3,
    })),
    wallpaper: lit(new THREE.MeshStandardMaterial({ map: paper, roughness: 0.92, envMapIntensity: 0.3 })),
    panel: lit(new THREE.MeshPhysicalMaterial({
      map: walnut.map, normalMap: walnut.normalMap, normalScale: new THREE.Vector2(0.3, 0.3), roughness: 0.55,
      clearcoat: 0.35, clearcoatRoughness: 0.35, envMapIntensity: 0.4,
    })),
    plaster: lit(new THREE.MeshStandardMaterial({ color: 0x15100d, roughness: 0.95, envMapIntensity: 0.2 })),
    darkMetal: lit(new THREE.MeshStandardMaterial({ color: 0x0c1410, metalness: 0.6, roughness: 0.45, envMapIntensity: 0.5 })),
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.96, 0.88).multiplyScalar(1.38) }),
    shade: new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.66, 0.34).multiplyScalar(1.65) }),
    upholstery: lit(new THREE.MeshStandardMaterial({
      color: 0x3d0f12, roughness: 0.5, normalMap: seatN, normalScale: new THREE.Vector2(0.5, 0.5), envMapIntensity: 0.5,
    })),
    cueWood: lit(new THREE.MeshPhysicalMaterial({ map: cueTexture(), roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.18 })),
    cueTip: lit(new THREE.MeshStandardMaterial({ color: 0x8a6a48, roughness: 0.9 })),
    chalk: lit(new THREE.MeshStandardMaterial({ color: 0x2f6fb8, roughness: 1 })),
  };
}
