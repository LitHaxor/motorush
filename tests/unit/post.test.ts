import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { graded, haltons, MoverList, MOVERS } from '../../src/render/post';

describe('what moves with the camera and what does not', () => {
  const at = (x: number, y = 0, z = 0) => new THREE.Vector3(x, y, z);

  it('tells the blur how far each thing went since the last frame', () => {
    const list = new MoverList();
    list.begin();
    list.add(1, at(0), 1.5);
    list.end();
    list.begin();
    list.add(1, at(0, 0, -1.2), 1.5);
    list.end();
    expect(list.count).toBe(1);
    expect(list.moved[0].z).toBeCloseTo(-1.2, 6);
    expect(list.at[0].w).toBe(1.5);
  });

  it('says nothing about something it has only just met', () => {
    // A car recycled up ahead has not flown there from behind you.
    const list = new MoverList();
    list.begin();
    list.add(7, at(500), 3);
    list.end();
    expect(list.moved[0].length()).toBe(0);
    // Nor about one that jumped.
    list.begin();
    list.add(7, at(-300), 3);
    list.end();
    expect(list.moved[0].length()).toBe(0);
  });

  it('forgets what has gone, and never holds more than it can send', () => {
    const list = new MoverList();
    for (let frame = 0; frame < 5; frame++) {
      list.begin();
      for (let i = 0; i < 60; i++) list.add(frame * 100 + i, at(i), 1);
      list.end();
      expect(list.count).toBeLessThanOrEqual(MOVERS);
      expect(list.remembered).toBeLessThanOrEqual(60);
    }
  });
});

describe('the grade', () => {
  it('keeps black black and white white, and never goes backwards', () => {
    expect(Math.max(...graded(0, 0, 0))).toBeLessThan(0.02);
    expect(Math.min(...graded(40, 40, 40))).toBeGreaterThan(0.93);
    let last = -1;
    for (let v = 0; v < 6; v += 0.02) {
      const [, g] = graded(v, v, v);
      expect(g).toBeGreaterThanOrEqual(last - 1e-6);
      last = g;
    }
  });

  it('leaves a mid grey a mid grey', () => {
    const [r, g, b] = graded(0.18, 0.18, 0.18);
    expect(g).toBeGreaterThan(0.33);
    expect(g).toBeLessThan(0.55);
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(0.05);
  });

  it('lets a very bright colour burn out rather than turn solid', () => {
    const [r, g, b] = graded(30, 3, 0.5);
    expect(r).toBeGreaterThan(0.95);
    expect(g).toBeGreaterThan(0.4);
    expect(b).toBeGreaterThan(0.15);
  });
});

describe('sample spread', () => {
  it('covers the disc evenly', () => {
    const points = haltons(16);
    expect(points).toHaveLength(16);
    const middle = points.reduce((a, p) => [a[0] + p[0] / 16, a[1] + p[1] / 16], [0, 0]);
    expect(Math.hypot(...(middle as [number, number]))).toBeLessThan(0.15);
    for (const p of points) expect(Math.hypot(p[0], p[1])).toBeLessThanOrEqual(1);
  });
});
