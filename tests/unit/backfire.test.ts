import { describe, it, expect } from 'vitest';
import { Backfire } from '../../src/render/backfire';
import { BIKE } from '../../src/sim/config';
import { gearFor, revsAt } from '../../src/sim/engine';
import { makeRng } from '../../src/sim/mathx';

const DT = 1 / 60;
interface Engine { throttle: number; revs: number; firing: boolean; riding: boolean }
const FLAT_OUT: Engine = { throttle: 1, revs: 0.95, firing: false, riding: true };

/** Run a pipe for this long and list what went off, and when. */
function listen(pipe: Backfire, { throttle, revs, firing, riding }: Engine, seconds: number): { at: number; strength: number }[] {
  const heard = [];
  for (let t = 0; t < seconds; t += DT) {
    const strength = pipe.step(DT, throttle, revs, firing, riding);
    if (strength > 0) heard.push({ at: t, strength });
  }
  return heard;
}

describe('an exhaust', () => {
  it('says nothing while the throttle is held open', () => {
    const pipe = new Backfire(makeRng(1));
    expect(listen(pipe, FLAT_OUT, 5)).toEqual([]);
  });

  it('bangs once when the nitrous is lit, and burns quietly after', () => {
    const pipe = new Backfire(makeRng(1));
    listen(pipe, FLAT_OUT, 1);
    const heard = listen(pipe, { ...FLAT_OUT, firing: true }, 2);
    expect(heard).toHaveLength(1);
    expect(heard[0]!.at).toBe(0);
  });

  it('goes off hardest the moment it is let go, then crackles itself out', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const pipe = new Backfire(makeRng(seed));
      listen(pipe, { ...FLAT_OUT, firing: true }, 1);
      const heard = listen(pipe, { ...FLAT_OUT, throttle: 0 }, 4);
      expect(heard[0]!.at).toBe(0);
      expect(Math.max(...heard.map((b) => b.strength))).toBe(heard[0]!.strength);
      expect(heard.length).toBeGreaterThan(2);
      expect(heard.at(-1)!.at).toBeLessThan(1.5);
      expect(heard.every((b) => b.strength > 0 && b.strength <= 1)).toBe(true);
    }
  });

  it('crackles when the throttle is shut at high revs, and not at low ones', () => {
    const count = (revs: number): number => {
      let total = 0;
      for (let seed = 1; seed <= 20; seed++) {
        const pipe = new Backfire(makeRng(seed));
        listen(pipe, { ...FLAT_OUT, revs }, 0.5);
        total += listen(pipe, { ...FLAT_OUT, revs, throttle: 0 }, 2).length;
      }
      return total;
    };
    expect(count(0.95)).toBeGreaterThan(40);
    expect(count(0.35)).toBe(0);
  });

  it('never runs two bangs into one', () => {
    const pipe = new Backfire(makeRng(3));
    listen(pipe, { ...FLAT_OUT, firing: true }, 1);
    const heard = listen(pipe, { ...FLAT_OUT, throttle: 0 }, 2);
    for (let i = 1; i < heard.length; i++) expect(heard[i]!.at - heard[i - 1]!.at).toBeGreaterThan(0.04);
  });

  it('is cut dead by a crash', () => {
    const pipe = new Backfire(makeRng(1));
    listen(pipe, { ...FLAT_OUT, firing: true }, 1);
    expect(listen(pipe, { ...FLAT_OUT, riding: false }, 1)).toEqual([]);
    // And does not remember it on getting back on.
    expect(listen(pipe, { ...FLAT_OUT, throttle: 0 }, 1)).toEqual([]);
  });
});

describe('the rev counter', () => {
  it('climbs through each gear and drops at the change', () => {
    // Second into third, which is at a hundred and forty or so.
    const change = Array.from({ length: 300 }, (_, i) => 30 + i * 0.05).find((v) => gearFor(v, 2) === 3)!;
    expect(revsAt(change - 0.1, 1, 2)).toBeGreaterThan(revsAt(change - 8, 1, 2));
    expect(revsAt(change, 1, 3)).toBeLessThan(revsAt(change - 0.1, 1, 2) * 0.85);
  });

  it('is on the red line flat out, and past it on nitrous', () => {
    // There is no seventh gear to change into. Without that said, an engine at
    // exactly top speed dropped to tickover, which is where nitrous begins.
    expect(revsAt(BIKE.maxSpeed)).toBeCloseTo(1);
    expect(revsAt(BIKE.maxSpeed * BIKE.boostMultiplier)).toBeGreaterThan(1.05);
  });

  it('can be blipped standing still, and not while rolling', () => {
    expect(revsAt(0, 1)).toBeGreaterThan(0.8);
    expect(revsAt(0, 0)).toBeCloseTo(0.25);
    expect(revsAt(30, 1)).toBe(revsAt(30, 0));
  });
});
