// Getting between the road's coordinates and the world's, and knowing what is
// underfoot. No physics in here, only arithmetic.

import { CITY } from '../../sim/config';
import type { BiomeSegment } from '../../sim/biomes';
import type { Track } from '../../sim/track';
import type { TrackSample } from '../../sim/types';
import type { Ground } from '../ground';

/** Just past the guardrail, where the drawn gravel stops and the land starts. */
export const GRAVEL_LIP = 0.6;
/** How far the drawn island and pavement stand above the tarmac. */
const ISLAND_KERB = 0.06;
const PAVEMENT_KERB = 0.16;
/** City paving runs on this far past the end of the city. */
const PAVED_MARGIN = 20;

export interface Spot {
  s: number;
  lateral: number;
}

const p: TrackSample = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };

/**
 * Which bit of road a point in the world is beside. `near` is a guess at how
 * far along, and it has to be a fair one: the road passes the same place twice
 * on some courses.
 */
export function locate(track: Track, x: number, z: number, near: number, out: Spot = { s: 0, lateral: 0 }): Spot {
  let s = near;
  let lateral = 0;
  for (let i = 0; i < 8; i++) {
    track.sampleAt(s, p);
    const sin = Math.sin(p.heading);
    const cos = Math.cos(p.heading);
    const dx = x - p.x;
    const dz = z - p.z;
    const along = -sin * dx - cos * dz;
    lateral = cos * dx - sin * dz;
    // Round the outside of a bend a stride covers more ground than it does
    // road. Bends to the left count as positive, so the outside is the right.
    s += along / Math.max(0.4, 1 + p.curvature * lateral);
    if (Math.abs(along) < 0.002) break;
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

export const isPaved = (biomes: readonly BiomeSegment[], s: number): boolean =>
  biomes.some((b) => b.kind === 'city' && s > b.from - PAVED_MARGIN && s < b.to + PAVED_MARGIN);

/** The same questions, asked of one particular course. */
export class Lie {
  constructor(
    readonly track: Track,
    readonly biomes: readonly BiomeSegment[],
    readonly ground: Ground,
  ) {}

  /** Height of whatever is drawn here, above the middle of the road. */
  heightAt(s: number, lateral: number): number {
    const { track, ground } = this;
    const out = Math.abs(lateral);
    const edge = track.edgeAt(s);
    const island = track.medianAt(s);
    if (island > 0.05 && out < island) return ISLAND_KERB;
    if (out <= edge) return 0;
    if (out < edge + CITY.pavementWidth && isPaved(this.biomes, s)) return PAVEMENT_KERB;
    if (out <= edge + track.shoulder + GRAVEL_LIP) return 0;
    return ground.heightAt(s, lateral);
  }

  /** The same, in the world. */
  floorAt(s: number, lateral: number): number {
    return this.track.sampleAt(s, p).y + this.heightAt(s, lateral);
  }

  /** Surface of the water here, or -Infinity. */
  waterAt(s: number, lateral: number): number {
    const side = lateral < 0 ? -1 : 1;
    const level = this.ground.waterAt(s, side);
    // Water is asked for by side, and the road itself is never under it.
    return Math.abs(lateral) > this.track.edgeAt(s) + this.track.shoulder ? level : -Infinity;
  }

  /** The line of the guardrail. */
  railAt(s: number): number {
    return this.track.edgeAt(s) + this.track.shoulder;
  }

  /** Lateral offsets across the road where its drawn surface changes height. */
  across(s: number): { lateral: number; height: number }[] {
    const { track } = this;
    const edge = track.edgeAt(s);
    const island = track.medianAt(s);
    const paved = isPaved(this.biomes, s);
    const outer = paved ? edge + CITY.pavementWidth : edge + track.shoulder + GRAVEL_LIP;
    const kerb = paved ? PAVEMENT_KERB : 0;
    const middle = island > 0.05 ? ISLAND_KERB : 0;
    const half = [
      { lateral: island * 0.98, height: middle },
      { lateral: Math.max(0.02, island), height: 0 },
      { lateral: edge, height: 0 },
      { lateral: edge + 0.06, height: kerb },
      { lateral: outer, height: kerb },
    ];
    return [
      ...half.map((h) => ({ lateral: -h.lateral, height: h.height })).reverse(),
      { lateral: 0, height: middle },
      ...half,
    ];
  }
}
