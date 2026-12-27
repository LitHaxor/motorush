import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { dentAt } from '../../../src/render/bodywork';

/** As the shader takes it apart again. */
const read = (m: THREE.Vector4) => {
  const deep = Math.floor(m.z / 10);
  return { depth: deep * 0.01, x: m.y, y: m.z - deep * 10, z: m.w };
};

describe('a dent', () => {
  it('says where and how deep, and leaves the wheels alone', () => {
    const motion = new THREE.Vector4(123.4, 0, 0, 0);
    dentAt(motion, new THREE.Vector3(-0.7, 0.62, 2.1), 0.31);
    const { depth, x, y, z } = read(motion);
    expect(depth).toBeCloseTo(0.31, 6);
    expect(x).toBeCloseTo(-0.7, 6);
    expect(y).toBeCloseTo(0.62, 6);
    expect(z).toBeCloseTo(2.1, 6);
    expect(motion.x).toBe(123.4);
  });

  it('survives being kept in a single precision number, on the roof of a lorry', () => {
    const motion = new THREE.Vector4();
    dentAt(motion, new THREE.Vector3(1.2, 3.4, -3.9), 0.34);
    motion.z = Math.fround(motion.z);
    expect(read(motion).depth).toBeCloseTo(0.34, 6);
    expect(read(motion).y).toBeCloseTo(3.4, 3);
  });

  it('can be beaten out again', () => {
    const motion = new THREE.Vector4(5, 1, 312, 1);
    dentAt(motion, null);
    expect(motion.toArray()).toEqual([5, 0, 0, 0]);
  });
});
