import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { makeRng } from '../../../src/sim/mathx';
import {
  BONES, BONE_LENGTHS, J, makeSkeleton, poseRiding, restSkeleton, type Skeleton,
} from '../../../src/render/rider';
import { measure, Person, personFilter } from '../../../src/render/physics/person';
import { Wreck } from '../../../src/render/physics/wreck';
import type { PhysicsWorld, Solid } from '../../../src/render/physics/engine';
import { flatGround, makeWorld } from './jolt';

/** Enough to notice a mistake in a few seconds. CRASHES=4000 to be sure. */
const CRASHES = Number(process.env.CRASHES ?? 250);

let world: PhysicsWorld;
let ground: Solid;
let person: Person;
const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

beforeAll(async () => {
  world = await makeWorld();
  ground = flatGround(world);
  person = new Person(
    world, measure(restSkeleton()), { surface: 'body', listen: true, owner: null },
    personFilter(world), 1,
  );
});
afterAll(() => {
  person.destroy();
  ground.destroy();
  world.dispose();
});

/** Somebody on a bike, leaning, turned any way, a seat's height up. */
function rider(rng: ReturnType<typeof makeRng>): Skeleton {
  const pose = poseRiding(makeSkeleton(), {
    tuck: rng(), lean: rng.range(-1, 1), brake: rng(),
    swingDir: rng.pick([-1, 0, 1]), swing: rng(),
  });
  const turn = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(rng.range(-0.4, 0.4), rng.range(-3, 3), rng.range(-0.6, 0.6), 'YXZ'),
  );
  for (const p of pose) p.applyQuaternion(turn).add(V(0, 0.95, 0));
  return pose;
}

const step = (): void => {
  world.step();
  person.settle();
};

describe('a body thrown off a motorcycle', () => {
  it('starts out exactly where the rider was drawn', () => {
    const rng = makeRng(4);
    const out = makeSkeleton();
    for (let i = 0; i < 40; i++) {
      const pose = rider(rng);
      person.launch(pose, V(0, 0, 0), V(0, 0, 0));
      person.write(out);
      out.forEach((p, k) => expect(p.distanceTo(pose[k])).toBeLessThan(1e-3));
      person.stop();
    }
  });

  it('keeps the bones the length they are', () => {
    const out = makeSkeleton();
    person.launch(rider(makeRng(8)), V(20, 6, -8), V(3, 1, 4));
    for (let i = 0; i < 90; i++) step();
    person.write(out);
    BONES.forEach(([a, b], i) => {
      expect(
        Math.abs(out[J[a]].distanceTo(out[J[b]]) - BONE_LENGTHS[i]), `${a}-${b}`,
      ).toBeLessThan(0.1);
    });
    person.stop();
  });

  // The one that matters: whatever a crash throws at it, nothing is ever seen
  // bent the wrong way, comes apart, goes through the floor or gains speed.
  it(`survives ${CRASHES} random crashes in one piece`, () => {
    const rng = makeRng(99);
    const at = V(0, 0, 0);
    const over: number[] = [];
    let drawn = 0;
    let deepest = 1;
    for (let n = 0; n < CRASHES; n++) {
      // Up to flat out, facing any way: people do come off backwards.
      const thrown = V(rng.range(-12, 12), rng.range(-2, 10), -rng.range(5, 74));
      person.launch(
        rider(rng), thrown, V(rng.range(-16, 16), rng.range(-10, 10), rng.range(-16, 16)),
      );
      for (let i = 0; i < 75; i++) {
        step();
        if (i % 7) continue;
        if (!person.sane) throw new Error(`crash ${n} came apart at step ${i}`);
        over.push(person.overbent);
        drawn = Math.max(drawn, person.drawnOverbent);
        deepest = Math.min(deepest, person.centre(at).y);
      }
      expect(person.velocity(at).length(), `crash ${n}`).toBeLessThan(thrown.length() + 19);
      person.stop();
    }
    expect(drawn).toBeLessThan(0.001);
    expect(deepest).toBeGreaterThan(0);
    // Underneath, the physics gives a little under a hit, and so gets there a
    // moment late. If this grows, bodies have started fighting their joints.
    over.sort((x, y) => x - y);
    expect(over[Math.floor(over.length * 0.5)]).toBeLessThan(0.1);
    expect(over[Math.floor(over.length * 0.9)]).toBeLessThan(0.7);
  }, 300_000);

  it('comes to rest, and goes to sleep', () => {
    const rng = makeRng(12);
    for (let n = 0; n < 12; n++) {
      person.launch(rider(rng), V(rng.range(-20, 20), 4, rng.range(-20, 20)), V(4, 2, 5));
      let slept = -1;
      for (let i = 0; i < 900 && slept < 0; i++) {
        step();
        if (!person.awake) slept = i;
      }
      expect(slept, `crash ${n}`).toBeGreaterThan(0);
      person.stop();
    }
  });

  it('floats, where a motorcycle does not', () => {
    // A deep pool: the ground is a long way under, and the surface is at ten.
    const wreck = new Wreck(world, { surface: 'metal', listen: false, owner: null });
    const pose = rider(makeRng(3));
    for (const p of pose) p.y += 10;
    person.launch(pose, V(2, -3, -6), V(1, 0, 0));
    wreck.launch(V(6, 10, 0), new THREE.Quaternion(), V(0, -2, -6), V(0, 0, 0), 5);
    for (let i = 0; i < 300; i++) {
      person.soak(10);
      wreck.solid.soak(10, 0.7);
      step();
      wreck.settle();
    }
    const at = person.centre(V(0, 0, 0));
    expect(at.y).toBeGreaterThan(9.3);
    expect(at.y).toBeLessThan(10.5);
    expect(person.velocity(at).length()).toBeLessThan(1.2);
    expect(wreck.at.y).toBeLessThan(3);
    person.stop();
    wreck.destroy();
  });
});
