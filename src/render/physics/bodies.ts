// What everything that can crash is made of: how big, how heavy, how far each
// joint goes. Numbers only - nothing in here has heard of Jolt, which is what
// lets the tests read it.

import { FRONT_AXLE, REAR_AXLE } from '../fit';
import type { JointName } from '../rider';

/**
 * Downward pull, m/s². Half as strong again as the real thing, and the same as
 * the sparks fall at: a crash lasts about a second here, and at 9.8 a rider
 * thrown over a car is still in the air when it is time to get up.
 */
export const GRAVITY = 15;

const deg = (d: number): number => (d * Math.PI) / 180;

// ----------------------------------------------------------------- people

/** The eleven pieces a body is simulated as. */
export const PARTS = [
  'pelvis', 'torso', 'head',
  'upperArmL', 'forearmL', 'upperArmR', 'forearmR',
  'thighL', 'shinL', 'thighR', 'shinR',
] as const;
export type PartName = (typeof PARTS)[number];
export const PART_INDEX = Object.fromEntries(PARTS.map((n, i) => [n, i])) as Record<PartName, number>;

export interface PartSpec {
  /** Joints this piece runs between, the one nearer the pelvis first. */
  from: JointName;
  to: JointName;
  /** Capsule radius, and how far it carries on past the last joint. */
  radius: number;
  beyond: number;
  mass: number;
  /** What it hangs off. The pelvis hangs off nothing. */
  parent: PartName | null;
}

/** About 85 kg, dressed. The helmet is most of what a head weighs. */
export const PART_SPECS: Record<PartName, PartSpec> = {
  pelvis: { from: 'pelvis', to: 'chest', radius: 0.135, beyond: 0, mass: 15, parent: null },
  torso: { from: 'chest', to: 'neck', radius: 0.15, beyond: 0, mass: 31, parent: 'pelvis' },
  head: { from: 'neck', to: 'head', radius: 0.135, beyond: 0, mass: 6.5, parent: 'torso' },
  upperArmL: { from: 'shoulderL', to: 'elbowL', radius: 0.055, beyond: 0, mass: 2.6, parent: 'torso' },
  forearmL: { from: 'elbowL', to: 'handL', radius: 0.05, beyond: 0.03, mass: 2.2, parent: 'upperArmL' },
  upperArmR: { from: 'shoulderR', to: 'elbowR', radius: 0.055, beyond: 0, mass: 2.6, parent: 'torso' },
  forearmR: { from: 'elbowR', to: 'handR', radius: 0.05, beyond: 0.03, mass: 2.2, parent: 'upperArmR' },
  thighL: { from: 'hipL', to: 'kneeL', radius: 0.08, beyond: 0, mass: 8.5, parent: 'pelvis' },
  shinL: { from: 'kneeL', to: 'footL', radius: 0.065, beyond: 0.05, mass: 5, parent: 'thighL' },
  thighR: { from: 'hipR', to: 'kneeR', radius: 0.08, beyond: 0, mass: 8.5, parent: 'pelvis' },
  shinR: { from: 'kneeR', to: 'footR', radius: 0.065, beyond: 0.05, mass: 5, parent: 'thighR' },
};

/**
 * A joint that swings in a cone and twists about the limb.
 *
 * `centre` is where the limb points when it is in the middle of its range, in
 * the parent's own axes: x to the rider's right, y up the spine, z out of
 * their back. `flex` is how far it goes either way forward and back, `side`
 * how far out to the side.
 */
export interface SwingSpec {
  kind: 'swing';
  centre: [number, number, number];
  flex: number;
  side: number;
  twist: number;
  /** Newton-metres of stiffness: muscle, and a good deal of leather. */
  stiffness: number;
}

/** A joint that only bends, and only one way. */
export interface HingeSpec {
  kind: 'hinge';
  /** Angle at full stretch and fully folded. */
  min: number;
  max: number;
  /** +1 folds the limb backwards, as a knee does; -1 forwards, as an elbow. */
  fold: 1 | -1;
  stiffness: number;
}

/** Point `degrees` forward of straight down, and `out` to the side. */
const hanging = (degrees: number, out: number): [number, number, number] => {
  const f = deg(degrees);
  const o = deg(Math.abs(out));
  return [Math.sign(out) * Math.sin(o), -Math.cos(f) * Math.cos(o), -Math.sin(f) * Math.cos(o)];
};

export const JOINT_SPECS: Record<Exclude<PartName, 'pelvis'>, SwingSpec | HingeSpec> = {
  torso: { kind: 'swing', centre: [0, 0.98, -0.2], flex: deg(38), side: deg(28), twist: deg(30), stiffness: 26 },
  head: { kind: 'swing', centre: [0, 0.98, -0.2], flex: deg(48), side: deg(38), twist: deg(55), stiffness: 7 },
  // Nearly anywhere but through the back of the shoulder blade.
  upperArmL: { kind: 'swing', centre: hanging(62, -38), flex: deg(88), side: deg(72), twist: deg(60), stiffness: 5 },
  upperArmR: { kind: 'swing', centre: hanging(62, 38), flex: deg(88), side: deg(72), twist: deg(60), stiffness: 5 },
  forearmL: { kind: 'hinge', min: 0, max: deg(145), fold: -1, stiffness: 3 },
  forearmR: { kind: 'hinge', min: 0, max: deg(145), fold: -1, stiffness: 3 },
  // Knee to chest one way, a long stride the other. A racing crouch folds the
  // hip past a right angle, so the middle of the range is well forward.
  thighL: { kind: 'swing', centre: hanging(58, -14), flex: deg(76), side: deg(36), twist: deg(30), stiffness: 16 },
  thighR: { kind: 'swing', centre: hanging(58, 14), flex: deg(76), side: deg(36), twist: deg(30), stiffness: 16 },
  shinL: { kind: 'hinge', min: 0, max: deg(148), fold: 1, stiffness: 9 },
  shinR: { kind: 'hinge', min: 0, max: deg(148), fold: 1, stiffness: 9 },
};

/** Friction a leather suit has on tarmac, before the road's own share. */
export const LEATHER_FRICTION = 0.42;

// ------------------------------------------------------------------ bikes

/** One solid lump of a motorcycle, in the chassis' own axes (it faces -z). */
export interface Lump {
  /** Half extents of a box, or [radius, half width] of a wheel. */
  size: [number, number, number] | [number, number];
  at: [number, number, number];
}

export const WHEEL_RADIUS = FRONT_AXLE.y;

export const BIKE_LUMPS: { boxes: Lump[]; wheels: Lump[]; mass: number } = {
  mass: 185,
  boxes: [
    // Engine, frame and tank, then the nose, then the tail.
    { size: [0.165, 0.36, 0.34], at: [0, 0.6, -0.03] },
    { size: [0.16, 0.17, 0.17], at: [0, 1.04, -0.52] },
    { size: [0.15, 0.1, 0.38], at: [0, 0.87, 0.66] },
    // Bars and pegs stick out furthest, and are what a bike on its side is
    // really lying on.
    { size: [0.345, 0.03, 0.05], at: [0, 1.15, -0.25] },
    { size: [0.245, 0.03, 0.05], at: [0, 0.305, 0.14] },
  ],
  wheels: [
    { size: [WHEEL_RADIUS, 0.068], at: [0, WHEEL_RADIUS, FRONT_AXLE.z] },
    { size: [WHEEL_RADIUS, 0.068], at: [0, WHEEL_RADIUS, REAR_AXLE.z] },
  ],
};

/** Metal and plastic on tarmac: slides a long way, throwing sparks. */
export const BIKE_FRICTION = 0.38;
export const BIKE_RESTITUTION = 0.22;

// ------------------------------------------------------------ broken bits

export type BitKind = 'mirror' | 'screen' | 'fairing' | 'indicator' | 'glass' | 'trim' | 'splinter';

export interface BitSpec {
  /** Half extents in metres. */
  half: [number, number, number];
  mass: number;
  friction: number;
  restitution: number;
}

export const BIT_SPECS: Record<BitKind, BitSpec> = {
  mirror: { half: [0.05, 0.03, 0.016], mass: 0.3, friction: 0.5, restitution: 0.45 },
  screen: { half: [0.055, 0.04, 0.005], mass: 0.08, friction: 0.5, restitution: 0.35 },
  fairing: { half: [0.022, 0.13, 0.19], mass: 1.1, friction: 0.45, restitution: 0.3 },
  indicator: { half: [0.022, 0.018, 0.035], mass: 0.1, friction: 0.5, restitution: 0.5 },
  glass: { half: [0.022, 0.016, 0.004], mass: 0.02, friction: 0.6, restitution: 0.3 },
  trim: { half: [0.17, 0.028, 0.035], mass: 0.7, friction: 0.5, restitution: 0.35 },
  splinter: { half: [0.02, 0.02, 0.16], mass: 0.25, friction: 0.7, restitution: 0.25 },
};

/** What comes off a motorcycle, where from, and how hard it has to be hit. */
export const BIKE_BITS: { kind: BitKind; at: [number, number, number]; hit: number; count: number }[] = [
  { kind: 'mirror', at: [-0.25, 1.33, -0.3], hit: 3, count: 1 },
  { kind: 'mirror', at: [0.25, 1.33, -0.3], hit: 3, count: 1 },
  { kind: 'indicator', at: [-0.14, 0.84, 0.98], hit: 3, count: 1 },
  { kind: 'indicator', at: [0.14, 0.84, 0.98], hit: 4, count: 1 },
  { kind: 'screen', at: [0, 1.16, -0.58], hit: 5, count: 5 },
  { kind: 'fairing', at: [0.17, 0.6, -0.24], hit: 7, count: 1 },
  { kind: 'fairing', at: [-0.17, 0.6, -0.24], hit: 12, count: 1 },
];
