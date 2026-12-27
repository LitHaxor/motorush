// The one material everything solid in a town is made with: kerbs, cornices,
// benches, roofs, railings. Which photograph a corner wears, what colour it comes
// out, how shiny it is and whether it lights up at night are all in the geometry
// (shape.ts), so none of those is a reason to stop and change material.

import * as THREE from 'three';
import type { Soaking } from '../weather';
import { GLOW_GLSL, type GlowField } from './glow';
import { FIRST_PROP, SKIN_MEANS } from './skins';

export interface SkinTextures {
  colour: THREE.Texture;
  /** Which way it faces, in red and green. */
  bumps: THREE.Texture;
  /** How rough it is. Read it with `blueOf`: held in full it is the blue of `bumps`. */
  rough: THREE.Texture;
  propColour: THREE.Texture;
  propBumps: THREE.Texture;
  propRough: THREE.Texture;
}

const VERTEX = /* glsl */ `
attribute vec4 skin;
attribute vec4 tint;
varying vec2 vSkinUv;
flat varying vec4 vSkin;
varying vec3 vTint;
varying vec3 vAt;
varying float vLevel;
`;

const FRAGMENT = /* glsl */ `
uniform sampler2DArray skinColour;
uniform sampler2DArray skinBumps;
uniform sampler2DArray skinRough;
uniform sampler2DArray propColour;
uniform sampler2DArray propBumps;
uniform sampler2DArray propRough;
uniform vec3 skinMean[${SKIN_MEANS.length}];
uniform float nightLevel;
uniform vec3 streetLight;
varying vec2 vSkinUv;
flat varying vec4 vSkin;
varying vec3 vTint;
varying vec3 vAt;
varying float vLevel;
uniform float wet;
uniform sampler2D hollows;
${GLOW_GLSL}
/** Bumps from a picture, on a surface that was never told which way it lies. */
vec3 bumped(vec3 n, vec3 bump, vec3 eye, vec2 uv) {
  vec3 q0 = dFdx(eye), q1 = dFdy(eye);
  vec2 st0 = dFdx(uv), st1 = dFdy(uv);
  vec3 q1p = cross(q1, n), q0p = cross(n, q0);
  vec3 t = q1p * st0.x + q0p * st1.x;
  vec3 b = q1p * st0.y + q0p * st1.y;
  float det = max(dot(t, t), dot(b, b));
  float scale = det == 0.0 ? 0.0 : inversesqrt(det);
  return normalize(t * (bump.x * scale) + b * (bump.y * scale) + n * bump.z);
}
`;

const MAP = /* glsl */ `
int layer = int(vSkin.x + 0.5);
vec2 skinDx = dFdx(vSkinUv), skinDy = dFdy(vSkinUv);
vec3 skinBump;
if (layer >= ${FIRST_PROP}) {
  vec4 picture = textureGrad(propColour, vec3(vSkinUv, float(layer - ${FIRST_PROP})), skinDx, skinDy);
  if (picture.a < 0.45) discard;
  diffuseColor.rgb = picture.rgb * vTint;
  skinBump.xy = textureGrad(propBumps, vec3(vSkinUv, float(layer - ${FIRST_PROP})), skinDx, skinDy).xy;
  skinBump.z = blueOf(textureGrad(propRough, vec3(vSkinUv, float(layer - ${FIRST_PROP})), skinDx, skinDy));
} else {
  diffuseColor.rgb = textureGrad(skinColour, vec3(vSkinUv, float(layer)), skinDx, skinDy).rgb / skinMean[layer] * vTint;
  skinBump.xy = textureGrad(skinBumps, vec3(vSkinUv, float(layer)), skinDx, skinDy).xy;
  skinBump.z = blueOf(textureGrad(skinRough, vec3(vSkinUv, float(layer)), skinDx, skinDy));
}
diffuseColor.rgb = min(diffuseColor.rgb, vec3(0.92));
`;

/** What every one of the town's own materials is told. */
export interface TownUniforms {
  skins: SkinTextures;
  glow: GlowField;
  /** 0 by day to 1 with every lamp on. */
  night: { value: number };
  /** What comes off the street and the sky onto a wall. */
  street: { value: THREE.Color };
  /** How wet it is, and where the ground dips, which is where water lies. */
  soaking: Soaking;
  hollows: THREE.Texture;
}

export function solidMaterial({ skins, glow, night, street, soaking, hollows }: TownUniforms): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, glow.uniforms, {
      skinColour: { value: skins.colour },
      skinBumps: { value: skins.bumps },
      skinRough: { value: skins.rough },
      propColour: { value: skins.propColour },
      propBumps: { value: skins.propBumps },
      propRough: { value: skins.propRough },
      skinMean: { value: SKIN_MEANS.map((m) => new THREE.Vector3(m[0], m[1], m[2])) },
      nightLevel: night,
      streetLight: street,
      wet: soaking.wet,
      hollows: { value: hollows },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vSkinUv = uv;
vSkin = skin;
vLevel = normal.y;
vTint = tint.rgb * tint.rgb;
#ifdef USE_INSTANCING
  vAt = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#else
  vAt = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAGMENT}`)
      .replace('#include <map_fragment>', MAP)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = clamp(skinBump.z * vSkin.y / 127.5, 0.06, 1.0);
// Rain lies on what is level. The same patches as on the road, so a puddle does
// not stop at the kerb; see weather.ts, and post.ts for what the alpha is for.
float soaked = wet * smoothstep(0.75, 0.95, vLevel) * step(float(layer), ${FIRST_PROP - 0.5});
float lying = 0.0;
if (soaked > 0.0) {
  float hollow = texture2D(hollows, vAt.xz / 23.0).r * 0.55 + texture2D(hollows, vAt.zx / 7.3).r * 0.45;
  lying = smoothstep(0.62 - wet * 0.12, 0.72 - wet * 0.08, hollow) * smoothstep(0.35, 0.8, wet);
  diffuseColor.rgb *= mix(1.0, 0.55, soaked) * mix(1.0, 0.75, lying);
  roughnessFactor = mix(mix(roughnessFactor, 0.36, soaked * 0.8), 0.06, lying * soaked);
}`)
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSkin.z / 255.0;')
      .replace('#include <normal_fragment_maps>', 'normal = bumped(normal, vec3((skinBump.xy * 2.0 - 1.0) * 0.9, 1.0), -vViewPosition, vSkinUv);\nnormal = normalize(mix(normal, nonPerturbedNormal, clamp(soaked * 0.5 + lying, 0.0, 1.0)));')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = vTint * (vSkin.w / 255.0) * mix(0.03, 9.0, nightLevel);')
      // As in facade.ts: nothing facing away from the sun is lit by the bumps in it.
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(
        'getDirectionalLightInfo( directionalLight, directLight );',
        'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= smoothstep(0.0, 0.08, dot(nonPerturbedNormal, directLight.direction));',
      ))
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
vec3 worldFacing = inverseTransformDirection(normal, viewMatrix);
if (glowCount > 0) reflectedLight.directDiffuse += BRDF_Lambert(material.diffuseColor) * lampGlow(vAt, worldFacing);
// What the street gives back, to anything that is not looking at the sky.
reflectedLight.indirectDiffuse += BRDF_Lambert(material.diffuseColor) * streetLight * (0.3 - 0.24 * max(0.0, worldFacing.y));`)
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a = 1.0 - soaked * (0.42 + 0.58 * lying);');
  };
  material.customProgramCacheKey = () => 'town-solid';
  return material;
}
