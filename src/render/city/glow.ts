// Light from more lamps than the scene could ever have lights.
//
// A real light is paid for by every pixel on the screen, so there are five of
// them and they follow the rider (lights.ts). A street has a lamp every
// twenty-five metres and a neon sign over every other door. These are only the
// soft part of a light - how much falls on a wall facing this way at this
// distance - which is a line of arithmetic, and enough for walls and pavements.

import * as THREE from 'three';

/** How many reach the shader at once. */
export const GLOWS = 28;
/** Beyond this from the eye a lamp's pool is not worth the arithmetic. */
const REACH = 230;
/** And beyond this from the lamp there is nothing left of it. */
const SPREAD = 26;

export interface Glow {
  at: THREE.Vector3;
  /** Colour times strength. */
  tint: THREE.Vector3;
  /** A street lamp shines down. A sign shines every way. */
  down: boolean;
}

export interface GlowUniforms {
  glowCount: { value: number };
  glowAt: { value: THREE.Vector4[] };
  glowTint: { value: THREE.Vector3[] };
}

export const GLOW_GLSL = /* glsl */ `
uniform int glowCount;
uniform vec4 glowAt[${GLOWS}];
uniform vec3 glowTint[${GLOWS}];
vec3 lampGlow(vec3 at, vec3 facing) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < glowCount; i++) {
    vec3 to = glowAt[i].xyz - at;
    float far = dot(to, to);
    if (far > ${(SPREAD * SPREAD).toFixed(1)}) continue;
    float each = inversesqrt(far + 0.01);
    float fall = 1.0 - far / ${(SPREAD * SPREAD).toFixed(1)};
    float turned = max(0.0, dot(to, facing) * each) * 0.88 + 0.12;
    float under = mix(1.0, smoothstep(0.12, 0.62, to.y * each), glowAt[i].w);
    sum += glowTint[i] * (turned * under * fall * fall / (far + 2.0));
  }
  return sum;
}
`;

export class GlowField {
  readonly uniforms: GlowUniforms = {
    glowCount: { value: 0 },
    glowAt: { value: Array.from({ length: GLOWS }, () => new THREE.Vector4()) },
    glowTint: { value: Array.from({ length: GLOWS }, () => new THREE.Vector3()) },
  };

  private glows: readonly Glow[] = [];
  /** The nearest so far, nearest first, and how far each is. */
  private readonly near: Glow[] = [];
  private readonly gaps = new Float32Array(GLOWS + 1);
  private readonly ahead = new THREE.Vector3();

  setGlows(glows: readonly Glow[]): void {
    this.glows = glows;
    this.uniforms.glowCount.value = 0;
  }

  /**
   * Pick the lamps that matter from here. `lit` are the scene's own lights: a
   * lamp that has one of those is not lit a second time by this.
   */
  update(camera: THREE.Camera, night: number, lit: readonly { position: THREE.Vector3; intensity: number }[], full: number): void {
    const { near, gaps, uniforms, ahead } = this;
    uniforms.glowCount.value = 0;
    if (night <= 0.01) return;
    const eye = camera.position;
    camera.getWorldDirection(ahead);
    let found = 0;
    for (const glow of this.glows) {
      const dx = glow.at.x - eye.x;
      const dz = glow.at.z - eye.z;
      const gap = Math.sqrt(dx * dx + dz * dz);
      // What is behind is out of sight, except for what it throws forward.
      if (gap > REACH || (gap > SPREAD && dx * ahead.x + dz * ahead.z < 0)) continue;
      if (found > GLOWS && gap >= gaps[GLOWS]!) continue;
      // Slid into its place among the few that are kept.
      let i = Math.min(found, GLOWS);
      while (i > 0 && gaps[i - 1]! > gap) {
        gaps[i] = gaps[i - 1]!;
        near[i] = near[i - 1]!;
        i--;
      }
      gaps[i] = gap;
      near[i] = glow;
      if (found <= GLOWS) found++;
    }
    const count = Math.min(GLOWS, found);
    // The last few fade out, so none is switched off while you look at it.
    const edge = found > GLOWS ? gaps[GLOWS]! : REACH;
    for (let i = 0; i < count; i++) {
      const glow = near[i]!;
      let left = 1;
      for (const light of lit) if (light.position.equals(glow.at)) left = 1 - Math.min(1, light.intensity / Math.max(1, full * night));
      const fade = Math.min(1, (edge - gaps[i]!) / (edge * 0.25));
      uniforms.glowAt.value[i]!.set(glow.at.x, glow.at.y, glow.at.z, glow.down ? 1 : 0);
      uniforms.glowTint.value[i]!.copy(glow.tint).multiplyScalar(night * left * fade);
    }
    uniforms.glowCount.value = count;
  }
}

/** Let a material that is not one of the town's own be lit by the lamps too. */
export function litByLamps(material: THREE.MeshStandardMaterial, field: GlowField): void {
  const before = material.onBeforeCompile;
  // Asked now, because left to itself it is the text of whatever is in there.
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    Object.assign(shader.uniforms, field.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLampAt;')
      .replace('#include <fog_vertex>', `#include <fog_vertex>
vec4 lampPoint = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  lampPoint = instanceMatrix * lampPoint;
#endif
vLampAt = (modelMatrix * lampPoint).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vLampAt;\n${GLOW_GLSL}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
reflectedLight.directDiffuse += BRDF_Lambert(material.diffuseColor) * lampGlow(vLampAt, inverseTransformDirection(normal, viewMatrix));`);
  };
  material.customProgramCacheKey = () => `${key}|lamps`;
  material.needsUpdate = true;
}

/** The same for everything in a group: the road, its paint and the land by it. */
export function lampsOnto(groups: readonly THREE.Object3D[], field: GlowField): void {
  // They share materials, and one done twice would be lit twice.
  const done = new Set<THREE.Material>();
  for (const group of groups) {
    group.traverse((o) => {
      const { material } = o as THREE.Mesh;
      if (!(material instanceof THREE.MeshStandardMaterial) || done.has(material)) return;
      done.add(material);
      litByLamps(material, field);
    });
  }
}
