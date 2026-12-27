// The real motorcycle, out of a file, as a BikeRig like any other.
//
// Eight of these are on the road at once, so it is seven draws rather than the
// forty the built one took: the body with its lamps, the screen, the forks and
// bars, the mudguard that rides up them, two wheels, and the shadow under it.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { makeContactShadowTexture } from './textures';
import { finish, glazing, part, type Body } from './bodywork';
import { FRONT_AXLE, HEADSTOCK, RAKE, REAR_AXLE, SEAT } from './fit';
import type { RacerKind } from '../sim/types';
import type { BikeRig } from './bikemesh';

/** Tips of the two silencers, and the lamps, in the chassis. */
const EXHAUSTS = [new THREE.Vector3(-0.127, 0.505, 0.875), new THREE.Vector3(0.127, 0.505, 0.875)];
const HEADLAMP = new THREE.Vector3(0, 0.985, -0.7);
const TAIL_LAMP = new THREE.Vector3(0, 0.845, 1.1);

/** Metres the forks give, and how far the frame tips over the back wheel as they do. */
const TRAVEL = 0.06;
const NOSE_DOWN = TRAVEL / (REAR_AXLE.z - FRONT_AXLE.z);

const POLICE_WHITE = 0xcfd2d4;

/** What every bike shares that is not in the file. Made once, on the first bike. */
interface Shared {
  glass: THREE.Material;
  shadow: THREE.MeshBasicMaterial;
  shadowGeo: THREE.BufferGeometry;
  lampGeo: THREE.BufferGeometry;
  cases: THREE.BufferGeometry;
  casesMat: THREE.MeshStandardMaterial;
}
let shared: Shared | null = null;

function makeShared(model: Body): Shared {
  // One flat piece with a blob under each wheel.
  const blobs = [FRONT_AXLE.z, REAR_AXLE.z].map((z) => new THREE.PlaneGeometry(0.5, 1.05).rotateX(-Math.PI / 2).translate(0, 0.02, z));
  const shadowGeo = mergeGeometries(blobs);
  for (const b of blobs) b.dispose();

  // A patrol bike carries hard cases and a beacon on a mast.
  const pieces = [
    new RoundedBoxGeometry(0.17, 0.34, 0.44, 3, 0.05).translate(-0.29, 0.68, 0.68),
    new RoundedBoxGeometry(0.17, 0.34, 0.44, 3, 0.05).translate(0.29, 0.68, 0.68),
    new RoundedBoxGeometry(0.36, 0.2, 0.3, 3, 0.05).translate(0, 1.06, 0.84),
  ];
  const cases = mergeGeometries(pieces);
  for (const p of pieces) p.dispose();
  return {
    glass: glazing(part(model, 'glass').material as THREE.MeshStandardMaterial),
    shadow: new THREE.MeshBasicMaterial({ map: makeContactShadowTexture(), transparent: true, depthWrite: false, opacity: 0.85 }),
    shadowGeo,
    lampGeo: new RoundedBoxGeometry(0.15, 0.07, 0.12, 2, 0.025),
    cases,
    casesMat: new THREE.MeshStandardMaterial({ map: caseTexture(), roughness: 0.32 }),
  };
}

/** White, with POLICE along each side of it. */
function caseTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#eef1f4';
  g.fillRect(0, 0, 256, 128);
  g.fillStyle = '#16305c';
  g.fillRect(0, 84, 256, 14);
  g.font = '900 46px Helvetica, Arial, sans-serif';
  g.textAlign = 'center';
  g.fillText('POLICE', 128, 66, 210);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function disposeBikeModelExtras(): void {
  if (!shared) return;
  shared.glass.dispose();
  shared.shadow.map?.dispose();
  shared.shadow.dispose();
  shared.shadowGeo.dispose();
  shared.lampGeo.dispose();
  shared.cases.dispose();
  shared.casesMat.map?.dispose();
  shared.casesMat.dispose();
  shared = null;
}

export function createBikeFromModel(model: Body, colour: number, kind: RacerKind): BikeRig {
  const kit = (shared ??= makeShared(model));
  const isCop = kind === 'cop';
  const root = new THREE.Group();
  const chassis = new THREE.Group();
  root.add(chassis);

  const material = finish(model.material, {
    colour: new THREE.Color(isCop ? POLICE_WHITE : colour), kind: 'bike',
    dirt: isCop ? 0.5 : 1.1, axles: [FRONT_AXLE.z, REAR_AXLE.z, FRONT_AXLE.y],
  });
  material.emissive.setHex(0xff1a14);
  material.emissiveIntensity = 0.3;
  const { head } = material.userData.finish;
  head.value = 5;

  // Wheels are measured from their own axles, so to them everywhere is near the road.
  const wheels = finish(model.material, { colour: material.color, kind: 'bike', dirt: 0.32 });

  const piece = (name: string, mat: THREE.Material = material): THREE.Mesh => {
    const mesh = new THREE.Mesh(part(model, name).geometry, mat);
    mesh.castShadow = mat !== kit.glass;
    return mesh;
  };

  // The frame tips about the back axle when the forks go down, and everything
  // but the wheels tips with it. The rider is not in here - they are hung on the
  // chassis from outside - so the seat is moved for them instead.
  const sprung = new THREE.Group();
  sprung.position.copy(REAR_AXLE);
  chassis.add(sprung);
  const frame = new THREE.Group();
  frame.position.copy(REAR_AXLE).negate();
  sprung.add(frame);
  frame.add(piece('body'), piece('glass', kit.glass));

  const rearWheel = new THREE.Group();
  rearWheel.position.copy(REAR_AXLE);
  rearWheel.add(piece('rear', wheels));
  chassis.add(rearWheel);

  // The steering head is laid back, so what the caller turns is a group that is
  // stood up inside one that is not. Its own Y is then the line of the forks.
  const headstock = new THREE.Group();
  headstock.position.copy(HEADSTOCK);
  headstock.rotation.x = RAKE;
  frame.add(headstock);
  const steering = new THREE.Group();
  headstock.add(steering);
  const forks = new THREE.Group();
  forks.rotation.x = -RAKE;
  steering.add(forks);
  const fromHeadstock = new THREE.Vector3().copy(HEADSTOCK).negate();
  const bars = piece('steering');
  bars.position.copy(fromHeadstock);
  forks.add(bars);
  // Everything below the springs, which slides up the forks as one.
  const lower = new THREE.Group();
  lower.add(piece('lower'));
  forks.add(lower);
  const frontWheel = new THREE.Group();
  frontWheel.position.copy(FRONT_AXLE);
  frontWheel.add(piece('front', wheels));
  lower.add(frontWheel);

  const seatOffset = SEAT.clone();
  const tip = new THREE.Quaternion();
  function setDive(amount: number): void {
    const a = Math.max(0, Math.min(1, amount));
    sprung.rotation.x = -a * NOSE_DOWN;
    tip.setFromAxisAngle(X, sprung.rotation.x);
    seatOffset.copy(SEAT).sub(REAR_AXLE).applyQuaternion(tip).add(REAR_AXLE);
    lower.position.copy(fromHeadstock);
    lower.position.y += a * TRAVEL * Math.cos(RAKE);
    lower.position.z += a * TRAVEL * Math.sin(RAKE);
  }
  setDive(0);

  // The lenses are lit and the beam is light standing in the air (lights.ts), so
  // the glow the built bike needs is here only to be asked for.
  const headlight = new THREE.Sprite(new THREE.SpriteMaterial({ depthWrite: false }));
  headlight.position.copy(HEADLAMP);
  headlight.visible = false;
  chassis.add(headlight);

  const own: { dispose(): void }[] = [material, wheels, headlight.material];
  let lightBar: THREE.Group | null = null;
  if (isCop) {
    const cases = new THREE.Mesh(kit.cases, kit.casesMat);
    cases.castShadow = true;
    frame.add(cases);
    lightBar = new THREE.Group();
    lightBar.position.set(0, 1.2, 0.84);
    for (const [side, tint] of [[-1, 0xff2020], [1, 0x2050ff]] as const) {
      const mat = new THREE.MeshStandardMaterial({ color: tint, emissive: tint, emissiveIntensity: 1.5, roughness: 0.2 });
      const lamp = new THREE.Mesh(kit.lampGeo, mat);
      lamp.position.x = side * 0.085;
      lightBar.add(lamp);
      own.push(mat);
    }
    frame.add(lightBar);
  }

  const shadow = new THREE.Mesh(kit.shadowGeo, kit.shadow);
  shadow.renderOrder = 3;
  root.add(shadow);

  return {
    root,
    chassis,
    steering,
    frontWheel,
    rearWheel,
    setDive,
    contactShadows: [shadow],
    brakeLight: material,
    headlight,
    lightBar,
    seatOffset,
    exhausts: EXHAUSTS,
    lamps: { head: HEADLAMP, tail: TAIL_LAMP },
    dispose() {
      for (const d of own) d.dispose();
    },
  };
}

const X = new THREE.Vector3(1, 0, 0);
