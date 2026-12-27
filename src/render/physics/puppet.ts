// The seventh rider down in a pile-up.
//
// A proper body is eleven pieces that all have to be told about each other, and
// ten of those at once is more than a frame can spare. Past the first few, which
// are the ones anybody is looking at, riders fall with the older body: sixteen
// points on sticks, at about a hundredth of the price. It is thrown, leaned on
// and stood up again exactly like the others, so nothing else need know.

import * as THREE from 'three';
import { Ragdoll } from '../ragdoll';
import { J, type Skeleton } from '../rider';
import { STEP } from './engine';
import type { Person } from './person';

/** What a crash needs of whoever is having it. */
export type Faller = Pick<
  Person,
  'active' | 'age' | 'sane' | 'launch' | 'settle' | 'write' | 'centre' | 'velocity' | 'steer'
  | 'raise' | 'soak' | 'comeFree' | 'setCare' | 'stop'
>;

const step = new THREE.Vector3();

export class Puppet implements Faller {
  active = false;
  age = 0;
  private readonly body = new Ragdoll();

  launch(pose: Skeleton, velocity: THREE.Vector3, spin: THREE.Vector3): void {
    this.body.launch(pose, velocity, spin, STEP);
    this.active = true;
    this.age = 0;
  }

  /** Move on a step. There is no world to do it for them, so they need a floor. */
  settle(floor = 0): void {
    if (!this.active) return;
    this.age += STEP;
    this.body.step(STEP, floor);
  }

  write(out: Skeleton): void {
    this.body.writeInto(out);
  }

  centre(out: THREE.Vector3): THREE.Vector3 {
    return this.body.centre(out);
  }

  velocity(out: THREE.Vector3): THREE.Vector3 {
    return this.body.velocity(out, STEP);
  }

  steer(dx: number, dy: number, dz: number): void {
    this.body.push(step.set(dx, dy, dz).multiplyScalar(STEP));
  }

  raise(by: number): void {
    this.body.lift(by);
  }

  get sane(): boolean {
    const { positions } = this.body;
    return positions.every((p) => Number.isFinite(p.x + p.y + p.z))
      && positions[J.head].distanceTo(positions[J.pelvis]) < 2;
  }

  soak(): boolean {
    return false;
  }

  comeFree(): void {}

  setCare(): void {}

  stop(): void {
    this.body.stop();
    this.active = false;
  }
}
