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

/** Which biome covers this point, or open country if none says otherwise. */
const biomeKindAt = (biomes: readonly BiomeSegment[], s: number): string =>
  biomes.find((b) => s >= b.from && s < b.to)?.kind ?? 'country';

/**
 * One layer of noise along the road. Layers sharing a field each start from
 * their own `offset` into it, or they would all begin from the same value.
 */
const layer = (noise: Noise, { amp, size }: { amp: number; size: number }, s: number, offset = 0): number =>
  amp * noise.along(s / size + offset);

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
}

/** Smooth 0..1 ramp used to keep the start straight so the grid is fair. */
const smoothstep = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

const TMP: TrackSample = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };

export class Track {
  readonly seed: number;
  readonly step: number;
  readonly length: number;
  readonly halfWidth: number;
  readonly shoulder: number;
  readonly count: number;

  private readonly bendNoise: Noise;
  private readonly hillNoise: Noise;

  /** Stretches where a median splits the carriageways. */
  readonly divided: readonly DividedSection[];

  readonly xs: Float64Array;
  readonly ys: Float64Array;
  readonly zs: Float64Array;
  readonly headings: Float64Array;
  readonly curvatures: Float64Array;

  /** Water surface height for each coast segment, keyed by its start. */
  readonly seaLevels = new Map<number, number>();
  private readonly biomes: readonly BiomeSegment[];

  constructor({
    seed = 1,
    length = TRACK.raceDistance + TRACK.runout,
    step = TRACK.sampleStep,
    biomes = [],
    divided = [],
  }: TrackOptions = {}) {
    this.biomes = biomes;
    this.divided = divided;
    this.seed = seed;
    this.step = step;
    this.length = length;
    this.halfWidth = TRACK.halfWidth;
    this.shoulder = TRACK.shoulder;

    this.bendNoise = makeNoise(seed ^ 0x51ed);
    this.hillNoise = makeNoise(seed ^ 0x7a11);

    // A sea has to be flat, so each coast section levels the road out and
    // records the water height to sit below it.
    for (const seg of biomes) {
      if (seg.kind !== 'coast') continue;
      const mid = (seg.from + seg.to) / 2;
      this.seaLevels.set(seg.from, this.rawElevation(mid) - TRACK.coastDrop);
    }

    const count = Math.ceil(length / step) + 2;
    this.count = count;
    this.xs = new Float64Array(count);
    this.ys = new Float64Array(count);
    this.zs = new Float64Array(count);
    this.headings = new Float64Array(count);
    this.curvatures = new Float64Array(count);

    let x = 0;
    let z = 0;
    let heading = 0;
    for (let i = 0; i < count; i++) {
      const s = i * step;
      const c = this.rawCurvature(s);
      this.xs[i] = x;
      this.ys[i] = this.elevation(s);
      this.zs[i] = z;
      this.headings[i] = heading;
      this.curvatures[i] = c;
      // Integrate forward for the next sample.
      heading += c * step;
      x += -Math.sin(heading) * step;
      z += -Math.cos(heading) * step;
    }
  }

  /**
   * Which way the road points at `s`, before the start is straightened.
   *
   * The noise is the direction, and the bends are read off it - not the other
   * way round. Curvature made of noise adds up without limit, so a few
   * kilometres in the road would curl round and cross itself. A direction made
   * of noise can only swing as far as the noise does.
   */
  private rawHeading(s: number): number {
    const n = this.bendNoise;
    const lively = 1 + layer(n, TRACK.cornerVariety, s, 500);
    return layer(n, TRACK.sweepers, s) + layer(n, TRACK.corners, s, 97) * lively;
  }

  /** Curvature (1/radius) of the centreline at distance `s`. */
  rawCurvature(s: number): number {
    const c = (this.rawHeading(s + 2) - this.rawHeading(s - 2)) / 4;
    // Ease into the tightest radius allowed. Gentle bends pass through all but
    // untouched; only the few that would be unrideable are opened out.
    const q = c * TRACK.minRadius;
    const eased = c / Math.sqrt(Math.sqrt(1 + q * q * q * q));
    // Hold the first stretch straight for the starting grid.
    return eased * smoothstep((s - 40) / 200);
  }

  /** Elevation before any biome levelling. */
  rawElevation(s: number): number {
    // Brought in over 400 m: any quicker and the ramp itself is the steepest
    // hill on the course.
    const y = layer(this.hillNoise, TRACK.climbs, s) + layer(this.hillNoise, TRACK.crests, s, 97);
    return y * smoothstep(s / 400);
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
    const { i, t } = this.indexAt(s);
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
   * Outer edge of the tarmac. The carriageways move outward around a median,
   * so each keeps its full width however wide the split gets.
   */
  edgeAt(s: number): number {
    return this.halfWidth + this.medianAt(s);
  }

  /** Centre of a traffic lane here, shifted out around any median. */
  laneAt(lane: number, s: number): number {
    const median = this.medianAt(s);
    return lane + Math.sign(lane) * median;
  }

  /** True once the given lateral offset has both wheels off the asphalt. */
  isOffRoad(lateral: number, s = 0): boolean {
    if (Math.abs(lateral) > this.edgeAt(s)) return true;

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
    if (median < TRACK.forkImpassableFrom) return false;
    if (biomeKindAt(this.biomes, s) !== 'city') return false;
    // The same forgiveness the grass gets: clipping the kerb is not a crash,
    // being in the island is.
    return Math.abs(lateral) < median - TRACK.medianForgiveness;
  }

  isOutOfBounds(lateral: number, s = 0): boolean {
    return Math.abs(lateral) > this.edgeAt(s) + this.shoulder;
  }

  /** Clamp a lateral offset to the drivable + shoulder corridor. */
  clampLateral(lateral: number, s = 0): number {
    const limit = this.edgeAt(s) + this.shoulder;
    const median = this.medianAt(s);
    const clamped = clamp(lateral, -limit, limit);
    // Never leave anyone stranded inside the island; push them to the nearer
    // carriageway.
    if (median > TRACK.medianMinEffective && Math.abs(clamped) < median) {
      return Math.sign(clamped || 1) * (median + 1.5);
    }
    return clamped;
  }
}
