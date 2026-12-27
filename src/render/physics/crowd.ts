// People on foot who have been ridden into.
//
// The simulation sends them flying, leaves them lying there and stands them up
// again; this is the falling. It works on any figure that can say where its
// joints are and be told where to put them, and leaves alone any that cannot.

import type Jolt from 'jolt-physics/wasm';
import * as THREE from 'three';
import { clamp, damp } from '../../sim/mathx';
import type { Pedestrian } from '../../sim/pedestrians';
import type { PedestrianRig } from '../scenery';
import { J, makeSkeleton, type Skeleton } from '../rider';
import { STEP, type PhysicsWorld } from './engine';
import {
  blendPose, ease, frameOf, KNEELING, mixStance, poseStance, running, STANDING, strideLength,
} from './figure';
import { measure, Person, type Build } from './person';
import { locate, type Lie, type Spot } from './place';
import { lean } from './steer';

// ---------------------------------------------------------------- adapters

/** All that is needed of somebody to let them fall over. */
export interface Figure {
  /** Joint positions in the world, as they are drawn now. */
  read(out: Skeleton): void;
  /** Draw them like this instead. */
  write(pose: Skeleton): void;
  /** Hand the limbs back, straight, to whatever was moving them before. */
  release(): void;
}

/** Where a rig made of boxes hangs its limbs. Matches createPedestrianMesh. */
const BOX = { hips: 0.82, chest: 1.2, neck: 1.36, head: 1.46, elbow: -0.28, wrist: -0.24, knee: -0.42, ankle: -0.36 };

const DOWN = new THREE.Vector3(0, -1, 0);
const a = new THREE.Vector3();
const b = new THREE.Vector3();
const x = new THREE.Vector3();
const y = new THREE.Vector3();
const z = new THREE.Vector3();
const m = new THREE.Matrix4();
const q = new THREE.Quaternion();
const inner = new THREE.Quaternion();

/** The plain crowd: a body with each limb hung off it, and each shin off that. */
function boxFigure(rig: PedestrianRig): Figure {
  const limbs = [
    [rig.legL, rig.shinL, J.hipL, J.kneeL, J.footL, BOX.knee, BOX.ankle],
    [rig.legR, rig.shinR, J.hipR, J.kneeR, J.footR, BOX.knee, BOX.ankle],
    [rig.armL, rig.forearmL, J.shoulderL, J.elbowL, J.handL, BOX.elbow, BOX.wrist],
    [rig.armR, rig.forearmR, J.shoulderR, J.elbowR, J.handR, BOX.elbow, BOX.wrist],
  ] as const;
  return {
    read(out) {
      rig.root.updateWorldMatrix(true, true);
      const on = rig.body.matrixWorld;
      out[J.pelvis].set(0, BOX.hips, 0).applyMatrix4(on);
      out[J.chest].set(0, BOX.chest, 0).applyMatrix4(on);
      out[J.neck].set(0, BOX.neck, 0).applyMatrix4(on);
      out[J.head].set(0, BOX.head, 0).applyMatrix4(on);
      for (const [upper, lower, root, mid, tip, , end] of limbs) {
        out[root].setFromMatrixPosition(upper.matrixWorld);
        out[mid].setFromMatrixPosition(lower.matrixWorld);
        out[tip].set(0, end, 0).applyMatrix4(lower.matrixWorld);
      }
    },
    write(pose) {
      y.subVectors(pose[J.chest], pose[J.pelvis]).normalize();
      x.subVectors(pose[J.shoulderR], pose[J.shoulderL]);
      x.addScaledVector(y, -x.dot(y)).normalize();
      q.setFromRotationMatrix(m.makeBasis(x, y, z.crossVectors(x, y)));
      rig.root.position.copy(pose[J.pelvis]);
      rig.root.rotation.set(0, 0, 0);
      rig.body.quaternion.copy(q);
      rig.body.position.set(0, -BOX.hips, 0).applyQuaternion(q);
      q.conjugate();
      for (const [upper, lower, root, mid, tip] of limbs) {
        a.subVectors(pose[mid], pose[root]).applyQuaternion(q).normalize();
        upper.quaternion.setFromUnitVectors(DOWN, a);
        b.subVectors(pose[tip], pose[mid]).applyQuaternion(q)
          .applyQuaternion(inner.copy(upper.quaternion).conjugate()).normalize();
        lower.quaternion.setFromUnitVectors(DOWN, b);
      }
    },
    release() {
      rig.body.position.set(0, 0, 0);
      rig.body.rotation.set(0, 0, 0);
      for (const [upper, lower] of limbs) {
        upper.rotation.set(0, 0, 0);
        lower.rotation.set(0, 0, 0);
      }
    },
  };
}

/** Anything built like a rider: joints to write, and a way to say "now". */
interface Jointed { root: THREE.Object3D; skeleton: Skeleton; apply(): void }

function jointedFigure(rig: Jointed): Figure {
  return {
    read(out) {
      rig.root.updateWorldMatrix(true, false);
      for (let i = 0; i < out.length; i++) out[i].copy(rig.skeleton[i]).applyMatrix4(rig.root.matrixWorld);
    },
    write(pose) {
      rig.root.position.copy(pose[J.pelvis]);
      rig.root.rotation.set(0, 0, 0);
      for (let i = 0; i < pose.length; i++) rig.skeleton[i].subVectors(pose[i], rig.root.position);
      rig.apply();
    },
    release() {},
  };
}

/** A way of throwing this one about, or null if there is not one. */
export function figureOf(rig: object): Figure | null {
  const r = rig as Partial<Jointed & PedestrianRig & Figure>;
  if (r.read && r.write && r.release) return r as Figure;
  if (r.root && Array.isArray(r.skeleton) && typeof r.apply === 'function') return jointedFigure(r as Jointed);
  if (r.root && r.body && r.legL && r.shinL && r.armL && r.forearmL && r.legR && r.armR) {
    return boxFigure(r as PedestrianRig);
  }
  return null;
}

/**
 * Somebody of ordinary build, standing with their arms by their sides. Off the
 * people in the street, who are a hand shorter than anybody in racing boots.
 */
function ordinary(): Skeleton {
  const s = makeSkeleton();
  s[J.pelvis].set(0, 0.895, 0);
  s[J.chest].set(0, 1.32, 0.02);
  s[J.neck].set(0, 1.51, 0.012);
  s[J.head].set(0, 1.67, -0.01);
  for (const [side, shoulder, elbow, hand, hip, knee, foot] of [
    [-1, J.shoulderL, J.elbowL, J.handL, J.hipL, J.kneeL, J.footL],
    [1, J.shoulderR, J.elbowR, J.handR, J.hipR, J.kneeR, J.footR],
  ] as const) {
    s[shoulder].set(side * 0.2, 1.425, 0.025);
    s[elbow].set(side * 0.2, 1.14, 0.025);
    s[hand].set(side * 0.2, 0.87, 0.025);
    s[hip].set(side * 0.09, 0.895, 0);
    s[knee].set(side * 0.1, 0.497, 0);
    s[foot].set(side * 0.11, 0.102, 0);
  }
  return s;
}

export const ordinaryBuild = (): Build => measure(ordinary());
const WALKER = frameOf(ordinary(), 0.92);

// --------------------------------------------------------------- the fallen

export interface Blow {
  /** How fast the bike was going, and which way it went by. */
  speed: number;
  side: number;
}

const RISE_TIME = 1.3;
/** How fast somebody shaken up walks back to where they were. */
const DAZED = 1.5;
/** How high to step to get over a guardrail. */
const OVER_RAIL = 0.9;
const MOST_FALLEN = 4;
const FAR = 95;

const spot: Spot = { s: 0, lateral: 0 };
const v = new THREE.Vector3();
const w = new THREE.Vector3();
const accel = new THREE.Vector3();
const target = makeSkeleton();
const shifted = makeSkeleton();
const UP = new THREE.Vector3(0, 1, 0);

type Stage = 'falling' | 'rising' | 'walking';

class Fallen {
  stage: Stage = 'falling';
  readonly pose = makeSkeleton();
  private readonly from = makeSkeleton();
  private readonly feet = new THREE.Vector3();
  private readonly fromFeet = new THREE.Vector3();
  private t = 0;
  /** Seconds left of getting over a barrier, and how far up it they are. */
  private over = 0;
  private climb = 0;
  private yaw = 0;
  private stride = 0;

  constructor(readonly ped: Pedestrian, readonly figure: Figure, readonly person: Person) {}

  private home(lie: Lie, out: THREE.Vector3): THREE.Vector3 {
    const p = lie.track.toWorld(this.ped.s, this.ped.lateral);
    return out.set(p.x, p.y, p.z);
  }

  guide(lie: Lie): void {
    if (this.stage !== 'falling' || !this.person.active) return;
    // Toward where the simulation has them land. A nudge, not a tow.
    this.person.centre(v);
    this.home(lie, w).sub(v).setY(0);
    if (this.person.age < 0.15 || w.length() < 1.5) return;
    lean(w, this.person.velocity(v), 1, { brake: 10, push: 4, side: 5 }, accel);
    this.person.steer(accel.x * STEP, 0, accel.z * STEP);
  }

  settle(lie: Lie): void {
    if (!this.person.active) return;
    this.person.settle();
    this.person.centre(v);
    const floor = lie.floor(v, this.ped.s);
    if (v.y < floor - 0.25) this.person.raise(floor + 0.35 - v.y);
  }

  /** Move on by a frame. True once they are the simulation's again. */
  advance(lie: Lie, dt: number): boolean {
    const { ped } = this;
    const flat = ped.state === 'flying' || ped.state === 'down';
    if (this.stage === 'falling') {
      this.person.write(this.pose);
      // Up in time to be standing when the simulation has them standing.
      if (flat && ped.timer > RISE_TIME) return false;
      this.stage = 'rising';
      for (let i = 0; i < this.pose.length; i++) this.from[i].copy(this.pose[i]);
      this.feet.copy(this.pose[J.pelvis]);
      this.fromFeet.copy(this.feet);
      this.home(lie, w);
      this.yaw = Math.atan2(-(w.x - this.feet.x), -(w.z - this.feet.z));
      this.person.stop();
    }
    this.feet.y -= this.climb;
    this.feet.y = lie.floor(this.feet, ped.s) + this.climb;
    if (this.stage === 'rising') {
      this.t = Math.min(1, this.t + dt / RISE_TIME);
      poseStance(target, mixStance(KNEELING, STANDING, ease((this.t - 0.4) / 0.6)), WALKER);
      this.toWorld(target);
      v.subVectors(this.feet, this.fromFeet);
      for (let i = 0; i < shifted.length; i++) shifted[i].copy(this.from[i]).add(v);
      blendPose(this.pose, shifted, target, ease(this.t / 0.55));
      if (this.t >= 1) this.stage = 'walking';
      return false;
    }
    // On their feet, and a few steps from where they are supposed to be.
    this.home(lie, w).sub(this.feet).setY(0);
    const far = w.length();
    const pace = clamp(far * 1.4, 0.5, DAZED);
    const go = Math.min(far, pace * dt);
    if (far > 1e-3) {
      w.divideScalar(far);
      // Over the barrier, not through it, one leg at a time.
      const low = far > 0.3 ? lie.inFront(v.copy(this.feet).setY(this.feet.y - this.climb), 0.4, w, 0.45) : null;
      this.over = low && low.ny < 0.6 ? 0.75 : Math.max(0, this.over - dt);
      this.feet.addScaledVector(w, go);
      this.yaw = Math.atan2(-w.x, -w.z);
    }
    this.climb = damp(this.climb, this.over > 0 ? OVER_RAIL : 0, 7, dt);
    this.stride += go / strideLength(pace);
    poseStance(this.pose, running(this.stride, pace), WALKER);
    this.toWorld(this.pose);
    return !flat && far < 0.12;
  }

  private toWorld(out: Skeleton): void {
    q.setFromAxisAngle(UP, this.yaw);
    for (const p of out) p.applyQuaternion(q).add(this.feet);
  }
}

/** Whoever draws the people on foot, asked for one of them. */
export interface People { get(id: number): object | null | undefined }

export class Crowd {
  private readonly people: Person[] = [];
  private readonly fallen = new Map<number, Fallen>();
  private readonly blows = new Map<number, Blow>();
  private readonly was = new Map<number, Pedestrian['state']>();

  constructor(world: PhysicsWorld, filter: Jolt.GroupFilterTable, firstGroup: number) {
    const build = ordinaryBuild();
    for (let i = 0; i < MOST_FALLEN; i++) {
      this.people.push(new Person(
        world, build, { surface: 'body', listen: false, owner: null }, filter, firstGroup + i,
      ));
    }
  }

  get busy(): boolean {
    return this.fallen.size > 0;
  }

  get size(): number {
    return this.fallen.size;
  }

  struck(ped: number, blow: Blow): void {
    this.blows.set(ped, blow);
  }

  /** Once a frame: who has just been sent flying? */
  watch(
    crowd: readonly Pedestrian[], rigs: People, lie: Lie, focus: number,
    ground: (s: number) => void,
  ): void {
    for (const ped of crowd) {
      const before = this.was.get(ped.id);
      this.was.set(ped.id, ped.state);
      if (ped.state !== 'flying' || before === undefined || before === 'flying' || before === 'down') continue;
      if (Math.abs(ped.s - focus) > FAR || this.fallen.has(ped.id)) continue;
      const rig = rigs.get(ped.id);
      const figure = rig ? figureOf(rig) : null;
      const person = this.people.find((p) => !p.active && ![...this.fallen.values()].some((f) => f.person === p));
      if (!figure || !person) continue;
      ground(ped.s);
      const f = new Fallen(ped, figure, person);
      figure.read(f.pose);
      this.throwDown(f, lie);
      this.fallen.set(ped.id, f);
    }
    this.blows.clear();
  }

  private throwDown(f: Fallen, lie: Lie): void {
    const { ped } = f;
    const h = lie.track.headingAt(ped.s);
    const blow = this.blows.get(ped.id);
    // On a guest's screen nothing but the position arrives, so what threw them
    // has to be guessed at.
    const speed = blow?.speed ?? 30;
    const along = ped.velAlong || speed * 0.35 + 4;
    const side = ped.velLateral || (blow?.side ?? 1) * 3;
    v.set(-Math.sin(h), 0, -Math.cos(h)).multiplyScalar(along * 1.1);
    w.set(Math.cos(h), 0, -Math.sin(h));
    v.addScaledVector(w, side).setY(2.6 + clamp(speed / 14, 0, 4.5));
    // Legs taken from under them: the feet go with the bike, the head does not.
    const over = clamp(speed / 7, 2, 9);
    w.multiplyScalar(over).setY((side > 0 ? -1 : 1) * clamp(speed / 10, 0.5, 5));
    f.person.launch(f.pose, v, w);
    f.person.comeFree();
  }

  guide(lie: Lie): void {
    for (const f of this.fallen.values()) f.guide(lie);
  }

  settle(lie: Lie): void {
    for (const f of this.fallen.values()) f.settle(lie);
  }

  advance(lie: Lie, dt: number, focus: number): void {
    for (const [id, f] of this.fallen) {
      const done = f.advance(lie, dt) || Math.abs(f.ped.s - focus) > FAR * 1.6;
      if (!done) continue;
      f.person.stop();
      f.figure.release();
      this.fallen.delete(id);
    }
  }

  /** Draw everybody who is ours to draw. */
  showAll(): void {
    for (const f of this.fallen.values()) f.figure.write(f.pose);
  }

  /** Draw this one, if they are ours. */
  show(id: number): boolean {
    const f = this.fallen.get(id);
    if (!f) return false;
    f.figure.write(f.pose);
    return true;
  }

  clear(): void {
    for (const f of this.fallen.values()) f.person.stop();
    this.fallen.clear();
    this.blows.clear();
    this.was.clear();
  }

  dispose(): void {
    this.clear();
    for (const p of this.people) p.destroy();
  }
}
