// The valleys bridges are for.
//
// Cut into the land after everything else about it has been decided: a flat bed
// with a river along it, banks up to the ends of the deck, and off to either side
// a bend, so that you look along it to a far bank rather than to the end of the
// world.

import { smoothstep } from '../sim/centreline';
import { makeNoise } from '../sim/noise';
import type { Bridge, Track } from '../sim/track';

/** Share of the way from the abutment to the middle that is bank and not bed. */
const BANK = 0.62;
/** How far the river has swung by the time it is lost to sight, in metres. */
const SWING = 85;
/** Where the far bank closes it off, out from the road. */
const CLOSES = [185, 255] as const;

export interface Valleys {
  /** The height of the land beside the road, given what it would have been. */
  cut(s: number, lateral: number, height: number): number;
  /** The bridge whose river is here, if there is one. */
  at(s: number): Bridge | null;
}

/** How far along the road the river has swung by the time it is this far out from it. */
export function course(b: Bridge, lateral: number): number {
  // Which way it swings is up to the river, but the same way on both sides of
  // the road, or it would not be one river.
  const way = Math.round(b.feature.at) % 2 ? 1 : -1;
  return way * Math.sign(lateral) * SWING * smoothstep((Math.abs(lateral) - 14) / 230);
}

export function valleys(track: Track): Valleys {
  const ripple = makeNoise(track.seed ^ 0x3b1d);
  const { bridges } = track;
  const at = (s: number): Bridge | null => {
    for (const b of bridges) {
      const half = (b.to - b.from) / 2;
      if (Math.abs(s - b.feature.at) < half + SWING + 25) return b;
    }
    return null;
  };
  return {
    at,
    cut(s, lateral, height) {
      const b = at(s);
      if (!b) return height;
      const out = Math.abs(lateral);
      const half = (b.to - b.from) / 2;
      const middle = course(b, lateral)
        + ripple.at(lateral / 70, b.from / 90) * 14 * smoothstep((out - 14) / 60);
      const off = Math.abs(s - b.feature.at - middle);
      const wide = half + ripple.at(lateral / 45 + 9, 3) * 12 * smoothstep((out - 14) / 60);
      const cut = smoothstep((wide - off) / (half * BANK))
        * (1 - smoothstep((out - CLOSES[0]) / (CLOSES[1] - CLOSES[0])));
      // A bed is not a floor.
      const stones = ripple.at(s / 11, lateral / 11) * 0.9 * cut * smoothstep((out - 10) / 12);
      return height * (1 - cut) - (b.y - b.bed) * cut + stones;
    },
  };
}
