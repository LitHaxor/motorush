// Corners: what speed they can be taken at, whether the bike agrees, and
// whether everybody else on the road has been told.

import { describe, it, expect } from 'vitest';
import { Track } from '../../src/sim/track';
import { PACE } from '../../src/sim/pace';
import { corneringDrift, NEUTRAL_INPUT, steerAuthority, stepRacer } from '../../src/sim/physics';
import { createRacer, knockDown } from '../../src/sim/racer';
import { TrafficSystem } from '../../src/sim/traffic';
import { World } from '../../src/sim/world';
import { aiInput, createAiState } from '../../src/sim/ai';
import { makeRng } from '../../src/sim/mathx';
import { BIKE, TRACK, TRAFFIC } from '../../src/sim/config';
import type { Racer, SimEvent } from '../../src/sim/types';
import { corner } from './roads';

const DT = 1 / 60;
const AT = 700;

const road = (radius: number, turn: 1 | -1): Track =>
  new Track({ seed: 4, length: 1500, features: [corner(AT, radius, turn)] });
const CORNERS = [18, 24, 35].flatMap((radius) => [1, -1].map((turn) => ({ radius, turn: turn as 1 | -1 })));

/** Ride from 400 m to 900 m steering for the line, at `share` of the pace. */
function ride(track: Track, share: number): { r: Racer; events: SimEvent[]; widest: number; time: number } {
  const r = createRacer({ id: 1, kind: 'player', s: 400, speed: 60, lateral: track.pace.lineAt(400) });
  const events: SimEvent[] = [];
  let widest = 0;
  let time = 0;
  for (; r.s < 900 && time < 60; time += DT) {
    const want = Math.min(track.pace.speedAt(r.s + r.speed * 0.1) * share, BIKE.maxSpeed);
    const bend = track.curvatureAt(r.s) / track.stretch(r.s, r.lateral);
    const hold = -corneringDrift(bend, r.speed) / (BIKE.steerSpeed * steerAuthority(r.speed));
    const steer = Math.max(-1, Math.min(1, hold + (track.pace.lineAt(r.s + r.speed * 0.2) - r.lateral) * 0.25));
    const slow = r.speed > want;
    events.push(...stepRacer(r, track, {
      ...NEUTRAL_INPUT, steer, throttle: slow ? 0 : 1, brake: slow ? Math.min(1, (r.speed - want) / 3) : 0,
    }, DT));
    if (Math.abs(r.s - AT) < 90) widest = Math.max(widest, Math.abs(r.lateral));
  }
  return { r, events, widest, time };
}

describe('the pace', () => {
  it('has you braking for a corner, and flat out where there is none', () => {
    for (const { radius, turn } of CORNERS) {
      const { pace } = road(radius, turn);
      expect(pace.speedAt(200)).toBe(PACE.flat);
      expect(pace.cornerAt(AT)).toBeLessThan(45);
      expect(pace.cornerAt(AT)).toBeGreaterThan(15);
      // It comes down in time: slowing before the corner, not in it.
      expect(pace.speedAt(AT - 60)).toBeLessThan(62);
      expect(pace.speedAt(AT - 200)).toBeGreaterThan(74);
    }
  });

  it('asks no more of the brakes than a bike has', () => {
    for (const { radius, turn } of CORNERS) {
      const { pace } = road(radius, turn);
      for (let s = 400; s < 900; s += 2) {
        const drop = (pace.speedAt(s) ** 2 - pace.speedAt(s + 2) ** 2) / 4;
        expect(drop).toBeLessThanOrEqual(BIKE.brakeDecel * 0.8);
        const against = (pace.speedAt(s + 2, -1) ** 2 - pace.speedAt(s, -1) ** 2) / 4;
        expect(against).toBeLessThanOrEqual(BIKE.brakeDecel * 0.8);
      }
    }
  });

  it('is slower the tighter the corner', () => {
    for (const turn of [1, -1] as const) {
      const slowest = [18, 24, 35].map((radius) => {
        const { pace } = road(radius, turn);
        let low = Infinity;
        for (let s = AT - 40; s < AT + 40; s += 2) low = Math.min(low, pace.cornerAt(s));
        return low;
      });
      expect(slowest[0]).toBeLessThan(slowest[1]!);
      expect(slowest[1]).toBeLessThan(slowest[2]!);
    }
  });

  it('leaves the sweepers alone: they were always flat out', () => {
    const { pace } = new Track({ seed: 11, length: 7600 });
    for (let s = 0; s < 7600; s += 10) expect(pace.speedAt(s)).toBeGreaterThan(BIKE.maxSpeed);
  });
});

describe('the line', () => {
  it('swings out, in to the apex and out again, on our own side of the road', () => {
    for (const { radius, turn } of CORNERS) {
      const track = road(radius, turn);
      const inside = -turn;
      const offset = (s: number) => track.pace.lineAt(s) * inside;
      expect(offset(AT)).toBeGreaterThan(offset(AT - 60) + 2.5);
      expect(offset(AT)).toBeGreaterThan(offset(AT + 60) + 2.5);
      for (let s = 0; s < 1500; s += 3) {
        expect(track.pace.lineAt(s)).toBeGreaterThan(1);
        expect(track.pace.lineAt(s)).toBeLessThan(TRACK.halfWidth - 1);
      }
    }
  });

  it('can be ridden at the pace without running wide', () => {
    for (const { radius, turn } of CORNERS) {
      const { r, events, widest } = ride(road(radius, turn), 1);
      expect(events.filter((e) => e.type === 'crash' || e.type === 'scrape'), `${radius} m`).toEqual([]);
      expect(r.state).toBe('ride');
      expect(widest, `${radius} m`).toBeLessThan(TRACK.halfWidth);
    }
  });
});

describe('arriving too fast', () => {
  it('puts you in the barrier, and braking keeps you out of it', () => {
    for (const { radius, turn } of CORNERS) {
      const track = road(radius, turn);
      const flat = ride(track, 9);
      expect(flat.events.some((e) => e.type === 'crash'), `${radius} m flat out`).toBe(true);
      expect(ride(track, 1).time).toBeLessThan(flat.time - 1);
    }
  });

  it('runs you wide before it runs you out of road', () => {
    // Far too fast is a mistake that costs a couple of metres, not the race.
    const track = road(26, 1);
    const tidy = ride(track, 1);
    const hasty = ride(track, 1.4);
    expect(hasty.widest).toBeGreaterThan(tidy.widest);
    expect(hasty.r.state).toBe('ride');
  });
});

describe('the grip there is', () => {
  it('holds a bike in a street corner without most of the lock there is', () => {
    // At the most the tyres will take, or a little under. With three quarters of the
    // bars gone on staying where you were, a corner on keys was a fight with the rail.
    for (const radius of [18, 20, 23]) {
      const speed = Math.sqrt(BIKE.grip * 0.8 * radius);
      const lock = BIKE.steerSpeed * steerAuthority(speed);
      expect(corneringDrift(1 / radius, speed)).toBeLessThan(lock * 0.45);
      // But it is a corner, and does push.
      expect(corneringDrift(1 / radius, speed)).toBeGreaterThan(lock * 0.2);
      // Past that they let go, and no amount of bars will do.
      expect(corneringDrift(1 / radius, speed * 1.5)).toBeGreaterThan(BIKE.steerSpeed);
    }
  });

  it('never asks for more of the tyres than they have', () => {
    for (const seed of [4, 12, 43]) {
      const { track } = new World({ seed });
      for (let s = 0; s < track.length - 10; s += 4) {
        const v = track.pace.cornerAt(s);
        const bend = Math.abs(track.curvatureAt(s)) / track.stretch(s, track.pace.lineAt(s));
        if (bend > 1 / 60) expect(bend * v * v, `${seed} at ${s}`).toBeLessThan(BIKE.grip * 0.9);
      }
    }
  });

  it('is more than any sweeper asks for, so those ride as they always have', () => {
    const plain = (curvature: number, speed: number) => curvature * speed * speed * 0.23 * BIKE.driftFactor;
    expect(corneringDrift(1 / TRACK.minRadius, BIKE.maxSpeed)).toBeCloseTo(
      plain(1 / TRACK.minRadius, BIKE.maxSpeed), 9,
    );
    // And runs out all at once on a corner.
    expect(corneringDrift(1 / 20, 50)).toBeGreaterThan(plain(1 / 20, 50) * 1.5);
    expect(corneringDrift(-1 / 20, 50)).toBeCloseTo(-corneringDrift(1 / 20, 50), 9);
  });

  it('does not make the gravel a better brake than the brakes', () => {
    const track = new Track({ seed: 3, length: 1500 });
    const gravel = createRacer({ id: 1, speed: 74, lateral: TRACK.halfWidth + 2, s: 60 });
    const tarmac = createRacer({ id: 2, speed: 74, lateral: 4, s: 60 });
    for (let t = 0; t < 0.25; t += DT) {
      stepRacer(gravel, track, { ...NEUTRAL_INPUT, throttle: 1 }, DT);
      stepRacer(tarmac, track, { ...NEUTRAL_INPUT, brake: 1 }, DT);
    }
    expect(gravel.speed).toBeGreaterThan(60);
    expect(Math.abs(gravel.speed - tarmac.speed)).toBeLessThan(3);
  });
});

describe('getting going again on the tightest corner', () => {
  const edge = TRACK.halfWidth + TRACK.shoulder;

  it('lets a rider steer off either rail', () => {
    for (const turn of [1, -1] as const) {
      const track = road(18, turn);
      for (let s = AT - 60; s < AT + 60; s += 4) {
        for (const side of [-1, 1]) {
          const r = createRacer({ id: 1, speed: 0, lateral: side * (edge + 0.5), s });
          for (let t = 0; t < 3; t += DT) {
            // Back toward the middle, and then along it, as anybody would.
            const steer = Math.max(-1, Math.min(1, -r.lateral * 0.12));
            stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: r.speed > 14 ? 0 : 1, steer }, DT);
          }
          const where = `${side > 0 ? 'right' : 'left'} rail at ${s} m, turning ${turn}`;
          expect(r.state, where).toBe('ride');
          expect(r.s, where).toBeGreaterThan(s + 10);
          expect(Math.abs(r.lateral), where).toBeLessThan(TRACK.halfWidth);
        }
      }
    }
  });

  it('gets somebody who only holds the throttle round it in the end', () => {
    for (const turn of [1, -1] as const) {
      const track = road(18, turn);
      for (const side of [-1, 1]) {
        const r = createRacer({ id: 1, kind: 'player', speed: 0, lateral: side * edge, s: AT - 30 });
        let t = 0;
        for (; t < 40 && r.s < AT + 60; t += DT) {
          stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: 0.25 }, DT);
        }
        expect(r.s, `side ${side}`).toBeGreaterThan(AT + 59);
      }
    }
  });

  it('puts a rider who fell off back on the road, wherever they fell', () => {
    for (const turn of [1, -1] as const) {
      const track = road(18, turn);
      for (const lateral of [-edge, -4, 4, edge]) {
        const r = createRacer({ id: 1, kind: 'player', speed: 45, lateral, s: AT });
        knockDown(r, 1);
        for (let t = 0; t < 12 && r.state === 'down'; t += DT) stepRacer(r, track, NEUTRAL_INPUT, DT);
        expect(r.state).toBe('ride');
        expect(track.isOffRoad(r.lateral, r.s)).toBe(false);
      }
    }
  });

  it('is the long way round on the outside and the short way on the inside', () => {
    const track = road(18, 1);
    const lap = (lateral: number): number => {
      const r = createRacer({ id: 1, speed: 10, lateral, s: AT - 6 });
      const from = track.toWorld(r.s, lateral);
      stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: 0.14 }, DT);
      const to = track.toWorld(r.s, lateral);
      return Math.hypot(to.x - from.x, to.z - from.z) / DT;
    };
    // The same speed over the ground in either lane, which is the point.
    expect(lap(7)).toBeCloseTo(lap(-7), 0);
  });
});

describe('everybody else', () => {
  it('slows traffic for a corner, coming and going, without a pile-up', () => {
    const track = road(18, 1);
    const traffic = new TrafficSystem(track, makeRng(5), { density: 0.1 });
    traffic.cars.forEach((car, i) => {
      const dir = i < 2 ? 1 : -1;
      Object.assign(car, {
        active: true, dir, laneIndex: dir === 1 ? 2 : 1, speed: 28, cruise: 28 - i,
        s: AT - dir * (150 + (i % 2) * 40), swerve: 0,
      });
      car.lateral = track.laneAt(TRACK.laneCentres[car.laneIndex]!, car.s);
    });
    const through = new Set<number>();
    // Until the first of them is through and gone, and recycled.
    for (let t = 0; t < 16; t += DT) {
      traffic.step(DT, AT, t);
      for (const car of traffic.cars) {
        if (Math.abs(car.s - AT) > 6) continue;
        through.add(car.id);
        expect(car.speed).toBeLessThanOrEqual(track.pace.cornerAt(AT) * TRAFFIC.corner + 2);
        expect(car.speed).toBeGreaterThan(4);
      }
      for (const a of traffic.cars) {
        for (const b of traffic.cars) {
          if (a === b || a.dir !== b.dir || Math.abs(a.lateral - b.lateral) > 1.5) continue;
          const gap = Math.abs(a.s - b.s) * track.stretch(a.s, a.lateral);
          expect(gap).toBeGreaterThan(3);
        }
      }
    }
    expect(through.size).toBeGreaterThanOrEqual(4);
  });

  it('gets the whole field through every corner of a race', () => {
    let through = 0;
    let fell = 0;
    for (const seed of [1, 38, 75, 112, 149, 186]) {
      const w = new World({ seed });
      w.player.ai = createAiState(w.rng);
      const last = new Map(w.racers.map((r) => [r.id, r.s]));
      for (let t = 0; t < 220 && w.state !== 'finished' && !w.isOver; t += DT) {
        for (const e of w.step(DT, aiInput(w.player, w, DT))) {
          if (e.type !== 'crash' || e.cause !== 'barrier') continue;
          if (w.features.some((f) => Math.abs(f.at - e.racer.s) < 70)) fell++;
        }
        for (const r of w.racers) {
          for (const f of w.features) if (last.get(r.id)! < f.at && r.s >= f.at) through++;
          last.set(r.id, r.s);
        }
      }
    }
    expect(through).toBeGreaterThan(100);
    // Shoved wide in the pack now and then. Not by the corner itself.
    expect(fell / through).toBeLessThan(0.04);
  });
});
