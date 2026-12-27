// The land made flat for things built beside the road: roundabouts, and the
// side roads that lead away from them.
//
// The ground is laid out along the race, so to it a side road is just more
// field. This says how high it ought to be there instead, by the map.

import { clamp } from '../sim/mathx';
import { smoothstep } from '../sim/centreline';
import { ROUNDABOUT } from '../sim/roundabout';
import { JUNCTION } from '../sim/features';
import type { Ring, Site, Track } from '../sim/track';

/** Deep enough under the tarmac that the coarse mesh of the land cannot show through. */
const DUG = 0.5;
/** Under a verge, which is laid on top of it. */
const BEDDED = 0.07;
/** Metres over which it goes back to being whatever it was. */
const SETTLE = 34;
const STEP = 5;
/** A side road is cut into a hill, or banked over a dip, sooner than be steeper than this. */
const STEEPEST = 0.1;

/** How far below the finished level the land is, this far out from the kerb. */
function dug(out: number): number {
  if (out < 0.5) return DUG;
  if (out < 2) return DUG + ((BEDDED - DUG) * (out - 0.5)) / 1.5;
  if (out < 4.6) return BEDDED;
  return BEDDED * clamp(1 - (out - 4.6) / 2.4, 0, 1);
}

const isRing = (site: Site): site is Ring => 'radius' in site;

/** Half the width of a side road, this far from the middle of where it meets ours. */
export function sideHalf(site: Site, out: number): number {
  if (!isRing(site)) {
    // Kerbs that come round in a quarter circle.
    const r = JUNCTION.corner;
    const short = Math.max(0, site.reach - out);
    return ROUNDABOUT.arm + r - Math.sqrt(Math.max(0, r * r - short * short));
  }
  const wide = 9 + ROUNDABOUT.splitter;
  return wide + (ROUNDABOUT.arm - wide) * smoothstep((out - site.reach) / 45);
}

/**
 * The part of the race that is on the ring itself: from where the splitter ends
 * on the way in to where the next one starts on the way out. Lines painted along
 * the road stop there, or they would run on across everybody else's.
 */
export function onRing(track: Track, ring: Ring): { from: number; to: number } {
  const p = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
  const outside = ring.radius + track.halfWidth;
  const clear = (s: number): boolean => {
    track.toWorld(s, track.innerAt(s), p);
    return Math.hypot(p.x - ring.x, p.z - ring.z) > outside;
  };
  let from = ring.enter;
  while (from < ring.on && clear(from)) from += 0.5;
  let to = ring.leave;
  while (to > ring.off && clear(to)) to -= 0.5;
  return { from, to };
}

/** Verge of the kind that goes with the country: pavement in town, gravel out of it. */
export const inTown = (site: Site): boolean =>
  site.feature.biome === 'city' || site.feature.biome === 'village';
export const VERGE = { gravel: 5.1, pavement: 8 };

/** How far either side of a cross street our own verge gives way to its corners. */
export const mouthHalf = (site: Site): number =>
  ROUNDABOUT.arm + (inTown(site) ? VERGE.pavement : VERGE.gravel);

export interface SideRoad {
  site: Site;
  arm: Site['arms'][number];
  /** Height of its surface this far from the middle. */
  heightAt(out: number): number;
}

export interface Groundworks {
  sides: SideRoad[];
  /** The height of the land at a point, given what it would have been. */
  settle(x: number, z: number, height: number): number;
}

/** `natural` is the height of the land at a point on the map before any of this. */
export function groundworks(track: Track, natural: (x: number, z: number) => number): Groundworks {
  const sides = track.sites.flatMap((site) => site.arms.filter((a) => a.use === 'closed').map((arm): SideRoad => {
    // Level where it leaves, then as the land goes but without its bumps.
    const raw: number[] = [];
    for (let out = 0; out <= arm.length + 40; out += STEP) {
      raw.push(natural(site.x + arm.x * out, site.z + arm.z * out));
    }
    const heights = raw.map((_, i) => {
      const near = raw.slice(Math.max(0, i - 5), i + 6);
      const mean = near.reduce((a, b) => a + b, 0) / near.length;
      return site.y + (mean - site.y) * smoothstep((i * STEP - site.reach - 12) / 90);
    });
    for (let i = 1; i < heights.length; i++) {
      const most = STEEPEST * STEP;
      heights[i] = clamp(heights[i]!, heights[i - 1]! - most, heights[i - 1]! + most);
    }
    return {
      site, arm,
      heightAt(out) {
        const at = clamp(out / STEP, 0, heights.length - 1.001);
        const i = Math.floor(at);
        return heights[i]! + (heights[i + 1]! - heights[i]!) * (at - i);
      },
    };
  }));

  const { sites } = track;
  return {
    sides,
    settle(x, z, height) {
      let h = height;
      let deep = 0;
      const lay = (level: number, out: number, share = 1): void => {
        const keep = 1 - (1 - smoothstep((out - 5) / SETTLE)) * share;
        h = level + (h - level) * keep;
        deep = Math.max(deep, dug(out) * share);
      };
      for (const site of sites) {
        const ax = x - site.x;
        const az = z - site.z;
        const away = Math.sqrt(ax * ax + az * az);
        if (away > 320) continue;
        for (const arm of site.arms) {
          const out = ax * arm.x + az * arm.z;
          if (out < 0) continue;
          const aside = Math.abs(ax * arm.z - az * arm.x);
          if (arm.use === 'closed') {
            const side = sides.find((s) => s.arm === arm)!;
            const end = 1 - smoothstep((out - arm.length) / 25);
            if (end > 0) lay(side.heightAt(out), aside - sideHalf(site, out), end);
          } else {
            const end = 1 - smoothstep((out - site.reach - ROUNDABOUT.going) / 20);
            if (end > 0) lay(site.y, aside - 9 - ROUNDABOUT.splitter, end);
          }
        }
        if (isRing(site)) lay(site.y, away - site.radius - track.halfWidth);
      }
      return h - deep;
    },
  };
}
