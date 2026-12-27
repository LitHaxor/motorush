// Where the kerb runs in town, and where it is somebody else's to lay.
//
// On an open stretch of street there is a lane of parked cars between the tarmac
// and the pavement. Before a roundabout, a cross street or a corner the kerb
// comes out to the edge of the road and the lane is gone, which is how a street
// is built and also what keeps a parked car out of the way of anybody turning.
// Round the thing itself the verge belongs to whoever built it (junctions.ts,
// roundabouts.ts), and nothing of ours is laid there at all.

import { CITY, TRACK } from '../../sim/config';
import { smoothstep } from '../../sim/centreline';
import { clamp } from '../../sim/mathx';
import type { BiomeSegment } from '../../sim/biomes';
import type { Track } from '../../sim/track';
import { PLANNED, WARNED } from '../roadfeatures';
import { between, vergeless } from '../roadmesh';

export interface Stretch { from: number; to: number }

/** Beyond the furthest a bike can get. */
export const REACHED = TRACK.shoulder;
/** The kerb where there is a lane of cars in front of it, and where there is not. */
export const KERB = CITY.walkway[0] - 0.55;
const CLOSED = 0.05;
/** How far the pavement stands above the road. */
export const LIFT = 0.15;

/** Metres of taper, and how far short of the thing it is all the way out. */
const TAPER = 14;
const SHORT = 6;
/** Metres of clear view a sign is owed. */
const READ = 48;
/** Sharper than this is a street corner and not a bend. */
const CORNER = 0.012;

const sideIndex = (side: number): 0 | 1 => (side < 0 ? 0 : 1);

/** Where there is something to read beside the road: see roadfeatures.ts and junctions.ts. */
function signsBeside(track: Track, side: number): Stretch[] {
  const at = (s: number): Stretch => ({ from: s - 0.5, to: s + 0.5 });
  return track.features.flatMap((f) => {
    // The signal is over the road, a little past the middle of the junction.
    if (f.kind === 'junction') return [{ from: f.at - 14, to: f.at + 14 }];
    const [arc] = f.arcs;
    // A bridge, or where one would have gone. Neither is in a town.
    if (!arc) return [];
    const warned = at(arc.from - WARNED);
    if (f.kind === 'roundabout') return side > 0 ? [warned, at(arc.from - PLANNED)] : [warned];
    // Chevrons, round the outside of it.
    return side === f.turn ? [warned, { from: arc.from, to: arc.to }] : [warned];
  });
}

export class Kerbs {
  /** Verge that is not ours, on the left and on the right. */
  private readonly theirs: [Stretch[], Stretch[]];
  /** Everything the parked lane has to be gone by. */
  private readonly shut: [Stretch[], Stretch[]];
  readonly corners: Stretch[] = [];
  private readonly signs: [Stretch[], Stretch[]];

  constructor(private readonly track: Track, private readonly biomes: readonly BiomeSegment[], gates: readonly number[] = []) {
    let from: number | null = null;
    for (let s = 0; s <= track.length; s += 2) {
      const sharp = Math.abs(track.curvatureAt(s)) > CORNER;
      if (sharp) from ??= s;
      else if (from !== null) {
        this.corners.push({ from, to: s });
        from = null;
      }
    }
    const ends = biomes.filter((b) => b.kind === 'city').flatMap((b) => [{ from: b.from - 1, to: b.from }, { from: b.to, to: b.to + 1 }]);
    this.theirs = [vergeless(track, -1), vergeless(track, 1)];
    // The start and the finish are things to see coming as well.
    const towers = gates.map((s) => ({ from: s - 0.5, to: s + 0.5 }));
    this.signs = [-1, 1].map((side) => [...signsBeside(track, side), ...towers]) as [Stretch[], Stretch[]];
    // The pavement comes out round a sign as well, or there is a car parked
    // where its post goes and a van in front of what it says.
    this.shut = [-1, 1].map((side) => [
      ...this.theirs[sideIndex(side)], ...this.corners, ...ends,
      ...this.signs[sideIndex(side)].filter((g) => g.to - g.from < 2),
    ]) as [Stretch[], Stretch[]];
  }

  /** Whether something tall by the kerb here would be in front of a sign or a signal. */
  hides(side: number, s: number): boolean {
    return this.signs[sideIndex(side)].some((g) => s > g.from - READ && s < g.to + 1);
  }

  /** The parts of a stretch whose verge is ours, on one side. */
  ours(side: number, from: number, to: number): Stretch[] {
    return between(from, to, this.theirs[sideIndex(side)]);
  }

  /** And the rest of it, which somebody else has laid. */
  others(side: number, from: number, to: number): Stretch[] {
    return this.theirs[sideIndex(side)]
      .map((g) => ({ from: Math.max(from, g.from), to: Math.min(to, g.to) })).filter((g) => g.to - g.from > 1);
  }

  /** How much of the parked lane there is here: none to all of it, 0 to 1. */
  open(side: number, s: number): number {
    let gap = Infinity;
    for (const g of this.shut[sideIndex(side)]) gap = Math.min(gap, Math.max(g.from - s, s - g.to, 0));
    return gap === Infinity ? 1 : smoothstep((gap - SHORT) / TAPER);
  }

  /** The parts of a stretch where all of the lane is there, to be parked in. */
  bays(side: number, from: number, to: number): Stretch[] {
    const wide = SHORT + TAPER;
    return between(from, to, this.shut[sideIndex(side)].map((g) => ({ from: g.from - wide, to: g.to + wide })));
  }

  /** How far out from the tarmac the kerb is. */
  out(side: number, s: number): number {
    return CLOSED + (KERB - CLOSED) * this.open(side, s);
  }

  /**
   * How high the ground is above the road, for somebody on foot in town. Stepped
   * up over a stride, or everybody crossing the road would twitch.
   */
  liftAt(s: number, lateral: number): number {
    if (!this.biomes.some((b) => b.kind === 'city' && s >= b.from && s <= b.to)) return 0;
    const side = lateral < 0 ? -1 : 1;
    const out = Math.abs(lateral);
    const median = this.track.medianAt(s);
    const island = median >= CITY.islandMinHalfWidth ? median - out : -1;
    const past = Math.max(island, out - this.track.edgeAt(s, side) - this.out(side, s));
    return LIFT * clamp(past / 0.35 + 0.5, 0, 1);
  }
}
