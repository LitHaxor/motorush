// The real rider as a RiderRig like any other, on the same sixteen joints.
//
// As with the bikes there is nothing in the rig to see: the joints are turned into
// bones here, and fleet.ts draws every rider there is from those.

import * as THREE from 'three';
import { BODY_BONES, PLACES, solveBody } from './riderbody';
import { J, type Skeleton } from './joints';
import type { RiderHerd } from './fleet';
import type { RiderRig } from './rider';

const POLICE_NAVY = 0x24324f;
const POLICE_WHITE = 0xcfd2d4;
const ASH = new THREE.Color(0x8a5a30);
const TRUNCHEON = new THREE.Color(0x12161d);

export function createRiderFromModel(herd: RiderHerd, colour: number, kind: string, skeleton: Skeleton): RiderRig {
  const root = new THREE.Group();
  root.name = 'rider';
  const isCop = kind === 'cop';
  const bones = BODY_BONES.map(() => new THREE.Matrix4());
  const club = { held: false, at: new THREE.Matrix4(), colour: isCop ? TRUNCHEON : ASH };
  const member = herd.ride(root, bones, skeleton[J.pelvis], club);
  const suit = new THREE.Color(isCop ? POLICE_NAVY : colour);
  const helmet = new THREE.Color(isCop ? POLICE_WHITE : colour);
  member.paint.set(suit.r, suit.g, suit.b, member.paint.w);
  member.glow.set(helmet.r, helmet.g, helmet.b, isCop ? 1 : 0);

  let side: 'L' | 'R' = 'R';
  const swing = new THREE.Quaternion();
  const thumb = new THREE.Vector3();
  const forearm = new THREE.Vector3();

  function apply(): void {
    solveBody(skeleton, bones);
    if (!club.held) return;
    // Out of the thumb's side of the fist, and leaning on along the arm.
    const hand = skeleton[J[`hand${side}`]];
    swing.setFromRotationMatrix(bones[BODY_BONES.indexOf(`hand${side}`)]);
    thumb.copy(PLACES[`thumb${side}`]).applyQuaternion(swing);
    forearm.subVectors(hand, skeleton[J[`elbow${side}`]]).normalize();
    club.at.makeRotationFromQuaternion(swing.setFromUnitVectors(UP, thumb.add(forearm).normalize())).setPosition(hand);
  }
  apply();

  return {
    root,
    skeleton,
    apply,
    setClubVisible(visible, dir) {
      club.held = visible;
      side = dir < 0 ? 'L' : 'R';
    },
    dispose() {
      herd.remove(member);
    },
  };
}

const UP = new THREE.Vector3(0, 1, 0);
