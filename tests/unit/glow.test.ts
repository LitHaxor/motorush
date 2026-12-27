import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { GlowField, GLOWS, type Glow } from '../../src/render/city/glow';

describe('the lamps and signs of a street', () => {
  const street: Glow[] = Array.from({ length: 90 }, (_, i) => ({
    at: new THREE.Vector3(i % 2 ? 9 : -9, 6, -i * 7), tint: new THREE.Vector3(1, 1, 1), down: i % 3 === 0,
  }));
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 2, -100);
  camera.updateMatrixWorld();

  it('come nearest first, each with how far off it is, as the shader counts on', () => {
    // It stops at the first that is too far away to matter. One out of order would
    // put out every one behind it.
    const field = new GlowField();
    field.setGlows(street);
    field.update(camera, 1, [], 1);
    const { glowAt, glowCount } = field.uniforms;
    expect(glowCount.value).toBe(GLOWS);
    const shown = glowAt.value.slice(0, glowCount.value);
    shown.forEach((g, i) => {
      const gap = Math.hypot(g.x - camera.position.x, g.z - camera.position.z);
      expect(Math.abs(g.w)).toBeCloseTo(gap, 3);
      if (i) expect(Math.abs(g.w)).toBeGreaterThanOrEqual(Math.abs(shown[i - 1]!.w));
      const own = street.find((s) => s.at.x === g.x && s.at.z === g.z)!;
      expect(g.w > 0, 'whether it only shines down').toBe(own.down);
    });
  });
});
