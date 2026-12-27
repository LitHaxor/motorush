// The sixteen points a rider is made of.
//
// On their own here because both halves of a rider need them: the poses that
// say where the joints go, and the body that is hung on them.

import * as THREE from 'three';

export const JOINTS = [
  'pelvis', 'chest', 'neck', 'head',
  'shoulderL', 'elbowL', 'handL',
  'shoulderR', 'elbowR', 'handR',
  'hipL', 'kneeL', 'footL',
  'hipR', 'kneeR', 'footR',
] as const;

export type JointName = (typeof JOINTS)[number];

export const J: Record<JointName, number> = JOINTS.reduce(
  (acc, name, i) => {
    acc[name] = i;
    return acc;
  },
  {} as Record<JointName, number>,
);

export type Skeleton = THREE.Vector3[];

export const makeSkeleton = (): Skeleton => JOINTS.map(() => new THREE.Vector3());
