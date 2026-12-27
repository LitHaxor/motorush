// The seed is the only thing two browsers are sent about the road; everything
// else each builds for itself. So any change to what a seed produces splits the
// people still on the old copy from the people on the new one, and GAME_VERSION
// is what keeps the two out of each other's rooms. It only works if somebody
// remembers to raise it. This is the somebody.

import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { GAME_VERSION } from '../../src/net/version';
import { captureCars, capturePeds, capturePickups, captureRacers } from '../../src/net/snapshot';
import { World } from '../../src/sim/world';

/**
 * What a seed produced in each version, newest last.
 *
 * Add a line; do not edit one. The old entry is what is still running in
 * somebody's open tab.
 */
const FINGERPRINTS: Record<number, string> = {
  2: '5f3d0de3f48e21b4',
  3: '6a6c491097d7c7c8',
  // Nearly the same to look at, and ridden by other rules.
  4: '65f61e2929d9867d',
  // The same road, but corners are ridden otherwise and one race in four is by night.
  5: '65f61e2929d9867d',
};

function fingerprint(): string {
  const hash = createHash('sha256');
  // To the centimetre. Finer than anyone can see, coarse enough that the last
  // digit of a sine does not count as a change to the road.
  const add = (value: unknown) => hash.update(JSON.stringify(value, (_key, v) =>
    typeof v === 'number' ? Number(v.toFixed(2)) : v));

  for (const seed of [1, 20, 31, 987_654_321]) {
    const w = new World({ seed, difficulty: 'normal' });
    add([Array.from(w.track.xs), Array.from(w.track.ys), Array.from(w.track.zs)]);
    add([w.raceDistance, w.biomes, w.divided, w.obstacles, w.pickups, w.crossings]);
    // Where everybody and everything starts, and the shape of the frames that
    // say where they have got to: an old copy cannot read a new frame either.
    add([
      captureRacers(w.racers), captureCars(w.traffic.cars), capturePickups(w.pickups),
      capturePeds(w.pedestrians, w.pedestrians.map((p) => p.s)),
    ]);
  }
  return hash.digest('hex').slice(0, 16);
}

describe('GAME_VERSION', () => {
  it('has been raised if a seed no longer builds the same race', () => {
    expect(
      fingerprint(),
      'A seed builds a different race than it did. Raise GAME_VERSION in '
      + 'src/net/version.ts, and add a line for it to FINGERPRINTS here.',
    ).toBe(FINGERPRINTS[GAME_VERSION]);
  });

  it('is the newest one on record', () => {
    expect(GAME_VERSION).toBe(Math.max(...Object.keys(FINGERPRINTS).map(Number)));
  });
});
