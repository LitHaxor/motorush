// A body that has come off a motorcycle, or been hit by one.
//
// Eleven pieces with real joints between them: a knee is a hinge that will not
// go forwards, a hip swings in a cone and twists a little. It is posed from,
// and read back as, the same sixteen joint positions every figure in the game
// is drawn from, so it neither knows nor cares what is wearing them.

import type Jolt from 'jolt-physics/wasm';
import * as THREE from 'three';
import { J as AT, JOINTS, type JointName, type Skeleton } from '../rider';
import {
  JOINT_SPECS, LEATHER_FRICTION, PARTS, PART_INDEX, PART_SPECS, type HingeSpec, type PartName,
} from './bodies';
import { LAYER, real, STEP, type PhysicsWorld, type Solid, type Tag } from './engine';
import { HingeLimit, SwingLimit } from './joints';

type Limb = 'upperArm' | 'forearm' | 'thigh' | 'shin';

/** How somebody is put together, taken off a pose of them. */
export interface Build {
  /** Where the trunk's joints are, up the spine from the pelvis. */
  hip: THREE.Vector3;
  chest: THREE.Vector3;
  shoulder: THREE.Vector3;
  neck: THREE.Vector3;
  head: THREE.Vector3;
  lengths: Record<Limb, number>;
}

/** Axes with y up the spine and x to the person's right. */
function spineFrame(pose: Skeleton, across: [JointName, JointName], out: THREE.Matrix4): void {
  const y = new THREE.Vector3().subVectors(pose[AT.chest], pose[AT.pelvis]).normalize();
  const x = new THREE.Vector3().subVectors(pose[AT[across[1]]], pose[AT[across[0]]]);
  x.addScaledVector(y, -x.dot(y)).normalize();
  out.makeBasis(x, y, new THREE.Vector3().crossVectors(x, y));
}

/** Measure somebody up. Left and right are taken to match. */
export function measure(pose: Skeleton): Build {
  const frame = new THREE.Matrix4();
  spineFrame(pose, ['hipL', 'hipR'], frame);
  const inverse = frame.clone().transpose();
  const local = (n: JointName): THREE.Vector3 =>
    pose[AT[n]].clone().sub(pose[AT.pelvis]).applyMatrix4(inverse);
  const apart = (a: JointName, b: JointName): number => pose[AT[a]].distanceTo(pose[AT[b]]);
  return {
    hip: local('hipR'),
    chest: local('chest'),
    shoulder: local('shoulderR'),
    neck: local('neck'),
    head: local('head'),
    lengths: {
      upperArm: apart('shoulderR', 'elbowR'),
      forearm: apart('elbowR', 'handR'),
      thigh: apart('hipR', 'kneeR'),
      shin: apart('kneeR', 'footR'),
    },
  };
}

const limbOf = (part: PartName): Limb | null =>
  (part === 'pelvis' || part === 'torso' || part === 'head' ? null : part.slice(0, -1) as Limb);
const sideOf = (part: PartName): -1 | 1 => (part.endsWith('L') ? -1 : 1);

/** Which piece each drawn joint rides on, and where on it. */
interface Rider { part: number; at: THREE.Vector3 }

/** Launch spins past this are a blur, and tear at the joints. */
const MAX_SPIN = 14;
/**
 * Passes the solver makes at putting bent joints straight each step. More than
 * Jolt's own two is worth it for somebody being watched; in a heap of ten, where
 * it is most of the cost, nobody could say which had it.
 */
const PASSES = 4;
const PASSES_IN_A_CROWD = 2;

/** What stops each joint going too far, as drawn. The pelvis has none. */
const LIMITS = PARTS.map((part) => {
  if (part === 'pelvis') return null;
  const spec = JOINT_SPECS[part];
  return spec.kind === 'hinge' ? new HingeLimit(spec) : new SwingLimit(spec, limbOf(part) ? -1 : 1);
});

const NOWHERE = new THREE.Vector3();
const X = new THREE.Vector3(1, 0, 0);
const q = new THREE.Quaternion();
const m = new THREE.Matrix4();
const a = new THREE.Vector3();
const b = new THREE.Vector3();
const c = new THREE.Vector3();
const d = new THREE.Vector3();

export class Person {
  readonly parts: Solid[] = [];
  private readonly joints: Jolt.TwoBodyConstraint[] = [];
  /** Joint positions in the frame of the piece they belong to. */
  private readonly riders: Rider[] = [];
  /** Where each piece is hung from, in its own frame and in its parent's. */
  private readonly hang: { own: THREE.Vector3; parent: THREE.Vector3 }[] = [];
  private readonly at = PARTS.map(() => new THREE.Vector3());
  private readonly turn = PARTS.map(() => new THREE.Quaternion());
  /** The same with every joint within its range, which is what gets drawn. */
  private readonly shownAt = PARTS.map(() => new THREE.Vector3());
  private readonly shownTurn = PARTS.map(() => new THREE.Quaternion());
  /** Furthest any joint was past its range at the last step, in radians. */
  overbent = 0;
  /** Launch pose minus the one the body can actually make, let go of quickly. */
  private readonly slack = JOINTS.map(() => new THREE.Vector3());
  private slackLeft = 0;
  private readonly waist: number;
  private readonly group: Jolt.CollisionGroup;

  active = false;
  /** Seconds since they came off. */
  age = 0;

  constructor(
    private readonly world: PhysicsWorld,
    private readonly build: Build,
    readonly tag: Tag,
    filter: Jolt.GroupFilterTable,
    groupId: number,
  ) {
    const { J } = world;
    this.waist = build.chest.y * 0.4;
    this.group = new J.CollisionGroup(filter, groupId, 0);
    PARTS.forEach((part, i) => {
      this.group.SetSubGroupID(i);
      const { shape, hung } = this.shapeOf(part);
      this.hang.push(hung);
      this.parts.push(world.solid({
        shape,
        layer: LAYER.thrown,
        motion: 'loose',
        // One piece of them is enough to raise the dust.
        tag: part === 'torso' ? tag : { ...tag, listen: false },
        mass: PART_SPECS[part].mass,
        friction: LEATHER_FRICTION,
        restitution: 0.08,
        linearDamping: 0.03,
        angularDamping: 0.35,
        swept: part === 'pelvis' || part === 'torso' || part === 'head',
        group: this.group,
      }));
    });
    for (const part of PARTS) if (part !== 'pelvis') this.join(part);
    for (const name of JOINTS) this.riders.push(this.ride(name));
  }

  /** A piece's shape, and the joint it hangs from seen from each side. */
  private shapeOf(part: PartName): { shape: Jolt.Shape; hung: { own: THREE.Vector3; parent: THREE.Vector3 } } {
    const { world, build, waist } = this;
    const spec = PART_SPECS[part];
    const limb = limbOf(part);
    if (part === 'pelvis') {
      return {
        shape: world.box(0.15, 0.1, 0.105),
        hung: { own: new THREE.Vector3(), parent: new THREE.Vector3() },
      };
    }
    if (part === 'torso') {
      // From the waist to the top of the shoulders, centred on itself.
      const half = (build.shoulder.y + 0.05 - waist) / 2;
      return {
        shape: world.box(0.165, half, 0.115),
        hung: { own: new THREE.Vector3(0, -half, 0), parent: new THREE.Vector3(0, waist, 0) },
      };
    }
    if (part === 'head') {
      const reach = build.head.distanceTo(build.neck);
      return {
        shape: world.capsule(0, spec.radius),
        hung: { own: new THREE.Vector3(0, -reach, 0), parent: this.onTorso(build.neck) },
      };
    }
    const length = build.lengths[limb!] + spec.beyond;
    const half = Math.max(0, length / 2 - spec.radius * 0.6);
    const parent = limb === 'upperArm' ? this.onTorso(build.shoulder)
      : limb === 'thigh' ? build.hip.clone()
        : new THREE.Vector3(0, this.tipOf(limb === 'forearm' ? 'upperArm' : 'thigh'), 0);
    if (limb === 'upperArm' || limb === 'thigh') parent.x = Math.abs(parent.x) * sideOf(part);
    return {
      shape: world.capsule(half, spec.radius),
      hung: { own: new THREE.Vector3(0, length / 2, 0), parent },
    };
  }

  /** The far joint of a limb, up or down its own axis from the middle. */
  private tipOf(limb: Limb): number {
    const spec = PART_SPECS[`${limb}R`];
    const length = this.build.lengths[limb] + spec.beyond;
    return length / 2 - this.build.lengths[limb];
  }

  /** A spine position, seen from the middle of the torso. */
  private onTorso(p: THREE.Vector3): THREE.Vector3 {
    const half = (this.build.shoulder.y + 0.05 - this.waist) / 2;
    return new THREE.Vector3(p.x, p.y - this.waist - half, p.z);
  }

  private ride(name: JointName): Rider {
    const { build } = this;
    const on = (part: PartName, at: THREE.Vector3): Rider => ({ part: PART_INDEX[part], at });
    const side = name.endsWith('L') ? -1 : 1;
    const flip = (p: THREE.Vector3): THREE.Vector3 => p.setX(Math.abs(p.x) * side);
    switch (name) {
      case 'pelvis': return on('pelvis', new THREE.Vector3());
      case 'hipL': case 'hipR': return on('pelvis', flip(build.hip.clone()));
      case 'chest': return on('torso', this.onTorso(build.chest));
      case 'neck': return on('torso', this.onTorso(build.neck));
      case 'shoulderL': case 'shoulderR': return on('torso', flip(this.onTorso(build.shoulder)));
      case 'head': return on('head', new THREE.Vector3());
      default: {
        const limb: Limb = name.startsWith('elbow') ? 'upperArm' : name.startsWith('hand') ? 'forearm'
          : name.startsWith('knee') ? 'thigh' : 'shin';
        return on(`${limb}${side < 0 ? 'L' : 'R'}`, new THREE.Vector3(0, this.tipOf(limb), 0));
      }
    }
  }

  private join(part: Exclude<PartName, 'pelvis'>): void {
    const { J, v1 } = this.world;
    const spec = JOINT_SPECS[part];
    const { own, parent } = this.hang[PART_INDEX[part]];
    const one = this.parts[PART_INDEX[PART_SPECS[part].parent!]].body;
    const two = this.parts[PART_INDEX[part]].body;
    const set = (v: Jolt.Vec3, p: { x: number; y: number; z: number }): Jolt.Vec3 => {
      v.Set(p.x, p.y, p.z);
      return v;
    };

    let settings: Jolt.TwoBodyConstraintSettings;
    if (spec.kind === 'hinge') {
      const s = new J.HingeConstraintSettings();
      s.mSpace = J.EConstraintSpace_LocalToBodyCOM;
      s.mPoint1.Set(parent.x, parent.y, parent.z);
      s.mPoint2.Set(own.x, own.y, own.z);
      const axis = { x: -spec.fold, y: 0, z: 0 };
      const down = { x: 0, y: -1, z: 0 };
      s.mHingeAxis1 = set(v1, axis);
      s.mHingeAxis2 = set(v1, axis);
      s.mNormalAxis1 = set(v1, down);
      s.mNormalAxis2 = set(v1, down);
      s.mLimitsMin = spec.min;
      s.mLimitsMax = spec.max;
      s.mMaxFrictionTorque = spec.stiffness;
      settings = s;
    } else {
      const s = new J.SwingTwistConstraintSettings();
      s.mSpace = J.EConstraintSpace_LocalToBodyCOM;
      s.mPosition1.Set(parent.x, parent.y, parent.z);
      s.mPosition2.Set(own.x, own.y, own.z);
      // Trunk pieces point up the spine, limbs point down.
      const points = { x: 0, y: limbOf(part) ? -1 : 1, z: 0 };
      const centre = new THREE.Vector3(...spec.centre).normalize();
      const across = X.clone().addScaledVector(centre, -centre.x).normalize();
      s.mTwistAxis1 = set(v1, centre);
      s.mPlaneAxis1 = set(v1, across);
      s.mTwistAxis2 = set(v1, points);
      s.mPlaneAxis2 = set(v1, X);
      // Named for the direction the limb goes, not the axis it turns about:
      // `Normal` is how far it leaves the plane that contains `across`.
      s.mNormalHalfConeAngle = spec.flex;
      s.mPlaneHalfConeAngle = spec.side;
      s.mTwistMinAngle = -spec.twist;
      s.mTwistMaxAngle = spec.twist;
      s.mMaxFrictionTorque = spec.stiffness;
      settings = s;
    }
    settings.mNumPositionStepsOverride = PASSES;
    const joint = settings.Create(one, two);
    joint.AddRef();
    J.destroy(settings);
    this.joints.push(J.castObject(
      joint, spec.kind === 'hinge' ? J.HingeConstraint : J.SwingTwistConstraint,
    ) as unknown as Jolt.TwoBodyConstraint);
  }

  /**
   * Let go. `pose` is where the drawn figure is right now, in the world; the
   * body takes that up as nearly as its bones allow. `clear` is how far to one side
   * to start it, if it is up against something it has to stay on this side of.
   */
  launch(pose: Skeleton, velocity: THREE.Vector3, spin: THREE.Vector3, clear = NOWHERE): void {
    this.fit(pose);
    for (const p of this.at) p.add(clear);
    // All of it before any of it: half a body cannot be taken apart again.
    for (const p of this.at) real(p.x + p.y + p.z);
    for (const t of this.turn) real(t.x + t.y + t.z + t.w);
    real(velocity.x + velocity.y + velocity.z + spin.x + spin.y + spin.z);
    const { bodies } = this.world;
    this.active = true;
    this.age = 0;
    this.comeFree(false);

    // Turning about the middle, which for somebody folded over a tank is
    // somewhere in their stomach.
    const middle = this.centre(new THREE.Vector3());
    const turning = a.copy(spin).clampLength(0, MAX_SPIN).clone();
    PARTS.forEach((_, i) => {
      const s = this.parts[i];
      s.place(this.at[i], this.turn[i]);
      b.subVectors(this.at[i], middle);
      s.move(c.crossVectors(turning, b).add(velocity), turning);
      bodies.ResetSleepTimer(s.id);
    });
    for (const joint of this.joints) {
      joint.ResetWarmStart();
      this.world.system.AddConstraint(joint);
    }

    // Carry over whatever the bones would not reach, so nothing jumps.
    this.slackLeft = 0;
    this.straighten();
    this.write(scratch);
    for (let i = 0; i < JOINTS.length; i++) this.slack[i].subVectors(pose[i], scratch[i]);
    this.slackLeft = 1;
  }

  /** Work out each piece's place from a pose, one bone at a time. */
  private fit(pose: Skeleton): void {
    const { at, turn } = this;
    const lay = (i: number, x: THREE.Vector3, y: THREE.Vector3): void => {
      y.normalize();
      x.addScaledVector(y, -x.dot(y)).normalize();
      m.makeBasis(x, y, d.crossVectors(x, y));
      turn[i].setFromRotationMatrix(m);
    };
    const hang = (i: number, parent: number): void => {
      at[i].copy(this.hang[i].parent).applyQuaternion(turn[parent]).add(at[parent]);
      at[i].sub(b.copy(this.hang[i].own).applyQuaternion(turn[i]));
    };
    const P = PART_INDEX;
    const j = (n: JointName): THREE.Vector3 => pose[AT[n]];

    lay(P.pelvis, a.subVectors(j('hipR'), j('hipL')), b.subVectors(j('chest'), j('pelvis')));
    at[P.pelvis].copy(j('pelvis'));
    lay(P.torso, a.subVectors(j('shoulderR'), j('shoulderL')), b.subVectors(j('neck'), j('pelvis')));
    hang(P.torso, P.pelvis);
    lay(P.head, a.copy(X).applyQuaternion(turn[P.torso]), b.subVectors(j('head'), j('neck')));
    hang(P.head, P.torso);

    for (const side of ['L', 'R'] as const) {
      this.fitLimb(
        `upperArm${side}`, `forearm${side}`, j(`shoulder${side}`), j(`elbow${side}`), j(`hand${side}`),
        lay, hang,
      );
      this.fitLimb(
        `thigh${side}`, `shin${side}`, j(`hip${side}`), j(`knee${side}`), j(`foot${side}`), lay, hang,
      );
    }
  }

  /** Two bones and the hinge between them, which is what fixes their twist. */
  private fitLimb(
    upper: PartName, lower: PartName,
    root: THREE.Vector3, mid: THREE.Vector3, tip: THREE.Vector3,
    lay: (i: number, x: THREE.Vector3, y: THREE.Vector3) => void,
    hang: (i: number, parent: number) => void,
  ): void {
    const parent = PART_INDEX[PART_SPECS[upper].parent!];
    const { fold } = JOINT_SPECS[lower as 'shinL'] as HingeSpec;
    const u = new THREE.Vector3().subVectors(mid, root).normalize();
    const l = new THREE.Vector3().subVectors(tip, mid).normalize();
    const hinge = new THREE.Vector3().crossVectors(u, l).multiplyScalar(-fold);
    // A nearly straight limb has no bend to read, so it bends the way the
    // rest of the body faces; in between, a bit of each.
    const plain = a.copy(X).applyQuaternion(this.turn[parent]);
    const sure = hinge.length();
    if (hinge.dot(plain) < 0) hinge.set(0, 0, 0);
    hinge.addScaledVector(plain, Math.max(0.15, 0.6 - sure));

    lay(PART_INDEX[upper], hinge.clone(), u.negate());
    hang(PART_INDEX[upper], parent);
    lay(PART_INDEX[lower], hinge, l.negate());
    hang(PART_INDEX[lower], PART_INDEX[upper]);
  }

  /** Read where every piece got to. Call once a step. */
  settle(_floor?: number): void {
    if (!this.active) return;
    this.age += STEP;
    this.slackLeft = Math.max(0, this.slackLeft - STEP / 0.16);
    PARTS.forEach((_, i) => this.parts[i].read(this.at[i], this.turn[i]));
    this.straighten();
  }

  /** Rebuild the figure from the pelvis out, each joint no further than it goes. */
  private straighten(): void {
    const { at, turn, shownAt, shownTurn } = this;
    this.overbent = 0;
    PARTS.forEach((part, i) => {
      const { parent } = PART_SPECS[part];
      const limit = LIMITS[i];
      if (!parent || !limit) {
        shownAt[i].copy(at[i]);
        shownTurn[i].copy(turn[i]);
        return;
      }
      const from = PART_INDEX[parent];
      q.copy(turn[from]).conjugate().multiply(turn[i]);
      this.overbent = Math.max(this.overbent, limit.clamp(q));
      shownTurn[i].copy(shownTurn[from]).multiply(q);
      shownAt[i].copy(this.hang[i].parent).applyQuaternion(shownTurn[from]).add(shownAt[from]);
      shownAt[i].sub(b.copy(this.hang[i].own).applyQuaternion(shownTurn[i]));
    });
  }

  /** How far past its range any joint is in the figure as drawn. */
  get drawnOverbent(): number {
    let worst = 0;
    PARTS.forEach((part, i) => {
      const { parent } = PART_SPECS[part];
      if (!parent) return;
      q.copy(this.shownTurn[PART_INDEX[parent]]).conjugate().multiply(this.shownTurn[i]);
      worst = Math.max(worst, LIMITS[i]!.clamp(q));
    });
    return worst;
  }

  /** Take more or less trouble over the joints. */
  setCare(careful: boolean): void {
    if (this.careful === careful) return;
    this.careful = careful;
    for (const joint of this.joints) {
      joint.SetNumPositionStepsOverride(careful ? PASSES : PASSES_IN_A_CROWD);
    }
  }
  private careful = true;

  /**
   * Clear of the bike now, so they may collide like anything else - or, with
   * `free` false, only with the ground, cars and whatever is lying about.
   */
  comeFree(free = true): void {
    if (this.free === free) return;
    this.free = free;
    for (const s of this.parts) s.setLayer(free ? LAYER.person : LAYER.thrown);
  }
  private free = false;

  /** The body as joint positions in the world. */
  write(out: Skeleton): void {
    const ease = this.slackLeft * this.slackLeft;
    for (let i = 0; i < JOINTS.length; i++) {
      const { part, at } = this.riders[i];
      out[i].copy(at).applyQuaternion(this.shownTurn[part]).add(this.shownAt[part]);
      if (ease > 0) out[i].addScaledVector(this.slack[i], ease);
    }
  }

  /** Centre of mass. */
  centre(out: THREE.Vector3): THREE.Vector3 {
    let total = 0;
    let x = 0;
    let y = 0;
    let z = 0;
    PARTS.forEach((part, i) => {
      const { mass } = PART_SPECS[part];
      total += mass;
      x += this.at[i].x * mass;
      y += this.at[i].y * mass;
      z += this.at[i].z * mass;
    });
    return out.set(x / total, y / total, z / total);
  }

  /** How the whole body is moving, ignoring what the arms are up to. */
  velocity(out: THREE.Vector3): THREE.Vector3 {
    let total = 0;
    out.set(0, 0, 0);
    PARTS.forEach((part, i) => {
      const { mass } = PART_SPECS[part];
      total += mass;
      out.addScaledVector(this.parts[i].velocity(a), mass);
    });
    return out.divideScalar(total);
  }

  /** Change everything's speed by the same amount: it moves, nothing bends. */
  steer(dx: number, dy: number, dz: number): void {
    for (const s of this.parts) s.nudge(dx, dy, dz);
  }

  /** In the water, up to `level`. People float, just. Returns true if wet. */
  soak(level: number): boolean {
    let wet = false;
    for (const s of this.parts) wet = s.soak(level, 1.25) || wet;
    return wet;
  }

  /** Pick the whole body up by this much, as when it has gone through a floor. */
  raise(by: number): void {
    PARTS.forEach((_, i) => {
      this.at[i].y += by;
      this.parts[i].place(this.at[i], this.turn[i]);
      this.parts[i].velocity(a);
      a.y = Math.max(0, a.y);
      this.parts[i].move(a);
    });
  }

  /** Anywhere a body should not be: not a number, or off to the stars. */
  get sane(): boolean {
    return this.at.every((p) => Number.isFinite(p.x + p.y + p.z)) &&
      this.at[PART_INDEX.head].distanceTo(this.at[PART_INDEX.pelvis]) < 1.6;
  }

  get awake(): boolean {
    return this.active && this.parts[0].awake;
  }

  /** Out of the world, but kept for the next crash. */
  stop(): void {
    if (!this.active) return;
    for (const joint of this.joints) this.world.system.RemoveConstraint(joint);
    for (const s of this.parts) s.lift();
    this.active = false;
  }

  destroy(): void {
    this.stop();
    for (const joint of this.joints) joint.Release();
    this.joints.length = 0;
    for (const s of this.parts) s.destroy();
    this.world.J.destroy(this.group);
  }
}

const scratch: Skeleton = JOINTS.map(() => new THREE.Vector3());

/** Pieces that share a joint, or live in each other's pockets, do not collide. */
export function personFilter(world: PhysicsWorld): Jolt.GroupFilterTable {
  const table = new world.J.GroupFilterTable(PARTS.length);
  const apart = (x: PartName, y: PartName): void =>
    table.DisableCollision(PART_INDEX[x], PART_INDEX[y]);
  for (const part of PARTS) {
    const { parent } = PART_SPECS[part];
    if (parent) apart(part, parent);
  }
  apart('head', 'upperArmL');
  apart('head', 'upperArmR');
  apart('thighL', 'thighR');
  apart('thighL', 'torso');
  apart('thighR', 'torso');
  apart('upperArmL', 'pelvis');
  apart('upperArmR', 'pelvis');
  table.AddRef();
  return table;
}
