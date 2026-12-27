// What the simulation itself gets right about a crash: who is where, what they
// can pass through, and whose word counts. Nothing here is about how it looks.

import { describe, expect, it } from 'vitest';
import { BIKE_HALF, CRASH } from '../../src/sim/config';
import { knockDown, remount } from '../../src/sim/racer';
import type { Car, Racer, RacerInput } from '../../src/sim/types';
import { World } from '../../src/sim/world';
import type { RiderClaim } from '../../src/net/protocol';

const DT = 1 / 60;
const input = (over: Partial<RacerInput> = {}): RacerInput =>
  ({ throttle: 1, brake: 0, steer: 0, attackLeft: false, attackRight: false, nitrous: false, ...over });

/** An empty road with the lights gone out. */
function race(seed = 31): World {
  const w = new World({ seed });
  while (w.state === 'countdown') w.step(DT, input({ throttle: 0 }));
  for (const r of w.racers) if (r !== w.localRacer) r.s = -300 - r.id * 20;
  for (const c of w.traffic.cars) c.s = 6500 + c.id * 40;
  return w;
}

const park = (w: World, over: Partial<Car>): Car =>
  Object.assign(w.traffic.cars[0], { active: true, laneIndex: 2, swerve: 0 }, over);

describe('hitting a car', () => {
  it('stops the bike at the car, not on the far side of it', () => {
    const w = race();
    const me = w.localRacer;
    Object.assign(me, { s: 400, lateral: 2.25, speed: 60 });
    const car = park(w, { s: 412, lateral: 2.25, speed: 18, cruise: 18, dir: 1 });
    let hit = false;
    for (let i = 0; i < 240; i++) {
      w.step(DT, input({ throttle: 0 }));
      if (me.state !== 'down') continue;
      hit = true;
      const gap = car.s - me.s - (car.type.length / 2 + BIKE_HALF.length);
      expect(gap, `step ${i}: the bike is inside the car`).toBeGreaterThan(-0.6);
    }
    expect(hit).toBe(true);
    // And the car drove on, rather than braking for the wreck underneath it.
    expect(car.s - me.s).toBeGreaterThan(20);
  });

  it('does not let an oncoming car drive on through the wreck', () => {
    const w = race();
    const me = w.localRacer;
    Object.assign(me, { s: 400, lateral: -2.25, speed: 40 });
    const car = park(w, { s: 440, lateral: -2.25, speed: 25, cruise: 25, dir: -1, laneIndex: 1 });
    for (let i = 0; i < 40 && me.state === 'ride'; i++) w.step(DT, input({ throttle: 0 }));
    expect(me.state).toBe('down');
    for (let i = 0; i < 90; i++) {
      w.step(DT, input({ throttle: 0 }));
      if (me.state !== 'down') break;
      const inside = Math.abs(car.s - me.s) < car.type.length / 2
        && Math.abs(car.lateral - me.lateral) < car.type.width / 2;
      expect(inside, `step ${i}`).toBe(false);
    }
  });
});

describe('somebody lying in the road', () => {
  /** Down in an oncoming lane, with a car on its way. */
  function lying(lane: number, laneIndex: number) {
    const w = race();
    const me = w.localRacer;
    Object.assign(me, { s: 400, lateral: lane, speed: 0 });
    knockDown(me, 1);
    const car = park(w, { s: 450, lateral: lane, speed: 28, cruise: 28, dir: -1, laneIndex });
    return { w, me, car };
  }

  it.each([[-2.25, 1], [-6.75, 0]])('is driven round, not over, in the lane at %s', (lane, index) => {
    const { w, me, car } = lying(lane, index);
    let passed = false;
    for (let i = 0; i < 60 * 5 && !passed; i++) {
      w.step(DT, input({ throttle: 0 }));
      if (me.state !== 'down') break;
      for (const [s, lateral] of [
        [me.s, me.lateral], [me.s + me.riderThrow, me.lateral + me.riderLateralThrow],
      ]) {
        const over = Math.abs(car.s - s) < car.type.length / 2
          && Math.abs(car.lateral - lateral) < car.type.width / 2;
        expect(over, `step ${i}`).toBe(false);
      }
      passed = car.s < me.s - 8;
    }
    expect(passed).toBe(true);
    // Slowly, too: nobody goes past a crash at full speed.
    expect(car.speed).toBeLessThan(20);
  });

  // The one that matters most. A driver who stopped for a crash was still there
  // when the rider got up, set off and hit them, and stopped for that as well.
  it('never ends up in a loop of getting up and being knocked down', () => {
    for (const [lane, index] of [[-2.25, 1], [-6.75, 0]]) {
      const { w, me } = lying(lane, index);
      // The worst a player can do: hold the throttle and touch nothing else.
      for (let i = 0; i < 60 * 14; i++) w.step(DT, input());
      expect(me.knockdowns).toBeLessThanOrEqual(2);
      expect(me.s).toBeGreaterThan(560);
    }
  });
});

describe('being knocked off in mid air', () => {
  it('brings the bike down with you', () => {
    const w = race();
    const me = w.localRacer;
    Object.assign(me, { s: 400, lateral: 2.25, speed: 40, hop: 0.4, hopVel: 2 });
    knockDown(me, 0.8);
    for (let i = 0; i < 60; i++) w.step(DT, input({ throttle: 0 }));
    expect(me.state).toBe('down');
    expect(me.hop).toBe(0);
    expect(me.hopVel).toBe(0);
  });
});

describe('a bike sliding where the road does something', () => {
  /** A seed with one of these in it, and where. */
  function find(kind: 'turn' | 'roundabout' | 'junction') {
    for (let seed = 1; seed < 80; seed++) {
      const w = race(seed);
      const f = w.track.features.find((x) => x.kind === kind && (kind !== 'turn' || x.radius < 28));
      if (f) return { w, f };
    }
    throw new Error(`no ${kind}`);
  }
  const slide = (w: World, s: number, lateral: number, speed: number) => {
    const me = w.localRacer;
    w.traffic.cars.length = 0;
    Object.assign(me, { s, lateral, speed, state: 'ride' });
    knockDown(me, 0.9);
    const line: { s: number; lateral: number }[] = [];
    while (me.state === 'down' && line.length < 900) {
      w.step(DT, input({ throttle: 0 }));
      if (me.state === 'down') line.push({ s: me.s, lateral: me.lateral });
    }
    return line;
  };

  it('goes straight on at a corner, and stops against the outside of it', () => {
    const { w, f } = find('turn');
    const arc = f.arcs[0]!;
    const outside = Math.sign(arc.curvature);
    // Once it is bending in earnest, and coming off as fast as anybody could be going.
    const s = arc.from + arc.ease;
    const line = slide(w, s, 0, 40);
    const far = line.at(-1)!.s - s;
    const wide = line.at(-1)!.lateral * outside;
    // What a straight line does to a circle.
    const straightOn = (far * far * Math.abs(arc.curvature)) / 2;
    expect(wide).toBeGreaterThan(1);
    expect(wide).toBeGreaterThan(straightOn * 0.6);
    expect(wide).toBeLessThan(straightOn * 1.6);

    // From out by the edge it meets the barrier, and that takes the way off it.
    const by = outside * (w.track.limitAt(s, outside) - 0.3);
    const against = slide(w, s, by, 40);
    for (const p of against) expect(w.track.isOutOfBounds(p.lateral, p.s)).toBe(false);
    expect(against.at(-1)!.lateral * outside).toBeCloseTo(w.track.limitAt(against.at(-1)!.s, outside), 1);
    const onRoad = far * w.track.stretch(s, 0);
    const inGravel = (against.at(-1)!.s - s) * w.track.stretch(s, by);
    expect(inGravel).toBeLessThan(onRoad * 0.8);
  });

  it('is never left inside a roundabout, or on the half of the road that has gone', () => {
    const { w, f } = find('roundabout');
    const ring = w.track.rings.find((r) => r.feature === f)!;
    for (let s = ring.enter - 60; s < ring.leave + 30; s += 7) {
      for (const lane of [-6.75, -2.25, 2.25, 6.75]) {
        const line = slide(w, s, w.track.clampLateral(w.track.laneAt(lane, s), s), 30);
        for (const p of line) {
          expect(p.lateral, `from ${s} lane ${lane} at ${p.s}`)
            .toBeGreaterThanOrEqual(-w.track.wallAt(p.s, -1) - 0.01);
          expect(p.lateral).toBeLessThanOrEqual(w.track.limitAt(p.s, 1) + 0.01);
        }
        expect(w.localRacer.state).toBe('ride');
      }
    }
  });

  it('is always picked up on clear tarmac, wherever it stopped', () => {
    for (const seed of [1, 7, 12, 31, 55]) {
      const w = race(seed);
      const { track } = w;
      const me = w.localRacer;
      for (let s = 20; s < 6300; s += 9) {
        for (const share of [-1, -0.5, -0.05, 0.05, 0.5, 1]) {
          const at = share < 0 ? -share * -track.limitAt(s, -1) : share * track.limitAt(s, 1);
          Object.assign(me, { s, lateral: at, speed: 0, state: 'ride' });
          knockDown(me, 0.5);
          remount(me, track);
          const where = `seed ${seed}, ${share} across at ${s}: put at ${me.lateral}`;
          expect(track.isOffRoad(me.lateral, me.s), where).toBe(false);
          expect(track.isBlocked(me.lateral, me.s), where).toBe(false);
          expect(track.isOutOfBounds(me.lateral, me.s), where).toBe(false);
        }
      }
    }
  });

  it('is not touched by a car on the far side of a roundabout', () => {
    const { w, f } = find('roundabout');
    const me = w.localRacer;
    w.traffic.cars.length = 1;
    const ring = w.track.rings.find((r) => r.feature === f)!;
    const s = (ring.on + ring.off) / 2;
    // The inside of our half has the same number as the inside of theirs.
    Object.assign(me, { s, lateral: -1.1, speed: 0, state: 'ride' });
    knockDown(me, 0.9);
    const car = park(w, { s: s + 6, speed: 9, cruise: 9, dir: -1, laneIndex: 1 });
    for (let i = 0; i < 60; i++) {
      w.step(DT, input({ throttle: 0 }));
      expect(w.traffic.isElsewhere(car)).toBe(true);
      expect(car.lateral).toBeCloseTo(w.track.laneAt(-2.25, car.s), 5);
    }
    expect(Math.abs(me.s - s)).toBeLessThan(0.5);
    expect(car.s).toBeLessThan(s);
  });

  it('is not driven round by way of the barrier on an expressway', () => {
    for (let seed = 1; seed < 60; seed++) {
      const w = race(seed);
      const fast = w.track.divided.find((d) => d.expressway);
      if (!fast) continue;
      const me = w.localRacer;
      w.traffic.cars.length = 1;
      const s = (fast.from + fast.to) / 2;
      const lane = w.track.laneAt(-2.25, s);
      // Lying towards the verge side of the inside lane, so the short way past is the middle.
      Object.assign(me, { s, lateral: lane - 0.6, speed: 0, state: 'ride' });
      knockDown(me, 0.9);
      const car = park(w, { s: s + 60, speed: 20, cruise: 20, dir: -1, laneIndex: 1 });
      let nearest = Infinity;
      for (let i = 0; i < 300 && car.s > s - 20; i++) {
        w.step(DT, input({ throttle: 0 }));
        nearest = Math.min(nearest, -car.lateral - car.type.width / 2);
      }
      expect(car.s).toBeLessThan(s - 5);
      expect(nearest).toBeGreaterThanOrEqual(w.track.clearOfMiddle(s) - 0.05);
      return;
    }
    throw new Error('no expressway');
  });
});

describe('trees', () => {
  it('are solid for everybody, not only near the host', () => {
    const w = race();
    const me = w.localRacer;
    const other = w.racers.find((r) => r !== me) as Racer;
    // A trunk out of the way of the road, and a rider a long way ahead of us in it.
    const tree = w.obstacles.find((o) => o.s > 2500 && o.onIsland)
      ?? w.obstacles.find((o) => o.s > 2500)!;
    Object.assign(me, { s: 300, lateral: 2.25, speed: 0 });
    Object.assign(other, { s: tree.s - 0.2, lateral: tree.lateral, speed: 40, state: 'ride' });
    const claim: RiderClaim = {
      s: other.s, lateral: other.lateral, speed: 40, lean: 0, hop: 0, state: 'ride', riderPhase: 'tumble',
    };
    // Ridden from another browser, so nothing here moves it.
    w.step(DT, input({ throttle: 0 }), new Map([[other.id, input()]]), new Map([[other.id, claim]]));
    expect(other.state).toBe('down');
  });
});

describe('a rider on another machine', () => {
  const claimOf = (r: Racer, over: Partial<RiderClaim> = {}): RiderClaim =>
    ({ s: r.s, lateral: r.lateral, speed: r.speed, lean: 0, hop: 0, state: 'ride', riderPhase: 'tumble', ...over });

  /** The host, a guest alongside, and the guest's word still on its way. */
  function room() {
    const w = race();
    const me = w.localRacer;
    const guest = w.racers.find((r) => r !== me) as Racer;
    Object.assign(me, { s: 400, lateral: 2.25, speed: 40 });
    Object.assign(guest, { s: 900, lateral: 2.25, speed: 40, state: 'ride' });
    const step = (claim: RiderClaim) => w.step(
      DT, input({ throttle: 0 }), new Map([[guest.id, input()]]), new Map([[guest.id, claim]]),
    );
    return { w, me, guest, step };
  }

  it('stays down when knocked down, whatever frames were already in flight', () => {
    const { guest, step } = room();
    step(claimOf(guest));
    knockDown(guest, 1);
    const late = claimOf(guest, { s: guest.s, speed: 40 });
    // A slow link's worth of frames that all left before they knew.
    for (let i = 0; i < 18; i++) {
      step({ ...late, s: late.s + (i * 40) / 60 });
      expect(guest.state, `frame ${i}`).toBe('down');
    }
  });
});
