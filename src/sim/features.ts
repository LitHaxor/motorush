// Where the road does something: corners you have to brake for, roundabouts,
// streets that cross it, and bridges.
//
// Sited from the seed once the country and the splits are known, in the
// stretches of single road between splits, and spaced so each has room to be
// seen coming. Corners turn the road to a new direction for good, so unlike the
// wandering in between they can bring it back round on itself. Every layout is
// therefore laid out on the ground and looked at before it is used, and
// changed - always in the same order, so always to the same answer - until no
// part of the road comes near another.

import { CITY, TRACK } from './config';
import { makeRng } from './mathx';
import type { BiomeKind, BiomeSegment, DividedSection } from './biomes';
import {
  arcLength, arcOver, bendNoise, naturalCurvature, smoothstep, trace, type Arc, type Centreline,
} from './centreline';
import { exitArm, ringArcs, ringSwing, ROUNDABOUT, type Way } from './roundabout';
import type { Rng } from './types';

/** `straight` is somewhere a bridge would have gone, if there had been room for its valley. */
export type FeatureKind = 'turn' | 'roundabout' | 'junction' | 'bridge' | 'straight';

export type BridgeKind = 'beam' | 'arch' | 'cable';

export interface RoadFeature {
  kind: FeatureKind;
  /** The stretch it has to itself, run in and run out included. */
  from: number;
  to: number;
  /** The middle of what it is. */
  at: number;
  /** Which way it sends the road: 1 a quarter turn left, -1 right, 0 straight on. */
  turn: -1 | 0 | 1;
  radius: number;
  arcs: Arc[];
  /** The country it stands in, which decides what is built round it. */
  biome: BiomeKind;
  /** Junctions only: which sides a street comes in from, 1 the right. */
  cross?: (-1 | 1)[];
  /** Bridges only. */
  span?: {
    kind: BridgeKind;
    length: number;
    /** From the deck down to the bed of the river. */
    depth: number;
  };
  /** Roundabouts only. */
  ring?: {
    /** How far right the way in swings to meet it, in radians. */
    swing: number;
    /** Where the race goes: `turn` again, as one of the two ways there are. */
    way: Way;
    /** Arms that are there, counted round from the way in. The race uses two. */
    arms: number[];
    /** Which of the things that go in the middle this one has. */
    centre: number;
  };
}

const FEATURE_SALT = 0x2f0b;

export const JUNCTION = {
  /** Radius of the kerb where a street comes in. */
  corner: 6,
  /** Middle of the street to the near edge of the crossing beside it. */
  crossing: 9.3,
};

export const BRIDGE = {
  /** How long each kind is, and how likely it is where there is room for any. */
  beam: { length: [110, 160] as [number, number], depth: [13, 18] as [number, number], weight: 1 },
  arch: { length: [150, 200] as [number, number], depth: [18, 26] as [number, number], weight: 1.1 },
  cable: { length: [260, 330] as [number, number], depth: [20, 28] as [number, number], weight: 1.4 },
  /** Straight road to the start of the deck, and from the end of it. */
  approach: 65,
  /** Edge line to parapet. There is no verge up there to run onto. */
  kerb: 1.6,
  /** Metres over which the verge narrows down to that. */
  narrowing: 60,
  /** Its valley runs this far either way without meeting the road again. */
  clear: 330,
};
const QUARTER = Math.PI / 2;

export const FEATURES = {
  /** Nothing before this, so the field has sorted itself out first. */
  firstAt: 380,
  /** Nor this near the line, which is meant to be a sprint. */
  finishClear: 220,
  /** Clear of the start of a split and of the end of one. */
  splitClear: 30,
  /** Open road between one and the next. */
  gap: [60, 190] as [number, number],
  /** Metres over which the road's own wandering dies away before one. */
  settle: 60,
  turn: {
    /** Straight before the corner, to see it and brake in, and after it. */
    runIn: 85,
    runOut: 45,
    /** Built-up corners are tighter than open ones. */
    tight: [18, 26] as [number, number],
    open: [24, 35] as [number, number],
  },
  junction: { runIn: 70, runOut: 55 },
  roundabout: {
    /** Long enough for the left half of the road to have gone somewhere. */
    runIn: 120,
    runOut: 95,
  },
  /**
   * How close two parts of the road may come that are not next to each other.
   * Room for the verges, and a row of buildings, on both.
   */
  apart: 95,
  /** How much clear water there has to be off a coast road. */
  sea: 330,
};

/**
 * What suits each kind of country, by weight. Nothing goes beside the sea or
 * among the paddies: both are laid out in lines alongside a road that has to
 * keep going the same way.
 */
const SUITS: Record<BiomeKind, Partial<Record<FeatureKind, number>>> = {
  city: { roundabout: 4, turn: 2, junction: 4 },
  village: { roundabout: 4, turn: 2, junction: 2 },
  country: { roundabout: 4, turn: 2.6, junction: 0.5, bridge: 1 },
  hills: { bridge: 1, turn: 2.4 },
  jungle: { bridge: 1, turn: 2.4 },
  mountain: { bridge: 0.8, turn: 1.8 },
  coast: {},
  paddy: {},
};
/** Out in the open there is often nothing at all. */
const NOTHING: Record<BiomeKind, number> = {
  city: 0, village: 0, country: 0.6, hills: 0.6, jungle: 0.6, mountain: 0.8, coast: 1, paddy: 1,
};
/** A sea and a flooded field reach past their own ends. */
const SPREAD: Partial<Record<BiomeKind, number>> = { coast: 170, paddy: 60 };

const kindAt = (biomes: readonly BiomeSegment[], s: number): BiomeKind =>
  biomes.find((b) => {
    const spread = SPREAD[b.kind] ?? 0;
    return s >= b.from - spread && s < b.to + spread;
  })?.kind ?? 'country';

function makeTurn(rng: Rng, from: number, biome: BiomeKind): RoadFeature {
  const { runIn, runOut, tight, open } = FEATURES.turn;
  const town = biome === 'city' || biome === 'village';
  const [least, most] = town ? tight : open;
  const radius = rng.range(least, most);
  // Streets meet square. Country corners only nearly do.
  const angle = QUARTER * (town ? 1 : rng.range(0.88, 1.08));
  const ease = Math.min(16, radius * 0.55);
  const length = arcLength(angle, radius, ease);
  return {
    kind: 'turn', from, to: from + runIn + length + runOut, at: from + runIn + length / 2,
    turn: 1, radius, biome,
    arcs: [{ from: from + runIn, to: from + runIn + length, curvature: 1 / radius, ease }],
  };
}

/** Swings are the same for the same radius, and take a moment to work out. */
const swings = new Map<number, number>();

function makeRoundabout(rng: Rng, from: number, biome: BiomeKind): RoadFeature {
  const { runIn, runOut } = FEATURES.roundabout;
  // Whole half-metres, so there are only so many of them.
  const radius = Math.round(rng.range(ROUNDABOUT.radius[0], ROUNDABOUT.radius[1]) * 2) / 2;
  const swing = swings.get(radius) ?? ringSwing(radius);
  swings.set(radius, swing);
  // Room for the longest way round it, whichever way it is taken in the end.
  const longest = ringArcs(from + runIn, radius, swing, 1);
  const f: RoadFeature = {
    kind: 'roundabout', from, to: longest[2]!.to + runOut, at: 0, turn: 0, radius, biome, arcs: [],
    ring: { swing, way: 0, arms: rng.chance(0.6) ? [0, 1, 2, 3] : [], centre: rng.int(0, 2) },
  };
  // Which arm is missing, if one is, waits on which the race goes out by.
  steer(f, rng.chance(0.6) ? 1 : 0);
  return f;
}

function makeJunction(rng: Rng, from: number, biome: BiomeKind): RoadFeature {
  const { runIn, runOut } = FEATURES.junction;
  // On one of the points the road is laid out from, so its middle is exactly
  // there and what is built round it meets what is built along the road.
  const at = Math.ceil((from + runIn) / TRACK.sampleStep) * TRACK.sampleStep;
  const side = rng.chance(0.5) ? 1 : -1;
  return {
    kind: 'junction', from, to: at + runOut, at, turn: 0, radius: 0, biome, arcs: [],
    // Straight across, or a street that only comes in from one side.
    cross: rng.chance(biome === 'city' ? 0.8 : 0.55) ? [1, -1] : [side],
  };
}

function makeBridge(rng: Rng, from: number, biome: BiomeKind): RoadFeature {
  const kinds = ['beam', 'arch', 'cable'] as const;
  let roll = rng() * kinds.reduce((sum, k) => sum + BRIDGE[k].weight, 0);
  const kind = kinds.find((k) => (roll -= BRIDGE[k].weight) <= 0) ?? 'beam';
  const length = rng.range(BRIDGE[kind].length[0], BRIDGE[kind].length[1]);
  const depth = rng.range(BRIDGE[kind].depth[0], BRIDGE[kind].depth[1]);
  return {
    kind: 'bridge', from, to: from + length + BRIDGE.approach * 2, at: from + BRIDGE.approach + length / 2,
    turn: 0, radius: 0, biome, arcs: [], span: { kind, length, depth },
  };
}

/** Send the road a different way out of a feature. A roundabout has no way right. */
function steer(f: RoadFeature, turn: -1 | 0 | 1): void {
  if (!f.ring) {
    f.turn = turn;
    f.arcs = f.arcs.map((a) => ({ ...a, curvature: Math.abs(a.curvature) * turn }));
    return;
  }
  const way: Way = turn > 0 ? 1 : 0;
  f.turn = way;
  f.ring.way = way;
  f.arcs = ringArcs(f.from + FEATURES.roundabout.runIn, f.radius, f.ring.swing, way);
  f.at = (f.arcs[1]!.from + f.arcs[1]!.to) / 2;
  if (f.ring.arms.length < 4) f.ring.arms = [0, exitArm(way), way === 0 ? 1 : 2];
}

const MAKERS: Record<FeatureKind, (rng: Rng, from: number, biome: BiomeKind) => RoadFeature> = {
  turn: makeTurn,
  roundabout: makeRoundabout,
  junction: makeJunction,
  bridge: makeBridge,
  straight: makeBridge,
};

/** Deal one that suits, leaning away from what this race already has. */
function pick(rng: Rng, biome: BiomeKind, sofar: readonly RoadFeature[]): FeatureKind | null {
  const choices = (Object.entries(SUITS[biome]) as [FeatureKind, number][]).map(
    ([kind, w]): [FeatureKind, number] => [kind, w / (1 + 0.6 * sofar.filter((f) => f.kind === kind).length)],
  );
  let roll = rng() * choices.reduce((sum, [, w]) => sum + w, NOTHING[biome]);
  for (const [kind, weight] of choices) {
    roll -= weight;
    if (roll <= 0) return kind;
  }
  return null;
}

/** The stretches of single road between splits, and between start and finish. */
function openRoad(divided: readonly DividedSection[], finish: number): [number, number][] {
  const out: [number, number][] = [];
  let from = FEATURES.firstAt;
  const clear = TRACK.medianRamp + FEATURES.splitClear;
  for (const d of divided) {
    if (d.from - clear > from) out.push([from, d.from - clear]);
    from = Math.max(from, d.to + clear);
  }
  if (from < finish) out.push([from, finish]);
  return out.map(([a, b]): [number, number] => [a, Math.min(b, finish)]).filter(([a, b]) => b > a);
}

/** 1 where the road wanders as it likes, 0 where the layout is steering it. */
export function wander(features: readonly RoadFeature[], s: number): number {
  let free = 1;
  for (const f of features) {
    if (s < f.from - FEATURES.settle || s > f.to + FEATURES.settle) continue;
    free *= 1 - smoothstep(Math.min(s - f.from, f.to - s) / FEATURES.settle + 1);
  }
  return free;
}

/** How much of the slope each takes out of the road it stands on. */
const LEVEL: Record<FeatureKind, number> = {
  turn: 0.6, roundabout: 1, junction: 1, bridge: 1, straight: 1,
};

/** 1 where the road is held level, 0 where it climbs and falls as it likes. */
export function levelled(features: readonly RoadFeature[], s: number): number {
  let most = 0;
  for (const f of features) {
    if (s < f.from - FEATURES.settle || s > f.to + FEATURES.settle) continue;
    const into = Math.min(s - f.from, f.to - s) / FEATURES.settle + 1;
    most = Math.max(most, LEVEL[f.kind] * smoothstep(into));
  }
  return most;
}

/** Where people will want to cross because of what the road does there. */
export function crossingsFor(road: {
  rings: readonly { feature: RoadFeature; enter: number; leave: number }[];
  junctions: readonly { feature: RoadFeature }[];
}): number[] {
  const town = ({ feature }: { feature: RoadFeature }): boolean =>
    feature.biome === 'city' || feature.biome === 'village';
  return [
    // On the approaches, before the splitter takes the road to pieces.
    ...road.rings.filter(town)
      .flatMap(({ enter, leave }) => [enter - ROUNDABOUT.going - 8, leave + ROUNDABOUT.going + 5]),
    // Either side of the street that comes in.
    ...road.junctions.filter(town).flatMap(({ feature: { at } }) => [
      at - JUNCTION.crossing - CITY.crossingLength, at + JUNCTION.crossing,
    ]),
  ].sort((a, b) => a - b);
}

/** How the road bends for this seed when nothing has been put on it. */
function naturalBends(seed: number, length: number, step: number): Float64Array {
  const noise = bendNoise(seed);
  const out = new Float64Array(Math.ceil(length / step) + 2);
  for (let i = 0; i < out.length; i++) out[i] = naturalCurvature(noise, i * step);
  return out;
}

/** The road's own bends with the layout's laid over them. */
function withFeatures(
  natural: Float64Array, step: number, features: readonly RoadFeature[],
): Float64Array {
  const out = natural.slice();
  for (const f of features) {
    const first = Math.max(0, Math.floor((f.from - FEATURES.settle) / step));
    const last = Math.min(out.length - 1, Math.ceil((f.to + FEATURES.settle) / step));
    for (let i = first; i <= last; i++) {
      const s = i * step;
      out[i]! *= wander([f], s);
      for (const arc of f.arcs) out[i]! += arcOver(arc, s, step);
    }
  }
  return out;
}

/** The road for this seed as it lies on the ground, corners and all. */
export const layOut = (
  seed: number, length: number, step: number, features: readonly RoadFeature[] = [],
): Centreline => trace(withFeatures(naturalBends(seed, length, step), step, features), step);

/** The first place the road comes too near an earlier part of itself. */
export function closestPass(
  line: Centreline, biomes: readonly BiomeSegment[] = [],
): { early: number; late: number } | null {
  const every = Math.round(8 / line.step);
  const { xs, zs, dx, dz } = line;
  // Two legs of one corner are near each other because they join up. Follow
  // the road for this long and they are further apart than `apart` even so.
  const joined = FEATURES.apart * 2.4;
  const seas = biomes.filter((b) => b.kind === 'coast');
  for (let j = 0; j < xs.length; j += every) {
    for (let i = 0; i < j; i += every) {
      const ax = xs[j]! - xs[i]!;
      const az = zs[j]! - zs[i]!;
      const gap = (j - i) * line.step;
      if (gap > joined && ax * ax + az * az < FEATURES.apart * FEATURES.apart) {
        return { early: i * line.step, late: j * line.step };
      }
      // Nor may it wade out into a sea, whichever of the two is the coast road.
      if (gap < 400 || !seas.length || Math.abs(ax) > 700 || Math.abs(az) > 700) continue;
      for (const [shore, sign] of [[i, 1], [j, -1]] as const) {
        const s = shore * line.step;
        const sea = seas.find((b) => s > b.from - 170 && s < b.to + 170);
        if (!sea) continue;
        const along = sign * (ax * dx[shore]! + az * dz[shore]!);
        const across = sign * (-ax * dz[shore]! + az * dx[shore]!) * sea.side;
        if (across > 0 && across < FEATURES.sea && Math.abs(along) < 8) {
          return { early: i * line.step, late: j * line.step };
        }
      }
    }
  }
  return null;
}

/** Whether a valley running off either side of a bridge would meet the road again. */
function crowded(f: RoadFeature, line: Centreline): boolean {
  const { xs, zs, dx, dz, step } = line;
  const i = Math.round(f.at / step);
  const reach = f.span!.length / 2 + 110;
  for (let k = 0; k < xs.length; k += 4) {
    const s = k * step;
    if (s > f.from - 60 && s < f.to + 60) continue;
    const ax = xs[k]! - xs[i]!;
    const az = zs[k]! - zs[i]!;
    const along = ax * dx[i]! + az * dz[i]!;
    const across = az * dx[i]! - ax * dz[i]!;
    if (Math.abs(along) < reach && Math.abs(across) < BRIDGE.clear) return true;
  }
  return false;
}

/**
 * Choose what the road does and where.
 *
 * The first draft is dealt from the seed. Then, for as long as the road runs
 * too near itself, the last corner on the loop that caused it is turned the
 * other way, or a roundabout there taken straight over; and if that has been
 * tried, the corner is taken out. Every round uses one of those up, so it ends;
 * and with none left the road only wanders, which cannot bring it back round.
 */
export function siteFeatures(
  seed: number,
  length: number,
  finish: number,
  biomes: readonly BiomeSegment[],
  divided: readonly DividedSection[],
): RoadFeature[] {
  const rng = makeRng((seed ^ FEATURE_SALT) >>> 0);
  let features: RoadFeature[] = [];

  for (const [from, to] of openRoad(divided, finish - FEATURES.finishClear)) {
    // Not always the moment there is room, or every race would open with one.
    let s = from + rng.range(0, 110);
    while (s < to - 100) {
      // Asked about where the thing itself will be, not where its run in starts.
      const biome = kindAt(biomes, s + 110);
      const kind = pick(rng, biome, features);
      const f = kind && MAKERS[kind](rng, s, biome);
      const fits = f && f.to <= to && kindAt(biomes, f.at) === biome
        && [f.at - 60, f.at, f.at + 60, f.to].every((at) => f.kind in SUITS[kindAt(biomes, at)]);
      if (!fits) {
        s += 40;
        continue;
      }
      features.push(f);
      s = f.to + rng.range(FEATURES.gap[0], FEATURES.gap[1]);
    }
  }

  // Left or right at random, but leaning back toward the way the race set off.
  let quarters = 0;
  for (const f of features) {
    if (f.turn === 0) continue;
    // A roundabout that is not taken left is taken straight over, which helps
    // nobody back, so it mostly keeps the way it was dealt.
    const even = f.ring ? 0.85 : 0.5;
    const left = rng.chance(quarters === 0 ? even : quarters > 0 ? even - 0.3 : 0.8);
    if (left !== f.turn > 0) steer(f, left ? 1 : -1);
    quarters += f.turn;
  }

  const step = TRACK.sampleStep;
  const natural = naturalBends(seed, length, step);
  const tried = new Set<RoadFeature>();
  for (;;) {
    const line = trace(withFeatures(natural, step, features), step);
    const clash = closestPass(line, biomes);
    if (!clash) {
      // The road is where it is going to be. A bridge with no room for a valley
      // is just the straight piece of road it would have carried.
      return features.map((f) => (f.span && crowded(f, line) ? { ...f, kind: 'straight', span: undefined } : f));
    }
    const between = features.filter((f) => f.at > clash.early && f.at < clash.late);
    const corners = between.filter((f) => f.turn !== 0);
    const untried = corners.filter((f) => !tried.has(f)).pop();
    if (untried) {
      tried.add(untried);
      steer(untried, -untried.turn as -1 | 1);
      continue;
    }
    const culprit = corners.pop() ?? between.pop();
    // Nothing between the two but the road's own wandering.
    if (!culprit) return features;
    features = features.filter((f) => f !== culprit);
  }
}
