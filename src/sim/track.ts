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
import { layOut, levelled, type RoadFeature } from './features';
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
}

const TMP: TrackSample = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };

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

  readonly xs: Float64Array;
  readonly ys: Float64Array;
  readonly zs: Float64Array;
  readonly headings: Float64Array;
  readonly curvatures: Float64Array;
  /** Unit vector the way the road runs, at each sample. */
  readonly dx: Float64Array;
  readonly dz: Float64Array;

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
  }: TrackOptions = {}) {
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
    return Math.abs(lateral) > this.limitAt(s, lateral);
  }

  /**
   * Where the barrier stands on one side: past the shoulder, or short of the
   * middle of the bend if that is nearer.
   */
  limitAt(s: number, side: number): number {
    const out = this.edgeAt(s) + this.shoulder;
    const inward = side < 0 ? this.curvatureAt(s) : -this.curvatureAt(s);
    return inward * out > INSIDE ? INSIDE / inward : out;
  }

  /** Clamp a lateral offset to the drivable + shoulder corridor. */
  clampLateral(lateral: number, s = 0): number {
    const median = this.medianAt(s);
    const clamped = clamp(lateral, -this.limitAt(s, -1), this.limitAt(s, 1));
    // Never leave anyone stranded inside the island; push them to the nearer
    // carriageway.
    if (median > TRACK.medianMinEffective && Math.abs(clamped) < median) {
      return Math.sign(clamped || 1) * (median + 1.5);
    }
    return clamped;
  }
}
