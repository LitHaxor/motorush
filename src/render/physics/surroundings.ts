// The solid world around the action: tarmac, land, barriers, trunks, walls.
//
// Seven kilometres of it would be a lot to hold, and only the stretch somebody
// might crash on is any use, so it comes and goes in pieces as the race moves.
// The land is made from the very triangles that are drawn. An approximation
// would have riders sliding along just above the grass, or half inside it.

import * as THREE from 'three';
import type { Obstacle } from '../../sim/obstacles';
import { START_RUNUP, type GroundSection } from '../ground';
import { between } from '../roadmesh';
import { LAYER, type Layer, type Piece, type PhysicsWorld, type Solid, type Surface } from './engine';
import { nearest, type Lie } from './place';

/** Length of one piece, in metres of road. Half a section of drawn land. */
export const CHUNK = 60;
/** Along the road, the land is drawn every three metres; so is this. */
const ROW = 3;
/** Nobody is thrown further than this from the road. */
const REACH = 85;
/** Taller than anybody will ever be thrown, and no taller. */
const TRUNK_HEIGHT = 7;
const RAIL = { half: 0.48, thick: 0.07, span: 6, round: 2.5 };
/** A bike that rears up over a barrier has this much of nothing to fall back off. */
const FENCE = { from: 0.9, half: 1.3 };
/** The same on a bridge, for a rider, who comes off a good deal higher. */
const BRINK = { from: 0.7, half: 3.5 };
/** Boxes and posts to make solid in one go. */
const MOST_STANDING = 36;
/** What is further than this from the road is never landed on. */
const STANDING_REACH = 32;
/** Whatever is drawn beside the road is taken a patch at a time, this far across. */
const PATCH = 20;
/** Most triangles to make solid in one frame, or thereabouts. */
const MOST_AT_ONCE = 420;
/** Nothing that is all higher than this over the road can be hit from it. */
const OVERHEAD = 6;

/** Anything solid that scenery stood beside the road. */
export interface Solidity {
  shape: 'box' | 'post';
  at: THREE.Vector3;
  turn: THREE.Quaternion;
  /** Half extents of a box, or a post's [radius, half height]. */
  half: readonly number[];
}

/** Something built beside the road, as solid as the triangles it is drawn with. */
export interface Drawn {
  geometry: THREE.BufferGeometry;
  surface: Surface;
  /** Has no thickness, so has to be made to stop things from both sides. */
  sheet?: boolean;
}

/** A piece of one of those, small enough to make solid in a frame. */
interface Patch {
  s: number;
  points: ArrayLike<number>;
  surface: Surface;
  sheet: boolean;
  /** Corners of its triangles. */
  corners: number[];
}

const FRICTION: Partial<Record<Surface, number>> = { tarmac: 1, earth: 1.3, stone: 0.8, metal: 0.3, soft: 0.5 };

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

/** Something to build, and roughly how many triangles it comes to. */
interface Job { build(): void; size: number }

interface Chunk {
  solids: Solid[];
  /** What is left to build, a little each frame so that none of it is felt. */
  todo: Job[];
}

export class Surroundings {
  private readonly chunks = new Map<number, Chunk>();
  private readonly last: number;
  private readonly land: Record<-1 | 1, GroundSection[]>;
  private readonly standing = new Map<number, (Solidity & { s: number })[]>();
  private readonly trunks = new Map<number, Obstacle[]>();
  private readonly patches = new Map<number, Patch[]>();

  constructor(
    private readonly world: PhysicsWorld,
    private readonly lie: Lie,
    obstacles: readonly Obstacle[],
    standing: readonly Solidity[],
    built: readonly Drawn[] = [],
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
    for (const o of standing) {
      const s = nearest(lie.track, o.at.x, o.at.z);
      const { x, z } = lie.track.sampleAt(s);
      const wide = Math.min(20, Math.max(o.half[0], o.half[2] ?? 0));
      const out = lie.track.edgeAt(s, 1) + STANDING_REACH + wide;
      if ((x - o.at.x) ** 2 + (z - o.at.z) ** 2 < out * out) file(this.standing, { ...o, s });
    }
    for (const drawn of built) for (const patch of this.cut(drawn)) file(this.patches, patch);
  }

  /** Sort a drawn thing's triangles by where on the map they are. */
  private cut({ geometry, surface, sheet = false }: Drawn): Patch[] {
    const { track } = this.lie;
    const points = geometry.getAttribute('position').array;
    const index = geometry.index!.array;
    const cells = new Map<string, { patch: Patch; roof: number }>();
    const full: Patch[] = [];
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3];
      const x = (points[a] + points[b] + points[c]) / 3;
      const z = (points[a + 2] + points[b + 2] + points[c + 2]) / 3;
      const key = `${Math.floor(x / PATCH)} ${Math.floor(z / PATCH)}`;
      let cell = cells.get(key);
      if (!cell) {
        const s = nearest(track, x, z);
        cell = { patch: { s, points, surface, sheet, corners: [] }, roof: track.sampleAt(s).y + OVERHEAD };
        cells.set(key, cell);
      }
      if (Math.min(points[a + 1], points[b + 1], points[c + 1]) > cell.roof) continue;
      cell.patch.corners.push(index[i], index[i + 1], index[i + 2]);
      if (cell.patch.corners.length < MOST_AT_ONCE * 3) continue;
      full.push(cell.patch);
      cell.patch = { ...cell.patch, corners: [] };
    }
    return [...full, ...[...cells.values()].map((c) => c.patch)].filter((patch) => patch.corners.length);
  }

  get size(): number {
    return this.chunks.size;
  }

  /** Whether everything it was last asked for has been built. */
  get settled(): boolean {
    for (const { todo } of this.chunks.values()) if (todo.length) return false;
    return true;
  }

  /** Whether everything at this distance has been built. */
  ready(s: number): boolean {
    return this.chunks.get(chunkOf(s))?.todo.length === 0;
  }

  /** Keep up with the race. Cheap to call every frame. */
  follow(focus: number, crashing: readonly number[]): void {
    const want = wanted(focus, crashing, this.last);
    const keep = new Set(want);
    let dropped = false;
    for (const [k, chunk] of this.chunks) {
      if (keep.has(k)) continue;
      this.drop(k, chunk);
      dropped = true;
    }
    if (dropped) this.world.tidy();
    for (const k of want) if (!this.chunks.has(k)) this.chunks.set(k, this.plan(k));
    let room = MOST_AT_ONCE;
    for (const k of want) {
      const { todo } = this.chunks.get(k)!;
      while (todo.length) {
        room -= todo[0].size;
        // One is always built, however big, or it never would be.
        if (room < 0 && room + todo[0].size < MOST_AT_ONCE) return;
        todo.shift()!.build();
      }
    }
  }

  /** Have the ground under this spot, now, whatever it costs. */
  ensure(s: number): void {
    for (const k of [chunkOf(s), chunkOf(s + CHUNK / 2)]) {
      if (k < 0 || k > this.last) continue;
      let chunk = this.chunks.get(k);
      if (!chunk) this.chunks.set(k, chunk = this.plan(k));
      for (const job of chunk.todo.splice(0)) job.build();
    }
  }

  private plan(k: number): Chunk {
    const solids: Solid[] = [];
    return {
      solids,
      todo: [
        ...[
          () => this.layRoad(k, solids),
          () => this.standRails(k, solids),
          () => this.layLand(k, -1, solids),
          () => this.layLand(k, 1, solids),
          () => this.standTrunks(k, solids),
          ...inLots(this.standing.get(k) ?? [], MOST_STANDING).map((lot) => () => this.standRest(k, lot, solids)),
        ].map((build) => ({ build, size: MOST_AT_ONCE })),
        ...(this.patches.get(k) ?? []).map((patch) => ({
          // Something for the body itself, however few it has.
          build: () => this.layPatch(k, patch, solids), size: patch.corners.length / 3 + 40,
        })),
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

  /** Something that was built, out of the very triangles it is drawn with. */
  private layPatch(k: number, { points, corners, surface, sheet }: Patch, solids: Solid[]): void {
    const origin = this.originOf(k);
    const used = new Map<number, number>();
    const own: number[] = [];
    const index = corners.map((corner) => {
      let at = used.get(corner);
      if (at === undefined) {
        used.set(corner, at = own.length / 3);
        own.push(
          points[corner * 3] - origin.x, points[corner * 3 + 1] - origin.y, points[corner * 3 + 2] - origin.z,
        );
      }
      return at;
    });
    if (sheet) for (let i = corners.length - 3; i >= 0; i -= 3) index.push(index[i], index[i + 2], index[i + 1]);
    this.surface(solids, origin, new Float32Array(own), index, surface, FRICTION[surface] ?? 0.7);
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
    // Beside a bend the columns close up, so the nearest any row has them counts.
    let wide = 2;
    const near = (c: number): number => {
      let least = Infinity;
      for (let r = first; r <= last; r += 2) least = Math.min(least, section.laterals(section.fromS + r * step, c));
      return least;
    };
    while (wide < cols && near(wide - 1) < REACH) wide++;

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
    const fence: Piece[] = [];
    const brink: Piece[] = [];
    const from = new THREE.Vector3();
    const to = new THREE.Vector3();
    const at = (s: number, side: number, out: THREE.Vector3): THREE.Vector3 => {
      const p = lie.track.toWorld(s, side * lie.track.limitAt(s, side));
      return out.set(p.x - origin.x, p.y - origin.y + RAIL.half, p.z - origin.z);
    };
    const start = chunkStart(k);
    const end = Math.min(lie.track.length, start + CHUNK);
    for (const side of [-1, 1] as const) {
      const rails = lie.railed(start, end, side);
      // Where a street comes in there are barriers instead, and those are built.
      const rest = between(start, end, rails);
      for (const run of [...rails, ...rest]) for (let s = run.from, next = s; s < run.to; s = next) {
        // Straight pieces, so short ones round a corner.
        const span = Math.abs(lie.track.curvatureAt(s + RAIL.round)) > 0.008 ? RAIL.round : RAIL.span;
        next = Math.min(run.to, s + span);
        at(s, side, from);
        at(next, side, to);
        const long = from.distanceTo(to) / 2;
        if (long < 0.1) continue;
        dir.subVectors(from, to).normalize();
        turnTo.setFromEuler(tilt.set(-Math.asin(dir.y), Math.atan2(dir.x, dir.z), 0));
        from.add(to).multiplyScalar(0.5);
        const turn = [turnTo.x, turnTo.y, turnTo.z, turnTo.w] as const;
        // Rounded to a decimetre, so they all share a handful of shapes.
        const reach = Math.ceil(long * 10) / 10;
        if (rails.includes(run)) {
          pieces.push({ shape: world.box(RAIL.thick, RAIL.half, reach), at: [from.x, from.y, from.z], turn });
        }
        if (lie.walled(s, side)) {
          const up = from.y - RAIL.half + FENCE.from + FENCE.half;
          fence.push({ shape: world.box(RAIL.thick, FENCE.half, reach), at: [from.x, up, from.z], turn });
        }
        if (lie.isOver(s)) {
          const up = from.y - RAIL.half + BRINK.from + BRINK.half;
          brink.push({ shape: world.box(RAIL.thick, BRINK.half, reach), at: [from.x, up, from.z], turn });
        }
      }
    }
    this.fixed(solids, origin, pieces, 'metal', 0.25);
    this.fixed(solids, origin, fence, 'air', 0.1, LAYER.fence);
    this.fixed(solids, origin, brink, 'air', 0.1, LAYER.brink);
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

  private standRest(k: number, lot: readonly Solidity[], solids: Solid[]): void {
    const { world } = this;
    const origin = this.originOf(k);
    const pieces = lot.map(({ shape, at, turn, half }): Piece => ({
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
    layer: Layer = LAYER.ground,
  ): void {
    if (!pieces.length) return;
    const solid = this.world.solid({
      shape: this.world.assemble(pieces), handOver: true,
      layer, motion: 'fixed', friction, restitution: 0.15,
      tag: { surface, listen: false, owner: null },
    });
    solid.place(origin, STILL);
    solids.push(solid);
  }

  dispose(): void {
    for (const [k, chunk] of this.chunks) this.drop(k, chunk);
  }
}

/** The same things, so many at a time. */
const inLots = <T>(all: readonly T[], most: number): T[][] =>
  Array.from({ length: Math.ceil(all.length / most) }, (_, i) => all.slice(i * most, (i + 1) * most));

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
