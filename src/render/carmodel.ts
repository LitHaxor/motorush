// Real vehicles, out of files, as CarRigs like any other.
//
// Each is a body and, if you can see into it, a pane of glass. The wheels are in
// the body and are turned by its shader; so is the paint, and so are the lamps.

import * as THREE from 'three';
import { finish, glazing, part, type Body } from './bodywork';
import type { CarType } from '../sim/types';
import type { CarRig } from './carmesh';

/**
 * What each kind of traffic can turn out to be. Repeats are odds: a patrol car
 * is one sedan in seven, just passing, with its lights off.
 */
export const CAR_MODELS: Record<string, readonly string[]> = {
  sedan: ['sedan', 'suv', 'sedan', 'suv', 'sedan', 'suv', 'police'],
  hatch: ['hatch', 'hatch_small'],
  van: ['van', 'pickup'],
  truck: ['truck'],
  bus: ['bus'],
};

/**
 * What people actually drive. The simulation deals eight colours to choose from
 * and every one of them is a boiled sweet, so they are looked up here instead:
 * mostly white, silver, grey and black, and now and then somebody's yellow one.
 */
const ROAD_COLOURS = [
  0xc4c5c3, 0x85888b, 0x1b1d20, 0x4b4f54, 0xc4c5c3, 0x1f2b41, 0x5f6367, 0x5c1e1d,
  0x9a9c9e, 0x121315, 0x8b8271, 0x25352b, 0xb9bab8, 0x34383d, 0x2c3d52, 0x73767a,
  0x9c7420,
];

export function carColour(id: number, dealt: number): number {
  return ROAD_COLOURS[((dealt % 97) * 5 + id * 7) % ROAD_COLOURS.length];
}

/** Tail lamps are lit all day, and jump when somebody brakes. */
const TAIL_ON = 0.8;
const TAIL_BRAKING = 4.5;
const HEAD_ON = 6;

const UNSEEN = new THREE.SpriteMaterial();

const windows = new WeakMap<THREE.Mesh, THREE.Material>();
/** One kind of glass to a model, however many of it are about. */
function windowOf(glass: THREE.Mesh): THREE.Material {
  let made = windows.get(glass);
  if (!made) {
    made = glazing(glass.material as THREE.MeshStandardMaterial);
    windows.set(glass, made);
  }
  return made;
}

export function createCarFromModel(model: Body, type: CarType, colour: number): CarRig {
  const root = new THREE.Group();
  root.name = `car-${type.key}`;
  const [front, back, radius] = model.scene.userData.axles as [number, number, number];
  const material = finish(model.material, {
    colour: new THREE.Color(colour), kind: 'car', axles: [front, back, radius],
    // Some get washed. Vans and trucks do not.
    dirt: type.length > 5 ? 1.5 : 0.7 + (colour % 7) / 8,
  });
  material.emissive.setHex(0xff2a18);
  material.emissiveIntensity = TAIL_ON;
  const { head, roll } = material.userData.finish;
  head.value = HEAD_ON;

  const body = new THREE.Mesh(part(model, 'body').geometry, material);
  body.castShadow = true;
  body.receiveShadow = true;
  root.add(body);
  const glass = model.meshes.get('glass');
  if (glass) root.add(new THREE.Mesh(glass.geometry, windowOf(glass)));

  // Nothing to look at: the lenses are lit and bloom does the rest. They say where
  // the lamps are, which is where lights.ts throws the beams from.
  const headlights = (model.scene.userData.head as [number, number, number][]).map((at) => {
    const spot = new THREE.Sprite(UNSEEN);
    spot.visible = false;
    spot.position.fromArray(at);
    return spot;
  });

  return {
    root,
    bodyMat: material,
    type,
    headlights,
    braking: 0,
    drive(rolled, brake) {
      this.braking = brake;
      roll.value = rolled;
      material.emissiveIntensity = brake > 0.05 ? TAIL_BRAKING : TAIL_ON;
    },
    dispose() {
      material.dispose();
    },
  };
}
