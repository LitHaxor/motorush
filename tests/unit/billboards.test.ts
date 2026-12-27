import { describe, it, expect } from 'vitest';
import { boardOut } from '../../src/render/scenery';
import { makeRng } from '../../src/sim/mathx';
import { Track } from '../../src/sim/track';

describe('billboards', () => {
  const track = new Track({
    seed: 39, length: 3000, divided: [{ from: 800, to: 2200, fork: true, halfWidth: 9 }],
  });
  const rng = makeRng(4);

  it('stand behind the barrier, wherever a split has moved it to', () => {
    // Twenty metres out is a field on most roads. Where one splits it is the
    // gravel, and the legs are not solid.
    for (let s = 420; s < 2900; s += 7) {
      for (const side of [-1, 1]) {
        const out = boardOut(track, s, side, rng);
        expect(Math.sign(out)).toBe(side);
        // With room for the ends of it, which are four metres either way along.
        for (const ds of [-4, 0, 4]) {
          expect(Math.abs(out), `at ${s} m`).toBeGreaterThan(track.limitAt(s + ds, side) + 5);
        }
      }
    }
  });

  it('are still near enough to read', () => {
    for (let i = 0; i < 200; i++) {
      const out = boardOut(track, 500, 1, rng);
      expect(out).toBeGreaterThanOrEqual(20);
      expect(out).toBeLessThanOrEqual(30);
    }
  });
});
