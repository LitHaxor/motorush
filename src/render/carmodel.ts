// Real vehicles, out of files, as CarRigs like any other.
//
// The rig is only where the car is. Everything there is to see of it is drawn by
// fleet.ts, along with every other car of the same model.

import * as THREE from 'three';
import { dentAt, type Body } from './bodywork';
import { Herd } from './fleet';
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
export const ROAD_COLOURS = [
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

/** Every car there is of one model. */
export function carHerd(model: Body): Herd {
  const { axles, length } = model.scene.userData as { axles: [number, number, number]; length: number };
  return new Herd(model, { kind: 'car', axles }, length * 0.6);
}

export function createCarFromModel(herd: Herd, type: CarType, colour: number): CarRig {
  const root = new THREE.Group();
  root.name = `car-${type.key}`;
  const member = herd.add(root);
  member.glow.set(TAIL_ON, HEAD_ON, 0, 0);
  const tint = new THREE.Color();
  const paint = (hex: number): void => {
    tint.setHex(hex);
    // Some get washed. Vans and trucks do not.
    member.paint.set(tint.r, tint.g, tint.b, type.length > 5 ? 1.5 : 0.7 + (hex % 7) / 8);
  };
  paint(colour);

  // Nothing to look at: the lenses are lit and bloom does the rest. They say where
  // the lamps are, which is where lights.ts throws the beams from.
  const headlights = (herd.model.scene.userData.head as [number, number, number][]).map((at) => {
    const spot = new THREE.Sprite();
    spot.position.fromArray(at);
    return spot;
  });

  return {
    root,
    bodyMat: null,
    type,
    headlights,
    braking: 0,
    paint,
    dent: (at, depth) => dentAt(member.motion, at, depth),
    drive(rolled, brake) {
      this.braking = brake;
      member.motion.x = rolled;
      member.glow.x = brake > 0.05 ? TAIL_BRAKING : TAIL_ON;
    },
    dispose() {
      herd.remove(member);
    },
  };
}
