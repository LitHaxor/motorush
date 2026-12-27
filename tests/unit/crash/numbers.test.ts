// Jolt never comes back from a step with something in it that is not a number, and a
// step that never comes back is a game that has locked up, for good.
//
// So if one of these is ever wrong again, the test that says so does not fail: it
// hangs.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { J } from '../../../src/render/rider';
import { launch } from '../../../src/sim/pedestrians';
import { knockDown } from '../../../src/sim/racer';
import type { PhysicsWorld } from '../../../src/render/physics/engine';
import { makeWorld } from './jolt';
import { DT, Stage } from './stage';

const still = { throttle: 0, brake: 0, steer: 0, attack: false, kick: false, nitro: false } as never;

describe('a number that is not one', () => {
  let world: PhysicsWorld;
  beforeAll(async () => { world = await makeWorld(); });
  afterAll(() => world.dispose());

  it.each([NaN, Infinity])('is not let in to the physics by any door: %s', (bad) => {
    const solid = world.solid({
      shape: world.box(0.5, 0.5, 0.5), layer: 6 as never, motion: 'loose', mass: 10,
      tag: { surface: 'metal', listen: false, owner: null },
    });
    const at = new THREE.Vector3(0, 5, 0);
    const wrong = new THREE.Vector3(0, bad, 0);
    const turn = new THREE.Quaternion();
    const turned = new THREE.Quaternion(0, 0, bad, 1);
    expect(() => solid.place(wrong, turn)).toThrow(RangeError);
    expect(() => solid.place(at, turned)).toThrow(RangeError);
    solid.place(at, turn);
    expect(() => solid.move(wrong)).toThrow(RangeError);
    expect(() => solid.move(at, wrong)).toThrow(RangeError);
    expect(() => solid.nudge(0, bad, 0)).toThrow(RangeError);
    expect(() => solid.push(wrong, at)).toThrow(RangeError);
    expect(() => solid.push(at, wrong)).toThrow(RangeError);
    expect(() => solid.carry(wrong, turn, DT)).toThrow(RangeError);
    // And it is as it was.
    world.step();
    solid.read(at, turn);
    expect(at.y).toBeGreaterThan(4);
    expect(at.y).toBeLessThanOrEqual(5);
    solid.destroy();
  });

  it('costs one fall and not the race, when it is somebody\'s elbow', async () => {
    const stage = await Stage.open();
    const race = stage.enter(31);
    const me = race.localRacer;
    while (race.state === 'countdown') race.step(DT, still);
    const ped = race.pedestrians.find((p) => p.s > 600)!;
    Object.assign(me, { s: ped.s - 5, speed: 40, state: 'ride' });
    stage.frame();
    stage.people.get(ped.id)!.skeleton[J.elbowL].set(NaN, NaN, NaN);
    launch(ped, 40, ped.lateral - 1);
    stage.mayBreak = true;
    for (let i = 0; i < 60; i++) { race.step(DT, still); stage.frame(); }
    expect(ped.state === 'flying' || ped.state === 'down').toBe(true);
    // Whoever falls next falls properly.
    Object.assign(me, { s: 900, speed: 40, state: 'ride' });
    stage.frame();
    knockDown(me, 0.9);
    for (let i = 0; i < 10; i++) { race.step(DT, still); stage.frame(); }
    expect(stage.crashes.has(me)).toBe(true);
    stage.close();
  });
});
