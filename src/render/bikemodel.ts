// The real motorcycle as a BikeRig like any other - to lean, steer and drop.
//
// There is nothing to see in the rig itself. Its groups are where the bike is and
// which way its bars are; fleet.ts reads them and draws all the bikes at once.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { makeContactShadowTexture } from './textures';
import { LAMP, type Body } from './bodywork';
import { BikeHerd } from './fleet';
import { FRONT_AXLE, HEADSTOCK, NOSE_DOWN, REAR_AXLE, SEAT } from './fit';
import type { RacerKind } from '../sim/types';
import type { BikeRig } from './bikemesh';

/** Tips of the two silencers, and the lamps, in the chassis. */
const EXHAUSTS = [new THREE.Vector3(-0.127, 0.505, 0.875), new THREE.Vector3(0.127, 0.505, 0.875)];
const HEADLAMP = new THREE.Vector3(0, 0.985, -0.7);
const TAIL_LAMP = new THREE.Vector3(0, 0.845, 1.1);

const HEAD_ON = 5;
const POLICE_WHITE = 0xcfd2d4;

/** Everything a grid of bikes needs that is not in the file. */
export function bikeHerd(model: Body): BikeHerd {
  // One flat piece with a blob under each wheel.
  const blobs = mergeGeometries([FRONT_AXLE.z, REAR_AXLE.z].map((z) =>
    new THREE.PlaneGeometry(0.5, 1.05).rotateX(-Math.PI / 2).translate(0, 0.02, z)));
  const blob = new THREE.MeshBasicMaterial({
    map: makeContactShadowTexture(), transparent: true, depthWrite: false, opacity: 0.85,
  });

  // A patrol bike carries hard cases, and a pair of beacons on the top one.
  const box = (w: number, h: number, d: number, r: number): THREE.BufferGeometry => new RoundedBoxGeometry(w, h, d, 3, r);
  const kit = mergeGeometries([
    bolted(box(0.16, 0.31, 0.42, 0.035).translate(-0.29, 0.68, 0.68)),
    bolted(box(0.16, 0.31, 0.42, 0.035).translate(0.29, 0.68, 0.68)),
    bolted(box(0.34, 0.19, 0.29, 0.035).translate(0, 1.06, 0.84)),
    bolted(box(0.15, 0.07, 0.12, 0.025).translate(-0.085, 1.2, 0.84), LAMP.red),
    bolted(box(0.15, 0.07, 0.12, 0.025).translate(0.085, 1.2, 0.84), LAMP.blue),
  ]);
  const kitMaterial = new THREE.MeshStandardMaterial({ map: caseTexture(), roughnessMap: plain() });
  return new BikeHerd(model, { blobs, blob, kit, kitMaterial });
}

/** Mark a solid as fixed to the frame, and as a lamp if it is one. */
function bolted(geometry: THREE.BufferGeometry, lamp: number = LAMP.none): THREE.BufferGeometry {
  const n = geometry.attributes.position.count;
  geometry.setAttribute('_lamp', new THREE.BufferAttribute(new Uint8Array(n).fill(lamp), 1));
  geometry.setAttribute('_part', new THREE.BufferAttribute(new Uint8Array(n), 1));
  // Lamps go off the lettering and onto one of the two coloured corners of it.
  const uv = geometry.attributes.uv;
  if (lamp) for (let i = 0; i < n; i++) uv.setXY(i, lamp === LAMP.red ? 0.006 : 0.994, 0.988);
  return geometry;
}

/** No paint, no metal, and not very smooth. */
function plain(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([0, 158, 0, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
}

/** White, with POLICE along it, and a red and a blue corner for the beacons. */
function caseTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#bfc3c5';
  g.fillRect(0, 0, 256, 128);
  g.fillStyle = '#16305c';
  g.fillRect(0, 84, 256, 14);
  g.font = '900 46px Helvetica, Arial, sans-serif';
  g.textAlign = 'center';
  g.fillText('POLICE', 128, 66, 210);
  g.fillStyle = '#5c0f0d';
  g.fillRect(0, 0, 3, 3);
  g.fillStyle = '#0d1c5c';
  g.fillRect(253, 0, 3, 3);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function createBikeFromModel(herd: BikeHerd, colour: number, kind: RacerKind): BikeRig {
  const isCop = kind === 'cop';
  const root = new THREE.Group();
  const chassis = new THREE.Group();
  const steering = new THREE.Group();
  steering.position.copy(HEADSTOCK);
  const frontWheel = new THREE.Group();
  const rearWheel = new THREE.Group();
  chassis.add(steering, frontWheel, rearWheel);
  root.add(chassis);

  // These are never drawn with. They only hold the brightnesses they are given.
  const brakeLight = new THREE.MeshStandardMaterial({ emissiveIntensity: 0.3 });
  const beacons = isCop ? [0, 1].map(() => new THREE.MeshStandardMaterial({ emissiveIntensity: 1.5 })) : [];
  const lightBar = isCop ? new THREE.Group() : null;
  for (const b of beacons) lightBar!.add(new THREE.Mesh(undefined, b));
  const headlight = new THREE.Sprite();
  const blob = new THREE.Mesh();

  const seatOffset = SEAT.clone();
  const tip = new THREE.Quaternion();
  let dive = 0;

  const member = herd.add(chassis);
  herd.ground.set(member, { root, blob, cop: isCop });
  const paint = new THREE.Color(isCop ? POLICE_WHITE : colour);
  member.paint.set(paint.r, paint.g, paint.b, isCop ? 0.5 : 1.1);
  member.read = () => {
    member.motion.set(steering.rotation.y, dive, frontWheel.rotation.x, rearWheel.rotation.x);
    member.glow.set(brakeLight.emissiveIntensity, HEAD_ON, beacons[1]?.emissiveIntensity ?? 0, beacons[0]?.emissiveIntensity ?? 0);
  };

  return {
    root,
    chassis,
    steering,
    frontWheel,
    rearWheel,
    setDive(amount) {
      dive = Math.max(0, Math.min(1, amount));
      // The rider is hung on the chassis from outside and does not tip with the
      // frame, so the seat is moved for them.
      tip.setFromAxisAngle(ACROSS, -dive * NOSE_DOWN);
      seatOffset.copy(SEAT).sub(REAR_AXLE).applyQuaternion(tip).add(REAR_AXLE);
    },
    contactShadows: [blob],
    brakeLight,
    headlight,
    lightBar,
    seatOffset,
    exhausts: EXHAUSTS,
    lamps: { head: HEADLAMP, tail: TAIL_LAMP },
    dispose() {
      herd.remove(member);
    },
  };
}

const ACROSS = new THREE.Vector3(1, 0, 0);
