import { describe, it, expect } from 'vitest';
import { NEUTRAL_INPUT } from '../../src/sim/physics';
import { clamp, makeRng } from '../../src/sim/mathx';
import type { RacerInput } from '../../src/sim/types';
import { TwoMachines } from './twomachines';

type Rider = (two: TwoMachines, seconds: number) => RacerInput;

/** Seconds from the lights, and the longest the guest went without getting anywhere. */
function ride(seed: number, lateMs: number, jitterMs: number, rider: Rider, limit = 240) {
  const two = new TwoMachines(seed, lateMs, jitterMs);
  let furthest = -Infinity;
  let still = 0;
  let worst = 0;
  let falls = 0;
  let apart = 0;
  let wasDown = false;
  let seconds = 0;
  while (!two.over && seconds < limit && worst < 30) {
    two.frame({ ...NEUTRAL_INPUT, throttle: 0.55 }, rider(two, seconds));
    if (two.guest.state === 'countdown') continue;
    seconds += 1 / 60;
    const down = two.mine.state === 'down';
    // Up again on their own side, however far over they came off, or on whichever
    // way round a fork they had taken.
    if (wasDown && !down && !two.guest.track.isForkAt(two.mine.s)) {
      expect(two.mine.lateral, `seed ${seed}`).toBeGreaterThan(0);
    }
    if (down && !wasDown) falls++;
    wasDown = down;
    if (down !== (two.theirs.state === 'down')) apart += 1 / 60;
    if (two.mine.s > furthest + 0.05) {
      furthest = two.mine.s;
      still = 0;
    } else {
      still += 1 / 60;
      worst = Math.max(worst, still);
    }
  }
  return { worst, falls, apart, over: two.over };
}

describe('a guest on the far end of a wire', () => {
  // Into every corner flat out without turning, which is how you find the barrier.
  const reckless: Rider = () => ({ ...NEUTRAL_INPUT, throttle: 1 });

  it.each([[15, 5], [90, 20], [160, 40]])('sees the same lights go out, %i ms away, and can nail them', (late, jitter) => {
    const throttle = { ...NEUTRAL_INPUT, throttle: 1 };
    for (const seed of [3, 42, 111]) {
      const two = new TwoMachines(seed, late, jitter);
      for (let i = 0; i < 60 * 6; i++) two.frame(NEUTRAL_INPUT, throttle);
      expect(two.lights.map(([light]) => light)).toEqual([3, 2, 1, 0]);
      two.lights.forEach(([light, at], i) => {
        const behind = at - two.hostLights[i]![1];
        expect(behind, `light ${light}`).toBeGreaterThan(-20);
        expect(behind, `light ${light}`).toBeLessThan(late + jitter + 90);
      });
      expect(two.holeshot).toBe(true);
    }
  });

  it.each([[20, 5], [90, 20]])('can always get going again after the barrier, %i ms away', (late, jitter) => {
    let falls = 0;
    for (const seed of [3, 42]) {
      const { worst, falls: f } = ride(seed, late, jitter, reckless, 60);
      expect(worst, `seed ${seed}`).toBeLessThan(12);
      falls += f;
    }
    // Otherwise it proves nothing.
    expect(falls).toBeGreaterThan(1);
  }, 60_000);

  it.each([[15, 5], [100, 25]])('gets up again after every fall in a whole race, %i ms away', (late, jitter) => {
    let falls = 0;
    for (const seed of [37, 111, 185]) {
      const rng = makeRng(seed);
      let lane = 4.5;
      let until = 0;
      // Somebody ordinary, who now and then wanders into the wrong side of the road.
      const clumsy: Rider = ({ guest, mine }, t) => {
        if (t > until) {
          until = t + rng.range(2, 7);
          lane = rng.pick([4.5, 2.25, 6.75, -2.25, -4.5]);
        }
        const want = guest.track.pace.speedAt(mine.s + mine.speed * 0.15) * 0.95;
        return {
          ...NEUTRAL_INPUT,
          throttle: mine.speed < want || mine.state === 'down' ? 1 : 0,
          brake: mine.state === 'ride' && mine.speed > want + 3 ? 1 : 0,
          steer: clamp((guest.track.laneAt(lane, mine.s) - mine.lateral) * 0.3, -1, 1),
        };
      };
      const { worst, falls: f } = ride(seed, late, jitter, clumsy);
      expect(worst, `seed ${seed}`).toBeLessThan(15);
      falls += f;
    }
    expect(falls).toBeGreaterThan(2);
  }, 120_000);
});
