// Pushing bodywork in.
//
// A car's body is one shape of nine thousand points, shared by every car like it.
// The first knock gives this one points of its own - only the points and which
// way they face, everything else about it stays shared - and each knock moves the
// ones within reach. It has to be quick: it happens in the same frame as the crash.

import * as THREE from 'three';

/** A copy of a shape that can be bent without bending the one it came from. */
export function ownShape(shared: THREE.BufferGeometry): THREE.BufferGeometry {
  const own = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(shared.attributes)) {
    own.setAttribute(name, name === 'position' || name === 'normal' ? plain(attribute) : attribute);
  }
  own.setIndex(shared.index);
  for (const g of shared.groups) own.addGroup(g.start, g.count, g.materialIndex);
  own.boundingBox = shared.boundingBox;
  own.boundingSphere = shared.boundingSphere;
  return own;
}

/**
 * Finished with a copy. What it shares is let go of first: disposing of a shape
 * takes its buffers off the graphics card, and those are every other car's too.
 */
export function letGo(own: THREE.BufferGeometry): void {
  for (const name of Object.keys(own.attributes)) {
    if (name !== 'position' && name !== 'normal') own.deleteAttribute(name);
  }
  own.setIndex(null);
  own.dispose();
}

/** The numbers themselves, however they were packed. */
function plain(from: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  if (from.array instanceof Float32Array && !('data' in from)) {
    return new THREE.BufferAttribute(from.array.slice(), 3).setUsage(THREE.DynamicDrawUsage);
  }
  const out = new Float32Array(from.count * 3);
  for (let i = 0; i < from.count; i++) {
    out[i * 3] = from.getX(i);
    out[i * 3 + 1] = from.getY(i);
    out[i * 3 + 2] = from.getZ(i);
  }
  return new THREE.BufferAttribute(out, 3).setUsage(THREE.DynamicDrawUsage);
}

/** How crumpled, and how finely: each point goes in by its own amount. */
const CRUMPLE = 0.35;
const FINE = [41, 67, 53] as const;

/**
 * Push in everything within `reach` of `at`, along `way`, by up to about twice
 * `depth`. All of it in the shape's own space. Returns how many points moved.
 */
export function pushIn(
  shape: THREE.BufferGeometry, at: THREE.Vector3, way: THREE.Vector3, depth: number, reach: number,
): number {
  const positions = shape.getAttribute('position') as THREE.BufferAttribute;
  const normals = shape.getAttribute('normal') as THREE.BufferAttribute;
  const p = positions.array;
  const n = normals.array;
  let moved = 0;
  for (let i = 0; i < p.length; i += 3) {
    const dx = p[i] - at.x;
    const dy = p[i + 1] - at.y;
    const dz = p[i + 2] - at.z;
    const far = dx * dx + dy * dy + dz * dz;
    if (far >= reach * reach) continue;
    const r = Math.sqrt(far) || 1e-6;
    const near = 1 - r / reach;
    const wave = p[i] * FINE[0] + p[i + 1] * FINE[1] + p[i + 2] * FINE[2];
    const crease = 1 - CRUMPLE + CRUMPLE * Math.sin(wave);
    const push = 2 * depth * near * near * crease;

    // How fast that changes from here to next door is what tilts the surface.
    const fall = (-4 * depth * near * crease) / (r * reach);
    const ripple = 2 * depth * near * near * CRUMPLE * Math.cos(wave);
    const gx = fall * dx + ripple * FINE[0];
    const gy = fall * dy + ripple * FINE[1];
    const gz = fall * dz + ripple * FINE[2];
    const facing = way.x * n[i] + way.y * n[i + 1] + way.z * n[i + 2];
    // Never so steep it turns inside out.
    const tilt = facing / Math.max(0.4, 1 + way.x * gx + way.y * gy + way.z * gz);
    const nx = n[i] - gx * tilt;
    const ny = n[i + 1] - gy * tilt;
    const nz = n[i + 2] - gz * tilt;
    const long = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    n[i] = nx / long;
    n[i + 1] = ny / long;
    n[i + 2] = nz / long;

    p[i] += way.x * push;
    p[i + 1] += way.y * push - depth * near * 0.25;
    p[i + 2] += way.z * push;
    moved++;
  }
  if (moved) {
    positions.needsUpdate = true;
    normals.needsUpdate = true;
  }
  return moved;
}
