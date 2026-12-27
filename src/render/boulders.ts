// Dresses the low-poly boulders in the same photograph as the cliffs.

import * as THREE from 'three';
import { applyPbr, type PbrSet } from './assets';
import type { LoadedModel } from './models';

/** Copies of the photograph over a boulder's own height. */
const TILES_PER_HEIGHT = 0.4;
/**
 * Paler than the cliff it came off. The road runs toward the sun, so a rider
 * mostly sees a boulder's shaded side, and at the photograph's own brightness
 * that is a lump of coal on the grass.
 */
const STONE = new THREE.Color(1.8, 1.8, 1.8);
/**
 * The kit paints the tops of its rocks as "grass"; here that is moss on stone.
 * Past 1 in green because it multiplies the photograph, and grey stone times
 * anything less comes out as shadow rather than as moss.
 */
const MOSS = new THREE.Color(0.85, 1.25, 0.4);

/**
 * Lay a texture on each facet from whichever of three directions it faces most
 * squarely. The kit's own coordinates point at flat colours, so they are no use
 * for a picture, and a boulder's facets have hard edges to hide the joins in.
 */
function projectFacets(geo: THREE.BufferGeometry, scale: number): void {
  const at = geo.getAttribute('position');
  const uv = new Float32Array(at.count * 2);
  const corners = [0, 1, 2].map(() => new THREE.Vector3());
  const facing = new THREE.Vector3();
  const facet = new THREE.Triangle(corners[0], corners[1], corners[2]);
  for (let i = 0; i < at.count; i += 3) {
    corners.forEach((v, k) => v.fromBufferAttribute(at, i + k));
    facet.getNormal(facing);
    const x = Math.abs(facing.x);
    const y = Math.abs(facing.y);
    const z = Math.abs(facing.z);
    corners.forEach((v, k) => {
      const [across, up] = y >= x && y >= z ? [v.x, v.z] : x >= z ? [v.z, v.y] : [v.x, v.y];
      uv[(i + k) * 2] = across * scale;
      uv[(i + k) * 2 + 1] = up * scale;
    });
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/**
 * A copy of the model in stone. The geometry and materials are new, and the
 * caller's to dispose of; the textures belong to whoever loaded them.
 */
export function stoneBoulder(model: LoadedModel, rock: PbrSet): LoadedModel {
  return {
    ...model,
    parts: model.parts.map((part) => {
      const geometry = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
      geometry.applyMatrix4(part.matrix);
      projectFacets(geometry, TILES_PER_HEIGHT / model.size.y);
      const material = applyPbr(new THREE.MeshStandardMaterial(), rock);
      material.color.copy(part.material.name === 'grass' ? MOSS : STONE);
      return { geometry, material, matrix: new THREE.Matrix4() };
    }),
  };
}
