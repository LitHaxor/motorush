// Hiding what the fog has already swallowed.

import * as THREE from 'three';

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

/**
 * Cut a long strip into so many lengths, each with bounds of its own.
 *
 * A strip that runs the whole course has a sphere round it kilometres across, which
 * is in view whichever way anybody looks, so all seven kilometres were drawn to show
 * the three hundred metres in front. The lengths share every corner with the whole
 * and only divide up its triangles, so there is nothing more to keep and no seam.
 */
export function inLengths(whole: THREE.BufferGeometry, wanted: number): THREE.BufferGeometry[] {
  const { index } = whole;
  const triangles = index ? index.count / 3 : 0;
  const pieces = Math.min(Math.round(wanted), triangles);
  if (!index || pieces < 2) return [whole];
  const position = whole.getAttribute('position');
  const corner = new THREE.Vector3();
  const box = new THREE.Box3();
  return Array.from({ length: pieces }, (_, i) => {
    const from = Math.floor((i * triangles) / pieces) * 3;
    const to = Math.floor(((i + 1) * triangles) / pieces) * 3;
    const piece = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(whole.attributes)) piece.setAttribute(name, a);
    piece.setIndex(new THREE.BufferAttribute(index.array.slice(from, to), 1));
    box.makeEmpty();
    for (let k = from; k < to; k++) box.expandByPoint(corner.fromBufferAttribute(position, index.getX(k)));
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    // Round the corners themselves, not the box they fit in.
    sphere.radius = 0;
    for (let k = from; k < to; k++) {
      sphere.radius = Math.max(sphere.radius, corner.fromBufferAttribute(position, index.getX(k)).distanceTo(sphere.center));
    }
    piece.boundingSphere = sphere;
    return piece;
  });
}
