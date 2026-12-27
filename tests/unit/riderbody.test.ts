// A rider is sixteen points with a body hung on them. These hold the two halves
// to each other: poses that a real body could be in, and a body that goes where
// the points say.

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { BONES, BONE_LENGTHS, poseRiding, poseRunning, restSkeleton, type RidingPose } from '../../src/render/rider';
import { J, JOINTS, makeSkeleton, type JointName, type Skeleton } from '../../src/render/joints';
import { BODY_BONES, PLACES, solveBody, standing } from '../../src/render/riderbody';
import { GRIP, HEADSTOCK, PEG, SEAT, STEER_AXIS } from '../../src/render/fit';

const pose = (p: Partial<RidingPose> = {}): Skeleton =>
  poseRiding(makeSkeleton(), { tuck: 0, lean: 0, brake: 0, swingDir: 0, swing: 0, ...p });
const at = (s: Skeleton, name: JointName): THREE.Vector3 => s[J[name]];

const solve = (s: Skeleton): THREE.Matrix4[] => {
  const out = BODY_BONES.map(() => new THREE.Matrix4());
  solveBody(s, out);
  return out;
};
const place = (m: THREE.Matrix4[], bone: (typeof BODY_BONES)[number]): THREE.Vector3 =>
  new THREE.Vector3().setFromMatrixPosition(m[BODY_BONES.indexOf(bone)]);

const RIDING: Partial<RidingPose>[] = [
  {}, { tuck: 1 }, { brake: 1 }, { lean: 1 }, { lean: -1 }, { lean: 0.6, tuck: 0.7 },
  { steer: 0.3 }, { steer: -0.3, lean: 1 },
  ...[0.05, 0.2, 0.42, 0.7, 1].flatMap((swing) => [{ swing, swingDir: 1 }, { swing, swingDir: -1, lean: 0.5 }]),
];

describe('riding pose', () => {
  it('has hands on the bars and boots on the pegs, whatever else is going on', () => {
    for (const p of [{}, { tuck: 1 }, { brake: 1 }, { lean: 1 }, { lean: -1, tuck: 0.5 }]) {
      const s = pose(p);
      for (const [hand, side] of [['handL', -1], ['handR', 1]] as const) {
        const grip = GRIP.clone().setX(GRIP.x * side).sub(SEAT);
        expect(at(s, hand).distanceTo(grip)).toBeLessThan(0.01);
      }
      for (const [foot, side] of [['footL', -1], ['footR', 1]] as const) {
        // The joint is the ankle: above and behind the peg by about a boot.
        const peg = PEG.clone().setX(PEG.x * side).sub(SEAT);
        const off = at(s, foot).clone().sub(peg);
        expect(off.y).toBeGreaterThan(0.09);
        expect(off.length()).toBeLessThan(0.2);
      }
    }
  });

  it('takes the hands round with the bars', () => {
    const s = pose({ steer: 0.25 });
    for (const [hand, side] of [['handL', -1], ['handR', 1]] as const) {
      const grip = GRIP.clone().setX(GRIP.x * side).sub(HEADSTOCK).applyAxisAngle(STEER_AXIS, 0.25).add(HEADSTOCK).sub(SEAT);
      expect(at(s, hand).distanceTo(grip)).toBeLessThan(0.01);
    }
    // A left turn of the bars brings the right hand forward.
    expect(at(s, 'handR').z).toBeLessThan(at(s, 'handL').z);
  });

  it('never stretches a bone', () => {
    for (const p of RIDING) {
      const s = pose(p);
      BONES.forEach(([a, b], i) => {
        expect(at(s, a).distanceTo(at(s, b)), `${a}-${b} in ${JSON.stringify(p)}`).toBeCloseTo(BONE_LENGTHS[i], 2);
      });
    }
  });

  it('folds down for speed and sits up for the brakes', () => {
    const [flat, cruise, braking] = [pose({ tuck: 1 }), pose(), pose({ brake: 1 })].map((s) => at(s, 'chest').y);
    expect(flat).toBeLessThan(cruise);
    expect(braking).toBeGreaterThan(cruise);
  });

  it('throws the named fist out to its own side and leaves the other on the bar', () => {
    const s = pose({ swing: 0.42, swingDir: 1 });
    expect(at(s, 'handR').x).toBeGreaterThan(0.6);
    expect(at(s, 'handL').distanceTo(GRIP.clone().setX(-GRIP.x).sub(SEAT))).toBeLessThan(0.01);
    expect(at(pose({ swing: 0.42, swingDir: -1 }), 'handL').x).toBeLessThan(-0.6);
  });

  it('bends elbows and knees the way they go', () => {
    const s = pose();
    for (const side of ['L', 'R'] as const) {
      const knee = at(s, `knee${side}`);
      expect(knee.z).toBeLessThan((at(s, `hip${side}`).z + at(s, `foot${side}`).z) / 2);
      const elbow = at(s, `elbow${side}`);
      expect(Math.abs(elbow.x)).toBeGreaterThan(Math.abs(at(s, `shoulder${side}`).x));
    }
  });
});

describe('running pose', () => {
  it('never stretches a bone either', () => {
    for (let phase = 0; phase < 7; phase += 0.4) {
      for (const t of [0, 0.5, 1]) {
        const s = poseRunning(makeSkeleton(), phase, t);
        BONES.forEach(([a, b], i) => {
          expect(at(s, a).distanceTo(at(s, b)), `${a}-${b} at ${phase}, ${t}`).toBeCloseTo(BONE_LENGTHS[i], 2);
        });
      }
    }
  });

  it('keeps feet out of the road and one of them near it', () => {
    for (let phase = 0.5; phase < 7; phase += 0.2) {
      const s = poseRunning(makeSkeleton(), phase, 1);
      const feet = [at(s, 'footL').y, at(s, 'footR').y];
      expect(Math.min(...feet)).toBeGreaterThan(0.09);
      expect(Math.min(...feet)).toBeLessThan(0.2);
    }
  });

  it('puts opposite arms and legs forward', () => {
    const s = poseRunning(makeSkeleton(), Math.PI / 2, 1);
    expect(at(s, 'footL').z).toBeLessThan(at(s, 'footR').z);
    expect(at(s, 'handL').z).toBeGreaterThan(at(s, 'handR').z);
  });
});

describe('solving the body', () => {
  it('leaves the model alone when the joints are where it was made', () => {
    const m = solve(standing());
    for (const bone of BODY_BONES) {
      const i = BODY_BONES.indexOf(bone);
      // Hands turn in about the fist, even here, and the forearms wind after them.
      if (/hand/.test(bone)) continue;
      expect(place(m, bone).distanceTo(PLACES[bone]), bone).toBeLessThan(1e-4);
      if (/arm/.test(bone)) continue;
      const q = new THREE.Quaternion().setFromRotationMatrix(m[i]);
      expect(Math.abs(q.w), bone).toBeGreaterThan(0.995);
    }
  });

  it('puts each limb on its own joints', () => {
    for (const s of [pose({ lean: 1 }), pose({ tuck: 1 }), poseRunning(makeSkeleton(), 2, 1)]) {
      const m = solve(s);
      for (const side of ['L', 'R'] as const) {
        expect(place(m, `arm${side}`).distanceTo(at(s, `shoulder${side}`))).toBeLessThan(1e-6);
        expect(place(m, `forearm${side}`).distanceTo(at(s, `elbow${side}`))).toBeLessThan(1e-6);
        expect(place(m, `calf${side}`).distanceTo(at(s, `knee${side}`))).toBeLessThan(1e-6);
        // The closed fist, carried by the hand bone, is round the joint.
        const hand = m[BODY_BONES.indexOf(`hand${side}`)];
        const fist = PLACES[`grip${side}`].clone().sub(PLACES[`hand${side}`]).applyMatrix4(hand);
        expect(fist.distanceTo(at(s, `hand${side}`))).toBeLessThan(1e-3);
      }
    }
  });

  it('looks where it is going, sat up or folded over the tank', () => {
    for (const p of [{}, { tuck: 1 }, { brake: 1 }]) {
      const head = solve(pose(p))[BODY_BONES.indexOf('head')];
      const facing = new THREE.Vector3(0, 0, -1).transformDirection(head);
      expect(facing.z).toBeLessThan(-0.9);
      expect(Math.abs(facing.x)).toBeLessThan(0.05);
    }
  });

  it('is the same pose anywhere, any way up', () => {
    // A ragdoll is solved in world space, tumbling.
    const s = pose({ lean: 0.4 });
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(1.1, 2.3, -0.7)).setPosition(1200, 35, -900);
    const moved = s.map((v) => v.clone().applyMatrix4(m));
    const [here, there] = [solve(s), solve(moved)];
    here.forEach((b, i) => {
      const want = m.clone().multiply(b).elements;
      there[i].elements.forEach((v, k) => expect(v, BODY_BONES[i]).toBeCloseTo(want[k], 2));
    });
  });

  it('survives joints piled on top of one another', () => {
    const heaps = [
      JOINTS.map(() => new THREE.Vector3()),
      JOINTS.map((_, i) => new THREE.Vector3(0, i * 0.1, 0)),
      restSkeleton().map((v) => v.clone().setY(0)),
    ];
    for (const s of heaps) for (const m of solve(s)) for (const e of m.elements) expect(Number.isFinite(e)).toBe(true);
  });
});
