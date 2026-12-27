// The camera and front wheel shiver with the road under them. It has to be
// felt rather than seen on tarmac, obvious on dirt, and gone when you stop.

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { barWobble, CameraShake, roughness } from '../../src/render/effects';

const DT = 1 / 60;

/** Furthest the camera is moved over a few seconds of riding. */
function throwOf(shake: CameraShake, speed: number, offRoad: boolean): number {
  const at = new THREE.Vector3();
  let most = 0;
  for (let i = 0; i < 240; i++) {
    shake.ride(roughness(speed, offRoad), DT);
    shake.update(DT);
    most = Math.max(most, shake.offset(at).length());
  }
  return most;
}

describe('ride feel', () => {
  it('is perfectly still at a standstill', () => {
    expect(throwOf(new CameraShake(), 0, false)).toBe(0);
    expect(throwOf(new CameraShake(), 0, true)).toBe(0);
    expect(barWobble(3, 1, roughness(0, true))).toBeCloseTo(0, 9);
  });

  it('grows with speed, and much more on dirt than on tarmac', () => {
    const cruising = throwOf(new CameraShake(), 0.4, false);
    const flatOut = throwOf(new CameraShake(), 1, false);
    const dirt = throwOf(new CameraShake(), 0.5, true);
    expect(flatOut).toBeGreaterThan(cruising);
    expect(dirt).toBeGreaterThan(flatOut * 2);
  });

  it('never throws the view about, even at its roughest', () => {
    expect(throwOf(new CameraShake(), 1, false)).toBeLessThan(0.03);
    expect(throwOf(new CameraShake(), 1, true)).toBeLessThan(0.15);
    for (let t = 0; t < 20; t += DT) {
      expect(Math.abs(barWobble(t, 2, 1))).toBeLessThan(0.12);
    }
  });

  it('leaves the camera alone for riders who asked for less motion', () => {
    expect(throwOf(new CameraShake(true), 1, true)).toBe(0);
  });

  it('still kicks on impact and settles afterwards', () => {
    const shake = new CameraShake();
    const at = new THREE.Vector3();
    shake.add(1);
    let hit = 0;
    for (let i = 0; i < 20; i++) {
      shake.update(DT);
      hit = Math.max(hit, shake.offset(at).length());
    }
    expect(hit).toBeGreaterThan(0.15);
    for (let i = 0; i < 120; i++) shake.update(DT);
    expect(shake.offset(at).length()).toBe(0);
  });

  it('does not shake every bike in step', () => {
    expect(barWobble(5, 1, 1)).not.toBeCloseTo(barWobble(5, 2, 1), 3);
  });
});
