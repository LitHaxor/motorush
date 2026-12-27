// Where the loose things beside the road stand: cones, bins, crates, bales.
//
// Decided from the seed on a stream of its own, so everybody in a race rides
// past the same ones. Nothing depends on that - they weigh nothing as far as
// the simulation is concerned, and riding through a stack of crates costs you
// only the view - but it would be odd to hear about a hay bale you cannot see.
//
// All of it is on the shoulder: past the edge of the tarmac, where nobody means
// to be, and short of the barrier, where they can still get to it.

import { biomeAt, type BiomeSegment } from '../../sim/biomes';
import { makeRng } from '../../sim/mathx';
import type { Track } from '../../sim/track';
import type { Rng } from '../../sim/types';

export type PropKind = 'cone' | 'bin' | 'sign' | 'crate' | 'fence' | 'bale';

export interface PropSpec {
  /** Half extents in metres; it is authored standing on its own origin. */
  half: [number, number, number];
  mass: number;
  friction: number;
  restitution: number;
}

export const PROP_SPECS: Record<PropKind, PropSpec> = {
  cone: { half: [0.19, 0.36, 0.19], mass: 3, friction: 0.7, restitution: 0.35 },
  bin: { half: [0.29, 0.52, 0.34], mass: 14, friction: 0.6, restitution: 0.2 },
  sign: { half: [0.42, 0.55, 0.24], mass: 9, friction: 0.55, restitution: 0.2 },
  crate: { half: [0.32, 0.29, 0.32], mass: 11, friction: 0.7, restitution: 0.15 },
  fence: { half: [1.05, 0.55, 0.2], mass: 16, friction: 0.5, restitution: 0.2 },
  bale: { half: [0.46, 0.24, 0.25], mass: 17, friction: 1, restitution: 0.05 },
};

export interface Prop {
  id: number;
  kind: PropKind;
  s: number;
  lateral: number;
  /** Height of its foot above the road: more than nothing if it is on another. */
  up: number;
  /** Turned this far from square to the road. */
  yaw: number;
}

const SALT = 0x7e0b;
/** Clear of the grid at one end and the flag at the other. */
const FROM = 110;
const BEFORE_END = 60;
const GAP: [number, number] = [38, 104];
/** Inside edge of the clutter, out from the tarmac, and the room it has. */
const NEAREST = 0.95;
const FURTHEST = 3.7;
/** Room wanted between the tarmac and the barrier, and how straight a road. */
const ROOM = 4.2;
const STRAIGHT = 0.02;
/** Stay this far back from where another road comes in. */
const MOUTH = 34;
/** Metres of road each sort of group takes up, at most. */
const LONG = 36;

type Group = 'works' | 'bins' | 'crates' | 'bales' | 'fences' | 'cones';

/** What stands about in each sort of country. */
const COUNTRY: Record<string, Group[]> = {
  country: ['bales', 'bales', 'fences', 'works', 'crates'],
  hills: ['fences', 'bales', 'works', 'cones'],
  jungle: ['crates', 'fences', 'cones'],
  coast: ['crates', 'works', 'cones', 'fences'],
  paddy: ['bales', 'crates', 'bales'],
  city: ['bins', 'bins', 'crates', 'works', 'cones', 'bins'],
  mountain: ['works', 'cones', 'fences'],
  village: ['bales', 'bins', 'crates', 'fences'],
};

/**
 * Is this a bit of verge like any other? Not where it is a roundabout's kerb, or
 * the mouth of a street, or a hard shoulder with somebody doing seventy along it;
 * and not round a corner, where people are busy.
 */
function plain(track: Track, from: number, side: number): boolean {
  for (let s = from - 4; s <= from + LONG; s += 5) {
    if (track.ringAt(s) || track.junctionAt(s, MOUTH)) return false;
    if (track.expresswayAt(s) > 0 || track.bridgeAt(s) > 0 || Math.abs(track.curvatureAt(s)) > STRAIGHT) return false;
    if (track.limitAt(s, side) - track.edgeAt(s, side) < ROOM) return false;
  }
  return true;
}

export function placeProps(
  track: Track, biomes: readonly BiomeSegment[], seed: number, finish: number,
): Prop[] {
  const rng: Rng = makeRng((seed ^ SALT) >>> 0);
  const out: Prop[] = [];
  const put = (kind: PropKind, s: number, off: number, side: number, yaw = 0, up = 0): void => {
    const room = Math.max(NEAREST, Math.min(FURTHEST, off));
    out.push({ id: out.length, kind, s, lateral: side * (track.edgeAt(s, side) + room), up, yaw });
  };

  for (let s = FROM; s < finish - BEFORE_END; s += rng.range(GAP[0], GAP[1])) {
    const side = rng.chance(0.5) ? 1 : -1;
    const group = rng.pick(COUNTRY[biomeAt(biomes, s)] ?? COUNTRY.country);
    const off = rng.range(1.3, 3);
    if (!plain(track, s, side)) continue;
    switch (group) {
      case 'works': {
        // A taper of cones out from the barrier, a sign to warn you of it and
        // something fenced off at the end.
        const cones = rng.int(5, 8);
        put('sign', s, 2.4, side, rng.range(-0.2, 0.2));
        for (let i = 0; i < cones; i++) {
          put('cone', s + 7 + i * 3.1, FURTHEST - (i / cones) * 2.6, side, rng() * 3);
        }
        const end = s + 8 + cones * 3.1;
        put('fence', end, 1.5, side, rng.range(-0.15, 0.15));
        put('fence', end + rng.range(0.6, 1.1), 3.4, side, Math.PI / 2 + rng.range(-0.1, 0.1));
        s = end;
        break;
      }
      case 'bins':
        for (let i = 0, n = rng.int(2, 4); i < n; i++) {
          put('bin', s + i * rng.range(0.75, 1.05), 2.8 + rng.range(-0.25, 0.4), side, Math.PI / 2 + rng.range(-0.5, 0.5));
        }
        if (rng.chance(0.5)) put('crate', s - 1.2, 2.6, side, rng() * 3);
        break;
      case 'crates': {
        const gap = PROP_SPECS.crate.half[0] * 2 + 0.06;
        const tall = PROP_SPECS.crate.half[1] * 2;
        const across = Math.min(off, 2.6);
        for (const [a, b, level] of [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0.4, 0.5, 1], [1, 0.4, 1]]) {
          if (level && rng.chance(0.4)) continue;
          put('crate', s + a * gap, across + b * gap, side, level ? rng.range(-0.3, 0.3) : rng.range(-0.06, 0.06), level * tall);
        }
        break;
      }
      case 'bales': {
        const long = PROP_SPECS.bale.half[0] * 2 + 0.04;
        const tall = PROP_SPECS.bale.half[1] * 2;
        const wide = rng.int(2, 4);
        for (let i = 0; i < wide; i++) put('bale', s + i * long, off, side, Math.PI / 2 + rng.range(-0.05, 0.05));
        for (let i = 0; i < wide - 1; i++) {
          if (rng.chance(0.8)) put('bale', s + (i + 0.5) * long, off, side, Math.PI / 2 + rng.range(-0.08, 0.08), tall);
        }
        if (rng.chance(0.4)) put('bale', s - 1.4, off + 0.6, side, rng() * 3);
        break;
      }
      case 'fences': {
        const long = PROP_SPECS.fence.half[0] * 2 + 0.08;
        for (let i = 0, n = rng.int(2, 5); i < n; i++) {
          put('fence', s + i * long, off + rng.range(-0.08, 0.08), side, Math.PI / 2 + rng.range(-0.07, 0.07));
        }
        break;
      }
      default:
        for (let i = 0, n = rng.int(3, 6); i < n; i++) {
          put('cone', s + i * 2.6, 1.2 + rng.range(0, 0.4), side, rng() * 3);
        }
    }
  }
  // In order along the road, so the ones nearby can be found without a search.
  return out.sort((p, q) => p.s - q.s || p.id - q.id);
}

/** Those between two points on the road, as a range of indices. */
export function propsBetween(props: readonly Prop[], from: number, to: number): [number, number] {
  const first = (at: number): number => {
    let lo = 0;
    let hi = props.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (props[mid].s < at) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return [first(from), first(to)];
}
