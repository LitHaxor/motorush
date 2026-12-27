// Things that are not a rider coming off: a punch taken, somebody run over, a
// roadworks ridden through.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { TRACK } from '../../../src/sim/config';
import { World } from '../../../src/sim/world';
import type { RacerInput } from '../../../src/sim/types';
import { BONES, BONE_LENGTHS, J, makeSkeleton, poseRiding } from '../../../src/render/rider';
import { figureOf, ordinaryBuild } from '../../../src/render/physics/crowd';
import { poseStance, reach, running, STANDING, strideLength } from '../../../src/render/physics/figure';
import { Flinch } from '../../../src/render/physics/flinch';
import { placeProps, propsBetween, PROP_SPECS } from '../../../src/render/physics/props';
import { DT, fakeRider, Stage } from './stage';

const input = (over: Partial<RacerInput> = {}): RacerInput =>
  ({ throttle: 1, brake: 0, steer: 0, attackLeft: false, attackRight: false, nitrous: false, ...over });
const SITTING = { tuck: 0.3, lean: 0, brake: 0, swingDir: 0, swing: 0 };

describe('taking a punch', () => {
  it('throws the body the way it was hit, and lets it back', () => {
    for (const dir of [-1, 1]) {
      const f = new Flinch();
      f.hit(dir, 'fist');
      let most = 0;
      const upright = poseRiding(makeSkeleton(), SITTING);
      for (let i = 0; i < 240; i++) {
        f.step(DT);
        const pose = poseRiding(makeSkeleton(), SITTING);
        f.apply(pose);
        const over = (pose[J.head].x - upright[J.head].x) * dir;
        most = Math.max(most, over);
        if (i < 6) expect(over, `step ${i}`).toBeGreaterThan(0);
      }
      expect(most).toBeGreaterThan(0.08);
      expect(most).toBeLessThan(0.5);
      // Still on the bike, and sitting as they were.
      expect(f.active).toBe(false);
    }
  });

  it('hurts more from a club', () => {
    const reachOf = (weapon: 'fist' | 'club'): number => {
      const f = new Flinch();
      f.hit(1, weapon);
      let most = 0;
      for (let i = 0; i < 60; i++) {
        f.step(DT);
        most = Math.max(most, f.sway);
      }
      return most;
    };
    expect(reachOf('club')).toBeGreaterThan(reachOf('fist') * 1.4);
  });

  it('keeps the arms the length they are, and the hands on the bars if they reach', () => {
    const f = new Flinch();
    const upper = BONE_LENGTHS[BONES.findIndex(([a, b]) => a === 'shoulderL' && b === 'elbowL')];
    f.hit(1, 'club');
    for (let i = 0; i < 60; i++) {
      f.step(1 / 20);
      const pose = poseRiding(makeSkeleton(), SITTING);
      f.apply(pose);
      expect(pose[J.shoulderL].distanceTo(pose[J.elbowL])).toBeLessThan(upper + 0.05);
      for (const p of pose) expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
    }
  });
});

describe('on foot', () => {
  it('bends knees and elbows without stretching them', () => {
    const mid = new THREE.Vector3();
    const end = new THREE.Vector3();
    const from = new THREE.Vector3(0, 1, 0);
    for (const to of [[0, 0.1, 0], [0.2, 0.5, -0.4], [0, 0.99, 0], [3, 3, 3]]) {
      reach(from, new THREE.Vector3(...to as [number, number, number]), 0.43, 0.42, new THREE.Vector3(0, 0, -1), mid, end);
      expect(from.distanceTo(mid)).toBeCloseTo(0.43, 3);
      expect(mid.distanceTo(end)).toBeCloseTo(0.42, 3);
    }
  });

  it('does not skate: a planted foot stays where it was put', () => {
    for (const speed of [1.5, 3.5, 6.5]) {
      let phase = 0.05;
      let slid = 0;
      let planted = 0;
      let last: { z: number; y: number } | null = null;
      let at = 0;
      for (let i = 0; i < 120; i++) {
        const pose = poseStance(makeSkeleton(), running(phase, speed));
        const foot = { z: at + pose[J.footL].z, y: pose[J.footL].y };
        if (last && foot.y < 0.12 && last.y < 0.12) {
          slid += Math.abs(foot.z - last.z);
          planted += speed * DT;
        }
        last = foot;
        phase += (speed * DT) / strideLength(speed);
        at -= speed * DT;
      }
      // Some slip is only what a foot does. Most of a stride would be skating.
      expect(slid / planted, `${speed} m/s`).toBeLessThan(0.45);
    }
  });
});

describe('the clutter beside the road', () => {
  const world = new World({ seed: 31 });
  const props = placeProps(world.track, world.biomes, 31, world.raceDistance);

  it('is the same for everybody with the same seed', () => {
    const again = new World({ seed: 31 });
    expect(placeProps(again.track, again.biomes, 31, again.raceDistance)).toEqual(props);
    expect(placeProps(world.track, world.biomes, 32, world.raceDistance)).not.toEqual(props);
  });

  it('is off the racing line and inside the barrier', () => {
    for (const seed of [1, 4, 9, 18, 31, 77]) {
      const w = new World({ seed });
      const all = placeProps(w.track, w.biomes, seed, w.raceDistance);
      expect(all.length).toBeGreaterThan(90);
      for (const p of all) {
        const out = Math.abs(p.lateral) - w.track.edgeAt(p.s, Math.sign(p.lateral));
        // Not in the way of anybody coming out of a street or going round a ring,
        // nor on a hard shoulder, which is there to be ridden on.
        expect(w.track.ringAt(p.s), `${p.kind} ${p.s}`).toBeNull();
        expect(w.track.junctionAt(p.s, 20), `${p.kind} ${p.s}`).toBeNull();
        expect(w.track.expresswayAt(p.s), `${p.kind} ${p.s}`).toBe(0);
        expect(out, `${p.kind} ${p.s}`).toBeGreaterThan(0.9);
        expect(out + Math.min(...PROP_SPECS[p.kind].half), `${p.kind} ${p.s}`).toBeLessThan(TRACK.shoulder);
        expect(p.s).toBeGreaterThan(80);
        expect(p.s).toBeLessThan(w.raceDistance);
      }
    }
  });

  it('can be found by where it is', () => {
    const [a, b] = propsBetween(props, 1000, 1400);
    expect(props.slice(a, b)).toEqual(props.filter((p) => p.s >= 1000 && p.s < 1400));
  });
});

describe('with the physics running', () => {
  let stage: Stage;
  beforeAll(async () => { stage = await Stage.open(); });
  afterAll(() => stage.close());

  it('scatters what a rider ploughs through, and does not slow them down', () => {
    const world = stage.enter(31);
    while (world.state === 'countdown') world.step(DT, input({ throttle: 0 }));
    const me = world.localRacer;
    for (const r of world.racers) if (r !== me) r.s = -400 - r.id * 20;
    world.traffic.cars.length = 0;
    const props = placeProps(world.track, world.biomes, 31, world.raceDistance);
    const bales = props.find((p) => p.kind === 'bale' && p.up === 0 && p.s > 400)!;
    Object.assign(me, { s: bales.s - 40, lateral: bales.lateral, speed: 30, state: 'ride' });
    const twin = new World({ seed: 31 });
    let speed = 0;
    for (let i = 0; i < 150; i++) {
      me.lateral = bales.lateral;
      world.step(DT, input());
      stage.frame();
      if (me.s > bales.s + 1 && !speed) speed = me.speed;
    }
    expect(stage.crashes.tally.disturbed).toBeGreaterThan(1);
    expect(me.state).toBe('ride');
    expect(speed).toBeGreaterThan(20);
    // Not a thing the simulation knows or has been told about.
    expect(twin.obstacles).toEqual(world.obstacles);
  });

  it('makes firewood of a crate, more than once', () => {
    const world = stage.enter(4);
    while (world.state === 'countdown') world.step(DT, input({ throttle: 0 }));
    const me = world.localRacer;
    for (const r of world.racers) if (r !== me) r.s = -400 - r.id * 20;
    world.traffic.cars.length = 0;
    const crates = placeProps(world.track, world.biomes, 4, world.raceDistance).filter((p) => p.kind === 'crate' && p.up === 0);
    let most = 0;
    for (const crate of [crates[0]!, crates.at(-1)!]) {
      Object.assign(me, { s: crate.s - 22, lateral: crate.lateral, speed: 38, state: 'ride' });
      for (let i = 0; i < 70; i++) {
        me.lateral = crate.lateral;
        world.step(DT, input({ throttle: 0.5 }));
        stage.frame();
        most = Math.max(most, stage.crashes.tally.bits);
      }
    }
    expect(most).toBeGreaterThan(8);
  });

  it('knocks somebody down, and puts them back on their feet where they belong', () => {
    const world = stage.enter(31);
    while (world.state === 'countdown') world.step(DT, input({ throttle: 0 }));
    stage.frame();
    const me = world.localRacer;
    for (const r of world.racers) if (r !== me) r.s = -400 - r.id * 20;
    const ped = world.pedestrians.find((p) => p.kind === 'spectator')!;
    Object.assign(me, { s: ped.s - 3, lateral: ped.lateral, speed: 30, state: 'ride' });
    const rig = stage.people.get(ped.id)!;
    const hips = (): THREE.Vector3 => rig.skeleton[J.pelvis].clone().add(rig.root.position);
    let fell = 0;
    let before: THREE.Vector3 | null = null;
    let jump = 0;
    let lowest = 9;
    for (let i = 0; i < 60 * 14; i++) {
      // Park just up the road, so that they stay in view.
      if (i > 20) Object.assign(me, { s: ped.s + 25, lateral: 2.25, speed: 0 });
      for (const e of world.step(DT, input({ throttle: 0 }))) stage.crashes.handle(e);
      stage.frame();
      stage.drawPeople();
      if (stage.crashes.tally.fallen) fell++;
      const now = hips();
      if (before) jump = Math.max(jump, now.distanceTo(before) / DT);
      before = now;
      lowest = Math.min(lowest, now.y - world.track.sampleAt(ped.s).y);
    }
    expect(fell).toBeGreaterThan(200);
    expect(stage.crashes.tally.fallen).toBe(0);
    expect(lowest).toBeLessThan(0.45);
    expect(ped.state).not.toBe('down');
    // Thrown at the speed of a motorcycle, never faster: no jump at either end.
    expect(jump).toBeLessThan(45);
  });
});

describe('throwing whatever the crowd is made of', () => {
  it('reads and writes a figure with joints', () => {
    const rig = fakeRider();
    rig.root.position.set(5, 1, -7);
    poseStance(rig.skeleton, STANDING);
    const figure = figureOf(rig)!;
    const pose = makeSkeleton();
    figure.read(pose);
    expect(pose[J.pelvis].y).toBeCloseTo(1 + STANDING.hips[1], 5);
    figure.write(pose);
    const again = makeSkeleton();
    figure.read(again);
    again.forEach((p, i) => expect(p.distanceTo(pose[i])).toBeLessThan(1e-6));
  });

  it('leaves alone a rig it does not understand', () => {
    expect(figureOf({ root: new THREE.Group() })).toBeNull();
  });

  it('has them the size of people', () => {
    const { lengths, head } = ordinaryBuild();
    expect(lengths.thigh + lengths.shin).toBeCloseTo(0.79, 2);
    expect(head.y).toBeGreaterThan(0.5);
  });
});
