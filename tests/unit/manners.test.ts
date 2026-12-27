// When somebody riding next to you may hit you, and when they may do it again.

import { describe, it, expect } from 'vitest';
import { aiInput, createAiState } from '../../src/sim/ai';
import { RIVALS } from '../../src/sim/config';
import { makeRng } from '../../src/sim/mathx';
import { NEUTRAL_INPUT, stepRacer } from '../../src/sim/physics';
import type { Racer } from '../../src/sim/types';
import { World } from '../../src/sim/world';

const DT = 1 / 60;

/** Somebody riding along, with these rivals on alternate sides of them, spoiling for it. */
function company(count: number, seed: number) {
  const w = new World({ seed: 4, difficulty: 'hard' });
  w.state = 'racing';
  w.traffic.cars.length = 0;
  Object.assign(w, { rng: makeRng(seed) });
  const me = w.localRacer;
  const them = w.rivals.slice(0, count);
  w.racers.length = 0;
  w.racers.push(me, ...them);
  // Somewhere with nothing to slow down for.
  const s = Array.from({ length: 300 }, (_, i) => 300 + i * 10).find((at) => [0, 100, 200, 300].every((d) => w.track.pace.speedAt(at + d) > 80))!;
  Object.assign(me, { s, lateral: 4, speed: 50 });
  them.forEach((r, i) => {
    r.ai = createAiState(w.rng);
    r.ai.attackUrge = 1.2;
    r.aggression = 0.85;
    Object.assign(r, { s, speed: 50, lateral: 4 + (i % 2 ? 1.6 : -1.6) });
  });
  /** Everybody keeps station, so that all there is to happen is a punch. */
  const run = (seconds: number, away: (r: Racer, t: number) => number = () => 0) => {
    const swings: { t: number; by: number }[] = [];
    for (let t = 0; t < seconds; t += DT) {
      them.forEach((r) => { r.s = me.s + away(r, t); });
      for (const r of them) {
        const before = r.attackTimer;
        aiInput(r, w, DT);
        if (r.attackTimer > before) swings.push({ t, by: r.id });
        r.attackTimer = Math.max(0, r.attackTimer - DT);
        r.attackCooldown = Math.max(0, r.attackCooldown - DT);
      }
      me.sinceDamage += DT;
      // Every swing lands: the worst that there is.
      if (swings.at(-1)?.t === t) me.sinceDamage = 0;
    }
    return swings;
  };
  return { w, me, them, run };
}

describe('somebody who has just come alongside', () => {
  it('rides there for a second or two before they swing', () => {
    const waits: number[] = [];
    for (let seed = 1; seed <= 40; seed++) waits.push(company(1, seed).run(6)[0]!.t);
    expect(Math.min(...waits)).toBeGreaterThanOrEqual(RIVALS.sizeUp[0] - DT);
    expect(Math.max(...waits)).toBeLessThan(RIVALS.sizeUp[1] + 0.8);
    // Not so regular that it can be counted out.
    expect(Math.max(...waits) - Math.min(...waits)).toBeGreaterThan(0.5);
    expect(RIVALS.sizeUp[0]).toBeGreaterThanOrEqual(1);
    expect(RIVALS.sizeUp[1]).toBeLessThanOrEqual(2);
  });

  it('starts again if you get away from them', () => {
    // Beside for most of a second, gone for one, and back.
    const swings = company(1, 3).run(2.8, (_, t) => (t > 0.8 && t < 1.8 ? 30 : 0));
    expect(swings.filter((s) => s.t < 2.75)).toEqual([]);
  });

  it('is not put off by a wobble', () => {
    const swings = company(1, 3).run(3.2, (_, t) => (Math.floor(t * 4) % 4 === 0 && t % 0.25 < 0.1 ? 4 : 0));
    expect(swings.length).toBeGreaterThan(0);
  });

  it('takes as long again over the next one', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const swings = company(1, seed).run(12);
      expect(swings.length).toBeGreaterThan(3);
      for (let i = 1; i < swings.length; i++) {
        expect(swings[i]!.t - swings[i - 1]!.t).toBeGreaterThanOrEqual(RIVALS.sizeUp[0] - DT);
      }
    }
  });
});

describe('somebody with a score to settle', () => {
  /** How far apart they get over the next few seconds, starting level and much the quicker. */
  const drawsAway = (urge: number): number => {
    const { w, me, them: [r] } = company(1, 5);
    Object.assign(r!, { speed: 62, speedScale: 1 });
    let most = 0;
    for (let t = 0; t < 1.2; t += DT) {
      r!.ai!.attackUrge = urge;
      const input = aiInput(r!, w, DT);
      r!.attackTimer = 0;
      stepRacer(r!, w.track, { ...input, steer: 0 }, DT);
      stepRacer(me, w.track, { ...NEUTRAL_INPUT, throttle: 0.66 }, DT);
      // Kept level across the road, so that it is only about who gets ahead.
      r!.lateral = 2.4;
      me.lateral = 4;
      most = Math.max(most, r!.s - me.s);
    }
    return most;
  };

  it('drops back to ride beside you while they pick their moment', () => {
    // Whoever has no quarrel with you just goes by.
    const gone = drawsAway(0);
    expect(gone).toBeGreaterThan(11);
    expect(drawsAway(1.2)).toBeLessThan(gone * 0.6);
  });
});

describe('two of them', () => {
  it('lets you get your balance back between one and the next', () => {
    for (let seed = 1; seed <= 10; seed++) {
      // One on each side: any more and they are nearer to each other than to you.
      const swings = company(2, seed).run(12);
      expect(new Set(swings.map((s) => s.by)).size).toBeGreaterThan(1);
      for (let i = 1; i < swings.length; i++) {
        expect(swings[i]!.t - swings[i - 1]!.t, `seed ${seed}`).toBeGreaterThanOrEqual(RIVALS.mercy - DT);
      }
    }
  });
});
