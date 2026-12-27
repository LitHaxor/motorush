// A road test. The numbers are what a superbike does, or a little better: this is a
// game, and a bike that stops in the length of a real one is a bike that does not stop.

import { describe, it, expect } from 'vitest';
import { BIKE, TRACK } from '../../src/sim/config';
import { gearFor, revsAt } from '../../src/sim/engine';
import { gripLeft, leanFor, thrown } from '../../src/sim/handling';
import { NEUTRAL_INPUT, stepRacer } from '../../src/sim/physics';
import { createRacer } from '../../src/sim/racer';
import { Track } from '../../src/sim/track';
import type { Racer, RacerInput } from '../../src/sim/types';
import { corner } from './roads';

const DT = 1 / 60;
const KMH = 1 / 3.6;
const G = 9.81;

/** Somewhere flat and straight that never ends. */
function strip(grip = 1): Track {
  const track = new Track({ seed: 3, length: 1500, grip });
  return Object.assign(track, { slopeAt: () => 0, curvatureAt: () => 0, stretch: () => 1 });
}

function ride(from: number, input: Partial<RacerInput>, until: (r: Racer, t: number) => boolean, track = strip()) {
  const r = createRacer({ id: 1, kind: 'player', speed: from, lateral: 4.5, s: 100 });
  let t = 0;
  let metres = 0;
  let hardest = 0;
  while (!until(r, t) && t < 60) {
    const was = r.speed;
    stepRacer(r, track, { ...NEUTRAL_INPUT, ...input }, DT);
    r.s = 100;
    metres += r.speed * DT;
    t += DT;
    hardest = Math.max(hardest, Math.abs(r.speed - was) / DT / G);
  }
  return { r, t, metres, hardest };
}
const to = (kmh: number) => ride(0, { throttle: 1 }, (r) => r.speed >= kmh * KMH);

describe('in a straight line', () => {
  it('pulls like a superbike, and no harder', () => {
    expect(to(100).t).toBeGreaterThan(2.1);
    expect(to(100).t).toBeLessThan(3);
    expect(to(200).t).toBeGreaterThan(4.6);
    expect(to(200).t).toBeLessThan(7);
    expect(to(200).hardest).toBeLessThan(1.35);
  });

  it('runs out of breath at the top', () => {
    const last = to(250).t - to(230).t;
    const first = to(60).t - to(40).t;
    expect(last).toBeGreaterThan(first * 3);
    const { r } = ride(70, { throttle: 1 }, (_, t) => t > 30);
    expect(r.speed).toBeGreaterThan(BIKE.maxSpeed * 0.96);
    expect(r.speed).toBeLessThan(BIKE.maxSpeed * 1.02);
  });

  it('stops in the length of a street, and not of a bus', () => {
    const { metres, hardest } = ride(100 * KMH, { brake: 1 }, (r) => r.speed < 0.2);
    expect(metres).toBeGreaterThan(22);
    expect(metres).toBeLessThan(36);
    expect(hardest).toBeLessThan(1.8);
  });

  it('slows on a shut throttle, more by the air than by the engine', () => {
    const fast = ride(250 * KMH, {}, (r) => r.speed < 230 * KMH).t;
    const slow = ride(60 * KMH, {}, (r) => r.speed < 40 * KMH).t;
    expect(fast).toBeLessThan(slow);
    expect(slow).toBeLessThan(3.5);
  });

  it('is towed along behind somebody', () => {
    const alone = ride(68, { throttle: 1 }, (_, t) => t > 6).r.speed;
    const track = strip();
    const r = createRacer({ id: 1, speed: 68, lateral: 4.5, s: 100 });
    for (let t = 0; t < 6; t += DT) {
      r.draft = 1;
      stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: 1 }, DT);
      r.s = 100;
    }
    expect(r.speed).toBeGreaterThan(alone + 2);
  });
});

describe('turning', () => {
  const across = (speed: number, seconds: number, track = strip()): Racer => {
    const r = createRacer({ id: 1, kind: 'player', speed, lateral: 0, s: 100 });
    for (let t = 0; t < seconds; t += DT) {
      stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: 0.6, steer: 1 }, DT);
      r.s = 100;
      r.speed = speed;
    }
    return r;
  };

  it('is by leaning, which takes a moment', () => {
    const first = across(50, DT * 2);
    expect(first.lean).toBeGreaterThan(0);
    // It is over before it has gone anywhere.
    expect(first.across).toBeLessThan(1);
    const later = across(50, 0.3);
    expect(later.lean).toBeGreaterThan(0.25);
    expect(later.across).toBeGreaterThan(first.across + 2);
  });

  it('is a nudge for a tap, and all of it for as long as you hold on', () => {
    const track = strip();
    const tap = createRacer({ id: 1, kind: 'player', speed: 60, lateral: 0, s: 100 });
    let most = 0;
    for (let t = 0; t < 1.5; t += DT) {
      stepRacer(tap, track, { ...NEUTRAL_INPUT, throttle: 0.6, steer: t < 0.1 ? 1 : 0 }, DT);
      tap.s = 100;
      most = Math.max(most, Math.abs(tap.lean));
    }
    // Not over on its ear and back again, for a tenth of a second of an arrow key.
    expect(most * 57.3).toBeLessThan(9);
    expect(tap.lateral).toBeGreaterThan(0.15);
    expect(tap.lateral).toBeLessThan(1.6);
    expect(across(60, 0.45).lean * 57.3).toBeGreaterThan(16);
  });

  it('does not fling a bike from one ear to the other', () => {
    // The arrow held for as long as it takes to change lanes.
    const track = strip();
    const r = createRacer({ id: 1, kind: 'player', speed: 60, lateral: 0, s: 100 });
    const leans: number[] = [];
    for (let t = 0; t < 2.5; t += DT) {
      stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: 0.6, steer: t < 0.42 ? 1 : 0 }, DT);
      r.s = 100;
      leans.push(r.lean * 57.3);
    }
    expect(r.lateral).toBeGreaterThan(3);
    expect(r.lateral).toBeLessThan(5.5);
    // Over to one side, a good deal less to the other, and then it is over with.
    expect(Math.max(...leans)).toBeLessThan(26);
    expect(Math.min(...leans)).toBeGreaterThan(-Math.max(...leans) * 0.7);
    const moves = leans.map((l, i) => Math.sign(Math.round((l - (leans[i - 1] ?? 0)) * 20))).filter(Boolean);
    expect(moves.filter((m, i) => i > 0 && m !== moves[i - 1]).length).toBeLessThanOrEqual(3);
  });

  it('gets a bike over to the next lane in about a second', () => {
    for (const speed of [20, 40, 70]) {
      expect(across(speed, 0.45).lateral, `${speed}`).toBeLessThan(3);
      expect(across(speed, 1.35).lateral, `${speed}`).toBeGreaterThan(4.5);
    }
  });

  it('comes upright again and goes straight on when you let go', () => {
    const track = strip();
    const r = across(50, 0.6, track);
    for (let t = 0; t < 1.4; t += DT) { stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: 0.6 }, DT); r.s = 100; }
    expect(Math.abs(r.lean)).toBeLessThan(0.07);
    expect(Math.abs(r.across)).toBeLessThan(0.3);
  });
});

describe('a corner', () => {
  /** Round it at a steady speed, with nobody touching the bars. */
  function round(radius: number, speed: number, input: Partial<RacerInput> = {}, grip = 1) {
    const track = new Track({ seed: 4, length: 1200, features: [corner(500, radius, 1)], grip });
    const [arc] = track.features[0]!.arcs!;
    const r = createRacer({ id: 1, kind: 'player', speed, lateral: 4.5, s: arc!.from - 20 });
    let furthest = 0;
    let lean = 0;
    let slid = 0;
    for (let t = 0; t < 20 && r.s < arc!.to && r.state === 'ride'; t += DT) {
      stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: 0.4, ...input }, DT);
      if (!input.brake) r.speed = speed;
      furthest = Math.max(furthest, Math.abs(r.lateral - 4.5));
      if (Math.abs(r.lean) > Math.abs(lean)) lean = r.lean;
      // Braked for from the thick of it, not from the way in.
      if (input.brake && r.s < (arc!.from + arc!.to) / 2 - 2) r.speed = speed;
      slid = Math.max(slid, r.slide);
    }
    return { r, furthest, lean, slid, round: r.s >= arc!.to };
  }
  const holds = (radius: number, grip = 1): number => Math.sqrt((BIKE.grip * grip * (radius + 4.5)) );

  it('is held without a hand on the bars, leant into it, up to what the tyres will take', () => {
    for (const radius of [18, 24, 35]) {
      const { furthest, lean, round: done } = round(radius, holds(radius) * 0.85);
      expect(done).toBe(true);
      expect(furthest, `${radius} m`).toBeLessThan(1.3);
      // Left-hander, so over to the left, and a good way.
      expect(lean).toBeLessThan(-0.6);
      expect(lean).toBeGreaterThan(-1.15);
    }
  });

  it('runs you wide past that, and off the road well past it', () => {
    const bit = round(24, holds(24) * 1.15);
    expect(bit.furthest).toBeGreaterThan(1.3);
    expect(round(24, holds(24) * 1.7).round).toBe(false);
  });

  it('costs a bike speed to slide, and its rail is a scrape at any sort of sensible pace', () => {
    const fast = round(24, 34, { throttle: 0 });
    expect(fast.r.state).toBe('ride');
    // Straight on into it at full tilt is another matter.
    expect(round(24, 60).r.state).toBe('down');
  });

  it('will not be braked for once you are in it', () => {
    // As fast as it will hold, and then a hand on the lever.
    const speed = holds(24) * 0.95;
    expect(round(24, speed).slid).toBe(0);
    expect(round(24, speed, { brake: 1, throttle: 0 }).slid).toBeGreaterThan(0.1);
    expect(gripLeft(BIKE.grip, 1)).toBeLessThan(BIKE.grip * 0.75);
  });

  it('is slower in the wet', () => {
    const speed = holds(24) * 0.9;
    expect(round(24, speed).furthest).toBeLessThan(1.3);
    expect(round(24, speed).slid).toBe(0);
    expect(round(24, speed, {}, 0.7).slid).toBeGreaterThan(0.1);
    expect(round(24, speed, {}, 0.7).furthest).toBeGreaterThan(round(24, speed).furthest + 0.3);
    // And there is further to stop in.
    const dry = ride(50, { brake: 1 }, (r) => r.speed < 0.2).metres;
    expect(ride(50, { brake: 1 }, (r) => r.speed < 0.2, strip(0.75)).metres).toBeGreaterThan(dry * 1.15);
  });

  it('is a corner at a speed somebody might take one at', () => {
    // The tightest there is, and the roundabouts.
    expect(holds(18) * 3.6).toBeGreaterThan(75);
    expect(holds(18) * 3.6).toBeLessThan(110);
    expect(Math.abs(leanFor(BIKE.grip))).toBeLessThan((62 * Math.PI) / 180);
    // While flat out round the road's own sweepers is only a lean.
    expect(thrown(1 / TRACK.minRadius, BIKE.maxSpeed)).toBeLessThan(BIKE.grip * 0.95);
  });
});

describe('the gearbox', () => {
  it('goes up through six and down again, and does not hunt', () => {
    let gear = 1;
    const seen = new Set<number>();
    for (let v = 0; v <= 74; v += 0.1) {
      const next = gearFor(v, gear);
      expect(next).toBeGreaterThanOrEqual(gear);
      gear = next;
      seen.add(gear);
      expect(revsAt(v, 1, gear)).toBeLessThanOrEqual(1.001);
    }
    expect([...seen]).toEqual([1, 2, 3, 4, 5, 6]);
    // Sitting just below a change, a little either way.
    const at = 39.4;
    const up = gearFor(at + 0.3, 2);
    expect(gearFor(at - 0.8, up)).toBe(up);
    for (let v = 74; v >= 0; v -= 0.1) gear = gearFor(v, gear);
    expect(gear).toBe(1);
  });

  it('takes a breath at every change', () => {
    const track = strip();
    const r = createRacer({ id: 1, speed: 20, lateral: 4.5, s: 100 });
    const pulls: number[] = [];
    let changes = 0;
    for (let t = 0; t < 6; t += DT) {
      const { speed, gear } = r;
      stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: 1 }, DT);
      r.s = 100;
      if (r.gear !== gear) changes++;
      pulls.push(r.speed - speed);
    }
    expect(changes).toBeGreaterThanOrEqual(3);
    const dips = pulls.filter((p, i) => i > 0 && pulls[i - 1]! > 0.02 && p < pulls[i - 1]! * 0.5).length;
    expect(dips).toBe(changes);
  });
});
