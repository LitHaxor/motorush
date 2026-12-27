// Hiding what the fog has already swallowed.

import type * as THREE from 'three';

export type DistanceCull = (cameraX: number, cameraZ: number, radius: number) => void;

/**
 * Frustum culling alone will not do this: the view is a long thin cone, so a
 * tree four kilometres up the road sits squarely inside it and draws in full.
 *
 * `reach` shortens the distance for things too small to see from far off.
 */
export function cullByDistance(
  meshes: readonly (THREE.Mesh | THREE.InstancedMesh)[],
  reach = Infinity,
): DistanceCull {
  // Read once, so the per-frame cost is a flat loop over numbers.
  const spheres = meshes.map((m) => {
    const owner = 'isInstancedMesh' in m ? m : m.geometry;
    if (!owner.boundingSphere) owner.computeBoundingSphere();
    return owner.boundingSphere!;
  });
  return (cameraX, cameraZ, radius) => {
    const far = Math.min(radius, reach);
    for (let i = 0; i < meshes.length; i++) {
      const { center, radius: own } = spheres[i];
      const dx = center.x - cameraX;
      const dz = center.z - cameraZ;
      // The mesh's own radius extends its reach, so nothing pops while part of
      // it is still in the clear.
      const limit = far + own;
      meshes[i].visible = dx * dx + dz * dz <= limit * limit;
    }
  };
}
