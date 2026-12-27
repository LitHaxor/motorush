// One crash, from letting go of the bars to being back in the saddle.
//
// Physics has it while they are tumbling. After that they get up from wherever
// they actually stopped, run to wherever the bike actually is, haul it up and
// climb on - at whatever pace gets them there when the simulation says so. At no
// point is anything moved to where it ought to have been.

import * as THREE from 'three';
import { damp } from '../../sim/mathx';
import type { Racer } from '../../sim/types';
import type { BikeRig } from '../bikemesh';
import { J, makeSkeleton, poseRiding, type RiderRig, type Skeleton } from '../rider';
import { CRASH } from '../../sim/config';
import { STEP } from './engine';
import {
  blendPose, ease, HEAVING, KNEELING, mixStance, poseStance, reach, running, STANDING, strideLength,
} from './figure';
import type { Faller } from './puppet';
import { locate, type Lie, type Spot } from './place';
import { lean, paceFor, slideDistance, throwDistance, timeToBike, TOP_PACE } from './steer';
import type { Wreck } from './wreck';

export type Stage = 'thrown' | 'rising' | 'going' | 'lifting' | 'mounting' | 'done';

export interface Throw {
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
}

const RISE_TIME = 0.8;
/** Tumbling is worth at least this much, whatever the simulation's hurry. */
const LEAST_TUMBLE = 0.75;
const MOST_TUMBLE = 5;
/** Beside the bike, where you would stand to pick it up. */
const ARM_LENGTH = 0.72;
/** Clear of the bike before the two may touch. */
const APART = 1.1;
/**
 * The simulation sets a rider back a few metres when they get going again.
 * Stopping the bike short to begin with means there is little to make up.
 */
const SHORT = CRASH.setback * 0.6;
/** Further than this from the simulation and something else has moved them. */
const LOST = 60;

const FORWARD = new THREE.Vector3(0, 0, -1);
const UP = new THREE.Vector3(0, 1, 0);
const v = new THREE.Vector3();
const w = new THREE.Vector3();
const accel = new THREE.Vector3();
const q = new THREE.Quaternion();
const m = new THREE.Matrix4();
const spot: Spot = { s: 0, lateral: 0 };
const local = makeSkeleton();
const target = makeSkeleton();
const SADDLE_POSE = { tuck: 0, lean: 0, brake: 0, swingDir: 0, swing: 0 };

/** Ease the club-end of a turn round, the short way. */
const turnToward = (from: number, to: number, rate: number, dt: number): number => {
  const gap = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + gap * (1 - Math.exp(-rate * dt));
};

export class Spill {
  stage: Stage = 'thrown';
  /** The rider as drawn, in the world. */
  readonly pose = makeSkeleton();
  /** Where they are standing, once they are. */
  readonly feet = new THREE.Vector3();
  private readonly carry = new THREE.Vector3();
  private readonly from = makeSkeleton();
  private readonly fromFeet = new THREE.Vector3();
  private readonly bikeFrom = { at: new THREE.Vector3(), turn: new THREE.Quaternion() };
  /** How far the simulation would have thrown somebody who hit this fast. */
  private readonly reachS: number;
  private readonly reachLateral: number;
  /** Progress through whatever they are doing, 0..1. */
  private t = 0;
  private lift = 0;
  private yaw = 0;
  private pace = 0;
  private stride = 0;
  private apart = false;
  /** Set once they have been in the water. */
  wet = false;
  /** How far up the barrier they have got, crossing it. */
  private climb = 0;

  constructor(
    private readonly lie: Lie,
    readonly person: Faller,
    readonly wreck: Wreck,
    r: Racer,
    /** What they were doing the instant before. */
    speed: number,
  ) {
    this.reachS = r.riderThrowTarget || throwDistance(speed);
    this.reachLateral = r.riderLateralThrow
      || Math.sign(r.lateral || 1) * 0.6 * CRASH.lateralThrow;
  }

  begin(pose: Skeleton, bike: BikeRig, rolling: number, body: Throw, frame: Throw): void {
    for (let i = 0; i < pose.length; i++) this.pose[i].copy(pose[i]);
    bike.chassis.updateWorldMatrix(true, false);
    bike.chassis.matrixWorld.decompose(v, q, w);
    this.wreck.launch(v, q, frame.velocity, frame.spin, rolling);
    this.person.launch(pose, body.velocity, body.spin);
  }

  /** Where along the road the bike is, as drawn. */
  bikeSpot(r: Racer, out: Spot): Spot {
    return locate(this.lie.track, this.wreck.at.x, this.wreck.at.z, r.s, out);
  }

  /** Has something other than this crash moved the rider? A desync, or a test. */
  lost(r: Racer): boolean {
    const p = this.lie.track.toWorld(r.s, r.lateral);
    return Math.hypot(p.x - this.wreck.at.x, p.z - this.wreck.at.z) > LOST
      || (this.person.active && !this.person.sane);
  }

  // --------------------------------------------------------------- physics

  /** Anything in the water is slowed by it. The bike sinks; its rider does not. */
  private soak(r: Racer): void {
    if (this.wreck.active && this.wreck.solid.added) {
      locate(this.lie.track, this.wreck.at.x, this.wreck.at.z, r.s, spot);
      const level = this.lie.waterAt(spot.s, spot.lateral);
      if (this.wreck.at.y < level + 1) this.wreck.solid.soak(level, 0.7);
    }
    if (!this.person.active) return;
    this.person.centre(v);
    locate(this.lie.track, v.x, v.z, r.s, spot);
    const level = this.lie.waterAt(spot.s, spot.lateral);
    if (v.y < level + 1) this.wet = this.person.soak(level) || this.wet;
  }

  /**
   * Before each physics step: lean on what is still tumbling. `heap` is when
   * there are too many down for them all to be feeling for each other.
   */
  guide(r: Racer, heap = false): void {
    this.soak(r);
    const { track } = this.lie;
    const settling = r.state === 'down' && r.riderPhase === 'tumble' ? Math.max(0, r.downTimer) : 0;

    if (this.wreck.active && this.stage !== 'lifting' && this.stage !== 'mounting') {
      const { at, velocity } = this.wreck;
      const time = Math.max(0.35, settling);
      const s = r.s + slideDistance(r.speed, time) - SHORT;
      const rail = this.lie.railAt(s) - 0.7;
      const p = track.toWorld(s, Math.max(-rail, Math.min(rail, r.lateral)));
      v.set(p.x - at.x, 0, p.z - at.z);
      const far = v.length();
      const moving = Math.hypot(velocity.x, velocity.z);
      // Let the first bounce happen, and let a bike that has all but stopped
      // near enough lie still: it would be odd to see it creep.
      if (this.wreck.age > 0.1 && (moving > 1.2 || far > 2.5)) {
        lean(v, velocity, time + 0.3, { brake: 24, push: 8, side: 7 }, accel);
        this.wreck.solid.nudge(accel.x * STEP, 0, accel.z * STEP);
      }
      this.wreck.topple();
    }

    if (this.stage !== 'thrown' || !this.person.active) return;
    this.person.centre(v);
    if (!this.apart && this.person.age > 0.25
      && (v.distanceTo(this.wreck.at) > APART + 0.6 || this.person.age > 0.9)) {
      this.apart = true;
    }
    this.person.comeFree(this.apart && !heap);
    if (this.person.age < 0.1) return;
    const s = r.s + slideDistance(r.speed, settling) + this.reachS;
    const p = track.toWorld(s, r.lateral + this.reachLateral);
    w.set(p.x - v.x, 0, p.z - v.z);
    lean(w, this.person.velocity(v), settling + 0.25, { brake: 26, push: 6, side: 8 }, accel);
    this.person.steer(accel.x * STEP, 0, accel.z * STEP);
  }

  /** After each physics step: nothing may end up under the world. */
  settle(r: Racer): void {
    this.wreck.settle();
    if (this.person.active) {
      const floor = this.floorAt(this.person.centre(v), r.s);
      this.person.settle(floor);
      this.person.centre(v);
      if (v.y < floor - 0.25) this.person.raise(floor + 0.35 - v.y);
    }
    if (this.wreck.active && this.wreck.solid.added) {
      const floor = this.floorAt(this.wreck.at, r.s);
      if (this.wreck.at.y < floor - 0.8) {
        this.wreck.at.y = floor + 0.3;
        this.wreck.solid.place(this.wreck.at, this.wreck.turn);
        this.wreck.velocity.setY(0);
        this.wreck.solid.move(this.wreck.velocity);
      }
    }
  }

  private floorAt(at: THREE.Vector3, near: number): number {
    locate(this.lie.track, at.x, at.z, near, spot);
    return this.lie.floorAt(spot.s, spot.lateral);
  }

  // --------------------------------------------------------------- picture

  /** Move the story on by a frame. */
  advance(r: Racer, dt: number): void {
    const down = r.state === 'down';
    const arrested = r.state === 'busted';
    // The race has them riding again. Whatever is left, do it on the move.
    if (!down && !arrested && this.stage !== 'mounting' && this.stage !== 'done') this.climbOn(true);

    switch (this.stage) {
      case 'thrown': this.tumble(r); break;
      case 'rising': this.rise(r, dt); break;
      case 'going': if (!arrested) this.goBack(r, dt); else this.wait(r, dt); break;
      case 'lifting': this.heave(r, dt); break;
      case 'mounting': this.mount(r, dt); break;
      default: break;
    }
  }

  private tumble(r: Racer): void {
    this.person.write(this.pose);
    if (r.state === 'down' && r.riderPhase === 'tumble') return;
    const { age } = this.person;
    if (age < LEAST_TUMBLE) return;

    this.person.velocity(v);
    const speed = Math.hypot(v.x, v.z);
    this.person.centre(w);
    const low = w.y - this.floorAt(w, r.s) < 0.55;
    // Get up when they have stopped, or when they must to be there in time.
    const need = w.distanceTo(this.wreck.at) / TOP_PACE + RISE_TIME * 0.7;
    const calm = low && speed < 1.4;
    if (!calm && age < MOST_TUMBLE && (!low || timeToBike(r) > need)) return;

    this.stage = 'rising';
    this.t = 0;
    for (let i = 0; i < this.pose.length; i++) this.from[i].copy(this.pose[i]);
    this.feet.copy(this.pose[J.pelvis]);
    this.feet.y = this.floorAt(this.feet, r.s);
    this.fromFeet.copy(this.feet);
    this.carry.set(v.x, 0, v.z).clampLength(0, 9);
    this.pace = 0;
    this.yaw = this.toward(this.wreck.at);
    this.person.stop();
  }

  private toward(at: THREE.Vector3): number {
    return Math.atan2(-(at.x - this.feet.x), -(at.z - this.feet.z));
  }

  /** Stand on whatever is here, and climb the barrier if it is in the way. */
  private stand(r: Racer, dt: number): void {
    locate(this.lie.track, this.feet.x, this.feet.z, r.s, spot);
    const from = Math.abs(Math.abs(spot.lateral) - this.lie.railAt(spot.s));
    const over = this.stage === 'going' && from < 0.8 ? 0.85 * ease(1 - from / 0.8) : 0;
    this.climb = damp(this.climb, over, 16, dt);
    // Out of their depth they wade, rather than walk along the bottom.
    this.feet.y = Math.max(
      this.lie.floorAt(spot.s, spot.lateral), this.lie.waterAt(spot.s, spot.lateral) - 1.1,
    ) + this.climb;
  }

  /** A stance, out of the person's own space and into the world. */
  private toWorld(out: Skeleton): void {
    q.setFromAxisAngle(UP, this.yaw);
    for (const p of out) p.applyQuaternion(q).add(this.feet);
  }

  private rise(r: Racer, dt: number): void {
    const hurry = timeToBike(r) < 0.5 ? 1.5 : 1;
    this.t = Math.min(1, this.t + (dt / RISE_TIME) * hurry);
    this.feet.addScaledVector(this.carry, dt);
    this.carry.multiplyScalar(Math.exp(-7 * dt));
    this.stand(r, dt);
    this.yaw = turnToward(this.yaw, this.toward(this.wreck.at), 3, dt);

    const up = ease((this.t - 0.45) / 0.55);
    poseStance(target, mixStance(KNEELING, STANDING, up));
    this.toWorld(target);
    v.subVectors(this.feet, this.fromFeet);
    for (let i = 0; i < local.length; i++) local[i].copy(this.from[i]).add(v);
    blendPose(this.pose, local, target, ease(this.t / 0.6));
    this.keepAbove();
    if (this.t >= 1) {
      this.stage = 'going';
      this.stride = 0.1;
    }
  }

  /** No hand or foot through the floor on the way up. */
  private keepAbove(): void {
    let sunk = 0;
    for (const p of this.pose) sunk = Math.max(sunk, this.feet.y + 0.05 - p.y);
    if (sunk > 0) for (const p of this.pose) p.y += Math.min(0.4, sunk);
  }

  /** Which side to pick it up from: the side its saddle has fallen to. */
  private beside(out: THREE.Vector3): THREE.Vector3 {
    v.copy(UP).applyQuaternion(this.wreck.turn).setY(0);
    if (v.lengthSq() < 0.09) v.subVectors(this.feet, this.wreck.at).setY(0);
    if (v.lengthSq() < 1e-4) v.set(1, 0, 0);
    // Square on to the bike, not off one end of it.
    w.copy(FORWARD).applyQuaternion(this.wreck.turn).setY(0);
    if (w.lengthSq() > 0.05) {
      w.normalize();
      v.addScaledVector(w, -v.dot(w));
    }
    return out.copy(this.wreck.at).addScaledVector(v.normalize(), ARM_LENGTH);
  }

  private goBack(r: Racer, dt: number): void {
    this.beside(w);
    v.subVectors(w, this.feet).setY(0);
    const far = v.length();
    const pace = far < 0.7 ? Math.max(1.5, this.pace * 0.92) : paceFor(far, timeToBike(r));
    this.pace = damp(this.pace, pace, 7, dt);
    const go = Math.min(far, this.pace * dt);
    if (far > 1e-3) this.feet.addScaledVector(v.divideScalar(far), go);
    this.stand(r, dt);
    if (far > 0.35) this.yaw = turnToward(this.yaw, Math.atan2(-v.x, -v.z), 11, dt);
    this.stride += go / strideLength(this.pace);
    poseStance(this.pose, running(this.stride, this.pace));
    this.toWorld(this.pose);
    if (far - go < 0.06) this.takeHold();
  }

  /** Nicked: on their feet, going nowhere. */
  private wait(r: Racer, dt: number): void {
    this.pace = damp(this.pace, 0, 8, dt);
    this.stand(r, dt);
    poseStance(target, STANDING);
    this.toWorld(target);
    blendPose(this.pose, this.pose, target, 1 - Math.exp(-8 * dt));
    this.pose[J.pelvis].copy(target[J.pelvis]);
  }

  private takeHold(): void {
    this.stage = 'lifting';
    this.t = 0;
    this.lift = 0;
    for (let i = 0; i < this.pose.length; i++) this.from[i].copy(this.pose[i]);
    this.bikeFrom.at.copy(this.wreck.at);
    this.bikeFrom.turn.copy(this.wreck.turn);
    this.wreck.solid.lift();
  }

  /** Bring the bike up onto its wheels, `lift` of the way. */
  private right(r: Racer): void {
    const { wreck, bikeFrom } = this;
    locate(this.lie.track, bikeFrom.at.x, bikeFrom.at.z, r.s, spot);
    const u = ease(this.lift);
    q.setFromAxisAngle(UP, this.lie.track.headingAt(spot.s));
    wreck.turn.copy(bikeFrom.turn).slerp(q, u);
    wreck.at.copy(bikeFrom.at);
    wreck.at.y += (this.lie.floorAt(spot.s, spot.lateral) - bikeFrom.at.y) * u;
  }

  private heave(r: Racer, dt: number): void {
    const left = timeToBike(r) + (r.riderPhase === 'lifting' || r.state !== 'down'
      ? Math.max(0, r.downTimer) : CRASH.liftTime);
    // Never quicker than this, or it is weightless.
    this.lift = Math.min(1, this.lift + (dt * (1 - this.lift)) / Math.max(0.12, left, dt)
      + dt * 0.12);
    this.lift = Math.min(this.lift, this.t * 2.4);
    this.t += dt;
    this.right(r);
    this.stand(r, dt);
    this.yaw = turnToward(this.yaw, this.toward(this.wreck.at), 9, dt);

    poseStance(target, mixStance(HEAVING, STANDING, ease(this.lift) * 0.8));
    this.toWorld(target);
    this.takeBars(target);
    blendPose(this.pose, this.from, target, ease(this.t / 0.3));
    if (this.lift > 0.995 && (r.riderPhase === 'mounting' || r.state !== 'down')) this.climbOn(false);
  }

  /** Put both hands on the bike: the near bar, and the back of the seat. */
  private takeBars(pose: Skeleton): void {
    v.subVectors(this.feet, this.wreck.at).applyQuaternion(q.copy(this.wreck.turn).conjugate());
    const side = v.x >= 0 ? 1 : -1;
    bars.set(side * 0.32, 0.97, -0.44).applyQuaternion(this.wreck.turn).add(this.wreck.at);
    seat.set(side * 0.12, 0.9, 0.5).applyQuaternion(this.wreck.turn).add(this.wreck.at);
    // Standing on its right and facing it, the front is to the rider's right.
    const [left, right] = side > 0 ? [seat, bars] : [bars, seat];
    pole.set(0, -0.6, 0).add(v.set(0, 0, 0.6).applyAxisAngle(UP, this.yaw));
    for (const [shoulder, elbow, hand, at] of [
      [J.shoulderL, J.elbowL, J.handL, left], [J.shoulderR, J.elbowR, J.handR, right],
    ] as const) {
      reach(pose[shoulder], at, 0.28, 0.26, pole, elbowAt, handAt);
      pose[elbow].copy(elbowAt);
      pose[hand].copy(handAt);
    }
  }

  /** Into the saddle, from wherever they are. */
  private climbOn(late: boolean): void {
    if (this.person.active) this.person.stop();
    if (this.stage !== 'lifting') {
      this.bikeFrom.at.copy(this.wreck.at);
      this.bikeFrom.turn.copy(this.wreck.turn);
      this.lift = 0;
    }
    this.wreck.solid.lift();
    this.stage = 'mounting';
    this.t = 0;
    this.hurried = late;
    // From here on the pose rides along with the bike.
    this.bikeFrame();
    m.invert();
    for (let i = 0; i < this.pose.length; i++) this.from[i].copy(this.pose[i]).applyMatrix4(m);
  }
  private hurried = false;

  /** `m` becomes the bike's own frame, upright or not. */
  private bikeFrame(): void {
    m.compose(this.wreck.at, this.wreck.turn, ONE);
  }

  private mount(r: Racer, dt: number): void {
    const left = r.state === 'down' ? Math.max(0, r.downTimer) : 0;
    const time = Math.max(this.hurried ? 0.42 : 0.3, left + this.t * CRASH.mountTime);
    this.t = Math.min(1, this.t + dt / time);
    this.lift = Math.min(1, this.lift + dt * 4);
    if (this.lift < 1) this.right(r);

    poseRiding(local, SADDLE_POSE);
    for (const p of local) p.add(this.saddle);
    const u = ease(this.t);
    blendPose(target, this.from, local, u);
    // Up and over: hips rise, and the far leg goes round behind.
    const over = Math.sin(Math.PI * u);
    const side = this.from[J.pelvis].x >= 0 ? 1 : -1;
    const [hip, knee, foot] = side > 0
      ? [J.hipL, J.kneeL, J.footL] : [J.hipR, J.kneeR, J.footR];
    for (const p of target) p.y += over * 0.1;
    v.copy(target[foot]).add(w.set(0, 0.62 * over, 0.5 * over));
    reach(target[hip], v, target[hip].distanceTo(target[knee]), target[knee].distanceTo(target[foot]),
      pole.set(-side, 0.4, -0.6), elbowAt, handAt);
    target[knee].copy(elbowAt);
    target[foot].copy(handAt);

    this.bikeFrame();
    for (let i = 0; i < this.pose.length; i++) this.pose[i].copy(target[i]).applyMatrix4(m);
    // In the saddle, but not off anywhere until the simulation says so.
    if (this.t >= 1 && r.state !== 'down') this.stage = 'done';
  }
  private readonly saddle = new THREE.Vector3();

  /**
   * Put it all on screen. While the race has the bike moving again, `riding` is
   * where; otherwise it is wherever it fell.
   */
  show(bike: BikeRig, rider: RiderRig, scene: THREE.Object3D, riding: { at: THREE.Vector3; heading: number } | null): void {
    this.saddle.copy(bike.seatOffset);
    if (riding) {
      // Carry the rider along with it.
      v.subVectors(riding.at, this.wreck.at);
      for (const p of this.pose) p.add(v);
      this.wreck.at.copy(riding.at);
      this.bikeFrom.at.copy(riding.at);
      if (this.lift >= 1) this.wreck.turn.setFromAxisAngle(UP, riding.heading);
    }
    const { at, turn } = this.wreck;
    bike.root.position.copy(at);
    bike.root.rotation.set(0, 0, 0);
    bike.chassis.position.set(0, 0, 0);
    bike.chassis.quaternion.copy(turn);
    bike.setDive(0);
    bike.steering.rotation.y = this.wreck.down ? 0.45 : 0;
    const upright = !this.wreck.down;
    for (const blob of bike.contactShadows) blob.visible = upright;

    if (rider.root.parent !== scene) {
      rider.root.removeFromParent();
      scene.add(rider.root);
    }
    // The figure hangs off its own hips, wherever they are in the world.
    rider.root.position.copy(this.pose[J.pelvis]);
    rider.root.rotation.set(0, 0, 0);
    rider.root.scale.setScalar(1);
    for (let i = 0; i < this.pose.length; i++) {
      rider.skeleton[i].subVectors(this.pose[i], rider.root.position);
    }
    rider.apply();
  }

  /** Give the bodies back. The rigs are the view's again. */
  end(): void {
    this.person.stop();
    this.wreck.stop();
    this.stage = 'done';
  }
}

const ONE = new THREE.Vector3(1, 1, 1);
const bars = new THREE.Vector3();
const seat = new THREE.Vector3();
const pole = new THREE.Vector3();
const elbowAt = new THREE.Vector3();
const handAt = new THREE.Vector3();
