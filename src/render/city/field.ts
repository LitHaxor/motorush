// Everything a town has a great many of: benches, balconies, lamp posts, chairs.
//
// One mesh for each kind of thing, holding only the ones near enough to matter
// and written out afresh every few metres of travel. That is one draw call for
// every chair in the city, and the ones behind you are not in it.

import * as THREE from 'three';
import { ShadowCount, SHADOWS_WITHIN } from './coarse';

export interface Thing {
  geometry: THREE.BufferGeometry;
  /** A rougher cut of it, for further off. */
  coarse: THREE.BufferGeometry | null;
  material: THREE.Material;
  /** How far off it is still worth drawing, in metres. */
  reach: number;
  shadow: boolean;
}

interface Kept extends Thing {
  matrices: number[];
  tints: number[];
  /** What it is drawn with: near, and far if there is a rougher cut of it. */
  draws: Draw[];
}

interface Draw { mesh: THREE.InstancedMesh; shadows: ShadowCount; from: number; to: number }

/** Where the rough cut takes over, in metres. */
const ROUGH_FROM = 34;

/** How far the eye moves before the choice is made again. */
const STRIDE = 9;
/** Things this far behind are kept, for their shadows and for a glance back. */
const BEHIND = 26;

const matrix = new THREE.Matrix4();
const turn = new THREE.Quaternion();
const size = new THREE.Vector3();
const place = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export class Field {
  readonly group = new THREE.Group();
  private readonly things = new Map<string, Kept>();
  private readonly last = new THREE.Vector3(Infinity, 0, 0);
  private readonly lastFacing = new THREE.Vector3();
  private readonly facing = new THREE.Vector3();

  constructor(private readonly kit: (name: string) => Thing | null) {
    this.group.name = 'town-things';
  }

  add(
    name: string, x: number, y: number, z: number, yaw = 0,
    scale: number | readonly [number, number, number] = 1, tint: readonly [number, number, number] = [1, 1, 1],
  ): void {
    let kept = this.things.get(name);
    if (!kept) {
      const thing = this.kit(name);
      if (!thing) return;
      kept = { ...thing, matrices: [], tints: [], draws: [] };
      this.things.set(name, kept);
    }
    turn.setFromAxisAngle(UP, yaw);
    if (typeof scale === 'number') size.setScalar(scale);
    else size.set(scale[0], scale[1], scale[2]);
    matrix.compose(place.set(x, y, z), turn, size).toArray(kept.matrices, kept.matrices.length);
    kept.tints.push(tint[0], tint[1], tint[2]);
  }

  /** How many there are of everything, near or not. */
  get total(): number {
    let n = 0;
    for (const t of this.things.values()) n += t.tints.length / 3;
    return n;
  }

  /** After the last `add`. */
  finish(): void {
    for (const [name, kept] of this.things) {
      const count = kept.tints.length / 3;
      const draw = (geometry: THREE.BufferGeometry, from: number, to: number): Draw => {
        const mesh = new THREE.InstancedMesh(geometry, kept.material, count);
        mesh.name = name;
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
        mesh.castShadow = kept.shadow && from < SHADOWS_WITHIN;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.count = 0;
        mesh.visible = false;
        this.group.add(mesh);
        return { mesh, shadows: new ShadowCount(mesh), from, to };
      };
      if (kept.coarse && kept.reach > ROUGH_FROM * 1.5) {
        kept.draws = [draw(kept.geometry, 0, ROUGH_FROM), draw(kept.coarse, ROUGH_FROM, kept.reach + STRIDE)];
      } else kept.draws = [draw(kept.geometry, 0, kept.reach + STRIDE)];
    }
  }

  update(camera: THREE.Camera): void {
    const eye = camera.position;
    camera.getWorldDirection(this.facing);
    if (eye.distanceTo(this.last) < STRIDE && this.facing.dot(this.lastFacing) > 0.97) return;
    this.last.copy(eye);
    this.lastFacing.copy(this.facing);
    const { x: fx, z: fz } = this.facing;
    for (const { matrices, tints, draws } of this.things.values()) {
      for (const { mesh, shadows, from, to } of draws) {
        const out = mesh.instanceMatrix.array;
        const colours = mesh.instanceColor!.array;
        let n = 0;
        const take = (near: number, far: number): void => {
          for (let i = 0, k = 0; k < tints.length; i += 16, k += 3) {
            const dx = matrices[i + 12]! - eye.x;
            const dz = matrices[i + 14]! - eye.z;
            const d = dx * dx + dz * dz;
            if (d < near * near || d >= far * far || dx * fx + dz * fz < -BEHIND) continue;
            for (let j = 0; j < 16; j++) out[n * 16 + j] = matrices[i + j]!;
            colours[n * 3] = tints[k]!;
            colours[n * 3 + 1] = tints[k + 1]!;
            colours[n * 3 + 2] = tints[k + 2]!;
            n++;
          }
        };
        // The ones near enough to throw a shadow first.
        const split = Math.min(to, Math.max(from, SHADOWS_WITHIN));
        if (mesh.castShadow) take(from, split);
        shadows.near = n;
        take(mesh.castShadow ? split : from, to);
        mesh.count = n;
        mesh.visible = n > 0;
        if (!n) continue;
        mesh.instanceMatrix.clearUpdateRanges();
        mesh.instanceMatrix.addUpdateRange(0, n * 16);
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor!.clearUpdateRanges();
        mesh.instanceColor!.addUpdateRange(0, n * 3);
        mesh.instanceColor!.needsUpdate = true;
      }
    }
  }

  /** Only what is ours: the shapes and the material belong to the kit. */
  dispose(): void {
    for (const { draws } of this.things.values()) for (const { mesh } of draws) mesh.dispose();
  }
}
