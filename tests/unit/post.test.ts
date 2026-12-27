import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { SKY_PRESETS } from '../../src/render/palette';
import { graded, MoverList, MOVERS, NUDGES, Post } from '../../src/render/post';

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

describe('the road under what moves', () => {
  // A bike at the origin, on a road that climbs by `slope` toward `heading`.
  const ride = (slope: number, heading: number) => {
    const list = new MoverList();
    list.begin();
    list.add(1, new THREE.Vector3(0, 0.95, 0), 1.5, 0.95, slope, heading);
    list.end();
    /** What the shader asks of a point `along` the road, `aside` of it and `up` off it. */
    return (along: number, aside: number, up: number): boolean => {
      const [ahead, right] = [new THREE.Vector2(-Math.sin(heading), -Math.cos(heading)), new THREE.Vector2(Math.cos(heading), -Math.sin(heading))];
      const { x, y: z } = ahead.multiplyScalar(along).addScaledVector(right, aside);
      const off = new THREE.Vector3(x, along * slope + up, z).sub(new THREE.Vector3().copy(list.at[0]));
      const road = list.road[0];
      return off.length() < list.at[0].w && off.y - (road.x * off.x + road.y * off.z) > -road.z;
    };
  };

  it('stays where it is, up hill and down', () => {
    // It used to be cut off level, so on the way down the road behind the back wheel
    // rode along with the bike and stayed sharp.
    for (const slope of [0, 0.03, -0.03, 0.08, -0.08]) {
      for (const heading of [0, 0.7, 2.4, -1.9]) {
        const goes = ride(slope, heading);
        for (let along = -1.4; along <= 1.4; along += 0.1) {
          for (const aside of [-0.6, 0, 0.6]) expect(goes(along, aside, 0), `${slope} ${heading} ${along}`).toBe(false);
        }
        // And the tyres do go, front and back, from an inch off the ground.
        for (const along of [-0.75, 0.75]) expect(goes(along, 0, 0.03), `${slope} ${heading} ${along}`).toBe(true);
      }
    }
  });
});

describe('the glow', () => {
  it('comes on gradually, or a sky that fades through where it starts has a line across it', () => {
    const { bloom } = new Post(null as never, SKY_PRESETS[0]!);
    const { luminosityThreshold, smoothWidth } = bloom.highPassUniforms as Record<string, THREE.IUniform<number>>;
    const passed = (v: number) => v * THREE.MathUtils.smoothstep(v, luminosityThreshold.value, luminosityThreshold.value + smoothWidth.value);
    for (let v = 0; v < 6; v += 0.02) expect(passed(v + 0.02) - passed(v)).toBeLessThan(0.1);
    // A lamp still glows with all it has.
    expect(passed(9)).toBe(9);
  });

  it('is round: what it is spread by has come to nothing where it stops', () => {
    // Cut off while it is still going strong, across and then down, it is a square.
    const { bloom } = new Post(null as never, SKY_PRESETS[0]!);
    for (const { uniforms } of bloom.separableBlurMaterials) {
      const curve = uniforms.gaussianCoefficients!.value as number[];
      expect(curve.at(-1)! / curve[0]!).toBeLessThan(0.3);
      for (let i = 1; i < curve.length; i++) expect(curve[i]!).toBeLessThan(curve[i - 1]!);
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

describe('smoothing edges over several pictures', () => {
  it('looks from all round the middle of a dot, and not on the whole from one side', () => {
    // A lean to one side would be the whole picture sitting a little off.
    for (const axis of [0, 1] as const) {
      const along = NUDGES.map((n) => n[axis]);
      expect(Math.abs(along.reduce((a, b) => a + b, 0) / along.length)).toBeLessThan(0.07);
      expect(Math.min(...along)).toBeGreaterThanOrEqual(-0.5);
      expect(Math.max(...along)).toBeLessThanOrEqual(0.5);
      // One in each eighth of it, near enough.
      const apart = [...along].sort((a, b) => a - b).map((v, i, all) => (i ? v - all[i - 1]! : 0));
      expect(Math.max(...apart)).toBeLessThan(0.27);
    }
  });
});
