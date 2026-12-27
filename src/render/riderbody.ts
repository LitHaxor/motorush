// Puts a skinned body on the rider's sixteen joints.
//
// Everything that animates a rider - the riding pose, the run back to the bike,
// the ragdoll - writes joint positions and nothing else. A skinned mesh wants a
// turn for every bone, so this works out the turns: along each limb from its two
// ends, about each limb from the way its elbow or knee is folded, and through the
// trunk from the lines across the hips and the shoulders.
//
// Bones are flat, each a child of the rig's root, and stand unturned in the pose
// the model was made in. So a bone's matrix is simply how far that part of the
// body has moved, and a joint the ragdoll has pulled long is bridged by the skin
// rather than dragging everything below it out of line.

import * as THREE from 'three';
import places from './riderbody.json';
import { J, JOINTS, type JointName, type Skeleton } from './joints';

export type Place = keyof typeof places;
export const PLACES = Object.fromEntries(
  Object.entries(places).map(([k, p]) => [k, new THREE.Vector3(...(p as [number, number, number]))]),
) as Record<Place, THREE.Vector3>;

/** The bones the model is skinned to, in the order this file writes them. */
export const BODY_BONES = [
  'pelvis', 'spine', 'chest', 'neck', 'head',
  'clavicleL', 'armL', 'forearmL', 'handL', 'clavicleR', 'armR', 'forearmR', 'handR',
  'thighL', 'calfL', 'footL', 'thighR', 'calfR', 'footR',
] as const satisfies readonly Place[];
type Bone = (typeof BODY_BONES)[number];
const B = Object.fromEntries(BODY_BONES.map((n, i) => [n, i])) as Record<Bone, number>;

/** Where each of the sixteen joints is in the pose the model was made in. */
export const STANDING_JOINTS: Record<JointName, THREE.Vector3> = {
  pelvis: PLACES.thighL.clone().add(PLACES.thighR).multiplyScalar(0.5),
  chest: PLACES.chest, neck: PLACES.neck, head: PLACES.helmet,
  shoulderL: PLACES.armL, elbowL: PLACES.forearmL, handL: PLACES.gripL,
  shoulderR: PLACES.armR, elbowR: PLACES.forearmR, handR: PLACES.gripR,
  hipL: PLACES.thighL, kneeL: PLACES.calfL, footL: PLACES.footL,
  hipR: PLACES.thighR, kneeR: PLACES.calfR, footR: PLACES.footR,
};

/** How much of the folding of a knee the ankle takes back, so boots sit flat on the pegs. */
const ANKLE = 0.27;

/** A turn that carries one direction and one rough sideways onto axes of our choosing. */
function frame(out: THREE.Matrix4, along: THREE.Vector3, side: THREE.Vector3): THREE.Matrix4 {
  yAxis.copy(along).normalize();
  xAxis.copy(side).addScaledVector(yAxis, -side.dot(yAxis));
  if (xAxis.lengthSq() < 1e-8) xAxis.set(1, 0, 0).addScaledVector(yAxis, -yAxis.x);
  if (xAxis.lengthSq() < 1e-8) xAxis.set(0, 0, 1);
  xAxis.normalize();
  zAxis.crossVectors(xAxis, yAxis);
  return out.makeBasis(xAxis, yAxis, zAxis);
}
const xAxis = new THREE.Vector3();
const yAxis = new THREE.Vector3();
const zAxis = new THREE.Vector3();
const m1 = new THREE.Matrix4();
const m2 = new THREE.Matrix4();

/** The turn from how a part stood to how it is now, given the same two lines in each. */
class Turn {
  private readonly was = new THREE.Matrix4();
  constructor(along: THREE.Vector3, side: THREE.Vector3) {
    frame(this.was, along, side).transpose();
  }

  to(out: THREE.Quaternion, along: THREE.Vector3, side: THREE.Vector3): THREE.Quaternion {
    return out.setFromRotationMatrix(m2.multiplyMatrices(frame(m1, along, side), this.was));
  }
}

const S = STANDING_JOINTS;
const between = (a: THREE.Vector3, b: THREE.Vector3): THREE.Vector3 => b.clone().sub(a);
const RIGHT = new THREE.Vector3(1, 0, 0);

const stoodTrunk = between(S.pelvis, S.chest);
const pelvisTurn = new Turn(stoodTrunk, RIGHT);
const chestTurn = new Turn(between(S.chest, S.neck), RIGHT);
const headTurn = new Turn(between(S.neck, S.head), new THREE.Vector3(0, 0, -1));

interface Limb {
  side: 1 | -1;
  root: number;
  joint: number;
  end: number;
  bones: [number, number, number];
  /** Offset from the end joint to the last bone's own place, as the model stands. */
  toEnd: THREE.Vector3;
  upper: Turn;
  lower: Turn;
  hinge: THREE.Vector3;
}

function limb(side: 1 | -1, joints: [JointName, JointName, JointName], bones: [Bone, Bone, Bone], hinge: THREE.Vector3): Limb {
  const [a, b, c] = joints.map((n) => S[n]);
  return {
    side,
    root: J[joints[0]], joint: J[joints[1]], end: J[joints[2]],
    bones: [B[bones[0]], B[bones[1]], B[bones[2]]],
    toEnd: between(c, PLACES[bones[2]]),
    upper: new Turn(between(a, b), hinge),
    lower: new Turn(between(b, c), hinge),
    hinge,
  };
}

// The model's elbows are a few degrees bent and its knees all but straight. An
// elbow's hinge is read off the bend; a knee's is known to run straight across.
const elbow = (s: 'L' | 'R'): THREE.Vector3 =>
  between(S[`shoulder${s}`], S[`elbow${s}`]).cross(between(S[`elbow${s}`], S[`hand${s}`])).normalize();
const ARMS = [
  limb(-1, ['shoulderL', 'elbowL', 'handL'], ['armL', 'forearmL', 'handL'], elbow('L')),
  limb(1, ['shoulderR', 'elbowR', 'handR'], ['armR', 'forearmR', 'handR'], elbow('R')),
];
const LEGS = [
  limb(-1, ['hipL', 'kneeL', 'footL'], ['thighL', 'calfL', 'footL'], new THREE.Vector3(-1, 0, 0)),
  limb(1, ['hipR', 'kneeR', 'footR'], ['thighR', 'calfR', 'footR'], new THREE.Vector3(-1, 0, 0)),
];
/** A fist, by the line of the forearm and the thumb's side of the hand. */
const FISTS = [
  new Turn(between(S.elbowL, S.handL), PLACES.thumbL),
  new Turn(between(S.elbowR, S.handR), PLACES.thumbR),
];
const COLLARS = [
  { bone: B.clavicleL, at: PLACES.clavicleL, line: between(PLACES.clavicleL, S.shoulderL), joint: J.shoulderL },
  { bone: B.clavicleR, at: PLACES.clavicleR, line: between(PLACES.clavicleR, S.shoulderR), joint: J.shoulderR },
];

/** Where the hands' forearms, and so the club, are pointing. Reused every call. */
const across = new THREE.Vector3();
const up = new THREE.Vector3();
const front = new THREE.Vector3();
const upperDir = new THREE.Vector3();
const lowerDir = new THREE.Vector3();
const hinge = new THREE.Vector3();
const want = new THREE.Vector3();
const v = new THREE.Vector3();
const w = new THREE.Vector3();
const qPelvis = new THREE.Quaternion();
const qChest = new THREE.Quaternion();
const qHead = new THREE.Quaternion();
const q = new THREE.Quaternion();
const q2 = new THREE.Quaternion();
const ONE = new THREE.Vector3(1, 1, 1);

/** Where a point of the standing body goes, if it is rigid with a joint that has been turned. */
const carry = (out: THREE.Vector3, point: THREE.Vector3, from: THREE.Vector3, to: THREE.Vector3, turn: THREE.Quaternion): THREE.Vector3 =>
  out.copy(point).sub(from).applyQuaternion(turn).add(to);

/** Write every bone's matrix for a set of joints. `out` is in BODY_BONES order. */
export function solveBody(s: Skeleton, out: THREE.Matrix4[]): void {
  const set = (bone: number, at: THREE.Vector3, turn: THREE.Quaternion): void => {
    out[bone].compose(at, turn, ONE);
  };

  // ------------------------------------------------------------- the trunk
  up.subVectors(s[J.chest], s[J.pelvis]);
  across.subVectors(s[J.hipR], s[J.hipL]);
  pelvisTurn.to(qPelvis, up, across);
  set(B.pelvis, carry(v, PLACES.pelvis, S.pelvis, s[J.pelvis], qPelvis), qPelvis);

  up.subVectors(s[J.neck], s[J.chest]);
  across.subVectors(s[J.shoulderR], s[J.shoulderL]);
  chestTurn.to(qChest, up, across);
  set(B.chest, s[J.chest], qChest);

  q.copy(qPelvis).slerp(qChest, 0.5);
  carry(v, PLACES.spine, S.pelvis, s[J.pelvis], qPelvis);
  carry(w, PLACES.spine, S.chest, s[J.chest], qChest);
  set(B.spine, v.lerp(w, 0.5), q);

  // Which way they are looking is not in the joints. It is somewhere between
  // where the chest faces and where the top of the head points: sat up those are
  // ahead and the sky, and crouched over the tank they are the road and ahead.
  up.set(0, 1, 0).applyQuaternion(qChest);
  front.set(0, 0, -1).applyQuaternion(qChest);
  headTurn.to(qHead, v.subVectors(s[J.head], s[J.neck]), w.copy(up).add(front));
  set(B.head, carry(v, PLACES.head, S.head, s[J.head], qHead), qHead);
  q.copy(qChest).slerp(qHead, 0.5);
  set(B.neck, s[J.neck], q);

  for (const c of COLLARS) {
    carry(v, c.at, S.chest, s[J.chest], qChest);
    w.copy(c.line).applyQuaternion(qChest).normalize();
    q.setFromUnitVectors(w, hinge.subVectors(s[c.joint], v).normalize()).multiply(qChest);
    set(c.bone, v, q);
  }

  // ------------------------------------------------------------- the limbs
  for (let i = 0; i < 2; i++) {
    const arm = ARMS[i];
    fold(s, arm, qChest);
    arm.upper.to(q, upperDir, hinge);
    set(arm.bones[0], s[arm.root], q);
    arm.lower.to(q, lowerDir, hinge);
    // Fists sit across the body, as they do on a pair of handlebars, with the
    // forearm wound halfway round after them as a real one is.
    want.copy(across).normalize().multiplyScalar(-arm.side).addScaledVector(up, 0.25).addScaledVector(front, 0.1);
    FISTS[i].to(q2, lowerDir, want);
    set(arm.bones[2], carry(v, w.copy(arm.toEnd).add(s[arm.end]), s[arm.end], s[arm.end], q2), q2);
    set(arm.bones[1], s[arm.joint], q.slerp(q2, 0.5));
  }
  for (const leg of LEGS) {
    fold(s, leg, qPelvis);
    leg.upper.to(q, upperDir, hinge);
    set(leg.bones[0], s[leg.root], q);
    leg.lower.to(q, lowerDir, hinge);
    set(leg.bones[1], s[leg.joint], q);
    const bend = Math.acos(Math.max(-1, Math.min(1, upperDir.dot(lowerDir))));
    set(leg.bones[2], s[leg.end], q.premultiply(q2.setFromAxisAngle(hinge, -bend * ANKLE)));
  }
}

/** The two halves of a limb and the axis it is folded about. */
function fold(s: Skeleton, l: Limb, trunk: THREE.Quaternion): void {
  upperDir.subVectors(s[l.joint], s[l.root]).normalize();
  lowerDir.subVectors(s[l.end], s[l.joint]).normalize();
  hinge.crossVectors(upperDir, lowerDir);
  // A straight limb folds about nothing in particular; lean on how it hangs
  // from the body until there is a bend to go by.
  const slack = Math.max(0, 0.3 - hinge.length());
  if (slack > 0) hinge.addScaledVector(w.copy(l.hinge).applyQuaternion(trunk), slack);
  if (hinge.lengthSq() < 1e-6) hinge.copy(l.hinge).applyQuaternion(trunk);
  hinge.normalize();
}

/** The joints of the model standing as it was made; for tests, and for measuring. */
export const standing = (): Skeleton => JOINTS.map((n) => S[n].clone());
