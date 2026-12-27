// A race with the crash physics attached and nothing drawn: just enough of a
// view to see where everything would have been.

import * as THREE from 'three';
import { makeRng } from '../../../src/sim/mathx';
import { World } from '../../../src/sim/world';
import { buildGround } from '../../../src/render/ground';
import type { BikeRig } from '../../../src/render/bikemesh';
import type { CarRig } from '../../../src/render/carmesh';
import { J, poseRiding, restSkeleton, type RiderRig } from '../../../src/render/rider';
import type { Pedestrian } from '../../../src/sim/pedestrians';
import { Crashes } from '../../../src/render/physics/crashes';
import { poseStance, STANDING } from '../../../src/render/physics/figure';
import { SEAT } from '../../../src/render/fit';
import { pitchAt } from '../../../src/render/physics/place';
import { builtAlong } from './built';
import { startJolt } from './jolt';

export const DT = 1 / 60;

export function fakeBike(): BikeRig {
  const root = new THREE.Group();
  const chassis = new THREE.Group();
  root.add(chassis);
  return {
    root, chassis,
    steering: new THREE.Group(), frontWheel: new THREE.Group(), rearWheel: new THREE.Group(),
    setDive() {}, contactShadows: [], brakeLight: new THREE.MeshStandardMaterial(),
    headlight: new THREE.Sprite(), lightBar: null, exhausts: [],
    lamps: { head: new THREE.Vector3(0, 0.84, -0.86), tail: new THREE.Vector3(0, 0.92, 0.88) },
    seatOffset: SEAT.clone(), dispose() {},
  };
}

export function fakeRider(): RiderRig {
  return {
    root: new THREE.Group(), skeleton: restSkeleton(), apply() {}, setClubVisible() {}, dispose() {},
  };
}

/** What scatters the sparks and spins the wreckage is luck. Here it is the same luck every time. */
const luck = Math.random;

export class Stage {
  readonly scene = new THREE.Scene();
  readonly bikes = new Map<number, BikeRig>();
  readonly riders = new Map<number, RiderRig>();
  readonly cars = new Map<number, CarRig>();
  readonly people = new Map<number, RiderRig>();
  world!: World;

  private constructor(readonly crashes: Crashes) {}

  static async open(): Promise<Stage> {
    return new Stage(new Crashes(await startJolt(), { sparks() {}, dust() {}, smoke() {} }));
  }

  /** A race of our own, or somebody else's to look in on. */
  enter(race: number | World): World {
    Math.random = makeRng(7);
    this.crashes.leave();
    for (const rider of this.riders.values()) rider.root.removeFromParent();
    this.bikes.clear();
    this.riders.clear();
    this.cars.clear();
    this.world = race instanceof World ? race : new World({ seed: race, difficulty: 'hard' });
    const ground = buildGround(this.world.track, this.world.biomes, null);
    this.crashes.enter(
      this.world, ground, { scenery: [], features: builtAlong(this.world.track, ground), streets: null },
      { bikes: this.bikes, riders: this.riders, cars: this.cars, people: this.people },
    );
    // The crowd as figures with joints, which is all that is asked of them.
    this.people.clear();
    for (const ped of this.world.pedestrians) {
      const rig = fakeRider();
      this.people.set(ped.id, rig);
      this.standing(rig, ped);
    }
    return this.world;
  }

  /** Set by the one test that breaks it on purpose. */
  mayBreak = false;

  /** One frame, in the order the view does it. */
  frame(dt = DT): void {
    const { world, crashes } = this;
    crashes.update(dt);
    // The game would carry on regardless. That is no reason for a test to.
    if (!this.mayBreak && (crashes as unknown as { upsets: number }).upsets) throw new Error('something went wrong in there');
    for (const r of world.field) {
      let bike = this.bikes.get(r.id);
      let rider = this.riders.get(r.id);
      if (!bike || !rider) {
        bike = fakeBike();
        rider = fakeRider();
        this.bikes.set(r.id, bike);
        this.riders.set(r.id, rider);
        this.scene.add(bike.root);
        bike.chassis.add(rider.root);
      }
      const slip = crashes.slip(r);
      const p = world.track.toWorld(r.s + slip.s, r.lateral + slip.lateral);
      bike.root.position.set(p.x, p.y + r.hop, p.z);
      bike.root.rotation.set(0, p.heading, 0);
      if (crashes.show(r, bike, rider, this.scene)) continue;
      bike.chassis.position.set(0, 0, 0);
      bike.chassis.rotation.set(pitchAt(world.track, r.s), 0, 0);
      if (rider.root.parent !== bike.chassis) {
        rider.root.removeFromParent();
        bike.chassis.add(rider.root);
      }
      rider.root.position.copy(bike.seatOffset);
      rider.root.rotation.set(0, 0, 0);
      poseRiding(rider.skeleton, { tuck: 0, lean: 0, brake: 0, swingDir: 0, swing: 0 });
    }
  }

  private standing(rig: RiderRig, ped: Pedestrian): void {
    const p = this.world.track.toWorld(ped.s, ped.lateral);
    rig.root.position.set(p.x, p.y, p.z);
    rig.root.rotation.set(0, 0, 0);
    poseStance(rig.skeleton, STANDING);
  }

  /** Draw the crowd, as the view would: those near enough to be stepped. */
  drawPeople(): void {
    for (const ped of this.world.pedestrians) {
      if (Math.abs(ped.s - this.world.localRacer.s) > 260) continue;
      if (!this.crashes.showPerson(ped.id)) this.standing(this.people.get(ped.id)!, ped);
    }
  }

  /** Where a rider's hips are, as drawn. */
  hips(id: number, out = new THREE.Vector3()): THREE.Vector3 {
    const rider = this.riders.get(id)!;
    rider.root.updateWorldMatrix(true, false);
    return out.copy(rider.skeleton[J.pelvis]).applyMatrix4(rider.root.matrixWorld);
  }

  close(): void {
    Math.random = luck;
    this.crashes.dispose();
  }
}
