import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { World } from '../../../src/sim/world';
import { buildGround } from '../../../src/render/ground';
import { LAYER, type PhysicsWorld } from '../../../src/render/physics/engine';
import { Lie, locate } from '../../../src/render/physics/place';
import { chunkOf, chunkStart, Surroundings, wanted } from '../../../src/render/physics/surroundings';
import { makeWorld } from './jolt';

describe('which stretch of the world is solid', () => {
  it('covers the road ahead further than the road behind', () => {
    const got = wanted(1000, [], 200);
    expect(got).toContain(chunkOf(1000));
    expect(got).toContain(chunkOf(1140));
    expect(got).toContain(chunkOf(960));
    expect(got).not.toContain(chunkOf(880));
    expect(got.length).toBeLessThanOrEqual(5);
  });

  it('builds under whoever is crashing first', () => {
    expect(wanted(1000, [1700], 200)[0]).toBe(chunkOf(1700 - 45));
  });

  it('stops at both ends of the course', () => {
    expect(Math.min(...wanted(-20, [], 9))).toBe(0);
    expect(Math.max(...wanted(560, [], 9))).toBeLessThanOrEqual(9);
  });
});

describe('finding the road from a point in the world', () => {
  it('undoes toWorld, bends and all', () => {
    const { track } = new World({ seed: 31 });
    for (let s = 20; s < track.length - 40; s += 211) {
      for (const lateral of [-60, -13.5, 0, 4.5, 30]) {
        const p = track.toWorld(s, lateral);
        const got = locate(track, p.x, p.z, s + 25);
        expect(Math.abs(got.s - s), `s ${s} lateral ${lateral}`).toBeLessThan(0.25);
        expect(Math.abs(got.lateral - lateral), `s ${s} lateral ${lateral}`).toBeLessThan(0.1);
      }
    }
  });
});

describe('the solid world', () => {
  let physics: PhysicsWorld;
  const race = new World({ seed: 31 });
  const lie = new Lie(race.track, race.biomes, buildGround(race.track, race.biomes, null));
  beforeAll(async () => { physics = await makeWorld(); });
  afterAll(() => physics.dispose());

  const build = (): Surroundings => new Surroundings(physics, lie, race.obstacles, []);

  /** Drop a small heavy ball and see what height it stops at. */
  function rest(s: number, lateral: number): number {
    const ball = physics.solid({
      shape: physics.capsule(0, 0.1), layer: LAYER.prop, motion: 'loose', mass: 20,
      friction: 5, angularDamping: 20, linearDamping: 2,
      tag: { surface: 'metal', listen: false, owner: null },
    });
    const p = race.track.toWorld(s, lateral);
    const at = new THREE.Vector3(p.x, lie.floorAt(s, lateral) + 0.3, p.z);
    const turn = new THREE.Quaternion();
    ball.place(at, turn);
    for (let i = 0; i < 40; i++) physics.step();
    ball.read(at, turn);
    ball.destroy();
    const where = locate(race.track, at.x, at.z, s);
    return at.y - 0.1 - lie.floorAt(where.s, where.lateral);
  }

  it('is where it is drawn, on the road and off it', () => {
    const around = build();
    let checked = 0;
    for (const s of [40, 700, 1500, 2600, 3900, 5200, 6400]) {
      around.ensure(s);
      for (const lateral of [-40, -28, -12, -4, 2.25, 8, 15.5, 32, 48]) {
        // Boulders and trunks are allowed to be in the way; water is not dry land.
        if (race.obstacles.some((o) => Math.abs(o.s - s) < 3 && Math.abs(o.lateral - lateral) < 3)) continue;
        expect(Math.abs(rest(s, lateral)), `s ${s} lateral ${lateral}`).toBeLessThan(0.12);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(45);
    around.dispose();
  });

  it('stops a motorcycle at the guardrail', () => {
    const around = build();
    around.ensure(150);
    const bike = physics.solid({
      shape: physics.box(0.3, 0.4, 0.8), layer: LAYER.wreck, motion: 'loose', mass: 185, swept: true,
      tag: { surface: 'metal', listen: true, owner: null },
    });
    for (const side of [-1, 1]) {
      const p = race.track.toWorld(150, side * 9);
      const right = new THREE.Vector3(Math.cos(p.heading), 0, -Math.sin(p.heading));
      bike.place(new THREE.Vector3(p.x, p.y + 0.5, p.z), new THREE.Quaternion());
      bike.move(right.multiplyScalar(side * 30), new THREE.Vector3());
      const at = new THREE.Vector3();
      let furthest = 0;
      for (let i = 0; i < 60; i++) {
        physics.step();
        bike.read(at, new THREE.Quaternion());
        furthest = Math.max(furthest, Math.abs(locate(race.track, at.x, at.z, 150).lateral));
      }
      expect(furthest).toBeLessThan(lie.railAt(150) + 0.1);
      expect(furthest).toBeGreaterThan(lie.railAt(150) - 1.5);
    }
    bike.destroy();
    around.dispose();
  });

  it('builds a little each frame, and gives it all back', () => {
    const bodies = physics.bodyCount;
    let slowest = 0;
    const lap = (): number => {
      const around = build();
      for (let s = 0; s < 7000; s += 1.2) {
        const t = performance.now();
        around.follow(s, []);
        slowest = Math.max(slowest, performance.now() - t);
        expect(around.size).toBeLessThanOrEqual(6);
        // Jolt tidies up after removed bodies when it steps, as it will be.
        if (s % 60 < 1.2) physics.step();
      }
      around.dispose();
      for (let i = 0; i < 5; i++) physics.step();
      return physics.memoryUsed;
    };
    const first = lap();
    lap();
    lap();
    expect(Math.abs(lap() - first)).toBeLessThan(5_000);
    expect(physics.bodyCount).toBe(bodies);
    expect(slowest).toBeLessThan(25);
  });

  it('has the ground ready before the rider gets there', () => {
    const around = build();
    for (let s = 1000; s < 3000; s += 74 / 60) {
      around.follow(s, []);
      if (s > 1200) expect(around.ready(s + 60), `${s}`).toBe(true);
    }
    around.dispose();
  });

  it('knows where a chunk starts', () => {
    expect(chunkOf(chunkStart(7))).toBe(7);
    expect(chunkOf(chunkStart(7) - 0.01)).toBe(6);
  });
});
