// Getting between the road's coordinates and the world's, and knowing what is
// underfoot.

import type * as THREE from 'three';
import { CITY } from '../../sim/config';
import { inCity, type BiomeSegment } from '../../sim/biomes';
import type { Track } from '../../sim/track';
import type { TrackSample } from '../../sim/types';
import type { Ground } from '../ground';
import { LIFT } from '../city/kerbs';
import { between, elsewhere, streets as streets_, vergeless } from '../roadmesh';
import type { Met, PhysicsWorld } from './engine';

/** Just past the guardrail, where the drawn gravel stops and the land starts. */
export const GRAVEL_LIP = 0.6;
/** How the drawn surfaces beside the tarmac stand, over it. */
const ISLAND_KERB = 0.06;
const GRAVEL = -0.025;
/**
 * What a roundabout or a street builds overlaps the road's own surface by this
 * much, so there is no gap between two kinds of floor for a hand to go down.
 */
const OVERLAP = 3.2;
/**
 * How far above something to start looking for what is under it, and how far
 * down. No higher than a step up, or the top of a road sign is taken for the
 * ground by somebody passing underneath.
 */
const LOOK = { from: 0.45, down: 14 };

/** As far down the road as anybody is ever thrown, and a little more. */
const THROWN = 30;
/** Places across the left of the road and the middle of it, all closed up where it is gone. */
const CLOSED = 7;

export interface Spot {
  s: number;
  lateral: number;
}

/** A place across the road, and how high its surface is there. */
export interface Step {
  lateral: number;
  height: number;
}

interface Range { from: number; to: number }

/** What a town knows about its own pavements. See city/town.ts. */
export interface Streets {
  /** How far above the road the ground is here. */
  liftAt(s: number, lateral: number): number;
  /** How far out from the tarmac the kerb is. */
  kerbOut(s: number, side: number): number;
}

const p: TrackSample = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
const q: TrackSample = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
const spot: Spot = { s: 0, lateral: 0 };

/**
 * Which bit of road a point in the world is beside. `near` is a guess at how
 * far along, and it has to be a fair one: the road passes the same place twice
 * on some courses.
 */
export function locate(track: Track, x: number, z: number, near: number, out: Spot = { s: 0, lateral: 0 }): Spot {
  let s = near;
  let lateral = 0;
  for (let i = 0; i < 12; i++) {
    track.sampleAt(s, p);
    const sin = Math.sin(p.heading);
    const cos = Math.cos(p.heading);
    const dx = x - p.x;
    const dz = z - p.z;
    const along = -sin * dx - cos * dz;
    lateral = cos * dx - sin * dz;
    if (Math.abs(along) < 0.002) break;
    // Round the outside of a bend a stride covers more ground than it does
    // road. Bends to the left count as positive, so the outside is the right.
    // Not far at a time: round a tight one the sums only hold nearby.
    const step = along / Math.max(0.4, 1 + p.curvature * lateral);
    s += Math.max(-12, Math.min(12, step));
  }
  out.s = s;
  out.lateral = lateral;
  return out;
}

/** The nearest bit of road to a point, starting from no idea at all. Slow. */
export function nearest(track: Track, x: number, z: number): number {
  let best = Infinity;
  let at = 0;
  for (let i = 0; i < track.count; i += 4) {
    const far = (track.xs[i] - x) ** 2 + (track.zs[i] - z) ** 2;
    if (far >= best) continue;
    best = far;
    at = i;
  }
  return at * track.step;
}

/** How far anything here has to tip its nose up to have both ends on the road. */
export const pitchAt = (track: Track, s: number): number =>
  Math.atan2(track.sampleAt(s + 1.5, p).y - track.sampleAt(s - 1.5, q).y, 3);

const within = (ranges: readonly Range[], s: number, by = 0): boolean =>
  ranges.some((r) => s > r.from + by && s < r.to - by);

/** The same questions, asked of one particular course. */
export class Lie {
  /** Where the left of the road is a roundabout's to build. The right never is. */
  private readonly gone: readonly Range[];
  /** Where there is no verge, on the left and on the right. */
  private readonly bare: readonly [Range[], Range[]];
  /** Where there is a kerb and a wall, and no crash barrier. */
  private readonly inTown: readonly Range[];

  constructor(
    readonly track: Track,
    readonly biomes: readonly BiomeSegment[],
    readonly ground: Ground,
    /** The solid world, once there is one, which knows better than the sums do. */
    private readonly solid: PhysicsWorld | null = null,
    private readonly streets: Streets | null = null,
  ) {
    this.inTown = streets_(biomes);
    this.gone = elsewhere(track, -1);
    this.bare = [vergeless(track, -1), vergeless(track, 1)];
  }

  private bareOn(side: number): readonly Range[] {
    return this.bare[side < 0 ? 0 : 1];
  }

  /** In a city, between the kerb and the front of the shops. */
  private isPavement(s: number, side: number, out: number): boolean {
    return this.streets !== null && inCity(this.biomes, s)
      && out < this.track.edgeAt(s, side) + CITY.pavementWidth;
  }

  /** How high the island down the middle stands. */
  private islandAt(s: number): number {
    if (this.track.medianAt(s) <= 0.05 || this.track.expresswayAt(s) > 0) return 0;
    return Math.max(ISLAND_KERB, this.streets?.liftAt(s, 0) ?? 0);
  }

  /**
   * Height of whatever is on or beside the road here, above the middle of it.
   * Not what has been built at a roundabout or a street: for that, ask `floor`.
   */
  heightAt(s: number, lateral: number): number {
    const { track } = this;
    const side = lateral < 0 ? -1 : 1;
    const out = Math.abs(lateral);
    if (out < track.medianAt(s)) return this.islandAt(s);
    if (lateral <= track.pavedAt(s, 1) && -lateral <= track.pavedAt(s, -1)) return 0;
    if (side < 0 && within(this.gone, s)) return 0;
    if (this.isPavement(s, side, out)) return this.streets!.liftAt(s, lateral) || GRAVEL;
    if (out <= track.limitAt(s, side) + GRAVEL_LIP) return GRAVEL;
    return this.ground.heightAt(s, lateral);
  }

  /** The same, in the world. */
  floorAt(s: number, lateral: number): number {
    return this.track.sampleAt(s, p).y + this.heightAt(s, lateral);
  }

  /**
   * Height of whatever is really under a point: a kerb, a mound, the top of a
   * wall. By the sums where nothing solid has been built yet, or where there is
   * no telling because the point is inside something.
   */
  floor(at: THREE.Vector3, near: number): number {
    const met = this.solid?.ray(at.x, at.y + LOOK.from, at.z, 0, -LOOK.down, 0);
    if (met && met.ny > 0.3) return at.y + LOOK.from - met.distance;
    locate(this.track, at.x, at.z, near, spot);
    return this.floorAt(spot.s, spot.lateral);
  }

  /** What is in the way `up` from a point, within `reach` along `way`, if anything. */
  inFront(at: THREE.Vector3, up: number, way: THREE.Vector3, reach: number): Met | null {
    return this.solid?.ray(at.x, at.y + up, at.z, way.x * reach, 0, way.z * reach) ?? null;
  }

  /** Surface of the water here, or -Infinity. */
  waterAt(s: number, lateral: number): number {
    const side = lateral < 0 ? -1 : 1;
    // Water is asked for by side, and the road itself is never under it.
    return Math.abs(lateral) > this.track.limitAt(s, side) ? this.ground.waterAt(s, side) : -Infinity;
  }

  /**
   * Whether what stops a bike at the edge here is something to hit. Everywhere it
   * is a barrier of some sort, but for the island in the middle of a roundabout,
   * which is a kerb and then grass.
   */
  walled(s: number, side: number): boolean {
    return side > 0 || !within(this.gone, s);
  }

  /** The stretches between two places that have a guardrail along this side. */
  railed(from: number, to: number, side: -1 | 1): Range[] {
    return between(from, to, [...this.bareOn(side), ...this.inTown]);
  }

  /**
   * On a bridge, or near enough to be thrown out alongside one, where over the
   * side is a long way down and nobody may go.
   */
  isOver(s: number): boolean {
    return this.track.bridges.some((b) => s > b.from - THROWN && s < b.to + 4);
  }

  /**
   * The road's own surface across from left to right, wherever its height
   * changes. As many places everywhere, so that one row joins on to the next;
   * where part of the road is missing its places all close up together.
   */
  across(s: number): Step[] {
    const { track } = this;
    if (within(this.gone, s, OVERLAP)) {
      const inner = track.innerAt(s);
      const closed: Step[] = Array.from({ length: CLOSED }, () => ({ lateral: inner, height: 0 }));
      return [...closed, ...this.outward(s, 1, inner)];
    }
    // On an expressway the tarmac runs in under the barrier.
    const island = track.expresswayAt(s) > 0 ? 0 : track.medianAt(s);
    const half = (side: -1 | 1): Step[] => [
      { lateral: island * 0.99, height: this.islandAt(s) },
      ...this.outward(s, side, island),
    ];
    return [
      ...half(-1).map((h) => ({ lateral: -h.lateral, height: h.height })).reverse(),
      ...half(1),
    ];
  }

  /** One carriageway and what is beside it, as distances out. */
  private outward(s: number, side: -1 | 1, inner: number): Step[] {
    const { track } = this;
    const edge = Math.max(inner, track.pavedAt(s, side));
    const verge = !within(this.bareOn(side), s, OVERLAP);
    if (verge && this.isPavement(s, side, edge)) {
      const outer = track.edgeAt(s, side) + CITY.pavementWidth + GRAVEL_LIP;
      const kerb = Math.min(outer - 0.1, edge + this.streets!.kerbOut(s, side));
      return [
        { lateral: inner, height: 0 }, { lateral: edge, height: 0 },
        { lateral: kerb, height: GRAVEL }, { lateral: kerb + 0.05, height: LIFT }, { lateral: outer, height: LIFT },
      ];
    }
    // Where a kerb has been built instead it is cut finer than this is round a
    // bend, so the tarmac goes on a little way underneath it.
    const outer = verge ? track.limitAt(s, side) + GRAVEL_LIP : edge + 0.35;
    return [
      { lateral: inner, height: 0 }, { lateral: edge, height: 0 },
      { lateral: Math.min(outer, edge + 0.06), height: GRAVEL }, { lateral: outer, height: GRAVEL }, { lateral: outer, height: GRAVEL },
    ];
  }
}
