import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { LampPool, LAMP_REACH } from '../../src/render/lights';
import { ParticleField } from '../../src/render/particles';

describe('street lamps', () => {
  const lamps = Array.from({ length: 100 }, (_, i) => new THREE.Vector3(5, 8, -i * 78));

  it('lights the few that matter with the same few lights', () => {
    const pool = new LampPool(lamps, 5);
    const made = [...pool.lights];
    pool.update(new THREE.Vector3(0, 1, -3000), 1);
    const near = pool.lights.filter((l) => l.intensity > 0);
    expect(near.length).toBeGreaterThanOrEqual(4);
    for (const l of near) expect(l.position.distanceTo(new THREE.Vector3(0, 1, -3000))).toBeLessThan(LAMP_REACH + 10);
    pool.update(new THREE.Vector3(0, 1, -6000), 1);
    // A new light would mean recompiling every material on the road.
    expect(pool.lights).toEqual(made);
  });

  it('never has one come on or go off in front of you', () => {
    const pool = new LampPool(lamps, 5);
    const brightness = () => new Map(pool.lights.map((l) => [l.position.z, l.intensity]));
    let before = brightness();
    for (let z = -2000; z > -2400; z -= 1.2) {
      pool.update(new THREE.Vector3(0, 1, z), 1);
      const now = brightness();
      const full = Math.max(...now.values());
      for (const [at, was] of before) {
        expect(Math.abs((now.get(at) ?? 0) - was) / full, `lamp at ${at}`).toBeLessThan(0.05);
      }
      before = now;
    }
  });

  it('is off by day', () => {
    const pool = new LampPool(lamps, 5);
    pool.update(new THREE.Vector3(0, 1, -3000), 0);
    expect(pool.lights.every((l) => l.intensity === 0)).toBe(true);
  });
});

describe('particles', () => {
  it('throws sparks down onto the road, not through it', () => {
    const field = new ParticleField();
    field.sparks(new THREE.Vector3(0, 0.3, 0), 60);
    const at = field.points.geometry.getAttribute('at');
    let low = Infinity;
    for (let i = 0; i < 90; i++) {
      field.update(1 / 60);
      for (let k = 0; k < field.points.geometry.instanceCount; k++) low = Math.min(low, at.getY(k));
    }
    expect(low).toBeGreaterThan(-0.1);
  });

  it('stops costing anything once they have burnt out', () => {
    const field = new ParticleField();
    field.sparks(new THREE.Vector3(), 40);
    field.dust(new THREE.Vector3(), 40);
    expect(field.points.geometry.instanceCount).toBe(80);
    for (let i = 0; i < 600; i++) field.update(1 / 60);
    expect(field.points.geometry.instanceCount).toBe(0);
  });

  it('has a limit, and drops the oldest to keep to it', () => {
    const field = new ParticleField();
    for (let i = 0; i < 400; i++) field.dust(new THREE.Vector3(i, 0, 0), 20);
    expect(field.points.geometry.instanceCount).toBeLessThanOrEqual(3000);
    field.dust(new THREE.Vector3(9999, 0, 0), 1);
    const at = field.points.geometry.getAttribute('at');
    field.update(1 / 60);
    const xs = Array.from({ length: field.points.geometry.instanceCount }, (_, i) => at.getX(i));
    expect(Math.max(...xs)).toBeGreaterThan(9000);
  });
});
