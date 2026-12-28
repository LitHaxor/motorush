// Things written out by hand to leave no rubbish behind, against the plain way of doing them.

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { stand } from '../../src/render/city/coarse';
import { makeRng } from '../../src/sim/mathx';
import { World } from '../../src/sim/world';

describe('where the road is', () => {
  it('comes out the same to the last digit as working it out from the index', () => {
    // Everybody in a room lays the same road from the same number.
    const { track } = new World({ seed: 23, difficulty: 'normal' });
    const kept = track as unknown as Record<'xs' | 'ys' | 'zs' | 'headings' | 'curvatures', ArrayLike<number>>;
    const rng = makeRng(5);
    const places = [0, track.length, track.length - 1e-9, track.step, ...Array.from({ length: 5000 }, () => rng() * track.length)];
    for (const s of places) {
      const { i, t } = track.indexAt(s);
      const between = (all: ArrayLike<number>): number => all[i]! + (all[i + 1]! - all[i]!) * t;
      expect(track.sampleAt(s)).toEqual({
        x: between(kept.xs), y: between(kept.ys), z: between(kept.zs),
        heading: between(kept.headings), curvature: between(kept.curvatures),
      });
    }
  });
});

describe('something standing in a street', () => {
  it('is put where three would put it', () => {
    const rng = makeRng(6);
    const out = new Float32Array(48);
    for (let k = 0; k < 50; k++) {
      const at = new THREE.Vector3(rng.range(-5000, 5000), rng.range(-20, 90), rng.range(-5000, 5000));
      const [yaw, tall] = [rng.range(-7, 7), rng.range(0.5, 1.4)];
      stand(out, 16, Math.cos(yaw) * tall, Math.sin(yaw) * tall, tall, at);
      const plain = new THREE.Matrix4().compose(
        at, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(tall, tall, tall),
      );
      plain.elements.forEach((n, i) => expect(out[16 + i]).toBeCloseTo(n, 3));
    }
    // And nobody else's.
    expect([...out.slice(0, 16), ...out.slice(32)].every((n) => n === 0)).toBe(true);
  });
});
