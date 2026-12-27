// Corners, ridden the way people ride them. An arrow is held for as long as the road goes
// that way, and as often as not nobody touches the brakes. The rider this used to be tested
// with steered for its lane sixty times a second, and never noticed that nobody else could.

import { describe, it, expect } from 'vitest';
import { assist } from '../../src/input/assist';
import { NEUTRAL_INPUT, stepRacer } from '../../src/sim/physics';
import type { Racer, RacerInput } from '../../src/sim/types';
import { World } from '../../src/sim/world';

const DT = 1 / 60;
type Kind = 'left turn' | 'right turn' | 'roundabout';
interface Corner { world: World; kind: Kind; from: number; to: number; seed: number }

const corners: Corner[] = Array.from({ length: 22 }, (_, i) => i + 1).flatMap((seed) => {
  const world = new World({ seed, weather: seed % 5 ? 'clear' : 'rain' });
  const { track } = world;
  const rings = track.rings.map((r): Corner => ({ world, seed, kind: 'roundabout', from: r.enter, to: r.leave }));
  const turns = track.features
    .filter((f) => !f.ring && f.arcs?.length && Math.abs(f.arcs[0]!.curvature) > 0.02)
    .map((f): Corner => ({
      world, seed, kind: f.arcs![0]!.curvature > 0 ? 'left turn' : 'right turn', from: f.arcs![0]!.from, to: f.arcs!.at(-1)!.to,
    }));
  // Come at from a stretch that can be ridden at the speed they are put down on it at.
  return [...rings, ...turns].filter((c) => c.from > 320 && !track.isForkAt(c.from - 250) && track.pace.speedAt(c.from - 250) > 76);
});

/** The arrow somebody would be holding: the way the road is about to go. */
const arrow = (r: Racer, { world: { track } }: Corner): number => {
  const bend = track.curvatureAt(r.s + r.speed * 0.12);
  return Math.abs(bend) > 1 / 90 ? -Math.sign(bend) : 0;
};

function ride(c: Corner, hands: (r: Racer) => Partial<RacerInput>, brakes = true) {
  const { world: { track }, from, to } = c;
  const r = Object.assign(c.world.localRacer, {
    s: from - 250, lateral: track.laneAt(4.5, from - 250), speed: 70, state: 'ride', bogged: 0, hop: 0, hopVel: 0,
    across: 0, bars: 0, lean: 0, health: 100, scrapeCooldown: 0, stagger: 0, staggerPush: 0,
  });
  const seen = { crashed: false, touched: false, off: false, over: 0, time: 0, slowest: 99 };
  for (; r.s < to + 25 && seen.time < 40; seen.time += DT) {
    const input = assist({ ...NEUTRAL_INPUT, ...hands(r) }, r, track, { brakes });
    for (const e of stepRacer(r, track, input, DT, { raceDistance: 1e9 })) {
      if (e.type === 'crash') seen.crashed = true;
      if (e.type === 'scrape' || e.type === 'jump') seen.touched = true;
    }
    if (r.s < from - 5 || r.s > to + 5) continue;
    if (track.isOffRoad(r.lateral, r.s)) seen.off = true;
    if (r.lateral < track.innerAt(r.s) - 0.6) seen.over += DT;
    seen.slowest = Math.min(seen.slowest, r.speed);
  }
  return seen;
}
const every = (hands: (c: Corner) => (r: Racer) => Partial<RacerInput>, brakes = true) =>
  corners.map((c) => ({ ...c, ...ride(c, hands(c), brakes) }));
const where = (list: { seed: number; kind: Kind; from: number }[]): string[] =>
  list.map((c) => `${c.kind} at ${Math.round(c.from)} of ${c.seed}`);

describe('a corner with the gas held down', () => {
  const runs = every((c) => (r) => ({ throttle: 1, steer: arrow(r, c) }));

  it('has enough of each to say so', () => {
    for (const kind of ['left turn', 'right turn', 'roundabout'] as const) {
      expect(runs.filter((r) => r.kind === kind).length, kind).toBeGreaterThan(8);
    }
  });

  it('is got round, every time, without touching anything', () => {
    expect(where(runs.filter((r) => r.crashed))).toEqual([]);
    expect(where(runs.filter((r) => r.touched))).toEqual([]);
    expect(where(runs.filter((r) => r.off))).toEqual([]);
  });

  it('is on your own side of the road', () => {
    expect(where(runs.filter((r) => r.over > 0.1))).toEqual([]);
  });

  it('is still a corner at a decent lick', () => {
    for (const r of runs) expect(r.slowest * 3.6, where([r])[0]).toBeGreaterThan(40);
  });
});

describe('a corner with no hands on the bars at all', () => {
  it('is got round too, further out', () => {
    const runs = every(() => () => ({ throttle: 1 }));
    expect(where(runs.filter((r) => r.crashed || r.touched || r.off))).toEqual([]);
  });
});

describe('a corner braked for by hand', () => {
  const byHand = (share: number) => every((c) => {
    // Looks at the paint five times a second, and does as it says.
    let look = 0;
    let want = 99;
    return (r) => {
      if ((look -= DT) <= 0) {
        look = 0.2;
        want = c.world.track.pace.speedAt(r.s + r.speed * 0.2) * share;
      }
      return { throttle: r.speed < want ? 1 : 0, brake: r.speed > want + 1.5 ? 1 : 0, steer: arrow(r, c) };
    };
  }, false);

  it('is got round by the paint', () => {
    expect(where(byHand(1).filter((r) => r.crashed || r.touched || r.off))).toEqual([]);
  });

  it('is quicker than having it done for you, for somebody who is good at it', () => {
    const auto = every((c) => (r) => ({ throttle: 1, steer: arrow(r, c) }));
    const total = (runs: { time: number }[]): number => runs.reduce((sum, r) => sum + r.time, 0) / runs.length;
    const good = byHand(1.08);
    expect(where(good.filter((r) => r.crashed))).toEqual([]);
    expect(total(good)).toBeLessThan(total(auto) - 0.1);
  });
});

describe('which way you are holding it', () => {
  it('is which way you go: in for the arrow into the bend, out for neither, further out for the other', () => {
    for (const c of corners.filter((k) => k.kind !== 'roundabout').slice(0, 14)) {
      const { track } = c.world;
      const way = -Math.sign(track.curvatureAt((c.from + c.to) / 2));
      const at = [1, 0, -1].map((steer) => {
        let middle = 0;
        const half = (c.from + c.to) / 2;
        ride(c, (r) => {
          if (r.s < half) middle = r.lateral * way;
          return { throttle: 1, steer: r.s > c.from ? steer * way : 0 };
        });
        return middle;
      });
      expect(at[0], where([c])[0]).toBeGreaterThan(at[1]! + 0.5);
      expect(at[1], where([c])[0]).toBeGreaterThan(at[2]! + 0.5);
    }
  });
});

describe('the rest of the road', () => {
  it('is left alone', () => {
    const { track } = new World({ seed: 4, weather: 'clear' });
    const straight = Array.from({ length: 300 }, (_, i) => 300 + i * 10)
      .find((s) => [0, 100, 200, 300, 400].every((d) => Math.abs(track.curvatureAt(s + d)) < 0.002 && track.pace.speedAt(s + d) > 80))!;
    const r = new World({ seed: 4 }).localRacer;
    Object.assign(r, { s: straight, lateral: 4, speed: 70 });
    for (const steer of [-1, -0.3, 0, 0.6, 1]) {
      const input: RacerInput = { ...NEUTRAL_INPUT, throttle: 1, nitrous: true, steer };
      expect(assist(input, r, track, { brakes: true })).toEqual(input);
    }
  });
});
