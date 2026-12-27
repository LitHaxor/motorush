import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { letGo, ownShape, pushIn } from '../../../src/render/physics/dent';

const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

describe('a dent', () => {
  it('takes nothing off the card but its own when it is beaten out', () => {
    const shared = new THREE.BoxGeometry(1, 1, 1);
    const own = ownShape(shared);
    let left: string[] = [];
    own.addEventListener('dispose', () => { left = [...Object.keys(own.attributes), own.index ? 'index' : 'no index']; });
    letGo(own);
    expect(left).toEqual(['position', 'normal', 'no index']);
    expect(shared.getAttribute('uv')).toBeDefined();
    expect(shared.index).not.toBeNull();
  });

  it('goes in the way it was pushed, and only near where it was', () => {
    const shared = new THREE.BoxGeometry(2, 1.4, 4.4, 24, 16, 40);
    const own = ownShape(shared);
    const was = shared.getAttribute('position').array.slice();
    expect(pushIn(own, V(0, 0.2, 2.2), V(0, 0, -1), 0.3, 0.85)).toBeGreaterThan(20);
    const now = own.getAttribute('position').array;
    let deepest = 0;
    for (let i = 0; i < now.length; i += 3) {
      const away = V(was[i], was[i + 1], was[i + 2]).distanceTo(V(0, 0.2, 2.2));
      const moved = Math.hypot(now[i] - was[i], now[i + 1] - was[i + 1], now[i + 2] - was[i + 2]);
      if (away >= 0.85) expect(moved).toBe(0);
      deepest = Math.max(deepest, was[i + 2] - now[i + 2]);
    }
    expect(deepest).toBeGreaterThan(0.2);
    expect(deepest).toBeLessThan(0.65);
    // The one it was copied from is on every other car like it.
    expect(shared.getAttribute('position').array).toEqual(was);
    expect(own.index).toBe(shared.index);
    expect(own.getAttribute('uv')).toBe(shared.getAttribute('uv'));
  });

  it('leaves every surface facing somewhere sensible', () => {
    const own = ownShape(new THREE.SphereGeometry(1, 60, 40));
    for (let i = 0; i < 6; i++) pushIn(own, V(0, 0, 1 - i * 0.1), V(0, 0, -1), 0.42, 0.85);
    const n = own.getAttribute('normal');
    for (let i = 0; i < n.count; i++) {
      expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeCloseTo(1, 4);
    }
  });

  it('can bend a shape however its numbers were packed', () => {
    const packed = new THREE.BufferGeometry();
    packed.setAttribute('position', new THREE.BufferAttribute(new Int16Array([0, 0, 32767, 16384, 0, 32767, 0, 16384, 32767]), 3, true));
    packed.setAttribute('normal', new THREE.BufferAttribute(new Int8Array([0, 0, 127, 0, 0, 127, 0, 0, 127]), 3, true));
    const own = ownShape(packed);
    expect(own.getAttribute('position').getX(1)).toBeCloseTo(0.5, 3);
    expect(pushIn(own, V(0, 0, 1), V(0, 0, -1), 0.1, 0.8)).toBe(3);
    expect(own.getAttribute('position').getZ(0)).toBeLessThan(0.95);
  });
});
