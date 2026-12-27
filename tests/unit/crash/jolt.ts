// Jolt itself, started once for whichever test file asks. It runs in node just
// as it does in a browser; only the way its file is found differs.

import start from 'jolt-physics/wasm';
import * as THREE from 'three';
import { LAYER, PhysicsWorld, type JoltModule, type Solid } from '../../../src/render/physics/engine';

let module: Promise<JoltModule> | null = null;

export async function startJolt(): Promise<JoltModule> {
  module ??= start() as unknown as Promise<JoltModule>;
  return module;
}

export async function makeWorld(): Promise<PhysicsWorld> {
  return new PhysicsWorld(await startJolt());
}

/** Somewhere flat to land, as triangles, because that is what the game has. */
export function flatGround(world: PhysicsWorld, y = 0, half = 120): Solid {
  const n = 24;
  const points = new Float32Array(n * n * 3);
  const index: number[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      points.set([(c / (n - 1) - 0.5) * 2 * half, y, (r / (n - 1) - 0.5) * 2 * half], (r * n + c) * 3);
      if (r === n - 1 || c === n - 1) continue;
      const a = r * n + c;
      index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  }
  const solid = world.solid({
    shape: world.mesh(points, index)!,
    handOver: true,
    layer: LAYER.ground,
    motion: 'fixed',
    friction: 1,
    tag: { surface: 'tarmac', listen: false, owner: null },
  });
  solid.place(new THREE.Vector3(), new THREE.Quaternion());
  return solid;
}
