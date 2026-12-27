import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { knockDown } from '../../../src/sim/racer';
import { makeRng } from '../../../src/sim/mathx';
import type { RacerInput } from '../../../src/sim/types';
import { DT, Stage } from './stage';

const input = (over: Partial<RacerInput> = {}): RacerInput =>
  ({ throttle: 1, brake: 0, steer: 0, attackLeft: false, attackRight: false, nitrous: false, ...over });

let stage: Stage;
beforeAll(async () => { stage = await Stage.open(); });
afterAll(() => stage.close());

/** Past the lights, and settled into a race with nobody else in the way. */
function riding(seed: number, s: number, lateral: number, speed: number) {
  const world = stage.enter(seed);
  while (world.state === 'countdown') world.step(DT, input({ throttle: 0 }));
  const me = world.localRacer;
  for (const r of world.racers) if (r !== me) r.s = -400 - r.id * 20;
  for (const c of world.traffic.cars) c.s = 6000 + c.id * 30;
  Object.assign(me, { s, lateral, speed, state: 'ride' });
  stage.frame();
  stage.frame();
  return { world, me };
}

describe('one crash, start to finish', () => {
  it('gets the rider back on the bike without anything ever jumping', () => {
    const rng = makeRng(5);
    let furthest = 0;
    let widest = 0;
    let cuts = 0;
    for (let n = 0; n < 40; n++) {
      const lateral = rng.range(-12, 12);
      const { world, me } = riding(31, rng.range(300, 5000), lateral, rng.range(12, 72));
      for (let i = 0; i < 6; i++) { world.step(DT, input()); stage.frame(); }
      if (me.state === 'ride') knockDown(me, rng.range(0.3, 1));
      const before = stage.hips(me.id);
      const last = new THREE.Vector3();
      const bike = stage.bikes.get(me.id)!.root.position;
      const bikeBefore = bike.clone();
      const hustle = rng.chance(0.5) ? 1 : 0;
      let back = -1;
      let paceBefore = 0;
      let wasDown = true;
      for (let i = 0; i < 900 && back < 0; i++) {
        world.step(DT, input({ throttle: hustle }));
        stage.frame();
        const now = stage.hips(me.id, last);
        // Nobody covers ground faster than they came in, give or take a bounce.
        // But for the one cut there is, from the wrong side of the road to theirs.
        const cut = wasDown && me.state === 'ride' && stage.crashes.slip(me).lateral === 0;
        wasDown = me.state === 'down';
        if (cut) {
          cuts++;
          before.copy(now);
          bikeBefore.copy(bike);
          paceBefore = 0;
          continue;
        }
        const pace = now.distanceTo(before) / DT;
        const when = `crash ${n} frame ${i} ${me.state} ${me.riderPhase}`;
        expect(pace, when).toBeLessThan(80);
        // And past the tumbling, where hitting things is the point, nobody
        // changes speed in an instant either.
        if (me.riderPhase !== 'tumble' || me.state === 'ride') {
          expect(Math.abs(pace - paceBefore), when).toBeLessThan(26);
        }
        paceBefore = pace;
        before.copy(now);
        expect(bike.distanceTo(bikeBefore) / DT, `bike ${n} frame ${i} ${me.riderPhase}`).toBeLessThan(80);
        bikeBefore.copy(bike);
        const slip = stage.crashes.slip(me);
        furthest = Math.max(furthest, Math.abs(slip.s));
        widest = Math.max(widest, Math.abs(slip.lateral));
        if (me.state === 'ride' && !stage.crashes.has(me)) back = i;
        if (me.state === 'finished') break;
      }
      expect(back, `crash ${n} never ended`).toBeGreaterThan(0);
    }
    // What is seen and what is so are never far apart. Along the road, the six
    // metres the simulation sets them back and little more; across it, a lane and
    // a half, since any more than that is cut.
    expect(furthest).toBeLessThan(10);
    expect(widest).toBeLessThan(6.6);
    expect(cuts).toBeGreaterThan(3);
    expect(cuts).toBeLessThan(25);
  }, 60_000);

  it('starts again if they are hit while still climbing on', () => {
    const { world, me } = riding(31, 900, 4.5, 40);
    let caught = 0;
    for (let n = 0; n < 6; n++) {
      knockDown(me, 0.9);
      let tumbled = false;
      let i = 0;
      while (me.state === 'down' && i++ < 900) {
        world.step(DT, input());
        stage.frame();
        // On the floor, not sat in the saddle waiting for this to be over.
        if (me.riderPhase === 'standing') {
          const up = stage.hips(me.id).y - world.track.sampleAt(me.s).y;
          tumbled ||= up < 0.7;
        }
      }
      expect(tumbled, `crash ${n}`).toBe(true);
      // Up in the simulation, and hit before the picture has caught up.
      world.step(DT, input());
      stage.frame();
      expect(me.state).toBe('ride');
      if (stage.crashes.has(me)) caught++;
    }
    expect(caught).toBeGreaterThan(0);
  });

  it('leaves the race running if the physics dies in the middle of one', async () => {
    const own = await Stage.open();
    const world = own.enter(31);
    const me = world.localRacer;
    const inside = own.crashes as unknown as { world: { step(): void } };
    while (world.state === 'countdown') world.step(DT, input());
    own.frame();
    Object.assign(me, { s: 900, speed: 40, state: 'ride' });
    own.frame();
    knockDown(me, 0.9);
    for (let i = 0; i < 10; i++) { world.step(DT, input()); own.frame(); }
    expect(own.crashes.has(me)).toBe(true);

    own.mayBreak = true;
    inside.world.step = () => { throw new WebAssembly.RuntimeError('Aborted()'); };
    for (let i = 0; i < 400; i++) { world.step(DT, input()); own.frame(); }
    expect(own.crashes.has(me)).toBe(false);
    expect(me.state).toBe('ride');
    // Nor does the next one mind, or the one after that.
    own.enter(12);
    own.crashes.handle({ type: 'crash', racer: own.world.localRacer, cause: 'barrier' } as never);
    own.frame();
    own.close();
  });

  it('loses one crash, and only that one, to a mistake of our own', async () => {
    const own = await Stage.open();
    const world = own.enter(31);
    const me = world.localRacer;
    while (world.state === 'countdown') world.step(DT, input());
    own.frame();
    const inside = own.crashes as unknown as { feel: () => void };
    const { feel } = inside;
    const crash = (): void => {
      Object.assign(me, { s: 900, speed: 40, state: 'ride' });
      own.frame();
      knockDown(me, 0.9);
      for (let i = 0; i < 5; i++) { world.step(DT, input()); own.frame(); }
    };
    own.mayBreak = true;
    inside.feel = () => { inside.feel = feel; throw new TypeError('of null'); };
    crash();
    expect(own.crashes.has(me)).toBe(false);
    crash();
    expect(own.crashes.has(me)).toBe(true);
    own.close();
  });

  it('throws a whole grid at once, a couple a frame', () => {
    const { world } = riding(31, 900, 4.5, 40);
    world.racers.forEach((r, i) => Object.assign(r, { s: 900 + (i % 3) * 3, lateral: 2 + Math.floor(i / 3) * 1.6, speed: 38, state: 'ride' }));
    stage.frame();
    stage.frame();
    for (const r of world.racers) knockDown(r, 0.9);
    const begun: number[] = [];
    for (let i = 0; i < 8; i++) {
      world.step(DT, input());
      stage.frame();
      begun.push(stage.crashes.tally.spills);
    }
    expect(begun[0]).toBe(2);
    expect(begun.at(-1)).toBe(world.racers.length);
    for (let i = 0; i < 60 * 12; i++) { world.step(DT, input({ throttle: 0 })); stage.frame(); }
    for (const r of world.racers) if (r.state === 'ride') expect(stage.crashes.has(r)).toBe(false);
  });

  it('gets everybody in a pile-up back up without a jump, proper body or not', () => {
    const { world } = riding(31, 900, 4.5, 40);
    world.racers.forEach((r, i) => Object.assign(r, { s: 900 + (i % 3) * 3, lateral: 2 + Math.floor(i / 3) * 1.6, speed: 38, state: 'ride' }));
    stage.frame();
    stage.frame();
    for (const r of world.racers) knockDown(r, 0.9);
    const before = new Map(world.racers.map((r) => [r.id, stage.hips(r.id)]));
    const now = new THREE.Vector3();
    const back = new Set<number>();
    for (let i = 0; i < 60 * 9; i++) {
      world.step(DT, input({ throttle: 0 }));
      stage.frame();
      for (const r of world.racers) {
        if (back.has(r.id)) continue;
        const pace = stage.hips(r.id, now).distanceTo(before.get(r.id)!) / DT;
        expect(pace, `rider ${r.id} frame ${i} ${r.riderPhase}`).toBeLessThan(80);
        before.get(r.id)!.copy(now);
        const floor = world.track.sampleAt(r.s).y;
        expect(now.y - floor, `rider ${r.id} frame ${i}`).toBeGreaterThan(-4);
        if (r.state === 'ride' && !stage.crashes.has(r)) back.add(r.id);
      }
    }
    expect(back.size).toBe(world.racers.length);
  });

  it('does nothing at all while nobody is down', () => {
    const { world, me } = riding(31, 700, 2.25, 40);
    let steps = 0;
    const engine = (stage.crashes as unknown as { world: { step(f: boolean): void } }).world;
    const real = engine.step.bind(engine);
    engine.step = (f) => { steps++; real(f); };
    for (let i = 0; i < 120; i++) {
      me.lateral = 2.25;
      world.step(DT, input());
      stage.frame();
    }
    expect(steps).toBe(0);
    knockDown(me, 0.5);
    for (let i = 0; i < 20; i++) { world.step(DT, input()); stage.frame(); }
    expect(steps).toBe(20);
    engine.step = real;
  });

  it('moves people on foot at the speed of people on foot', () => {
    const rng = makeRng(77);
    for (let n = 0; n < 12; n++) {
      const { world, me } = riding(9, rng.range(300, 5000), rng.range(-9, 9), rng.range(15, 70));
      knockDown(me, 0.8);
      const before = stage.hips(me.id);
      const last = new THREE.Vector3();
      let fastest = 0;
      for (let i = 0; i < 700 && (me.state === 'down'); i++) {
        world.step(DT, input({ throttle: n % 2 }));
        stage.frame();
        stage.hips(me.id, last);
        // On their feet, or getting there: the simulation says they are running.
        if (me.riderPhase === 'running') {
          fastest = Math.max(fastest, Math.hypot(last.x - before.x, last.z - before.z) / DT);
        }
        before.copy(last);
      }
      expect(fastest, `crash ${n}`).toBeLessThan(12);
    }
  }, 60_000);
});

describe('a whole evening of races', () => {
  it('hands every rider back, and leaves nothing behind', () => {
    let crashes = 0;
    const used: number[] = [];
    for (let n = 0; n < 6; n++) {
      const world = stage.enter(100 + n);
      while (world.state === 'countdown') world.step(DT, input());
      const down = new Map<number, number>();
      for (let i = 0; i < 60 * 60; i++) {
        // A bad rider: weaving, flat out, punching at nothing.
        const events = world.step(DT, input({ steer: Math.sin(i / 47) }));
        for (const e of events) stage.crashes.handle(e);
        stage.frame();
        for (const r of world.field) {
          if (r.state === 'down') {
            if (!down.has(r.id)) crashes++;
            down.set(r.id, (down.get(r.id) ?? 0) + 1);
          } else down.delete(r.id);
          // Whatever the simulation has finished with, so have we, very soon after.
          if (r.state === 'ride' && stage.crashes.has(r)) {
            late.set(r.id, (late.get(r.id) ?? 0) + 1);
            expect(late.get(r.id)!, `rider ${r.id} never let go`).toBeLessThan(60);
          } else late.delete(r.id);
        }
        // How much there is to work out, which is what makes a step slow. Not
        // timed: that says more about what else the machine is doing.
        const { spills, bits, awake, bodies } = stage.crashes.tally;
        expect(spills).toBeLessThanOrEqual(6);
        expect(bits).toBeLessThan(190);
        expect(awake).toBeLessThan(200);
        expect(bodies).toBeLessThan(620);
        if (world.isOver) break;
      }
      late.clear();
      stage.crashes.leave();
      used.push(stage.crashes.tally.memory);
    }
    expect(crashes).toBeGreaterThan(20);
    // Everything is made in the first race or two and reused from then on.
    expect(used.at(-1)! - used[1]).toBeLessThan(60_000);
  }, 120_000);
  const late = new Map<number, number>();
});
