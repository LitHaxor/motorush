// Balance guard. Plays full races headlessly with the rival AI driving the
// player, then asserts the difficulty curve still holds. These are deliberately
// loose bounds: they catch a tuning change that breaks the game, not small
// drifts in feel.

import { describe, it, expect } from 'vitest';
import { NEUTRAL_INPUT } from '../../src/sim/physics';
import { World } from '../../src/sim/world';
import { aiInput, createAiState } from '../../src/sim/ai';
import type { DifficultyKey } from '../../src/sim/types';

const DT = 1 / 60;
// Twelve seeds was too small a sample to assert a 50% finish floor against:
// at the ~65% the curve actually sits at, a twelve-seed run lands below the
// bar about one time in eight purely by chance, and any retune reshuffles the
// draw. Forty-eight costs a couple of seconds and makes the estimate stable.
const SEEDS = Array.from({ length: 48 }, (_, i) => i * 37 + 1);

interface Summary {
  finished: number;
  wins: number;
  /**
   * Top-three finishes only. Counting `place <= 3` in any end state lets a
   * rider who was busted at 2km while lying third score a podium, and that
   * contamination grows with race length - at 13km it was 7 of Outlaw's 22,
   * enough to invert the difficulty ordering.
   */
  podium: number;
  avgTime: number;
  avgCrashes: number;
  copsSeen: number;
  /** Patrols per minute of racing, which is comparable across difficulties. */
  copsPerMinute: number;
}

/** Play every seed at one difficulty with a competent-but-imperfect bot. */
function sweep(difficulty: DifficultyKey): Summary {
  let finished = 0, wins = 0, podium = 0, time = 0, crashes = 0, cops = 0;
  for (const seed of SEEDS) {
    const w = new World({ seed, difficulty });
    w.player.ai = createAiState(w.rng);
    let guard = 0;
    while (w.state === 'countdown' && guard++ < 1000) {
      w.step(DT, { ...NEUTRAL_INPUT, throttle: 1 });
    }
    while (w.state === 'racing' && guard++ < 60 * 600) {
      for (const e of w.step(DT, aiInput(w.player, w, DT))) {
        if (e.type === 'copSpawn') cops++;
      }
    }
    if (w.state === 'finished') finished++;
    if (w.player.place === 1) wins++;
    if (w.state === 'finished' && w.player.place <= 3) podium++;
    time += w.result?.time ?? 0;
    crashes += w.player.knockdowns;
  }
  const n = SEEDS.length;
  return {
    finished,
    wins,
    podium,
    avgTime: time / n,
    avgCrashes: crashes / n,
    copsSeen: cops,
    // Raw counts are not comparable: harder races end sooner, so fewer
    // patrols get the chance to appear even though heat builds faster.
    copsPerMinute: time > 0 ? cops / (time / 60) : 0,
  };
}

describe('difficulty curve', () => {
  const easy = sweep('easy');
  const normal = sweep('normal');
  const hard = sweep('hard');

  it('is completable at every difficulty', () => {
    for (const [name, s] of [['easy', easy], ['normal', normal], ['hard', hard]] as const) {
      // Getting arrested or wasted is a legitimate outcome, so this only
      // guards against a difficulty becoming effectively unfinishable.
      expect(s.finished, `${name} should be finishable`).toBeGreaterThanOrEqual(SEEDS.length * 0.5);
    }
  });

  it('gets harder as you step up', () => {
    expect(easy.podium).toBeGreaterThanOrEqual(normal.podium);
    // Normal and Outlaw sit close enough that 48 seeds cannot separate them
    // cleanly - the sampling error on a proportion at this n is around four
    // races, and a draw that reverses them by one or two says nothing. The
    // ordering is real and was confirmed at 192 seeds (53% vs 39%); this
    // bound is here to catch an actual inversion, not a shuffle.
    expect(normal.podium).toBeGreaterThanOrEqual(hard.podium - 4);
    expect(hard.avgCrashes).toBeGreaterThan(easy.avgCrashes);
  });

  it('leaves winning on Normal genuinely contested', () => {
    // A merely competent rider should not run away with it, but it has to be
    // winnable or the rivals are simply faster than the player can ever be.
    expect(normal.wins).toBeLessThanOrEqual(SEEDS.length * 0.5);
    expect(normal.podium).toBeGreaterThan(0);
  });

  it('keeps races to a sensible length', () => {
    expect(easy.avgTime).toBeGreaterThan(25);
    expect(easy.avgTime).toBeLessThan(150);
    expect(hard.avgTime).toBeLessThan(260);
  });

  it('puts the police in play without them dominating', () => {
    // Roughly one patrol per race on Normal: enough to matter, not an escort.
    expect(normal.copsSeen).toBeGreaterThan(0);
    expect(normal.copsSeen).toBeLessThan(SEEDS.length * 4);
  });

  it('has the police turn up at every difficulty', () => {
    // Deliberately not asserting that harder means more patrols: on Hard the
    // rider crashes more, spends longer below the speed that attracts
    // attention, and the race often ends early - so the raw rate goes the
    // other way even though heat builds faster. The multiplier itself is
    // covered directly in the World tests.
    for (const s of [easy, normal, hard]) expect(s.copsSeen).toBeGreaterThan(0);
  });
});
