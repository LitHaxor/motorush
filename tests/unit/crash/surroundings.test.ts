import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { World } from '../../../src/sim/world';
import { buildGround } from '../../../src/render/ground';
import { LAYER, type Layer, type PhysicsWorld } from '../../../src/render/physics/engine';
import { Lie, locate } from '../../../src/render/physics/place';
import { chunkOf, chunkStart, Surroundings, wanted } from '../../../src/render/physics/surroundings';
import { builtAlong } from './built';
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
    for (let s = 20; s < track.length - 40; s += 47) {
      for (const lateral of [-60, -13.5, 0, 4.5, 30]) {
        // Past the middle of a bend there is no saying which bit it is beside.
        if (1 + track.curvatureAt(s) * lateral < 0.35) continue;
        const p = track.toWorld(s, lateral);
        const got = locate(track, p.x, p.z, s + 9);
        expect(Math.abs(got.s - s), `s ${s} lateral ${lateral}`).toBeLessThan(0.25);
        expect(Math.abs(got.lateral - lateral), `s ${s} lateral ${lateral}`).toBeLessThan(0.1);
      }
    }
  });
});

describe('the solid world', () => {
  let physics: PhysicsWorld;
  // One with a corner, a roundabout, a street and a bridge on it.
  const race = ((): World => {
    for (let seed = 1; seed < 200; seed++) {
      const w = new World({ seed });
      const has = new Set(w.track.features.map((f) => f.kind));
      if (has.has('turn') && w.track.rings.length && w.track.junctions.length && w.track.bridges.length) return w;
    }
    throw new Error('nowhere has everything');
  })();
  const { track } = race;
  const ground = buildGround(track, race.biomes, null);
  const built = builtAlong(track, ground);
  let lie: Lie;
  beforeAll(async () => {
    physics = await makeWorld();
    lie = new Lie(track, race.biomes, ground, physics);
  });
  afterAll(() => physics.dispose());

  const build = (): Surroundings => new Surroundings(physics, lie, race.obstacles, [], built);
  const at = new THREE.Vector3();
  const over = (s: number, lateral: number, up = 3): THREE.Vector3 => {
    const p = track.toWorld(s, lateral);
    return at.set(p.x, p.y + up, p.z);
  };
  /** How high the solid world is here, over the middle of the road. */
  const surface = (s: number, lateral: number, from = 5): number | null => {
    const p = over(s, lateral, from);
    const met = physics.ray(p.x, p.y, p.z, 0, -from - 70, 0);
    return met && from - met.distance;
  };
  const find = (kind: string) => {
    const f = track.features.find((x) => x.kind === kind);
    if (!f) throw new Error(`no ${kind} on this course`);
    return f;
  };

  it('is where it is drawn, on the road and off it', () => {
    const around = build();
    let checked = 0;
    for (let s = 40; s < 6900; s += 173) {
      around.ensure(s);
      if (track.ringAt(s) || track.junctionAt(s, 30) || track.bridgeAt(s) > 0) continue;
      for (const lateral of [-32, -24, -8, -4, 2.25, 8, 11.4, 21, 32]) {
        // Boulders and trunks are allowed to be in the way, and so are gantries.
        if (race.obstacles.some((o) => Math.abs(o.s - s) < 3 && Math.abs(o.lateral - lateral) < 3)) continue;
        if (track.expresswayAt(s) > 0) continue;
        // Close in to a bend the land is folded up, and is whatever it is.
        const bend = Math.max(...[-20, 0, 20].map((d) => Math.abs(track.curvatureAt(s + d))));
        if (bend > 0.01 && Math.abs(lateral) > 12) continue;
        // On the step from one paddy to the next, it is the drawn triangle that
        // is stood on, and the sums go straight from corner to corner of it.
        if (Math.abs(lie.heightAt(s + 1.5, lateral) - lie.heightAt(s - 1.5, lateral)) > 0.4) continue;
        const got = surface(s, lateral, 90);
        expect(got, `nothing at s ${s} lateral ${lateral}`).not.toBeNull();
        expect(Math.abs(got! - lie.heightAt(s, lateral)), `s ${s} lateral ${lateral}`).toBeLessThan(0.12);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(150);
    around.dispose();
  });

  // The thing nobody may ever find: a gap to fall down. Everywhere anybody can
  // be thrown, a metre at a time, on every sort of road there is.
  it('has a floor everywhere, joins and all', () => {
    const around = build();
    const holes: string[] = [];
    for (const kind of ['turn', 'roundabout', 'junction', 'bridge']) {
      const f = kind === 'bridge' ? track.bridges[0]!.feature : find(kind);
      const deep = kind === 'bridge' ? 60 : 4;
      for (let s = f.from + 0.37; s < f.to; s += 1) {
        // As it would be, for somebody down here that nobody is anywhere near.
        do around.follow(s, [s]); while (!around.settled);
        const inside = track.ringAt(s) ? 0.9 * track.ringAt(s)!.radius : track.limitAt(s, -1) + 14;
        for (let lateral = -inside; lateral < track.limitAt(s, 1) + 14; lateral += 1) {
          // The very middle of a bend, where every line across the road meets,
          // is one spot a hand's breadth wide.
          if (1 + track.curvatureAt(s) * lateral < 0.08) continue;
          // Straight down a seam a ray can miss both sides of it. A body cannot.
          const got = surface(s, lateral, 30) ?? surface(s + 0.04, lateral + 0.06, 30);
          if (got === null || got < -deep) holes.push(`${kind} s ${s.toFixed(0)} lateral ${lateral.toFixed(1)}: ${got}`);
        }
      }
    }
    expect(holes.slice(0, 20)).toEqual([]);
    around.dispose();
  });

  it('is as high as the island in the middle of a roundabout', () => {
    const f = find('roundabout');
    const ring = track.rings.find((r) => r.feature === f)!;
    const around = build();
    const s = (ring.on + ring.off) / 2;
    around.ensure(s);
    // Up the kerb, and up the mound behind it, short of whatever stands on top.
    expect(surface(s, 0)).toBeCloseTo(0, 1);
    expect(surface(s, -ring.radius * 0.45)!).toBeGreaterThan(0.5);
    expect(lie.floor(over(s, -ring.radius * 0.45, 1.5), s) - ring.y).toBeCloseTo(surface(s, -ring.radius * 0.45)!, 1);
    around.dispose();
  });

  /** Slide a motorcycle sideways off the road and see how far it gets. */
  function furthest(s: number, from: number, side: number): number {
    const bike = physics.solid({
      shape: physics.box(0.3, 0.4, 0.8), layer: LAYER.wreck, motion: 'loose', mass: 185, swept: true,
      tag: { surface: 'metal', listen: true, owner: null },
    });
    const p = track.toWorld(s, from);
    const right = new THREE.Vector3(Math.cos(p.heading), 0, -Math.sin(p.heading));
    bike.place(new THREE.Vector3(p.x, p.y + 0.5, p.z), new THREE.Quaternion());
    bike.move(right.multiplyScalar(side * 30), new THREE.Vector3());
    let far = -Infinity;
    for (let i = 0; i < 60; i++) {
      physics.step();
      bike.read(at, new THREE.Quaternion());
      far = Math.max(far, side * locate(track, at.x, at.z, s).lateral);
    }
    bike.destroy();
    return far;
  }

  it('stops a motorcycle at the guardrail, on a straight and round a bend', () => {
    const around = build();
    const bend = find('turn');
    for (const s of [150, bend.at]) {
      around.ensure(s);
      for (const side of [-1, 1] as const) {
        const far = furthest(s, side * 5, side);
        expect(far, `s ${s} side ${side}`).toBeLessThan(track.limitAt(s, side) + 0.1);
        expect(far, `s ${s} side ${side}`).toBeGreaterThan(track.limitAt(s, side) - 1.5);
      }
    }
    around.dispose();
  });

  it('does not let one go over the top of it, though a rider may', () => {
    const around = build();
    const [street] = track.junctions;
    // On a straight, and across the mouth of a street, where there is no rail.
    const mouth = street!.feature.at;
    for (const [s, side] of [[300, 1], [mouth, street!.feature.cross![0]!]] as const) {
      around.ensure(s);
      const p = track.toWorld(s, side * (track.limitAt(s, side) - 3));
      const out = new THREE.Vector3(Math.cos(p.heading), 0, -Math.sin(p.heading)).multiplyScalar(side * 12).setY(5);
      const past = (layer: Layer, half: number): number => {
        const thing = physics.solid({
          shape: physics.box(half, half, half), layer, motion: 'loose', mass: 90, swept: true,
          tag: { surface: 'metal', listen: false, owner: null },
        });
        thing.place(new THREE.Vector3(p.x, p.y + 1.6, p.z), new THREE.Quaternion());
        thing.move(out, new THREE.Vector3());
        for (let i = 0; i < 40; i++) physics.step();
        thing.read(at, new THREE.Quaternion());
        thing.destroy();
        return side * locate(track, at.x, at.z, s).lateral - track.limitAt(s, side);
      };
      expect(past(LAYER.wreck, 0.3), `bike at ${s}`).toBeLessThan(0);
      expect(past(LAYER.person, 0.15), `rider at ${s}`).toBeGreaterThan(1);
    }
    around.dispose();
  });

  it('lets nobody over the side of a bridge, on the deck or above it', () => {
    const [bridge] = track.bridges;
    const around = build();
    for (const s of [bridge!.from + 6, (bridge!.from + bridge!.to) / 2]) {
      around.ensure(s);
      expect(Math.abs(surface(s, 3)!), 'the deck').toBeLessThan(0.05);
      for (const side of [-1, 1]) {
        const p = track.toWorld(s, side * 7);
        const right = new THREE.Vector3(Math.cos(p.heading), 0, -Math.sin(p.heading));
        for (const [layer, up] of [[LAYER.person, 5], [LAYER.wreck, 3], [LAYER.thrown, 2]] as const) {
          const thing = physics.solid({
            shape: physics.box(0.2, 0.2, 0.2), layer, motion: 'loose', mass: 80, swept: true,
            tag: { surface: 'body', listen: false, owner: null },
          });
          thing.place(new THREE.Vector3(p.x, p.y + 1, p.z), new THREE.Quaternion());
          thing.move(right.clone().multiplyScalar(side * 9).setY(up), new THREE.Vector3());
          for (let i = 0; i < 70; i++) physics.step();
          thing.read(at, new THREE.Quaternion());
          thing.destroy();
          expect(at.y, `layer ${layer} side ${side}`).toBeGreaterThan(p.y - 0.2);
          expect(side * locate(track, at.x, at.z, s).lateral).toBeLessThan(track.limitAt(s, side) + 0.1);
        }
      }
    }
    around.dispose();
  });

  it('stops one at the barrier down an expressway', () => {
    for (let seed = 1; seed < 60; seed++) {
      const other = new World({ seed });
      const fast = other.track.divided.find((d) => d.expressway);
      if (!fast) continue;
      const land = buildGround(other.track, other.biomes, null);
      const around = new Surroundings(
        physics, new Lie(other.track, other.biomes, land, physics), [], [], builtAlong(other.track, land),
      );
      const s = (fast.from + fast.to) / 2;
      around.ensure(s);
      const p = other.track.toWorld(s, 0);
      const met = physics.ray(p.x + Math.cos(p.heading) * 4, p.y + 0.5, p.z - Math.sin(p.heading) * 4,
        -Math.cos(p.heading) * 8, 0, Math.sin(p.heading) * 8);
      expect(met).not.toBeNull();
      expect(met!.distance).toBeGreaterThan(3.5);
      expect(met!.distance).toBeLessThan(4.1);
      around.dispose();
      return;
    }
    throw new Error('no expressway');
  });

  it('builds a little each frame, and gives it all back', () => {
    const bodies = physics.bodyCount;
    const lap = (): number => {
      const around = build();
      for (let s = 0; s < 7000; s += 1.2) {
        around.follow(s, []);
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
  });

  // Nothing is stepped while nobody is down, and stepping is when Jolt gets round
  // to clearing up after what has been taken away. It has to be told to, or an
  // evening of good riding ends with it running out of room.
  it('can go by for hours without anybody crashing', () => {
    const around = build();
    let most = 0;
    for (let lap = 0; lap < 14; lap++) {
      for (let s = 0; s < 6900; s += 12) for (let i = 0; i < 8; i++) around.follow(s, []);
      if (lap === 1) most = physics.memoryUsed;
    }
    expect(physics.memoryUsed).toBeLessThan(most * 1.1);
    around.dispose();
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
