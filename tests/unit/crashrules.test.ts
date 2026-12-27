// What the simulation itself gets right about a crash: who is where, what they
// can pass through, and whose word counts. Nothing here is about how it looks.

import { describe, expect, it } from 'vitest';
import { BIKE_HALF, CRASH } from '../../src/sim/config';
import { knockDown } from '../../src/sim/racer';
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
      s: other.s, lateral: other.lateral, speed: 40, lean: 0, state: 'ride', riderPhase: 'tumble',
    };
    // Ridden from another browser, so nothing here moves it.
    w.step(DT, input({ throttle: 0 }), new Map([[other.id, input()]]), new Map([[other.id, claim]]));
    expect(other.state).toBe('down');
  });
});

describe('a rider on another machine', () => {
  const claimOf = (r: Racer, over: Partial<RiderClaim> = {}): RiderClaim =>
    ({ s: r.s, lateral: r.lateral, speed: r.speed, lean: 0, state: 'ride', riderPhase: 'tumble', ...over });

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
