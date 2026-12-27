// The road is baked from this on every rider's machine separately, so "looks
// random" is the least of what it has to do: it has to be the same field for
// the same seed, stay inside its stated range, and have no jumps in it.

import { describe, it, expect } from 'vitest';
import { makeNoise } from '../../src/sim/noise';

describe('makeNoise', () => {
  it('is the same field for the same seed, and a different one otherwise', () => {
    const read = (seed: number) => {
      const n = makeNoise(seed);
      return Array.from({ length: 200 }, (_, i) => n.at(i * 0.37 - 20, i * 0.11));
    };
    expect(read(7)).toEqual(read(7));
    expect(read(7)).not.toEqual(read(8));
  });

  it('stays within -1..1 and actually uses the range', () => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const seed of [1, 99, 0xffffffff]) {
      const n = makeNoise(seed);
      for (let x = -60; x < 60; x += 0.31) {
        for (let y = -60; y < 60; y += 0.47) {
          const v = n.at(x, y);
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        }
      }
    }
    expect(lo).toBeGreaterThanOrEqual(-1);
    expect(hi).toBeLessThanOrEqual(1);
    expect(lo).toBeLessThan(-0.75);
    expect(hi).toBeGreaterThan(0.75);
  });

  it('has no seams where one lattice cell meets the next', () => {
    const n = makeNoise(5);
    const e = 1e-6;
    for (let i = -20; i < 20; i++) {
      expect(Math.abs(n.at(i - e, 0.4) - n.at(i + e, 0.4))).toBeLessThan(1e-4);
      expect(Math.abs(n.at(0.4, i - e) - n.at(0.4, i + e))).toBeLessThan(1e-4);
    }
  });

  it('repeats exactly over its period when asked to tile', () => {
    const n = makeNoise(3, 8);
    for (let i = 0; i < 50; i++) {
      const x = i * 0.61;
      const y = i * 0.23;
      expect(n.at(x + 8, y)).toBeCloseTo(n.at(x, y), 9);
      expect(n.at(x, y - 8)).toBeCloseTo(n.at(x, y), 9);
    }
  });

  it('has no regular beat along a line', () => {
    // Gradient noise is zero at every lattice point, so reading it straight
    // along an axis crosses zero once a unit, for ever - which on a road is a
    // bend change every N metres, the very rhythm this is here to remove.
    const n = makeNoise(11);
    let atLattice = 0;
    for (let i = 1; i <= 200; i++) atLattice += Math.abs(n.along(i));
    expect(atLattice / 200).toBeGreaterThan(0.1);
  });
});
