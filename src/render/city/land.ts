// The ground under a city.
//
// Behind the buildings, in the yards and round the back of every roundabout, a
// city is standing on something, and it is not a field. Laying it a piece at a
// time leaves holes wherever two pieces do not quite meet, so the land itself is
// painted: the same mesh, with tarmac on it for as long as the city lasts.

import * as THREE from 'three';
import type { BiomeSegment } from '../../sim/biomes';
import { clamp } from '../../sim/mathx';
import type { GroundSection } from '../ground';

/** Metres past the last building over which it goes back to grass. */
const FADE = 9;

export function paveCities(
  land: readonly GroundSection[], material: THREE.MeshStandardMaterial, tarmac: THREE.Texture, biomes: readonly BiomeSegment[],
): void {
  const cities = biomes.filter((b) => b.kind === 'city');
  for (const { geometry, rows, cols, fromS, step } of land) {
    const paved = new Uint8Array(rows * cols);
    for (let r = 0; r < rows; r++) {
      const s = fromS + r * step;
      const into = cities.reduce((most, c) => Math.max(most, clamp(1 + Math.min(s - c.from, c.to - s) / FADE, 0, 1)), 0);
      if (into > 0) paved.fill(Math.round(into * 255), r * cols, (r + 1) * cols);
    }
    geometry.setAttribute('paved', new THREE.BufferAttribute(paved, 1, true));
  }

  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.townTarmac = { value: tarmac };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float paved;\nvarying float vPaved;\nvarying vec2 vYard;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvPaved = paved;\nvYard = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vPaved;\nvarying vec2 vYard;\nuniform sampler2D townTarmac;')
      .replace('#include <color_fragment>', `#include <color_fragment>
if (vPaved > 0.0) {
  float yardStain = texture2D(townTarmac, vYard / 71.0).g / 0.2;
  vec3 yard = texture2D(townTarmac, vYard / 4.6).rgb * mix(0.85, 1.35, clamp(yardStain, 0.0, 1.0));
  diffuseColor.rgb = mix(diffuseColor.rgb, yard, vPaved);
}`)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(mix(normal, nonPerturbedNormal, vPaved * 0.85));');
  };
  material.customProgramCacheKey = () => `${key}|paved`;
}
