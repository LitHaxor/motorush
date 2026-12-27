// Taking a punch and staying on.
//
// The torso is a weight on a spring at the hips, and the head another on top of
// it, so a blow throws the body over, the head after it, and both come back
// past upright before they settle. The hands stay on the bars for as long as
// the arms reach them.

import * as THREE from 'three';
import { clamp } from '../../sim/mathx';
import type { WeaponType } from '../../sim/types';
import { BONE_LENGTHS, BONES, J, type Skeleton } from '../rider';
import { reach } from './figure';

/** How fast each part swings, in radians a second, and how soon it stops. */
const TORSO = { stiff: 14.5, damp: 0.3, most: 0.72 };
const HEAD = { stiff: 21, damp: 0.24, most: 0.85 };

/** Shove to the torso, radians a second, by what they were hit with. */
const BLOW: Record<WeaponType, number> = { fist: 5.6, club: 10.5, baton: 8 };

/** Integrated this finely, so a slow frame cannot blow the spring up. */
const TICK = 1 / 120;

/** Sideways and fore-and-aft, as angles from upright. */
class Swing {
  x = 0;
  z = 0;
  private vx = 0;
  private vz = 0;

  constructor(private readonly spec: { stiff: number; damp: number; most: number }) {}

  shove(x: number, z: number): void {
    this.vx += x;
    this.vz += z;
  }

  step(dt: number): void {
    const { stiff, damp, most } = this.spec;
    const pull = stiff * stiff;
    const drag = 2 * damp * stiff;
    this.vx += (-pull * this.x - drag * this.vx) * dt;
    this.vz += (-pull * this.z - drag * this.vz) * dt;
    this.x = clamp(this.x + this.vx * dt, -most, most);
    this.z = clamp(this.z + this.vz * dt, -most, most);
  }

  get still(): boolean {
    return Math.abs(this.x) + Math.abs(this.z) < 0.002 && Math.abs(this.vx) + Math.abs(this.vz) < 0.02;
  }

  stop(): void {
    this.x = this.z = this.vx = this.vz = 0;
  }
}

const lengthOf = (a: string, b: string): number =>
  BONE_LENGTHS[BONES.findIndex(([x, y]) => x === a && y === b)];
const UPPER = lengthOf('shoulderL', 'elbowL');
const LOWER = lengthOf('elbowL', 'handL');

const UP = new THREE.Vector3(0, 1, 0);
const way = new THREE.Vector3();
const axis = new THREE.Vector3();
const pivot = new THREE.Vector3();
const pole = new THREE.Vector3();
const elbow = new THREE.Vector3();
const hand = new THREE.Vector3();
const q = new THREE.Quaternion();

/** The turn that tips the top of something this far toward +x and +z. */
function lean(x: number, z: number): THREE.Quaternion {
  const far = Math.hypot(x, z);
  if (far < 1e-5) return q.identity();
  axis.crossVectors(UP, way.set(x / far, 0, z / far));
  return q.setFromAxisAngle(axis, far);
}

export class Flinch {
  private readonly torso = new Swing(TORSO);
  private readonly head = new Swing(HEAD);
  active = false;

  /** `dir` is which way the blow sends them: +1 is their right. */
  hit(dir: number, weapon: WeaponType): void {
    const force = BLOW[weapon];
    // Never dead sideways: a head comes round as well as over.
    this.torso.shove(dir * force, force * 0.28);
    this.head.shove(dir * force * 1.7, force * 0.5);
    this.active = true;
  }

  /** Bumped rather than hit. */
  jolt(dir: number, hard: number): void {
    this.torso.shove(dir * hard, hard * 0.15);
    this.head.shove(-dir * hard * 1.2, 0);
    this.active = true;
  }

  step(dt: number): void {
    if (!this.active) return;
    for (let left = Math.min(dt, 0.1); left > 1e-6; left -= TICK) {
      const t = Math.min(TICK, left);
      this.torso.step(t);
      // The neck is dragged along behind the shoulders.
      this.head.shove(-this.torso.x * 26 * t, -this.torso.z * 26 * t);
      this.head.step(t);
    }
    if (this.torso.still && this.head.still) this.stop();
  }

  /** How far over the shoulders are, for the bike to feel a little of it. */
  get sway(): number {
    return this.torso.x;
  }

  /** Bend a riding pose, in the bike's own space, by however far they are over. */
  apply(pose: Skeleton): void {
    if (!this.active) return;
    pivot.copy(pose[J.pelvis]);
    lean(this.torso.x, this.torso.z);
    for (const j of [J.chest, J.neck, J.head, J.shoulderL, J.shoulderR]) {
      pose[j].sub(pivot).applyQuaternion(q).add(pivot);
    }
    pivot.copy(pose[J.neck]);
    lean(this.head.x, this.head.z);
    pose[J.head].sub(pivot).applyQuaternion(q).add(pivot);
    for (const [side, shoulder, at, grip] of [
      [-1, J.shoulderL, J.elbowL, J.handL], [1, J.shoulderR, J.elbowR, J.handR],
    ] as const) {
      // An arm in the middle of a swing is let alone.
      if (pose[shoulder].distanceTo(pose[grip]) > UPPER + LOWER + 0.16) continue;
      pole.set(side * 0.7, -0.5, 0.35);
      reach(pose[shoulder], pose[grip], UPPER, LOWER, pole, elbow, hand);
      pose[at].copy(elbow);
      pose[grip].copy(hand);
    }
  }

  stop(): void {
    this.torso.stop();
    this.head.stop();
    this.active = false;
  }
}
