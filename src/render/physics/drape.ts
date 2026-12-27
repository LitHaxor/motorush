// Hangs somebody off the street on the sixteen joints everything here falls by.
//
// The crowd is skinned to twenty bones and animated with turns. A ragdoll is
// joint positions and nothing else. This works out the one from the other for a
// body of any proportions: each limb is turned to lie along its two joints and
// wound to suit the way it is folded, and the trunk goes by the lines across the
// hips and the shoulders. A bone's matrix is how far that part has moved from
// where the model was made, which is what the skin is written in.

import * as THREE from 'three';
import { J, makeSkeleton, type JointName, type Skeleton } from '../joints';

/** Which bone each joint is at, on the left; the right is the same. */
const LIMBS = [
  { bones: ['arm', 'forearm', 'hand'], joints: ['shoulder', 'elbow', 'hand'] },
  { bones: ['thigh', 'calf', 'foot'], joints: ['hip', 'knee', 'foot'] },
] as const;
/** From the bone at the base of the skull up to the middle of the head. */
const SKULL = 0.09;
/** They were made facing the other way from everything else on the road. */
const ABOUT = new THREE.Matrix4().makeRotationY(Math.PI);

interface Limb {
  bones: [number, number, number];
  joints: [number, number, number];
  /** How it lies as made: along each half, and the line it folds about. */
  upper: THREE.Vector3;
  lower: THREE.Vector3;
  hinge: THREE.Vector3;
  /** And the line it would, if held too straight to tell. */
  natural: THREE.Vector3;
}

const x = new THREE.Vector3();
const y = new THREE.Vector3();
const z = new THREE.Vector3();
const was = new THREE.Matrix4();
const is = new THREE.Matrix4();

function basis(out: THREE.Matrix4, along: THREE.Vector3, side: THREE.Vector3): THREE.Matrix4 {
  y.copy(along).normalize();
  x.copy(side).addScaledVector(y, -side.dot(y));
  if (x.lengthSq() < 1e-8) x.set(y.y, -y.x, 0.01).addScaledVector(y, -0.01 * y.z);
  x.normalize();
  return out.makeBasis(x, y, z.crossVectors(x, y));
}

/** The turn that carries one pair of lines on to another. */
function turnTo(
  out: THREE.Quaternion, along: THREE.Vector3, side: THREE.Vector3, nowAlong: THREE.Vector3, nowSide: THREE.Vector3,
): THREE.Quaternion {
  basis(was, along, side).transpose();
  return out.setFromRotationMatrix(basis(is, nowAlong, nowSide).multiply(was));
}

/** The line a limb is folded about, given both halves of it and what to go by if it is not. */
function foldOf(out: THREE.Vector3, upper: THREE.Vector3, lower: THREE.Vector3, natural: THREE.Vector3): THREE.Vector3 {
  out.crossVectors(upper, lower);
  out.addScaledVector(natural, Math.max(0, 0.3 - out.length()));
  return out.lengthSq() < 1e-6 ? out.copy(natural) : out;
}

const a = new THREE.Vector3();
const b = new THREE.Vector3();
const side = new THREE.Vector3();
const hinge = new THREE.Vector3();
const hips = new THREE.Quaternion();
const chest = new THREE.Quaternion();
const q = new THREE.Quaternion();
const shift = new THREE.Vector3();
const ONE = new THREE.Vector3(1, 1, 1);

export class Drape {
  /** Where the sixteen joints are in the body as it was made, but facing our way. */
  readonly standing: Skeleton = makeSkeleton();
  private readonly at: THREE.Vector3[];
  private readonly limbs: Limb[] = [];

  /** `inverses` are the skeleton's: from the model as made into each bone's own space. */
  constructor(private readonly names: readonly string[], inverses: readonly THREE.Matrix4[]) {
    this.at = inverses.map((m) =>
      new THREE.Vector3().setFromMatrixPosition(m.clone().invert()).applyMatrix4(ABOUT));
    const s = this.standing;
    const put = (joint: JointName, bone: string): void => { s[J[joint]].copy(this.at[this.index(bone)]); };
    put('chest', 'spine2');
    put('neck', 'neck');
    put('head', 'head');
    s[J.head].y += SKULL;
    for (const lr of ['L', 'R'] as const) {
      for (const { bones, joints } of LIMBS) {
        bones.forEach((bone, i) => put(`${joints[i]}${lr}` as JointName, `${bone}${lr}`));
        const [root, mid, end] = joints.map((n) => J[`${n}${lr}` as JointName]) as [number, number, number];
        const upper = s[mid].clone().sub(s[root]).normalize();
        const lower = s[end].clone().sub(s[mid]).normalize();
        // A knee is as good as straight as made, but is known to fold back.
        const natural = bones[0] === 'arm' ? upper.clone().cross(lower).normalize() : new THREE.Vector3(-1, 0, 0);
        this.limbs.push({
          bones: bones.map((n) => this.index(`${n}${lr}`)) as [number, number, number],
          joints: [root, mid, end], upper, lower, natural,
          hinge: foldOf(new THREE.Vector3(), upper, lower, natural),
        });
      }
    }
    s[J.pelvis].addVectors(s[J.hipL], s[J.hipR]).multiplyScalar(0.5);
  }

  private index(name: string): number {
    const i = this.names.indexOf(name);
    if (i < 0) throw new Error(`a body with no ${name}`);
    return i;
  }

  /** Where each joint is, given what every bone is doing. The other way about. */
  read(out: Skeleton, bone: (i: number, into: THREE.Matrix4) => THREE.Matrix4): void {
    const s = this.standing;
    // Told in the model's own space, so it is turned to face its way first.
    const from = (joint: number, i: number): void => {
      out[joint].copy(s[joint]).applyMatrix4(ABOUT).applyMatrix4(bone(i, is));
    };
    from(J.pelvis, this.index('pelvis'));
    from(J.chest, this.index('spine2'));
    from(J.neck, this.index('neck'));
    from(J.head, this.index('head'));
    for (const { bones, joints } of this.limbs) for (let i = 0; i < 3; i++) from(joints[i], bones[i]);
  }

  /** Every bone's matrix for these joints, measured from `origin`. */
  solve(pose: Skeleton, origin: THREE.Vector3, out: readonly THREE.Matrix4[]): void {
    const s = this.standing;
    /** Rigid with a joint of the standing body that is now at one of the pose's. */
    const set = (bone: number, joint: number, turn: THREE.Quaternion): void => {
      shift.copy(s[joint]).applyQuaternion(turn).negate().add(pose[joint]).sub(origin);
      out[bone].compose(shift, turn, ONE).multiply(ABOUT);
    };

    a.subVectors(s[J.chest], s[J.pelvis]);
    b.subVectors(pose[J.chest], pose[J.pelvis]);
    side.subVectors(pose[J.hipR], pose[J.hipL]);
    turnTo(hips, a, RIGHT, b, side);
    a.subVectors(s[J.neck], s[J.chest]);
    b.subVectors(pose[J.neck], pose[J.chest]);
    side.subVectors(pose[J.shoulderR], pose[J.shoulderL]);
    turnTo(chest, a, RIGHT, b, side);
    set(this.index('pelvis'), J.pelvis, hips);
    set(this.index('spine'), J.pelvis, q.copy(hips).slerp(chest, 0.3));
    set(this.index('spine1'), J.chest, q.copy(hips).slerp(chest, 0.65));
    set(this.index('spine2'), J.chest, chest);
    set(this.index('neck'), J.neck, chest);
    set(this.index('clavicleL'), J.shoulderL, chest);
    set(this.index('clavicleR'), J.shoulderR, chest);
    a.subVectors(s[J.head], s[J.neck]);
    b.subVectors(pose[J.head], pose[J.neck]);
    set(this.index('head'), J.neck, turnTo(q, a, RIGHT, b, side));

    for (const l of this.limbs) {
      const [root, mid, end] = l.joints;
      a.subVectors(pose[mid], pose[root]).normalize();
      b.subVectors(pose[end], pose[mid]).normalize();
      side.copy(l.natural).applyQuaternion(root === J.hipL || root === J.hipR ? hips : chest);
      foldOf(hinge, a, b, side);
      set(l.bones[0], root, turnTo(q, l.upper, l.hinge, a, hinge));
      set(l.bones[1], mid, turnTo(q, l.lower, l.hinge, b, hinge));
      set(l.bones[2], end, q);
    }
  }
}

const RIGHT = new THREE.Vector3(1, 0, 0);
