// The same thing with fewer triangles, for when it is small on the screen, and
// fewer copies of it for the shadows.

import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';

/** How far off a shadow can still land somewhere that is being shadowed. */
export const SHADOWS_WITHIN = 82;

export const simplifierReady = (): Promise<void> => MeshoptSimplifier.ready;

/**
 * A rougher cut of a shape: the same corners, joined up by fewer triangles. It
 * shares every buffer but the list of triangles, so it costs next to nothing.
 */
export function coarser(geometry: THREE.BufferGeometry, wanted: number, error: number): THREE.BufferGeometry | null {
  const { index } = geometry;
  const triangles = Math.round(wanted);
  if (!MeshoptSimplifier.supported || !index || index.count <= triangles * 4) return null;
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const n = position.count;
  const at = new Float32Array(n * 3);
  const facing = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    at[i * 3] = position.getX(i);
    at[i * 3 + 1] = position.getY(i);
    at[i * 3 + 2] = position.getZ(i);
    facing[i * 3] = normal.getX(i);
    facing[i * 3 + 1] = normal.getY(i);
    facing[i * 3 + 2] = normal.getZ(i);
  }
  const all = Uint32Array.from(index.array);
  let [kept] = MeshoptSimplifier.simplifyWithAttributes(
    all, at, 3, facing, 3, [0.25, 0.25, 0.25], null, triangles * 3, error, ['Permissive'],
  );
  // Leaves and slats have nothing to collapse into. Thin them out instead.
  if (kept.length > triangles * 6) [kept] = MeshoptSimplifier.simplifySloppy(all, at, 3, null, triangles * 3, error * 2);
  if (!kept.length) return null;
  const out = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) out.setAttribute(name, attribute);
  out.setIndex(new THREE.BufferAttribute(kept, 1));
  out.boundingSphere = geometry.boundingSphere;
  return out;
}

/**
 * Throw shadows from only the first few copies. They have to be sorted so that
 * the near ones come first. The map covers sixty metres of ground, and a chair a
 * quarter of a kilometre up the road was being drawn into it for nothing.
 */
export class ShadowCount {
  near = 0;
  constructor(mesh: THREE.InstancedMesh) {
    let all = 0;
    mesh.onBeforeShadow = () => {
      all = mesh.count;
      mesh.count = Math.min(all, this.near);
    };
    mesh.onAfterShadow = () => { mesh.count = all; };
  }
}

/**
 * Room for so many copies. Three fills every one of them in as it makes them,
 * which for a town is a hundredth of a second spent writing numbers that are
 * about to be written over.
 */
export function copies(
  geometry: THREE.BufferGeometry, material: THREE.Material, count: number, colours: boolean,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, 1);
  mesh.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(count * 16), 16);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  if (colours) {
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3).fill(1), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }
  mesh.count = 0;
  mesh.receiveShadow = true;
  // Which ones to draw is worked out from where the eye is.
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Write down one copy of something standing upright: turned by an angle whose cosine
 * and sine these are, both already times its size, and `tall` times as high.
 */
export function stand(
  out: THREE.TypedArray, from: number, c: number, s: number, tall: number, at: { x: number; y: number; z: number },
): void {
  out[from] = c;
  out[from + 1] = 0;
  out[from + 2] = -s;
  out[from + 3] = 0;
  out[from + 4] = 0;
  out[from + 5] = tall;
  out[from + 6] = 0;
  out[from + 7] = 0;
  out[from + 8] = s;
  out[from + 9] = 0;
  out[from + 10] = c;
  out[from + 11] = 0;
  out[from + 12] = at.x;
  out[from + 13] = at.y;
  out[from + 14] = at.z;
  out[from + 15] = 1;
}
