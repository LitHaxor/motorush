import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { TRACK } from '../../../src/sim/config';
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
      for (let i = 0; i < 900 && back < 0; i++) {
        world.step(DT, input({ throttle: hustle }));
        stage.frame();
        const now = stage.hips(me.id, last);
        // Nobody covers ground faster than they came in, give or take a bounce.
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
    // metres the simulation sets them back and little more; across it, at worst
    // half a fork's island, which it lifts them off the middle of.
    expect(furthest).toBeLessThan(10);
    expect(widest).toBeLessThan(TRACK.forkHalfWidth + 2);
  }, 60_000);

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
        expect(bodies).toBeLessThan(420);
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
