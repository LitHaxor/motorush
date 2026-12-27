// Buildings round a roundabout in town: one on each corner facing the middle,
// and a row down each side of the streets that lead off it. The rows along the
// race itself are laid by scenery.ts, which asks for the corners first, since
// those are the plots that are hard to fill.

import { CITY } from '../sim/config';
import type { BiomeSegment } from '../sim/biomes';
import type { Track } from '../sim/track';
import type { Rng } from '../sim/types';
import type { Ground } from './ground';
import { outline, overlaps, wallToRoad, type Footprint } from './siting';

export interface Block {
  /** Which of the city's stock of buildings. */
  kind: number;
  plan: Footprint;
  /** Height of the ground it stands on. */
  y: number;
  /** How much of its usual length and height it is built to. */
  long: number;
  tall: number;
}

export interface Stock {
  w: number;
  d: number;
}

/** Middle of a side street to the front of the buildings along it. */
const SIDE_STREET = 9.6;
const TO_ROAD = CITY.pavementWidth - 0.6;

const inside = (seg: BiomeSegment, at: number): boolean => at > seg.from && at < seg.to;

/** One building for each corner. Added to `standing`, which nothing may overlap. */
export function cornerBlocks(
  track: Track, seg: BiomeSegment, stock: readonly Stock[], standing: Footprint[], rng: Rng,
): Block[] {
  const out: Block[] = [];
  for (const ring of track.rings) {
    if (!inside(seg, ring.feature.at)) continue;
    ring.arms.forEach((arm, i) => {
      const next = ring.arms[(i + 1) % ring.arms.length]!;
      const across = Math.abs(arm.x + next.x) + Math.abs(arm.z + next.z) < 0.1;
      // Opposite a missing arm there is a whole side to fill rather than a corner.
      const turn = across ? Math.atan2(arm.z, -arm.x) : Math.atan2(arm.x + next.x, arm.z + next.z);
      for (let tries = 0; tries < 12; tries++) {
        const kind = rng.int(0, stock.length - 1);
        const { w, d } = stock[kind]!;
        const tall = rng.range(0.9, 1.15);
        const away = ring.radius + track.halfWidth + CITY.buildingSetback + 5 + tries * 2 + d / 2;
        const plan: Footprint = {
          x: ring.x + Math.sin(turn) * away, z: ring.z + Math.cos(turn) * away, turn,
          halfLength: w / 2, halfDepth: d / 2,
        };
        if (wallToRoad(track, plan, ring.feature.at, 260) < TO_ROAD) continue;
        if (outline(plan).some(([x, z]) => track.clearanceAt(x, z) < CITY.pavementWidth - 1)) continue;
        if (standing.some((other) => overlaps(plan, other))) continue;
        standing.push(plan);
        out.push({ kind, plan, y: ring.y, long: 1, tall });
        return;
      }
    });
  }
  return out;
}

/** The rows down the streets the race does not use. */
export function sideStreets(
  track: Track, ground: Ground, seg: BiomeSegment, stock: readonly Stock[], standing: Footprint[], rng: Rng,
): Block[] {
  const out: Block[] = [];
  for (const { site, arm, heightAt } of ground.sides) {
    if (!inside(seg, site.feature.at)) continue;
    for (const hand of [-1, 1]) {
      let from = site.reach + 4;
      while (from < arm.length + 20) {
        const kind = rng.int(0, stock.length - 1);
        const { w, d } = stock[kind]!;
        const long = rng.range(0.85, 1.15);
        const tall = rng.range(0.85, 1.1);
        const aside = hand * (SIDE_STREET + rng.range(0, 1.5) + d / 2);
        const along = from + (w * long) / 2;
        const plan: Footprint = {
          x: site.x + arm.x * along + arm.z * aside, z: site.z + arm.z * along - arm.x * aside,
          turn: Math.atan2(-arm.z, arm.x), halfLength: (w * long) / 2, halfDepth: d / 2,
        };
        if (wallToRoad(track, plan, site.feature.at, 260) < TO_ROAD
          || outline(plan).some(([x, z]) => track.clearanceAt(x, z) < SIDE_STREET - 5.6)
          || standing.some((other) => overlaps(plan, other))) {
          from += 5;
          continue;
        }
        from += w * long + rng.range(1.5, 5);
        standing.push(plan);
        out.push({ kind, plan, y: heightAt(along) - 0.2, long, tall });
      }
    }
  }
  return out;
}
