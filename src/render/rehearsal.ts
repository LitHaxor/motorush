// One of every kind of thing on the course, drawn where nobody will see it.
//
// How to draw a thing is settled the first time one like it is drawn, and it is
// settled twice over. Three writes the shader, which it can be asked to do ahead of
// time. Then the driver finishes that shader off for the shape, the copies and the
// picture it is being drawn into, and nothing but drawing will make it. On a machine
// that has not done it before each one takes the better part of a tenth of a second,
// and they came up one at a time: the first tree to throw a shadow, the first
// roundabout, the first street. So all of them are drawn once, behind the loading
// screen.

import * as THREE from 'three';
import { UNREFLECTED } from './water';

/** Layers that nothing is on but what is being rehearsed, and what of that a lake shows. */
const STAGE = 30;
const REFLECTED = 29;

type Drawn = THREE.InstancedMesh<THREE.BufferGeometry, THREE.Material | THREE.Material[]>;

/** Alike in this, and two things are drawn in exactly the same way. */
function kindOf(o: THREE.Object3D): string | null {
  const { geometry, material, customDepthMaterial, instanceColor, castShadow, isInstancedMesh } = o as Drawn;
  if (!geometry?.attributes || !material) return null;
  const shape = Object.entries(geometry.attributes).map(([name, a]) => {
    const { stride = 0 } = (a as THREE.InterleavedBufferAttribute).data ?? {};
    const { offset = 0 } = a as THREE.InterleavedBufferAttribute;
    return `${name} ${a.array.constructor.name} ${a.itemSize} ${a.normalized} ${stride} ${offset}`;
  });
  return [
    o.type, o.layers.mask, [material].flat().map((m) => m.uuid), customDepthMaterial?.uuid, castShadow, isInstancedMesh,
    !!instanceColor, shape,
  ].join();
}

/**
 * Put the first of each kind on the stage, wherever it is and whether or not it is
 * being drawn, for as long as `draw` takes. `draw` is given two cameras, too far off
 * to see any of it: one is shown all of them and nothing else, and the other those
 * that would be seen in a lake.
 */
export function rehearse(
  scene: THREE.Scene, draw: (all: THREE.PerspectiveCamera, reflected: THREE.PerspectiveCamera) => void,
): void {
  const all = new THREE.PerspectiveCamera(1, 1, 0.1, 0.2);
  all.position.y = 20_000;
  all.updateMatrixWorld();
  const reflected = all.clone();
  all.layers.set(STAGE);
  reflected.layers.set(REFLECTED);

  const undo: (() => void)[] = [];
  const met = new Set<string>();
  scene.traverse((o) => {
    const { isLight } = o as THREE.Light;
    const kind = kindOf(o);
    if (!isLight && (!kind || met.has(kind))) return;
    const { mask } = o.layers;
    undo.push(() => { o.layers.mask = mask; });
    // A lamp off the stage would be a lamp out, and a shader for a dark place.
    o.layers.enable(STAGE);
    if (isLight || mask !== 1 << UNREFLECTED) o.layers.enable(REFLECTED);
    if (!kind) return;
    met.add(kind);

    const mesh = o as Drawn;
    const { frustumCulled, count, onBeforeRender, onBeforeShadow, onAfterShadow } = mesh;
    const geometry = mesh.geometry as THREE.InstancedBufferGeometry;
    const { instanceCount } = geometry;
    undo.push(() => {
      Object.assign(o, { frustumCulled, onBeforeRender, onBeforeShadow, onAfterShadow });
      if (mesh.isInstancedMesh) mesh.count = count;
      if (geometry.isInstancedBufferGeometry) geometry.instanceCount = instanceCount;
    });
    o.frustumCulled = false;
    // None of a thing is not a drawing of it. Some of them settle how many there
    // are to be at the last moment, and are not to be asked.
    if (mesh.isInstancedMesh) mesh.count = Math.max(1, count);
    if (geometry.isInstancedBufferGeometry) geometry.instanceCount = Math.max(1, instanceCount);
    o.onBeforeRender = () => {};
    o.onAfterShadow = () => {};
    // Three draws most shadows with one material between them, and only looks again
    // at which shader that wants when one copy follows many or the other way about.
    // Each of these is to have its own.
    o.onBeforeShadow = (...args) => { (args[5] as THREE.Material).needsUpdate = true; };
    for (let up: THREE.Object3D | null = o; up; up = up.parent) {
      if (up.visible) continue;
      const hidden = up;
      hidden.visible = true;
      undo.push(() => { hidden.visible = false; });
    }
  });
  try {
    draw(all, reflected);
  } finally {
    // Last first, since two of them may have shared a shape.
    for (const back of undo.reverse()) back();
  }
}
