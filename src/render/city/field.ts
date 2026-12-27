// Everything a town has a great many of: benches, balconies, lamp posts, chairs.
//
// One mesh for each kind of thing, holding only the ones near enough to matter
// and written out afresh every few metres of travel. That is one draw call for
// every chair in the city, and the ones behind you are not in it.

import * as THREE from 'three';
import type { Solidity } from '../physics/surroundings';
import { copies, ShadowCount, SHADOWS_WITHIN } from './coarse';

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

  /**
   * A box or a post round each of them, for things to run into. Not what lies flat
   * or hangs overhead; and a lamp is its post, not everything under its arm.
   */
  solids(): Solidity[] {
    const out: Solidity[] = [];
    for (const { geometry, matrices } of this.things.values()) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox!;
      for (let i = 0; i < matrices.length; i += 16) {
        matrix.fromArray(matrices, i).decompose(place, turn, size);
        const tall = (max.y - min.y) * size.y;
        if (tall < 0.3 || min.y * size.y > 0.6) continue;
        const post = tall > 2.4;
        const middle = new THREE.Vector3(
          post ? 0 : ((min.x + max.x) / 2) * size.x, ((min.y + max.y) / 2) * size.y,
          post ? 0 : ((min.z + max.z) / 2) * size.z,
        );
        out.push({
          shape: post ? 'post' : 'box', at: middle.applyQuaternion(turn).add(place), turn: turn.clone(),
          half: post ? [0.11, tall / 2] : [((max.x - min.x) * size.x) / 2, tall / 2, ((max.z - min.z) * size.z) / 2],
        });
      }
    }
    return out;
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
        const mesh = copies(geometry, kept.material, count, true);
        mesh.name = name;
        mesh.castShadow = kept.shadow && from < SHADOWS_WITHIN;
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
    for (const kept of this.things.values()) {
      for (const draw of kept.draws) {
        const { mesh, shadows, from, to } = draw;
        // The ones near enough to throw a shadow first.
        const split = Math.min(to, Math.max(from, SHADOWS_WITHIN));
        let n = 0;
        if (mesh.castShadow) n = this.take(kept, mesh, 0, from, split);
        shadows.near = n;
        n = this.take(kept, mesh, n, mesh.castShadow ? split : from, to);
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

  /** Copy in those between two distances, after the `n` already there. */
  private take({ matrices, tints }: Kept, mesh: THREE.InstancedMesh, n: number, near: number, far: number): number {
    const { x, z } = this.last;
    const { x: fx, z: fz } = this.facing;
    const out = mesh.instanceMatrix.array;
    const colours = mesh.instanceColor!.array;
    for (let i = 0, k = 0; k < tints.length; i += 16, k += 3) {
      const dx = matrices[i + 12]! - x;
      const dz = matrices[i + 14]! - z;
      const d = dx * dx + dz * dz;
      if (d < near * near || d >= far * far || dx * fx + dz * fz < -BEHIND) continue;
      for (let j = 0; j < 16; j++) out[n * 16 + j] = matrices[i + j]!;
      colours[n * 3] = tints[k]!;
      colours[n * 3 + 1] = tints[k + 1]!;
      colours[n * 3 + 2] = tints[k + 2]!;
      n++;
    }
    return n;
  }

  /** Only what is ours: the shapes and the material belong to the kit. */
  dispose(): void {
    for (const { draws } of this.things.values()) for (const { mesh } of draws) mesh.dispose();
  }
}
