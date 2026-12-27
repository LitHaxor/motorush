// Where a building is allowed to stand.
//
// One rule, in one place, that every placement goes through: nothing may
// overhang the tarmac. It lives here rather than inside the scenery builder
// because it is arithmetic, not rendering - so it can be tested directly,
// and because the same rule has to hold for the rows beside the road and for
// the blocks on an island between two carriageways.
//
// The whole problem is that buildings are straight and roads are not.

/**
 * How far the ends of a straight block bow away from the centreline.
 *
 * A building is placed tangent to the road at its own midpoint, so on a bend
 * its two ends swing off that tangent. The distance is the sagitta of the
 * chord, `L² / 8R`, and with curvature `k = 1/R` that is `L²k/8`.
 *
 * On a straight it is zero. On a fifty-metre block around a two-hundred-metre
 * radius it is 1.6m, which is the difference between a pavement and a lane.
 */
export function chordBow(length: number, curvature: number): number {
  const k = Math.abs(curvature);
  if (!Number.isFinite(k) || !Number.isFinite(length) || k === 0) return 0;
  return (length * length * k) / 8;
}

/**
 * The longest a straight block can be and still follow the curve.
 *
 * The inverse of `chordBow`: given how far the ends may stray from the arc,
 * how long may the block be. This is how a straight-sided terrace lines a
 * bending road - not by standing further back, which splays the street open
 * where it should be tightest, but by being built in shorter lengths, each
 * one hugging its own piece of the curve. Which is how terraces are actually
 * built.
 */
export function maxChordLength(curvature: number, allowedBow: number): number {
  const k = Math.abs(curvature);
  if (!Number.isFinite(k) || k === 0) return Infinity;
  return Math.sqrt((8 * Math.max(0, allowedBow)) / k);
}

/**
 * How far out a row beside the road has to sit.
 *
 * `edge` is where the tarmac stops and `base` is the setback the street wants.
 * The bow is added rather than hoped about: on the inside of a bend it is the
 * building's ends, not its middle, that reach the kerb first.
 */
export function outerSetback(edge: number, base: number, bow: number): number {
  return edge + base + bow;
}

/**
 * The deepest a block on an island can be without touching either carriageway.
 *
 * Measured across the island, so it is halved from the space available: the
 * island's half-width, less its own pavement, less the bow. Returns zero when
 * there is nothing left worth building on, which the caller reads as "leave
 * this stretch empty".
 */
export function islandDepth(median: number, pavement: number, bow: number): number {
  return Math.max(0, median - pavement - bow) * 2;
}

/** The plan of a building: where its middle is, which way it lies, how big. */
export interface Footprint {
  x: number;
  z: number;
  /** Along its length, as a turn about the vertical. */
  turn: number;
  halfLength: number;
  halfDepth: number;
}

/** Corners, and points along each wall no further apart than a doorway. */
export function outline(f: Footprint): [number, number][] {
  const cos = Math.cos(f.turn);
  const sin = Math.sin(f.turn);
  const out: [number, number][] = [];
  for (const u of [-1, -0.5, 0, 0.5, 1]) {
    for (const v of [-1, 0, 1]) {
      if (Math.abs(u) < 1 && v === 0) continue;
      const a = u * f.halfLength;
      const b = v * f.halfDepth;
      out.push([f.x + cos * a + sin * b, f.z - sin * a + cos * b]);
    }
  }
  return out;
}

/** A road as this file needs it: points along the middle, and its width. */
export interface RoadPlan {
  xs: ArrayLike<number>;
  zs: ArrayLike<number>;
  step: number;
  count: number;
  edgeAt(s: number): number;
}

/**
 * How far the nearest wall is from the tarmac, looking at the road for `reach`
 * metres either way from `s`.
 *
 * The bow above is enough on a bend a car would not slow for. Round a street
 * corner a building beside one stretch of road can have its end in the next.
 */
export function wallToRoad(road: RoadPlan, f: Footprint, s: number, reach = 160): number {
  const first = Math.max(0, Math.floor((s - reach) / road.step));
  const last = Math.min(road.count - 1, Math.ceil((s + reach) / road.step));
  const walls = outline(f);
  let least = Infinity;
  for (let i = first; i <= last; i++) {
    const edge = road.edgeAt(i * road.step);
    for (const [x, z] of walls) {
      least = Math.min(least, Math.hypot(road.xs[i]! - x, road.zs[i]! - z) - edge);
    }
  }
  return least;
}

/** Do two buildings stand in each other? Apart along either's axes, they do not. */
export function overlaps(a: Footprint, b: Footprint): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  for (const f of [a, b]) {
    const cos = Math.cos(f.turn);
    const sin = Math.sin(f.turn);
    for (const [ux, uz] of [[cos, -sin], [sin, cos]] as const) {
      const spread = [a, b].reduce((sum, g) => sum
        + Math.abs(ux * Math.cos(g.turn) - uz * Math.sin(g.turn)) * g.halfLength
        + Math.abs(ux * Math.sin(g.turn) + uz * Math.cos(g.turn)) * g.halfDepth, 0);
      if (Math.abs(dx * ux + dz * uz) >= spread) return false;
    }
  }
  return true;
}

/**
 * Does this footprint clear the road?
 *
 * The check the other three exist to satisfy, kept separate so a placement can
 * be asserted rather than assumed. `lateral` is the centre of the footprint,
 * `halfDepth` its half-extent across the road, and `bow` what the curve adds
 * to that at the ends.
 */
export function clearsRoad(
  lateral: number,
  halfDepth: number,
  bow: number,
  edge: number,
): boolean {
  return Math.abs(lateral) - halfDepth - bow >= edge;
}
