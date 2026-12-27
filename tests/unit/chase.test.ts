// The camera behind the bike: that it goes with it, and keeps it in the picture.

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Chase, keepInView } from '../../src/render/chase';

const DT = 1 / 60;

describe('following somebody across the road', () => {
  it('catches up without ever snapping to them', () => {
    // Over the road as fast as the bars will take them, for further than the camera
    // used to put up with before it jumped.
    const chase = new Chase();
    chase.follow(0, 0, DT);
    let was = 0;
    for (let i = 1; i <= 90; i++) {
      const at = chase.follow(Math.min(8, i * 0.2), 0, DT);
      expect(at - was).toBeGreaterThanOrEqual(0);
      expect(at - was, `frame ${i}`).toBeLessThan(0.21);
      was = at;
    }
    expect(was).toBeGreaterThan(6);
  });

  it('is closer behind in a bend than on the open road', () => {
    const lag = (bend: number): number => {
      const chase = new Chase();
      chase.follow(0, bend, DT);
      let at = 0;
      for (let i = 1; i <= 40; i++) at = chase.follow(i * 0.1, bend, DT);
      return 4 - at;
    };
    expect(lag(1 / 20)).toBeLessThan(lag(0) * 0.6);
    expect(lag(-1 / 20)).toBeCloseTo(lag(1 / 20), 6);
    expect(lag(1 / 400)).toBeCloseTo(lag(0), 1);
  });

  it('goes with somebody who was put somewhere else', () => {
    const chase = new Chase();
    chase.follow(1, 0, DT);
    for (let i = 0; i < 200; i++) chase.follow(1.5, 0, DT);
    // Thrown out of an island in one step: no lurch, and nothing to catch up on.
    expect(chase.follow(6.7, 0, DT)).toBeCloseTo(6.7, 2);
  });

  it('starts from wherever they are', () => {
    const chase = new Chase();
    chase.follow(1, 0, DT);
    chase.reset();
    expect(chase.follow(-4, 0, DT)).toBe(-4);
  });
});

describe('what the camera is pointed at', () => {
  const eye = new THREE.Vector3(0, 2, 0);
  const off = (from: THREE.Vector3, to: THREE.Vector3): number =>
    Math.atan2(to.x - from.x, -(to.z - from.z)) * (180 / Math.PI);

  it('is the road ahead, while that has the bike in the middle', () => {
    const bike = new THREE.Vector3(0.2, 0, -5);
    const look = keepInView(eye, bike, new THREE.Vector3(0.4, 1, -20));
    expect(off(eye, look)).toBeCloseTo(off(eye, new THREE.Vector3(0.4, 1, -20)), 1);
    expect(look.y).toBe(1);
  });

  it('is never so far round a bend that the bike is left at the side', () => {
    const bike = new THREE.Vector3(0, 0, -5);
    for (const way of [-1, 1]) {
      let last = 0;
      for (let angle = 0; angle <= 100; angle += 5) {
        const a = (angle * way * Math.PI) / 180;
        const look = keepInView(eye, bike, new THREE.Vector3(Math.sin(a) * 15, 1, -Math.cos(a) * 15));
        const by = off(eye, look) * way;
        expect(by, `${angle}`).toBeLessThan(13);
        // Further round the bend is still further round the picture.
        expect(by).toBeGreaterThanOrEqual(last - 1e-6);
        expect(look.distanceTo(new THREE.Vector3(0, 1, 0))).toBeCloseTo(15, 3);
        last = by;
      }
      expect(last).toBeGreaterThan(8);
    }
  });
});
