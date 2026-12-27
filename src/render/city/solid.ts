// The one material everything solid in a town is made with: kerbs, cornices,
// benches, roofs, railings. Which photograph a corner wears, what colour it comes
// out, how shiny it is and whether it lights up at night are all in the geometry
// (shape.ts), so none of those is a reason to stop and change material.

import * as THREE from 'three';
import { GLOW_GLSL, type GlowField } from './glow';
import { FIRST_PROP, SKIN_MEANS } from './skins';

export interface SkinTextures {
  colour: THREE.DataArrayTexture;
  /** Which way it faces in red and green, how rough it is in blue. */
  bumps: THREE.DataArrayTexture;
  propColour: THREE.DataArrayTexture;
  propBumps: THREE.DataArrayTexture;
}

const VERTEX = /* glsl */ `
attribute vec4 skin;
attribute vec4 tint;
varying vec2 vSkinUv;
flat varying vec4 vSkin;
varying vec3 vTint;
varying vec3 vAt;
`;

const FRAGMENT = /* glsl */ `
uniform sampler2DArray skinColour;
uniform sampler2DArray skinBumps;
uniform sampler2DArray propColour;
uniform sampler2DArray propBumps;
uniform vec3 skinMean[${SKIN_MEANS.length}];
uniform float nightLevel;
uniform vec3 streetLight;
varying vec2 vSkinUv;
flat varying vec4 vSkin;
varying vec3 vTint;
varying vec3 vAt;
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
  skinBump = textureGrad(propBumps, vec3(vSkinUv, float(layer - ${FIRST_PROP})), skinDx, skinDy).xyz;
} else {
  diffuseColor.rgb = textureGrad(skinColour, vec3(vSkinUv, float(layer)), skinDx, skinDy).rgb / skinMean[layer] * vTint;
  skinBump = textureGrad(skinBumps, vec3(vSkinUv, float(layer)), skinDx, skinDy).xyz;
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
}

export function solidMaterial({ skins, glow, night, street }: TownUniforms): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, glow.uniforms, {
      skinColour: { value: skins.colour },
      skinBumps: { value: skins.bumps },
      propColour: { value: skins.propColour },
      propBumps: { value: skins.propBumps },
      skinMean: { value: SKIN_MEANS.map((m) => new THREE.Vector3(m[0], m[1], m[2])) },
      nightLevel: night,
      streetLight: street,
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vSkinUv = uv;
vSkin = skin;
vTint = tint.rgb * tint.rgb;
#ifdef USE_INSTANCING
  vAt = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#else
  vAt = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAGMENT}`)
      .replace('#include <map_fragment>', MAP)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(skinBump.z * vSkin.y / 127.5, 0.06, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSkin.z / 255.0;')
      .replace('#include <normal_fragment_maps>', 'normal = bumped(normal, vec3((skinBump.xy * 2.0 - 1.0) * 0.9, 1.0), -vViewPosition, vSkinUv);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = vTint * (vSkin.w / 255.0) * mix(0.03, 9.0, nightLevel);')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
vec3 worldFacing = inverseTransformDirection(normal, viewMatrix);
if (glowCount > 0) reflectedLight.directDiffuse += BRDF_Lambert(material.diffuseColor) * lampGlow(vAt, worldFacing);
// What the street gives back, to anything that is not looking at the sky.
reflectedLight.indirectDiffuse += BRDF_Lambert(material.diffuseColor) * streetLight * (0.95 - 0.7 * max(0.0, worldFacing.y));`);
  };
  material.customProgramCacheKey = () => 'town-solid';
  return material;
}
