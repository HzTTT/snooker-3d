// Materials. The cloth and the balls use three's physical material with a few lines patched in:
//  * every ball darkens the cloth (and the other balls) around it analytically, which grounds the balls
//    far better than shadow maps alone;
//  * the baulk line, the D and the spots are drawn in the cloth shader from the table's dimensions;
//  * balls reflect one another: the mirror ray of each fragment is intersected with the other spheres.

import * as THREE from 'three';

import { BALL_COLOR, BALL_R, WALL_SCONCE_SPOTS } from '../../shared/constants.ts';
import { MAX_BALLS, TABLE_SPECS, VARIANTS } from '../../shared/variants.ts';
import type { ClothTheme, VariantSpec } from '../../shared/variants.ts';
import { acquireCueSurfaceMaps, isSharedCueTexture } from './cueMaps.ts';
import type { MaterialTier } from './engine.ts';
import { composeMaterialShader } from './shaderComposer.ts';
import {
  ballTexture,
  brushedGoldTextures,
  carpetTextures,
  clothTextures,
  joyBadgeTexture,
  lacquerTextures,
  leatherNormal,
  wallpaperTexture,
  woodTextures,
} from './textures.ts';
import type { SurfaceTextures } from './textures.ts';

/** Position and radius of every ball; radius 0 hides a ball from the shaders. */
export const ballData = new Float32Array(MAX_BALLS * 4);
const ballColours = new Float32Array(MAX_BALLS * 3);
const tmpColour = new THREE.Color();

const clothUniforms = {
  uTableHalf: { value: new THREE.Vector2(TABLE_SPECS.snooker12.hl, TABLE_SPECS.snooker12.hw) },
  uLineX: { value: TABLE_SPECS.snooker12.lineX },
  uDRadius: { value: TABLE_SPECS.snooker12.dRadius },
  uSpots: { value: Array.from({ length: 6 }, () => new THREE.Vector2(100, 100)) },
  uSpotCount: { value: TABLE_SPECS.snooker12.spots.length },
};

const shared = {
  uBalls: { value: ballData },
  uBallColours: { value: ballColours },
  uBallR: { value: BALL_R },
  /** Radiance leaving a white diffuse surface that faces the table lights. */
  uLightLevel: { value: 1 },
  /**
   * Share of the environment's diffuse light that reaches cloth and balls. The lamps over the table are
   * drawn far brighter than a diffuse source of their size would be, so that they read as lamps in the
   * balls; the light they would then shed is cut back to what the six spot lights leave to the ambient.
   */
  uAmbient: { value: 0.16 },
};

export function setVariantUniforms(spec: VariantSpec): void {
  const { table } = spec;
  clothUniforms.uTableHalf.value.set(table.hl, table.hw);
  clothUniforms.uLineX.value = table.lineX;
  clothUniforms.uDRadius.value = table.dRadius;
  const spotCount = Math.min(6, table.spots.length);
  clothUniforms.uSpotCount.value = spotCount;
  for (let i = 0; i < 6; i++) {
    if (i < spotCount) {
      const [sx, sz] = table.spots[i];
      clothUniforms.uSpots.value[i].set(sx, sz);
    } else {
      clothUniforms.uSpots.value[i].set(100, 100);
    }
  }
  shared.uBallR.value = table.ballR;
  const count = Math.min(MAX_BALLS, spec.numBalls);
  for (let i = 0; i < count; i++) {
    tmpColour.setHex(spec.balls[i].color).toArray(ballColours, i * 3);
  }
  for (let i = count; i < MAX_BALLS; i++) {
    ballData[i * 4 + 3] = 0;
  }
}

setVariantUniforms(VARIANTS.snooker);

/** Tells the ball shader how bright a lit ball is, for the balls seen in reflections. */
export function setLightLevel(level: number): void {
  shared.uLightLevel.value = level;
}

const COMMON_PARS = /* glsl */ `
#define NB ${MAX_BALLS}
uniform vec4 uBalls[NB];
uniform float uBallR;
uniform float uAmbient;
varying vec3 vWp;
// Fraction of the hemisphere round n at p left open by the balls (I. Quilez, sphere occlusion).
float ballOcclusion(vec3 p, vec3 n) {
  float open = 1.0;
  float r2 = uBallR * uBallR;
  for (int i = 0; i < NB; i++) {
    vec4 b = uBalls[i];
    if (b.w <= 0.0) continue;
    vec3 r = b.xyz - p;
    float l2 = dot(r, r);
    float o = max(dot(n, r), 0.0) * r2 / (l2 * sqrt(l2));
    open *= 1.0 - clamp(o, 0.0, 1.0);
  }
  return open;
}
`;

function patchVertex(shader: { vertexShader: string }): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
    .replace(
      '#include <project_vertex>',
      '#include <project_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    );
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

const CLOTH_MARKINGS_PARS = /* glsl */ `
uniform vec2 uTableHalf;
uniform float uLineX;
uniform float uDRadius;
uniform vec2 uSpots[6];
uniform int uSpotCount;
`;

const CLOTH_MARKINGS = /* glsl */ `
{
  vec2 q = vWp.xz;
  float halfWidth = 0.0011;
  float dLine = abs(q.x - uLineX);
  float dArc = (uDRadius > 0.001 && q.x < uLineX)
    ? abs(length(q - vec2(uLineX, 0.0)) - uDRadius)
    : 1.0;
  float d = min(dLine, dArc);
  float inside = step(abs(q.x), uTableHalf.x) * step(abs(q.y), uTableHalf.y);
  float fw = max(fwidth(d), 1e-5);
  float edge = max(halfWidth, fw * 0.85);
  float cov = clamp((halfWidth * 2.0) / max(halfWidth * 2.0, fw * 1.45), 0.34, 1.0);
  float ink = (1.0 - smoothstep(edge - fw * 0.75, edge + fw * 0.75, d)) * cov * inside;
  float ds = 1.0;
  for (int i = 0; i < 6; i++) {
    if (i < uSpotCount) ds = min(ds, length(q - uSpots[i]));
  }
  float fws = max(fwidth(ds), 1e-5);
  float edgeS = max(0.0028, fws * 0.55);
  float covS = clamp(0.0056 / max(0.0056, fws * 1.1), 0.35, 1.0);
  ink = max(ink, (1.0 - smoothstep(edgeS - fws * 0.55, edgeS + fws * 0.55, ds)) * covS * inside);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.8, 0.74), 0.62 * ink);
}
`;

const CLOTH_PALETTE: Record<ClothTheme, { fast: number; pbr: number; sheen: number }> = {
  snookerGreen: { fast: 0x19894a, pbr: 0x137840, sheen: 0x7cdca0 },
  chineseGreen: { fast: 0x168a5c, pbr: 0x117750, sheen: 0x7ee4bc },
  tourBlue: { fast: 0x1b6ca8, pbr: 0x165e94, sheen: 0x7cc4f5 },
};

export function clothMaterial(
  markings: boolean,
  tier: MaterialTier = 'physical',
  textureScale: 0.5 | 1 = 1,
  sharedTex?: SurfaceTextures,
  clothTheme: ClothTheme = 'snookerGreen',
): THREE.Material {
  const palette = CLOTH_PALETTE[clothTheme];
  const tex = sharedTex ?? clothTextures(textureScale, tier !== 'fast');
  if (!sharedTex) {
    tex.map.repeat.set(1 / 0.11, 1 / 0.11);
    tex.normalMap?.repeat.copy(tex.map.repeat);
  }
  const side = markings ? THREE.FrontSide : THREE.DoubleSide;

  if (tier === 'fast') {
    if (!sharedTex) tex.normalMap?.dispose();
    const m = new THREE.MeshLambertMaterial({ color: palette.fast, map: tex.map, side });
    if (markings) {
      composeMaterialShader(m, {
        patchId: 'cloth-fast-markings',
        glslKey: { kind: 'clothFast', markings: true },
        apply: (shader) => {
          Object.assign(shader.uniforms, clothUniforms);
          patchVertex(shader);
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>\nvarying vec3 vWp;\n${CLOTH_MARKINGS_PARS}`)
            .replace('#include <color_fragment>', `#include <color_fragment>\n${CLOTH_MARKINGS}`);
        },
      });
    }
    return m;
  }

  if (tier === 'standard') {
    const sheenCol = new THREE.Color(palette.sheen);
    const m = new THREE.MeshLambertMaterial({
      color: palette.pbr,
      map: tex.map,
      normalMap: tex.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      side,
    });
    composeMaterialShader(m, {
      patchId: 'cloth-standard',
      glslKey: { kind: 'clothStd', markings },
      apply: (shader) => {
        shader.uniforms.uClothSheen = { value: sheenCol };
        if (markings) Object.assign(shader.uniforms, clothUniforms);
        patchVertex(shader);
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>\nvarying vec3 vWp;\nuniform vec3 uClothSheen;\n${markings ? CLOTH_MARKINGS_PARS : ''}`,
          )
          .replace(
            '#include <color_fragment>',
            /* glsl */ `#include <color_fragment>
          float b1 = sin(vWp.x * 2.17 + sin(vWp.z * 1.93)) * 0.5 + 0.5;
          float b2 = sin(vWp.z * 3.41 - vWp.x * 1.37 + b1 * 1.4) * 0.5 + 0.5;
          diffuseColor.rgb *= 0.90 + 0.11 * b1 + 0.07 * b2;
          ${markings ? CLOTH_MARKINGS : ''}`,
          )
          .replace(
            '#include <lights_fragment_end>',
            /* glsl */ `#include <lights_fragment_end>
          {
            ${
              markings
                ? `
            vec2 dEdge = max(uTableHalf - abs(vWp.xz), vec2(0.0));
            float railAO = mix(0.76, 1.0, smoothstep(0.0, 0.065, min(dEdge.x, dEdge.y)));
            reflectedLight.indirectDiffuse *= railAO;
            reflectedLight.directDiffuse *= mix(1.0, railAO, 0.45);`
                : ''
            }
            float ndotv = clamp(dot(geometryNormal, geometryViewDir), 0.0, 1.0);
            float velvet = pow(1.0 - ndotv, 2.5);
            float directLum = max(reflectedLight.directDiffuse.r, max(reflectedLight.directDiffuse.g, reflectedLight.directDiffuse.b));
            float indirectLum = max(reflectedLight.indirectDiffuse.r, max(reflectedLight.indirectDiffuse.g, reflectedLight.indirectDiffuse.b));
            reflectedLight.directDiffuse += uClothSheen * (directLum * velvet * 0.44);
            reflectedLight.indirectDiffuse += uClothSheen * (indirectLum * velvet * 0.34);
          }`,
          )
          .replace('#include <opaque_fragment>', limitRadiance(12));
      },
    });
    return m;
  }

  const m = new THREE.MeshPhysicalMaterial({
    color: palette.pbr,
    map: tex.map,
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.94,
    metalness: 0,
    sheen: 0.7,
    sheenColor: new THREE.Color(palette.sheen),
    sheenRoughness: 0.55,
    envMapIntensity: 1,
    side,
  });
  composeMaterialShader(m, {
    patchId: 'cloth-physical',
    glslKey: { kind: 'clothPhys', markings },
    apply: (shader) => {
      Object.assign(shader.uniforms, shared);
      if (markings) Object.assign(shader.uniforms, clothUniforms);
      patchVertex(shader);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${COMMON_PARS}\n${markings ? CLOTH_MARKINGS_PARS : ''}`)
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
        reflectedLight.indirectDiffuse *= ballOpen;
        reflectedLight.indirectSpecular *= ballOpen;
        sheenSpecularIndirect *= ballOpen;
        reflectedLight.directDiffuse *= mix(1.0, ballOpen, 0.5);`,
        )
        .replace('#include <opaque_fragment>', limitRadiance(12));
    },
  });
  return m;
}

const BALL_PARS = /* glsl */ `
uniform vec3 uBallColours[NB];
uniform float uLightLevel;
// Nearest other ball along the ray: rgb = its shaded colour, a = 1 on a hit.
vec4 traceBalls(vec3 ro, vec3 rd) {
  float best = 1e9;
  int hit = -1;
  float r2 = uBallR * uBallR;
  for (int i = 0; i < NB; i++) {
    vec4 b = uBalls[i];
    if (b.w <= 0.0) continue;
    vec3 oc = ro - b.xyz;
    float half_b = dot(oc, rd);
    float disc = half_b * half_b - dot(oc, oc) + r2;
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

function makeBallMaterial(color: number, map: THREE.Texture, tier: MaterialTier): THREE.Material {
  if (tier === 'fast') {
    return new THREE.MeshPhongMaterial({
      color,
      map,
      specular: 0xe6e0d4,
      shininess: 145,
    });
  }

  if (tier === 'standard') {
    const m = new THREE.MeshStandardMaterial({
      color,
      map,
      roughness: 0.055,
      metalness: 0,
      envMapIntensity: 1.05,
    });
    composeMaterialShader(m, {
      patchId: 'ball-standard',
      glslKey: { kind: 'ballStd' },
      apply: (shader) => {
        shader.uniforms.uAmbient = shared.uAmbient;
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float uAmbient;')
          .replace(
            '#include <lights_fragment_begin>',
            /* glsl */ `material.specularColor = vec3(0.052);
          material.specularColorBlended = vec3(0.052);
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
          float foot = smoothstep(-1.0, -0.25, nW.y);
          vec3 rW = reflect(-vW, nW);
          #ifdef USE_ENVMAP
            radiance *= mix(0.22, 1.0, smoothstep(-0.95, -0.25, rW.y));
            iblIrradiance *= mix(0.20, 1.0, foot) * uAmbient;
          #endif`,
          )
          .replace(
            '#include <lights_fragment_end>',
            /* glsl */ `#include <lights_fragment_end>
          reflectedLight.indirectDiffuse *= mix(0.45, 1.0, foot);`,
          )
          .replace('#include <opaque_fragment>', limitRadiance(10));
      },
    });
    return m;
  }

  const m = new THREE.MeshPhysicalMaterial({
    color,
    map,
    roughness: 0.055,
    metalness: 0,
    ior: 1.58,
    envMapIntensity: 1,
  });
  composeMaterialShader(m, {
    patchId: 'ball-physical',
    glslKey: { kind: 'ballPhys' },
    apply: (shader) => {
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
    },
  });
  return m;
}

export function ballMaterial(index: number, tier: MaterialTier = 'physical'): THREE.Material {
  ballMap.plain ??= ballTexture(false);
  ballMap.marked ??= ballTexture(true);
  const map = index === 0 ? ballMap.marked : ballMap.plain;
  return makeBallMaterial(BALL_COLOR[index], map, tier);
}

export function poolBallMaterial(tier: MaterialTier, map: THREE.Texture): THREE.Material {
  return makeBallMaterial(0xffffff, map, tier);
}

export interface Materials {
  bed: THREE.Material;
  cushion: THREE.Material;
  rail: THREE.Material;
  body: THREE.Material;
  joyGold: THREE.Material;
  joyBadge: THREE.Material;
  brass: THREE.Material;
  leather: THREE.Material;
  pocket: THREE.Material;
  carpet: THREE.Material;
  wallpaper: THREE.Material;
  panel: THREE.Material;
  plaster: THREE.Material;
  darkMetal: THREE.Material;
  glow: THREE.MeshBasicMaterial;
  shade: THREE.MeshBasicMaterial;
  upholstery: THREE.Material;
  cueWood: THREE.Material;
  cueTip: THREE.Material;
  chalk: THREE.Material;
}

/**
 * Every other lit material: attenuates PMREM diffuse IBL (when an envMap is assigned) without crushing
 * HemisphereLight, optionally damps downward bed-green reflections, and limits output radiance.
 */
function lit<T extends THREE.MeshStandardMaterial>(m: T, dampDown = false): T {
  const downClamp = dampDown
    ? /* glsl */ `
        vec3 nW = inverseTransformDirection(geometryNormal, viewMatrix);
        vec3 vW = inverseTransformDirection(geometryViewDir, viewMatrix);
        float upMask = smoothstep(-0.08, 0.28, reflect(-vW, nW).y);
        radiance = mix(vec3(0.032, 0.026, 0.020), radiance, upMask);
        #ifdef USE_CLEARCOAT
          clearcoatRadiance = mix(vec3(0.012, 0.010, 0.008), clearcoatRadiance, upMask);
        #endif`
    : '';
  return composeMaterialShader(m, {
    patchId: 'lit-ibl',
    glslKey: { kind: 'lit', dampDown },
    apply: (shader) => {
      shader.uniforms.uAmbient = shared.uAmbient;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uAmbient;')
        .replace(
          '#include <lights_fragment_maps>',
          /* glsl */ `#include <lights_fragment_maps>
        #ifdef USE_ENVMAP
          iblIrradiance *= uAmbient;${downClamp}
        #endif`,
        )
        .replace('#include <opaque_fragment>', limitRadiance(12));
    },
  });
}

export interface CueShaderOptions {
  readonly attenuateRoomIbl: boolean;
  readonly fiberSheen?: number;
  readonly fiberSheenColor?: number;
}

export function applyCueShaderPatch<T extends THREE.MeshStandardMaterial>(m: T, opts: CueShaderOptions): T {
  const attenuate = opts.attenuateRoomIbl;
  const fiberSheen = opts.fiberSheen ?? 0;
  const hasFiber = fiberSheen > 0;
  const fiberColor = hasFiber ? new THREE.Color(opts.fiberSheenColor ?? 0xffffff) : null;

  return composeMaterialShader(m, {
    patchId: 'cue-surface',
    glslKey: { kind: 'cue', attenuateIbl: attenuate, fiberSheen: hasFiber },
    apply: (shader) => {
      if (attenuate) {
        shader.uniforms.uAmbient = shared.uAmbient;
      }
      if (hasFiber && fiberColor) {
        shader.uniforms.uFiberSheen = { value: fiberSheen };
        shader.uniforms.uFiberSheenColor = { value: fiberColor };
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vCueAxisV;')
          .replace(
            '#include <project_vertex>',
            '#include <project_vertex>\nvCueAxisV = normalize((modelViewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);',
          );
      }

      const fragPars: string[] = [];
      if (attenuate) fragPars.push('uniform float uAmbient;');
      if (hasFiber) {
        fragPars.push('uniform float uFiberSheen;', 'uniform vec3 uFiberSheenColor;', 'varying vec3 vCueAxisV;');
      }
      if (fragPars.length > 0) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <common>',
          `#include <common>\n${fragPars.join('\n')}`,
        );
      }

      if (attenuate) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <lights_fragment_maps>',
          /* glsl */ `#include <lights_fragment_maps>
        #ifdef USE_ENVMAP
          iblIrradiance *= uAmbient;
        #endif`,
        );
      }

      if (hasFiber) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <lights_fragment_end>',
          /* glsl */ `#include <lights_fragment_end>
        {
          vec3 axisV = normalize(vCueAxisV);
          float tDotV = dot(axisV, geometryViewDir);
          float fiberBand = pow(clamp(1.0 - tDotV * tDotV, 0.0, 1.0), 1.6);
          float fresnelPen = 1.0 - pow(1.0 - clamp(dot(geometryNormal, geometryViewDir), 0.0, 1.0), 4.0);
          float grazingLift = 0.35 + 0.65 * pow(clamp(1.0 - abs(dot(geometryNormal, geometryViewDir)), 0.0, 1.0), 1.5);
          vec3 litEnergy = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
          reflectedLight.directSpecular += litEnergy * uFiberSheenColor * (uFiberSheen * fiberBand * fresnelPen * grazingLift * 0.55);
        }`,
        );
      }

      if (attenuate) {
        shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', limitRadiance(12));
      }
    },
  });
}

/**
 * Evaluates the 4 static wall sconces analytically on matte room walls/panels in medium quality,
 * reproducing high-tier club wall ambiance without adding 4 dynamic PointLights to every PBR shader.
 */
function wallSconceLambert(m: THREE.MeshLambertMaterial): THREE.MeshLambertMaterial {
  const sconceVecs = WALL_SCONCE_SPOTS.map(
    ([sx, sy, sz], i) => `vec3 l${i} = vec3(${sx.toFixed(4)}, ${sy.toFixed(4)}, ${sz.toFixed(4)}) - vWp;`,
  ).join('\n          ');
  const sconceDists = WALL_SCONCE_SPOTS.map((_, i) => `float d${i} = max(dot(l${i}, l${i}), 0.04);`).join(
    '\n          ',
  );
  const sconceInvs = WALL_SCONCE_SPOTS.map((_, i) => `float inv${i} = inversesqrt(d${i});`).join('\n          ');
  const sconceAccum = WALL_SCONCE_SPOTS.map(
    (_, i) => `s += max(dot(nW, l${i}), 0.0) * max(1.0 - d${i} * 0.0111, 0.0) * (inv${i} * inv${i} * inv${i});`,
  ).join('\n          ');
  return composeMaterialShader(m, {
    patchId: 'wall-sconce-lambert',
    glslKey: { kind: 'wallSconceLambert' },
    apply: (shader) => {
      patchVertex(shader);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
        .replace(
          '#include <lights_fragment_end>',
          /* glsl */ `#include <lights_fragment_end>
        {
          vec3 nW = inverseTransformDirection(normal, viewMatrix);
          ${sconceVecs}
          ${sconceDists}
          ${sconceInvs}
          float s = 0.0;
          ${sconceAccum}
          reflectedLight.directDiffuse += diffuseColor.rgb * (vec3(1.0, 0.51, 0.22) * (0.987 * s));
        }`,
        );
    },
  });
}

export function createMaterials(
  tier: MaterialTier = 'physical',
  textureScale: 0.5 | 1 = 1,
  clothTheme: ClothTheme = 'snookerGreen',
): Materials {
  const needClothNormal = tier !== 'fast';
  const needRailNormal = tier !== 'fast';
  const needFullNormal = tier === 'physical';
  const cloth = clothTextures(textureScale, needClothNormal);
  cloth.map.repeat.set(1 / 0.11, 1 / 0.11);
  cloth.normalMap?.repeat.copy(cloth.map.repeat);
  const lacquer = lacquerTextures(textureScale, needRailNormal);
  lacquer.map.repeat.set(1 / 0.85, 1 / 0.28);
  lacquer.normalMap?.repeat.copy(lacquer.map.repeat);
  const goldTex = brushedGoldTextures(textureScale, needRailNormal);
  goldTex.map.repeat.set(1 / 0.34, 1 / 0.34);
  goldTex.normalMap?.repeat.copy(goldTex.map.repeat);
  const badgeTex = joyBadgeTexture();
  const walnut = woodTextures(27, 0x2c1409, 0x8a4623, 6, textureScale, needFullNormal);
  walnut.map.repeat.set(1 / 1.3, 1 / 0.5);
  walnut.normalMap?.repeat.copy(walnut.map.repeat);
  const carpet = carpetTextures(textureScale, needFullNormal);
  carpet.map.repeat.set(1 / 0.9, 1 / 0.9);
  carpet.normalMap?.repeat.set(1 / 0.3, 1 / 0.3);
  const paper = wallpaperTexture(textureScale);
  paper.repeat.set(1 / 0.7, 1 / 0.7);
  const cueMaps = acquireCueSurfaceMaps('classic', textureScale, tier === 'physical');
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.96, 0.88).multiplyScalar(1.38) });
  const shade = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1, 0.72, 0.36).multiplyScalar(1.22),
    side: THREE.DoubleSide,
  });

  if (tier === 'fast') {
    return {
      bed: clothMaterial(true, 'fast', textureScale, cloth, clothTheme),
      cushion: clothMaterial(false, 'fast', textureScale, cloth, clothTheme),
      rail: new THREE.MeshPhongMaterial({ color: 0x181a20, map: lacquer.map, specular: 0x484d56, shininess: 90 }),
      body: new THREE.MeshPhongMaterial({ color: 0x14161b, map: lacquer.map, specular: 0x363a42, shininess: 60 }),
      joyGold: new THREE.MeshPhongMaterial({ color: 0xe2b856, map: goldTex.map, specular: 0xffeeb8, shininess: 105 }),
      joyBadge: new THREE.MeshPhongMaterial({ map: badgeTex, specular: 0xffe8a8, shininess: 80 }),
      brass: new THREE.MeshPhongMaterial({ color: 0xd6ac4c, specular: 0xffebb4, shininess: 100 }),
      leather: new THREE.MeshPhongMaterial({
        color: 0x16171b,
        specular: 0x24262c,
        shininess: 30,
        side: THREE.DoubleSide,
      }),
      pocket: new THREE.MeshLambertMaterial({ color: 0x0a0a0c, side: THREE.DoubleSide }),
      carpet: new THREE.MeshLambertMaterial({ map: carpet.map }),
      wallpaper: new THREE.MeshLambertMaterial({ map: paper }),
      panel: new THREE.MeshPhongMaterial({ map: walnut.map, specular: 0x382a20, shininess: 25 }),
      plaster: new THREE.MeshLambertMaterial({ color: 0x1d1713 }),
      darkMetal: new THREE.MeshPhongMaterial({ color: 0x15171b, specular: 0x32363e, shininess: 44 }),
      glow,
      shade,
      upholstery: new THREE.MeshPhongMaterial({ color: 0x5c191e, specular: 0x2a1416, shininess: 22 }),
      cueWood: new THREE.MeshPhongMaterial({
        map: cueMaps.shaftAlbedo,
        normalMap: cueMaps.shaftNormal,
        normalScale: new THREE.Vector2(0.6, 0.6),
        specular: 0x5a4636,
        shininess: 70,
      }),
      cueTip: new THREE.MeshLambertMaterial({ color: 0x8a6a48 }),
      chalk: new THREE.MeshLambertMaterial({ color: 0x2f6fb8 }),
    };
  }

  const grainN = leatherNormal(textureScale);
  grainN.repeat.set(14, 14);

  if (tier === 'standard') {
    return {
      bed: clothMaterial(true, 'standard', textureScale, cloth, clothTheme),
      cushion: clothMaterial(false, 'standard', textureScale, cloth, clothTheme),
      rail: lit(
        new THREE.MeshStandardMaterial({
          map: lacquer.map,
          normalMap: lacquer.normalMap,
          normalScale: new THREE.Vector2(0.12, 0.12),
          roughness: 0.24,
          metalness: 0.05,
          envMapIntensity: 0.54,
        }),
        true,
      ),
      body: lit(
        new THREE.MeshStandardMaterial({
          map: lacquer.map,
          roughness: 0.35,
          metalness: 0.06,
          envMapIntensity: 0.3,
        }),
        true,
      ),
      joyGold: lit(
        new THREE.MeshStandardMaterial({
          color: 0xe4ba58,
          map: goldTex.map,
          normalMap: goldTex.normalMap,
          normalScale: new THREE.Vector2(0.16, 0.16),
          metalness: 0.78,
          roughness: 0.27,
          envMapIntensity: 0.86,
        }),
        true,
      ),
      joyBadge: lit(
        new THREE.MeshStandardMaterial({
          map: badgeTex,
          metalness: 0.38,
          roughness: 0.28,
          envMapIntensity: 0.45,
        }),
        true,
      ),
      brass: lit(
        new THREE.MeshStandardMaterial({
          color: 0xd8ae4c,
          metalness: 0.88,
          roughness: 0.27,
          envMapIntensity: 0.68,
        }),
        true,
      ),
      leather: lit(
        new THREE.MeshStandardMaterial({
          color: 0x16171b,
          roughness: 0.46,
          normalMap: grainN,
          normalScale: new THREE.Vector2(0.55, 0.55),
          side: THREE.DoubleSide,
        }),
      ),
      pocket: new THREE.MeshLambertMaterial({ color: 0x0a0a0c, side: THREE.DoubleSide }),
      carpet: new THREE.MeshLambertMaterial({ map: carpet.map }),
      wallpaper: wallSconceLambert(new THREE.MeshLambertMaterial({ map: paper })),
      panel: wallSconceLambert(new THREE.MeshLambertMaterial({ map: walnut.map })),
      plaster: new THREE.MeshLambertMaterial({ color: 0x1d1713 }),
      darkMetal: lit(new THREE.MeshStandardMaterial({ color: 0x17191d, metalness: 0.48, roughness: 0.4 })),
      glow,
      shade,
      upholstery: new THREE.MeshLambertMaterial({ color: 0x5c191e }),
      cueWood: lit(
        new THREE.MeshStandardMaterial({
          map: cueMaps.shaftAlbedo,
          aoMap: cueMaps.shaftOrm,
          aoMapIntensity: 0.9,
          roughnessMap: cueMaps.shaftOrm,
          roughness: 1.0,
          metalnessMap: cueMaps.shaftOrm,
          metalness: 1.0,
          normalMap: cueMaps.shaftNormal,
          normalScale: new THREE.Vector2(0.85, 0.85),
          envMapIntensity: 0.72,
        }),
      ),
      cueTip: new THREE.MeshLambertMaterial({ color: 0x8a6a48 }),
      chalk: new THREE.MeshLambertMaterial({ color: 0x2f6fb8 }),
    };
  }

  const seatN = leatherNormal(textureScale);
  seatN.repeat.set(5, 5);

  return {
    bed: clothMaterial(true, 'physical', textureScale, cloth, clothTheme),
    cushion: clothMaterial(false, 'physical', textureScale, cloth, clothTheme),
    rail: lit(
      new THREE.MeshPhysicalMaterial({
        map: lacquer.map,
        normalMap: lacquer.normalMap,
        normalScale: new THREE.Vector2(0.12, 0.12),
        roughness: 0.34,
        metalness: 0.04,
        clearcoat: 0.4,
        clearcoatRoughness: 0.26,
        envMapIntensity: 0.28,
      }),
      true,
    ),
    body: lit(
      new THREE.MeshPhysicalMaterial({
        map: lacquer.map,
        normalMap: lacquer.normalMap,
        normalScale: new THREE.Vector2(0.1, 0.1),
        roughness: 0.42,
        metalness: 0.05,
        clearcoat: 0.22,
        clearcoatRoughness: 0.3,
        envMapIntensity: 0.16,
      }),
      true,
    ),
    joyGold: lit(
      new THREE.MeshPhysicalMaterial({
        color: 0xe4ba58,
        map: goldTex.map,
        normalMap: goldTex.normalMap,
        normalScale: new THREE.Vector2(0.16, 0.16),
        metalness: 0.76,
        roughness: 0.28,
        clearcoat: 0.16,
        clearcoatRoughness: 0.28,
        envMapIntensity: 0.76,
      }),
      true,
    ),
    joyBadge: lit(
      new THREE.MeshPhysicalMaterial({
        map: badgeTex,
        metalness: 0.35,
        roughness: 0.34,
        clearcoat: 0.28,
        clearcoatRoughness: 0.26,
        envMapIntensity: 0.3,
      }),
      true,
    ),
    brass: lit(
      new THREE.MeshStandardMaterial({
        color: 0xd4a948,
        metalness: 0.86,
        roughness: 0.32,
        envMapIntensity: 0.48,
      }),
      true,
    ),
    leather: lit(
      new THREE.MeshStandardMaterial({
        color: 0x18181c,
        roughness: 0.46,
        normalMap: grainN,
        normalScale: new THREE.Vector2(0.55, 0.55),
        side: THREE.DoubleSide,
      }),
    ),
    pocket: lit(new THREE.MeshStandardMaterial({ color: 0x0a0a0c, roughness: 0.84, side: THREE.DoubleSide })),
    carpet: lit(
      new THREE.MeshStandardMaterial({
        map: carpet.map,
        normalMap: carpet.normalMap,
        normalScale: new THREE.Vector2(0.8, 0.8),
        roughness: 1,
      }),
    ),
    wallpaper: lit(new THREE.MeshStandardMaterial({ map: paper, roughness: 0.92 })),
    panel: lit(
      new THREE.MeshPhysicalMaterial({
        map: walnut.map,
        normalMap: walnut.normalMap,
        normalScale: new THREE.Vector2(0.28, 0.28),
        roughness: 0.48,
        clearcoat: 0.25,
        clearcoatRoughness: 0.34,
      }),
    ),
    plaster: lit(new THREE.MeshStandardMaterial({ color: 0x1d1713, roughness: 0.95 })),
    darkMetal: lit(new THREE.MeshStandardMaterial({ color: 0x17191d, metalness: 0.52, roughness: 0.38 })),
    glow,
    shade,
    upholstery: lit(
      new THREE.MeshStandardMaterial({
        color: 0x5c191e,
        roughness: 0.48,
        normalMap: seatN,
        normalScale: new THREE.Vector2(0.5, 0.5),
      }),
    ),
    cueWood: lit(
      new THREE.MeshPhysicalMaterial({
        map: cueMaps.shaftAlbedo,
        aoMap: cueMaps.shaftOrm,
        aoMapIntensity: 0.9,
        roughnessMap: cueMaps.shaftOrm,
        roughness: 1.0,
        metalnessMap: cueMaps.shaftOrm,
        metalness: 1.0,
        normalMap: cueMaps.shaftNormal,
        normalScale: new THREE.Vector2(0.85, 0.85),
        clearcoat: 1.0,
        clearcoatMap: cueMaps.shaftClearcoat,
        clearcoatRoughness: 1.0,
        clearcoatRoughnessMap: cueMaps.shaftClearcoat,
        clearcoatNormalMap: cueMaps.shaftClearcoatNormal,
        clearcoatNormalScale: new THREE.Vector2(0.55, 0.55),
        anisotropy: 1.0,
        anisotropyMap: cueMaps.shaftAnisotropy,
        envMapIntensity: 0.78,
      }),
    ),
    cueTip: lit(new THREE.MeshStandardMaterial({ color: 0x8a6a48, roughness: 0.9 })),
    chalk: lit(new THREE.MeshStandardMaterial({ color: 0x2f6fb8, roughness: 1 })),
  };
}

const DISPOSABLE_TEXTURE_KEYS = [
  'map',
  'aoMap',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'clearcoatMap',
  'clearcoatRoughnessMap',
  'clearcoatNormalMap',
  'anisotropyMap',
] as const;

export function disposeMaterials(m: Materials): void {
  const textures = new Set<THREE.Texture>();
  for (const mat of Object.values(m) as THREE.Material[]) {
    const rec = mat as unknown as Record<string, unknown>;
    for (const key of DISPOSABLE_TEXTURE_KEYS) {
      const tex = rec[key];
      if (tex instanceof THREE.Texture && !isSharedCueTexture(tex)) textures.add(tex);
    }
    mat.dispose();
  }
  for (const tex of textures) tex.dispose();
}
