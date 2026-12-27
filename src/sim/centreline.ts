// The line down the middle of the road, before anything is built on it.
//
// Two things bend it. Left alone it wanders, following noise; and where the
// layout has put a corner or a roundabout it follows that instead (features.ts).
// This file turns the two into points on the ground, and answers the question
// everything beside the road depends on: how far out from here is still nearer
// to here than to some other part of the road.
//
// The layout is chosen by trying it and looking at where the road went, so
// every browser has to get the identical line or they would choose differently.
// Hence no Math.sin: directions are turned by plain arithmetic.

import { TRACK } from './config';
import { clamp } from './mathx';
import { makeNoise, type Noise } from './noise';

/** One steady bend with a run in and a run out. Positive is a left-hander. */
export interface Arc {
  from: number;
  to: number;
  /** One over the radius it settles to, signed. */
  curvature: number;
  /** Metres over which it tightens, and again over which it opens out. */
  ease: number;
}

/** Points every `step` metres along the road, and which way it runs at each. */
export interface Centreline {
  step: number;
  xs: Float64Array;
  zs: Float64Array;
  headings: Float64Array;
  curvatures: Float64Array;
  /** Unit vector the way the road runs. */
  dx: Float64Array;
  dz: Float64Array;
}

/** 0 to 1 with no jerk at either end. */
export const smoothstep = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

/**
 * One layer of noise along the road. Layers sharing a field each start from
 * their own `offset` into it, or they would all begin from the same value.
 */
export const layer = (
  noise: Noise, { amp, size }: { amp: number; size: number }, s: number, offset = 0,
): number => amp * noise.along(s / size + offset);

export const bendNoise = (seed: number): Noise => makeNoise(seed ^ 0x51ed);

/**
 * How the road bends at `s` when nothing tells it otherwise.
 *
 * The noise is the direction, and the bends are read off it - not the other
 * way round. Curvature made of noise adds up without limit, so a few
 * kilometres in the road would curl round and cross itself. A direction made
 * of noise can only swing as far as the noise does.
 */
export function naturalCurvature(noise: Noise, s: number): number {
  const heading = (at: number): number => {
    const lively = 1 + layer(noise, TRACK.cornerVariety, at, 500);
    return layer(noise, TRACK.sweepers, at) + layer(noise, TRACK.corners, at, 97) * lively;
  };
  const c = (heading(s + 2) - heading(s - 2)) / 4;
  // Ease into the tightest radius allowed. Gentle bends pass through all but
  // untouched; only the few that would be unrideable are opened out.
  const q = c * TRACK.minRadius;
  const eased = c / Math.sqrt(Math.sqrt(1 + q * q * q * q));
  // Hold the first stretch straight for the starting grid.
  return eased * smoothstep((s - 40) / 200);
}

/** Length of road an arc needs to come round by `angle` radians. */
export const arcLength = (angle: number, radius: number, ease: number): number =>
  Math.abs(angle) * radius + ease;

export function arcCurvature(arc: Arc, s: number): number {
  if (s <= arc.from || s >= arc.to) return 0;
  const into = Math.min(s - arc.from, arc.to - s);
  return arc.curvature * smoothstep(into / arc.ease);
}

/**
 * An arc's average over one sample's worth of road. Read at a point instead, a
 * short one comes round by a degree or two more or less than it was asked for.
 */
export function arcOver(arc: Arc, s: number, step: number): number {
  if (s + step < arc.from || s - step > arc.to) return 0;
  let sum = 0;
  for (let k = 0; k < 8; k++) sum += arcCurvature(arc, s + ((k + 0.5) / 8 - 0.5) * step);
  return sum / 8;
}

/**
 * Lay the road out on the ground from how it bends.
 *
 * `x`, `z` and `heading` are where it starts; the rest follows.
 */
export function trace(curvatures: Float64Array, step: number): Centreline {
  const count = curvatures.length;
  const line: Centreline = {
    step, curvatures,
    xs: new Float64Array(count), zs: new Float64Array(count), headings: new Float64Array(count),
    dx: new Float64Array(count), dz: new Float64Array(count),
  };
  let x = 0;
  let z = 0;
  let heading = 0;
  let dx = 0;
  let dz = -1;
  /** Turn left by a small angle: the series for sine and cosine, cut short. */
  const turn = (a: number): void => {
    const b = a * a;
    const sin = a * (1 - (b / 6) * (1 - (b / 20) * (1 - b / 42)));
    const cos = 1 - (b / 2) * (1 - (b / 12) * (1 - b / 30));
    const nx = dx * cos + dz * sin;
    const nz = dz * cos - dx * sin;
    // Rounding would let its length creep over four thousand of these.
    const fix = (3 - (nx * nx + nz * nz)) / 2;
    dx = nx * fix;
    dz = nz * fix;
  };
  for (let i = 0; i < count; i++) {
    line.xs[i] = x;
    line.zs[i] = z;
    line.headings[i] = heading;
    line.dx[i] = dx;
    line.dz[i] = dz;
    if (i === count - 1) break;
    // Step along the direction half way there, so an arc comes out round.
    const half = (curvatures[i]! + curvatures[i + 1]!) * step * 0.25;
    turn(half);
    x += dx * step;
    z += dz * step;
    turn(half);
    heading += half * 2;
  }
  return line;
}

/** Rows this far apart are close enough to read the ground's extent off. */
const ROW = 4;
/** Past this nothing is built, so nothing has to be kept apart. */
export const FAR = 260;

/**
 * How far out from the road, each side, is still this bit of road's own ground.
 *
 * Roll a ball along the kerb, as big as it will go without touching the road
 * anywhere else: this is its radius. Everything nearer than that belongs here,
 * everything further belongs to wherever the ball touched. On the inside of a
 * bend it is the radius of the bend, since that is where lines square to the
 * road all meet; between two legs of a hairpin it is half the gap.
 *
 * Laid out to this and no further, the land either side of the road tiles the
 * ground exactly once however the road doubles back.
 */
export class OwnGround {
  private readonly left: Float64Array;
  private readonly right: Float64Array;
  private readonly rows: number;

  constructor(line: Centreline, private readonly runup: number) {
    const every = Math.round(ROW / line.step);
    const n = Math.floor((line.xs.length - 1) / every) + 1;
    const before = Math.ceil(runup / ROW);
    this.rows = n + before;
    this.runup = before * ROW;
    const x = new Float64Array(this.rows);
    const z = new Float64Array(this.rows);
    for (let r = 0; r < this.rows; r++) {
      const i = Math.max(0, r - before) * every;
      const back = Math.min(0, r - before) * ROW;
      x[r] = line.xs[i]! + line.dx[i]! * back;
      z[r] = line.zs[i]! + line.dz[i]! * back;
    }
    this.left = new Float64Array(this.rows).fill(Infinity);
    this.right = new Float64Array(this.rows).fill(Infinity);
    const reach = FAR * 2.2;
    for (let r = 0; r < this.rows; r++) {
      const i = Math.max(0, r - before) * every;
      // Square to the road, pointing right.
      const nx = -line.dz[i]!;
      const nz = line.dx[i]!;
      let l = Infinity;
      let right = Infinity;
      for (let q = 0; q < this.rows; q++) {
        const ax = x[q]! - x[r]!;
        const az = z[q]! - z[r]!;
        if (ax > reach || ax < -reach || az > reach || az < -reach) continue;
        const across = nx * ax + nz * az;
        if (across > 1e-9) right = Math.min(right, (ax * ax + az * az) / (2 * across));
        else if (across < -1e-9) l = Math.min(l, (ax * ax + az * az) / (-2 * across));
      }
      this.left[r] = l;
      this.right[r] = right;
    }
  }

  /** Metres out from the centreline at `s`, on the side `side` points to. */
  at(s: number, side: number): number {
    const row = clamp((s + this.runup) / ROW, 0, this.rows - 1);
    const i = Math.min(this.rows - 2, Math.floor(row));
    const field = side < 0 ? this.left : this.right;
    const a = Math.min(field[i]!, 4 * FAR);
    const b = Math.min(field[i + 1]!, 4 * FAR);
    return a + (b - a) * (row - i);
  }
}
