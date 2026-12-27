// The rider: an articulated figure driven entirely by a joint skeleton.
//
// Both modes write the same 16 joint positions and the mesh is rebuilt from
// them every frame:
//   - riding  -> forward kinematics from a pose (tuck, lean, punch)
//   - crashed -> a Verlet ragdoll solved against the road
//
// One render path for both is what makes the transition between them seamless.
//
// What hangs on the joints is a skinned model if there is one (ridermodel.ts),
// and otherwise the figure built from capsules further down.

import * as THREE from 'three';
import { makeLeatherTexture, makeHelmetTexture } from './textures';
import { clamp } from '../sim/mathx';
import { BIKE } from '../sim/config';
import { GRIP, HEADSTOCK, PEG, SEAT, STEER_AXIS } from './fit';
import { J, makeSkeleton, type JointName, type Skeleton } from './joints';
import { STANDING_JOINTS as BODY } from './riderbody';
import { createRiderFromModel } from './ridermodel';
import type { RiderHerd } from './fleet';

export { J, JOINTS, makeSkeleton, type JointName, type Skeleton } from './joints';

/** Rest lengths between connected joints, in metres. Also the ragdoll bones. */
export const BONES: [JointName, JointName][] = [
  ['pelvis', 'chest'],
  ['chest', 'neck'],
  ['neck', 'head'],
  ['chest', 'shoulderL'], ['shoulderL', 'elbowL'], ['elbowL', 'handL'],
  ['chest', 'shoulderR'], ['shoulderR', 'elbowR'], ['elbowR', 'handR'],
  ['pelvis', 'hipL'], ['hipL', 'kneeL'], ['kneeL', 'footL'],
  ['pelvis', 'hipR'], ['hipR', 'kneeR'], ['kneeR', 'footR'],
];

/** Extra links that stop the torso and hips folding in on themselves. */
export const BRACES: [JointName, JointName][] = [
  ['pelvis', 'neck'],
  ['shoulderL', 'shoulderR'],
  ['hipL', 'hipR'],
  ['shoulderL', 'pelvis'],
  ['shoulderR', 'pelvis'],
  ['hipL', 'chest'],
  ['hipR', 'chest'],
];

/** Bone lengths, off the body itself rather than any one pose of it. */
export const BONE_LENGTHS: number[] = BONES.map(([a, b]) => BODY[a].distanceTo(BODY[b]));
export const BRACE_LENGTHS: number[] = BRACES.map(([a, b]) => BODY[a].distanceTo(BODY[b]));

export interface RidingPose {
  /** 0 sitting upright, 1 flat on the tank. */
  tuck: number;
  /** -1..1, weight shifted off the inside of the bike. */
  lean: number;
  /** 0..1 sitting up and squaring off under the brakes. */
  brake: number;
  /** -1 left, 0 none, +1 right. */
  swingDir: number;
  /** 0..1 through the swing. */
  swing: number;
  /** How far the bars are turned, radians, so the hands go with them. */
  steer?: number;
  /** 0..1 off the bars altogether: spread wide, or `raised` 0..1 of the way over their head. */
  arms?: number;
  raised?: number;
}

const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);
const turn = new THREE.Quaternion();
const roll = new THREE.Quaternion();
const V = new THREE.Vector3();
const W = new THREE.Vector3();
const U = new THREE.Vector3();

/** Put a joint where the body puts it, given the joint it hangs from and a turn. */
function hang(out: Skeleton, name: JointName, from: JointName, q: THREE.Quaternion): void {
  out[J[name]].copy(BODY[name]).sub(BODY[from]).applyQuaternion(q).add(out[J[from]]);
}

/** Bent forward by `pitch` and tipped sideways by `tip`, both in radians. */
const bent = (pitch: number, tip: number): THREE.Quaternion =>
  turn.setFromAxisAngle(X, -pitch).premultiply(roll.setFromAxisAngle(Z, -tip));

type Limb = readonly [JointName, JointName, JointName];
const ARM: Record<1 | -1, Limb> = {
  1: ['shoulderR', 'elbowR', 'handR'],
  [-1]: ['shoulderL', 'elbowL', 'handL'],
};
const LEG: Record<1 | -1, Limb> = {
  1: ['hipR', 'kneeR', 'footR'],
  [-1]: ['hipL', 'kneeL', 'footL'],
};

/**
 * Bend a limb so that it ends where it is asked to: the elbow or knee goes
 * wherever the two bones allow, on the side `pole` points to. An end that is out
 * of reach is brought back to where the limb gives out.
 */
function reach(out: Skeleton, limb: Limb, pole: THREE.Vector3): void {
  const root = out[J[limb[0]]];
  const joint = out[J[limb[1]]];
  const end = out[J[limb[2]]];
  const a = BODY[limb[0]].distanceTo(BODY[limb[1]]);
  const b = BODY[limb[1]].distanceTo(BODY[limb[2]]);
  V.subVectors(end, root);
  const d = clamp(V.length(), Math.abs(a - b) + 0.01, (a + b) * 0.995);
  V.normalize();
  end.copy(root).addScaledVector(V, d);
  const along = (a * a - b * b + d * d) / (2 * d);
  W.copy(pole).addScaledVector(V, -pole.dot(V)).normalize();
  joint.copy(root).addScaledVector(V, along)
    .addScaledVector(W, Math.sqrt(Math.max(0, a * a - along * along)));
}

/**
 * The ankle, from the peg: the ball of the foot is on the bar, so the joint is a
 * sole's depth above it and most of a boot's length behind.
 */
const ANKLE = new THREE.Vector3(0.008, 0.135, 0.085);
/** Bent forward this much at a cruise; a tuck folds down and the brakes sit up. */
const CROUCH = 0.62;

/** Write the riding pose into `out`, in the space of the seat. */
export function poseRiding(out: Skeleton, p: RidingPose): Skeleton {
  const free = p.arms ?? 0;
  // Nobody lets go of the bars lying on the tank.
  const tuck = clamp(p.tuck - p.brake * 1.3, -0.75, 1) * (1 - free) - 0.75 * free;
  const down = Math.max(0, tuck);
  const shift = p.lean;
  const swinging = p.swing > 0 && p.swingDir !== 0;
  const OUT = 0.42;
  const phase = p.swing < OUT ? p.swing / OUT : 1 - (p.swing - OUT) / (1 - OUT);
  const thrown = swinging ? Math.sin(clamp(phase, 0, 1) * Math.PI * 0.5) : 0;
  const lunge = thrown * p.swingDir;

  // --- the trunk: folds down behind the screen as the speed comes up, slides
  // off the inside of the seat in a corner, and goes with a punch ------------
  const pitch = CROUCH + tuck * 0.3;
  const tip = shift * 0.2 + lunge * 0.3;
  out[J.pelvis].set(shift * 0.1, -Math.abs(shift) * 0.012, 0.02 + down * 0.06);
  hang(out, 'hipL', 'pelvis', bent(0, tip * 0.4));
  hang(out, 'hipR', 'pelvis', turn);
  hang(out, 'chest', 'pelvis', bent(pitch, tip));
  hang(out, 'neck', 'chest', bent(pitch + 0.2, tip * 1.2));
  hang(out, 'shoulderL', 'chest', turn);
  hang(out, 'shoulderR', 'chest', turn);
  // Eyes near enough level: the head is held up against the lean of the bike.
  hang(out, 'head', 'neck', bent(down * 0.2 - 0.12, lunge * 0.2 - shift * BIKE.leanMax * 0.45));

  for (const side of [-1, 1] as const) {
    // --- hands on the bars, wherever the bars are --------------------------
    const hand = out[J[ARM[side][2]]].copy(GRIP).setX(GRIP.x * side).sub(HEADSTOCK)
      .applyAxisAngle(STEER_AXIS, p.steer ?? 0).add(HEADSTOCK).sub(SEAT);
    if (swinging && side === p.swingDir) {
      // Off the bar, up past the shoulder and out: a curve through all three.
      const shoulder = out[J[ARM[side][0]]];
      U.copy(shoulder).add(V.set(side * 0.2, 0.1, 0.02));
      W.copy(shoulder).add(V.set(side * 0.6, 0.03, -0.16));
      hand.multiplyScalar((1 - thrown) ** 2).addScaledVector(U, 2 * thrown * (1 - thrown))
        .addScaledVector(W, thrown * thrown);
    }
    if (free > 0) {
      const up = p.raised ?? 0;
      const shoulder = out[J[ARM[side][0]]];
      hand.lerp(U.copy(shoulder).add(V.set(side * (0.56 - 0.3 * up), 0.07 + 0.43 * up, 0.04 - 0.08 * up)), free);
    }
    // Elbows out and down, tucked in a little as they get behind the screen.
    reach(out, ARM[side], U.set(side * (0.95 - down * 0.25), -0.7, 0.25));

    // --- boots on the pegs, knees on the tank ------------------------------
    out[J[LEG[side][2]]].copy(PEG).add(ANKLE).setX((PEG.x + ANKLE.x) * side).sub(SEAT);
    // The knee on the inside of the corner comes out to feel for the road.
    const inside = Math.max(0, shift * side);
    reach(out, LEG[side], U.set(side * (0.26 + inside * 1.1), 0.35, -1));
  }
  return out;
}

const SITTING: RidingPose = { tuck: 0, lean: 0, brake: 0, swingDir: 0, swing: 0 };

/** Sat on the bike with nothing much happening. */
export function restSkeleton(out: Skeleton = makeSkeleton()): Skeleton {
  return poseRiding(out, SITTING);
}

// ============================== the mesh ==============================

interface SegmentSpec {
  from: JointName;
  to: JointName;
  /** Capsule radius. Rounded ends overlap into the next limb, so the body
   *  reads as one continuous surface instead of a stack of parts. */
  r: number;
  /** Cross-section scaling: a torso is wide and shallow, not round. */
  sx?: number;
  sz?: number;
  material: 'leather' | 'boot' | 'glove';
}

const SEGMENTS: SegmentSpec[] = [
  // Torso: shoulder-wide, shallow front-to-back, tapering to the waist.
  { from: 'pelvis', to: 'chest', r: 0.125, sx: 1.42, sz: 0.72, material: 'leather' },
  { from: 'chest', to: 'neck', r: 0.078, sx: 1.25, sz: 0.9, material: 'leather' },
  // Shoulders filled by a capsule spanning the yoke.
  { from: 'shoulderL', to: 'shoulderR', r: 0.088, sx: 1, sz: 0.82, material: 'leather' },
  { from: 'shoulderL', to: 'elbowL', r: 0.052, material: 'leather' },
  { from: 'elbowL', to: 'handL', r: 0.043, material: 'leather' },
  { from: 'shoulderR', to: 'elbowR', r: 0.052, material: 'leather' },
  { from: 'elbowR', to: 'handR', r: 0.043, material: 'leather' },
  // Hips joined so the pelvis reads as one mass.
  { from: 'hipL', to: 'hipR', r: 0.09, sz: 0.88, material: 'leather' },
  { from: 'hipL', to: 'kneeL', r: 0.076, material: 'leather' },
  { from: 'kneeL', to: 'footL', r: 0.057, material: 'boot' },
  { from: 'hipR', to: 'kneeR', r: 0.076, material: 'leather' },
  { from: 'kneeR', to: 'footR', r: 0.057, material: 'boot' },
];

/** Rest length of each segment, used to size its capsule once. */
const SEGMENT_REST: number[] = (() => {
  const rest = restSkeleton();
  return SEGMENTS.map((s) => Math.max(0.05, rest[J[s.from]].distanceTo(rest[J[s.to]])));
})();

export interface RiderRig {
  root: THREE.Group;
  /** Live joint positions; write these then call `apply()`. */
  skeleton: Skeleton;
  apply(): void;
  setClubVisible(visible: boolean, dir: number): void;
  dispose(): void;
}

const UP = new THREE.Vector3(0, 1, 0);
const tmpDir = new THREE.Vector3();
const tmpMid = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();

export function createRiderRig(colour: number, accent = 0xf0f0ea, kind = 'rival', model: RiderHerd | null = null): RiderRig {
  if (model) return createRiderFromModel(model, colour, kind, restSkeleton());
  const root = new THREE.Group();
  root.name = 'rider';

  const leatherTex = makeLeatherTexture(
    kind === 'cop' ? 0x1b2436 : colour,
    kind === 'cop' ? 0xdfe4ea : accent,
  );
  const helmetTex = makeHelmetTexture(
    kind === 'cop' ? 0xf2f4f7 : colour,
    kind === 'cop' ? 0x1b2436 : accent,
  );

  const leather = new THREE.MeshStandardMaterial({
    map: leatherTex, roughness: 0.38, metalness: 0.05, envMapIntensity: 0.9,
  });
  const boot = new THREE.MeshStandardMaterial({ color: 0x14161b, roughness: 0.55 });
  const glove = new THREE.MeshStandardMaterial({ color: 0x1b1e25, roughness: 0.6 });
  const helmetMat = new THREE.MeshStandardMaterial({
    map: helmetTex, roughness: 0.16, metalness: 0.25,
  });
  const materials: Record<SegmentSpec['material'], THREE.Material> = { leather, boot, glove };

  const skeleton = restSkeleton();
  const meshes: THREE.Mesh[] = [];
  const geometries: THREE.BufferGeometry[] = [];

  // Limb segments are capsules sized to their rest length. Because the rounded
  // ends push into the neighbouring limb, the joints close themselves up and
  // the figure reads as one body rather than a bolted-together dummy.
  SEGMENTS.forEach((spec, i) => {
    const straight = Math.max(0.02, SEGMENT_REST[i] - spec.r * 2);
    const geo = new THREE.CapsuleGeometry(spec.r, straight, 6, 14);
    const mesh = new THREE.Mesh(geo, materials[spec.material]);
    mesh.castShadow = true;
    root.add(mesh);
    meshes.push(mesh);
    geometries.push(geo);
  });

  // Hands and feet, which do need their own shapes.
  const extremities: { joint: JointName; mesh: THREE.Mesh }[] = [];
  const gloveGeo = new THREE.SphereGeometry(0.047, 10, 8);
  for (const joint of ['handL', 'handR'] as JointName[]) {
    const mesh = new THREE.Mesh(gloveGeo, glove);
    mesh.scale.set(1, 1.15, 0.85);
    mesh.castShadow = true;
    root.add(mesh);
    extremities.push({ joint, mesh });
  }
  geometries.push(gloveGeo);

  // Helmet + visor.
  const helmetGeo = new THREE.SphereGeometry(0.122, 18, 14);
  const helmet = new THREE.Mesh(helmetGeo, helmetMat);
  helmet.castShadow = true;
  root.add(helmet);
  geometries.push(helmetGeo);

  // Shoulder armour humps, which do a lot for the silhouette.
  const humpGeo = new THREE.SphereGeometry(0.05, 8, 6);
  const humps: { joint: JointName; mesh: THREE.Mesh }[] = [];
  for (const joint of ['shoulderL', 'shoulderR'] as JointName[]) {
    const mesh = new THREE.Mesh(humpGeo, leather);
    // Armour pad: wide, flat, hugging the shoulder.
    mesh.scale.set(1.15, 0.7, 1.0);
    mesh.castShadow = true;
    root.add(mesh);
    humps.push({ joint, mesh });
  }
  geometries.push(humpGeo);

  // Boots: a blocky toe so the feet read as boots on the pegs.
  const bootGeo = new THREE.BoxGeometry(0.085, 0.065, 0.18);
  const boots: { joint: JointName; mesh: THREE.Mesh }[] = [];
  for (const joint of ['footL', 'footR'] as JointName[]) {
    const mesh = new THREE.Mesh(bootGeo, boot);
    mesh.castShadow = true;
    root.add(mesh);
    boots.push({ joint, mesh });
  }
  geometries.push(bootGeo);

  // Club, carried in whichever hand is swinging.
  const clubGeo = new THREE.CylinderGeometry(0.032, 0.05, 0.6, 7);
  const clubMat = new THREE.MeshStandardMaterial({
    color: kind === 'cop' ? 0x12161d : 0x6b4a2a,
    roughness: 0.7,
  });
  const club = new THREE.Mesh(clubGeo, clubMat);
  club.castShadow = true;
  club.visible = false;
  root.add(club);
  geometries.push(clubGeo);
  let clubDir = 1;

  function apply(): void {
    // Segments: point each cylinder from one joint to the next.
    SEGMENTS.forEach((spec, i) => {
      const a = skeleton[J[spec.from]];
      const b = skeleton[J[spec.to]];
      const mesh = meshes[i];
      tmpDir.subVectors(b, a);
      const len = tmpDir.length() || 0.0001;
      tmpMid.addVectors(a, b).multiplyScalar(0.5);
      mesh.position.copy(tmpMid);
      tmpQuat.setFromUnitVectors(UP, tmpDir.divideScalar(len));
      mesh.quaternion.copy(tmpQuat);
      // Scale only along the bone, relative to the length it was built at.
      mesh.scale.set(spec.sx ?? 1, len / SEGMENT_REST[i], spec.sz ?? 1);
    });

    for (const e of extremities) e.mesh.position.copy(skeleton[J[e.joint]]);

    // Head sits just past the neck, along the neck->head direction.
    const neck = skeleton[J.neck];
    const head = skeleton[J.head];
    helmet.position.copy(head);
    tmpDir.subVectors(head, neck).normalize();
    tmpQuat.setFromUnitVectors(UP, tmpDir);
    helmet.quaternion.copy(tmpQuat);

    for (const hump of humps) {
      hump.mesh.position.copy(skeleton[J[hump.joint]]);
      hump.mesh.position.y += 0.025;
      hump.mesh.quaternion.copy(helmet.quaternion);
    }

    // Boots point along the shin, toes forward.
    for (const b of boots) {
      const foot = skeleton[J[b.joint]];
      const knee = skeleton[J[b.joint === 'footL' ? 'kneeL' : 'kneeR']];
      b.mesh.position.copy(foot);
      tmpDir.subVectors(foot, knee).normalize();
      tmpQuat.setFromUnitVectors(UP, tmpDir);
      b.mesh.quaternion.copy(tmpQuat);
      b.mesh.translateZ(0.05);
    }

    if (club.visible) {
      const hand = skeleton[J[clubDir > 0 ? 'handR' : 'handL']];
      const elbow = skeleton[J[clubDir > 0 ? 'elbowR' : 'elbowL']];
      club.position.copy(hand);
      tmpDir.subVectors(hand, elbow).normalize();
      tmpQuat.setFromUnitVectors(UP, tmpDir);
      club.quaternion.copy(tmpQuat);
      club.translateY(0.24);
    }
  }

  apply();

  return {
    root,
    skeleton,
    apply,
    setClubVisible(visible, dir) {
      club.visible = visible;
      clubDir = dir >= 0 ? 1 : -1;
    },
    dispose() {
      for (const g of geometries) g.dispose();
      leather.dispose();
      boot.dispose();
      glove.dispose();
      helmetMat.dispose();
      clubMat.dispose();
      leatherTex.dispose();
      helmetTex.dispose();
    },
  };
}

/** Both hands where they can be seen, for somebody already on their feet. */
export function surrender(out: Skeleton): Skeleton {
  for (const side of [-1, 1] as const) {
    out[J[ARM[side][2]]].copy(out[J[ARM[side][0]]]).add(V.set(side * 0.2, 0.42, 0));
    reach(out, ARM[side], U.set(side, 0, 0.1));
  }
  return out;
}

/**
 * Getting up and running back to the bike. Positions are heights above the
 * road, so the rig root sits on the ground rather than at the hips.
 * `t` blends from a crouch (just picked themselves up) to fully upright.
 */
export function poseRunning(out: Skeleton, phase: number, t = 1): Skeleton {
  const up = clamp(t, 0, 1);
  const mix = (crouched: number, stood: number): number => crouched + (stood - crouched) * up;
  // Phase zero is somebody standing still, which would otherwise be mid-stride.
  const stride = clamp(phase * 2, 0, 1);
  const bob = Math.abs(Math.cos(phase)) * 0.035 * up * stride;
  const pitch = mix(1.05, 0.08 + stride * 0.16);

  out[J.pelvis].set(0, mix(0.5, 0.95 - stride * 0.03) + bob, mix(0.12, 0));
  hang(out, 'hipL', 'pelvis', bent(0, 0));
  hang(out, 'hipR', 'pelvis', turn);
  hang(out, 'chest', 'pelvis', bent(pitch, 0));
  hang(out, 'neck', 'chest', bent(pitch * 1.15, 0));
  hang(out, 'shoulderL', 'chest', turn);
  hang(out, 'shoulderR', 'chest', turn);
  hang(out, 'head', 'neck', bent(pitch * 0.35, 0));

  for (const side of [-1, 1] as const) {
    const own = phase + (side < 0 ? 0 : Math.PI);
    const swing = Math.sin(own) * up * stride;
    // The foot comes forward through the air and goes back along the ground.
    const lift = Math.max(0, Math.cos(own)) * 0.26 * up * stride;
    out[J[LEG[side][2]]].set(side * 0.125, 0.11 + lift, 0.02 - swing * 0.38 + lift * 0.3);
    reach(out, LEG[side], U.set(side * 0.15, 0, -1));

    // Arms bent and pumping against the legs, or hanging if there is no stride.
    out[J[ARM[side][2]]].copy(out[J[ARM[side][0]]]).add(V.set(
      side * mix(0.02, 0.05),
      mix(-0.5, -0.56 + stride * 0.24),
      mix(-0.12, -0.06 - stride * 0.16) + swing * 0.26,
    ));
    reach(out, ARM[side], U.set(side * 0.35, -0.15, 1));
  }
  return out;
}
