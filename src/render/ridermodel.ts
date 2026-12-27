// The real rider, out of a file, on the same sixteen joints as the built one.

import * as THREE from 'three';
import { finish, part, type Body } from './bodywork';
import { BODY_BONES, PLACES, solveBody } from './riderbody';
import { J, type Skeleton } from './joints';
import type { RiderRig } from './rider';

const POLICE_NAVY = 0x24324f;
const POLICE_WHITE = 0xcfd2d4;

let clubGeo: THREE.BufferGeometry | null = null;
let policeSuit: THREE.Texture | null = null;

/** The suit with POLICE on the back. Fetched when there is first somebody to wear it. */
function wearPoliceSuit(material: THREE.MeshStandardMaterial): void {
  if (policeSuit) {
    material.map = policeSuit;
    return;
  }
  new THREE.TextureLoader().load('/models/people/police_suit.webp', (suit) => {
    // Unwrapped the way the model is, which is the other way up from three's own.
    suit.flipY = false;
    suit.colorSpace = THREE.SRGBColorSpace;
    suit.anisotropy = 8;
    policeSuit?.dispose();
    policeSuit = suit;
    material.map = suit;
  });
}

/** A bat: thin at the grip, thick at the end, and held near the bottom. */
function club(): THREE.BufferGeometry {
  clubGeo ??= new THREE.LatheGeometry([
    [0, -0.1], [0.021, -0.1], [0.021, -0.085], [0.014, -0.075], [0.014, 0.12], [0.031, 0.42], [0.033, 0.56], [0.024, 0.6], [0, 0.605],
  ].map(([x, y]) => new THREE.Vector2(x, y)), 12);
  return clubGeo;
}

export function disposeRiderExtras(): void {
  clubGeo?.dispose();
  clubGeo = null;
  policeSuit?.dispose();
  policeSuit = null;
}

export function createRiderFromModel(model: Body, colour: number, kind: string, skeleton: Skeleton): RiderRig {
  const root = new THREE.Group();
  root.name = 'rider';
  const isCop = kind === 'cop';
  const source = part(model, 'rider') as THREE.SkinnedMesh;
  const material = finish(model.material, {
    colour: new THREE.Color(isCop ? POLICE_NAVY : colour),
    helmet: new THREE.Color(isCop ? POLICE_WHITE : colour),
    kind: 'rider',
  });
  if (isCop) wearPoliceSuit(material);

  // Bones that belong to this rider alone, all of them straight off the root.
  // Their matrices are written whole every frame, so three is told not to.
  const bones = BODY_BONES.map((name) => {
    const bone = new THREE.Bone();
    bone.name = name;
    bone.matrixAutoUpdate = false;
    root.add(bone);
    return bone;
  });
  const order = source.skeleton.bones.map((b) => bones[BODY_BONES.indexOf(b.name as (typeof BODY_BONES)[number])]);
  const mesh = new THREE.SkinnedMesh(source.geometry, material);
  mesh.bind(new THREE.Skeleton(order, source.skeleton.boneInverses), new THREE.Matrix4());
  mesh.castShadow = true;
  // Thrown down the road a rider is nowhere near where their geometry says they
  // are, so the ball they are culled by is kept on them by hand.
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.35);
  root.add(mesh);

  const matrices = bones.map((b) => b.matrix);

  const clubMat = new THREE.MeshStandardMaterial({ color: isCop ? 0x12161d : 0x8a5a30, roughness: isCop ? 0.45 : 0.6 });
  const bat = new THREE.Mesh(club(), clubMat);
  bat.castShadow = true;
  bat.visible = false;
  root.add(bat);
  let batSide: 'L' | 'R' = 'R';
  const swing = new THREE.Quaternion();
  const thumb = new THREE.Vector3();
  const forearm = new THREE.Vector3();

  function apply(): void {
    solveBody(skeleton, matrices);
    for (const b of bones) b.matrixWorldNeedsUpdate = true;
    mesh.boundingSphere!.center.copy(skeleton[J.pelvis]);
    if (!bat.visible) return;
    // Out of the thumb's side of the fist, and leaning on along the arm.
    const hand = skeleton[J[`hand${batSide}`]];
    swing.setFromRotationMatrix(matrices[BODY_BONES.indexOf(`hand${batSide}`)]);
    thumb.copy(PLACES[`thumb${batSide}`]).applyQuaternion(swing);
    forearm.subVectors(hand, skeleton[J[`elbow${batSide}`]]).normalize();
    bat.position.copy(hand);
    bat.quaternion.setFromUnitVectors(UP, thumb.add(forearm).normalize());
  }
  apply();

  return {
    root,
    skeleton,
    apply,
    setClubVisible(visible, dir) {
      bat.visible = visible;
      batSide = dir < 0 ? 'L' : 'R';
    },
    dispose() {
      material.dispose();
      clubMat.dispose();
      mesh.skeleton.dispose();
    },
  };
}

const UP = new THREE.Vector3(0, 1, 0);
