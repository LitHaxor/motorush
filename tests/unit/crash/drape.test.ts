// Somebody off the street, hung on the joints a body falls by.

import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { J, JOINTS, makeSkeleton } from '../../../src/render/joints';
import { Drape } from '../../../src/render/physics/drape';
import { KNEELING, mixStance, poseStance, running, STANDING, type Stance } from '../../../src/render/physics/figure';

/** Where each bone of one of them is as they were made: arms half out, facing +z. */
const MADE: Record<string, [number, number, number]> = {
  pelvis: [0, 0.895, 0], spine: [0, 1.015, -0.002], spine1: [0, 1.168, -0.009], spine2: [0, 1.321, -0.02],
  neck: [0, 1.521, -0.012], head: [0, 1.587, 0.008],
  clavicleL: [0.073, 1.459, -0.024], armL: [0.21, 1.428, -0.025], forearmL: [0.416, 1.23, -0.019], handL: [0.588, 1.046, 0.081],
  thighL: [0.088, 0.895, 0], calfL: [0.109, 0.497, 0.016], footL: [0.117, 0.102, -0.015],
  clavicleR: [-0.073, 1.459, -0.024], armR: [-0.21, 1.428, -0.025], forearmR: [-0.416, 1.23, -0.019], handR: [-0.588, 1.046, 0.081],
  thighR: [-0.088, 0.895, 0], calfR: [-0.109, 0.497, 0.016], footR: [-0.117, 0.102, -0.015],
};
const names = Object.keys(MADE);
// However its bones happen to be turned, which is not to matter.
const inverses = names.map((n, i) => new THREE.Matrix4().compose(
  new THREE.Vector3(...MADE[n]!), new THREE.Quaternion().setFromEuler(new THREE.Euler(i, i * 2, i * 0.7)),
  new THREE.Vector3(1, 1, 1),
).invert());
const drape = new Drape(names, inverses);
const bones = names.map(() => new THREE.Matrix4());
const ORIGIN = new THREE.Vector3();

describe('hanging a body on its joints', () => {
  it('stands them the right way round', () => {
    const { standing } = drape;
    // Ours face -z with their left on -x. They were made the other way about.
    expect(standing[J.shoulderL].x).toBeLessThan(-0.1);
    expect(standing[J.handL].z).toBeLessThan(0);
  });

  it('leaves somebody standing just as they were made', () => {
    drape.solve(drape.standing, ORIGIN, bones);
    const about = new THREE.Matrix4().makeRotationY(Math.PI);
    for (const m of bones) m.elements.forEach((e, i) => expect(e).toBeCloseTo(about.elements[i], 5));
  });

  it('puts every joint where it is told, without stretching anything', () => {
    const stances: Stance[] = [STANDING, KNEELING, mixStance(KNEELING, STANDING, 0.5), running(0.3, 6)];
    const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(2.1, -1, 0.6));
    for (const stance of stances) {
      const pose = poseStance(makeSkeleton(), stance);
      for (const p of pose) p.applyQuaternion(turn).add(new THREE.Vector3(3, 1, -2));
      drape.solve(pose, pose[J.pelvis], bones);
      for (const m of bones) expect(m.determinant()).toBeCloseTo(1, 5);
      const at = (bone: string): THREE.Vector3 =>
        new THREE.Vector3(...MADE[bone]!).applyMatrix4(bones[names.indexOf(bone)]!).add(pose[J.pelvis]);
      for (const [bone, joint] of [
        ['armL', 'shoulderL'], ['forearmL', 'elbowL'], ['handL', 'handL'], ['calfR', 'kneeR'], ['footR', 'footR'], ['neck', 'neck'],
      ] as const) {
        expect(at(bone).distanceTo(pose[J[joint]]), bone).toBeLessThan(1e-5);
      }
    }
  });

  it('can say where the joints are from what the bones are doing', () => {
    const pose = poseStance(makeSkeleton(), running(0.1, 5));
    drape.solve(pose, ORIGIN, bones);
    const back = makeSkeleton();
    drape.read(back, (i, into) => into.copy(bones[i]!));
    JOINTS.forEach((name, i) => {
      // The head is worked out from the neck, and theirs is not quite as far off.
      expect(back[i].distanceTo(pose[i]), name).toBeLessThan(name === 'head' ? 0.12 : 0.02);
    });
  });
});
