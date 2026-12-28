// Procedural race track.
//
// The world is described in "track space": `s` is the distance travelled along
// the centreline and `lateral` is the signed offset from it (positive = rider's
// right). The centreline is baked once into flat arrays at construction time and
// linearly interpolated afterwards, which keeps per-frame lookups cheap and,
// more importantly, keeps the whole thing deterministic for a given seed.
//
// Orientation convention (shared with the renderer):
//   forward = (-sin h, 0, -cos h)   right = (cos h, 0, -sin h)
// so a mesh authored facing -Z is aligned with `mesh.rotation.y = heading`.

import { TRACK } from './config';
import { clamp } from './mathx';
import { makeNoise, type Noise } from './noise';
import type { TrackSample } from './types';
import { blendAt, type BiomeSegment, type DividedSection } from './biomes';
import { layer, OwnGround, smoothstep } from './centreline';
import { BRIDGE, JUNCTION, layOut, levelled, type BridgeKind, type RoadFeature } from './features';
import { carried, exitArm, farSweep, lanesThrough, laneThrough, ROUNDABOUT, type Lanes } from './roundabout';
import { Pace } from './pace';

/** Which biome covers this point, or open country if none says otherwise. */
const biomeKindAt = (biomes: readonly BiomeSegment[], s: number): string =>
  biomes.find((b) => s >= b.from && s < b.to)?.kind ?? 'country';

/** How far behind the start line the land is reckoned from. */
const RUNUP = 120;

/**
 * How far in towards the middle of a bend anybody may go, as a share of its
 * radius. Lines square to the road all cross there, and past it further left
 * is further right.
 */
const INSIDE = 0.82;

/** How finely the tarmac beside a way in or out is measured, in metres. */
const OPEN_STEP = 0.5;
/** And how fast it may close in, in metres across for each one along. */
const CLOSING = 0.9;

export interface TrackOptions {
  seed?: number;
  length?: number;
  step?: number;
  /** Biome layout, so coast sections can be levelled to a sea. */
  biomes?: readonly BiomeSegment[];
  /**
   * Where the road divides or forks. Decided alongside the biomes (see
   * `buildRoadLayout`) so a split cannot straddle a boundary. Omit for a plain
   * undivided road, which is what tests about handling want.
   */
  divided?: readonly DividedSection[];
  /** Corners and the like, already sited (see `siteFeatures`). */
  features?: readonly RoadFeature[];
  /** What tyres have to hold on to, against a dry road. */
  grip?: number;
}

const TMP: TrackSample = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
// Filled in and read back at once, sixty times a second for everybody.
const LANES: Lanes = { inner: 0, outer: 0, other: 1 };
const LANES_AHEAD: Lanes = { inner: 0, outer: 0, other: 1 };

/** Somewhere other roads meet ours, as it lies on the ground. */
export interface Site {
  feature: RoadFeature;
  /** Middle of it, and how high it is. All of it is level. */
  x: number;
  y: number;
  z: number;
  /** From the middle out to where the arms have opened into it. */
  reach: number;
  /** Unit vectors outward along each arm there is, and which it is. */
  arms: { x: number; z: number; use: 'in' | 'out' | 'closed'; length: number }[];
}

/** A cross street. Its arms are to our right and to our left, if it has both. */
export type Junction = Site;

export interface Ring extends Site {
  /** Radius where the route's own zero runs. */
  radius: number;
  /** Where the way in starts to bend, meets the ring, leaves it, and is straight again. */
  enter: number;
  on: number;
  off: number;
  leave: number;
  /** Tarmac to the left of our own on the way in and out, every half metre from `enter`. */
  open: Float64Array;
}

/** A bridge as it stands: the deck from one bank to the other. */
export interface Bridge {
  feature: RoadFeature;
  kind: BridgeKind;
  from: number;
  to: number;
  /** Height of the deck, all of which is level, and of the bed under the middle. */
  y: number;
  bed: number;
  /** Height of the river. */
  water: number;
}

/** Somewhere built on: a bar with round ends, or a disc if it has no length. */
export interface Plot {
  x: number;
  z: number;
  dx: number;
  dz: number;
  length: number;
  half: number;
}

/** How near another part of the road a side road may come before it stops. */
const ARM_CLEAR = 62;
const ARM_LONGEST = 210;

export class Track {
  readonly seed: number;
  readonly step: number;
  readonly length: number;
  readonly halfWidth: number;
  readonly shoulder: number;
  readonly count: number;

  private readonly hillNoise: Noise;
  /** Height of the road before any sea levels it, at each sample. */
  private readonly hills: Float64Array;
  private land: OwnGround | null = null;
  private ridden: Pace | null = null;

  /** Stretches where a median splits the carriageways. */
  readonly divided: readonly DividedSection[];
  /** Corners and everything else the road does on purpose, in order. */
  readonly features: readonly RoadFeature[];
  readonly grip: number;

  readonly xs: Float64Array;
  readonly ys: Float64Array;
  readonly zs: Float64Array;
  readonly headings: Float64Array;
  readonly curvatures: Float64Array;
  /** Unit vector the way the road runs, at each sample. */
  readonly dx: Float64Array;
  readonly dz: Float64Array;

  /** Roundabouts, in order. */
  readonly rings: readonly Ring[];
  /** Cross streets, in order. */
  readonly junctions: readonly Junction[];
  /** Everywhere other roads meet ours. */
  readonly sites: readonly Site[];
  /** Bridges, in order. */
  readonly bridges: readonly Bridge[];
  /** Ground taken up by something other than this road. Nothing may stand there. */
  readonly plots: Plot[] = [];

  /** Water surface height for each coast segment, keyed by its start. */
  readonly seaLevels = new Map<number, number>();
  private readonly biomes: readonly BiomeSegment[];

  constructor({
    seed = 1,
    length = TRACK.raceDistance + TRACK.runout,
    step = TRACK.sampleStep,
    biomes = [],
    divided = [],
    features = [],
    grip = 1,
  }: TrackOptions = {}) {
    this.grip = grip;
    this.biomes = biomes;
    this.divided = divided;
    this.features = features;
    this.seed = seed;
    this.step = step;
    this.length = length;
    this.halfWidth = TRACK.halfWidth;
    this.shoulder = TRACK.shoulder;

    const line = layOut(seed, length, step, features);
    this.count = line.xs.length;
    this.xs = line.xs;
    this.zs = line.zs;
    this.headings = line.headings;
    this.curvatures = line.curvatures;
    this.dx = line.dx;
    this.dz = line.dz;

    // Built up from the climbs rather than read straight off the noise, so a
    // corner can take the slope out of itself without a step at either end.
    this.hillNoise = makeNoise(seed ^ 0x7a11);
    this.hills = new Float64Array(this.count);
    let before = this.naturalElevation(0);
    this.hills[0] = before;
    for (let i = 1; i < this.count; i++) {
      const here = this.naturalElevation(i * step);
      this.hills[i] = this.hills[i - 1] + (here - before) * (1 - levelled(features, i * step));
      before = here;
    }

    // A sea has to be flat, so each coast section levels the road out and
    // records the water height to sit below it.
    for (const seg of biomes) {
      if (seg.kind !== 'coast') continue;
      const mid = (seg.from + seg.to) / 2;
      this.seaLevels.set(seg.from, this.rawElevation(mid) - TRACK.coastDrop);
    }

    this.ys = new Float64Array(this.count);
    for (let i = 0; i < this.count; i++) this.ys[i] = this.elevation(i * step);

    this.rings = features.filter((f) => f.ring).map((f) => this.layRing(f));
    for (const ring of this.rings) ring.open = this.layOpen(ring);
    this.junctions = features.filter((f) => f.cross).map((f) => this.layJunction(f));
    this.sites = [...this.rings, ...this.junctions];
    this.bridges = features.filter((f) => f.span).map((f) => {
      const { kind, length, depth } = f.span!;
      const from = f.at - length / 2;
      const y = this.sampleAt(f.at).y;
      const i = Math.floor(from / step);
      this.plots.push({ x: this.xs[i], z: this.zs[i], dx: this.dx[i], dz: this.dz[i], length, half: 14 });
      return { feature: f, kind, from, to: from + length, y, bed: y - depth, water: y - depth + 2.4 };
    });
    for (const { x, z, arms } of this.junctions) {
      for (const arm of arms) {
        this.plots.push({ x, z, dx: arm.x, dz: arm.z, length: arm.length, half: ROUNDABOUT.arm });
      }
    }
    for (const { x, z, radius, reach, arms } of this.rings) {
      this.plots.push({ x, z, dx: 0, dz: 0, length: 0, half: radius + this.halfWidth });
      for (const arm of arms) {
        // Every arm is wide where it meets the ring. Ours stay so until both
        // halves of the road are back together.
        const wide = reach + (arm.use === 'closed' ? 20 : ROUNDABOUT.going);
        this.plots.push({
          x, z, dx: arm.x, dz: arm.z, length: wide, half: this.halfWidth + ROUNDABOUT.splitter,
        });
        if (arm.use !== 'closed') continue;
        this.plots.push({ x, z, dx: arm.x, dz: arm.z, length: arm.length, half: ROUNDABOUT.arm });
      }
    }
  }

  private layRing(f: RoadFeature): Ring {
    const [entry, round, exit] = f.arcs as [RoadFeature['arcs'][0], RoadFeature['arcs'][0], RoadFeature['arcs'][0]];
    const i = Math.round(f.at / this.step);
    // To the left of the way it is running, by the radius.
    const x = this.xs[i] + this.dz[i] * f.radius;
    const z = this.zs[i] - this.dx[i] * f.radius;
    const back = Math.floor(entry.from / this.step);
    // Out along the way in is back the way we came.
    let ax = -this.dx[back];
    let az = -this.dz[back];
    const arms: Ring['arms'] = [];
    for (let k = 0; k < 4; k++) {
      if (f.ring!.arms.includes(k)) {
        const use = k === 0 ? 'in' : k === exitArm(f.ring!.way) ? 'out' : 'closed';
        arms.push({
          x: ax, z: az, use,
          length: use === 'closed' ? this.openGround(x, z, ax, az, f) : ARM_LONGEST,
        });
      }
      // A quarter turn round to the left, which is the way everybody goes.
      [ax, az] = [az, -ax];
    }
    return {
      feature: f, x, z, y: this.sampleAt(f.at).y, radius: f.radius, arms,
      reach: Math.sqrt((this.xs[back] - x) ** 2 + (this.zs[back] - z) ** 2),
      enter: entry.from, on: round.from, off: round.to, leave: exit.to,
      open: new Float64Array(0),
    };
  }

  /**
   * Between the end of a divider and the middle there is nothing on our left but the
   * rest of the ring. How much of it there is before the next thing with a kerb: the
   * middle, mostly, which is dead ahead of anybody who has come in too fast to turn.
   */
  private layOpen(ring: Ring): Float64Array {
    const { x, z, radius, enter, on, off, leave } = ring;
    const p = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
    const out = (s: number, left: number): number => {
      this.toWorld(s, -left, p);
      return Math.hypot(p.x - x, p.z - z);
    };
    const middle = radius - ROUNDABOUT.inside - ROUNDABOUT.kerb;
    const rim = radius + this.halfWidth;
    const open = new Float64Array(Math.ceil((leave - enter) / OPEN_STEP) + 1);
    for (let i = open.length - 1; i >= 0; i--) {
      const s = enter + i * OPEN_STEP;
      // Round the ring itself the middle is beside us, and further out than the ring
      // is where the dividers are.
      if (s >= on && s <= off) continue;
      const from = this.limitAt(s, -1);
      if (out(s, from) > rim + ROUNDABOUT.kerb) continue;
      let room = 0;
      while (room < 24) {
        const d = out(s, from + room + 0.25);
        if (d <= middle || d >= rim) break;
        room += 0.25;
      }
      // Never closing in faster than somebody can be moved over without a jerk.
      const next = i + 1 < open.length ? open[i + 1]! : 0;
      open[i] = Math.min(room, next + OPEN_STEP * CLOSING);
    }
    return open;
  }

  /** How far to the left of `limitAt` there is still road, and nothing to hit. */
  private openAt(s: number): number {
    const ring = this.ringAt(s);
    if (!ring || s <= ring.enter || s >= ring.leave) return 0;
    const at = (s - ring.enter) / OPEN_STEP;
    const i = Math.floor(at);
    const a = ring.open[i] ?? 0;
    return a + ((ring.open[i + 1] ?? 0) - a) * (at - i);
  }

  /**
   * How far out on one side there is something to stop a bike. `limitAt` is where our
   * own piece of road is fenced; at a roundabout there is more road beside it.
   */
  wallAt(s: number, side: number): number {
    return this.limitAt(s, side) + (side < 0 ? this.openAt(s) : 0);
  }

  private layJunction(f: RoadFeature): Junction {
    const i = Math.round(f.at / this.step);
    const x = this.xs[i];
    const z = this.zs[i];
    return {
      feature: f, x, z, y: this.ys[i], reach: this.halfWidth + JUNCTION.corner,
      arms: f.cross!.map((side) => {
        const ax = -this.dz[i] * side;
        const az = this.dx[i] * side;
        return { x: ax, z: az, use: 'closed', length: this.openGround(x, z, ax, az, f) };
      }),
    };
  }

  /** The cross street whose mouth or crossings are at `s`, if there is one. */
  junctionAt(s: number, within = 16): Junction | null {
    for (const j of this.junctions) if (Math.abs(j.feature.at - s) < within) return j;
    return null;
  }

  /** How far a side road can run from here before it is near our road again. */
  private openGround(x: number, z: number, dx: number, dz: number, f: RoadFeature): number {
    const every = Math.round(8 / this.step);
    for (let out = 40; out < ARM_LONGEST; out += 8) {
      const px = x + dx * out;
      const pz = z + dz * out;
      for (let i = 0; i < this.count; i += every) {
        const s = i * this.step;
        if (s > f.from - 60 && s < f.to + 60) continue;
        const ax = this.xs[i] - px;
        const az = this.zs[i] - pz;
        if (ax * ax + az * az < ARM_CLEAR * ARM_CLEAR) return out;
      }
    }
    return ARM_LONGEST;
  }

  /** Metres from a point beside the road to the nearest ground built on. */
  clearance(s: number, lateral: number): number {
    if (!this.plots.length) return Infinity;
    const { i, t } = this.indexAt(s);
    const j = i + 1;
    const dx = this.dx[i] + (this.dx[j] - this.dx[i]) * t;
    const dz = this.dz[i] + (this.dz[j] - this.dz[i]) * t;
    return this.clearanceAt(
      this.xs[i] + (this.xs[j] - this.xs[i]) * t - dz * lateral,
      this.zs[i] + (this.zs[j] - this.zs[i]) * t + dx * lateral,
    );
  }

  /** The same for a point on the map. */
  clearanceAt(x: number, z: number): number {
    let least = Infinity;
    for (const p of this.plots) {
      const ax = x - p.x;
      const az = z - p.z;
      const along = clamp(ax * p.dx + az * p.dz, 0, p.length);
      const ex = ax - p.dx * along;
      const ez = az - p.dz * along;
      least = Math.min(least, Math.sqrt(ex * ex + ez * ez) - p.half);
    }
    return least;
  }

  /** The roundabout the road is being squeezed for at `s`, if it is. */
  ringAt(s: number): Ring | null {
    for (const ring of this.rings) {
      if (s >= ring.enter - ROUNDABOUT.going && s <= ring.leave + ROUNDABOUT.going) return ring;
    }
    return null;
  }

  /**
   * Whether the kerb on the left here is the middle of a roundabout, rather than one
   * of the dividers on the way in and out of it. The one runs into the other, so it
   * is a matter of where on the ground that kerb is.
   */
  roundMiddle(s: number): boolean {
    const ring = this.ringAt(s);
    if (!ring || s < ring.enter || s > ring.leave) return false;
    const kerb = this.toWorld(s, -this.wallAt(s, -1));
    return Math.hypot(kerb.x - ring.x, kerb.z - ring.z) < ring.radius - ROUNDABOUT.inside + 1;
  }

  /** What is left of the road at a roundabout, or null where it is all there. */
  private lanes(s: number, out = LANES): Lanes | null {
    const ring = this.ringAt(s);
    return ring && lanesThrough(ring.feature.arcs, s, out);
  }

  /** Whether both kerbs run along beside the road here, to walk on and cross from. */
  walkable(s: number): boolean {
    return !this.ringAt(s) && !this.junctionAt(s) && Math.abs(this.curvatureAt(s)) < 0.012;
  }

  /** Whether the other half of the road is somewhere else entirely. */
  partedAt(s: number): boolean {
    const ring = this.ringAt(s);
    return ring !== null && s > ring.enter && s < ring.leave;
  }

  /**
   * How far a car coming the other way travels for each metre of `s`. Round a
   * roundabout it goes by the far side, which is not the same length.
   */
  stretchAgainst(s: number, lateral: number): number {
    const ring = this.ringAt(s);
    if (!ring || s <= ring.on || s >= ring.off) return this.stretch(s, this.partedAt(s) ? -lateral : lateral);
    const { feature: f, radius } = ring;
    return (farSweep(f.ring!.swing, f.ring!.way) * (radius - lateral)) / (ring.off - ring.on);
  }

  /**
   * Where something coming the other way is, and which way it is pointing,
   * while its half of the road is somewhere else. Null where it is not.
   *
   * The way in is our own reflected in the arm it is on, and so is the way
   * out; between them it follows the ring.
   */
  oncoming(
    s: number, lateral: number,
    out: TrackSample = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 },
  ): TrackSample | null {
    const ring = this.ringAt(s);
    if (!ring || s <= ring.enter || s >= ring.leave) return null;
    if (s <= ring.on) return this.mirrored(ring, 'in', s, lateral, out);
    if (s >= ring.off) return this.mirrored(ring, 'out', s, lateral, out);
    this.mirrored(ring, 'in', ring.on, lateral, out);
    const from = Math.atan2(out.z - ring.z, out.x - ring.x);
    const first = Math.hypot(out.x - ring.x, out.z - ring.z);
    this.mirrored(ring, 'out', ring.off, lateral, out);
    const to = Math.atan2(out.z - ring.z, out.x - ring.x);
    const last = Math.hypot(out.x - ring.x, out.z - ring.z);
    const { feature: f } = ring;
    const share = (s - ring.on) / (ring.off - ring.on);
    const reach = first * (1 - share) + last * share;
    // Angles here run clockwise seen from above, and going on up the road from
    // the way in is going round that way on this side. How far is known; what
    // it is out by, from there being no perfect circles, is taken up as it goes.
    const sweep = farSweep(f.ring!.swing, f.ring!.way);
    const angle = from + share * (sweep + Math.sin(to - from - sweep));
    const x = Math.cos(angle);
    const z = Math.sin(angle);
    out.x = ring.x + x * reach;
    out.y = ring.y;
    out.z = ring.z + z * reach;
    // Round to the left, with the middle on the left hand.
    out.heading = Math.atan2(-z, x);
    out.curvature = 1 / reach;
    return out;
  }

  /** Our own way in or out at `at`, reflected in its arm, coming instead of going. */
  private mirrored(
    ring: Ring, use: 'in' | 'out', at: number, lateral: number, out: TrackSample,
  ): TrackSample {
    let arm = ring.arms[0]!;
    for (const a of ring.arms) if (a.use === use) arm = a;
    const p = this.toWorld(at, -lateral, out);
    const dx = p.x - ring.x;
    const dz = p.z - ring.z;
    const twice = 2 * (dx * arm.x + dz * arm.z);
    const fx = -Math.sin(p.heading);
    const fz = -Math.cos(p.heading);
    const back = 2 * (fx * arm.x + fz * arm.z);
    out.x = ring.x + twice * arm.x - dx;
    out.z = ring.z + twice * arm.z - dz;
    out.heading = Math.atan2(back * arm.x - fx, back * arm.z - fz);
    out.curvature = 0;
    return out;
  }

  /**
   * How far the road changing width under them moves somebody sideways between
   * one point and the next.
   */
  carry(from: number, to: number, lateral: number): number {
    const was = this.lanes(from);
    const is = this.lanes(to, LANES_AHEAD);
    if (was && is) return carried(lateral, was, is) - lateral;
    const spread = this.medianAt(to) - this.medianAt(from);
    if (spread !== 0) return Math.sign(lateral || 1) * spread;
    // Somebody on the verge where it narrows for a bridge is taken in with it,
    // rather than ridden into the end of the parapet.
    if (this.bridges.length === 0) return 0;
    const limit = this.limitAt(to, lateral);
    const over = Math.abs(lateral) - (limit - 0.35);
    return over > 0 && limit < this.limitAt(from, lateral) ? -Math.sign(lateral) * over : 0;
  }

  private naturalElevation(s: number): number {
    // Brought in over 400 m: any quicker and the ramp itself is the steepest
    // hill on the course.
    const y = layer(this.hillNoise, TRACK.climbs, s) + layer(this.hillNoise, TRACK.crests, s, 97);
    return y * smoothstep(s / 400);
  }

  /** Elevation before any biome levelling. */
  rawElevation(s: number): number {
    const { i, t } = this.indexAt(s);
    return this.hills[i] + (this.hills[i + 1] - this.hills[i]) * t;
  }

  elevation(s: number): number {
    const raw = this.rawElevation(s);
    // Flatten out along the coast so the sea beside it can be level.
    const coast = blendAt(this.biomes, s, 'coast');
    if (coast <= 0) return raw;
    const seg = this.biomes.find(
      (b) => b.kind === 'coast' && s >= b.from - 160 && s <= b.to + 160,
    );
    if (!seg) return raw;
    const level = (this.seaLevels.get(seg.from) ?? raw - TRACK.coastDrop) + TRACK.coastDrop;
    return raw + (level - raw) * coast;
  }

  /** Index + fractional blend for a distance along the track. */
  indexAt(s: number): { i: number; t: number } {
    const clamped = clamp(s, 0, this.length);
    const f = clamped / this.step;
    const i = Math.min(this.count - 2, Math.floor(f));
    return { i, t: f - i };
  }

  /**
   * Interpolated centreline sample. Pass `out` to avoid an allocation.
   *
   * Distances outside the baked range are extrapolated along the end heading
   * rather than clamped - the starting grid sits behind s=0 and the chase
   * camera sits behind that, so collapsing them onto the first sample would
   * stack the whole field on one spot.
   */
  sampleAt(s: number, out: TrackSample = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 }): TrackSample {
    if (s < 0 || s > this.length) {
      const atStart = s < 0;
      const edge = atStart ? 0 : this.count - 1;
      const overshoot = atStart ? s : s - this.length;
      const heading = this.headings[edge];
      // forward = (-sin h, 0, -cos h)
      out.x = this.xs[edge] + -Math.sin(heading) * overshoot;
      out.y = this.ys[edge];
      out.z = this.zs[edge] + -Math.cos(heading) * overshoot;
      out.heading = heading;
      out.curvature = 0;
      return out;
    }
    // What `indexAt` does, without an object to say it in: this is asked hundreds
    // of times a frame. It has to come out the same to the last digit, or two
    // riders in a room would be on different roads.
    const f = s / this.step;
    const i = Math.min(this.count - 2, Math.floor(f));
    const t = f - i;
    const j = i + 1;
    out.x = this.xs[i] + (this.xs[j] - this.xs[i]) * t;
    out.y = this.ys[i] + (this.ys[j] - this.ys[i]) * t;
    out.z = this.zs[i] + (this.zs[j] - this.zs[i]) * t;
    out.heading = this.headings[i] + (this.headings[j] - this.headings[i]) * t;
    out.curvature = this.curvatures[i] + (this.curvatures[j] - this.curvatures[i]) * t;
    return out;
  }

  /**
   * Gradient of the road at `s`: positive is uphill, and it is a plain rise
   * over run (0.05 is a 5% climb). Taken from the baked samples so it always
   * matches the geometry the player can see.
   */
  slopeAt(s: number): number {
    const { i } = this.indexAt(s);
    return (this.ys[i + 1] - this.ys[i]) / this.step;
  }

  curvatureAt(s: number): number {
    const { i, t } = this.indexAt(s);
    return this.curvatures[i] + (this.curvatures[i + 1] - this.curvatures[i]) * t;
  }

  /**
   * Road covered at this distance out, for each metre of centreline.
   *
   * Round a corner the outside is the long way and the inside the short one: at
   * eighteen metres' radius, nine metres either side of the middle is one and a
   * half times as far or half as far. Anything travelling along `s` divides by
   * this, or it would race round the outside and crawl round the inside.
   */
  stretch(s: number, lateral: number): number {
    return Math.max(1 - INSIDE, 1 + this.curvatureAt(s) * lateral);
  }

  /**
   * How far out on each side is this bit of road's own ground, and not nearer
   * to some other part of it. Nothing beside the road may be put further out
   * than this, or it lands on the far side of a bend, or on the next one.
   */
  ownGround(s: number, side: number): number {
    this.land ??= new OwnGround(this, RUNUP);
    return this.land.at(s, side);
  }

  /** How fast it can be ridden, and by what line. */
  get pace(): Pace {
    return this.ridden ??= new Pace(this);
  }

  headingAt(s: number): number {
    const { i, t } = this.indexAt(s);
    return this.headings[i] + (this.headings[i + 1] - this.headings[i]) * t;
  }

  /** Track space -> world space. */
  toWorld(
    s: number,
    lateral: number,
    out: TrackSample = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 },
  ): TrackSample {
    const p = this.sampleAt(s, TMP);
    const cos = Math.cos(p.heading);
    const sin = Math.sin(p.heading);
    out.x = p.x + cos * lateral;
    out.y = p.y;
    out.z = p.z - sin * lateral;
    out.heading = p.heading;
    out.curvature = p.curvature;
    return out;
  }

  /**
   * Half-width of the central median here, 0 where the road is undivided.
   * Ramped at each end so a divided section opens up gradually rather than
   * a barrier appearing under your wheels.
   */
  medianAt(s: number): number {
    const ramp = TRACK.medianRamp;
    for (const seg of this.divided) {
      if (s < seg.from - ramp || s > seg.to + ramp) continue;
      const into = Math.min(s - (seg.from - ramp), seg.to + ramp - s) / ramp;
      // Ease in and out; a linear ramp makes the island arrive too squarely.
      const t = clamp(into, 0, 1);
      return seg.halfWidth * (t * t * (3 - 2 * t));
    }
    return 0;
  }

  /** 1 on an expressway, 0 off one, and in between while it is widening out. */
  expresswayAt(s: number): number {
    const ramp = TRACK.medianRamp;
    for (const seg of this.divided) {
      if (!seg.expressway || s < seg.from - ramp || s > seg.to + ramp) continue;
      return smoothstep(Math.min(s - (seg.from - ramp), seg.to + ramp - s) / ramp);
    }
    return 0;
  }

  /** 1 on a bridge, 0 away from one, and in between while the verge narrows down to it. */
  bridgeAt(s: number): number {
    for (const b of this.bridges) {
      if (s < b.from - BRIDGE.narrowing || s > b.to + BRIDGE.narrowing) continue;
      return smoothstep(1 + Math.min(s - b.from, b.to - s) / BRIDGE.narrowing);
    }
    return 0;
  }

  /** How far the tarmac goes, which on an expressway or a bridge is past the edge line. */
  pavedAt(s: number, side = 1): number {
    return this.edgeAt(s, side) + TRACK.express.hardShoulder * this.expresswayAt(s)
      + BRIDGE.kerb * this.bridgeAt(s);
  }

  /** How far out our side of the road has been moved, from where it would be. */
  spreadAt(s: number): number {
    return this.medianAt(s) + TRACK.express.widen * this.expresswayAt(s);
  }

  /** True where the split is wide enough to be an island with a route each side. */
  isForkAt(s: number): boolean {
    const ramp = TRACK.medianRamp;
    for (const seg of this.divided) {
      if (s < seg.from - ramp || s > seg.to + ramp) continue;
      return seg.fork;
    }
    return false;
  }

  /**
   * Outer edge of the tarmac on one side, as a distance out. The carriageways
   * move outward around a median, so each keeps its full width however wide the
   * split gets.
   *
   * On the left of the way into a roundabout it can be less than nothing: there
   * the whole of our half is to the right of the middle.
   */
  edgeAt(s: number, side = 1): number {
    const lanes = this.lanes(s);
    if (lanes) return side < 0 ? this.halfWidth * lanes.other - lanes.inner : lanes.outer;
    return this.halfWidth + this.spreadAt(s);
  }

  /** Lateral of the left-hand edge of our own half of the road. */
  innerAt(s: number): number {
    return this.lanes(s)?.inner ?? this.medianAt(s);
  }

  /** Centre of a traffic lane here, shifted out around any median. */
  laneAt(lane: number, s: number): number {
    const lanes = this.lanes(s);
    if (lanes) return laneThrough(lanes, lane);
    const fast = this.expresswayAt(s);
    let out = Math.abs(lane);
    if (out > this.halfWidth) {
      // The third lane, which closes into the second where there is none.
      const [, second, third] = TRACK.express.lanes;
      out = TRACK.laneCentres[3] + (third - second) * fast;
    }
    // The other two are a little nearer each other to make room for it.
    out *= 1 + (TRACK.express.lanes[1] / TRACK.laneCentres[3] - 1) * fast;
    return Math.sign(lane) * (out + this.medianAt(s));
  }

  /** Which edge of the road somebody is nearer to: -1 the left, 1 the right. */
  sideOf(lateral: number, s: number): -1 | 1 {
    return lateral * 2 < this.edgeAt(s, 1) - this.edgeAt(s, -1) ? -1 : 1;
  }

  /** True once the given lateral offset has both wheels off the asphalt. */
  isOffRoad(lateral: number, s = 0): boolean {
    if (lateral > this.pavedAt(s, 1)) return true;
    if (-lateral > this.pavedAt(s, -1)) {
      const open = this.openAt(s);
      if (open === 0 || -lateral > this.limitAt(s, -1) + open - ROUNDABOUT.kerb) return true;
    }
    // Nor is there any grass in the middle of an expressway.
    if (this.expresswayAt(s) > 0) return false;

    // The median is grass, not tarmac - but only once there is actually a
    // strip wide enough to be in. Treating the hairline at the very start of
    // the ramp as grass drops anyone riding the centre line straight to
    // off-road grip, which feels like the bike breaking rather than like
    // running onto a verge.
    const median = this.medianAt(s);
    if (median < TRACK.medianMinEffective) return false;
    return Math.abs(lateral) < median - TRACK.medianForgiveness;
  }

  /**
   * Hard limit: past this you are in the trees / barrier.
   *
   * A fork's island is deliberately NOT included. There is no designed way
   * across, but it is grass rather than a wall - thread the gaps between the
   * trees at off-road speed and you can get to the other carriageway. Paying
   * for it in lost time is a better rule than an invisible barrier.
   */
  /**
   * Is this spot built on, rather than merely off the road?
   *
   * Only in town. A city island is a block of buildings from kerb to kerb -
   * there is no way through it, and nothing useful the simulation could do
   * with the gaps, so the whole strip is solid.
   *
   * Out of town an island is grass with trees on it, and those trees are
   * obstacles in their own right. Treating the strip itself as solid there was
   * wrong: it put an invisible wall across open grass, so a rider cutting a
   * corner went down with nothing in sight to have hit. On a country split you
   * may ride the island; you simply have to miss the trunks.
   */
  isBlocked(lateral: number, s = 0): boolean {
    const median = this.medianAt(s);
    if (this.barrierAt(s)) return Math.abs(lateral) < TRACK.express.barrierReach;
    if (median < TRACK.forkImpassableFrom) return false;
    if (biomeKindAt(this.biomes, s) !== 'city') return false;
    // The same forgiveness the grass gets: clipping the kerb is not a crash,
    // being in the island is.
    return Math.abs(lateral) < median - TRACK.medianForgiveness;
  }

  /** Whether there is a concrete barrier down the middle here. */
  barrierAt(s: number): boolean {
    return this.expresswayAt(s) > 0 && this.medianAt(s) >= TRACK.express.barrierFrom;
  }

  /** How far out from the middle is clear of whatever is built down it. */
  clearOfMiddle(s: number): number {
    return this.barrierAt(s) ? TRACK.express.barrierReach + 0.1 : this.medianAt(s) + 1.5;
  }

  isOutOfBounds(lateral: number, s = 0): boolean {
    return lateral > this.wallAt(s, 1) || -lateral > this.wallAt(s, -1);
  }

  /**
   * Where the barrier stands on one side: past the shoulder, or short of the
   * middle of the bend if that is nearer.
   */
  limitAt(s: number, side: number): number {
    const lanes = side < 0 ? this.lanes(s) : null;
    if (lanes) {
      // An island with a kerb round it, and no verge between the two.
      const { kerb } = ROUNDABOUT;
      return this.edgeAt(s, -1) + kerb + (this.shoulder - kerb) * lanes.other;
    }
    const out = this.edgeAt(s, side) + this.shoulder - (this.shoulder - BRIDGE.kerb) * this.bridgeAt(s);
    const inward = side < 0 ? this.curvatureAt(s) : -this.curvatureAt(s);
    return inward * out > INSIDE ? INSIDE / inward : out;
  }

  /** Clamp a lateral offset to the drivable + shoulder corridor. */
  clampLateral(lateral: number, s = 0): number {
    const median = this.medianAt(s);
    const clamped = clamp(lateral, -this.wallAt(s, -1), this.wallAt(s, 1));
    // Never leave anyone stranded inside the island; push them to the nearer
    // carriageway.
    if (median > TRACK.medianMinEffective && Math.abs(clamped) < median) {
      return Math.sign(clamped || 1) * (median + 1.5);
    }
    return clamped;
  }
}
