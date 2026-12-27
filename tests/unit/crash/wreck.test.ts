import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { makeRng } from '../../../src/sim/mathx';
import { BIKE_BITS } from '../../../src/render/physics/bodies';
import type { PhysicsWorld, Solid } from '../../../src/render/physics/engine';
import { Wreck } from '../../../src/render/physics/wreck';
import { flatGround, makeWorld } from './jolt';

let world: PhysicsWorld;
let ground: Solid;
let bike: Wreck;
const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

beforeAll(async () => {
  world = await makeWorld();
  ground = flatGround(world);
  bike = new Wreck(world, { surface: 'metal', listen: true, owner: null });
});
afterAll(() => {
  bike.destroy();
  ground.destroy();
  world.dispose();
});

describe('a motorcycle with nobody on it', () => {
  it('always ends up lying on its side', () => {
    const rng = makeRng(21);
    for (let n = 0; n < 60; n++) {
      const turn = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(rng.range(-0.3, 0.3), rng.range(-3, 3), rng.range(-0.5, 0.5), 'YXZ'),
      );
      bike.launch(
        V(0, 0.05, 0), turn, V(rng.range(-9, 9), rng.range(0, 4), -rng.range(3, 38)),
        V(rng.range(-6, 6), rng.range(-4, 4), rng.range(-9, 9)), 40,
      );
      for (let i = 0; i < 420; i++) {
        bike.topple();
        world.step();
        bike.settle();
      }
      const side = V(1, 0, 0).applyQuaternion(bike.turn);
      // Not on its wheels, not on its bars, not stood on its nose.
      expect(Math.abs(side.y), `drop ${n}`).toBeGreaterThan(0.7);
      expect(bike.velocity.length(), `drop ${n}`).toBeLessThan(0.5);
      expect(bike.at.y, `drop ${n}`).toBeGreaterThan(-0.5);
      bike.stop();
    }
  }, 60_000);

  it('spins its wheels down, the driven one first', () => {
    bike.launch(V(0, 1, 0), new THREE.Quaternion(), V(0, 0, -10), V(0, 0, 0), 30);
    const turned: number[] = [];
    for (let i = 0; i < 180; i++) {
      const was = bike.rearAngle;
      world.step();
      bike.settle();
      turned.push(bike.rearAngle - was);
    }
    expect(turned.at(-1)!).toBeLessThan(turned[0] * 0.1);
    expect(bike.frontAngle).toBeGreaterThan(bike.rearAngle);
    bike.stop();
  });

  it('loses each part once, and only where it was hit', () => {
    bike.launch(V(0, 0, 0), new THREE.Quaternion(), V(0, 0, 0), V(0, 0, 0), 0);
    const mirror = BIKE_BITS.findIndex((b) => b.kind === 'mirror' && b.at[0] > 0);
    expect(bike.breakOff(1, V(0.28, 1.1, -0.53))).toEqual([]);
    const lost = bike.breakOff(6, V(0.35, 1.05, -0.5));
    expect(lost).toContain(mirror);
    // The tail is most of two metres away and has not been touched.
    expect(lost.some((i) => BIKE_BITS[i].kind === 'indicator')).toBe(false);
    expect(bike.breakOff(6, V(0.35, 1.05, -0.5))).toEqual([]);
    bike.stop();
  });
});
