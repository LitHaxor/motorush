import { describe, it, expect } from 'vitest';
import { Track } from '../../src/sim/track';
import { makeRng } from '../../src/sim/mathx';
import { createRacer } from '../../src/sim/racer';
import { TrafficSystem, collideWithTraffic, collideRacers, CAR_TYPES } from '../../src/sim/traffic';
import { BIKE_HALF, TRACK, TRAFFIC, CRASH, HEALTH } from '../../src/sim/config';
import type { Car } from '../../src/sim/types';
import { World } from '../../src/sim/world';

const track = new Track({ seed: 6, length: 4000 });
const build = (density = 1) => new TrafficSystem(track, makeRng(77), { density });

/** Park a single car right on top of the rider for collision tests. */
function only(traffic: TrafficSystem, patch: Partial<Car>): Car {
  for (const c of traffic.cars) c.active = false;
  const car = traffic.cars[0];
  Object.assign(car, { active: true, s: 100, lateral: 0, speed: 20, dir: 1, type: CAR_TYPES[0] }, patch);
  return car;
}

describe('the car at the front of a lane', () => {
  // It used to brake for the ones behind it, all the way to a standstill, and
  // everybody behind then stopped for it in turn.
  it('is not held up by anything following it', () => {
    for (const dir of [1, -1] as const) {
      const w = new World({ seed: 5 });
      const lane = dir === 1 ? 2 : 1;
      const [front, back, ...rest] = w.traffic.cars;
      for (const c of rest) c.active = false;
      const at = (s: number, speed: number) => ({
        active: true, dir, laneIndex: lane, s, speed, cruise: speed, swerve: 0,
        lateral: w.track.laneAt(TRACK.laneCentres[lane], s),
      });
      Object.assign(front, at(700 + dir * 60, 24));
      Object.assign(back, at(700 - dir * 60, 20));
      for (let i = 0; i < 120; i++) {
        w.traffic.step(1 / 60, 700, i / 60, [], 60);
        for (const c of rest) c.active = false;
        expect(front.speed, `dir ${dir} step ${i}`).toBeCloseTo(24, 5);
      }
    }
  });

  it('keeps the road moving through a whole race', () => {
    const w = new World({ seed: 12 });
    let parked = 0;
    let seen = 0;
    for (let i = 0; i < 60 * 40; i++) {
      w.step(1 / 60, { throttle: 1, brake: 0, steer: 0, attackLeft: false, attackRight: false, nitrous: false });
      if (i < 600 || i % 30) continue;
      for (const c of w.traffic.cars) {
        if (!c.active) continue;
        seen++;
        if (c.speed < 1) parked++;
      }
    }
    expect(seen).toBeGreaterThan(200);
    // Somebody may well be waiting behind a crash. Not most of them.
    expect(parked / seen).toBeLessThan(0.15);
  });
});

describe('TrafficSystem', () => {
  it('scales the pool with density but keeps a floor', () => {
    expect(build(1).cars.length).toBe(TRAFFIC.count);
    expect(build(1.3).cars.length).toBeGreaterThan(TRAFFIC.count);
    expect(build(0.01).cars.length).toBeGreaterThanOrEqual(4);
  });

  it('primes every car ahead of the player', () => {
    const t = build();
    t.prime(0);
    expect(t.cars.every((c) => c.active)).toBe(true);
    expect(t.cars.every((c) => c.s > 0)).toBe(true);
  });

  it('puts oncoming traffic on the left and same-direction on the right', () => {
    const t = build();
    t.prime(0);
    for (const car of t.cars) {
      if (car.dir === -1) expect(car.laneIndex).toBeLessThan(2);
      else expect(car.laneIndex).toBeGreaterThanOrEqual(2);
    }
  });

  it('recycles cars that fall outside the window instead of allocating', () => {
    const t = build();
    t.prime(0);
    const before = t.cars.length;
    const ids = t.cars.map((c) => c.id).sort();
    for (let i = 0; i < 600; i++) t.step(1 / 60, i * 2, i / 60);
    expect(t.cars.length).toBe(before);
    expect(t.cars.map((c) => c.id).sort()).toEqual(ids);
    // Everything stays within a sane band around the player.
    const playerS = 599 * 2;
    for (const car of t.cars) {
      expect(car.s).toBeGreaterThan(playerS - TRAFFIC.spawnBehind - 200);
      expect(car.s).toBeLessThan(playerS + TRAFFIC.spawnAhead + 200);
    }
  });

  it('brakes rather than driving through the back of a rider', () => {
    const sys = build();
    const car = only(sys, { s: 100, lateral: 2, speed: 30, dir: 1 });
    car.cruise = 30;
    // A slow rider a short way ahead, in the same lane.
    const r = createRacer({ id: 1, s: 118, lateral: 2, speed: 8 });
    let braked = false;
    for (let i = 0; i < 120; i++) {
      // Rider crawls along; the car must tuck in behind rather than run them over.
      r.s += 8 * (1 / 60);
      sys.step(1 / 60, r.s, i / 60, [r]);
      if (car.brake > 0) braked = true;
    }
    expect(braked).toBe(true);
    expect(car.speed).toBeLessThan(30);
    // Never gets past the rider's back wheel.
    expect(car.s).toBeLessThan(r.s);
  });

  it.each(CAR_TYPES.map((type) => [type.key, type] as const))('stops a %s behind a rider who has stopped, and stays there', (_, type) => {
    // It used to brake nearly to a stop, leap forward again as the braking eased,
    // and go on doing it until it had shoved them out of the way.
    for (const cruise of [15, 22, 29]) {
      const sys = build();
      const car = only(sys, { s: 100, lateral: 2.25, laneIndex: 2, speed: cruise, cruise, type });
      sys.cars.length = 1;
      const r = createRacer({ id: 1, s: 200, lateral: 2.25 });
      let surge = 0;
      for (let i = 0; i < 60 * 40; i++) {
        const was = car.speed;
        sys.step(1 / 60, r.s, i / 60, [r], 0);
        surge = Math.max(surge, car.speed - was);
        expect(collideWithTraffic([r], sys)).toHaveLength(0);
      }
      expect(car.speed).toBeLessThan(0.1);
      expect(surge).toBeLessThan(0.2);
      const room = r.s - car.s - type.length / 2;
      expect(room).toBeGreaterThan(2);
      expect(room).toBeLessThan(TRAFFIC.followGap + 2);

      // And drives on once they have gone.
      r.s += 600;
      for (let i = 0; i < 60 * 8; i++) sys.step(1 / 60, car.s, i / 60, [r], 0);
      expect(car.speed).toBeGreaterThan(cruise * 0.6);
    }
  });

  it('stops for them at the mouth of a split too, where its lane moves over', () => {
    // They were judged by where the car was, and it drifted across into them.
    const road = new Track({ seed: 6, length: 4000, divided: [{ from: 1000, to: 2200, fork: true, halfWidth: 9 }] });
    for (const at of [940, 970, 1000]) {
      for (const [laneIndex, lane] of [[2, 2.25], [3, 6.75]]) {
        for (const type of CAR_TYPES) {
          const sys = new TrafficSystem(road, makeRng(77), { density: 1 });
          only(sys, { s: at - 100, lateral: lane, laneIndex, speed: 24, cruise: 24, type });
          sys.cars.length = 1;
          const r = createRacer({ id: 1, s: at, lateral: road.laneAt(lane, at) });
          for (let i = 0; i < 60 * 15; i++) {
            sys.step(1 / 60, r.s, i / 60, [r], 0);
            expect(collideWithTraffic([r], sys), `${type.key} in lane ${laneIndex} at ${at}`).toHaveLength(0);
          }
        }
      }
    }
  });

  it('does not brake for a rider who is going past, or one it has passed', () => {
    const sys = build();
    const car = only(sys, { s: 100, lateral: 2.25, laneIndex: 2, speed: 20, cruise: 20 });
    const passing = createRacer({ id: 1, s: 80, lateral: 4.2, speed: 45 });
    const behind = createRacer({ id: 2, s: 95, lateral: 2.25, speed: 5 });
    for (let i = 0; i < 90; i++) {
      passing.s += 45 / 60;
      sys.step(1 / 60, 100, i / 60, [passing, behind], 0);
      expect(car.brake).toBe(0);
    }
    expect(passing.s).toBeGreaterThan(car.s);
  });

  it('does not brake for riders in another lane', () => {
    const sys = build();
    const car = only(sys, { s: 100, lateral: -6, speed: 30, dir: 1 });
    car.cruise = 30;
    const r = createRacer({ id: 1, s: 118, lateral: 6, speed: 8 });
    for (let i = 0; i < 30; i++) sys.step(1 / 60, r.s, i / 60, [r]);
    expect(car.brake).toBe(0);
    expect(car.speed).toBeCloseTo(30, 1);
  });

  it('does not brake for oncoming riders - they pass on the other side', () => {
    const sys = build();
    const car = only(sys, { s: 100, lateral: -6, speed: 28, dir: -1 });
    car.cruise = 28;
    const r = createRacer({ id: 1, s: 90, lateral: -6, speed: 60 });
    for (let i = 0; i < 20; i++) sys.step(1 / 60, r.s, i / 60, [r]);
    expect(car.brake).toBe(0);
  });

  it('gets back up to speed once the road is clear', () => {
    const sys = build();
    const car = only(sys, { s: 100, lateral: 2, speed: 12, dir: 1 });
    car.cruise = 28;
    for (let i = 0; i < 300; i++) sys.step(1 / 60, 100, i / 60, []);
    expect(car.speed).toBeCloseTo(28, 0);
  });

  it('reports signed velocity for oncoming cars', () => {
    const t = build();
    const car = only(t, { dir: -1, speed: 25 });
    expect(TrafficSystem.velocity(car)).toBe(-25);
    car.dir = 1;
    expect(TrafficSystem.velocity(car)).toBe(25);
  });
});

describe('traffic collisions', () => {
  it('crashes the rider on a high closing-speed head-on impact', () => {
    const t = build();
    only(t, { s: 100, lateral: 0, speed: 20, dir: -1 });
    // Just touching the car's nose - contact is longitudinal, not lateral.
    const r = createRacer({ id: 1, s: 96.8, lateral: 0, speed: 60 });
    const events = collideWithTraffic([r], t);
    const crash = events.find((e) => e.type === 'crash');
    expect(crash).toBeDefined();
    expect(r.state).toBe('down');
    expect(r.health).toBe(HEALTH.max - HEALTH.crashDamage);
  });

  it('only scrapes when speeds are matched', () => {
    const t = build();
    only(t, { s: 100, lateral: 0.5, speed: 40, dir: 1 });
    const r = createRacer({ id: 1, s: 100, lateral: 0, speed: 42 });
    const events = collideWithTraffic([r], t);
    expect(events.some((e) => e.type === 'scrape')).toBe(true);
    expect(r.state).toBe('ride');
    expect(r.lateral).toBeLessThan(0); // shoved clear of the car
    expect(r.speed).toBeLessThan(42);
  });

  it('marks the boundary between a scrape and a crash at the configured speed', () => {
    const under = build();
    only(under, { s: 100, lateral: 0, speed: 40, dir: 1 });
    const a = createRacer({ id: 1, s: 96.8, lateral: 0, speed: 40 + CRASH.hardImpactSpeed - 1 });
    expect(collideWithTraffic([a], under).some((e) => e.type === 'scrape')).toBe(true);

    const over = build();
    only(over, { s: 100, lateral: 0, speed: 40, dir: 1 });
    const b = createRacer({ id: 2, s: 96.8, lateral: 0, speed: 40 + CRASH.hardImpactSpeed + 1 });
    expect(collideWithTraffic([b], over).some((e) => e.type === 'crash')).toBe(true);
  });

  it('sideswiping a car scrapes you but does not put you down', () => {
    const t = build();
    only(t, { s: 100, lateral: 0, speed: 20, dir: -1 });
    // Alongside the car and drifting into its flank at a huge closing speed:
    // contact is lateral, so it must not be treated as a head-on shunt.
    const r = createRacer({ id: 1, s: 100, lateral: 1.4, speed: 65 });
    const events = collideWithTraffic([r], t);
    expect(events.some((e) => e.type === 'scrape')).toBe(true);
    expect(events.some((e) => e.type === 'crash')).toBe(false);
    expect(r.state).toBe('ride');
  });

  it('ignores cars in another lane', () => {
    const t = build();
    only(t, { s: 100, lateral: 6, speed: 20, dir: 1 });
    const r = createRacer({ id: 1, s: 100, lateral: -6, speed: 60 });
    expect(collideWithTraffic([r], t)).toHaveLength(0);
    expect(r.state).toBe('ride');
  });

  it('leaves downed riders alone', () => {
    const t = build();
    only(t, { s: 100, lateral: 0, speed: 20, dir: -1 });
    const r = createRacer({ id: 1, s: 100, lateral: 0, speed: 60 });
    r.state = 'down';
    expect(collideWithTraffic([r], t)).toHaveLength(0);
  });

  it('uses the real length of large vehicles', () => {
    const bus = CAR_TYPES.find((c) => c.key === 'bus')!;
    const t = build();
    only(t, { s: 100, lateral: 0, speed: 10, dir: 1, type: bus });
    // 4 m behind the bus centre is still inside a 10.5 m bus.
    const r = createRacer({ id: 1, s: 96, lateral: 0, speed: 60 });
    expect(collideWithTraffic([r], t).length).toBeGreaterThan(0);
  });
});

describe('racer-on-racer contact', () => {
  it('separates overlapping riders', () => {
    const a = createRacer({ id: 1, s: 100, lateral: 0, speed: 50 });
    const b = createRacer({ id: 2, s: 100, lateral: 0.2, speed: 50 });
    const events = collideRacers([a, b]);
    expect(events.some((e) => e.type === 'bump')).toBe(true);
    expect(b.lateral - a.lateral).toBeGreaterThan(0.2);
  });

  it('shoves them over rather than putting them there', () => {
    // Straight into the back of somebody, which is as far as there is to go.
    const a = createRacer({ id: 1, s: 100, lateral: 2, speed: 60 });
    const b = createRacer({ id: 2, s: 101.5, lateral: 2.02, speed: 55 });
    let steps = 0;
    for (; Math.abs(b.lateral - a.lateral) < BIKE_HALF.width * 2 && steps < 60; steps++) {
      const [was, theirs] = [a.lateral, b.lateral];
      collideRacers([a, b]);
      // A hand's breadth at a time. It was over half a metre, and looked like a fault.
      expect(Math.abs(a.lateral - was)).toBeLessThan(0.13);
      expect(Math.abs(b.lateral - theirs)).toBeLessThan(0.13);
    }
    // All the same it is a shove: clear of each other inside a sixth of a second.
    expect(steps).toBeLessThanOrEqual(10);
    // And it costs about what it did.
    expect(a.speed).toBeGreaterThan(60 * 0.95);
    expect(a.speed).toBeLessThan(60);
  });

  it('reports contact once rather than every tick', () => {
    const a = createRacer({ id: 1, s: 100, lateral: 0, speed: 50 });
    const b = createRacer({ id: 2, s: 100, lateral: 0.2, speed: 50 });
    const first = collideRacers([a, b]);
    const second = collideRacers([a, b]);
    expect(first.filter((e) => e.type === 'bump')).toHaveLength(1);
    expect(second.filter((e) => e.type === 'bump')).toHaveLength(0);
  });

  it('ignores riders who are well apart', () => {
    const a = createRacer({ id: 1, s: 100, lateral: 0 });
    const b = createRacer({ id: 2, s: 100, lateral: 5 });
    expect(collideRacers([a, b])).toHaveLength(0);
  });
});

describe('cars vs. cars', () => {
  /** Two cars nose to tail in one lane, the trailing one much faster. */
  function convoy(leadSpeed: number, chaseSpeed: number, gap: number) {
    const track = new Track({ seed: 4, length: 4000 });
    const sys = new TrafficSystem(track, makeRng(9), { density: 1 });
    for (const c of sys.cars) c.active = false;
    const [lead, chase] = sys.cars;
    for (const [c, s, speed] of [[lead, 500 + gap, leadSpeed], [chase, 500, chaseSpeed]] as const) {
      c.active = true;
      c.dir = 1;
      c.laneIndex = 0;
      c.s = s;
      c.lateral = 3;
      c.speed = speed;
      c.cruise = speed;
      c.swerve = 0;
      c.brake = 0;
    }
    return { sys, lead, chase };
  }

  it('brakes rather than driving through the car in front', () => {
    const { sys, lead, chase } = convoy(10, 30, 26);
    for (let i = 0; i < 240; i++) sys.step(1 / 60, 400, i / 60);
    expect(chase.speed).toBeLessThanOrEqual(lead.speed + 0.5);
    expect(lead.s - chase.s).toBeGreaterThan(0);
  });

  it('never lets two cars end a frame inside each other', () => {
    const { sys, lead, chase } = convoy(6, 34, 12);
    let worst = Infinity;
    for (let i = 0; i < 600; i++) {
      sys.step(1 / 60, 400, i / 60);
      if (!lead.active || !chase.active) break;
      const bumper = (lead.s - chase.s) - (lead.type.length + chase.type.length) / 2;
      worst = Math.min(worst, bumper);
    }
    expect(worst).toBeGreaterThanOrEqual(0);
  });

  it('leaves cars in other lanes alone', () => {
    const { sys, lead, chase } = convoy(8, 32, 20);
    chase.lateral = lead.lateral + 6; // a whole lane across
    for (let i = 0; i < 90; i++) {
      // Hold them apart laterally; the lane drift would otherwise close it.
      chase.lateral = lead.lateral + 6;
      sys.step(1 / 60, 400, i / 60);
      chase.lateral = lead.lateral + 6;
    }
    expect(chase.brake).toBe(0);
  });

  it('ignores oncoming traffic, which is in the other carriageway', () => {
    const { sys, lead, chase } = convoy(12, 30, 24);
    lead.dir = -1;
    for (let i = 0; i < 30; i++) sys.step(1 / 60, 400, i / 60);
    expect(chase.brake).toBe(0);
  });
});

describe('nothing is recycled in behind a slow rider', () => {
  const track = new Track({ seed: 4, length: 6000 });

  it('never puts a car behind a rider it would catch', () => {
    // The bug: a quarter of same-direction recycles landed sixty metres back
    // regardless of speed, so a rider crawling away from a crash was rear-ended
    // by a car that had not existed a moment earlier.
    const traffic = new TrafficSystem(track, makeRng(11), { density: 1 });
    const CRAWL = 9; // the speed you remount at
    for (let i = 0; i < 400; i++) {
      const car = traffic.cars[i % traffic.cars.length];
      traffic.respawn(car, 2000, false, CRAWL);
      if (car.s < 2000) {
        // If it was put behind, the rider must be pulling away from it.
        expect(CRAWL).toBeGreaterThan(car.speed + TRAFFIC.overtakeMargin);
      }
    }
  });

  it('still lets a fast rider overtake traffic from behind', () => {
    const traffic = new TrafficSystem(track, makeRng(12), { density: 1 });
    let behind = 0;
    for (let i = 0; i < 400; i++) {
      const car = traffic.cars[i % traffic.cars.length];
      traffic.respawn(car, 2000, false, 70);
      if (car.s < 2000) behind++;
    }
    // Roughly a quarter of same-direction recycles, so this must not be zero -
    // catching slower traffic is most of what makes the road feel busy.
    expect(behind).toBeGreaterThan(10);
  });
});

describe('the road is busy for everybody, not just one rider', () => {
  const track = new Track({ seed: 6, length: 12000 });
  const rider = (id: number, s: number, speed = 60) => {
    const r = createRacer({ id, kind: id === 0 ? 'player' : 'rival', s });
    r.speed = speed;
    r.state = 'ride';
    return r;
  };

  it('puts cars near a rider who has broken away from the field', () => {
    // The online case: a rider a kilometre clear of the host used to ride an
    // empty road, because the whole pool was recycled around one rider.
    const traffic = new TrafficSystem(track, makeRng(21), { density: 1 });
    const leader = rider(0, 5000);
    const pack = [rider(1, 3000), rider(2, 3020), rider(3, 2980)];
    traffic.prime(3000);

    for (let i = 0; i < 600; i++) {
      traffic.step(1 / 60, 3000, i / 60, [leader, ...pack], 60);
    }
    const nearLeader = traffic.cars.filter(
      (c) => c.active && Math.abs(c.s - leader.s) < TRAFFIC.spawnAhead,
    );
    expect(nearLeader.length).toBeGreaterThan(0);
  });

  it('still keeps the pack supplied', () => {
    const traffic = new TrafficSystem(track, makeRng(22), { density: 1 });
    const leader = rider(0, 5000);
    const pack = [rider(1, 3000), rider(2, 3020)];
    traffic.prime(3000);
    for (let i = 0; i < 600; i++) {
      traffic.step(1 / 60, 3000, i / 60, [leader, ...pack], 60);
    }
    const nearPack = traffic.cars.filter(
      (c) => c.active && Math.abs(c.s - 3000) < TRAFFIC.spawnAhead,
    );
    expect(nearPack.length).toBeGreaterThan(0);
  });
});

describe('with a full grid, nothing appears in anybody’s view', () => {
  const track = new Track({ seed: 7, length: 14000 });
  const grid = (spread: number) => Array.from({ length: 8 }, (_, i) => {
    const r = createRacer({ id: i, kind: i === 0 ? 'player' : 'rival', s: 2000 + i * spread });
    r.speed = 60;
    r.state = 'ride';
    return r;
  });

  it('never drops a car into the road ahead of any of eight riders', () => {
    // The unfair case: traffic is recycled into the far end of one rider's
    // view, which with a field strung down the road is another rider's front
    // garden. A car must never simply appear in front of somebody.
    const riders = grid(300); // 2.1km from first to last
    const traffic = new TrafficSystem(track, makeRng(31), { density: 1 });
    traffic.prime(2000);

    let violations = 0;
    for (let i = 0; i < 1200; i++) {
      const before = traffic.cars.map((c) => c.s);
      traffic.step(1 / 60, riders[0].s, i / 60, riders, 60);
      traffic.cars.forEach((c, k) => {
        // A car whose position jumped is one that was just recycled.
        if (Math.abs(c.s - before[k]) < 50) return;
        for (const r of riders) {
          if (c.s > r.s - TRAFFIC.spawnClearBehind && c.s < r.s + TRAFFIC.spawnClearAhead) {
            violations++;
          }
        }
      });
    }
    expect(violations).toBe(0);
  });

  it('still supplies a tightly packed grid', () => {
    // When everybody is together there is no conflict to resolve, and the
    // road must not go empty just because the check exists.
    const riders = grid(15);
    const traffic = new TrafficSystem(track, makeRng(32), { density: 1 });
    traffic.prime(2000);
    for (let i = 0; i < 600; i++) traffic.step(1 / 60, riders[0].s, i / 60, riders, 60);
    const near = traffic.cars.filter((c) => c.active && Math.abs(c.s - riders[0].s) < TRAFFIC.spawnAhead);
    expect(near.length).toBeGreaterThan(3);
  });
});
