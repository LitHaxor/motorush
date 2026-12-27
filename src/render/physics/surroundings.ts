// The solid world around the action: tarmac, land, barriers, trunks, walls.
//
// Seven kilometres of it would be a lot to hold, and only the stretch somebody
// might crash on is any use, so it comes and goes in pieces as the race moves.
// The land is made from the very triangles that are drawn. An approximation
// would have riders sliding along just above the grass, or half inside it.

import * as THREE from 'three';
import type { Obstacle } from '../../sim/obstacles';
import { START_RUNUP, type GroundSection } from '../ground';
import { LAYER, type Piece, type PhysicsWorld, type Solid, type Surface } from './engine';
import { nearest, type Lie } from './place';

/** Length of one piece, in metres of road. Half a section of drawn land. */
export const CHUNK = 60;
/** Along the road, the land is drawn every three metres; so is this. */
const ROW = 3;
/** Nobody is thrown further than this from the road. */
const REACH = 85;
/** Taller than anybody will ever be thrown, and no taller. */
const TRUNK_HEIGHT = 7;
const RAIL = { half: 0.48, thick: 0.07, span: 6 };

/** Anything solid that scenery stood beside the road. */
export interface Solidity {
  shape: 'box' | 'post';
  at: THREE.Vector3;
  turn: THREE.Quaternion;
  /** Half extents of a box, or a post's [radius, half height]. */
  half: readonly number[];
}

export const chunkOf = (s: number): number => Math.floor((s + START_RUNUP) / CHUNK);
export const chunkStart = (k: number): number => k * CHUNK - START_RUNUP;

/** How far behind and in front of whoever we are watching the world is solid. */
const BEHIND = 45;
const AHEAD = 150;
/** And around everybody who is actually in the middle of crashing. */
const MARGIN = 45;

/** Which pieces ought to exist, nearest to the action first. */
export function wanted(focus: number, crashing: readonly number[], last: number): number[] {
  const want = new Set<number>();
  const cover = (from: number, to: number): void => {
    for (let k = Math.max(0, chunkOf(from)); k <= Math.min(last, chunkOf(to)); k++) want.add(k);
  };
  // Whoever is on the floor comes first: they are about to need it.
  for (const s of crashing) cover(s - MARGIN, s + MARGIN);
  cover(focus - BEHIND, focus + AHEAD);
  return [...want];
}

interface Chunk {
  solids: Solid[];
  /** What is left to build, done one a frame so none of them is felt. */
  todo: (() => void)[];
}

export class Surroundings {
  private readonly chunks = new Map<number, Chunk>();
  private readonly last: number;
  private readonly land: Record<-1 | 1, GroundSection[]>;
  private readonly standing = new Map<number, (Solidity & { s: number })[]>();
  private readonly trunks = new Map<number, Obstacle[]>();

  constructor(
    private readonly world: PhysicsWorld,
    private readonly lie: Lie,
    obstacles: readonly Obstacle[],
    standing: readonly Solidity[],
  ) {
    this.last = chunkOf(lie.track.length - 0.01);
    this.land = {
      [-1]: lie.ground.chunks.filter((c) => c.side < 0),
      [1]: lie.ground.chunks.filter((c) => c.side > 0),
    } as Record<-1 | 1, GroundSection[]>;
    const file = <T extends { s: number }>(into: Map<number, T[]>, what: T): void => {
      const k = chunkOf(what.s);
      const list = into.get(k);
      if (list) list.push(what);
      else into.set(k, [what]);
    };
    for (const o of obstacles) if (Math.abs(o.lateral) < REACH) file(this.trunks, o);
    // They were put up by the map, and are wanted by the road.
    for (const o of standing) file(this.standing, { ...o, s: nearest(lie.track, o.at.x, o.at.z) });
  }

  get size(): number {
    return this.chunks.size;
  }

  /** Whether everything at this distance has been built. */
  ready(s: number): boolean {
    return this.chunks.get(chunkOf(s))?.todo.length === 0;
  }

  /** Keep up with the race. Cheap to call every frame. */
  follow(focus: number, crashing: readonly number[]): void {
    const want = wanted(focus, crashing, this.last);
    const keep = new Set(want);
    for (const [k, chunk] of this.chunks) if (!keep.has(k)) this.drop(k, chunk);
    for (const k of want) if (!this.chunks.has(k)) this.chunks.set(k, this.plan(k));
    for (const k of want) {
      const next = this.chunks.get(k)!.todo.shift();
      if (!next) continue;
      next();
      return;
    }
  }

  /** Have the ground under this spot, now, whatever it costs. */
  ensure(s: number): void {
    for (const k of [chunkOf(s), chunkOf(s + CHUNK / 2)]) {
      if (k < 0 || k > this.last) continue;
      let chunk = this.chunks.get(k);
      if (!chunk) this.chunks.set(k, chunk = this.plan(k));
      for (const build of chunk.todo.splice(0)) build();
    }
  }

  private plan(k: number): Chunk {
    const solids: Solid[] = [];
    return {
      solids,
      todo: [
        () => this.layRoad(k, solids),
        () => this.standRails(k, solids),
        () => this.layLand(k, -1, solids),
        () => this.layLand(k, 1, solids),
        () => this.standTrunks(k, solids),
        () => this.standRest(k, solids),
      ],
    };
  }

  private drop(k: number, chunk: Chunk): void {
    for (const s of chunk.solids) s.destroy();
    this.chunks.delete(k);
  }

  /** Points in a chunk are measured from its own middle, to keep them small. */
  private originOf(k: number): THREE.Vector3 {
    const p = this.lie.track.toWorld(Math.min(this.lie.track.length, chunkStart(k) + CHUNK / 2), 0);
    return new THREE.Vector3(p.x, p.y, p.z);
  }

  private surface(
    solids: Solid[], origin: THREE.Vector3, points: Float32Array, index: number[],
    surface: Surface, friction: number,
  ): void {
    const shape = this.world.mesh(points, index);
    if (!shape) return;
    const solid = this.world.solid({
      shape, handOver: true, layer: LAYER.ground, motion: 'fixed', friction,
      tag: { surface, listen: false, owner: null },
    });
    solid.place(origin, STILL);
    solids.push(solid);
  }

  private layRoad(k: number, solids: Solid[]): void {
    const { lie } = this;
    const { track } = lie;
    const origin = this.originOf(k);
    const rows = CHUNK / ROW + 1;
    const cols = lie.across(chunkStart(k)).length;
    const points = new Float32Array(rows * cols * 3);
    const index: number[] = [];
    const p = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
    for (let r = 0; r < rows; r++) {
      const s = Math.min(track.length, chunkStart(k) + r * ROW);
      lie.across(s).forEach(({ lateral, height }, c) => {
        track.toWorld(s, lateral, p);
        points.set([p.x - origin.x, p.y + height - origin.y, p.z - origin.z], (r * cols + c) * 3);
      });
    }
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = r * cols + c;
        for (const t of [[a, a + 1, a + cols], [a + 1, a + cols + 1, a + cols]]) {
          if (area(points, t) > 1e-4) index.push(...t);
        }
      }
    }
    this.surface(solids, origin, points, index, 'tarmac', 1);
  }

  /** Straight out of the drawn mesh, as far from the road as anybody goes. */
  private layLand(k: number, side: -1 | 1, solids: Solid[]): void {
    const from = chunkStart(k);
    const section = this.land[side].find(
      (c) => from >= c.fromS - 0.01 && from < c.fromS + (c.rows - 1) * c.step - 0.01,
    );
    if (!section) return;
    const { cols, rows, step, geometry } = section;
    const drawn = geometry.getAttribute('position').array;
    const first = Math.round((from - section.fromS) / step);
    const last = Math.min(rows - 1, first + Math.round(CHUNK / step));
    let wide = 2;
    while (wide < cols && section.laterals(from, wide - 1) < REACH) wide++;

    const origin = this.originOf(k);
    const count = last - first + 1;
    const points = new Float32Array(count * wide * 3);
    const index: number[] = [];
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < wide; c++) {
        const i = ((first + r) * cols + c) * 3;
        const o = (r * wide + c) * 3;
        points[o] = drawn[i] - origin.x;
        points[o + 1] = drawn[i + 1] - origin.y;
        points[o + 2] = drawn[i + 2] - origin.z;
        if (r === count - 1 || c === wide - 1) continue;
        // Outward runs the other way on the other side; the top must not.
        const near = r * wide + c;
        const [a, b] = side > 0 ? [near, near + 1] : [near + 1, near];
        index.push(a, b, a + wide, b, b + wide, a + wide);
      }
    }
    this.surface(solids, origin, points, index, 'earth', 1.3);
  }

  private standRails(k: number, solids: Solid[]): void {
    const { lie, world } = this;
    const origin = this.originOf(k);
    const pieces: Piece[] = [];
    const from = new THREE.Vector3();
    const to = new THREE.Vector3();
    const at = (s: number, side: number, out: THREE.Vector3): THREE.Vector3 => {
      const on = Math.min(lie.track.length, s);
      const p = lie.track.toWorld(on, side * lie.railAt(on));
      return out.set(p.x - origin.x, p.y - origin.y + RAIL.half, p.z - origin.z);
    };
    for (let s = chunkStart(k); s < Math.min(lie.track.length, chunkStart(k) + CHUNK); s += RAIL.span) {
      for (const side of [-1, 1]) {
        at(s, side, from);
        at(s + RAIL.span, side, to);
        const long = from.distanceTo(to) / 2;
        if (long < 0.1) continue;
        dir.subVectors(from, to).normalize();
        turnTo.setFromEuler(tilt.set(-Math.asin(dir.y), Math.atan2(dir.x, dir.z), 0));
        from.add(to).multiplyScalar(0.5);
        pieces.push({
          // Rounded to a decimetre, so the rails share a handful of shapes.
          shape: world.box(RAIL.thick, RAIL.half, Math.ceil(long * 10) / 10),
          at: [from.x, from.y, from.z],
          turn: [turnTo.x, turnTo.y, turnTo.z, turnTo.w],
        });
      }
    }
    this.fixed(solids, origin, pieces, 'metal', 0.25);
  }

  private standTrunks(k: number, solids: Solid[]): void {
    const { lie, world } = this;
    const origin = this.originOf(k);
    const pieces: Piece[] = [];
    for (const o of this.trunks.get(k) ?? []) {
      const p = lie.track.toWorld(o.s, o.lateral);
      const y = lie.track.sampleAt(o.s).y + lie.ground.heightAt(o.s, o.lateral);
      if (y < lie.waterAt(o.s, o.lateral) + 0.2) continue;
      const half = Math.min(TRUNK_HEIGHT, o.height * 0.8) / 2;
      pieces.push({
        shape: world.cylinder(half, o.radius, true),
        at: [p.x - origin.x, y + half - origin.y, p.z - origin.z],
        once: true,
      });
    }
    this.fixed(solids, origin, pieces, 'wood', 0.8);
  }

  private standRest(k: number, solids: Solid[]): void {
    const { world } = this;
    const origin = this.originOf(k);
    const pieces = (this.standing.get(k) ?? []).map(({ shape, at, turn, half }): Piece => ({
      shape: shape === 'post'
        ? world.cylinder(half[1], half[0], true) : world.box(half[0], half[1], half[2], true),
      at: [at.x - origin.x, at.y - origin.y, at.z - origin.z],
      turn: [turn.x, turn.y, turn.z, turn.w],
      once: true,
    }));
    this.fixed(solids, origin, pieces, 'stone', 0.7);
  }

  private fixed(
    solids: Solid[], origin: THREE.Vector3, pieces: Piece[], surface: Surface, friction: number,
  ): void {
    if (!pieces.length) return;
    const solid = this.world.solid({
      shape: this.world.assemble(pieces), handOver: true,
      layer: LAYER.ground, motion: 'fixed', friction, restitution: 0.15,
      tag: { surface, listen: false, owner: null },
    });
    solid.place(origin, STILL);
    solids.push(solid);
  }

  dispose(): void {
    for (const [k, chunk] of this.chunks) this.drop(k, chunk);
  }
}

const STILL = new THREE.Quaternion();
const dir = new THREE.Vector3();
const tilt = new THREE.Euler(0, 0, 0, 'YXZ');
const turnTo = new THREE.Quaternion();

/** Twice the area of a triangle: where a split closes up, some have none. */
function area(points: Float32Array, [i, j, k]: number[]): number {
  const ax = points[j * 3] - points[i * 3];
  const ay = points[j * 3 + 1] - points[i * 3 + 1];
  const az = points[j * 3 + 2] - points[i * 3 + 2];
  const bx = points[k * 3] - points[i * 3];
  const by = points[k * 3 + 1] - points[i * 3 + 1];
  const bz = points[k * 3 + 2] - points[i * 3 + 2];
  return Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
}
