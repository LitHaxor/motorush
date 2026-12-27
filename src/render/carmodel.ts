// Real vehicles, out of files, as CarRigs like any other.
//
// Each is a body and, if you can see into it, a pane of glass. The wheels are in
// the body and are turned by its shader; so is the paint, and so are the lamps.

import * as THREE from 'three';
import { finish, part, type Body } from './bodywork';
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

/** Tail lamps are lit all day, and jump when somebody brakes. */
const TAIL_ON = 0.8;
const TAIL_BRAKING = 4.5;
const HEAD_ON = 2.4;

type Spot = [number, number, number];

export function createCarFromModel(model: Body, type: CarType, colour: number, glow: THREE.Texture): CarRig {
  const root = new THREE.Group();
  root.name = `car-${type.key}`;
  const material = finish(model.material, { colour, kind: 'car' });
  material.emissive.setHex(0xff2a18);
  material.emissiveIntensity = TAIL_ON;
  const { head, roll } = material.userData.finish;
  head.value = HEAD_ON;

  const body = new THREE.Mesh(part(model, 'body').geometry, material);
  body.castShadow = true;
  body.receiveShadow = true;
  root.add(body);
  const glass = model.meshes.get('glass');
  if (glass) root.add(new THREE.Mesh(glass.geometry, glass.material));

  const spots = (model.scene.userData.head ?? []) as Spot[];
  const headlights = spots.map(([x, y, z]) => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glow, color: 0xfff0cc, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    sprite.scale.set(0.46, 0.46, 1);
    sprite.position.set(x, y, z - 0.06);
    root.add(sprite);
    return sprite;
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
      for (const h of headlights) h.material.dispose();
    },
  };
}
