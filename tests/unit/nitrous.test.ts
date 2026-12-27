import { describe, it, expect } from 'vitest';
import { BIKE, COMBAT, NITROUS } from '../../src/sim/config';
import { aiInput, createAiState } from '../../src/sim/ai';
import { makeRng } from '../../src/sim/mathx';
import { NearMisses, fillNitrous, tickNitrous } from '../../src/sim/nitrous';
import { PACE } from '../../src/sim/pace';
import { NEUTRAL_INPUT, stepRacer } from '../../src/sim/physics';
import { createRacer, knockDown } from '../../src/sim/racer';
import { Track } from '../../src/sim/track';
import { World } from '../../src/sim/world';
import type { Car, Racer, RacerInput } from '../../src/sim/types';

const DT = 1 / 60;
const track = new Track({ seed: 8, length: 4000 });
const rider = (over: Partial<Racer> = {}): Racer =>
  Object.assign(createRacer({ id: 1, s: 200 }), over);
const GAS: RacerInput = { ...NEUTRAL_INPUT, throttle: 1 };
const LIT: RacerInput = { ...GAS, nitrous: true };

/** Tick the tank alone for this many seconds. */
const run = (r: Racer, held: boolean, seconds: number): void => {
  for (let t = 0; t < seconds - 1e-9; t += DT) tickNitrous(r, held, DT);
};

describe('the tank', () => {
  it('starts full, and burns only while it is held', () => {
    const r = rider({ speed: 50 });
    expect(r.nitrous).toBe(1);
    run(r, true, 1);
    expect(r.firing).toBe(true);
    expect(r.nitrous).toBeCloseTo(1 - 1 / NITROUS.burnTime, 1);
    run(r, false, DT);
    expect(r.firing).toBe(false);
  });

  it('waits a moment, then refills by itself, faster at speed', () => {
    const slow = rider({ speed: 10, nitrous: 0.3 });
    const fast = rider({ speed: BIKE.maxSpeed, nitrous: 0.3 });
    for (const r of [slow, fast]) {
      r.nitrousRest = 0;
      run(r, false, NITROUS.refillDelay - 0.1);
      expect(r.nitrous).toBe(0.3);
      run(r, false, 3);
    }
    expect(slow.nitrous).toBeGreaterThan(0.3);
    expect(fast.nitrous - 0.3).toBeGreaterThan((slow.nitrous - 0.3) * 1.8);
  });

  it('cannot be stuttered once it has been run dry', () => {
    const r = rider({ speed: 60 });
    run(r, true, NITROUS.burnTime + 0.1);
    expect(r.nitrous).toBe(0);
    expect(r.nitrousSpent).toBe(true);

    // Everything short of the line changes nothing, held or not.
    r.nitrous = NITROUS.relight - 0.05;
    run(r, true, 0.1);
    expect(r.firing).toBe(false);

    fillNitrous(r, 0.1);
    run(r, true, 0.1);
    expect(r.firing).toBe(true);
  });

  it('does not refill while the rider is on the floor', () => {
    const r = rider({ speed: 60, nitrous: 0.2 });
    knockDown(r, 1);
    for (let i = 0; i < 60; i++) stepRacer(r, track, LIT, DT);
    expect(r.state).toBe('down');
    expect(r.firing).toBe(false);
    expect(r.nitrous).toBe(0.2);
  });

  it('never holds more than a tankful', () => {
    const r = rider({ nitrous: 0.95 });
    fillNitrous(r, 5);
    expect(r.nitrous).toBe(1);
  });
});

describe('what it does to the bike', () => {
  const flat = (r: Racer): Racer => Object.assign(r, { s: 100, lateral: 2.25 });

  it('pulls harder than the engine does', () => {
    const plain = flat(rider({ speed: 30 }));
    const lit = flat(rider({ speed: 30 }));
    for (let i = 0; i < 60; i++) {
      stepRacer(plain, track, GAS, DT);
      stepRacer(lit, track, LIT, DT);
    }
    expect(lit.speed - 30).toBeGreaterThan((plain.speed - 30) * 1.5);
  });

  it('goes past the ordinary top speed, and comes back down over a second or two', () => {
    const r = flat(rider({ speed: BIKE.maxSpeed }));
    for (let i = 0; i < 120; i++) stepRacer(r, track, LIT, DT);
    const peak = r.speed;
    expect(peak).toBeGreaterThan(BIKE.maxSpeed * 1.12);

    stepRacer(r, track, GAS, DT);
    expect(peak - r.speed).toBeLessThan(1);
    for (let i = 0; i < NITROUS.overrun * 60; i++) stepRacer(r, track, GAS, DT);
    expect(r.speed).toBeLessThan(BIKE.maxSpeed * BIKE.downhillOverspeed + 0.1);
  });

  it('loses what a punch costs when hit just after a burn, not the whole of the burn', () => {
    const r = flat(rider({ speed: BIKE.maxSpeed }));
    for (let i = 0; i < 120; i++) stepRacer(r, track, LIT, DT);
    stepRacer(r, track, GAS, DT);
    r.stagger = COMBAT.staggerTime;
    const hit = r.speed;
    stepRacer(r, track, GAS, DT);
    expect(hit - r.speed).toBeLessThan(1);
  });

  it('opens the throttle by itself, and the brake shuts it', () => {
    const r = flat(rider({ speed: 30 }));
    stepRacer(r, track, { ...NEUTRAL_INPUT, nitrous: true }, DT);
    expect(r.firing).toBe(true);
    expect(r.speed).toBeGreaterThan(30);
    stepRacer(r, track, { ...LIT, brake: 1 }, DT);
    expect(r.firing).toBe(false);
  });
});

describe('near misses', () => {
  const carAt = (s: number, lateral: number, over: Partial<Car> = {}): Car => ({
    id: 4, s, lateral, speed: 20, dir: 1,
    type: { key: 'sedan', length: 4.5, width: 2, height: 1.4, weight: 4 },
    color: 0, laneIndex: 0, active: true, swerve: 0, swervePhase: 0, cruise: 20, brake: 0, ...over,
  });
  /** Ride past one car, `step` metres at a time, and count what is called. */
  const pass = (lateral: number, over: Partial<Car> = {}, speed = 60, step = 1): number => {
    const r = rider({ s: 0, lateral: 0, speed, nitrous: 0 });
    const car = carAt(12, lateral, over);
    const watch = new NearMisses();
    let seen = 0;
    for (let i = 0; i < 30; i++) {
      seen += watch.check([r], [car]).length;
      r.s += step;
    }
    expect(r.nitrous).toBeCloseTo(seen * NITROUS.nearMiss);
    return seen;
  };

  it('pays for one car once, on either side', () => {
    expect(pass(2)).toBe(1);
    expect(pass(-2)).toBe(1);
  });

  it('sees a rider who is only heard from every few ticks', () => {
    expect(pass(2, {}, 60, 5)).toBe(1);
  });

  it('pays nothing for a wide berth, a crawl, or an actual collision', () => {
    expect(pass(4)).toBe(0);
    expect(pass(2, {}, 24)).toBe(0);
    expect(pass(0.5)).toBe(0);
  });

  it('counts an oncoming car, which is the braver one', () => {
    expect(pass(2, { dir: -1 }, 20)).toBe(1);
  });

  it('is not fooled by a car being sent back round', () => {
    const r = rider({ s: 100, speed: 60, nitrous: 0 });
    const car = carAt(300, 2);
    const watch = new NearMisses();
    watch.check([r], [car]);
    car.s = 40;
    expect(watch.check([r], [car])).toEqual([]);
  });
});

describe('landing a punch', () => {
  it('puts some back', () => {
    const w = new World({ seed: 21 });
    while (w.state === 'countdown') w.step(DT);
    for (const car of w.traffic.cars) car.active = false;
    const me = w.localRacer;
    const them = w.rivals[0]!;
    for (const r of w.rivals) r.s = 900;
    Object.assign(me, { s: 300, lateral: 2, speed: 30, nitrous: 0.1, nitrousRest: 0 });
    Object.assign(them, { s: 300.5, lateral: 4, speed: 30 });
    w.requestAttack(1);
    for (let i = 0; i < 12; i++) w.step(DT, GAS);
    expect(me.hitsLanded).toBe(1);
    expect(me.nitrous).toBeCloseTo(0.1 + NITROUS.punch, 2);
  });
});

describe('the riders who are not people', () => {
  /** One rival on a clear piece of road, with you `gap` metres up it. */
  function scene(gap: number, over: Partial<Racer> = {}) {
    const w = new World({ seed: 31 });
    while (w.state === 'countdown') w.step(DT);
    for (const car of w.traffic.cars) car.active = false;
    const r = w.rivals[0]!;
    for (const other of w.rivals) other.s = 6500;
    const find = (ok: (s: number) => boolean): number => {
      for (let s = 400; s < 6000; s += 10) if (ok(s) && w.track.medianAt(s) === 0) return s;
      throw new Error('no such road');
    };
    const put = (s: number): void => {
      Object.assign(r, { s, lateral: 2.25, speed: 60, state: 'ride', nitrous: 1, ...over });
      r.ai = createAiState(makeRng(1));
      r.ai.planTimer = 0;
      w.localRacer.s = s + gap;
      w.localRacer.lateral = 2.25;
    };
    return {
      w,
      r,
      put,
      straight: find((s) => [0, 40, 80, 120, 160].every((m) => w.track.pace.speedAt(s + m) >= PACE.flat)),
      // Straight where they are, and a corner to brake for coming up.
      bend: find((s) => Math.abs(w.track.curvatureAt(s)) < 0.001 && w.track.pace.cornerAt(s + 100) < 30),
    };
  }

  it('light it on a straight to catch you up', () => {
    const { w, r, put, straight } = scene(100);
    put(straight);
    expect(aiInput(r, w, DT).nitrous).toBe(true);
  });

  it('light it to get away from you', () => {
    const { w, r, put, straight } = scene(-15);
    put(straight);
    expect(aiInput(r, w, DT).nitrous).toBe(true);
  });

  it('leave it alone going into a bend', () => {
    const { w, r, put, bend } = scene(100);
    put(bend);
    expect(aiInput(r, w, DT).nitrous).toBe(false);
  });

  it('leave it alone behind a car', () => {
    const { w, r, put, straight } = scene(100);
    put(straight);
    // Across every lane, so there is nowhere clear to swerve to.
    w.traffic.cars.slice(0, 4).forEach((car, i) => {
      Object.assign(car, {
        active: true, s: r.s + 60, lateral: [-6.75, -2.25, 2.25, 6.75][i], dir: 1,
      });
    });
    expect(aiInput(r, w, DT).nitrous).toBe(false);
  });

  it('do not use it to vanish up the road, or with nobody to race', () => {
    for (const gap of [-NITROUS.aiLead - 20, 900]) {
      const { w, r, put, straight } = scene(gap);
      put(straight);
      expect(aiInput(r, w, DT).nitrous).toBe(false);
    }
  });

  it('save it up rather than coughing', () => {
    const { w, r, put, straight } = scene(100, { nitrous: NITROUS.aiLight - 0.1 });
    put(straight);
    expect(aiInput(r, w, DT).nitrous).toBe(false);
  });

  it('includes a patrol, but only to close a gap', () => {
    const { w, straight } = scene(0);
    w.localRacer.s = straight + 120;
    w.localRacer.lateral = 2.25;
    const cop = w.spawnCop();
    const plan = (s: number): boolean => {
      Object.assign(cop, { s, lateral: 2.25, speed: 60 });
      cop.ai!.planTimer = 0;
      return aiInput(cop, w, DT).nitrous;
    };
    expect(plan(straight)).toBe(true);
    expect(plan(w.localRacer.s - 20)).toBe(false);
  });
});
