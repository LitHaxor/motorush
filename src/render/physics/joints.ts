// How far a joint is bent, and how to bend it back.
//
// The physics keeps joints within their range, but under a big enough hit it is
// a frame or two getting there, and a frame of a neck bent double is a frame
// too many. So what is drawn goes through here first.

import * as THREE from 'three';
import type { HingeSpec, SwingSpec } from './bodies';

const X = new THREE.Vector3(1, 0, 0);

/**
 * The axes a swinging joint is measured in: x along the limb at rest, z the way
 * it folds about, y the way it goes when it does.
 */
function axes(along: THREE.Vector3, about: THREE.Vector3): THREE.Quaternion {
  const x = along.clone().normalize();
  const z = about.clone().addScaledVector(x, -about.dot(x)).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(x, new THREE.Vector3().crossVectors(z, x), z),
  );
}

const swing = new THREE.Quaternion();
const twist = new THREE.Quaternion();
const turn = new THREE.Quaternion();
const points = new THREE.Vector3();
const hinge = new THREE.Vector3();
const hold = new THREE.Quaternion();

export class SwingLimit {
  private readonly parent: THREE.Quaternion;
  private readonly parentBack: THREE.Quaternion;
  private readonly child: THREE.Quaternion;
  private readonly childBack: THREE.Quaternion;

  /** `along` is which way the limb runs along its own y. */
  constructor(private readonly spec: SwingSpec, along: 1 | -1) {
    this.parent = axes(new THREE.Vector3(...spec.centre), X);
    this.parentBack = this.parent.clone().invert();
    this.child = axes(new THREE.Vector3(0, along, 0), X);
    this.childBack = this.child.clone().invert();
  }

  /** Bring `relative` (child in parent) within range. Returns how far out it was. */
  clamp(relative: THREE.Quaternion): number {
    const { spec } = this;
    turn.copy(this.parentBack).multiply(relative).multiply(this.child);
    if (turn.w < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);

    // Split into where the limb points and how far it is rolled about itself.
    const length = Math.hypot(turn.x, turn.w);
    if (length > 1e-6) twist.set(turn.x / length, 0, 0, turn.w / length);
    else twist.identity();
    swing.copy(turn).multiply(hold.copy(twist).conjugate());

    points.copy(X).applyQuaternion(swing);
    const angle = Math.acos(Math.min(1, Math.max(-1, points.x)));
    const out = Math.hypot(points.y, points.z);
    let over = -Infinity;
    if (out > 1e-6) {
      // The cone is an ellipse: how far out its edge is depends on which way.
      const edge = 1 / Math.hypot(points.y / out / spec.flex, points.z / out / spec.side);
      over = angle - edge;
      if (over > 0) {
        hinge.set(0, -points.z / out, points.y / out);
        swing.setFromAxisAngle(hinge, edge);
      }
    }
    const roll = 2 * Math.atan2(twist.x, twist.w);
    const past = Math.abs(roll) - spec.twist;
    if (past > 0) twist.setFromAxisAngle(X, Math.sign(roll) * spec.twist);

    relative.copy(this.parent).multiply(swing).multiply(twist).multiply(this.childBack);
    return Math.max(over, past);
  }
}

export class HingeLimit {
  constructor(private readonly spec: HingeSpec) {}

  clamp(relative: THREE.Quaternion): number {
    const { fold, min, max } = this.spec;
    let angle = 2 * Math.atan2(-fold * relative.x, relative.w);
    if (angle > Math.PI) angle -= Math.PI * 2;
    if (angle < -Math.PI) angle += Math.PI * 2;
    // Folded past half a turn reads as nearly half a turn the other way.
    if (angle < -Math.PI / 2) angle += Math.PI * 2;
    const over = Math.max(angle - max, min - angle);
    // Nothing but the hinge's own turn is kept, so a knee cannot go sideways.
    relative.setFromAxisAngle(hinge.set(-fold, 0, 0), Math.min(max, Math.max(min, angle)));
    return over;
  }
}
