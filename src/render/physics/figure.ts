// Somebody on their own two feet: kneeling, standing, running, heaving a bike
// up. Written as where the hips, hands and feet are, with the knees and elbows
// worked out from that, so limbs stay the length they are whatever they do.
//
// Everything here is in the person's own space: feet on y = 0, facing -z.

import * as THREE from 'three';
import { BONES, J, makeSkeleton, type Skeleton } from '../rider';
import { standing } from '../riderbody';
import { clamp, lerp } from '../../sim/mathx';

/** How somebody is put together, off where their joints are when they stand up straight. */
export interface Frame {
  /** From the hips up to each part of the trunk, and from the neck to the head. */
  chest: THREE.Vector3;
  neck: THREE.Vector3;
  head: THREE.Vector3;
  /** Those on the right, from the hips; the left is the same the other way round. */
  shoulder: THREE.Vector3;
  hip: THREE.Vector3;
  upperArm: number;
  forearm: number;
  thigh: number;
  shin: number;
  /** How tall they are, next to a rider. */
  scale: number;
}

export function frameOf(stood: Skeleton, scale = 1): Frame {
  const from = (a: number, b: number): THREE.Vector3 => stood[b].clone().sub(stood[a]);
  return {
    chest: from(J.pelvis, J.chest), neck: from(J.pelvis, J.neck), head: from(J.neck, J.head),
    shoulder: from(J.pelvis, J.shoulderR), hip: from(J.pelvis, J.hipR),
    upperArm: from(J.shoulderR, J.elbowR).length(), forearm: from(J.elbowR, J.handR).length(),
    thigh: from(J.hipR, J.kneeR).length(), shin: from(J.kneeR, J.footR).length(),
    scale,
  };
}

export const RIDER = frameOf(standing());
/** The ankle joint, off the floor. */
const ANKLE = 0.11;

type Triple = [number, number, number];

export interface Stance {
  /** Hips above the ground, and how far ahead of the feet's middle. */
  hips: Triple;
  /** How far the back leans: forward, and to the right. */
  lean: number;
  tilt: number;
  /** Chin up relative to the back. */
  look: number;
  footL: Triple;
  footR: Triple;
  handL: Triple;
  handR: Triple;
}

export const STANDING: Stance = {
  hips: [0, 0.965, 0], lean: 0.06, tilt: 0, look: 0,
  footL: [-0.13, ANKLE, 0.02], footR: [0.13, ANKLE, -0.03],
  handL: [-0.3, 0.82, -0.06], handR: [0.3, 0.82, -0.06],
};

/** Hands and one knee on the ground, about to push up. */
export const KNEELING: Stance = {
  hips: [0, 0.5, 0.1], lean: 0.95, tilt: 0.05, look: 0.45,
  footL: [-0.16, ANKLE, -0.2], footR: [0.14, 0.12, 0.52],
  handL: [-0.2, 0.5, -0.36], handR: [0.27, 0.07, -0.42],
};

/** Bent over something heavy, both hands on it. */
export const HEAVING: Stance = {
  hips: [0, 0.68, 0.16], lean: 0.85, tilt: 0, look: 0.35,
  footL: [-0.2, ANKLE, 0.05], footR: [0.2, ANKLE, 0.2],
  handL: [-0.32, 0.5, -0.48], handR: [0.32, 0.5, -0.48],
};

const mix3 = (a: Triple, b: Triple, t: number): Triple =>
  [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

export const mixStance = (a: Stance, b: Stance, t: number): Stance => ({
  hips: mix3(a.hips, b.hips, t),
  lean: lerp(a.lean, b.lean, t),
  tilt: lerp(a.tilt, b.tilt, t),
  look: lerp(a.look, b.look, t),
  footL: mix3(a.footL, b.footL, t),
  footR: mix3(a.footR, b.footR, t),
  handL: mix3(a.handL, b.handL, t),
  handR: mix3(a.handR, b.handR, t),
});

/** Metres covered in one full cycle of both legs, at this speed. */
export const strideLength = (speed: number): number => 1.15 + clamp(speed, 0, 8) * 0.33;

/**
 * Part way through a stride. `phase` counts cycles, 0..1 and round again;
 * whoever is running adds distance over `strideLength` to it, which is what
 * keeps the feet from skating.
 */
export function running(phase: number, speed: number): Stance {
  const pace = clamp(speed / 6.5, 0, 1);
  const half = strideLength(speed) * lerp(0.23, 0.2, pace);
  const foot = (at: number, x: number): Triple => {
    const p = at - Math.floor(at);
    // On the ground it goes straight back; in the air it swings through high.
    const down = lerp(0.62, 0.42, pace);
    if (p < down) return [x, ANKLE, lerp(-half, half, p / down)];
    const t = (p - down) / (1 - down);
    return [
      x * 0.85, ANKLE + Math.sin(t * Math.PI) * lerp(0.09, 0.36, pace),
      lerp(half, -half, t * t * (3 - 2 * t)),
    ];
  };
  const swing = Math.sin(phase * Math.PI * 2);
  const hand = (side: number): Triple => {
    const forward = swing * side;
    return [
      side * lerp(0.28, 0.2, pace), lerp(0.84, 1.08, pace) + Math.max(0, forward) * 0.2 * pace,
      -0.12 * pace - forward * lerp(0.16, 0.34, pace),
    ];
  };
  return {
    hips: [0, lerp(0.95, 0.9, pace) + Math.cos(phase * Math.PI * 4) * lerp(0.012, 0.035, pace), 0],
    lean: lerp(0.07, 0.3, pace),
    tilt: 0,
    look: 0.1 * pace,
    footL: foot(phase, -0.1),
    footR: foot(phase + 0.5, 0.1),
    // Arms go opposite the legs.
    handL: hand(-1),
    handR: hand(1),
  };
}

const goal = new THREE.Vector3();
const away = new THREE.Vector3();
const bend = new THREE.Vector3();

/**
 * Knee and ankle, or elbow and wrist: two bones of fixed length from `from`
 * toward `to`, folding toward `pole`. A target out of reach is reached for.
 */
export function reach(
  from: THREE.Vector3, to: THREE.Vector3, one: number, two: number, pole: THREE.Vector3,
  mid: THREE.Vector3, end: THREE.Vector3,
): void {
  away.subVectors(to, from);
  const far = clamp(away.length(), Math.abs(one - two) + 0.02, one + two - 0.004);
  away.normalize();
  bend.copy(pole).addScaledVector(away, -pole.dot(away));
  if (bend.lengthSq() < 1e-6) bend.set(0, 0, -1).addScaledVector(away, away.z);
  bend.normalize();
  const along = (one * one - two * two + far * far) / (2 * far);
  const out = Math.sqrt(Math.max(0, one * one - along * along));
  mid.copy(from).addScaledVector(away, along).addScaledVector(bend, out);
  end.copy(from).addScaledVector(away, far);
}

const KNEE = new THREE.Vector3(0, 0.15, -1);
const ELBOW_L = new THREE.Vector3(-0.45, -0.3, 0.9);
const ELBOW_R = new THREE.Vector3(0.45, -0.3, 0.9);
const bent = new THREE.Quaternion();
const level = new THREE.Quaternion();
const fold = new THREE.Euler();

export function poseStance(out: Skeleton, st: Stance, f: Frame = RIDER): Skeleton {
  const hips = out[J.pelvis].set(...st.hips).multiplyScalar(f.scale);
  bent.setFromEuler(fold.set(-st.lean, 0, -st.tilt));
  level.setFromEuler(fold.set(0, 0, -st.tilt));
  out[J.chest].copy(f.chest).applyQuaternion(bent).add(hips);
  out[J.neck].copy(f.neck).applyQuaternion(bent).add(hips);
  arc.setFromEuler(fold.set(st.look - st.lean, 0, -st.tilt));
  out[J.head].copy(f.head).applyQuaternion(arc).add(out[J.neck]);
  for (const [side, shoulder, elbow, hand, hip, knee, foot] of [
    [-1, J.shoulderL, J.elbowL, J.handL, J.hipL, J.kneeL, J.footL],
    [1, J.shoulderR, J.elbowR, J.handR, J.hipR, J.kneeR, J.footR],
  ] as const) {
    out[shoulder].copy(f.shoulder).setX(f.shoulder.x * side).applyQuaternion(bent).add(hips);
    goal.set(...(side < 0 ? st.handL : st.handR)).multiplyScalar(f.scale);
    reach(out[shoulder], goal, f.upperArm, f.forearm, side < 0 ? ELBOW_L : ELBOW_R, out[elbow], out[hand]);
    out[hip].copy(f.hip).setX(f.hip.x * side).applyQuaternion(level).add(hips);
    goal.set(...(side < 0 ? st.footL : st.footR)).multiplyScalar(f.scale);
    reach(out[hip], goal, f.thigh, f.shin, KNEE, out[knee], out[foot]);
  }
  return out;
}

const da = new THREE.Vector3();
const db = new THREE.Vector3();
const arc = new THREE.Quaternion();
const still = new THREE.Quaternion();

/**
 * Between two poses, bone by bone: every limb swings from one direction to the
 * other. Mixing the positions instead would shrink an arm to a stump on its way
 * past the shoulder.
 */
export function blendPose(out: Skeleton, a: Skeleton, b: Skeleton, t: number): Skeleton {
  if (t <= 0 || t >= 1) {
    const from = t <= 0 ? a : b;
    for (let i = 0; i < out.length; i++) out[i].copy(from[i]);
    return out;
  }
  // Through a spare, so `out` may be one of the two.
  const into = spare;
  into[J.pelvis].lerpVectors(a[J.pelvis], b[J.pelvis], t);
  for (const [from, to] of BONES) {
    da.subVectors(a[J[to]], a[J[from]]);
    db.subVectors(b[J[to]], b[J[from]]);
    const la = da.length();
    const lb = db.length();
    da.normalize();
    db.normalize();
    arc.setFromUnitVectors(da, db);
    da.applyQuaternion(still.identity().slerp(arc, t));
    into[J[to]].copy(into[J[from]]).addScaledVector(da, lerp(la, lb, t));
  }
  for (let i = 0; i < out.length; i++) out[i].copy(into[i]);
  return out;
}
const spare = makeSkeleton();

export const ease = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
