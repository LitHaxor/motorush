// Broad patches of drier and greener ground, laid over the photographed
// textures. A photo tiled every few metres shows its grid the moment you can
// see fifty of them at once; the eye stops finding it once the ground also
// varies on a scale that has nothing to do with the tile.
//
// The noise is baked into one small texture rather than worked out per pixel:
// the ground fills half the screen, and phones have to draw it too.
//
// The same pass puts bare rock on anything too steep for grass.

import * as THREE from 'three';
import { makeNoise } from '../sim/noise';
import { clamp } from '../sim/mathx';
import type { PbrSet } from './assets';

type Rgb = readonly [number, number, number];

/** What the ground colour is multiplied by at either extreme. */
export interface PatchTint {
  low: Rgb;
  high: Rgb;
  /** How much of the sky it mirrors at a glance, against a flat board. */
  sheen: number;
}

export const PATCH_TINTS = {
  /**
   * Deep and damp in the hollows, lighter on the rises. The photograph is of turf
   * from straight above in flat light, where most of what you see is dead leaf,
   * and it averages out at tan. Land seen from a bike is living blades, so nearly
   * all of the red comes out and most of the green stays.
   */
  grass: { low: [0.1, 0.34, 0.12], high: [0.22, 0.56, 0.22], sheen: 0.15 },
  /** Damp gravel to dusty, and as bright as it was on the whole. */
  gravel: { low: [0.78, 0.77, 0.76], high: [1.24, 1.23, 1.2], sheen: 1 },
} satisfies Record<string, PatchTint>;

/** One tile of layered noise, a byte per pixel, that repeats without a seam. */
export function bakePatches(seed: number, size: number): Uint8Array<ArrayBuffer> {
  const layers = [8, 16, 32].map((cells, i) => ({
    cells,
    weight: [0.6, 0.28, 0.16][i]!,
    noise: makeNoise(seed + i, cells),
  }));
  const px = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0;
      for (const { cells, weight, noise } of layers) {
        v += weight * noise.at((x / size) * cells, (y / size) * cells);
      }
      px[y * size + x] = Math.round(clamp(0.5 + v * 0.9, 0, 1) * 255);
    }
  }
  return px;
}

export function makePatchTexture(seed: number, size = 128): THREE.DataTexture {
  const tex = new THREE.DataTexture(bakePatches(seed, size), size, size, THREE.RedFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * How upright the ground has to be before the grass gives out, as the upward
 * part of its normal: 1 is level, 0 is a sheer wall. The change comes at about
 * thirty-seven degrees, quickly: a slow fade looks like paint, not like turf
 * with stone under it.
 */
const ROCK_FROM = 0.84;
const ROCK_TO = 0.76;

/** Whether ground facing this way is more rock than grass. */
export const isRocky = (up: number): boolean => up < (ROCK_FROM + ROCK_TO) / 2;

/** How far the turf has withered here, from the same patches. */
export const DRYNESS = '(smoothstep(0.58, 0.85, patchAt) * 0.45)';

/**
 * Lay the patches over a ground material, and rock over the steep parts of it
 * if `rock` is given, and withered turf over the bleached ones if `dry` is. Patches are placed by world position, so they run
 * straight across the joins between verge, shoulder and median. Rock needs the
 * geometry to carry `rockUv` (see `addRockUvs`).
 */
export function patchGround(
  material: THREE.MeshStandardMaterial,
  patches: THREE.Texture,
  tint: PatchTint,
  rock: PbrSet | null = null,
  dry: THREE.Texture | null = null,
): void {
  // A define rather than a branch in the text: three shares one compiled shader
  // between materials it cannot tell apart, and it can tell these apart.
  if (rock) material.defines = { ...material.defines, GROUND_ROCK: '' };
  if (dry) material.defines = { ...material.defines, GROUND_DRY: '' };

  material.onBeforeCompile = (shader) => {
    shader.uniforms.patchMap = { value: patches };
    shader.uniforms.patchLow = { value: new THREE.Vector3(...tint.low) };
    shader.uniforms.patchHigh = { value: new THREE.Vector3(...tint.high) };
    shader.uniforms.patchSheen = { value: tint.sheen };
    if (dry) shader.uniforms.dryMap = { value: dry };
    if (rock) {
      shader.uniforms.rockMap = { value: rock.map };
      shader.uniforms.rockNormalMap = { value: rock.normalMap };
      shader.uniforms.rockArmMap = { value: rock.armMap };
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec2 vGround;
#ifdef GROUND_ROCK
  attribute vec2 rockUv;
  varying vec2 vRockUv;
  varying float vUp;
#endif`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vGround = (modelMatrix * vec4(transformed, 1.0)).xz;
#ifdef GROUND_ROCK
  vRockUv = rockUv;
  vUp = normalize(mat3(modelMatrix) * normal).y;
#endif`);
    // Patches are read twice, at sizes that share no common multiple worth the
    // name, so they never show a grid of their own. They also decide where the
    // rock breaks through, or its edge would be a contour line.
    //
    // Rock is only sampled where there is some: most of the ground is not
    // steep, and it fills half the screen. Reading a texture inside a branch
    // needs its gradients worked out beforehand, hence textureGrad.
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vGround;
uniform sampler2D patchMap;
uniform vec3 patchLow;
uniform vec3 patchHigh;
uniform float patchSheen;
#ifdef GROUND_DRY
  uniform sampler2D dryMap;
#endif
#ifdef GROUND_ROCK
  varying vec2 vRockUv;
  varying float vUp;
  uniform sampler2D rockMap;
  uniform sampler2D rockNormalMap;
  uniform sampler2D rockArmMap;
#endif`)
      .replace('#include <map_fragment>', `#include <map_fragment>
float patchAt = texture2D(patchMap, vGround / 331.0).r * 0.6
  + texture2D(patchMap, vGround.yx / 59.0).r * 0.4;
#ifdef GROUND_DRY
  diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(dryMap, vGround / 3.7).rgb, ${DRYNESS});
#endif
diffuseColor.rgb *= mix(patchLow, patchHigh, patchAt);
#ifdef GROUND_ROCK
  float rock = 1.0 - smoothstep(${ROCK_TO}, ${ROCK_FROM}, vUp + (patchAt - 0.5) * 0.36);
  vec2 rockDx = dFdx(vRockUv);
  vec2 rockDy = dFdy(vRockUv);
  vec3 rockArm = vec3(1.0, 1.0, 0.0);
  if (rock > 0.0) {
    rockArm = textureGrad(rockArmMap, vRockUv, rockDx, rockDy).rgb;
    vec3 stone = textureGrad(rockMap, vRockUv, rockDx, rockDy).rgb;
    diffuseColor.rgb = mix(diffuseColor.rgb, stone * rockArm.r * mix(0.8, 1.2, patchAt), rock);
  }
#endif`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
#ifdef GROUND_ROCK
  roughnessFactor = mix(roughnessFactor, rockArm.g, rock);
  metalnessFactor *= 1.0 - rock;
#endif`)
      // Nothing with blades on it is flat enough to shine. Left alone, a bank seen
      // edge on is the colour of the sky and not of grass.
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
#ifdef GROUND_ROCK
  float sheen = mix(patchSheen, 1.0, rock);
#else
  float sheen = patchSheen;
#endif
material.specularColor *= sheen;
material.specularF90 *= sheen;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
#if defined(GROUND_ROCK) && defined(USE_NORMALMAP_TANGENTSPACE)
  mat3 rockFrame = getTangentFrame(-vViewPosition, nonPerturbedNormal, vRockUv);
  if (rock > 0.0) {
    vec3 relief = directionAt(textureGrad(rockNormalMap, vRockUv, rockDx, rockDy).xyz);
    // Softened: at full depth a cliff facing away from a low sun catches it in
    // bright flecks, which glitter as you ride past.
    relief.xy *= 0.6;
    normal = normalize(mix(normal, normalize(rockFrame * relief), rock));
  }
#endif`);
  };
}
