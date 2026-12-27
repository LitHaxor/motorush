// The map in the corner: that it says where things are, and says it about this race.

import { describe, it, expect } from 'vitest';
import { Chart, inside, MAP, type Dot, type Patch } from '../../src/ui/minimap';
import { Track } from '../../src/sim/track';
import { World } from '../../src/sim/world';
import { TRACK } from '../../src/sim/config';
import type { Racer } from '../../src/sim/types';
import { corner, roundabout } from './roads';

const WIDE = 240;
const TALL = 240;
/** Long enough for anything that eases to have got there. */
const SETTLED = 60;

/** A world whose road has been swapped for one made to order. */
function on(track: Track, seed = 12): World {
  const w = new World({ seed });
  Object.assign(w, { track });
  return w;
}

function put(r: Racer, s: number, lateral = 0, speed = 0): Racer {
  return Object.assign(r, { s, lateral, speed, state: 'ride' });
}

function chartOf(w: World, chart = new Chart()): Chart {
  chart.follow(w, SETTLED, WIDE, TALL);
  return chart;
}

const dots = (chart: Chart, kind: Dot['kind']): Dot[] =>
  chart.dots.slice(0, chart.shown).filter((d) => d.kind === kind);

const under = (patches: readonly Patch[], p: { x: number; z: number }): boolean =>
  patches.some((patch) => inside(patch.loops, p.x, p.z));

describe('which way round it is', () => {
  const w = new World({ seed: 59 });
  const me = w.localRacer;

  it('has right on the right and ahead at the top, wherever the road is pointing', () => {
    for (const s of [0, 400, 1200, 2428, 2783, 5018]) {
      put(me, s, 3, 50);
      const chart = chartOf(w);
      const { view } = chart;
      const here = w.track.toWorld(s, 3);
      const right = view.project(here.x + Math.cos(here.heading) * 30, here.z - Math.sin(here.heading) * 30);
      expect(right.x - view.x, `right at ${s}`).toBeCloseTo(30 * view.scale, 4);
      expect(right.y).toBeCloseTo(view.y, 4);
      const ahead = view.project(here.x - Math.sin(here.heading) * 30, here.z - Math.cos(here.heading) * 30);
      expect(ahead.x, `ahead at ${s}`).toBeCloseTo(view.x, 4);
      expect(view.y - ahead.y).toBeCloseTo(30 * view.scale, 4);
    }
  });

  it('keeps ahead at the top all the way round a corner', () => {
    const bend = on(new Track({ seed: 4, length: 1400, features: [corner(600, 24, 1)] }));
    const chart = new Chart();
    // Ridden, a sixtieth of a second at a time, as it is in a race.
    for (let s = 540; s < 660; s += 0.4) {
      put(bend.localRacer, s, 4, 24);
      chart.follow(bend, 1 / 60, WIDE, TALL);
      const p = bend.track.toWorld(s + 6, 4);
      const next = chart.view.project(p.x, p.z);
      const up = chart.view.y - next.y;
      expect(up, `at ${s}`).toBeGreaterThan(Math.abs(next.x - chart.view.x) * 1.5);
    }
    // And the arrow points the way the bike does, not where the map has got to.
    expect(Math.abs(chart.turn)).toBeLessThan(0.35);
  });

  it('puts you low down in the middle, with what is behind you still in sight', () => {
    const { view } = chartOf(w);
    expect(view.x).toBeCloseTo(WIDE / 2);
    expect(view.y).toBeGreaterThan(TALL * 0.66);
    expect(view.y).toBeLessThan(TALL * 0.85);
  });
});

describe('how much of the road it shows', () => {
  const w = new World({ seed: 59 });
  const reach = (speed: number): number => {
    put(w.localRacer, 1000, 3, speed);
    const { view } = chartOf(w);
    return view.y / view.scale;
  };

  it('is enough to brake in, at any speed there is', () => {
    expect(reach(74)).toBeGreaterThan(350);
    expect(reach(92)).toBeGreaterThan(400);
    expect(reach(92)).toBeLessThan(480);
    expect(reach(0)).toBeLessThan(300);
  });

  it('changes gradually, however suddenly the speed does', () => {
    put(w.localRacer, 1000, 3, 74);
    const chart = chartOf(w);
    let last = chart.view.scale;
    put(w.localRacer, 1000, 3, 0);
    for (let i = 0; i < 240; i++) {
      chart.follow(w, 1 / 60, WIDE, TALL);
      expect(chart.view.scale / last).toBeLessThan(1.02);
      expect(chart.view.scale / last).toBeGreaterThanOrEqual(1);
      last = chart.view.scale;
    }
    expect(TALL * MAP.rider / last).toBeLessThan(300);
  });
});

describe('the road on it', () => {
  /** Tarmac where the track has tarmac, and none where it has not. */
  function matches(w: World, from: number, to: number): void {
    const { track } = w;
    for (let s = from; s <= to; s += 7) {
      put(w.localRacer, s, 3, 74);
      const { route } = chartOf(w);
      const is = (lateral: number): boolean => under(route, track.toWorld(s, lateral));
      expect(is(track.edgeAt(s, 1) - 0.6), `right of ${s}`).toBe(true);
      expect(is(track.edgeAt(s, 1) + 0.6), `off the right of ${s}`).toBe(false);
      expect(is(0.6 - track.edgeAt(s, -1)), `left of ${s}`).toBe(true);
      expect(is(-0.6 - track.edgeAt(s, -1)), `off the left of ${s}`).toBe(false);
    }
  }

  it('is where the road is and as wide as it, round a corner as well', () => {
    matches(on(new Track({ seed: 4, length: 1400, features: [corner(600, 24, -1)] })), 480, 720);
  });

  it('goes the way we go at a roundabout', () => {
    matches(on(new Track({ seed: 4, length: 1800, features: [roundabout(600, 20, 1)] })), 500, 780);
  });

  it('parts round an island where it forks, and comes back together', () => {
    const fork = { from: 500, to: 900, fork: true, halfWidth: TRACK.forkHalfWidth };
    const w = on(new Track({ seed: 4, length: 1600, divided: [fork] }));
    put(w.localRacer, 640, 12, 74);
    const { route } = chartOf(w);
    const is = (s: number, lateral: number): boolean => under(route, w.track.toWorld(s, lateral));
    for (const s of [600, 700, 800]) {
      expect(is(s, 0), `the island at ${s}`).toBe(false);
      expect(is(s, 14)).toBe(true);
      expect(is(s, -14)).toBe(true);
    }
    expect(is(340, 0.3)).toBe(true);
    expect(is(1060, 0.3)).toBe(true);
  });

  it('is there behind the start line, where the grid is', () => {
    const w = new World({ seed: 12 });
    put(w.localRacer, -8, 3);
    expect(under(chartOf(w).route, w.track.toWorld(-12, 2))).toBe(true);
  });

  it('has the rest of a roundabout, and the other roads into it, apart from ours', () => {
    const w = on(new Track({ seed: 4, length: 1800, features: [roundabout(600, 20, 0)] }));
    const [ring] = w.track.rings;
    put(w.localRacer, 560, 4, 50);
    const chart = chartOf(w);
    // Round the far side, where only the traffic goes.
    const far = w.track.oncoming((ring!.on + ring!.off) / 2, -4)!;
    expect(under(chart.others, far)).toBe(true);
    expect(under(chart.route, far)).toBe(false);
    // The middle is grass.
    expect(under(chart.others, ring!)).toBe(false);
    expect(under(chart.route, ring!)).toBe(false);
    const shut = ring!.arms.filter((a) => a.use === 'closed');
    expect(shut).toHaveLength(2);
    for (const arm of shut) {
      expect(under(chart.others, { x: ring!.x + arm.x * 40, z: ring!.z + arm.z * 40 })).toBe(true);
    }
  });

  it('has the streets that cross it', () => {
    const w = new World({ seed: 72 });
    const [junction] = w.track.junctions;
    expect(junction).toBeDefined();
    put(w.localRacer, junction!.feature.at - 100, 4, 60);
    const { others } = chartOf(w);
    for (const arm of junction!.arms) {
      expect(under(others, { x: junction!.x + arm.x * 30, z: junction!.z + arm.z * 30 })).toBe(true);
    }
  });

  it('marks the corners that have to be braked for, and leaves the sweepers alone', () => {
    const w = on(new Track({ seed: 4, length: 1800, features: [corner(900, 24, 1)] }));
    put(w.localRacer, 700, 4, 74);
    const { route } = chartOf(w);
    const slow = (s: number): boolean => {
      const p = w.track.toWorld(s, 0);
      return route.some((patch) => inside(patch.slow, p.x, p.z));
    };
    expect(slow(900)).toBe(true);
    for (const s of [700, 760, 820, 980, 1050]) expect(slow(s), `at ${s}`).toBe(false);
  });

  it('marks a roundabout from the way in to the way out as the one thing', () => {
    // The way out of this one straightens up for a moment and then bends again.
    const w = new World({ seed: 43 });
    const [ring] = w.track.rings;
    put(w.localRacer, ring!.enter - 40, 4, 50);
    const { route } = chartOf(w);
    const marked: number[] = [];
    for (let s = ring!.enter - 90; s < ring!.leave + 90; s += 2) {
      const p = w.track.toWorld(s, 4);
      if (route.some((patch) => inside(patch.slow, p.x, p.z))) marked.push(s);
    }
    expect(marked[0]).toBeLessThan(ring!.on);
    expect(marked.at(-1)).toBeGreaterThan(ring!.off);
    expect(marked).toHaveLength((marked.at(-1)! - marked[0]!) / 2 + 1);
  });

  it('has the river under a bridge, and the edges of the bridge over it', () => {
    const w = new World({ seed: 28 });
    const [bridge] = w.track.bridges;
    expect(bridge).toBeDefined();
    const { at } = bridge!.feature;
    put(w.localRacer, at - 150, 4, 74);
    const { route, others } = chartOf(w);
    const water = others.filter((patch) => patch.water);
    expect(under(water, w.track.toWorld(at, 30))).toBe(true);
    expect(under(water, w.track.toWorld(at + 60, 0))).toBe(false);
    expect(route.flatMap((patch) => patch.rails).length).toBeGreaterThanOrEqual(2);
  });

  it('has the line at the end of it, right across', () => {
    const w = new World({ seed: 12 });
    const { finish } = chartOf(w);
    const middle = w.track.toWorld(w.raceDistance, 0);
    expect((finish.ax + finish.bx) / 2).toBeCloseTo(middle.x, 1);
    expect((finish.az + finish.bz) / 2).toBeCloseTo(middle.z, 1);
    expect(Math.hypot(finish.ax - finish.bx, finish.az - finish.bz))
      .toBeGreaterThanOrEqual(w.track.edgeAt(w.raceDistance) * 2);
  });
});

describe('who is on it', () => {
  function race(): World {
    const w = new World({ seed: 12 });
    w.racers.forEach((r, i) => put(r, 1000 + i * 12, i % 2 ? 2.5 : 6.5, 50));
    for (const c of w.traffic.cars) c.active = false;
    return w;
  }

  it('is everybody but the rider whose screen it is, whichever seat that is', () => {
    const w = race();
    for (const seat of [0, 5]) {
      w.localRacer = w.racers[seat]!;
      const chart = chartOf(w);
      const rivals = dots(chart, 'rival');
      expect(rivals.map((d) => d.color)).toEqual(
        w.racers.filter((r) => r !== w.localRacer).map((r) => r.color),
      );
      // The map is about them, and not about racer zero.
      const here = w.track.toWorld(w.localRacer.s, w.localRacer.lateral);
      const at = chart.view.project(here.x, here.z);
      expect(at.x).toBeCloseTo(chart.view.x, 6);
      expect(at.y).toBeCloseTo(chart.view.y, 6);
    }
    const zero = dots(chartOf(w), 'rival')[0]!;
    expect(zero.y).toBeGreaterThan(chartOf(w).view.y);
  });

  it('tells the police from the riders, and only when there are any', () => {
    const w = race();
    w.localRacer = w.racers[3]!;
    expect(dots(chartOf(w), 'police')).toHaveLength(0);
    w.adoptCops([40]);
    put(w.cop!, w.localRacer.s - 50, 2);
    const chart = chartOf(w);
    const [cop, ...more] = dots(chart, 'police');
    expect(more).toHaveLength(0);
    expect(cop!.y).toBeGreaterThan(chart.view.y);
    expect(dots(chart, 'rival')).toHaveLength(7);
  });

  it('says who is on the floor', () => {
    const w = race();
    w.racers[2]!.state = 'down';
    expect(dots(chartOf(w), 'rival').map((d) => d.down)).toEqual([false, true, false, false, false, false, false]);
  });

  it('shows the traffic that is out, on the side of a roundabout it is really on', () => {
    const w = on(new Track({ seed: 4, length: 1800, features: [roundabout(600, 20, 0)] }));
    const [ring] = w.track.rings;
    put(w.localRacer, 560, 4, 50);
    w.traffic.cars.forEach((c, i) => Object.assign(c, { active: i < 2, s: 600, lateral: 4, dir: 1 }));
    const s = (ring!.on + ring!.off) / 2;
    Object.assign(w.traffic.cars[1]!, { s, lateral: -4, dir: -1 });
    const chart = chartOf(w);
    const cars = dots(chart, 'car');
    expect(cars).toHaveLength(2);
    const real = w.track.oncoming(s, -4)!;
    const at = chart.view.project(real.x, real.z);
    expect(cars[1]!.x).toBeCloseTo(at.x, 5);
    expect(cars[1]!.y).toBeCloseTo(at.y, 5);
  });

  it('holds riders who are off the map at the edge of it, on the side they are', () => {
    const w = new World({ seed: 59 });
    for (const c of w.traffic.cars) c.active = false;
    const me = put(w.localRacer, 2000, 3, 60);
    const [near, ahead, behind, home] = w.rivals;
    w.rivals.forEach((r) => put(r, 2010, 3));
    put(near!, 2100, 3);
    put(ahead!, 4200, 3);
    put(behind!, 1300, 3);
    Object.assign(put(home!, 7100, 3), { state: 'finished', finishTime: 100 });
    w.adoptCops([40]);
    put(w.cop!, 1200, 3);
    // Out of sight and of no interest.
    Object.assign(w.traffic.cars[0]!, { active: true, s: 2900, dir: 1 });
    const chart = chartOf(w);
    const { view } = chart;
    const rivals = dots(chart, 'rival');
    const close = rivals.find((d) => d.color === near!.color)!;
    expect(close.pinned).toBe(false);
    for (const [r, s] of [[ahead!, 4200], [behind!, 1300]] as const) {
      const dot = rivals.find((d) => d.color === r.color)!;
      expect(dot.pinned).toBe(true);
      const { inset } = MAP;
      const gaps = [dot.x - inset, WIDE - inset - dot.x, dot.y - inset, TALL - inset - dot.y];
      expect(Math.min(...gaps)).toBeCloseTo(0, 6);
      // Straight out from the arrow towards where they are.
      const p = w.track.toWorld(s, 3);
      const real = view.project(p.x, p.z);
      const cross = (dot.x - view.x) * (real.y - view.y) - (dot.y - view.y) * (real.x - view.x);
      expect(cross / Math.hypot(real.x - view.x, real.y - view.y)).toBeCloseTo(0, 5);
      expect(Math.sign(dot.y - view.y)).toBe(Math.sign(real.y - view.y));
    }
    expect(dots(chart, 'police')[0]!.pinned).toBe(true);
    // Somebody who is home is not up the road from anybody.
    expect(rivals.some((d) => d.color === home!.color)).toBe(false);
    expect(dots(chart, 'car')).toHaveLength(0);
    expect(me.s).toBe(2000);
  });
});

describe('another race', () => {
  it('has none of the last one left on the map', () => {
    const chart = new Chart();
    const last = new World({ seed: 59 });
    put(last.localRacer, 2428, 3, 70);
    chart.follow(last, 1 / 60, WIDE, TALL);
    const old = new Set([...chart.route, ...chart.others]);
    expect(old.size).toBeGreaterThan(0);

    const next = new World({ seed: 43 });
    put(next.localRacer, 2300, 3, 20);
    // One frame, and no easing over from where the last one was looking.
    chart.follow(next, 1 / 60, WIDE, TALL);
    for (const patch of [...chart.route, ...chart.others]) expect(old.has(patch)).toBe(false);
    for (let s = 2200; s < 2500; s += 20) expect(under(chart.route, next.track.toWorld(s, 4))).toBe(true);
    const fresh = new Chart();
    fresh.follow(next, 1 / 60, WIDE, TALL);
    expect(chart.view.scale).toBe(fresh.view.scale);
    expect(chart.turn).toBe(0);
    const line = next.track.toWorld(next.raceDistance, 0);
    expect((chart.finish.ax + chart.finish.bx) / 2).toBeCloseTo(line.x, 1);
  });

  it('is not thrown by a panel with no size yet', () => {
    const chart = new Chart();
    chart.follow(new World({ seed: 12 }), 1 / 60, 0, 0);
    expect(chart.shown).toBe(0);
    expect(chart.route).toHaveLength(0);
  });
});
