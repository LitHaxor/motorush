// Roundabouts, as the road sees them.
//
// Everybody keeps right, so the way through is one-way: right at the splitter,
// round to the left with the island on your left hand, and right again out of
// it. Only our own half of the road goes that way. The other half comes in by the
// arm we leave by and goes round the far side, and the two do not meet again
// until the splitters are behind them.
//
// In track space that is a road that loses its left half on the way in and gets
// it back on the way out. How much of it there is at any point, and where the
// lanes run, is all worked out here; where the other half has gone is too, for
// whoever has to draw it.

import { TRACK } from './config';
import { arcCurvature, arcLength, smoothstep, trace, type Arc } from './centreline';

export const ROUNDABOUT = {
  /** Radius of the ring where the route's own zero runs. */
  radius: [19, 23] as [number, number],
  ease: 8,
  /** Island half-width at the mouth of each arm, between in and out. */
  splitter: 2,
  /** How far inside the route's own zero the ring's tarmac reaches. */
  inside: 1.5,
  /** Kerb to the solid part of an island. You may clip it, not climb it. */
  kerb: 0.6,
  /** Metres before the first bend that the left half has gone, and starts to. */
  gone: 26,
  going: 70,
  /** Metres before it that the splitter starts to open. */
  opens: 38,
  /** Half the width of the arms the race does not use. */
  arm: 5.5,
};

const HALF = TRACK.halfWidth;

/**
 * Straight over, or a quarter turn left by the third exit. Never the first:
 * turning right you are off the ring again before you are properly on it, and
 * all that is left is a corner with an island beside it.
 */
export type Way = 0 | 1;

/** The bends that take a route in, round and out, starting at `from`. */
export function ringArcs(from: number, radius: number, swing: number, turn: Way): Arc[] {
  const { ease } = ROUNDABOUT;
  const wide = radius + 2;
  const arcs: Arc[] = [];
  let s = from;
  const add = (angle: number, r: number): void => {
    const length = arcLength(angle, r, ease);
    arcs.push({ from: s, to: s + length, curvature: Math.sign(angle) / r, ease });
    s += length;
  };
  add(-swing, wide);
  add(swing * 2 + (turn * Math.PI) / 2, radius);
  add(-swing, wide);
  return arcs;
}

/**
 * How far right to turn at the splitter, in radians, for a ring of this radius
 * to have its middle dead ahead on the way in.
 *
 * That is what lets the other arms be put at right angles round it, and what
 * makes the way out the way in reflected.
 */
export function ringSwing(radius: number): number {
  const step = 0.5;
  const aside = (swing: number): number => {
    const arcs = ringArcs(0, radius, swing, 0);
    const middle = (arcs[1]!.from + arcs[1]!.to) / 2;
    const n = Math.round(middle / step) + 1;
    const bends = new Float64Array(n);
    for (let i = 0; i < n; i++) for (const a of arcs) bends[i]! += arcCurvature(a, i * step);
    const line = trace(bends, step);
    // Left of the way it is running, by the radius of the ring.
    return line.xs[n - 1]! + line.dz[n - 1]! * radius;
  };
  let low = 0.5;
  let high = 1.45;
  for (let i = 0; i < 30; i++) {
    const mid = (low + high) / 2;
    if (aside(mid) < 0) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

/** What is left of the road at some point on the way through. */
export interface Lanes {
  /** Lateral of the left of our own half. 0 on an ordinary road. */
  inner: number;
  /** Lateral of the right-hand edge. */
  outer: number;
  /** How much of the other half is still ours to ride on, 1 to 0. */
  other: number;
}

const { splitter, inside, gone, going, opens } = ROUNDABOUT;

/**
 * The road through a roundabout made of these arcs, written into `out`, or null
 * away from it. Asked several times a frame by everybody on the road.
 */
export function lanesThrough(arcs: readonly Arc[], s: number, out: Lanes): Lanes | null {
  const entry = arcs[0]!;
  const exit = arcs[2]!;
  if (s < entry.from - going || s > exit.to + going) return null;
  out.other = 0;
  if (s >= entry.to && s <= exit.from) {
    out.inner = -inside;
    out.outer = HALF;
    return out;
  }
  // The way out is the way in seen from the other end.
  const goingIn = s < entry.to;
  const near = goingIn ? entry.from : -exit.to;
  const far = goingIn ? entry.to : -exit.from;
  const at = goingIn ? s : -s;
  if (at >= near) {
    const round = smoothstep((at - near) / (far - near));
    out.inner = splitter - (splitter + inside) * round;
    out.outer = HALF + splitter * (1 - round);
    return out;
  }
  const left = near - at;
  const open = splitter * smoothstep((opens - left) / opens);
  out.inner = open;
  out.outer = HALF + open;
  out.other = smoothstep((left - gone) / (going - gone));
  return out;
}

/** Where a lane runs once the road has been squeezed. `lane` counts from the middle. */
export function laneThrough({ inner, outer }: Lanes, lane: number): number {
  const right = inner + (Math.abs(lane) / HALF) * (outer - inner);
  return lane < 0 ? -right : right;
}

/** Keep somebody in their lane as the road changes width under them. */
export function carried(lateral: number, was: Lanes, is: Lanes): number {
  if (lateral > was.outer) return lateral + is.outer - was.outer;
  if (lateral >= was.inner) {
    return is.inner + ((lateral - was.inner) * (is.outer - is.inner)) / (was.outer - was.inner);
  }
  // On the wrong side of the road. Going in, that half closes up and takes them
  // over with it; coming out it opens and nobody is made to use it.
  const closing = is.other < was.other ? is.other / was.other : 1;
  return is.inner + (lateral - was.inner) * closing;
}

/** Which of the four arms the route leaves by, counting round from the way in. */
export const exitArm = (turn: Way): 2 | 3 => (turn ? 3 : 2);

/** The angle the far side has to go round, from the arm we leave by to the one we came in by. */
export const farSweep = (swing: number, turn: Way): number =>
  Math.PI + 2 * swing - (exitArm(turn) * Math.PI) / 2;
